/* sync-kit sha256:23e0a1bbc6c408fa8afb226625676cd252a9b692bf72a2cc678d3a538cee0f75 from unity-farm/design/kit/svelte/keys.ts; edit there, then sync */
// Keyboard movement and type-ahead shared by menus, lists and tabs.

export interface Typed {
  text: string;
  at: number;
}

/** The index Up, Down, Home or End leads to, or null for another key or no enabled entry. */
export function stepIndex(
  count: number,
  from: number,
  key: string,
  wrap: boolean,
  disabled: (index: number) => boolean = () => false,
): number | null {
  const down = key === "ArrowDown" || key === "Home";
  if (!down && key !== "ArrowUp" && key !== "End") return null;
  const dir = down ? 1 : -1;
  let index: number;
  if (key === "Home" || (key === "ArrowDown" && from < 0)) index = 0;
  else if (key === "End" || (key === "ArrowUp" && from < 0)) index = count - 1;
  else index = from + dir;
  for (let tries = 0; tries < count; tries++, index += dir) {
    if (wrap) index = (index + count) % count;
    else if (index < 0 || index >= count) return null;
    if (!disabled(index)) return index;
  }
  return null;
}

/** Letters typed within 700 ms build one word. */
export function addTyped(typed: Typed, key: string, now: number): Typed {
  return { text: (now - typed.at < 700 ? typed.text : "") + key.toLowerCase(), at: now };
}

/** A printable key that is not a shortcut. Space ticks or picks, so it is not one. */
export function isLetter(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  return e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/**
 * The entry to jump to, or -1. One letter, also repeated, goes to the next name after the current
 * one; a longer word may stay on the current one.
 */
export function typeAhead(
  names: readonly string[],
  from: number,
  typed: string,
  disabled: (index: number) => boolean = () => false,
): number {
  const first = typed.charAt(0);
  const repeated = typed === first.repeat(typed.length);
  const word = repeated ? first : typed;
  const start = repeated ? from + 1 : Math.max(from, 0);
  for (let step = 0; step < names.length; step++) {
    const index = (start + step) % names.length;
    if (!disabled(index) && names[index]?.toLowerCase().startsWith(word)) return index;
  }
  return -1;
}
