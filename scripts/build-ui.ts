import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { compile, preprocess, type PreprocessorGroup } from 'svelte/compiler'
import { build as viteBuild } from 'vite'

const ROOT = resolve(import.meta.dir, '..')

// Offline Inter font (SIL OFL 1.1, see FONT-LICENSE.txt): one variable
// WOFF2 for weights 400 to 600, cut from the kit's Latin file
// (src/ui/kit/fonts/inter-latin-wght-normal.woff2) with fontTools:
//   fonttools varLib.instancer <kit file> wght=400:600 -o limited.ttf
//   pyftsubset limited.ttf --unicodes=U+0020-007E --flavor=woff2
//     --layout-features+=tnum --no-hinting --desubroutinize
// The source file holds the unwrapped base64 of the WOFF2 bytes; the build validates the
// decoded signature and exact byte length before embedding.
const FONT = { file: 'inter-latin-400-600.woff2.base64', bytes: 19128 }

// UTF-8 byte budgets, defined here and re-baselined for the design kit: one
// variable font for 400, 500 and 600 (was two static ones under 24 KiB), and
// the kit's sheets in place of the theme and layout ones (8 and 16 KiB); the performance-gate decision lives in docs/roadmap.md.
// 1 KiB = 1024 bytes.
const BUDGETS = {
  clientJs: 128 * 1024,
  bootJs: 4 * 1024,
  tokensCss: 4 * 1024,
  kitCss: 24 * 1024,
  localCss: 4 * 1024,
  fontCss: 28 * 1024,
  generatedAssets: 160 * 1024,
  serverJs: 64 * 1024,
  componentCss: 4 * 1024,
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
    format: entry.endsWith('.css') ? undefined : 'iife',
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
 * page <style> so the single-file build ships no external CSS. The shared kit
 * components must have no styles: nothing here would collect them in order.
 */
async function collectComponentCss(): Promise<string> {
  const chunks: string[] = []
  for (const folder of ['', 'kit']) {
    const dir = join(ROOT, 'src', 'ui', folder)
    const files = (await readdir(dir))
      .filter((file) => file.endsWith('.svelte'))
      .sort()
    for (const file of files) {
      const filename = join(dir, file)
      const source = normalizeEol(await readFile(filename, 'utf8'))
      const processed = await preprocess(source, tsPreprocess, { filename })
      const compiled = compile(processed.code, {
        generate: 'client',
        filename,
      })
      const css = compiled.css?.code.trim()
      if (!css) continue
      if (folder) {
        throw new Error(`build-ui: kit component ${file} has a style block`)
      }
      chunks.push(css)
    }
  }
  return chunks.join('\n')
}

/**
 * Minifies one of the page's style sheets. The kit's @font-face rules are
 * dropped: their files are not served, FONT_CSS embeds the font instead.
 */
async function minifyCss(path: string): Promise<string> {
  const source = normalizeEol(
    await readFile(join(ROOT, 'src', 'ui', path), 'utf8'),
  ).replace(/@font-face\s*\{[^}]*\}/g, '')
  const temp = join(ROOT, 'dist-ui-client', path.replace('/', '-'))
  await writeFile(temp, source, 'utf8')
  return bundle(temp, path)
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
        name: 'LanyardUI',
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

function fontFaceRule(base64: string): string {
  return [
    '@font-face {',
    "  font-family: 'Inter';",
    '  font-style: normal;',
    '  font-weight: 400 600;',
    // Never swaps after the first paint, so no text changes its width.
    '  font-display: optional;',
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

  const tokensCss = await minifyCss('kit/tokens.css')
  const kitCss = await minifyCss('kit/kit.css')
  const localCss = await minifyCss('local.css')
  const fontCss = fontFaceRule(await readFontBase64(FONT.file, FONT.bytes))

  const generated = [
    '// Generated by scripts/build-ui.ts. Do not edit by hand.',
    `export const TOKENS_CSS: string = ${JSON.stringify(tokensCss)}`,
    `export const KIT_CSS: string = ${JSON.stringify(kitCss)}`,
    `export const LOCAL_CSS: string = ${JSON.stringify(localCss)}`,
    `export const COMPONENT_CSS: string = ${JSON.stringify(componentCss)}`,
    `export const CLIENT_JS: string = ${JSON.stringify(clientJs)}`,
    `export const BOOT_JS: string = ${JSON.stringify(bootJs)}`,
    `export const FONT_CSS: string = ${JSON.stringify(fontCss)}`,
    '',
  ].join('\n')

  // Enforce the roadmap UTF-8 byte budgets during the build.
  checkBudget('client JavaScript', utf8Bytes(clientJs), BUDGETS.clientJs)
  checkBudget('boot JavaScript', utf8Bytes(bootJs), BUDGETS.bootJs)
  checkBudget('tokens CSS', utf8Bytes(tokensCss), BUDGETS.tokensCss)
  checkBudget('kit CSS', utf8Bytes(kitCss), BUDGETS.kitCss)
  checkBudget('local CSS', utf8Bytes(localCss), BUDGETS.localCss)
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
