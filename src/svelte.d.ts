// Ambient fallback for tools that do not execute the tsconfig contentMappers
// entry (bun lint --type-aware has no --runExternalCode flag). Programs that
// run the mapper (bun check --runExternalCode, svelte-check) resolve the real
// component types and never consult this declaration.
declare module '*.svelte' {
  import type { Component } from 'svelte'
  const component: Component<
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>
  >
  export default component
}
