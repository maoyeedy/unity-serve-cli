# Unity Serve design

Direction: Local Unity build inspector -- dense Editor-native discipline for finding, checking, and launching local WebGL builds.

This is the project design contract. Unity Editor Dark is the supported visual direction; the light and minimal token sheets are local prototyping hooks. Accessibility, honesty, function, performance, and mobile floors still apply.

## Subject and purpose

- Artifact: compact local app/tool, not a marketing page.
- Audience: a Unity developer serving WebGL builds on the local machine.
- Primary action: launch the selected build. Secondary actions: inspect artifacts and headers, filter, sort, copy URL, refresh, and resize panes.
- Signature move: a docked build list and inspector with a persisted, pre-paint, pixel-clamped splitter. It supports comparison and launch without page navigation.
- Window grammar: a static Build Browser tab, compact toolbar, Builds pane titlebar, inspector titlebar and foldouts, borderless splitter, and status bar. Empty pane space remains honest Editor space; no fabricated content or decorative cards fill it.

## Token architecture and paths

- Semantic color, type, radius, and control-height tokens live in `src/ui/themes/unity-dark.css`, `src/ui/themes/unity-light.css`, and `src/ui/themes/minimal.css`.
- Component consumption and the shared `--shell-border-width` token live in `src/ui/styles/layout.css`. The shell border is 0px; the boot script still reads the token when estimating workspace width.
- Offline Inter sources live as unwrapped base64 text in `src/ui/fonts/inter-regular.woff2.base64` and `src/ui/fonts/inter-semibold.woff2.base64`. Their SIL OFL 1.1 license is `FONT-LICENSE.txt`, included in the npm package. The subsets derive from Unity 7000.0.0b1 `Editor/Data/Resources/Fonts/Inter-Regular.ttf` and `Inter-SemiBold.ttf` using fonttools with ASCII `U+0020-007E`, no hinting, `kern/liga/clig/calt`, and name IDs 0-6; decoded sizes are pinned at 8,328 and 8,628 bytes. `FONT_CSS` has an independent 24 KiB budget.
- `scripts/build-ui.ts` validates the WOFF2 signatures and byte lengths, creates `FONT_CSS`, and writes `src/ui/assets.generated.ts`. Never edit generated output by hand; run `bun run build:ui` or `bun run build`.
- `src/ui/render.ts` inlines `FONT_CSS`, then the selected theme and layout. `src/app.ts` resolves the local theme query hook; unknown or absent values use `unity-dark`.
- The UI is served at `/` when the target is not itself a build, and always at `/__builds/`. A root build keeps `/` for the build and leaves the UI at `/__builds/`. Live data uses `/__api/builds`, `/__api/server`, and `/__api/events`.
- Split geometry is shared by `src/ui/boot.ts`, `src/ui/format.ts`, and `layout.css`. Change all three deliberately and run the split tests; do not change only the CSS percentage.
- `dist/cli.js` is a build output, not a token source.

## Color contract

Ratios use WCAG 2.x relative luminance. Alpha helpbox colors are composited over `--bg-pane` before measurement. Floors are evaluated without rounding. Text requires at least 4.5:1. Focus indicators, helpbox boundaries, scroll and foldout marks, and required state graphics require at least 3:1.

W3C WCAG 2.2 Understanding 1.4.11 (<https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast>) does not require a hit-area border when visible text or icons and surrounding context identify a control. Rest and hover borders here are supplemental; focus indication still requires 3:1, and hover treatments are supplemental rather than required state indicators.

Structural window, toolbar, titlebar, button, and input hairlines are depth texture, not the sole indicator of a control or state. Unity Dark pins those tokens to the preset literals instead of lifting them into a white wireframe. Selection also uses a name underline, so fill color is not the only cue. `test/design-contract.test.ts` is the executable inventory: 28 text and 17 graphic pairs per theme, 135 evaluations total.

### Unity Dark

- Type and grounds: `--font-sans: Inter, Verdana, system-ui, -apple-system, sans-serif`; `--bg-window: #383838`; `--bg-tab: #353535`; `--bg-pane: #282828`; `--bg-toolbar: #3c3c3c`; `--bg-titlebar: #3e3e3e`; `--bg-titlebar-hover: #474747`.
- Structural texture: `--border-window: #242424`; `--border-toolbar: #232323`; `--border-titlebar: #1a1a1a`. These dark 1px hairlines provide nesting depth without shadows or bright outlines.
- Buttons: `--bg-btn: #585858`; `--bg-btn-hover: #676767`; `--bg-btn-pressed: #46607c`; `--border-btn: #303030`; `--text-btn: #eeeeee`. Visible labels and toolbar/action context identify the controls; fill and weight carry hierarchy.
- Inputs and dropdown: `--bg-input: #2a2a2a`; `--bg-dropdown: #515151`; `--border-input: #212121`; `--border-input-hover: #656565`; `--border-input-focus: #81b4ff`. Visible values/placeholder and context identify the controls; the focus ring keeps the 3:1 floor.
- Selection: `--sel-focused: #2c5d87`; `--sel-focused-text: #ffffff`; `--sel-unfocused: #4d4d4d`; `--sel-unfocused-text: #eeeeee`. Full-row fill, a selected-name underline, and `aria-selected` carry state; there is no selection rail and color is not the only cue.
- Rows: `--bg-alt-row: #3f3f3f`; `--row-hover: #363636`; `--row-hover-alt: #4b4b4b`. Odd and even rest/hover fills remain distinct and text contrast stays above 4.5:1.
- Text roles: `--text-default: #d2d2d2`; `--text-label: #c4c4c4`; `--text-muted: #b0b0b0`; `--text-error: #ff8f88`; `--text-warning: #f4bc02`; `--text-ok: #14d368`.
- Icons and marks: `--icon-gray: #c4c4c4`; `--icon-warning: #ffc107`; `--icon-ok: #14d368`. Marks always have a word and sometimes a shape change; color is never the only signal.
- Helpbox: `--bg-helpbox: rgba(96, 96, 96, 0.204)`; `--border-helpbox: #808080`; `--text-helpbox: #d2d2d2`.
- Scroll and foldout marks: `--scroll-thumb: #747474`; `--foldout-arrow: #969696`.
- Shape: `--radius-control: 2px`; `--control-height: 24px`.

### Unity Light

- Type and grounds: `--font-sans: Inter, Verdana, system-ui, -apple-system, sans-serif`; `--bg-window: #c8c8c8`; `--bg-tab: #b6b6b6`; `--bg-pane: #a5a5a5`; `--bg-toolbar: #cbcbcb`; `--bg-titlebar: #cbcbcb`; `--bg-titlebar-hover: #d6d6d6`.
- Structural texture: `--border-window: #525252`; `--border-toolbar: #525252`; `--border-titlebar: #525252`.
- Buttons: `--bg-btn: #e4e4e4`; `--bg-btn-hover: #ececec`; `--bg-btn-pressed: #96c3fb`; `--border-btn: #525252`; `--text-btn: #090909`.
- Inputs and dropdown: `--bg-input: #f0f0f0`; `--bg-dropdown: #dfdfdf`; `--border-input: #525252`; `--border-input-hover: #3f3f3f`; `--border-input-focus: #003c88`.
- Selection: `--sel-focused: #3a72b0`; `--sel-focused-text: #ffffff`; `--sel-unfocused: #aeaeae`; `--sel-unfocused-text: #090909`.
- Rows: `--bg-alt-row: #cacaca`; `--row-hover: #9b9b9b`; `--row-hover-alt: #bdbdbd`.
- Text roles: `--text-default: #090909`; `--text-label: #090909`; `--text-muted: #2e2e2e`; `--text-error: #5a0000`; `--text-warning: #333308`; `--text-ok: #004313`.
- Icons and marks: `--icon-gray: #3d3d3d`; `--icon-warning: #725400`; `--icon-ok: #005e1b`.
- Helpbox: `--bg-helpbox: rgba(235, 235, 235, 0.204)`; `--border-helpbox: #3f3f3f`; `--text-helpbox: #161616`.
- Scroll and foldout marks: `--scroll-thumb: #525252`; `--foldout-arrow: #686868`.
- Shape: `--radius-control: 2px`; `--control-height: 24px`.

### Minimal

- Type and grounds: `--font-sans: system-ui, -apple-system, "Segoe UI", sans-serif`; `--bg-window: #f6f6f6`; `--bg-tab: #e5e7eb`; `--bg-pane: #ffffff`; `--bg-toolbar: #f2f2f2`; `--bg-titlebar: #f4f4f4`; `--bg-titlebar-hover: #eaeaea`.
- Structural texture: `--border-window: #888888`; `--border-toolbar: #888888`; `--border-titlebar: #777777`.
- Buttons: `--bg-btn: #ffffff`; `--bg-btn-hover: #f3f4f6`; `--bg-btn-pressed: #dce8fa`; `--border-btn: #777777`; `--text-btn: #1a1a1a`.
- Inputs and dropdown: `--bg-input: #ffffff`; `--bg-dropdown: #ffffff`; `--border-input: #888888`; `--border-input-hover: #666666`; `--border-input-focus: #005fcc`.
- Selection: `--sel-focused: #005fcc`; `--sel-focused-text: #ffffff`; `--sel-unfocused: #e5e7eb`; `--sel-unfocused-text: #1a1a1a`.
- Rows: `--bg-alt-row: #fafafa`; `--row-hover: #f5f5f5`; `--row-hover-alt: #f0f0f0`.
- Text roles: `--text-default: #1a1a1a`; `--text-label: #444444`; `--text-muted: #525252`; `--text-error: #b42318`; `--text-warning: #8a5300`; `--text-ok: #166534`.
- Icons and marks: `--icon-gray: #555555`; `--icon-warning: #b25e05`; `--icon-ok: #12813c`.
- Helpbox: `--bg-helpbox: #f8fafc`; `--border-helpbox: #64748b`; `--text-helpbox: #1e293b`.
- Scroll and foldout marks: `--scroll-thumb: #888888`; `--foldout-arrow: #666666`.
- Shape: `--radius-control: 2px`; `--control-height: 24px`.

All themes use square panes, a 2px control radius, and 24px controls. No box shadow, gradient, glow, rounded panel, outer window frame, bordered splitter, or selection rail is allowed.

## Type / Space / Shape / Motion

- Inter Regular 400 and SemiBold 600 are embedded as ASCII-subset WOFF2 data URLs with `unicode-range: U+0020-007E` and `font-display: block`. Non-ASCII build names use the preset fallback stack. No font CDN or network font request is allowed.
- Body, labels, paths, URLs, artifact names, and literal header values all use the sans stack at 12px with 18px leading. This UI has no code-display surface and no monospace or syntax-highlighting dependency.
- Tab, pane, inspector, and foldout titles use 12px with 20px leading. Semibold 600 is limited to the active tab, pane/inspector titles, top-level foldouts, helpbox icons, and the primary action. Build names and column labels are regular 400; the selected name adds an underline without changing font metrics. No rendered text is below 12px.
- Spacing uses the 4/8/12/16/32px rhythm, 18px inspector left padding, 8px group gaps, 24px list rows, a 28px toolbar, and compact pane titlebars. Field rows become one column at 768px.
- Controls alone use the 2px radius. Structural hairlines are 1px; the shell frame is 0px and the splitter is borderless. Inspector sections have one separating hairline, not doubled rules.
- Motion is limited to 120ms ease-out background-color and border-color transitions. `prefers-reduced-motion: reduce` removes them. No layout animation, pulsing busy mark, hover lift, or fade-up is allowed.
- Controls are at least 24px, 26px at narrow widths, and primary mobile actions are at least 44px. At 390px there must be no page-level horizontal scroll.

## Interaction invariants

1. **Stable geometry.** Hover, focus, pressed, selection, freshness, and copy feedback change only non-layout properties. Selection changes the fixed 24px row's fill, text color, and name underline, never its geometry or font metrics. Odd and even rows have distinct rest and hover fills. Switching selection or live state must not move panes, toolbars, field columns, the status URL, or focus.
2. **Status reservation.** `.status-cadence` always reads `Live via server events`. `#freshness-text` is an inline grid; `#freshness-label` and a hidden `::after` peer reading `Live updates unavailable` occupy the same cell, reserving the longest label at the actual rendered font metrics.
3. **Honest live state.** Freshness is derived from live connection, Refresh activity, per-target Refresh failures, and whether an update was applied. Reconnectable loss, permanent channel failure, and missing browser support take priority over busy; busy takes priority over failure; failure takes priority over updated/watching. Labels are `Connecting`, `Watching`, `Up to date`, `Refreshing`, `Reconnecting`, `Refresh failed`, `Builds refresh failed`, `Server refresh failed`, and `Live updates unavailable`. Every state has a reason in `title` and a word plus mark shape. A permanently closed channel and missing EventSource support share the unavailable label but keep distinct title reasons.
4. **Refresh serialization.** One Refresh gate permits one request pair in flight. Repeated pointer or keyboard activation is ignored while busy. The button retains focus with `aria-disabled="true"`, `aria-busy="true"`, and a `title` explaining that Refresh is already in progress. Label, fill, and border use 40% alpha while the focus outline remains at full strength. It is not hidden or replaced.
5. **SSE wins during Refresh.** A Refresh captures the builds version before fetching. An SSE builds payload advances that version; a Refresh payload from the older version is not applied. HTTP and parsing failures are recorded per target instead of being labeled `Up to date`. Refresh failure is not mislabeled as SSE reconnection.
6. **List semantics.** `#build-list` contains only `role="option"` rows or is empty. `#build-empty` is a focusable sibling with `tabindex="-1"` and holds explanatory text and Clear Filter. `hidden` toggles the two states. The list owns focus and `aria-activedescendant`; empty-state controls are not listbox children. SSR and client empty copy comes from `EMPTY_STATE_COPY`.
7. **Keyboard.** List Up/Down/Home/End/PageUp/PageDown retain their no-wrap behavior and Enter launches the selected build. Foldout Enter/Space retains native details behavior; Right expands a closed section and Left collapses an open section. Splitter arrows move 2%, Home/End jump to bounds, and double-click restores the default. Ctrl/Cmd+F focuses search. Escape clears a nonempty search and keeps focus in the input; when the search is already empty, Escape moves focus to the visible list or empty state.
8. **Focus and scroll.** Structural list reconciliation reuses row nodes and preserves scroll except for intentional filter/sort changes. If a focused list becomes empty, focus moves to `#build-empty`; if focused empty content is rebuilt, focus returns to `#build-empty` rather than `BODY`; if a focused empty state gains rows, focus returns to the list. Inspector rebuilds preserve section open state, vertical scroll, horizontal artifact-region scroll, and focus by action/region/section key. Busy Refresh does not blur the button or dim its focus outline. Focus outlines remain visible and unclipped; the artifact region uses an inward offset.
9. **Feedback honesty.** Copy feedback reserves its line box and uses `data-state="ok"` or `data-state="error"`; failure never uses ok green. Empty states name the action that fills them. Native tooltips are non-interactive and do not steal focus.
10. **Offline and mobile.** The UI makes no external requests, including font requests. At 390px the toolbar and status wrap, the splitter is hidden, and field rows stack. The artifact table keeps readable columns at a 600px minimum inside its own horizontally scrollable section body. That body is a named, focusable `Artifacts` region, so arrow keys scroll it without a pointer; Type and Encoding stay on one line, and the page itself never scrolls horizontally. Reduced motion never removes a state or content.
11. **Socket lifetime.** The SSE handler writes `: keepalive` comment frames every 5000ms by default, starting before the initial builds flush. A recursive timer schedules the next write only after the previous one settles; abort and the outer finally clear the timer, while a thrown write or observed aborted/closed state stops rescheduling. Hono currently swallows writer errors, so cleanup after a low-level write failure relies on runtime abort propagation. Comments carry no event name or id and do not advance the builds sequence. `sseHeartbeatMs` allows deterministic short-interval tests. Bun uses `idleTimeout: 255` seconds rather than disabling idle protection for ordinary connections. The Node streaming path needs no timeout change.

## Design review

- Tabs, dense hairlines, titlebars, and Inter are subject requirements from the Unity Editor preset, not generic defaults. Structural and rest/hover control hairlines stay dark under the W3C visible-content boundary rule; focus and required state graphics retain measured contrast floors.
- Mono is removed because there is no code-display surface. No decorative numbering, eyebrows, all-caps labels, fake tabs, dead menus, or syntax highlighting are introduced.
- One radius and one accent role are used. Blue remains limited to focus, pressed, and selected.
- Unity overrides the house filled-primary rule: Launch Build uses weight and placement, not an accent-filled button. Refresh remains secondary.
- Grey unfocused selection is intentional Unity grammar. Full-row fill, the name underline, and `aria-selected` keep it distinct from 40% disabled Refresh without a white rail.
- Busy uses a neutral mark and word, never the ok green or selected blue. No pulsing dot or decorative motion is added.
- No shadows, gradients, glass, cards, hero, fake content, external fonts, or unverified performance/security claims are allowed.

## Verification and evidence

Focused contracts: `bun test test/design-contract.test.ts test/font-contract.test.ts test/homepage.test.ts`. Full gate: `bun run check`, including build, typecheck, lint, format check, all tests, routes, deterministic byte budgets, and generated-artifact drift checks.

Required rendered evidence at 1440x900 and 390x844:

- Reload before full-page screenshots; inspect first screen and whole page, including pre-init and post-font geometry.
- Confirm actual platform fonts are the embedded Inter 400/600 faces, with fallback only for characters outside the ASCII subset.
- Zero page overflow, console errors, 404s, external requests, clipped text, or rendered `[object`, `undefined`, `null`, `NaN`.
- Keyboard and click-through for every control and empty state; selected/rest/disabled/error states compared side by side.
- Status URL and pane rectangles across every freshness label; odd/even hover; selection without a rail; focus and scroll across Refresh and SSE.
- Refresh double activation, per-target HTTP failure, network failure, and late-fetch versus SSE ordering.
- Source contrast matrix plus rendered contrast checks, control heights, accessible names, reduced motion, and deterministic consecutive UI builds.

### Final repair evidence (2026-12-20 UTC)

Process record: [Unity Editor visual repair](docs/unity-visual-repair.md).

- `bun run check` passed: build, typecheck, lint, format, routes, and budgets; 304 tests passed, 1 Windows child-signal test skipped, 0 failed, with 1,537 assertions. Focused mutation checks for the dark hairline, selection underline, artifact-region focus target, mobile table width, and font budget each produced the expected failure before restoration.
- Final bytes: boot JavaScript 1,184/4,096; client JavaScript 19,401/32,768; layout CSS 13,542/16,384; largest theme 1,215/8,192; font CSS 22,982/24,576; generated assets 63,042/65,536; minified CLI 145,328/196,608. Consecutive UI builds were byte-identical at SHA-256 `51bf3aa71a0e4107949887cece0f7633047b5dbc9464c929454f833623a9b90b`.
- Fresh Chromium captures at 1440x900 and 390x844 are clean; the integrated desktop capture is `Assets/Screenshot.png`. CDP confirmed the embedded Inter Regular and SemiBold faces (`isCustomFont: true`), and desktop pane/status rectangles were identical before and after font loading. Both sizes reported zero page overflow, console errors, page errors, request failures, external requests, and invalid rendered text.
- A clean desktop session stayed `Up to date` through a 6.5-second idle SSE probe with no failures. Splitter ArrowLeft changed ARIA 55 to 53 with matching pane widths; double-click restored 55. Filter/Clear Filter, sort, foldouts, Refresh focus, Copy URL, and Launch Build all completed successfully.
- At 390px, controls measured 26px and Launch Build 44px. The artifact table occupied a 600px local scroll region while the document stayed 390px. Five ArrowRight presses scrolled the named Artifacts region to `scrollLeft = 200`; a real SSE artifact update preserved both region focus and `scrollLeft = 200` with no errors. Independent review found no remaining blocking or actionable issue after that fix.

## Remaining unverified

- Native tooltip colors and delay are OS/browser controlled.
- Non-WebKit native scrollbar colors are not controlled by the WebKit scrollbar rules.
- Browser zoom, forced-colors mode, and screen-reader announcements have not been probed.
- Firefox, WebKit, real mobile devices, and non-ASCII font fallback have not been probed; rendered evidence is Chromium only unless a later probe records otherwise.
