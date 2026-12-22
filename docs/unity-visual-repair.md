# Unity Editor visual repair

Status: implemented and verified on `feat/serve-2-rework` at 2026-12-20 UTC; branch pushed 2026-12-22. This is a process record, not a release announcement. The canonical token and interaction contract remains `DESIGN.md`.

## Reported problem

The frontend at `e23c07f` looked worse than the earlier Unity-styled page: bright border lines, weak typography, and a generic web layout rather than the Unity Editor.

I reproduced the exact one-build page at 1280x1440 before editing. The first font assumption was wrong: CDP showed that Inter was installed and actually rendering. The typography problem came from weight, monospace usage, and unreliable offline font delivery, not from a missing font on the probe machine.

## Root causes

- The theme and executable contract had lifted structural and control hairlines to light greys. Applying a 3:1 rule to every line turned the UI into a white wireframe.
- Heavy weights and monospace paths, URLs, filenames, and header values flattened the type hierarchy. Inter also depended on the viewer's operating system.
- The outer frame, bordered splitter, doubled section rules, and white selection rail added non-Unity chrome. The generic title toolbar lacked the Editor's tab and pane grammar.
- At 390px, the artifact table crushed words. The first local-scroll fix then exposed a keyboard accessibility issue because the scroll region was not focusable.

## Process and decisions

1. **Reproduce before editing.** Captured the rendered page, computed styles, platform fonts, source tokens, and git history. Separate read-only audits mapped each symptom to code and contract constraints.
2. **Plan from the Unity preset.** Kept the three dark background layers, compact Editor window grammar, square panes, small control radii, and one selection accent. Rejected shadows, gradients, cards, decorative imagery, fake tabs, and syntax highlighting because this UI has no code-display surface.
3. **Check the accessibility rule at its primary source.** W3C WCAG 2.2 Understanding 1.4.11 (<https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast>) does not require a hit-area border when visible text or icons and context identify a control. Focus indication still needs 3:1, and hover treatments are supplemental. This allowed Unity's dark rest borders without removing the focus floor.
4. **Implement in two local commits.** `cb38ddc` embedded Unity's OFL-licensed Inter Regular and SemiBold offline. `222f9e3` restored the visual grammar and updated the executable design contract.
5. **Review the real behavior.** Independent review found the mobile scroll region was pointer-only. Both renderers now emit a named, focusable `Artifacts` region; client updates preserve its focus and horizontal scroll. Follow-up review found no remaining blocking or actionable issue.

## What changed

| Area               | Before                                                              | Updated                                                                        |
| ------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Borders            | Light grey wireframe, outer frame, bordered splitter, doubled rules | Unity dark hairlines, no outer frame, borderless splitter, one section rule    |
| Typography         | OS-dependent Inter, heavy labels, monospace technical values        | Embedded Inter 400/600, 12px sans hierarchy, no monospace                      |
| Selection          | Full-row fill plus a white rail                                     | Full-row fill, name underline, and `aria-selected`, with no font-metric shift  |
| Window grammar     | Generic title toolbar                                               | Static Build Browser tab, compact toolbar, pane and inspector titlebars        |
| Mobile artifacts   | Crushed words, then a pointer-only scroll region                    | Readable 600px local scroll region with keyboard focus and scroll preservation |
| Performance guards | Fonts hidden inside the total asset budget                          | Independent 24 KiB font-CSS budget plus all existing budgets                   |

## Verification

- `bun run check` passed: 304 tests, 1 Windows child-signal skip, 0 failures, and 1,537 assertions. Build, typecheck, lint, format, routes, and all byte budgets passed.
- Final bytes: boot 1,184/4,096; client 19,401/32,768; layout 13,542/16,384; largest theme 1,215/8,192; font CSS 22,982/24,576; generated assets 63,042/65,536; CLI 145,328/196,608.
- Consecutive UI builds were byte-identical at SHA-256 `51bf3aa71a0e4107949887cece0f7633047b5dbc9464c929454f833623a9b90b`.
- Mutation checks for the dark hairline, selection underline, region focus target, mobile table width, and font budget each failed as expected before restoration.
- Fresh Chromium captures at 1440x900 and 390x844 had no page overflow, console errors, page errors, request failures, external requests, or invalid rendered text. The integrated desktop capture is `Assets/Screenshot.png`.
- CDP confirmed embedded Inter 400/600 with `isCustomFont: true`. Desktop pane and status rectangles were identical before and after font loading.
- Filter/Clear Filter, sort, foldouts, Refresh focus, Copy URL, Launch Build, and splitter keyboard/reset behavior passed. A clean 6.5-second SSE probe stayed `Up to date`.
- At 390px, five ArrowRight presses scrolled the Artifacts region to `scrollLeft = 200`. A real SSE artifact update preserved both region focus and that scroll position with no errors.

## Limits and release state

Screen readers, browser zoom, forced colors, Firefox, WebKit, real mobile devices, native tooltip styling, non-WebKit scrollbars, and non-ASCII font fallback remain unverified.

The work is pushed as `feat/serve-2-rework` (2026-12-22); `origin/2.0` was deleted earlier and was not recreated. No pull request, master merge, tag, GitHub release, or npm publication has been attempted.
