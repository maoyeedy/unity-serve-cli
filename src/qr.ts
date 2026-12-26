import { encode } from 'uqr'

// Black on white from the fixed part of the 256-color palette, which terminal
// themes leave alone: a phone needs a dark code on a light ground.
const INK = '\x1b[38;5;16;48;5;231m'
const RESET = '\x1b[0m'

/** Two modules per character, one above the other: upper is 1, lower is 2. */
const BLOCKS = [' ', '\u2580', '\u2584', '\u2588'] as const

/** The text as a QR code, one string per terminal row. */
export function qrLines(text: string): string[] {
  const { data } = encode(text, { border: 2 })
  const lines: string[] = []
  for (let y = 0; y < data.length; y += 2) {
    const row = data[y]?.map((upper, x) => {
      const lower = data[y + 1]?.[x]
      return BLOCKS[(upper ? 1 : 0) + (lower ? 2 : 0)]
    })
    lines.push(`${INK}${row?.join('') ?? ''}${RESET}`)
  }
  return lines
}
