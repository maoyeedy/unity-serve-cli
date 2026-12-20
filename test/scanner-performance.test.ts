import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildInfo } from '../src/scanner.ts'

interface FsCounts {
  readdir: number
  lstat: number
  stat: number
}

type FsPromises = typeof import('node:fs/promises')

let scanBuilds: typeof import('../src/scanner.ts').scanBuilds
let counts: FsCounts
let fs: Pick<FsPromises, 'mkdir' | 'mkdtemp' | 'rm' | 'writeFile' | 'symlink'>
const roots: string[] = []

let countingRoot = ''
let rulesRoot = ''
let symRoot = ''
let symExternal = ''
let buildsymRoot = ''
let buildsymExternal = ''
let lockedRoot = ''

beforeAll(async () => {
  const real = await import('node:fs/promises')
  const realReaddir = real.readdir
  const realLstat = real.lstat
  const realStat = real.stat
  fs = {
    mkdir: real.mkdir,
    mkdtemp: real.mkdtemp,
    rm: real.rm,
    writeFile: real.writeFile,
    symlink: real.symlink,
  }
  counts = { readdir: 0, lstat: 0, stat: 0 }
  // Count every filesystem operation scanner.ts performs, delegating to the
  // real fs. Paths containing "locked" fail with EACCES to simulate an
  // inaccessible subdirectory.
  mock.module('node:fs/promises', () => ({
    readdir: async (...args: unknown[]) => {
      counts.readdir += 1
      const path = String(args[0])
      if (path.includes('locked')) {
        throw Object.assign(new Error(`EACCES: ${path}`), { code: 'EACCES' })
      }
      return (realReaddir as unknown as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      )
    },
    lstat: async (...args: unknown[]) => {
      counts.lstat += 1
      return (realLstat as unknown as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      )
    },
    stat: async (...args: unknown[]) => {
      counts.stat += 1
      return (realStat as unknown as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      )
    },
  }))
  ;({ scanBuilds } = await import('../src/scanner.ts'))

  countingRoot = await fs.mkdtemp(join(tmpdir(), 'unity-scanperf-count-'))
  roots.push(countingRoot)
  await fs.mkdir(join(countingRoot, 'app', 'TemplateData'), {
    recursive: true,
  })
  await fs.mkdir(join(countingRoot, 'app', 'Build', 'sub'), {
    recursive: true,
  })
  await fs.writeFile(
    join(countingRoot, 'app', 'Build', 'a.wasm.br'),
    'wasm-bytes',
  )
  await fs.writeFile(
    join(countingRoot, 'app', 'Build', 'sub', 'b.data'),
    'data-bytes',
  )
  await fs.writeFile(join(countingRoot, 'app', 'index.html'), '<html></html>')
  await fs.mkdir(join(countingRoot, 'second', 'TemplateData'), {
    recursive: true,
  })
  await fs.mkdir(join(countingRoot, 'second', 'Build'), { recursive: true })
  await fs.writeFile(
    join(countingRoot, 'second', 'Build', 'c.wasm'),
    'wasm-bytes',
  )
  await fs.writeFile(
    join(countingRoot, 'second', 'index.html'),
    '<html></html>',
  )

  rulesRoot = await fs.mkdtemp(join(tmpdir(), 'unity-scanperf-rules-'))
  roots.push(rulesRoot)
  await fs.mkdir(join(rulesRoot, 'game', 'TemplateData'), { recursive: true })
  await fs.mkdir(join(rulesRoot, 'game', 'Build', 'sub'), { recursive: true })
  await fs.mkdir(join(rulesRoot, 'game', 'Build', 'node_modules'), {
    recursive: true,
  })
  await fs.mkdir(join(rulesRoot, 'game', 'node_modules'), { recursive: true })
  await fs.writeFile(join(rulesRoot, 'game', 'Build', 'main.wasm.br'), 'x')
  await fs.writeFile(join(rulesRoot, 'game', 'Build', '.hidden.wasm.br'), 'x')
  await fs.writeFile(
    join(rulesRoot, 'game', 'Build', 'node_modules', 'pkg.wasm.br'),
    'x',
  )
  await fs.writeFile(
    join(rulesRoot, 'game', 'Build', 'sub', 'nested.data'),
    'xx',
  )
  await fs.writeFile(join(rulesRoot, 'game', 'index.html'), 'hello')
  await fs.writeFile(join(rulesRoot, 'game', '.hidden.txt'), 'x')
  await fs.writeFile(
    join(rulesRoot, 'game', 'node_modules', 'big.bin'),
    'xxxxx',
  )
  await fs.mkdir(join(rulesRoot, 'ghost', 'TemplateData'), { recursive: true })
  await fs.mkdir(join(rulesRoot, 'ghost', 'Build'), { recursive: true })
  await fs.writeFile(join(rulesRoot, 'ghost', 'Build', '.hidden.wasm'), 'x')

  symRoot = await fs.mkdtemp(join(tmpdir(), 'unity-scanperf-sym-'))
  roots.push(symRoot)
  symExternal = await fs.mkdtemp(join(tmpdir(), 'unity-scanperf-sym-ext-'))
  roots.push(symExternal)
  await fs.mkdir(join(symRoot, 'game', 'TemplateData'), { recursive: true })
  await fs.mkdir(join(symRoot, 'game', 'Build'), { recursive: true })
  await fs.writeFile(join(symRoot, 'game', 'Build', 'main.wasm.br'), 'x')
  await fs.writeFile(join(symRoot, 'game', 'index.html'), 'hi')
  await fs.writeFile(join(symExternal, 'evil.wasm.br'), 'x')

  buildsymRoot = await fs.mkdtemp(join(tmpdir(), 'unity-scanperf-bsym-'))
  roots.push(buildsymRoot)
  buildsymExternal = await fs.mkdtemp(
    join(tmpdir(), 'unity-scanperf-bsym-ext-'),
  )
  roots.push(buildsymExternal)
  await fs.mkdir(join(buildsymRoot, 'app', 'TemplateData'), { recursive: true })
  await fs.writeFile(join(buildsymExternal, 'g.wasm.br'), 'x')

  lockedRoot = await fs.mkdtemp(join(tmpdir(), 'unity-scanperf-acl-'))
  roots.push(lockedRoot)
  await fs.mkdir(join(lockedRoot, 'healthy', 'TemplateData'), {
    recursive: true,
  })
  await fs.mkdir(join(lockedRoot, 'healthy', 'Build'), { recursive: true })
  await fs.writeFile(join(lockedRoot, 'healthy', 'Build', 'ok.wasm'), 'x')
  await fs.writeFile(join(lockedRoot, 'healthy', 'index.html'), 'hi')
  await fs.mkdir(join(lockedRoot, 'broken', 'TemplateData'), {
    recursive: true,
  })
  await fs.mkdir(join(lockedRoot, 'broken', 'Build', 'locked'), {
    recursive: true,
  })
  await fs.writeFile(join(lockedRoot, 'broken', 'Build', 'main.wasm.br'), 'x')
  await fs.writeFile(
    join(lockedRoot, 'broken', 'Build', 'locked', 'secret.wasm.br'),
    'x',
  )
  await fs.writeFile(join(lockedRoot, 'broken', 'index.html'), 'hi')
})

afterAll(async () => {
  for (const root of roots) {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('scanBuilds collects size, mtime, and artifacts in one traversal per build', async () => {
  counts.readdir = 0
  counts.lstat = 0
  counts.stat = 0
  const builds = await scanBuilds(countingRoot)
  // Exact operation budget for this fixed fixture: the target search walk
  // plus one traversal per build tree, with no per-build re-scan.
  expect(counts).toEqual({ readdir: 15, lstat: 10, stat: 2 })
  expect(builds.map((build) => build.name)).toEqual(['app', 'second'])
  const byName = Object.fromEntries(builds.map((build) => [build.name, build]))
  expect(byName.app?.path).toBe('/app/')
  expect(byName.app?.size).toBe(33)
  expect(byName.app?.compressionType).toBe('Brotli')
  expect(byName.app?.multithreaded).toBe(false)
  expect(byName.app?.artifacts).toEqual([
    { name: 'a.wasm.br', kind: 'wasm', size: 10, encoding: 'br' },
    { name: 'sub/b.data', kind: 'data', size: 10, encoding: null },
  ])
  expect(Number.isNaN(Date.parse(byName.app?.modifiedAt ?? ''))).toBe(false)
  expect(byName.second?.path).toBe('/second/')
  expect(byName.second?.size).toBe(23)
  expect(byName.second?.compressionType).toBe('Uncompressed')
  expect(byName.second?.artifacts).toEqual([
    { name: 'c.wasm', kind: 'wasm', size: 10, encoding: null },
  ])
  expect(Number.isNaN(Date.parse(byName.second?.modifiedAt ?? ''))).toBe(false)
})

test('scanBuilds excludes hidden and ignored entries from size and artifacts', async () => {
  const builds = await scanBuilds(rulesRoot)
  // 'ghost' has only a hidden wasm file, so it is not a build.
  expect(builds.map((build) => build.name)).toEqual(['game'])
  const game = builds[0] as BuildInfo
  // 1 (main.wasm.br) + 2 (sub/nested.data) + 5 (index.html); hidden and
  // ignored entries contribute nothing.
  expect(game.size).toBe(8)
  expect(game.artifacts.map((artifact) => artifact.name)).toEqual([
    'main.wasm.br',
    'sub/nested.data',
  ])
  expect(game.artifacts.map((artifact) => artifact.size)).toEqual([1, 2])
})

test('scanBuilds excludes symlinked entries within a build tree', async () => {
  try {
    await fs.symlink(
      symExternal,
      join(symRoot, 'game', 'Build', 'linked'),
      'junction',
    )
  } catch {
    // Skip when junctions are unsupported
    return
  }
  const builds = await scanBuilds(symRoot)
  expect(builds.map((build) => build.name)).toEqual(['game'])
  const game = builds[0] as BuildInfo
  // The junction target's wasm file is not collected as an artifact.
  expect(game.artifacts.map((artifact) => artifact.name)).toEqual([
    'main.wasm.br',
  ])
  expect(game.size).toBe(3)
})

test('scanBuilds follows a symlinked Build directory root', async () => {
  try {
    await fs.symlink(
      buildsymExternal,
      join(buildsymRoot, 'app', 'Build'),
      'junction',
    )
  } catch {
    // Skip when junctions are unsupported
    return
  }
  const builds = await scanBuilds(buildsymRoot)
  expect(builds.map((build) => build.name)).toEqual(['app'])
  const app = builds[0] as BuildInfo
  expect(app.compressionType).toBe('Brotli')
  expect(app.artifacts).toEqual([
    { name: 'g.wasm.br', kind: 'wasm', size: 1, encoding: 'br' },
  ])
  // The followed Build root contributes its file sizes consistently.
  expect(app.size).toBe(1)
})

test('an inaccessible subdirectory does not erase healthy builds', async () => {
  const builds = await scanBuilds(lockedRoot)
  expect(builds.map((build) => build.name)).toEqual(['broken', 'healthy'])
  const byName = Object.fromEntries(builds.map((build) => [build.name, build]))
  // 'locked' fails with EACCES; the build keeps its healthy data.
  expect(byName.broken?.size).toBe(3)
  expect(byName.broken?.artifacts.map((artifact) => artifact.name)).toEqual([
    'main.wasm.br',
  ])
  expect(byName.healthy?.artifacts.map((artifact) => artifact.name)).toEqual([
    'ok.wasm',
  ])
})
