/* sync-kit sha256:a0f74e6a0fb7f5133a971b626437a59832c78a00c47c681006d3b238c377c208 from unity-farm/design/kit/svelte/rows.ts; edit there, then sync */
// The rows of a tree or flat list that are on screen, and what Left and Right do on them.

export interface ListNode {
  readonly id: string;
  /** What letters jump to. */
  readonly name: string;
  /** Present, even empty, on a folder. */
  readonly children?: readonly this[];
}

export interface Row<T extends ListNode> {
  node: T;
  depth: number;
  /** Index of the parent row, -1 at the top level. */
  parent: number;
  folder: boolean;
  expanded: boolean;
  /** Position among its siblings, from 1, and how many there are: for aria-posinset and aria-setsize. */
  pos: number;
  size: number;
}

export function visibleRows<T extends ListNode>(nodes: readonly T[], closed: ReadonlySet<string>): Row<T>[] {
  const rows: Row<T>[] = [];
  const walk = (list: readonly T[], depth: number, parent: number): void => {
    for (const [at, node] of list.entries()) {
      const folder = node.children !== undefined;
      const expanded = folder && !closed.has(node.id);
      const index = rows.push({ node, depth, parent, folder, expanded, pos: at + 1, size: list.length }) - 1;
      if (expanded) walk(node.children ?? [], depth + 1, index);
    }
  };
  walk(nodes, 0, -1);
  return rows;
}

export type Sideways = { toggle: string } | { go: number } | null;

/** Right opens a folder or goes into it; Left closes it or goes to the parent. */
export function sideways<T extends ListNode>(rows: readonly Row<T>[], at: number, key: string): Sideways {
  const row = rows[at];
  if (!row) return null;
  if (key === "ArrowRight") {
    if (!row.folder) return null;
    if (!row.expanded) return { toggle: row.node.id };
    return rows[at + 1]?.parent === at ? { go: at + 1 } : null;
  }
  if (key !== "ArrowLeft") return null;
  if (row.expanded) return { toggle: row.node.id };
  return row.parent < 0 ? null : { go: row.parent };
}
