import { describe, expect, test } from 'bun:test'
import type { BuildInfo } from '../src/scanner.ts'
import {
  applyBuildsPayload,
  clampSplitPct,
  effectiveSplitPct,
  formatModifiedAt,
  nextSelectionIndex,
  rowIdForPath,
} from '../src/ui/format.ts'
import { escapeInlineScript } from '../src/ui/render.ts'

describe('formatModifiedAt renders explicit UTC', () => {
  test('uses UTC fields even when the local timezone is UTC+14', () => {
    const previous = process.env.TZ
    process.env.TZ = 'Pacific/Kiritimati'
    try {
      expect(formatModifiedAt('2026-12-09T23:30:00.000Z')).toBe(
        '2026-12-09 23:30',
      )
      expect(formatModifiedAt('2026-12-09T00:00:00.000Z')).toBe(
        '2026-12-09 00:00',
      )
    } finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  })

  test('keeps the unknown fallback for invalid input', () => {
    expect(formatModifiedAt('not-a-date')).toBe('Unknown')
  })
})

describe('rowIdForPath is collision-resistant', () => {
  test('distinct paths that collided under the 31-multiplier hash differ', () => {
    // '/Aa/' and '/BB/' produced the same id with the previous hash.
    expect(rowIdForPath('/Aa/')).not.toBe(rowIdForPath('/BB/'))
  })

  test('is deterministic for SSR and client and stays a valid id', () => {
    const first = rowIdForPath('/has%20space/')
    expect(rowIdForPath('/has%20space/')).toBe(first)
    expect(first).toMatch(/^build-row-[a-z0-9]+$/)
  })
})

describe('clampSplitPct clamps requests to the allowed range', () => {
  const cases: ReadonlyArray<readonly [number, number]> = [
    [10, 25],
    [25, 25],
    [55, 55],
    [75, 75],
    [90, 75],
    [Number.NaN, 55],
    [Number.POSITIVE_INFINITY, 55],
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
    // 75% of 1000px leaves only 244px for the inspector (< 260px minimum).
    [75, 1000, 73.4],
    // 25% of 800px is 200px (< 220px minimum for the builds pane).
    [25, 800, 27.5],
    // 75% of 800px leaves 194px for the inspector.
    [75, 800, 66.75],
    // Very narrow workspace: both minimums cannot hold, inspector wins.
    [55, 500, 46.8],
    // Requests outside the percentage range clamp first.
    [10, 1000, 25],
    [95, 1000, 73.4],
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
