/* sync-kit sha256:0eb65aeb5e97754bba5ee75b5228ec189a2b30b47ef4b634f3be0df085d79b66 from unity-farm/design/kit/svelte/geometry.ts; edit there, then sync */
// Splitter limits and popup placement, in CSS pixels.

export interface SplitRules {
  /** Smallest and largest size of the pane the splitter sizes. */
  min: number;
  max: number;
  /** What the other side keeps. */
  rest: number;
  /** Width of the splitter itself. */
  bar: number;
}

/** The size allowed in a row of `available` pixels; the pane's own minimum wins when both cannot fit. */
export function clampSize(size: number, available: number, rules: SplitRules): number {
  const max = Math.min(rules.max, available - rules.bar - rules.rest);
  return Math.max(rules.min, Math.min(Math.round(size), max));
}

/** A pane before the splitter grows to the right, one after it to the left. */
export function dragSize(start: number, delta: number, side: "left" | "right"): number {
  return side === "left" ? start + delta : start - delta;
}

/** A size the user points at, or a step from the size now. */
export type Move = { to: number } | { by: number };

/** What a key does to the pane, or null for another key. */
export function keyMove(
  e: { key: string; shiftKey: boolean },
  side: "left" | "right",
  step: number,
  limits: { min: number; max: number },
  available: number,
): Move | null {
  // Home and End go to the smallest and the largest size.
  if (e.key === "Home") return { to: limits.min };
  if (e.key === "End") return { to: Math.min(limits.max, available) };
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return null;
  const delta = (e.shiftKey ? 3 : 1) * step * (e.key === "ArrowRight" ? 1 : -1);
  return { by: dragSize(0, delta, side) };
}

/**
 * `size` is what the row has room for, `asked` what the user wants within the pane's own limits:
 * the one to keep. Null for a step the limits swallow, so it does not replace what was asked before.
 */
export function resize(value: number, move: Move, available: number, rules: SplitRules): { size: number; asked: number } | null {
  const target = "to" in move ? move.to : value + move.by;
  const asked = Math.max(rules.min, Math.min(Math.round(target), rules.max));
  const size = clampSize(asked, available, rules);
  return "by" in move && size === value ? null : { size, asked };
}

/** The new size when only the limits move it, else null. `saved` is a stored choice to restore. */
export function refit(value: number, saved: number, available: number, rules: SplitRules): number | null {
  const size = clampSize(saved > 0 ? saved : value, available, rules);
  return size === value ? null : size;
}

export function percent(size: number, available: number): number {
  return available > 0 ? Math.round((size / available) * 100) : 0;
}

export interface Placement {
  left: number;
  top: number;
  maxHeight: number;
}

/** Below the anchor, above it when only that side holds the whole popup, always inside the window. */
export function placePopup(
  anchor: { left: number; top: number; bottom: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
): Placement {
  const gap = 4;
  const edge = 8;
  const left = Math.max(edge, Math.min(anchor.left, view.width - size.width - edge));
  const below = view.height - anchor.bottom - gap - edge;
  const above = anchor.top - gap - edge;
  if (size.height <= below || below >= above) return { left, top: anchor.bottom + gap, maxHeight: below };
  return { left, top: anchor.top - gap - Math.min(size.height, above), maxHeight: above };
}
