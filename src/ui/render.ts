import type { BuildInfo } from '../scanner.ts'
import {
  BOOT_JS,
  CLIENT_JS,
  COMPONENT_CSS,
  DEFAULT_THEME,
  FONT_CSS,
  LAYOUT_CSS,
  THEME_CSS,
  type ThemeName,
} from './assets.generated.ts'
import { filterAndSortBuilds } from './format.ts'
import { renderApp } from './ssr.generated.js'
import type { InitialUiState, ServerInfoPayload, SsrAppProps } from './types.ts'

export interface RenderBuildsPageOptions {
  builds: readonly BuildInfo[]
  server: ServerInfoPayload
  targetDir: string
  hasRootBuild: boolean
  theme?: ThemeName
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
  const theme = options.theme ?? DEFAULT_THEME
  const sortedBuilds = filterAndSortBuilds(options.builds, '', 'name')
  const selected = sortedBuilds[0] ?? null

  const initialState: InitialUiState = {
    targetDir: options.targetDir,
    hasRootBuild: options.hasRootBuild,
    builds: sortedBuilds,
    server: options.server,
  }

  const props: SsrAppProps = {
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
    '<link rel="icon" href="data:,">',
    '<title>Unity WebGL Builds</title>',
    `<style>${FONT_CSS}\n${THEME_CSS[theme]}\n${LAYOUT_CSS}\n${COMPONENT_CSS}</style>`,
    `<script>${escapeInlineScript(BOOT_JS)}</script>`,
    '</head>',
    '<body>',
    `<div id="app">${body}</div>`,
    `<script id="unity-serve-state" type="application/json">${escapeJsonForHtml(initialState)}</script>`,
    `<script>${escapeInlineScript(CLIENT_JS)}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
