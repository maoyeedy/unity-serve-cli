import type { BuildInfo } from '../scanner.ts'
import {
  BOOT_JS,
  CLIENT_JS,
  DEFAULT_THEME,
  FONT_CSS,
  LAYOUT_CSS,
  THEME_CSS,
  type ThemeName,
} from './assets.generated.ts'
import {
  EMPTY_STATE_COPY,
  encodingSummary,
  filterAndSortBuilds,
  formatBytes,
  formatModifiedAt,
  presentFreshness,
  REFRESH_IDLE_TITLE,
  rowIdForPath,
  SPLIT_DEFAULT_PCT,
  SPLIT_MAX_PCT,
  SPLIT_MIN_PCT,
} from './format.ts'
import type { InitialUiState, ServerInfoPayload } from './types.ts'

export interface RenderBuildsPageOptions {
  builds: readonly BuildInfo[]
  server: ServerInfoPayload
  targetDir: string
  hasRootBuild: boolean
  theme?: ThemeName
}

function escapeHtml(value: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }
  return String(value).replace(/[&<>"']/g, (ch) => map[ch] ?? ch)
}

function escapeJsonForHtml(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

/**
 * Escapes a literal </script sequence (any case) so inline JavaScript can
 * never terminate its own script element early. The backslash escape is
 * equivalent inside JS string and template literals.
 */
export function escapeInlineScript(js: string): string {
  return js.replace(/<\/script/gi, (match) => `<\\/${match.slice(2)}`)
}

function renderRows(
  builds: readonly BuildInfo[],
  selectedPath: string | null,
): string {
  // The listbox contains option rows only; empty-state content lives in
  // the #build-empty sibling rendered by renderBuildsPage.
  if (builds.length === 0) return ''

  return builds
    .map((build) => {
      const selected = build.path === selectedPath
      const rowClass = selected ? 'build-row is-selected' : 'build-row'
      const escapedName = escapeHtml(build.name)
      const escapedPath = escapeHtml(build.path)
      return [
        `<div id="${escapeHtml(rowIdForPath(build.path))}" class="${rowClass}" role="option" aria-selected="${selected ? 'true' : 'false'}" data-path="${escapedPath}">`,
        `<a class="build-link" href="${escapedPath}" target="_blank" rel="noopener noreferrer" tabindex="-1" title="${escapedName} (${escapedPath})"><span class="build-name">${escapedName}</span></a>`,
        `<span class="build-compression">${escapeHtml(build.compressionType)}</span>`,
        `<span class="build-size">${escapeHtml(formatBytes(build.size))}</span>`,
        '</div>',
      ].join('')
    })
    .join('')
}

function renderFieldRow(
  label: string,
  value: string,
  valueClass?: string,
): string {
  const cls = valueClass ? `field-value ${valueClass}` : 'field-value'
  return `<div class="field-row"><span class="field-label">${escapeHtml(label)}</span><span class="${cls}">${escapeHtml(value)}</span></div>`
}

function renderSection(id: string, title: string, bodyHtml: string): string {
  const bodyAttributes =
    id === 'artifacts'
      ? ' tabindex="0" role="region" aria-label="Artifacts"'
      : ''
  return [
    `<details class="inspector-section" data-section="${escapeHtml(id)}" open>`,
    `<summary><span class="foldout-arrow" aria-hidden="true"><svg viewBox="0 0 8 8" width="8" height="8"><polygon points="2,1 7,4 2,7" fill="currentColor"/></svg></span>${escapeHtml(title)}</summary>`,
    `<div class="section-body"${bodyAttributes}>${bodyHtml}</div>`,
    '</details>',
  ].join('')
}

function renderInspector(
  selected: BuildInfo | null,
  server: ServerInfoPayload,
): string {
  if (!selected) {
    return [
      '<div class="inspector-header"><div class="inspector-title-group"><h2 class="inspector-title">Inspector</h2></div></div>',
      '<div class="empty-state"><p>Select a build to inspect its artifacts and headers.</p></div>',
    ].join('')
  }

  const warningsHtml =
    selected.warnings.length > 0
      ? `<div class="helpbox-list">${selected.warnings
          .map((w) => {
            const glyph = w.severity === 'warning' ? '!' : 'i'
            return `<div class="helpbox" role="note"><span class="helpbox-icon is-${escapeHtml(w.severity)}" aria-hidden="true">${glyph}</span><span>${escapeHtml(w.message)}</span></div>`
          })
          .join('')}</div>`
      : ''

  const infoHtml = [
    renderFieldRow('Name', selected.name),
    renderFieldRow('Path', selected.path),
    renderFieldRow('Compression', selected.compressionType),
    renderFieldRow('Total Size', formatBytes(selected.size), 'tabular'),
    renderFieldRow(
      'Modified',
      formatModifiedAt(selected.modifiedAt),
      'tabular',
    ),
    renderFieldRow(
      'Multithreaded',
      selected.multithreaded ? 'Yes (.mem detected)' : 'No',
    ),
  ].join('')

  const artifactsHtml =
    selected.artifacts.length === 0
      ? '<p>No build artifacts found.</p>'
      : [
          '<table class="artifact-table">',
          '<thead><tr><th>File</th><th>Type</th><th>Encoding</th><th class="num">Size</th></tr></thead>',
          '<tbody>',
          selected.artifacts
            .map(
              (a) =>
                `<tr><td>${escapeHtml(a.name)}</td><td>${escapeHtml(a.kind)}</td><td>${escapeHtml(a.encoding ?? 'none')}</td><td class="num">${escapeHtml(formatBytes(a.size))}</td></tr>`,
            )
            .join(''),
          '</tbody></table>',
        ].join('')

  const headersHtml = [
    renderFieldRow(
      'COOP / COEP / CORP',
      server.enableWasmMultithreading
        ? 'Enabled (same-origin / require-corp)'
        : 'Disabled (--no-mt)',
    ),
    renderFieldRow('CORS', server.enableCORS ? 'Enabled (*)' : 'Disabled'),
    renderFieldRow('Cache-Control', 'public, max-age=0, immutable'),
    renderFieldRow('Content-Encoding', encodingSummary(selected)),
  ].join('')

  const actionsHtml = [
    '<div class="action-bar">',
    `<a class="btn control btn-primary" href="${escapeHtml(selected.path)}" target="_blank" rel="noopener noreferrer" data-action="launch">Launch Build</a>`,
    '<button type="button" class="btn control" data-action="copy-url">Copy URL</button>',
    '<span id="copy-feedback" class="action-feedback" aria-live="polite"></span>',
    '</div>',
  ].join('')

  return [
    '<div class="inspector-header">',
    `<div class="inspector-title-group"><h2 class="inspector-title">${escapeHtml(selected.name)}</h2></div>`,
    '</div>',
    warningsHtml,
    renderSection('info', 'Build Info', infoHtml),
    renderSection('artifacts', 'Artifacts', artifactsHtml),
    renderSection('headers', 'Server Headers', headersHtml),
    renderSection('actions', 'Actions', actionsHtml),
  ].join('')
}

export function renderBuildsPage(options: RenderBuildsPageOptions): string {
  const theme = options.theme ?? DEFAULT_THEME
  const sortedBuilds = filterAndSortBuilds(options.builds, '', 'name')
  const selected = sortedBuilds[0] ?? null
  const activeId = selected ? rowIdForPath(selected.path) : null
  const countLabel = `${sortedBuilds.length} ${sortedBuilds.length === 1 ? 'build' : 'builds'}`
  const hasBuilds = sortedBuilds.length > 0
  const emptyContent = hasBuilds
    ? ''
    : `<p>${escapeHtml(EMPTY_STATE_COPY.noBuilds)}</p><p>${escapeHtml(EMPTY_STATE_COPY.noBuildsGuidance)}</p>`

  // SSR and the client share the pure derivation so the initial paint and
  // the first client sync always agree: Connecting with is-connecting.
  const initialFreshness = presentFreshness({
    connection: 'connecting',
    refreshing: false,
    buildsFailed: false,
    serverFailed: false,
    updated: false,
  })

  const initialState: InitialUiState = {
    targetDir: options.targetDir,
    hasRootBuild: options.hasRootBuild,
    builds: sortedBuilds,
    server: options.server,
  }

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<link rel="icon" href="data:,">',
    '<title>Unity WebGL Builds</title>',
    `<style>${FONT_CSS}\n${THEME_CSS[theme]}\n${LAYOUT_CSS}</style>`,
    `<script>${escapeInlineScript(BOOT_JS)}</script>`,
    '</head>',
    '<body>',
    '<div class="app-shell">',
    '<header class="window-tabs">',
    '<div class="window-tab is-active"><h1 class="window-tab-title">Build Browser</h1></div>',
    '</header>',
    '<header class="toolbar">',
    '<div class="toolbar-group">',
    `<button id="refresh-btn" type="button" class="btn control" title="${escapeHtml(REFRESH_IDLE_TITLE)}">Refresh</button>`,
    '</div>',
    '<div class="toolbar-controls">',
    '<select id="sort-select" class="select control" aria-label="Sort builds">',
    '<option value="name" selected>Sort: Name</option>',
    '<option value="modified">Sort: Modified</option>',
    '<option value="size">Sort: Size</option>',
    '</select>',
    '<input id="search-input" type="search" class="input control" placeholder="Filter builds (Ctrl+F)" aria-label="Filter builds">',
    '</div>',
    '</header>',
    '<main class="workspace">',
    '<section class="builds-pane" aria-label="Builds">',
    '<div class="pane-titlebar">Builds</div>',
    '<div class="pane-columns" aria-hidden="true">',
    '<span>Name</span><span>Compression</span><span class="col-size">Size</span>',
    '</div>',
    `<div id="build-list" class="build-list" role="listbox" tabindex="0" aria-label="Unity WebGL builds"${hasBuilds ? '' : ' hidden'}${activeId ? ` aria-activedescendant="${escapeHtml(activeId)}"` : ''}>`,
    renderRows(sortedBuilds, selected?.path ?? null),
    '</div>',
    // The empty state is a sibling of the listbox: explanatory text and the
    // Clear Filter control are never listbox children. `hidden` toggles the
    // two states; the client rewrites this content for filter-empty cases.
    `<div id="build-empty" class="empty-state" tabindex="-1"${hasBuilds ? ' hidden' : ''}>${emptyContent}</div>`,
    '</section>',
    `<div id="pane-splitter" class="splitter" role="separator" aria-orientation="vertical" aria-label="Resize panes" aria-valuemin="${SPLIT_MIN_PCT}" aria-valuemax="${SPLIT_MAX_PCT}" aria-valuenow="${SPLIT_DEFAULT_PCT}" tabindex="0"></div>`,
    // Second boot embedding: once the splitter exists, synchronize its
    // ARIA values during parsing so pre-init observers see the effective
    // split instead of the static fallback.
    `<script>${escapeInlineScript(BOOT_JS)}</script>`,
    `<section id="inspector-pane" class="inspector-pane" aria-label="Build inspector">${renderInspector(selected, options.server)}</section>`,
    '</main>',
    '<footer class="status-bar">',
    '<div class="status-left">',
    `<span id="status-target" class="status-target" title="${escapeHtml(options.targetDir)}">${escapeHtml(options.targetDir)}</span>`,
    `<span id="status-count" class="tabular">${escapeHtml(countLabel)}</span>`,
    '</div>',
    '<div class="status-right">',
    `<span id="status-url" class="status-url">${escapeHtml(options.server.localUrl)}</span>`,
    '<span class="status-cadence">Live via server events</span>',
    `<span id="freshness-indicator" class="freshness ${initialFreshness.stateClass}" aria-live="polite" title="${escapeHtml(initialFreshness.reason)}"><span class="freshness-mark" aria-hidden="true"></span><span id="freshness-text"><span id="freshness-label">${escapeHtml(initialFreshness.label)}</span></span></span>`,
    '</div>',
    '</footer>',
    '</div>',
    `<script id="unity-serve-state" type="application/json">${escapeJsonForHtml(initialState)}</script>`,
    `<script>${escapeInlineScript(CLIENT_JS)}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
