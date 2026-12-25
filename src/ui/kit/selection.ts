/* sync-kit sha256:0c10c2e1eb9e9666b7d9238e5fc5f611a5fad55243aaad0e7752be295f21da89 from unity-farm/design/kit/svelte/selection.ts; edit there, then sync */
// Selection with a range anchor. A selection only shows; ticking is separate.

export interface Selection {
  ids: readonly string[];
  /** Where a Shift range starts. */
  anchor: string | null;
}

export interface Modifiers {
  /** Ctrl or Meta. */
  toggle: boolean;
  /** Shift. */
  range: boolean;
}

/** The selection after a click, or a keyboard move, onto `id`. `order` is the visible rows. */
export function select(
  order: readonly string[],
  current: Selection,
  id: string,
  mods: Modifiers,
  multi: boolean,
): Selection {
  if (!multi) return { ids: [id], anchor: id };
  if (mods.range) {
    const anchor = current.anchor !== null && order.includes(current.anchor) ? current.anchor : id;
    const a = order.indexOf(anchor);
    const b = order.indexOf(id);
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { ids: mods.toggle ? [...new Set([...current.ids, ...range])] : range, anchor };
  }
  if (mods.toggle) {
    const ids = current.ids.includes(id) ? current.ids.filter((other) => other !== id) : [...current.ids, id];
    return { ids, anchor: id };
  }
  return { ids: [id], anchor: id };
}

/** Space ticks the whole selection when the cursor is in it, else only the cursor row. */
export function tickTargets(ids: readonly string[], cursor: string): readonly string[] {
  return ids.includes(cursor) ? ids : [cursor];
}
