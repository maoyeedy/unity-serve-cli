import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type BuildWarningCode,
  collectBuildArtifacts,
  computeBuildWarnings,
  scanBuilds,
} from '../src/scanner.ts'
import { filterAndSortBuilds, formatBytes } from '../src/ui/format.ts'
import { makeBuild } from './helpers.ts'

let root: string
let external: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'unity-scan-'))
  external = await mkdtemp(join(tmpdir(), 'unity-ext-'))
  await makeBuild(join(root, 'brotli'), 'g.wasm.br')
  await makeBuild(join(root, 'gzip'), 'g.wasm.gz')
  await makeBuild(join(root, 'plain'), 'g.wasm')
  await makeBuild(join(root, 'fallback'), 'g.wasm.unityweb')
  await makeBuild(join(root, 'has space'), 'g.wasm')
  await makeBuild(join(root, "a&b'c"), 'g.wasm')
  await makeBuild(join(root, 'node_modules', 'ignored'), 'g.wasm')
  await makeBuild(join(root, 'Library', 'ignored2'), 'g.wasm')
  await makeBuild(join(root, 'Temp', 'ignored3'), 'g.wasm')
  await makeBuild(join(root, 'Obj', 'ignored4'), 'g.wasm')
  await makeBuild(join(root, '.git', 'ignored5'), 'g.wasm')
  // wasm only in a nested folder under Build
  await makeBuild(join(root, 'deepwasm'), 'ignore.txt')
  await mkdir(join(root, 'deepwasm', 'Build', 'sub'), { recursive: true })
  await writeFile(join(root, 'deepwasm', 'Build', 'sub', 'n.wasm.gz'), 'x')
  // a symlinked build must not be followed during the scan
  await makeBuild(join(external, 'real'), 'g.wasm')
  try {
    await symlink(join(external, 'real'), join(root, 'linked'), 'junction')
  } catch {
    // Ignore when symlinks are unsupported
  }
  // TemplateData and Build exist but there is no wasm: not a build
  await mkdir(join(root, 'nowasm', 'TemplateData'), { recursive: true })
  await mkdir(join(root, 'nowasm', 'Build'), { recursive: true })
  await writeFile(join(root, 'nowasm', 'Build', 'x.txt'), 'x')
  // Build is a regular file: not a build
  await mkdir(join(root, 'filebuild', 'TemplateData'), { recursive: true })
  await writeFile(join(root, 'filebuild', 'Build'), 'x')
  // exact size check: 10 bytes (wasm-bytes) + 24 (index.html) + 5
  await writeFile(join(root, 'plain', 'extra.bin'), '12345')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(external, { recursive: true, force: true })
})

describe('scanBuilds and generateHomepage', () => {
  test('scanBuilds finds exactly the valid builds with their compression types', async () => {
    const builds = await scanBuilds(root)
    const byName = Object.fromEntries(builds.map((b) => [b.name, b]))
    expect(Object.keys(byName).sort()).toEqual([
      "a&b'c",
      'brotli',
      'deepwasm',
      'fallback',
      'gzip',
      'has space',
      'plain',
    ])
    expect(byName.brotli?.compressionType).toBe('Brotli')
    expect(byName.gzip?.compressionType).toBe('Gzip')
    expect(byName.plain?.compressionType).toBe('Uncompressed')
    expect(byName.fallback?.compressionType).toBe('Decompression fallback')
  })

  test('scanBuilds returns URL-encoded paths and recursive sizes', async () => {
    const builds = await scanBuilds(root)
    const byName = Object.fromEntries(builds.map((b) => [b.name, b]))
    expect(byName.brotli?.path).toBe('/brotli/')
    expect(byName['has space']?.path).toBe('/has%20space/')
    expect(byName["a&b'c"]?.path).toBe("/a%26b'c/")
    // 'wasm-bytes' (10) + '<html>BUILD-INDEX</html>' (24) + extra.bin (5)
    expect(byName.plain?.size).toBe(39)
  })

  test('a build directory scanned directly has path /', async () => {
    const builds = await scanBuilds(join(root, 'plain'))
    expect(builds.map((b) => b.path)).toEqual(['/'])
  })

  test('scanBuilds follows a symlinked target directory', async () => {
    const link = join(tmpdir(), `unity-link-${process.pid}`)
    try {
      await symlink(root, link, 'junction')
    } catch {
      return
    }
    try {
      expect((await scanBuilds(link)).length).toBe(7)
    } finally {
      await rm(link, { recursive: true, force: true })
    }
  })

  test('a Build directory that is a symlink still counts as a build', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unity-bl-'))
    const real = await mkdtemp(join(tmpdir(), 'unity-bl-real-'))
    try {
      await mkdir(join(dir, 'app', 'TemplateData'), { recursive: true })
      await writeFile(join(real, 'g.wasm.br'), 'x')
      try {
        await symlink(real, join(dir, 'app', 'Build'), 'junction')
      } catch {
        return
      }
      const builds = await scanBuilds(dir)
      expect(builds.map((b) => [b.name, b.compressionType])).toEqual([
        ['app', 'Brotli'],
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
      await rm(real, { recursive: true, force: true })
    }
  })

  test('collectBuildArtifacts classifies hashed Unity artifacts by suffix only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unity-art-'))
    try {
      const cases = [
        ['f9a8b7.wasm.br', 'wasm', 'br'],
        ['e1d2c3.mem.gz', 'mem', 'gzip'],
        ['a1b2.framework.js.br', 'framework', 'br'],
        ['c3d4.loader.js', 'loader', null],
        ['e5f6.symbols.json.br', 'symbols', 'br'],
        ['1234.data.unityweb', 'data', null],
        ['notes.txt', 'other', null],
      ] as const

      for (const [name] of cases) {
        await writeFile(join(dir, name), name)
      }

      const artifacts = await collectBuildArtifacts(dir)
      const byName = Object.fromEntries(artifacts.map((a) => [a.name, a]))
      for (const [name, kind, encoding] of cases) {
        expect(byName[name]).toEqual({
          name,
          kind,
          size: name.length,
          encoding,
        })
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('scanBuilds detects multithreading from a worker file and records newest modifiedAt ISO timestamp', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unity-mt-'))
    try {
      await makeBuild(join(dir, 'mt'), 'abc123.wasm.br')
      await writeFile(join(dir, 'mt', 'Build', 'abc123.worker.js.br'), 'w')
      await makeBuild(join(dir, 'st'), 'def456.wasm')

      const future = new Date('2030-05-01T12:34:56.000Z')
      await utimes(
        join(dir, 'mt', 'Build', 'abc123.worker.js.br'),
        future,
        future,
      )

      const builds = await scanBuilds(dir)
      const byName = Object.fromEntries(builds.map((b) => [b.name, b]))
      expect(byName.mt?.multithreaded).toBe(true)
      expect(byName.st?.multithreaded).toBe(false)
      expect(byName.mt?.modifiedAt).toBe(future.toISOString())
      expect(Number.isNaN(Date.parse(byName.st?.modifiedAt ?? ''))).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('computeBuildWarnings reports mt-disabled, brotli-non-localhost, and uncompressed-large', () => {
    const cases: ReadonlyArray<{
      name: string
      build: { compressionType: string; multithreaded: boolean; size: number }
      context: { enableWasmMultithreading: boolean; hostname: string }
      expectedCodes: BuildWarningCode[]
    }> = [
      {
        name: 'clean multithreaded Brotli on localhost',
        build: { compressionType: 'Brotli', multithreaded: true, size: 1024 },
        context: { enableWasmMultithreading: true, hostname: 'localhost' },
        expectedCodes: [],
      },
      {
        name: 'multithreaded build with --no-mt',
        build: { compressionType: 'Gzip', multithreaded: true, size: 1024 },
        context: { enableWasmMultithreading: false, hostname: '127.0.0.1' },
        expectedCodes: ['mt-disabled'],
      },
      {
        name: 'Brotli on 0.0.0.0',
        build: { compressionType: 'Brotli', multithreaded: false, size: 1024 },
        context: { enableWasmMultithreading: true, hostname: '0.0.0.0' },
        expectedCodes: ['brotli-non-localhost'],
      },
      {
        name: 'threads on the network',
        build: { compressionType: 'Gzip', multithreaded: true, size: 1024 },
        context: { enableWasmMultithreading: true, hostname: '0.0.0.0' },
        expectedCodes: ['mt-non-localhost'],
      },
      {
        name: 'threads on a LAN address',
        build: { compressionType: 'Gzip', multithreaded: true, size: 1024 },
        context: { enableWasmMultithreading: true, hostname: '192.168.1.5' },
        expectedCodes: ['mt-non-localhost'],
      },
      {
        name: 'threads on IPv6 loopback',
        build: { compressionType: 'Gzip', multithreaded: true, size: 1024 },
        context: { enableWasmMultithreading: true, hostname: '::1' },
        expectedCodes: [],
      },
      {
        name: 'Uncompressed build >= 20 MB',
        build: {
          compressionType: 'Uncompressed',
          multithreaded: false,
          size: 20 * 1024 * 1024,
        },
        context: { enableWasmMultithreading: true, hostname: '[::1]' },
        expectedCodes: ['uncompressed-large'],
      },
    ]

    for (const tc of cases) {
      const warnings = computeBuildWarnings(tc.build, tc.context)
      expect(warnings.map((w) => w.code)).toEqual(tc.expectedCodes)
    }
  })

  test('formatBytes and filterAndSortBuilds handle units, filtering, and sort modes', () => {
    const sizeCases: ReadonlyArray<readonly [number, string]> = [
      [512, '512 B'],
      [1023, '1023 B'],
      [1024, '1.0 KB'],
      [1536, '1.5 KB'],
      [1048524, '1023.9 KB'],
      [1048575, '1.0 MB'],
      [1048576, '1.0 MB'],
      [1073689395, '1023.9 MB'],
      [1073741823, '1.0 GB'],
      [1073741824, '1.0 GB'],
      [40580000, '38.7 MB'],
      [2 * 1024 * 1024 * 1024, '2.0 GB'],
    ]
    for (const [bytes, expected] of sizeCases) {
      expect(formatBytes(bytes)).toBe(expected)
    }

    const builds = [
      {
        name: 'Zulu',
        path: '/Zulu/',
        size: 200,
        compressionType: 'Brotli',
        modifiedAt: '2026-12-03T00:00:00.000Z',
        multithreaded: false,
        artifacts: [],
        warnings: [],
      },
      {
        name: 'Alpha',
        path: '/Alpha/',
        size: 100,
        compressionType: 'Gzip',
        modifiedAt: '2026-12-02T00:00:00.000Z',
        multithreaded: false,
        artifacts: [],
        warnings: [],
      },
      {
        name: 'Mike',
        path: '/Mike/',
        size: 300,
        compressionType: 'Uncompressed',
        modifiedAt: '2026-12-01T00:00:00.000Z',
        multithreaded: false,
        artifacts: [],
        warnings: [],
      },
    ]

    expect(filterAndSortBuilds(builds, '', 'name').map((b) => b.name)).toEqual([
      'Alpha',
      'Mike',
      'Zulu',
    ])
    expect(filterAndSortBuilds(builds, '', 'size').map((b) => b.name)).toEqual([
      'Mike',
      'Zulu',
      'Alpha',
    ])
    expect(
      filterAndSortBuilds(builds, '', 'modified').map((b) => b.name),
    ).toEqual(['Zulu', 'Alpha', 'Mike'])
    expect(
      filterAndSortBuilds(builds, 'brotli', 'name').map((b) => b.name),
    ).toEqual(['Zulu'])
  })
})
