import { describe, expect, test } from 'bun:test'
import {
  computeBootSplit,
  parseSavedSplit,
  readSavedSplit,
} from '../src/ui/boot.ts'

describe('parseSavedSplit falls back and clamps the saved request', () => {
  const cases: ReadonlyArray<readonly [string | null, number]> = [
    [null, 55],
    ['', 55],
    ['abc', 55],
    ['55', 55],
    ['75', 75],
    ['62.5', 62.5],
    ['10', 25],
    ['90', 75],
  ]
  for (const [raw, expected] of cases) {
    test(`parseSavedSplit(${JSON.stringify(raw)}) === ${expected}`, () => {
      expect(parseSavedSplit(raw)).toBe(expected)
    })
  }
})

describe('computeBootSplit clamps the effective split pre-paint', () => {
  test('800px viewport with saved 75 clamps to about 66.67%', () => {
    // Workspace is 798px: 800px viewport minus two 1px shell borders.
    const result = computeBootSplit('75', 798, false)
    expect(result.requested).toBe(75)
    expect(result.effective).toBeCloseTo(66.67, 2)
  })

  test('1000px viewport with saved 75 clamps to about 73.35%', () => {
    const result = computeBootSplit('75', 998, false)
    expect(result.requested).toBe(75)
    expect(result.effective).toBeCloseTo(73.35, 2)
  })

  test('narrow viewport keeps the requested split without pixel clamping', () => {
    const result = computeBootSplit('75', 398, true)
    expect(result).toEqual({ requested: 75, effective: 75 })
  })

  test('missing saved value falls back to the default split', () => {
    const result = computeBootSplit(null, 798, false)
    expect(result.requested).toBe(55)
    expect(result.effective).toBe(55)
  })

  test('effective value is rounded to hundredths', () => {
    const result = computeBootSplit('75', 798, false)
    expect(result.effective * 100).toBe(Math.round(result.effective * 100))
  })
})

describe('a split saved by unity-serve carries over once', () => {
  const cases: ReadonlyArray<
    readonly [string, Record<string, string>, string | null]
  > = [
    ['only the old key', { 'unity-serve.split': '40' }, '40'],
    [
      'the new key wins',
      { 'unity-serve.split': '40', 'lanyard.split': '60' },
      '60',
    ],
    ['neither key', {}, null],
  ]
  for (const [name, initial, expected] of cases) {
    test(name, () => {
      const items = new Map(Object.entries(initial))
      const store = {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
      }
      expect(readSavedSplit(() => store)).toBe(expected)
      expect(items.get('lanyard.split') ?? null).toBe(expected)
    })
  }
})
