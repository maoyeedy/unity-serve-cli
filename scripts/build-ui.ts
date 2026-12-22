import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { compile, preprocess, type PreprocessorGroup } from 'svelte/compiler'
import { build as viteBuild } from 'vite'

const ROOT = resolve(import.meta.dir, '..')
const THEMES = ['unity-dark', 'minimal', 'unity-light'] as const

// Offline Inter fonts (SIL OFL 1.1, see FONT-LICENSE.txt), ASCII-subset
// WOFF2 derived from Unity 7000.0.0b1's shipped Inter. Each source file
// holds the unwrapped base64 of the WOFF2 bytes; the build validates the
// decoded signature and exact byte length before embedding.
const FONTS = [
  { file: 'inter-regular.woff2.base64', weight: 400, bytes: 8328 },
  { file: 'inter-semibold.woff2.base64', weight: 600, bytes: 8628 },
] as const

// UTF-8 byte budgets from docs/milestones-2.0.md (M6b), re-baselined for the
// Svelte 5 runtime in migration slice 2 (see the milestones addendum).
// 1 KiB = 1024 bytes.
const BUDGETS = {
  clientJs: 128 * 1024,
  bootJs: 4 * 1024,
  layoutCss: 16 * 1024,
  themeCss: 8 * 1024,
  fontCss: 24 * 1024,
  generatedAssets: 160 * 1024,
  serverJs: 64 * 1024,
  componentCss: 24 * 1024,
} as const

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

// Generated artifacts embed source text verbatim, so line endings are
// normalized here: a CRLF working-tree checkout would otherwise produce
// byte-different committed output than an LF checkout (CI drift check).
function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

function checkBudget(label: string, bytes: number, budget: number): void {
  if (bytes > budget) {
    throw new Error(
      `build-ui: ${label} is ${bytes} bytes, over the ${budget} byte budget`,
    )
  }
}

async function bundle(entry: string, label: string): Promise<string> {
  const buildResult = await Bun.build({
    entrypoints: [entry],
    target: 'browser',
    format: 'iife',
    minify: true,
  })

  if (!buildResult.success) {
    const details = buildResult.logs.map((log) => log.message).join('\n')
    throw new Error(`${label} build failed:\n${details}`)
  }

  const output = buildResult.outputs[0]
  if (!output) {
    throw new Error(`${label} build produced no output bundle`)
  }
  return normalizeEol(await output.text()).trim()
}

// Type-stripping preprocess for the direct svelte/compiler pass that
// collects component CSS. The Vite builds use vitePreprocess from
// svelte.config.js instead; CSS output does not depend on the script
// transform, so the two cannot diverge.
const transpiler = new Bun.Transpiler({ loader: 'ts' })
const tsPreprocess: PreprocessorGroup = {
  script: ({ content }) => ({ code: transpiler.transformSync(content) }),
}

/**
 * Concatenates the scoped style blocks of every src/ui/*.svelte component
 * in deterministic filename order. render.ts inlines the result into the
 * page <style> so the single-file build ships no external CSS.
 */
async function collectComponentCss(): Promise<string> {
  const dir = join(ROOT, 'src', 'ui')
  const files = (await readdir(dir))
    .filter((file) => file.endsWith('.svelte'))
    .sort()
  const chunks: string[] = []
  for (const file of files) {
    const filename = join(dir, file)
    const source = normalizeEol(await readFile(filename, 'utf8'))
    const processed = await preprocess(source, tsPreprocess, { filename })
    const compiled = compile(processed.code, {
      generate: 'client',
      filename,
    })
    const css = compiled.css?.code.trim()
    if (css) chunks.push(css)
  }
  return chunks.join('\n')
}

/**
 * Compiles the client entry (main.ts + components) with Vite in library
 * mode into one minified IIFE, inlined as CLIENT_JS. Rollup tree-shakes the
 * Svelte runtime far better than Bun.build (measured: 46 KiB vs 62 KiB on a
 * trivial probe), which keeps the single-file CLI small.
 */
async function buildClientBundle(): Promise<string> {
  const outDir = join(ROOT, 'dist-ui-client')
  await viteBuild({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    plugins: [svelte()],
    build: {
      lib: {
        entry: join(ROOT, 'src', 'ui', 'main.ts'),
        formats: ['iife'],
        name: 'UnityServeUI',
        fileName: () => 'client.js',
      },
      outDir,
      minify: 'esbuild',
      emptyOutDir: true,
      cssCodeSplit: false,
    },
  })
  return normalizeEol(await readFile(join(outDir, 'client.js'), 'utf8')).trim()
}

/**
 * Compiles the server entry (ssr-entry.ts + components) with Vite in SSR
 * mode into one self-contained ESM bundle, committed as
 * src/ui/ssr.generated.js so tests and clean checkouts resolve it without
 * running the build first (the assets.generated.ts pattern).
 */
async function buildServerBundle(): Promise<string> {
  const outDir = join(ROOT, 'dist-ui-ssr')
  await viteBuild({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    plugins: [svelte()],
    build: {
      ssr: join(ROOT, 'src', 'ui', 'ssr-entry.ts'),
      outDir,
      minify: 'esbuild',
      emptyOutDir: true,
    },
    ssr: { noExternal: true },
  })
  return normalizeEol(
    await readFile(join(outDir, 'ssr-entry.js'), 'utf8'),
  ).trim()
}

const SSR_DECLARATION = `// Generated by scripts/build-ui.ts. Do not edit by hand.
import type { AppProps } from './types.ts'

export function renderApp(props: AppProps): string
`

async function readFontBase64(
  file: string,
  expectedBytes: number,
): Promise<string> {
  const text = (
    await readFile(join(ROOT, 'src', 'ui', 'fonts', file), 'utf8')
  ).trim()
  const bytes = Buffer.from(text, 'base64')
  if (bytes.length !== expectedBytes) {
    throw new Error(
      `build-ui: ${file} decodes to ${bytes.length} bytes, expected ${expectedBytes}`,
    )
  }
  if (bytes.subarray(0, 4).toString('latin1') !== 'wOF2') {
    throw new Error(`build-ui: ${file} does not decode to a WOFF2 font`)
  }
  // Re-encode so the data URL is canonical base64 with no whitespace.
  return bytes.toString('base64')
}

function fontFaceRule(weight: number, base64: string): string {
  return [
    '@font-face {',
    "  font-family: 'Inter';",
    '  font-style: normal;',
    `  font-weight: ${weight};`,
    '  font-display: block;',
    `  src: url(data:font/woff2;base64,${base64}) format('woff2');`,
    '  unicode-range: U+0020-007E;',
    '}',
  ].join('\n')
}

async function main(): Promise<void> {
  const clientJs = await buildClientBundle()
  const bootJs = await bundle(join(ROOT, 'src', 'ui', 'boot.ts'), 'UI boot')
  const componentCss = await collectComponentCss()
  const serverJs = await buildServerBundle()

  const layoutCss = normalizeEol(
    await readFile(join(ROOT, 'src', 'ui', 'styles', 'layout.css'), 'utf8'),
  ).trim()

  const themeEntries: Record<string, string> = {}
  const themeBytes: Array<readonly [string, number]> = []
  for (const theme of THEMES) {
    const css = normalizeEol(
      await readFile(join(ROOT, 'src', 'ui', 'themes', `${theme}.css`), 'utf8'),
    ).trim()
    themeEntries[theme] = css
    themeBytes.push([theme, utf8Bytes(css)])
  }

  const fontRules: string[] = []
  for (const font of FONTS) {
    const base64 = await readFontBase64(font.file, font.bytes)
    fontRules.push(fontFaceRule(font.weight, base64))
  }
  const fontCss = fontRules.join('\n\n')

  const generated = [
    '// Generated by scripts/build-ui.ts. Do not edit by hand.',
    "export type ThemeName = 'unity-dark' | 'minimal' | 'unity-light'",
    "export const DEFAULT_THEME: ThemeName = 'unity-dark'",
    `export const LAYOUT_CSS: string = ${JSON.stringify(layoutCss)}`,
    `export const THEME_CSS: Readonly<Record<ThemeName, string>> = ${JSON.stringify(themeEntries, null, 2)}`,
    `export const COMPONENT_CSS: string = ${JSON.stringify(componentCss)}`,
    `export const CLIENT_JS: string = ${JSON.stringify(clientJs)}`,
    `export const BOOT_JS: string = ${JSON.stringify(bootJs)}`,
    `export const FONT_CSS: string = ${JSON.stringify(fontCss)}`,
    '',
    'export function resolveTheme(name: string | undefined): ThemeName {',
    "  if (name === 'unity-dark' || name === 'minimal' || name === 'unity-light') {",
    '    return name',
    '  }',
    '  return DEFAULT_THEME',
    '}',
    '',
  ].join('\n')

  // Enforce the roadmap UTF-8 byte budgets during the build.
  checkBudget('client JavaScript', utf8Bytes(clientJs), BUDGETS.clientJs)
  checkBudget('boot JavaScript', utf8Bytes(bootJs), BUDGETS.bootJs)
  checkBudget('layout CSS', utf8Bytes(layoutCss), BUDGETS.layoutCss)
  for (const [theme, bytes] of themeBytes) {
    checkBudget(`theme ${theme}`, bytes, BUDGETS.themeCss)
  }
  checkBudget('font CSS', utf8Bytes(fontCss), BUDGETS.fontCss)
  checkBudget('component CSS', utf8Bytes(componentCss), BUDGETS.componentCss)
  checkBudget('server bundle', utf8Bytes(serverJs), BUDGETS.serverJs)
  checkBudget('generated assets', utf8Bytes(generated), BUDGETS.generatedAssets)

  await writeFile(
    join(ROOT, 'src', 'ui', 'assets.generated.ts'),
    generated,
    'utf8',
  )
  await writeFile(join(ROOT, 'src', 'ui', 'ssr.generated.js'), serverJs, 'utf8')
  await writeFile(
    join(ROOT, 'src', 'ui', 'ssr.generated.d.ts'),
    SSR_DECLARATION,
    'utf8',
  )
}

await main()
