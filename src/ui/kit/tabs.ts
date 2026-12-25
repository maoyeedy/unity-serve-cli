/* sync-kit sha256:f75f1a94ffe024bdc31935cdbd8eae603712eacd9d2e49bbea4c203e533b2023 from unity-farm/design/kit/svelte/tabs.ts; edit there, then sync */
// Ids and panel attributes shared by Tabs.svelte and the panels it switches.

export interface Tab {
  id: string;
  label: string;
  /** Findings in this tab. */
  count?: number;
  severity?: "info" | "warn" | "err";
}

export function tabId(name: string, id: string): string {
  return `${name}-tab-${id}`;
}

/** Spread on the panel: <div class="k-scroll" {...panelProps("side", "files", selected)}> */
export function panelProps(name: string, id: string, selected: string) {
  return {
    id: `${name}-panel-${id}`,
    role: "tabpanel" as const,
    "aria-labelledby": tabId(name, id),
    hidden: id !== selected,
  };
}
