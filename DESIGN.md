# Unity Serve design

Direction: Local Unity build inspector -- dense Editor-native discipline for finding, checking, and launching local WebGL builds.

Extracted: 2026-12-20 from the CSS custom properties and rendered component source at d9839dd5a7411f6a918c4fc0aac3984f4771bb0a. This is the project design contract. The accessibility, honesty, function, and mobile floors still win over Unity fidelity.

## Subject and purpose

- Artifact: compact local app/tool, not a marketing page.
- Audience: a Unity developer serving WebGL builds on the local machine.
- Primary action: launch the selected build. Secondary actions: inspect artifacts and headers, filter, sort, copy URL, refresh, and resize panes.
- Signature move: a docked build list and inspector with a persisted, pre-paint, pixel-clamped splitter. It supports comparison and launch without page navigation. No hero, card kit, decorative imagery, or second accent.

## Token architecture and paths

- Semantic color, type, radius, and control-height tokens live in `src/ui/themes/unity-dark.css`, `src/ui/themes/unity-light.css`, and `src/ui/themes/minimal.css`.
- Component consumption and the shared `--shell-border-width` token live in `src/ui/styles/layout.css`.
- `scripts/build-ui.ts` reads those sources and writes `src/ui/assets.generated.ts`. Never edit the generated file by hand; run `bun run build:ui`.
- `src/ui/render.ts` inlines the selected theme followed by the layout. `src/app.ts` resolves `?theme=unity-dark`, `?theme=unity-light`, or `?theme=minimal`; unknown or absent values use `unity-dark`.
- The UI is served at `/` when the target is not itself a build, and always at `/__builds/`. A root build keeps `/` for the build and leaves the UI at `/__builds/`. Live data uses `/__api/builds`, `/__api/server`, and `/__api/events`.
- Split geometry is shared by `src/ui/boot.ts`, `src/ui/format.ts`, and `layout.css`. Change all three deliberately and run the split tests; do not change only the CSS percentage.
- `dist/cli.js` is a build output, not a token source.

Extraction used `rg -l ':root' src -g '*.css'`, a custom-property `rg` over the theme and layout sources, and a component inventory under `src/ui`. The pre-code plan, tells review, live repro, and contrast matrix were recorded before implementation. The final executable inventory has 189 unique evaluations: 28 text and 35 graphic pairs per theme. The two selection text pairs also cover the current-color rail at the stronger 4.5:1 floor, so they are not duplicated as graphic rows.

## Color contract

Ratios use WCAG 2.x relative luminance. Alpha helpbox colors are composited over `--bg-pane` before measurement. Floors are evaluated without rounding; displayed values are rounded to three decimals. Text requires at least 4.5:1. Control boundaries, focus indicators, selection rails, and state marks require at least 3:1. `test/design-contract.test.ts` is the executable pair inventory; a ratio in this document is a minimum across the stated real pairs, not a claim about unrendered states.

### Unity Dark

- Grounds: `--bg-window: #383838`, `--bg-pane: #282828`, `--bg-toolbar: #3c3c3c`, `--bg-titlebar: #3e3e3e`, `--bg-titlebar-hover: #474747`. Three background layers plus 1px boundaries provide depth without shadows. `--text-default` on window/pane/toolbar/titlebar/titlebar-hover measures 7.756/9.751/7.296/7.074/6.145:1.
- Region boundaries: `--border-window: #848484`, `--border-toolbar: #898989`, `--border-titlebar: #969696`. These are real pane and section boundaries, so Unity's low-contrast originals are lifted. Minimum ratios are 3.135/3.153/3.141:1, including titlebar hover and adjacent panes.
- Buttons: `--bg-btn: #585858`, `--bg-btn-hover: #676767`, `--bg-btn-pressed: #46607c`, `--border-btn: #c4c4c4`, `--text-btn: #eeeeee`. Fill and weight carry hierarchy; blue is only the pressed state. Minimum text ratio is 4.875:1 on hover; minimum border ratio is 3.243:1 on hover, with rest, pressed, toolbar, and pane pairs also passing.
- Inputs and dropdown: `--bg-input: #2a2a2a`, `--bg-dropdown: #515151`, `--border-input: #c4c4c4`, `--border-input-hover: #eeeeee`, `--border-input-focus: #81b4ff`. The same tokens must survive both input and dropdown grounds. Default text measures 9.493:1 on input and 5.250:1 on dropdown. Minimum base/hover/focus boundary ratios are 4.551/6.841/3.744:1.
- Selection: `--sel-focused: #2c5d87`, `--sel-focused-text: #ffffff`, `--sel-unfocused: #4d4d4d`, `--sel-unfocused-text: #eeeeee`. Focused blue and unfocused grey are Unity grammar; a 2px current-color rail and `aria-selected` carry state without layout shift. Text and rail ratios are 6.947:1 focused and 7.286:1 unfocused.
- Rows: `--bg-alt-row: #3f3f3f`, `--row-hover: #363636`, `--row-hover-alt: #4b4b4b`. Hover values are opaque composites of Unity's white 0.063 overlay over pane and alternate row, so odd and even hover both remain visible. Default text on alternate/odd-hover/even-hover measures 6.965/7.993/5.770:1. Stripes are decoration, not control boundaries.
- Text roles: `--text-default: #d2d2d2`, `--text-label: #c4c4c4`, `--text-muted: #b0b0b0`, `--text-error: #ff8f88`, `--text-warning: #f4bc02`, `--text-ok: #14d368`. These cover primary, secondary, muted, and honest state copy. Minimum ratios across their rendered grounds are 5.250/6.325/5.086/5.009/6.325/5.540:1 respectively.
- Icons and marks: `--icon-gray: #c4c4c4`, `--icon-warning: #ffc107`, `--icon-ok: #14d368`. Marks always have a word and sometimes a shape change; color is never the only signal. Minimum graphic ratios are 6.325/6.767/5.540:1.
- Helpbox: `--bg-helpbox: rgba(96, 96, 96, 0.204)`, `--border-helpbox: #8c8c8c`, `--text-helpbox: #d2d2d2`. The composite ground is `#333333`; text measures 8.357:1 and the boundary at least 3.757:1.
- Scroll and foldout marks: `--scroll-thumb: #747474`, `--foldout-arrow: #969696`. Minimum ratios are 3.154:1 on the pane track and 3.141:1 on titlebar hover.

### Unity Light

- Grounds: `--bg-window: #c8c8c8`, `--bg-pane: #a5a5a5`, `--bg-toolbar: #cbcbcb`, `--bg-titlebar: #cbcbcb`, `--bg-titlebar-hover: #d6d6d6`. The same layer model as Dark keeps theme switching structural rather than decorative. Default text on window/pane/toolbar/titlebar/titlebar-hover measures 11.901/8.084/12.273/12.273/13.700:1.
- Region boundaries: `--border-window: #525252`, `--border-toolbar: #525252`, `--border-titlebar: #525252`. A shared lifted grey preserves the 1px model while passing on both light grounds and panes; each role's minimum is 3.172:1.
- Buttons: `--bg-btn: #e4e4e4`, `--bg-btn-hover: #ececec`, `--bg-btn-pressed: #96c3fb`, `--border-btn: #525252`, `--text-btn: #090909`. Minimum text ratio is 10.900:1 and minimum border ratio is 3.172:1 across rest, hover, pressed, toolbar, and pane.
- Inputs and dropdown: `--bg-input: #f0f0f0`, `--bg-dropdown: #dfdfdf`, `--border-input: #525252`, `--border-input-hover: #3f3f3f`, `--border-input-focus: #003c88`. Default text measures 17.473:1 on input and 14.942:1 on dropdown. Minimum base/hover/focus boundary ratios are 4.816/6.491/4.259:1.
- Selection: `--sel-focused: #3a72b0`, `--sel-focused-text: #ffffff`, `--sel-unfocused: #aeaeae`, `--sel-unfocused-text: #090909`. The current-color rail makes selection independent of the low-contrast fill/pane pair. Text and rail ratios are 4.984:1 focused and 8.975:1 unfocused.
- Rows: `--bg-alt-row: #cacaca`, `--row-hover: #9b9b9b`, `--row-hover-alt: #bdbdbd`. These are opaque composites of Unity's black 0.063 overlay. Default text on alternate/odd-hover/even-hover measures 12.149/7.164/10.599:1.
- Text roles: `--text-default: #090909`, `--text-label: #090909`, `--text-muted: #2e2e2e`, `--text-error: #5a0000`, `--text-warning: #333308`, `--text-ok: #004313`. Minimum ratios are 7.164/8.084/5.513/5.942/5.270/4.704:1. The ok text is deliberately darker than the preset's first lift because `#004d17` measured only 4.11:1 on the pane.
- Icons and marks: `--icon-gray: #3d3d3d`, `--icon-warning: #725400`, `--icon-ok: #005e1b`. Minimum graphic ratios are 5.181/3.357/3.258:1, including helpbox composites and status grounds.
- Helpbox: `--bg-helpbox: rgba(235, 235, 235, 0.204)`, `--border-helpbox: #3f3f3f`, `--text-helpbox: #161616`. The composite ground is `#b3b3b3`; text measures 8.631:1 and the boundary at least 4.275:1.
- Scroll and foldout marks: `--scroll-thumb: #525252`, `--foldout-arrow: #686868`. Minimum ratios are 3.172:1 on the pane track and 3.435:1 on the titlebar.

### Minimal

- Grounds: `--bg-window: #f6f6f6`, `--bg-pane: #ffffff`, `--bg-toolbar: #f2f2f2`, `--bg-titlebar: #f4f4f4`, `--bg-titlebar-hover: #eaeaea`. This shipped fallback keeps the same layer roles with neutral system colors. Default text on window/pane/toolbar/titlebar/titlebar-hover measures 16.105/17.404/15.547/15.824/14.467:1.
- Region boundaries: `--border-window: #888888`, `--border-toolbar: #888888`, `--border-titlebar: #777777`. Minimum ratios are 3.280/3.167/3.722:1, including titlebar hover and pane adjacency.
- Buttons: `--bg-btn: #ffffff`, `--bg-btn-hover: #f3f4f6`, `--bg-btn-pressed: #dce8fa`, `--border-btn: #777777`, `--text-btn: #1a1a1a`. Minimum text ratio is 14.061:1 and minimum border ratio is 3.618:1 on the pressed fill.
- Inputs and dropdown: `--bg-input: #ffffff`, `--bg-dropdown: #ffffff`, `--border-input: #888888`, `--border-input-hover: #666666`, `--border-input-focus: #005fcc`. Default text measures 17.404:1 on both. Minimum base/hover/focus boundary ratios are 3.167/5.129/5.346:1.
- Selection: `--sel-focused: #005fcc`, `--sel-focused-text: #ffffff`, `--sel-unfocused: #e5e7eb`, `--sel-unfocused-text: #1a1a1a`. Text and rail ratios are 5.985:1 focused and 14.057:1 unfocused.
- Rows: `--bg-alt-row: #fafafa`, `--row-hover: #f5f5f5`, `--row-hover-alt: #f0f0f0`. These are opaque composites of the original black 0.04 overlay. Default text on alternate/odd-hover/even-hover measures 16.675/15.964/15.272:1.
- Text roles: `--text-default: #1a1a1a`, `--text-label: #444444`, `--text-muted: #525252`, `--text-error: #b42318`, `--text-warning: #8a5300`, `--text-ok: #166534`. Minimum ratios are 14.467/8.700/6.980/5.873/5.654/6.369:1.
- Icons and marks: `--icon-gray: #555555`, `--icon-warning: #b25e05`, `--icon-ok: #12813c`. Minimum graphic ratios are 6.659/4.172/4.434:1.
- Helpbox: `--bg-helpbox: #f8fafc`, `--border-helpbox: #64748b`, `--text-helpbox: #1e293b`. Text measures 13.982:1 and the boundary at least 4.548:1.
- Scroll and foldout marks: `--scroll-thumb: #888888`, `--foldout-arrow: #666666`. Minimum ratios are 3.545:1 on the pane track and 4.773:1 on titlebar hover.

All themes use a 2px `--radius-control` and 24px `--control-height`. Dead `--text-focused` and `--icon-error` tokens are not part of the contract. No box shadow, gradient, glow, or rounded panel is allowed.

## Type / Space / Shape / Motion

- Unity themes use Inter, Verdana, then system UI; Minimal uses system UI. No font CDN or network font request is allowed. Actual fallback rendering must be recorded in verification.
- Body and labels are 12px with 18px leading; window and inspector titles are 14px with 20px leading. No rendered text may be below 12px.
- Mono is limited to paths, URLs, artifact filenames, and literal header values. Figures and counters use tabular numerals, not mono as decoration.
- Spacing uses the existing 4/8/12/16/32px rhythm, 18px inspector left padding, 8px group gaps, and 28px list rows. Field rows become one column at 768px.
- Panes are square. Controls alone use the 2px radius. Boundaries are 1px; the selection rail is 2px and absolute.
- Motion is limited to 120ms ease-out background-color and border-color transitions. `prefers-reduced-motion: reduce` removes them. No layout animation, pulsing busy mark, hover lift, or fade-up is allowed.
- Controls are at least 24px, 26px at narrow widths, and primary mobile actions are at least 44px. At 390px there must be no page-level horizontal scroll.

## Interaction invariants

1. **Stable geometry.** Hover, focus, pressed, selection, freshness, and copy feedback change only non-layout properties. The selection rail is always present as an absolute transparent pseudo-element and changes only its background. Odd and even rows have distinct rest and hover fills. Switching selection or live state must not move panes, toolbars, field columns, the status URL, or focus.
2. **Status reservation.** `.status-cadence` always reads `Live via server events`. `#freshness-text` is an inline grid; `#freshness-label` and a hidden `::after` peer reading `Live updates unavailable` occupy the same cell, reserving the longest label at the actual rendered font metrics.
3. **Honest live state.** Freshness is derived from live connection, Refresh activity, per-target Refresh failures, and whether an update was applied. Reconnectable loss, permanent channel failure, and missing browser support take priority over busy; busy takes priority over failure; failure takes priority over updated/watching. Labels are `Connecting`, `Watching`, `Up to date`, `Refreshing`, `Reconnecting`, `Refresh failed`, `Builds refresh failed`, `Server refresh failed`, and `Live updates unavailable`. Classes map as follows: `is-connecting` to Connecting; `is-watching` to Watching; `is-updated` to Up to date; `is-refreshing` to Refreshing; `is-reconnecting` to Reconnecting; and `is-stale` to Refresh failed, Builds refresh failed, Server refresh failed, or Live updates unavailable. Every state has a reason in `title` and a word plus mark shape. A permanently closed channel and missing EventSource support share the unavailable label but keep distinct title reasons.
4. **Refresh serialization.** One Refresh gate permits one request pair in flight. Repeated pointer or keyboard activation is ignored while busy. The button retains focus with `aria-disabled="true"`, `aria-busy="true"`, and a `title` explaining that Refresh is already in progress. Label, fill, and border use 40% alpha while the focus outline remains at full strength. It is not hidden or replaced.
5. **SSE wins during Refresh.** A Refresh captures the builds version before fetching. An SSE builds payload advances that version; a Refresh payload from the older version is not applied. This deliberately prefers the live event over a fetch already in flight; a fetch snapshot that completed after that event can be discarded until the next SSE or Refresh, so no absolute snapshot-freshness claim is made. HTTP and parsing failures are recorded per target instead of being labeled `Up to date`. Refresh failure is not mislabeled as SSE reconnection.
6. **List semantics.** `#build-list` contains only `role="option"` rows or is empty. `#build-empty` is a focusable sibling with `tabindex="-1"` and holds explanatory text and Clear Filter. `hidden` toggles the two states. The list owns focus and `aria-activedescendant`; empty-state controls are not listbox children. SSR and client empty copy comes from `EMPTY_STATE_COPY`.
7. **Keyboard.** List Up/Down/Home/End/PageUp/PageDown retain their no-wrap behavior and Enter launches the selected build. Foldout Enter/Space retains native details behavior; Right expands a closed section and Left collapses an open section. Splitter arrows move 2%, Home/End jump to bounds, and double-click restores the default. Ctrl/Cmd+F focuses search. Escape clears a nonempty search and keeps focus in the input; when the search is already empty, Escape moves focus to the visible list or empty state.
8. **Focus and scroll.** Structural list reconciliation reuses row nodes and preserves scroll except for intentional filter/sort changes. If a focused list becomes empty, focus moves to `#build-empty`; if focused empty content is rebuilt, focus returns to `#build-empty` rather than `BODY`; if a focused empty state gains rows, focus returns to the list. Inspector rebuilds preserve section open state, scroll, and focus by action/section key. Busy Refresh does not blur the button or dim its focus outline. Focus outlines remain visible and unclipped.
9. **Feedback honesty.** Copy feedback reserves its line box and uses `data-state="ok"` or `data-state="error"`; failure never uses ok green. Empty states name the action that fills them. Native tooltips are non-interactive and do not steal focus.
10. **Offline and mobile.** The UI makes no external requests. At 390px the toolbar and status wrap, the splitter is hidden, field rows stack, and wide content stays inside its own region. Reduced motion never removes a state or content.
11. **Socket lifetime.** The SSE handler writes `: keepalive` comment frames every 5000ms by default, starting before the initial builds flush. A recursive timer schedules the next write only after the previous one settles; abort and the outer finally clear the timer, while a thrown write or observed aborted/closed state stops rescheduling. Hono currently swallows writer errors, so cleanup after a low-level write failure relies on runtime abort propagation. Comments carry no event name or id and do not advance the builds sequence. `sseHeartbeatMs` allows deterministic short-interval tests. Bun uses `idleTimeout: 255` seconds rather than disabling idle protection for ordinary connections. The Node streaming path needs no timeout change.

## Design review

- Inter and dense hairlines are subject requirements from the Unity Editor preset, not generic defaults. Every actual boundary and mark is contrast-lifted rather than retained as decoration.
- Mono is allowed only for verbatim technical values. No mono timestamps, decorative numbering, eyebrows, or all-caps labels are introduced.
- One radius and one accent role are used. Minimal's former 4px radius is removed. Blue remains limited to focus, pressed, and selected.
- Unity overrides the house filled-primary rule: Launch Build uses weight and placement, not an accent-filled button. Refresh remains secondary.
- Grey unfocused selection is intentional Unity grammar. The shape rail and focused blue state keep it distinct from 40% disabled Refresh.
- Busy uses a neutral mark and word, never the ok green or selected blue. No pulsing dot or decorative motion is added.
- No shadows, gradients, glass, cards, hero, fake content, external fonts, or unverified performance/security claims are allowed.

## Verification and evidence

Focused contract command: `bun test test/design-contract.test.ts`. Full gate: `bun run check`, which includes build, typecheck, lint, format check, all tests, routes, and bundle budgets. Regenerate inline assets only with `bun run build:ui` or the full build.

Required rendered evidence at 1440x900 and 390x844 for every shipped theme:

- Reload before full-page screenshots; inspect first screen and whole page.
- Zero page overflow, normal-load console errors, 404s, external requests, clipped text, or rendered `[object`, `undefined`, `null`, `NaN`.
- Keyboard and click-through for every control and empty state; selected/rest/disabled/error states compared side by side.
- Status URL and pane rectangles across every freshness label; odd/even hover; selection rail; focus and scroll across Refresh and SSE.
- Refresh double activation, per-target HTTP failure, network failure, and late-fetch versus SSE ordering.
- Source contrast matrix plus rendered contrast checks, control heights, accessible names, and reduced motion.

Current implementation evidence at this revision:

- `bun run check` passed at this revision: build, typecheck, lint, format, all tests, routes, and bundle budgets. The focused frontend, design-contract, and homepage suites passed 121 tests with 752 assertions. Consecutive UI builds produced byte-identical generated assets.
- Chrome probes at 1440x900 and 390x844 covered all three themes, full-page screenshots, keyboard and pointer controls, empty/error/busy states, contrast, control heights, accessible names, reduced motion, and refresh ordering. Desktop and mobile probes found no remaining layout, overflow, contrast, or focus failures after the fixes above. Inter and Verdana were installed and confirmed with `document.fonts.check`; the UI made no external requests.
- A clean-session probe kept a real SSE connection `Up to date` through 12 seconds idle with no console, request, or external-network failures. All nine freshness labels produced identical status URL and pane rectangles at 769px. Disabling `EventSource` produced `Live updates unavailable` with title `Live updates are unavailable in this browser` and no errors. A real HTTP 204 response at `EventSource.CLOSED` produced the same label with title `Live update channel closed; reload or restart the server`; a transient aborted request showed `Reconnecting` at `readyState = 0` and recovered to `Up to date` at `readyState = 1`.
- Raw 13-second probes against the Bun source server and built Node CLI both reached curl's own cutoff (exit 28) after two `: keepalive` comments, with no truncated response. A real filesystem watcher update went 33 -> 34 -> 33 builds while `#build-list` retained focus and `scrollTop = 200`. Removing the last build while Clear Filter held focus moved focus to `#build-empty`, not `BODY`.

## Remaining unverified

- Native tooltip colors and delay are OS/browser controlled.
- Non-WebKit native scrollbar colors are not controlled by the WebKit scrollbar rules.
- Browser zoom, forced-colors mode, and screen-reader announcements have not been probed.
- Firefox, WebKit, and real mobile devices have not been probed; rendered evidence is Chromium only.
