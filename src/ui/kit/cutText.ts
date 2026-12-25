/* sync-kit sha256:686e4119db79a751a043a0528e68d907ab6525b02d14dda0e709e3d50072b625 from unity-farm/design/kit/svelte/cutText.ts; edit there, then sync */
// {@attach cutText(name)} cuts an element's user data to its width and keeps the whole text in title.
// With `lines`, the text wraps and is cut only when it needs more lines than that. Give the element a
// width that does not follow from its text, or nothing around it stays put and it cannot grow back.
// Write the text inside the element too, so a server render has it:
//   <span class="k-row-name" {@attach cutText(name)}>{name}</span>

import type { Attachment } from "svelte/attachments";
import { type CutAt, fitting } from "./cut.ts";

interface CutOptions {
  text: string;
  at: CutAt;
  lines: number;
}

const options = new WeakMap<Element, CutOptions>();
let resize: ResizeObserver | undefined;

/** Whether the text now in the element fits it, or nothing where the element has no width. */
function room(node: Element, lines: number): (() => boolean) | undefined {
  const style = getComputedStyle(node);
  const inner =
    node.getBoundingClientRect().width -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight) -
    parseFloat(style.borderLeftWidth) -
    parseFloat(style.borderRightWidth);
  if (inner <= 0) return undefined;
  const range = document.createRange();
  const line = lines > 1 ? parseFloat(style.lineHeight) : 0;
  return () => {
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    // Half a line of slack: a glyph box is not exactly a line high.
    if (line) return box.height <= lines * line + line / 2;
    return box.width <= inner + 0.01;
  };
}

// All elements take each step of the search together: every candidate is written before the first is read,
// so a long list is laid out once a step, not once a step and element.
function fit(nodes: readonly Element[]): void {
  const jobs = nodes.flatMap((node) => {
    const current = options.get(node);
    if (!current) return [];
    node.textContent = current.text;
    const search = fitting(current.text, current.at);
    return [{ node, search, step: search.next(), lines: current.lines }];
  });
  let open = jobs.flatMap((job) => {
    const fits = room(job.node, job.lines);
    return fits ? [{ ...job, fits }] : [];
  });
  while (open.length) {
    for (const job of open) job.node.textContent = job.step.value;
    const answers = open.map((job) => job.fits());
    open = open.filter((job, i) => {
      job.step = job.search.next(answers[i] as boolean);
      if (job.step.done) job.node.textContent = job.step.value;
      return !job.step.done;
    });
  }
}

// An element on screen, or close to it, is fitted in the resize observer's report, which comes before
// the paint: a new width never shows a text cut for the old one. The others wait for idle time, so
// thousands of rows do not block a drag.
const stale = new Set<Element>();
let queued = false;

function near(node: Element): boolean {
  const box = node.getBoundingClientRect();
  return box.bottom > -innerHeight && box.top < 2 * innerHeight;
}

function drain(deadline?: IdleDeadline): void {
  queued = false;
  const stop = performance.now() + 8;
  while (stale.size) {
    const batch = [...stale].slice(0, 20);
    batch.forEach((node) => stale.delete(node));
    fit(batch);
    if (deadline ? deadline.timeRemaining() < 8 : performance.now() > stop) break;
  }
  queue();
}

function queue(): void {
  if (queued || !stale.size) return;
  queued = true;
  if (typeof requestIdleCallback === "function") requestIdleCallback(drain, { timeout: 500 });
  else setTimeout(drain);
}

function observer(): ResizeObserver {
  if (!resize) {
    resize = new ResizeObserver((entries) => {
      // All reads before the first write, or each row lays the list out again. A row the browser
      // skips (content-visibility) is not asked for its place, which would lay it out.
      const now: Element[] = [];
      for (const { target } of entries) {
        if (target.checkVisibility({ contentVisibilityAuto: true }) && near(target)) {
          stale.delete(target);
          now.push(target);
        } else stale.add(target);
      }
      fit(now);
      queue();
    });
    void document.fonts.ready.then(() => fit([...document.querySelectorAll("[data-cut]")]));
  }
  return resize;
}

/** `at` is "middle" for names and paths, "start" for links. */
export function cutText(text: string, at: CutAt = "middle", lines = 1): Attachment<HTMLElement> {
  return (node) => {
    const sizes = observer();
    options.set(node, { text, at, lines });
    node.dataset["cut"] = "";
    node.title = text;
    node.textContent = text;
    // The first report fits the text.
    sizes.observe(node);
    return () => {
      sizes.unobserve(node);
      stale.delete(node);
    };
  };
}
