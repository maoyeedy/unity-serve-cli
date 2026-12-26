import { describe, expect, test } from 'bun:test'
import type { BuildInfo } from '../src/scanner.ts'
import {
  acquireRefreshGate,
  applyBuildsPayload,
  buildLabel,
  buildTotals,
  clampSplitPct,
  DEFAULT_SORT,
  filterAndSortBuilds,
  effectiveSplitPct,
  exampleCommand,
  foldoutKeyAction,
  formatModifiedAt,
  nextSelectionIndex,
  presentFreshness,
  releaseRefreshGate,
  shownBuild,
  structuralFocusTarget,
  sortWords,
  toggleSort,
} from '../src/ui/format.ts'
import type {
  FreshnessInput,
  SortDir,
  SortKey,
  SortState,
} from '../src/ui/types.ts'
import type { FreshnessPresentation } from '../src/ui/format.ts'
import { escapeInlineScript, renderBuildsPage } from '../src/ui/render.ts'

describe('formatModifiedAt renders the local time of this PC', () => {
  // [fixed timezone, instant, wall time there]
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['Pacific/Kiritimati', '2026-12-09T23:30:00.000Z', '2026-12-10 13:30'],
    ['Asia/Kolkata', '2026-12-09T09:00:00.000Z', '2026-12-09 14:30'],
  ]
  for (const [zone, instant, expected] of cases) {
    test(`${instant} is ${expected} in ${zone}`, () => {
      const previous = process.env.TZ
      process.env.TZ = zone
      try {
        expect(formatModifiedAt(instant)).toBe(expected)
      } finally {
        if (previous === undefined) delete process.env.TZ
        else process.env.TZ = previous
      }
    })
  }

  test('keeps the unknown fallback for invalid input', () => {
    expect(formatModifiedAt('not-a-date')).toBe('Unknown')
  })
})

describe('clampSplitPct clamps requests to the allowed range', () => {
  const cases: ReadonlyArray<readonly [number, number]> = [
    [10, 25],
    [25, 25],
    [55, 55],
    [75, 75],
    [90, 75],
    [Number.NaN, 60],
    [Number.POSITIVE_INFINITY, 60],
  ]
  for (const [input, expected] of cases) {
    test(`clampSplitPct(${input}) === ${expected}`, () => {
      expect(clampSplitPct(input)).toBe(expected)
    })
  }
})

describe('effectiveSplitPct clamps the request to available pixels', () => {
  // [requested pct, workspace px, expected effective pct]
  const cases: ReadonlyArray<readonly [number, number, number]> = [
    [25, 1000, 25],
    [55, 1000, 55],
    // 75% of 1000px leaves only 242px for the inspector (< 340px minimum).
    [75, 1000, 65.2],
    // 25% of 800px is 200px (< 220px minimum for the builds pane).
    [25, 800, 27.5],
    // 75% of 800px leaves 192px for the inspector.
    [75, 800, 56.5],
    // Very narrow workspace: both minimums cannot hold, inspector wins.
    [55, 500, 30.4],
    // Requests outside the percentage range clamp first.
    [10, 1000, 25],
    [95, 1000, 65.2],
  ]
  for (const [requested, width, expected] of cases) {
    test(`effectiveSplitPct(${requested}, ${width}) === ${expected}`, () => {
      expect(effectiveSplitPct(requested, width)).toBeCloseTo(expected, 6)
    })
  }

  test('returns the clamped percentage when the width is unknown', () => {
    expect(effectiveSplitPct(90, 0)).toBe(75)
    expect(effectiveSplitPct(10, -5)).toBe(25)
  })
})

describe('nextSelectionIndex maps keys to list positions', () => {
  // [count, current, key, pageSize, expected]
  const cases: ReadonlyArray<
    readonly [number, number, string, number, number | null]
  > = [
    [5, 2, 'ArrowDown', 2, 3],
    [5, 2, 'ArrowUp', 2, 1],
    [5, 2, 'Home', 2, 0],
    [5, 2, 'End', 2, 4],
    [5, 2, 'PageDown', 2, 4],
    [5, 2, 'PageUp', 2, 0],
    [5, 4, 'ArrowDown', 2, 4],
    [5, 0, 'ArrowUp', 2, 0],
    [5, -1, 'ArrowDown', 2, 0],
    [5, -1, 'ArrowUp', 2, 0],
    [5, -1, 'PageDown', 2, 1],
    [5, 2, 'Enter', 2, null],
    [0, -1, 'ArrowDown', 2, null],
  ]
  for (const [count, current, key, pageSize, expected] of cases) {
    test(`nextSelectionIndex(${count}, ${current}, ${key}) === ${expected}`, () => {
      expect(nextSelectionIndex(count, current, key, pageSize)).toBe(expected)
    })
  }
})

function makeBuild(path: string, name = path): BuildInfo {
  return {
    name,
    path,
    size: 100,
    compressionType: 'Uncompressed',
    modifiedAt: '2026-12-09T00:00:00.000Z',
    multithreaded: false,
    artifacts: [],
    warnings: [],
  }
}

describe('applyBuildsPayload reconciles SSE and refresh payloads', () => {
  test('keeps the selection while its build still exists', () => {
    const result = applyBuildsPayload(
      { builds: [makeBuild('/a/'), makeBuild('/b/')], selectedPath: '/b/' },
      {
        targetDir: 'D:/unity',
        hasRootBuild: false,
        builds: [makeBuild('/a/'), makeBuild('/b/'), makeBuild('/c/')],
      },
    )
    expect(result.selectedPath).toBe('/b/')
    expect(result.targetDir).toBe('D:/unity')
    expect(result.hasRootBuild).toBe(false)
    expect(result.builds.map((b) => b.path)).toEqual(['/a/', '/b/', '/c/'])
  })

  test('resets the selection to the first build when it disappeared', () => {
    const result = applyBuildsPayload(
      { builds: [makeBuild('/a/')], selectedPath: '/gone/' },
      {
        targetDir: 'D:/unity',
        hasRootBuild: false,
        builds: [makeBuild('/a/'), makeBuild('/b/')],
      },
    )
    expect(result.selectedPath).toBe('/a/')
  })

  test('handles the root-build transition deterministically', () => {
    const result = applyBuildsPayload(
      { builds: [makeBuild('/app/')], selectedPath: '/app/' },
      {
        targetDir: 'D:/unity',
        hasRootBuild: true,
        builds: [makeBuild('/', 'root')],
      },
    )
    expect(result.selectedPath).toBe('/')
    expect(result.hasRootBuild).toBe(true)
  })

  test('selects nothing when the payload has no builds', () => {
    const result = applyBuildsPayload(
      { builds: [makeBuild('/a/')], selectedPath: '/a/' },
      { targetDir: 'D:/unity', hasRootBuild: false, builds: [] },
    )
    expect(result.selectedPath).toBeNull()
    expect(result.builds).toEqual([])
  })
})

// Two folders called WebGL, one name per column that tells the rows apart.
const LIST: BuildInfo[] = [
  ['/Other/WebGL/', 'WebGL', 100, 'Uncompressed', '2026-12-22T00:00:00.000Z'],
  ['/beta/', 'beta', 300, 'Gzip', '2026-12-20T00:00:00.000Z'],
  ['/Nested/WebGL/', 'WebGL', 100, 'Brotli', '2026-12-20T00:00:00.000Z'],
].map(([path, name, size, compressionType, modifiedAt]) => ({
  ...makeBuild(String(path), String(name)),
  size: Number(size),
  compressionType: String(compressionType),
  modifiedAt: String(modifiedAt),
}))

describe('the list sorts by any column, both ways, ties by name', () => {
  const [other, beta, nested] = ['Other/WebGL', 'beta', 'Nested/WebGL']
  // [column, direction, expected order]
  const cases: ReadonlyArray<
    readonly [SortKey, SortDir, readonly (string | undefined)[]]
  > = [
    ['name', 'asc', [beta, nested, other]],
    ['name', 'desc', [other, nested, beta]],
    ['compression', 'asc', [nested, beta, other]],
    ['compression', 'desc', [other, beta, nested]],
    ['modified', 'desc', [other, beta, nested]],
    ['modified', 'asc', [beta, nested, other]],
    ['size', 'desc', [beta, nested, other]],
    ['size', 'asc', [nested, other, beta]],
  ]
  for (const [key, dir, expected] of cases) {
    test(`${key} ${dir}`, () => {
      expect(filterAndSortBuilds(LIST, '', key, dir).map(buildLabel)).toEqual(
        expected as string[],
      )
    })
  }

  test('newest first at the start', () => {
    expect(DEFAULT_SORT).toEqual({ key: 'modified', dir: 'desc' })
  })

  // [current, clicked column, next]
  const clicks: ReadonlyArray<readonly [SortState, SortKey, SortState]> = [
    [DEFAULT_SORT, 'modified', { key: 'modified', dir: 'asc' }],
    [DEFAULT_SORT, 'name', { key: 'name', dir: 'asc' }],
    [DEFAULT_SORT, 'compression', { key: 'compression', dir: 'asc' }],
    [DEFAULT_SORT, 'size', { key: 'size', dir: 'desc' }],
    [{ key: 'name', dir: 'desc' }, 'name', { key: 'name', dir: 'asc' }],
  ]
  for (const [current, key, next] of clicks) {
    test(`a click on ${key} from ${current.key} ${current.dir}`, () => {
      expect(toggleSort(current, key)).toEqual(next)
    })
  }

  const worded: ReadonlyArray<readonly [SortState, string]> = [
    [DEFAULT_SORT, 'Newest first'],
    [{ key: 'modified', dir: 'asc' }, 'Oldest first'],
    [{ key: 'size', dir: 'desc' }, 'Largest first'],
    [{ key: 'size', dir: 'asc' }, 'Smallest first'],
    [{ key: 'compression', dir: 'asc' }, 'By compression'],
  ]
  for (const [sort, words] of worded) {
    test(`a hidden column's order reads "${words}"`, () => {
      expect(sortWords(sort)).toBe(words)
    })
  }
})

describe('builds are called by their folders below the served one', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['/', 'Builds', 'Builds'],
    ['/beta/', 'beta', 'beta'],
    ['/Nested/QA%20Candidate/', 'QA Candidate', 'Nested/QA Candidate'],
    ['/100%/', '100%', '100%'],
  ]
  for (const [path, name, expected] of cases) {
    test(`${path} is ${expected}`, () => {
      expect(buildLabel({ path, name })).toBe(expected)
    })
  }

  test('the filter finds a build by the label it shows', () => {
    expect(
      filterAndSortBuilds(LIST, 'nested/web', 'name').map(buildLabel),
    ).toEqual(['Nested/WebGL'])
  })
})

describe('a filter hides the chosen build only while it lasts', () => {
  // [query, chosen, shown]
  const cases: ReadonlyArray<readonly [string, string, string | null]> = [
    ['', '/beta/', '/beta/'],
    ['nested', '/beta/', '/Nested/WebGL/'],
    ['no such build', '/beta/', null],
  ]
  for (const [query, chosen, shown] of cases) {
    test(`${JSON.stringify(query)} shows ${shown}`, () => {
      const visible = filterAndSortBuilds(LIST, query, 'modified')
      expect(shownBuild(visible, chosen)?.path ?? null).toBe(shown)
    })
  }
})

describe('the total counts builds and bytes, or filter matches', () => {
  // [builds, visible, query, expected]
  const cases: ReadonlyArray<readonly [BuildInfo[], number, string, string]> = [
    [[], 0, '', '0 builds'],
    [LIST.slice(0, 1), 1, '', '1 build, 100 B'],
    [LIST, 3, '', '3 builds, 500 B'],
    [LIST, 1, 'beta', '1 of 3 builds'],
  ]
  for (const [builds, visible, query, expected] of cases) {
    test(expected, () => {
      expect(buildTotals(builds, visible, query)).toBe(expected)
    })
  }
})

describe('escapeInlineScript prevents script-element termination', () => {
  test('escapes a literal closing script sequence', () => {
    expect(escapeInlineScript('a</script>b')).toBe('a<\\/script>b')
  })

  test('escapes case variants of the closing tag', () => {
    expect(escapeInlineScript('x</SCRIPT>y')).toBe('x<\\/SCRIPT>y')
    expect(escapeInlineScript('x</Script>y')).toBe('x<\\/Script>y')
  })

  test('leaves script without a closing sequence untouched', () => {
    expect(escapeInlineScript('const a = 1;')).toBe('const a = 1;')
    // An already escaped sequence is not double-escaped.
    expect(escapeInlineScript('a<\\/script>b')).toBe('a<\\/script>b')
  })

  test('escaped output is still equivalent JavaScript string content', () => {
    // '<\/script' inside a JS string literal evaluates to '</script'.
    const escaped = escapeInlineScript('"</script>"')
    expect(escaped).toBe('"<\\/script>"')
    expect(eval(escaped)).toBe('</script>')
  })
})

describe('presentFreshness derives spec labels with the spec priority', () => {
  const base: FreshnessInput = {
    connection: 'open',
    refreshing: false,
    buildsFailed: false,
    serverFailed: false,
    updated: false,
  }
  // [input overrides, expected label, expected state class]
  const cases: ReadonlyArray<
    readonly [
      Partial<FreshnessInput>,
      string,
      FreshnessPresentation['stateClass'],
    ]
  > = [
    // Connection loss and unavailability outrank everything.
    [{ connection: 'closed' }, 'Reconnecting', 'is-reconnecting'],
    [
      {
        connection: 'closed',
        refreshing: true,
        buildsFailed: true,
        serverFailed: true,
        updated: true,
      },
      'Reconnecting',
      'is-reconnecting',
    ],
    [{ connection: 'unavailable' }, 'Live updates unavailable', 'is-stale'],
    [
      { connection: 'unavailable', refreshing: true, updated: true },
      'Live updates unavailable',
      'is-stale',
    ],
    [{ connection: 'unsupported' }, 'Live updates unavailable', 'is-stale'],
    [
      { connection: 'unsupported', refreshing: true, updated: true },
      'Live updates unavailable',
      'is-stale',
    ],
    // Refresh activity outranks failures and the updated flag.
    [{ refreshing: true }, 'Refreshing', 'is-refreshing'],
    [
      {
        refreshing: true,
        buildsFailed: true,
        serverFailed: true,
        updated: true,
      },
      'Refreshing',
      'is-refreshing',
    ],
    // Per-target failures outrank the updated flag.
    [{ buildsFailed: true, serverFailed: true }, 'Refresh failed', 'is-stale'],
    [
      { buildsFailed: true, serverFailed: true, updated: true },
      'Refresh failed',
      'is-stale',
    ],
    [{ buildsFailed: true }, 'Builds refresh failed', 'is-stale'],
    [
      { buildsFailed: true, updated: true },
      'Builds refresh failed',
      'is-stale',
    ],
    [{ serverFailed: true }, 'Server refresh failed', 'is-stale'],
    [
      { serverFailed: true, updated: true },
      'Server refresh failed',
      'is-stale',
    ],
    // The updated flag outranks watching/connecting.
    [{ updated: true }, 'Up to date', 'is-updated'],
    [{ updated: true, connection: 'connecting' }, 'Up to date', 'is-updated'],
    [{ connection: 'connecting' }, 'Connecting', 'is-connecting'],
    [{}, 'Watching', 'is-watching'],
  ]
  for (const [overrides, label, stateClass] of cases) {
    test(`presentFreshness(${JSON.stringify(overrides)}) -> ${label}`, () => {
      const result = presentFreshness({ ...base, ...overrides })
      expect(result.label).toBe(label)
      expect(result.stateClass).toBe(stateClass)
      // Every state carries a reason for the live region title.
      expect(result.reason.length).toBeGreaterThan(0)
    })
  }

  test('distinguishes permanent channel failure from missing browser support', () => {
    expect(
      presentFreshness({ ...base, connection: 'unavailable' }).reason,
    ).toBe('Live update channel closed; reload or restart the server')
    expect(
      presentFreshness({ ...base, connection: 'unsupported' }).reason,
    ).toBe('Live updates are unavailable in this browser')
  })
})

describe('structural focus follows list and empty-state transitions', () => {
  // [visible count, focus in list, focus in empty, expected focus target]
  const cases: ReadonlyArray<
    readonly [number, boolean, boolean, 'list' | 'empty' | null]
  > = [
    [0, true, false, 'empty'],
    [0, false, true, 'empty'],
    [0, false, false, null],
    [1, false, true, 'list'],
    [1, true, false, null],
    [1, false, false, null],
  ]
  for (const [visibleCount, focusInList, focusInEmpty, expected] of cases) {
    test(`structuralFocusTarget(${visibleCount}, ${focusInList}, ${focusInEmpty}) -> ${expected}`, () => {
      expect(
        structuralFocusTarget(visibleCount, focusInList, focusInEmpty),
      ).toBe(expected)
    })
  }
})

describe('refresh gate permits one request pair in flight', () => {
  test('reentry while busy is ignored until release', () => {
    const gate = { busy: false }
    expect(acquireRefreshGate(gate)).toBe(true)
    expect(gate.busy).toBe(true)
    expect(acquireRefreshGate(gate)).toBe(false)
    expect(acquireRefreshGate(gate)).toBe(false)
    releaseRefreshGate(gate)
    expect(gate.busy).toBe(false)
    expect(acquireRefreshGate(gate)).toBe(true)
  })

  test('release is safe when idle', () => {
    const gate = { busy: false }
    releaseRefreshGate(gate)
    expect(gate.busy).toBe(false)
    expect(acquireRefreshGate(gate)).toBe(true)
  })
})

describe('foldoutKeyAction maps arrow keys to details transitions', () => {
  // [key, details open, expected next open state or null when unhandled]
  const cases: ReadonlyArray<readonly [string, boolean, boolean | null]> = [
    ['ArrowRight', false, true],
    ['ArrowRight', true, null],
    ['ArrowLeft', true, false],
    ['ArrowLeft', false, null],
    // Native Enter/Space and unrelated keys are never handled.
    ['Enter', false, null],
    ['Enter', true, null],
    [' ', false, null],
    [' ', true, null],
    ['ArrowDown', false, null],
  ]
  for (const [key, open, expected] of cases) {
    test(`foldoutKeyAction(${JSON.stringify(key)}, ${open}) === ${expected}`, () => {
      expect(foldoutKeyAction(key, open)).toBe(expected)
    })
  }
})

describe('the example command names the release channel of the version', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['2.0.0', 'npx lanyard-webgl "path/to/Builds"'],
    ['2.1.0-rc.1', 'npx lanyard-webgl@next "path/to/Builds"'],
  ]
  for (const [version, expected] of cases) {
    test(`${version} -> ${expected}`, () => {
      expect(exampleCommand(version)).toBe(expected)
    })
  }
})

describe('nothing a rebuild adds to a build comes before Launch Build', () => {
  const html = renderBuildsPage({
    builds: [
      {
        name: 'game',
        path: '/game/',
        size: 10,
        compressionType: 'Brotli',
        modifiedAt: '2026-12-01T00:00:00.000Z',
        multithreaded: true,
        artifacts: [
          {
            name: 'game.worker.js',
            kind: 'other',
            size: 10,
            encoding: null,
          },
        ],
        warnings: [
          {
            code: 'mt-disabled',
            severity: 'warning',
            message: 'FAULT-TEXT',
          },
        ],
      },
    ],
    server: {
      name: 'lanyard',
      hostname: 'localhost',
      port: 8080,
      targetDir: 'Builds',
      lanUrls: [],
      version: '2.0.0',
      localUrl: 'http://localhost:8080/',
      enableCORS: false,
      enableWasmMultithreading: false,
    },
    targetDir: 'Builds',
    hasRootBuild: false,
  }).split('<script id="lanyard-state"')[0]!
  const launch = html.indexOf('data-action="launch"')
  const added = {
    'a file row': html.indexOf('class="u-art-file'),
    'a warning': html.indexOf('<span>FAULT-TEXT'),
  }
  for (const [what, at] of Object.entries(added)) {
    test(what, () => {
      expect(launch).toBeGreaterThan(-1)
      expect(at).toBeGreaterThan(launch)
    })
  }
})
