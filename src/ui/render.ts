import type { BuildInfo } from '../scanner.ts'
import {
  BOOT_JS,
  CLIENT_JS,
  COMPONENT_CSS,
  FONT_CSS,
  KIT_CSS,
  LOCAL_CSS,
  TOKENS_CSS,
} from './assets.generated.ts'
import { DEFAULT_SORT, filterAndSortBuilds } from './format.ts'
import { renderApp } from './ssr.generated.js'
import type { AppProps, InitialUiState, ServerInfoPayload } from './types.ts'

/** The mark of icon.svg, inline because the page loads no other file. */
const MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><style>path{fill:#191919}@media(prefers-color-scheme:dark){path{fill:#fff}}</style><path d="M16 16H48V176a32 32 0 0 0 64 0V128a64 64 0 0 1 128 0V240H208V128a32 32 0 0 0-64 0V176a64 64 0 0 1-128 0Z"/></svg>'

export interface RenderBuildsPageOptions {
  builds: readonly BuildInfo[]
  server: ServerInfoPayload
  targetDir: string
  hasRootBuild: boolean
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

/**
 * Assembles the full HTML document. The body comes from the Svelte
 * components (server-compiled into ssr.generated.js); this module owns the
 * document frame, the inlined style and script embeddings, and the state
 * island. User data reaches the HTML only through component props, so
 * Svelte's context-aware escaping covers it.
 */
export function renderBuildsPage(options: RenderBuildsPageOptions): string {
  const sortedBuilds = filterAndSortBuilds(options.builds, '', DEFAULT_SORT.key)
  const selected = sortedBuilds[0] ?? null

  const initialState: InitialUiState = {
    targetDir: options.targetDir,
    hasRootBuild: options.hasRootBuild,
    builds: sortedBuilds,
    server: options.server,
  }

  const props: AppProps = {
    builds: sortedBuilds,
    selectedPath: selected?.path ?? null,
    server: options.server,
    targetDir: options.targetDir,
    hasRootBuild: options.hasRootBuild,
    // Second boot embedding: once the splitter exists, synchronize its
    // ARIA values during parsing so pre-init observers see the effective
    // split instead of the static fallback. The component renders this tag
    // right after the splitter; the client mount passes an empty string
    // because the script has already run by then.
    bootTag: `<script>${escapeInlineScript(BOOT_JS)}</script>`,
  }

  const body = renderApp(props)

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(MARK_SVG)}">`,
    '<title>lanyard</title>',
    // No paint before the whole server-rendered page is parsed: a long list
    // would otherwise paint without the status bar below it.
    '<link rel="expect" href="#lanyard-state" blocking="render">',
    `<style>${FONT_CSS}\n${TOKENS_CSS}\n${KIT_CSS}\n${LOCAL_CSS}\n${COMPONENT_CSS}</style>`,
    `<script>${escapeInlineScript(BOOT_JS)}</script>`,
    '</head>',
    '<body>',
    `<div id="app">${body}</div>`,
    `<script id="lanyard-state" type="application/json">${escapeJsonForHtml(initialState)}</script>`,
    `<script>${escapeInlineScript(CLIENT_JS)}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
