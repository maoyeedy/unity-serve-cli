import { render } from 'svelte/server'
import App from './App.svelte'
import type { SsrAppProps } from './types.ts'

/**
 * Server entry for the UI bundle. scripts/build-ui.ts compiles this with
 * Vite (SSR mode, self-contained) into src/ui/ssr.generated.js, which
 * render.ts imports to produce the page body.
 */
export function renderApp(props: SsrAppProps): string {
  return render(App, { props }).html
}
