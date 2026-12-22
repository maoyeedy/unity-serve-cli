import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FONT_CSS } from '../src/ui/assets.generated.ts'

// Executable font contract for the offline Inter bundling. Expected values
// are spec literals from the visual repair plan: ASCII-subset WOFF2 derived
// from Unity 7000.0.0b1's OFL-licensed Inter, embedded as inline data URLs
// with the SIL OFL 1.1 text packaged in the npm tarball.

const ROOT = join(import.meta.dir, '..')

function readRepo(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf8')
}

// [base64 source file, font-weight, decoded WOFF2 byte length]
const FONT_SOURCES: ReadonlyArray<readonly [string, number, number]> = [
  ['src/ui/fonts/inter-regular.woff2.base64', 400, 8328],
  ['src/ui/fonts/inter-semibold.woff2.base64', 600, 8628],
]

interface FontFace {
  weight: number
  base64: string
}

function parseFontFaces(css: string): FontFace[] {
  const faces: FontFace[] = []
  for (const match of css.matchAll(/@font-face \{([^}]*)\}/g)) {
    const body = match[1]
    if (body === undefined) continue
    const weight = /font-weight:\s*(\d+);/.exec(body)?.[1]
    const base64 =
      /url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\('woff2'\)/.exec(
        body,
      )?.[1]
    if (weight === undefined || base64 === undefined) {
      throw new Error(`font-contract: unparseable @font-face rule: ${body}`)
    }
    faces.push({ weight: Number(weight), base64 })
  }
  return faces
}

describe('offline Inter font contract', () => {
  test('font sources decode to WOFF2 signatures at the probed byte sizes', () => {
    for (const [file, , bytes] of FONT_SOURCES) {
      const decoded = Buffer.from(readRepo(file).trim(), 'base64')
      expect(decoded.length, file).toBe(bytes)
      expect(decoded.subarray(0, 4).toString('latin1'), file).toBe('wOF2')
    }
  })

  test('FONT_CSS embeds both weights as inline offline data URLs', () => {
    expect(FONT_CSS).not.toMatch(/https?:/)
    const faces = parseFontFaces(FONT_CSS)
    expect(faces.length).toBe(2)
    for (const [file, weight, bytes] of FONT_SOURCES) {
      const face = faces.find((candidate) => candidate.weight === weight)
      expect(face, `font-weight ${weight}`).toBeDefined()
      const decoded = Buffer.from(face?.base64 ?? '', 'base64')
      expect(decoded.length, `weight ${weight}`).toBe(bytes)
      expect(decoded.subarray(0, 4).toString('latin1')).toBe('wOF2')
      // The embedded data URL round-trips to the checked-in source bytes.
      expect(face?.base64).toBe(
        Buffer.from(readRepo(file).trim(), 'base64').toString('base64'),
      )
    }
  })

  test('every @font-face rule pins family, style, display, and ASCII range', () => {
    for (const match of FONT_CSS.matchAll(/@font-face \{([^}]*)\}/g)) {
      const body = match[1] ?? ''
      expect(body).toContain("font-family: 'Inter';")
      expect(body).toContain('font-style: normal;')
      expect(body).toContain('font-display: block;')
      expect(body).toContain('unicode-range: U+0020-007E;')
      expect(body).toContain("format('woff2');")
    }
  })

  test('the SIL OFL 1.1 license ships in the npm package files', () => {
    const license = readRepo('FONT-LICENSE.txt')
    expect(license).toContain(
      'Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter)',
    )
    expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1')
    const pkg = JSON.parse(readRepo('package.json')) as { files: string[] }
    expect(pkg.files).toContain('FONT-LICENSE.txt')
  })

  test('font CSS stays within its independent 24 KiB byte budget', () => {
    expect(new TextEncoder().encode(FONT_CSS).length).toBeLessThanOrEqual(
      24 * 1024,
    )
  })

  test('generated assets stay within the 160 KiB byte budget', () => {
    const assets = readFileSync(join(ROOT, 'src', 'ui', 'assets.generated.ts'))
    expect(assets.length).toBeLessThanOrEqual(160 * 1024)
  })
})
