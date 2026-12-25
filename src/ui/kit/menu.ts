/* sync-kit sha256:615eb1299b1900e3606b68ea796317b5fbcc2c9a30d3139880046c4f639355bf from unity-farm/design/kit/svelte/menu.ts; edit there, then sync */
// One entry of a Menu or Select.

export interface MenuItem {
  value: string;
  label: string;
  /** A fact at the right end. */
  meta?: string;
  title?: string;
  /** Set on a choice, which gets the tick column; leave out on a command. */
  checked?: boolean;
  disabled?: boolean;
  /** A line above this item. */
  separated?: boolean;
}
