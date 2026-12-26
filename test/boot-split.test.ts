import { describe, expect, test } from 'bun:test'
import {
  computeBootSplit,
  parseSavedSplit,
  readSavedSplit,
} from '../src/ui/boot.ts'

describe('parseSavedSplit falls back and clamps the saved request', () => {
  const cases: ReadonlyArray<readonly [string | null, number]> = [
    [null, 60],
    ['', 60],
    ['abc', 60],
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

describe('computeBootSplit keeps the inspector 340px wide pre-paint', () => {
  // [name, saved, workspace px, requested, effective]; the splitter is 8px.
  // A workspace is the viewport minus the 6px padding on each side.
  const cases: ReadonlyArray<
    readonly [string, string | null, number, number, number]
  > = [
    ['800px viewport with saved 75', '75', 788, 75, 55.84],
    ['1000px viewport with saved 75', '75', 988, 75, 64.78],
    ['1440px viewport keeps saved 75', '75', 1428, 75, 75],
    ['a split saved before still loads', '40', 1428, 40, 40],
    ['missing saved value', null, 1428, 60, 60],
  ]
  for (const [name, saved, width, requested, effective] of cases) {
    test(name, () => {
      expect(computeBootSplit(saved, width)).toEqual({ requested, effective })
    })
  }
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
