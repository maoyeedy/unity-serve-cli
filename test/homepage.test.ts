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
import { resolveTheme } from '../src/ui/assets.generated.ts'
import { filterAndSortBuilds, formatBytes } from '../src/ui/format.ts'
import { renderBuildsPage } from '../src/ui/render.ts'
import type { ServerInfoPayload } from '../src/ui/types.ts'
import { makeBuild } from './helpers.ts'

/**
 * Strips Svelte SSR comment markers and scoped-style hash classes so
 * assertions pin semantic structure, not compiler output details. Safe for
 * the inline-script guards too: the page's script contents (boot, client,
 * state island) contain no literal <!-- sequences.
 */
function normalizeHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/ class="svelte-[a-z0-9]+"/g, '')
    .replace(/ svelte-[a-z0-9]+/g, '')
}

/**
 * Extracts the mounted app body (between the #app wrapper and the state
 * island) so content assertions never match compiled bundle code inside
 * the inline script blocks.
 */
function appBody(html: string): string {
  const start = html.indexOf('<div id="app">')
  const end = html.indexOf('<script id="unity-serve-state"')
  return html.slice(start, end)
}

const TEST_SERVER: ServerInfoPayload = {
  name: 'unity-serve',
  version: '2.0.0',
  hostname: 'localhost',
  port: 8080,
  targetDir: '.',
  enableCORS: false,
  enableWasmMultithreading: true,
  localUrl: 'http://localhost:8080/',
  lanUrls: [],
}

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

  test('renderBuildsPage lists builds sorted by name with size, escaped', async () => {
    const builds = await scanBuilds(root)
    const html = normalizeHtml(
      renderBuildsPage({
        builds,
        server: { ...TEST_SERVER, targetDir: root },
        targetDir: root,
        hasRootBuild: false,
      }),
    )
    const names = [...appBody(html).matchAll(/build-name">([^<]*)</g)].map(
      (m) => m[1],
    )
    expect(names).toEqual([
      "a&amp;b'c",
      'brotli',
      'deepwasm',
      'fallback',
      'gzip',
      'has space',
      'plain',
    ])
    expect(html).toMatch(/href="\/a%26b'c\/"/)
    expect(html).toMatch(/39 B/)
    expect(html).not.toMatch(/a&b'c</)
  })

  test('renderBuildsPage escapes every HTML metacharacter and JSON script tag', () => {
    const html = normalizeHtml(
      renderBuildsPage({
        builds: [
          {
            name: '<script>"x"</script>&\'',
            path: '/a"b<c>/',
            size: 1048576,
            compressionType: '<i>Brotli</i>',
            modifiedAt: '2026-12-09T00:00:00.000Z',
            multithreaded: false,
            artifacts: [],
            warnings: [],
          },
        ],
        server: { ...TEST_SERVER, targetDir: root },
        targetDir: root,
        hasRootBuild: false,
      }),
    )
    // Svelte escapes &, < and " in attributes but leaves >, ' and text
    // quotes raw; every form below is inert in its context.
    expect(html).toMatch(/href="\/a&quot;b&lt;c>\/"/)
    expect(html).toMatch(/build-name">&lt;script>"x"&lt;\/script>&amp;'</)
    expect(html).toMatch(/&lt;i>Brotli&lt;\/i>/)
    expect(html).toMatch(/1\.00 MB/)
    expect(html).toContain('\\u003c/script>')
    expect(html).not.toMatch(/<i>/)
    expect(html).not.toMatch(/build-name">(brotli|plain)</)
  })

  test('renderBuildsPage renders empty state without error icon and resolves themes', () => {
    const html = normalizeHtml(
      renderBuildsPage({
        builds: [],
        server: { ...TEST_SERVER, targetDir: root },
        targetDir: root,
        hasRootBuild: false,
        theme: resolveTheme('unknown-theme'),
      }),
    )
    expect(html).toContain('No Unity WebGL builds found in this directory.')
    expect(html).toContain('--bg-window: #383838')
    expect(html).not.toContain('helpbox-icon is-error')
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

  test('scanBuilds detects multithreading from .mem and records newest modifiedAt ISO timestamp', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unity-mt-'))
    try {
      await makeBuild(join(dir, 'mt'), 'abc123.wasm.br')
      await writeFile(join(dir, 'mt', 'Build', 'abc123.mem.br'), 'mem')
      await makeBuild(join(dir, 'st'), 'def456.wasm')

      const future = new Date('2030-05-01T12:34:56.000Z')
      await utimes(join(dir, 'mt', 'Build', 'abc123.mem.br'), future, future)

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
      [1536, '1.5 KB'],
      [1048576, '1.00 MB'],
      [2 * 1024 * 1024 * 1024, '2.00 GB'],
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

describe('renderBuildsPage hardening contracts', () => {
  function renderPage(): string {
    return normalizeHtml(
      renderBuildsPage({
        builds: [
          {
            name: 'plain',
            path: '/plain/',
            size: 100,
            compressionType: 'Uncompressed',
            modifiedAt: '2026-12-09T00:00:00.000Z',
            multithreaded: false,
            artifacts: [],
            warnings: [],
          },
        ],
        server: { ...TEST_SERVER, targetDir: root },
        targetDir: root,
        hasRootBuild: false,
      }),
    )
  }

  test('boot scripts apply the saved split in <head> and re-sync after the splitter', () => {
    const html = renderPage()
    const headEnd = html.indexOf('</head>')
    const splitterIndex = html.indexOf('id="pane-splitter"')
    // The storage key appears in the boot bundle (embedded twice) and the
    // client bundle; positions identify each embedding.
    const headBoot = html.indexOf('unity-serve.split')
    expect(headBoot).toBeGreaterThan(-1)
    expect(headBoot).toBeLessThan(headEnd)
    const bodyBoot = html.indexOf('unity-serve.split', splitterIndex)
    expect(bodyBoot).toBeGreaterThan(splitterIndex)
    // Both boot embeddings run before the client bundle.
    expect(bodyBoot).toBeLessThan(html.lastIndexOf('<script>'))
  })

  test('splitter SSR markup exposes a valid ARIA range as fallback', () => {
    const html = renderPage()
    expect(html).toContain('aria-valuemin="25"')
    expect(html).toContain('aria-valuemax="75"')
    expect(html).toContain('aria-valuenow="55"')
  })

  test('no inline script block contains a literal closing script sequence', () => {
    const html = renderPage()
    const blocks = html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)
    let count = 0
    for (const match of blocks) {
      count += 1
      expect((match[1] ?? '').toLowerCase()).not.toContain('</script')
    }
    expect(count).toBeGreaterThan(0)
  })

  test('exposes the status target element for client updates', () => {
    const html = renderPage()
    expect(html).toContain('id="status-target"')
  })
})

describe('renderBuildsPage interaction hardening markup', () => {
  const pageBuild = {
    name: 'plain',
    path: '/plain/',
    size: 100,
    compressionType: 'Uncompressed',
    modifiedAt: '2026-12-09T00:00:00.000Z',
    multithreaded: false,
    artifacts: [],
    warnings: [],
  }

  function renderPage(builds: readonly (typeof pageBuild)[]): string {
    return normalizeHtml(
      renderBuildsPage({
        builds,
        server: { ...TEST_SERVER, targetDir: root },
        targetDir: root,
        hasRootBuild: false,
      }),
    )
  }

  /** Extracts a tag's attribute text starting at the given id. */
  function tagAttributes(html: string, id: string): string {
    const start = html.indexOf(`id="${id}"`)
    expect(start).toBeGreaterThan(-1)
    return html.slice(start, html.indexOf('>', start))
  }

  test('status bar always carries the static server-events cadence text', () => {
    const html = renderPage([pageBuild])
    expect(html).toContain(
      '<span class="status-cadence">Live via server events</span>',
    )
  })

  test('freshness text is a wrapper containing the label with initial Connecting state', () => {
    const html = renderPage([pageBuild])
    expect(html).toMatch(
      /<span id="freshness-text"><span id="freshness-label">Connecting<\/span><\/span>/,
    )
    const indicator = tagAttributes(html, 'freshness-indicator')
    expect(indicator).toContain('class="freshness is-connecting"')
    expect(indicator).toContain('aria-live="polite"')
    // The live region carries the derived reason in its title.
    expect(indicator).toMatch(/title="[^"]+"/)
  })

  test('build list holds options only and the empty state is a hidden sibling', () => {
    const html = renderPage([pageBuild])
    const listStart = html.indexOf('id="build-list"')
    const emptyStart = html.indexOf('id="build-empty"')
    expect(listStart).toBeGreaterThan(-1)
    expect(emptyStart).toBeGreaterThan(listStart)
    const between = html.slice(listStart, emptyStart)
    expect(between).not.toContain('empty-state')
    expect(between.match(/role="option"/g)?.length).toBe(1)
    expect(tagAttributes(html, 'build-list')).not.toContain('hidden')
    expect(tagAttributes(html, 'build-empty')).toContain('hidden')
    expect(tagAttributes(html, 'build-empty')).toContain('tabindex="-1"')
  })

  test('no builds render a hidden list and a visible empty-state sibling', () => {
    const html = renderPage([])
    const listStart = html.indexOf('id="build-list"')
    const emptyStart = html.indexOf('id="build-empty"')
    expect(emptyStart).toBeGreaterThan(listStart)
    expect(html.slice(listStart, emptyStart)).not.toContain('role="option"')
    expect(tagAttributes(html, 'build-list')).toContain('hidden')
    expect(tagAttributes(html, 'build-empty')).not.toContain('hidden')
    expect(html).toContain('No Unity WebGL builds found in this directory.')
  })

  test('Unity chrome is present without mono or duplicate inspector subtitles', () => {
    const html = renderPage([pageBuild])
    expect(html).toContain('<header class="window-tabs">')
    expect(html).toContain('<div class="pane-titlebar">')
    expect(html).toContain('aria-selected="true"')
    expect(html).not.toContain('toolbar-title')
    expect(html).not.toContain('inspector-subtitle')
    expect(html).not.toContain('class="mono"')
  })

  test('the artifact scroll region is focusable and accessibly named', () => {
    const html = renderPage([pageBuild])
    expect(html).toContain(
      '<div class="section-body" tabindex="0" role="region" aria-label="Artifacts">',
    )
  })

  test('an empty inspector retains its titlebar and guidance', () => {
    const html = renderPage([])
    expect(html).toContain('class="inspector-header"')
    expect(html).toContain('class="inspector-title"')
    expect(html).toContain(
      'Select a build to inspect its artifacts and headers.',
    )
  })

  test('refresh button exposes the idle title for the client gate', () => {
    const html = renderPage([pageBuild])
    const button = tagAttributes(html, 'refresh-btn')
    expect(button).toContain('title="Refresh builds and server info"')
  })
})
