import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FONT_CSS } from '../src/ui/assets.generated.ts'

// Packaging contract for the offline Inter bundling: the SIL OFL 1.1
// license text ships in the npm tarball and the generated font CSS stays
// within its byte budgets.

const ROOT = join(import.meta.dir, '..')

function readRepo(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf8')
}

describe('offline Inter font contract', () => {
  test('the SIL OFL 1.1 license ships in the npm package files', () => {
    const license = readRepo('FONT-LICENSE.txt')
    expect(license).toContain(
      'Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter)',
    )
    expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1')
    const pkg = JSON.parse(readRepo('package.json')) as { files: string[] }
    expect(pkg.files).toContain('FONT-LICENSE.txt')
  })

  test('font CSS stays within its independent 28 KiB byte budget', () => {
    expect(new TextEncoder().encode(FONT_CSS).length).toBeLessThanOrEqual(
      28 * 1024,
    )
  })

  test('generated assets stay within the 160 KiB byte budget', () => {
    const assets = readFileSync(join(ROOT, 'src', 'ui', 'assets.generated.ts'))
    expect(assets.length).toBeLessThanOrEqual(160 * 1024)
  })
})
