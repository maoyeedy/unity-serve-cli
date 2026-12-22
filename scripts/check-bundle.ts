import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')

// UTF-8 byte budgets from docs/milestones-2.0.md (M6b), re-baselined for the
// Svelte 5 runtime in migration slice 2 (see the milestones addendum).
// 1 KiB = 1024 bytes.
const CLI_BUDGET = 320 * 1024
const GENERATED_ASSETS_BUDGET = 160 * 1024
const SERVER_BUNDLE_BUDGET = 64 * 1024

async function readBytes(path: string, label: string): Promise<Buffer> {
  try {
    return await readFile(path)
  } catch {
    throw new Error(
      `check-bundle: ${label} not found at ${path}; run "bun run build" first`,
    )
  }
}

function checkBudget(label: string, bytes: number, budget: number): void {
  if (bytes > budget) {
    throw new Error(
      `check-bundle: ${label} is ${bytes} bytes, over the ${budget} byte budget`,
    )
  }
  console.log(`check-bundle: ${label} ${bytes} / ${budget} bytes (ok)`)
}

async function main(): Promise<void> {
  const cli = await readBytes(join(ROOT, 'dist', 'cli.js'), 'dist/cli.js')
  checkBudget('dist/cli.js', cli.length, CLI_BUDGET)

  const assets = await readBytes(
    join(ROOT, 'src', 'ui', 'assets.generated.ts'),
    'src/ui/assets.generated.ts',
  )
  checkBudget('generated assets', assets.length, GENERATED_ASSETS_BUDGET)

  const server = await readBytes(
    join(ROOT, 'src', 'ui', 'ssr.generated.js'),
    'src/ui/ssr.generated.js',
  )
  checkBudget('server bundle', server.length, SERVER_BUNDLE_BUDGET)
}

await main()
