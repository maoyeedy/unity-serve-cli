import { mount } from 'svelte'
import App from './App.svelte'
import { DEFAULT_SORT, filterAndSortBuilds, shownBuild } from './format.ts'
import type { InitialUiState } from './types.ts'

function readInitialState(): InitialUiState | null {
  const node = document.getElementById('lanyard-state')
  if (!node?.textContent) return null
  try {
    return JSON.parse(node.textContent) as InitialUiState
  } catch {
    return null
  }
}

const initial = readInitialState()
const target = document.getElementById('app')
if (initial && target) {
  // Mount-replace: the SSR DOM is rebuilt from the same components with the
  // same props, so the swap is visually identical. Pre-init geometry came
  // from the SSR HTML and the boot script, both of which have already run;
  // the boot tag embedded after the splitter is inert by now and is not
  // re-rendered (bootTag: '').
  target.innerHTML = ''
  mount(App, {
    target,
    props: {
      ...initial,
      selectedPath:
        shownBuild(
          filterAndSortBuilds(initial.builds, '', DEFAULT_SORT.key),
          null,
        )?.path ?? null,
      bootTag: '',
    },
  })
}
