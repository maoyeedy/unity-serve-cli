import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Executable design contract for the Unity frontend. Expected floors and
// pair roles are spec literals from DESIGN.md and the pre-code contrast
// plan; actual colors are read from the shipped theme CSS, the frame CSS,
// the component scoped styles, and DESIGN.md in this repo. The parsed
// `--token: value;` format of the theme files is intentional and stays
// tested here.

const ROOT = join(import.meta.dir, '..')
const THEMES = ['unity-dark', 'unity-light', 'minimal'] as const
type Theme = (typeof THEMES)[number]

function readRepo(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf8')
}

const frameCss = readRepo('src/ui/styles/layout.css')

/**
 * Extracts the scoped <style> block of a component with :global(...)
 * wrappers stripped, so pins see the selectors as written.
 */
function readComponentStyles(file: string): string {
  const source = readRepo(`src/ui/${file}`)
  const styles = [...source.matchAll(/<style>([\s\S]*?)<\/style>/g)]
    .map((m) => m[1] ?? '')
    .join('\n')
  return styles.replace(/:global\(([^)]*)\)/g, '$1')
}

const componentCss = ['App.svelte', 'BuildsPane.svelte', 'InspectorPane.svelte']
  .map(readComponentStyles)
  .join('\n')

// Every skin pin below reads the frame CSS plus all component scoped
// styles: the skin moved out of layout.css into the components in
// migration slice 3, and shared primitives live in App.svelte's :global
// layer.
const allCss = [frameCss, componentCss].join('\n')
const designMarkdown = readRepo('DESIGN.md')
const themeCss: Record<Theme, string> = {
  'unity-dark': readRepo('src/ui/themes/unity-dark.css'),
  'unity-light': readRepo('src/ui/themes/unity-light.css'),
  minimal: readRepo('src/ui/themes/minimal.css'),
}

function captures(css: string, re: RegExp): string[] {
  const out: string[] = []
  for (const match of css.matchAll(re)) {
    const group = match[1]
    if (group !== undefined) out.push(group)
  }
  return out
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

/** Parses the shipped `:root { --token: value; }` custom-property format. */
function parseTokens(css: string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1]
    const value = match[2]
    if (name !== undefined && value !== undefined) {
      tokens[name] = normalize(value)
    }
  }
  return tokens
}

const DESIGN_SECTIONS: Record<string, Theme> = {
  'Unity Dark': 'unity-dark',
  'Unity Light': 'unity-light',
  Minimal: 'minimal',
}

/** Collects `--token: value` pins per theme section of DESIGN.md. */
function parseDesignPins(
  markdown: string,
): Record<Theme, Record<string, string>> {
  const pins = {} as Record<Theme, Record<string, string>>
  const headings = [...markdown.matchAll(/^### (.+)$/gm)]
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i]
    if (!heading || heading.index === undefined) continue
    const name = heading[1]?.trim()
    const theme = name === undefined ? undefined : DESIGN_SECTIONS[name]
    if (theme === undefined) continue
    const start = heading.index + heading[0].length
    const next = headings[i + 1]
    const end = next && next.index !== undefined ? next.index : markdown.length
    const section = markdown.slice(start, end)
    const sectionPins: Record<string, string> = {}
    for (const pin of section.matchAll(/`(--[a-z0-9-]+):\s*([^`]+)`/g)) {
      const token = pin[1]
      const value = pin[2]
      if (token !== undefined && value !== undefined) {
        sectionPins[token] = normalize(value)
      }
    }
    pins[theme] = sectionPins
  }
  return pins
}

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  const digits = hex?.[1]
  if (digits !== undefined) {
    const full =
      digits.length === 3
        ? digits
            .split('')
            .map((c) => c + c)
            .join('')
        : digits
    return {
      r: Number.parseInt(full.slice(0, 2), 16),
      g: Number.parseInt(full.slice(2, 4), 16),
      b: Number.parseInt(full.slice(4, 6), 16),
      a: 1,
    }
  }
  const fn =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(
      value,
    )
  const r = fn?.[1]
  const g = fn?.[2]
  const b = fn?.[3]
  if (r !== undefined && g !== undefined && b !== undefined) {
    const a = fn?.[4]
    return {
      r: Number(r),
      g: Number(g),
      b: Number(b),
      a: a === undefined ? 1 : Number(a),
    }
  }
  throw new Error(`design-contract: unparseable color ${value}`)
}

function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a + bg.a * (1 - fg.a)
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 }
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
    a,
  }
}

function channelLuminance(channel: number): number {
  const s = channel / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

function luminance(color: Rgba): number {
  return (
    0.2126 * channelLuminance(color.r) +
    0.7152 * channelLuminance(color.g) +
    0.0722 * channelLuminance(color.b)
  )
}

/** WCAG 2.x contrast ratio, evaluated unrounded. */
function contrast(fg: Rgba, bg: Rgba): number {
  const l1 = luminance(fg)
  const l2 = luminance(bg)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

function requireToken(tokens: Record<string, string>, token: string): string {
  const value = tokens[token]
  if (value === undefined) {
    throw new Error(`design-contract: missing token ${token}`)
  }
  return value
}

function groundColor(tokens: Record<string, string>, ground: string): Rgba {
  if (ground === 'helpbox-composite') {
    // Alpha helpbox colors are composited over --bg-pane before measurement.
    return compositeOver(
      parseColor(requireToken(tokens, '--bg-helpbox')),
      parseColor(requireToken(tokens, '--bg-pane')),
    )
  }
  return parseColor(requireToken(tokens, `--${ground}`))
}

interface Pair {
  name: string
  fg: string
  bg: string
}

// Spec-literal pair inventory: 28 text pairs and 17 graphic pairs per
// theme (135 rows total), covering rest, hover, pressed, focus, selected,
// helpbox-composite, status, and required focus/state graphics.
const TEXT_PAIRS: readonly Pair[] = [
  { name: 'textDefault on bgWindow', fg: 'text-default', bg: 'bg-window' },
  { name: 'textDefault on bgPane', fg: 'text-default', bg: 'bg-pane' },
  { name: 'textDefault on bgToolbar', fg: 'text-default', bg: 'bg-toolbar' },
  { name: 'textDefault on bgTitlebar', fg: 'text-default', bg: 'bg-titlebar' },
  {
    name: 'textDefault on bgTitlebarHover',
    fg: 'text-default',
    bg: 'bg-titlebar-hover',
  },
  { name: 'textDefault on bgAltRow', fg: 'text-default', bg: 'bg-alt-row' },
  { name: 'textDefault on rowHover', fg: 'text-default', bg: 'row-hover' },
  {
    name: 'textDefault on rowHoverAlt',
    fg: 'text-default',
    bg: 'row-hover-alt',
  },
  { name: 'textLabel on bgWindow', fg: 'text-label', bg: 'bg-window' },
  { name: 'textLabel on bgPane', fg: 'text-label', bg: 'bg-pane' },
  { name: 'textLabel on bgToolbar', fg: 'text-label', bg: 'bg-toolbar' },
  { name: 'textMuted on bgPane', fg: 'text-muted', bg: 'bg-pane' },
  { name: 'textMuted on bgToolbar', fg: 'text-muted', bg: 'bg-toolbar' },
  { name: 'textMuted on bgInput', fg: 'text-muted', bg: 'bg-input' },
  { name: 'textBtn on bgBtn', fg: 'text-btn', bg: 'bg-btn' },
  { name: 'textBtn on bgBtnHover', fg: 'text-btn', bg: 'bg-btn-hover' },
  { name: 'textBtn on bgBtnPressed', fg: 'text-btn', bg: 'bg-btn-pressed' },
  { name: 'textDefault on bgInput', fg: 'text-default', bg: 'bg-input' },
  { name: 'textDefault on bgDropdown', fg: 'text-default', bg: 'bg-dropdown' },
  {
    name: 'selFocusedText on selFocused',
    fg: 'sel-focused-text',
    bg: 'sel-focused',
  },
  {
    name: 'selUnfocusedText on selUnfocused',
    fg: 'sel-unfocused-text',
    bg: 'sel-unfocused',
  },
  {
    name: 'textHelpbox on helpboxComposite',
    fg: 'text-helpbox',
    bg: 'helpbox-composite',
  },
  { name: 'textOk on bgPane', fg: 'text-ok', bg: 'bg-pane' },
  { name: 'textOk on bgToolbar', fg: 'text-ok', bg: 'bg-toolbar' },
  { name: 'textWarning on bgPane', fg: 'text-warning', bg: 'bg-pane' },
  { name: 'textWarning on bgToolbar', fg: 'text-warning', bg: 'bg-toolbar' },
  { name: 'textError on bgPane', fg: 'text-error', bg: 'bg-pane' },
  { name: 'textError on bgToolbar', fg: 'text-error', bg: 'bg-toolbar' },
]

// Structural and rest/hover control hairlines are supplemental texture:
// visible labels/content and context identify the controls (W3C WCAG 2.2
// Understanding 1.4.11, Boundaries and Hover states). Focus, helpbox, scroll,
// foldout, and required state marks keep the unrounded 3:1 floor.
const GRAPHIC_PAIRS: readonly Pair[] = [
  {
    name: 'borderInputFocus on bgInput',
    fg: 'border-input-focus',
    bg: 'bg-input',
  },
  {
    name: 'borderInputFocus on bgDropdown',
    fg: 'border-input-focus',
    bg: 'bg-dropdown',
  },
  {
    name: 'borderInputFocus on bgToolbar',
    fg: 'border-input-focus',
    bg: 'bg-toolbar',
  },
  {
    name: 'borderInputFocus on bgWindow',
    fg: 'border-input-focus',
    bg: 'bg-window',
  },
  {
    name: 'borderInputFocus on bgPane',
    fg: 'border-input-focus',
    bg: 'bg-pane',
  },
  {
    name: 'borderInputFocus on bgTitlebar',
    fg: 'border-input-focus',
    bg: 'bg-titlebar',
  },
  {
    name: 'borderHelpbox on helpboxComposite',
    fg: 'border-helpbox',
    bg: 'helpbox-composite',
  },
  { name: 'borderHelpbox on bgPane', fg: 'border-helpbox', bg: 'bg-pane' },
  { name: 'scrollThumb on bgPane', fg: 'scroll-thumb', bg: 'bg-pane' },
  {
    name: 'foldoutArrow on bgTitlebar',
    fg: 'foldout-arrow',
    bg: 'bg-titlebar',
  },
  {
    name: 'foldoutArrow on bgTitlebarHover',
    fg: 'foldout-arrow',
    bg: 'bg-titlebar-hover',
  },
  {
    name: 'iconGray on helpboxComposite',
    fg: 'icon-gray',
    bg: 'helpbox-composite',
  },
  { name: 'iconGray on bgToolbar', fg: 'icon-gray', bg: 'bg-toolbar' },
  {
    name: 'iconWarning on helpboxComposite',
    fg: 'icon-warning',
    bg: 'helpbox-composite',
  },
  { name: 'iconWarning on bgToolbar', fg: 'icon-warning', bg: 'bg-toolbar' },
  { name: 'iconOk on bgToolbar', fg: 'icon-ok', bg: 'bg-toolbar' },
  { name: 'iconOk on bgPane', fg: 'icon-ok', bg: 'bg-pane' },
]

const UNITY_DARK_TEXTURE_TOKENS = {
  '--border-window': '#242424',
  '--border-toolbar': '#232323',
  '--border-titlebar': '#1a1a1a',
} as const

describe('design contract', () => {
  test('inventory covers 28 text and 17 graphic pairs per theme (135 rows)', () => {
    expect(TEXT_PAIRS.length).toBe(28)
    expect(GRAPHIC_PAIRS.length).toBe(17)
    expect((TEXT_PAIRS.length + GRAPHIC_PAIRS.length) * THEMES.length).toBe(135)
  })

  test('Unity Dark structural hairlines use the preset literals', () => {
    const tokens = parseTokens(themeCss['unity-dark'])
    for (const [token, value] of Object.entries(UNITY_DARK_TEXTURE_TOKENS)) {
      expect(tokens[token], token).toBe(value)
    }
  })

  for (const theme of THEMES) {
    const tokens = parseTokens(themeCss[theme])

    describe(theme, () => {
      test('28 text pairs meet the unrounded 4.5:1 floor', () => {
        const failures: string[] = []
        for (const pair of TEXT_PAIRS) {
          const ratio = contrast(
            parseColor(requireToken(tokens, `--${pair.fg}`)),
            groundColor(tokens, pair.bg),
          )
          if (ratio < 4.5) {
            failures.push(`${pair.name}: ${ratio.toFixed(3)}:1`)
          }
        }
        expect(failures).toEqual([])
      })

      test('17 focus and required-state graphic pairs meet the unrounded 3:1 floor', () => {
        const failures: string[] = []
        for (const pair of GRAPHIC_PAIRS) {
          const ratio = contrast(
            parseColor(requireToken(tokens, `--${pair.fg}`)),
            groundColor(tokens, pair.bg),
          )
          if (ratio < 3) {
            failures.push(`${pair.name}: ${ratio.toFixed(3)}:1`)
          }
        }
        expect(failures).toEqual([])
      })
    })
  }

  describe('DESIGN.md token pins', () => {
    const pins = parseDesignPins(designMarkdown)

    test('every pinned value matches the shipped theme CSS', () => {
      for (const theme of THEMES) {
        const tokens = parseTokens(themeCss[theme])
        for (const [token, value] of Object.entries(pins[theme])) {
          expect(tokens[token], `${theme} ${token}`).toBe(value)
        }
      }
    })

    test('every shipped color token is pinned in DESIGN.md', () => {
      const nonColor = new Set(['--radius-control', '--control-height'])
      for (const theme of THEMES) {
        const tokens = parseTokens(themeCss[theme])
        for (const token of Object.keys(tokens)) {
          if (nonColor.has(token)) continue
          expect(pins[theme][token], `${theme} ${token} pinned`).toBeDefined()
        }
      }
    })
  })

  describe('token hygiene', () => {
    test('dead --text-focused and --icon-error tokens are removed', () => {
      for (const theme of THEMES) {
        const tokens = parseTokens(themeCss[theme])
        expect(tokens['--text-focused']).toBeUndefined()
        expect(tokens['--icon-error']).toBeUndefined()
      }
    })

    test('every theme token is consumed by layout.css', () => {
      const used = new Set(captures(allCss, /var\((--[a-z0-9-]+)\)/g))
      for (const theme of THEMES) {
        const tokens = parseTokens(themeCss[theme])
        for (const token of Object.keys(tokens)) {
          expect(
            used.has(token),
            `${theme} ${token} consumed in layout.css`,
          ).toBe(true)
        }
      }
    })

    test('every var() in layout.css resolves to a defined token', () => {
      const layoutLocal = new Set([
        '--shell-border-width',
        '--list-tracks',
        '--split-pct',
      ])
      const defined = new Set(layoutLocal)
      for (const theme of THEMES) {
        for (const token of Object.keys(parseTokens(themeCss[theme]))) {
          defined.add(token)
        }
      }
      for (const token of captures(allCss, /var\((--[a-z0-9-]+)\)/g)) {
        expect(defined.has(token), `layout.css var(${token}) defined`).toBe(
          true,
        )
      }
    })
  })

  describe('layout hooks', () => {
    test('selection uses stable fill and name underline without a rail', () => {
      expect(allCss).not.toMatch(/\.build-row::before/)
      expect(allCss).toMatch(
        /\.build-row\.is-selected\s*\{[^}]*background:\s*var\(--sel-unfocused\)/,
      )
      expect(allCss).toMatch(
        /\.builds-pane:focus-within \.build-row\.is-selected\s*\{[^}]*background:\s*var\(--sel-focused\)/,
      )
      expect(allCss).toMatch(
        /\.build-row\.is-selected \.build-name\s*\{[^}]*text-decoration:\s*underline/,
      )
      expect(allCss).toMatch(
        /\.build-row\s*\{[^}]*height:\s*24px;[^}]*min-height:\s*24px/,
      )
    })

    test('Unity window chrome uses a compact tab strip and pane titlebars', () => {
      expect(allCss).toMatch(
        /\.window-tabs\s*\{[^}]*background:\s*var\(--bg-tab\)/,
      )
      expect(allCss).toMatch(
        /\.window-tab\.is-active\s*\{[^}]*background:\s*var\(--bg-toolbar\)/,
      )
      expect(allCss).toMatch(
        /\.pane-titlebar\s*\{[^}]*background:\s*var\(--bg-titlebar\)/,
      )
      expect(allCss).toMatch(/\.toolbar\s*\{[^}]*min-height:\s*28px/)
      expect(allCss).not.toContain('.toolbar-title')
    })

    test('typography stays in the 12px sans scale without mono or heavy labels', () => {
      for (const theme of THEMES) {
        expect(parseTokens(themeCss[theme])['--font-mono']).toBeUndefined()
      }
      expect(allCss).not.toContain('var(--font-mono)')
      expect(allCss).not.toMatch(/font-size:\s*14px/)
      expect(allCss).not.toMatch(/font-weight:\s*(500|700)/)
      expect(allCss).toMatch(/\.build-name\s*\{[^}]*font-weight:\s*400/)
      expect(allCss).toMatch(/\.pane-columns\s*\{[^}]*font-weight:\s*400/)
    })

    test('mobile artifact tables scroll inside their section without crushed columns', () => {
      const mobile =
        /@media \(max-width: 768px\)([\s\S]*)$/.exec(allCss)?.[1] ?? ''
      expect(mobile).toMatch(/\.section-body\s*\{[^}]*overflow-x:\s*auto/)
      expect(mobile).toMatch(/\.artifact-table\s*\{[^}]*min-width:\s*600px/)
      expect(allCss).toMatch(
        /\.section-body:focus-visible\s*\{[^}]*outline-offset:\s*-2px/,
      )
      expect(mobile).toMatch(
        /\.artifact-table th:nth-child\(2\)[\s\S]*?white-space:\s*nowrap/,
      )
    })

    test('odd and even rows have distinct rest and hover fills', () => {
      expect(allCss).toMatch(
        /\.build-row:not\(\.is-selected\):nth-child\(even\)\s*\{[^}]*var\(--bg-alt-row\)/,
      )
      expect(allCss).toMatch(
        /\.build-row:not\(\.is-selected\):nth-child\(odd\):hover\s*\{[^}]*var\(--row-hover\)/,
      )
      expect(allCss).toMatch(
        /\.build-row:not\(\.is-selected\):nth-child\(even\):hover\s*\{[^}]*var\(--row-hover-alt\)/,
      )
    })

    test('hidden reliably hides #build-list and #build-empty', () => {
      const hidden =
        /#build-list\[hidden\],\s*#build-empty\[hidden\]\s*\{([^}]*)\}/.exec(
          allCss,
        )
      expect(hidden).not.toBeNull()
      expect(hidden?.[1]).toContain('display: none')
    })

    test('aria-disabled buttons dim only their colors and keep a full focus outline', () => {
      const disabled = /\.btn\[aria-disabled='true'\]\s*\{([^}]*)\}/.exec(
        allCss,
      )
      expect(disabled).not.toBeNull()
      const body = disabled?.[1] ?? ''
      expect(body).not.toMatch(/opacity\s*:/)
      expect(body).toContain(
        'color-mix(in srgb, var(--bg-btn) 40%, transparent)',
      )
      expect(body).toContain(
        'color-mix(in srgb, var(--border-btn) 40%, transparent)',
      )
      expect(body).toContain(
        'color-mix(in srgb, var(--text-btn) 40%, transparent)',
      )
      expect(body).toContain('cursor: not-allowed')
      const hover =
        /\.btn\[aria-disabled='true'\]:hover,\s*\.btn\[aria-disabled='true'\]:active\s*\{([^}]*)\}/.exec(
          allCss,
        )
      expect(hover?.[1]).toContain(
        'color-mix(in srgb, var(--bg-btn) 40%, transparent)',
      )
      expect(hover?.[1]).toContain(
        'color-mix(in srgb, var(--border-btn) 40%, transparent)',
      )
      expect(allCss).toMatch(
        /:focus-visible\s*\{[^}]*outline:\s*1px solid var\(--border-input-focus\)/,
      )
    })

    test('status cadence and freshness label reservation hooks exist', () => {
      expect(allCss).toMatch(
        /\.status-cadence\s*\{[^}]*var\(--text-muted\)[^}]*white-space:\s*nowrap/,
      )
      expect(allCss).toMatch(/#freshness-text\s*\{[^}]*display:\s*inline-grid/)
      expect(allCss).toMatch(
        /#freshness-label,\s*#freshness-text::after\s*\{[^}]*grid-area:\s*1\s*\/\s*1/,
      )
      expect(allCss).toMatch(
        /#freshness-text::after\s*\{[^}]*content:\s*'Live updates unavailable'[^}]*visibility:\s*hidden/,
      )
    })

    test('freshness marks use ok circle, neutral busy square, warning square', () => {
      const markRules: Array<[string, string, string]> = [
        ['.freshness.is-watching .freshness-mark', '--icon-ok', '50%'],
        ['.freshness.is-updated .freshness-mark', '--icon-ok', '50%'],
        ['.freshness.is-refreshing .freshness-mark', '--icon-gray', '0'],
        ['.freshness.is-connecting .freshness-mark', '--icon-gray', '0'],
        ['.freshness.is-stale .freshness-mark', '--icon-warning', '0'],
        ['.freshness.is-reconnecting .freshness-mark', '--icon-warning', '0'],
      ]
      for (const [selector, token, radius] of markRules) {
        const index = allCss.indexOf(selector)
        expect(index, selector).toBeGreaterThanOrEqual(0)
        const end = allCss.indexOf('}', index)
        const rule = allCss.slice(index, end)
        expect(rule).toContain(`var(${token})`)
        expect(rule).toContain(`border-radius: ${radius}`)
      }
      for (const busy of ['is-refreshing', 'is-connecting']) {
        const index = allCss.indexOf(`.freshness.${busy} .freshness-mark`)
        const end = allCss.indexOf('}', index)
        const rule = allCss.slice(index, end)
        expect(rule).not.toContain('--icon-ok')
        expect(rule).not.toContain('--sel-focused')
      }
    })

    test('action feedback defaults to muted with ok and error states', () => {
      const base = /\.action-feedback\s*\{([^}]*)\}/.exec(allCss)
      expect(base).not.toBeNull()
      expect(base?.[1]).toContain('var(--text-muted)')
      expect(base?.[1]).toContain('min-height: 18px')
      expect(allCss).toMatch(
        /\.action-feedback\[data-state='ok'\]\s*\{[^}]*var\(--text-ok\)/,
      )
      expect(allCss).toMatch(
        /\.action-feedback\[data-state='error'\]\s*\{[^}]*var\(--text-error\)/,
      )
    })

    test('splitter blue applies only to focus-visible and dragging', () => {
      expect(allCss).toMatch(
        /\.splitter:focus-visible,\s*\.splitter\.is-dragging\s*\{[^}]*var\(--border-input-focus\)/,
      )
      expect(allCss).not.toContain('.splitter:hover')
      expect(allCss).toMatch(/\.splitter\s*\{[^}]*cursor:\s*col-resize/)
    })
  })

  describe('shape and motion floors', () => {
    test('radius-control is 2px in every shipped theme', () => {
      for (const theme of THEMES) {
        expect(parseTokens(themeCss[theme])['--radius-control']).toBe('2px')
      }
    })

    test('control floors, reduced motion, and stacking are preserved', () => {
      expect(allCss).toContain('prefers-reduced-motion: reduce')
      expect(allCss).toContain('min-height: 26px')
      expect(allCss).toContain('min-height: 44px')
      for (const theme of THEMES) {
        expect(parseTokens(themeCss[theme])['--control-height']).toBe('24px')
      }
    })

    test('layout contains no box-shadow or gradient', () => {
      expect(allCss).not.toMatch(/box-shadow|gradient/i)
    })
  })
})
