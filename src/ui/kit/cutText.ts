/* sync-kit sha256:6265dcb98e2ac6e75203315a6566b944d66e258826bb604760b5546b23b15d6a from unity-farm/design/kit/svelte/cutText.ts; edit there, then sync */
// {@attach cutText(name)} cuts an element's user data to its width and keeps the whole text in title.
// Write the text inside the element too, so a server render has it:
//   <span class="k-row-name" {@attach cutText(name)}>{name}</span>

import type { Attachment } from "svelte/attachments";
import { type CutAt, fitText } from "./cut.ts";

interface CutOptions {
  text: string;
  at: CutAt;
}

const options = new WeakMap<Element, CutOptions>();
let resize: ResizeObserver | undefined;
let seen: IntersectionObserver | undefined;

function fit(node: Element): void {
  const current = options.get(node);
  if (!current) return;
  node.textContent = current.text;
  const style = getComputedStyle(node);
  const inner =
    node.getBoundingClientRect().width -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight) -
    parseFloat(style.borderLeftWidth) -
    parseFloat(style.borderRightWidth);
  if (inner <= 0) return;
  const range = document.createRange();
  node.textContent = fitText(current.text, current.at, (candidate) => {
    node.textContent = candidate;
    range.selectNodeContents(node);
    return range.getBoundingClientRect().width <= inner + 0.01;
  });
}

// Only elements on screen are measured, so thousands of rows cost nothing until scrolled to.
function observers(): [ResizeObserver, IntersectionObserver] {
  if (!resize || !seen) {
    const sizes = new ResizeObserver((entries) => entries.forEach((entry) => fit(entry.target)));
    seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) sizes.observe(entry.target);
        else sizes.unobserve(entry.target);
      }
    });
    resize = sizes;
    void document.fonts.ready.then(() => document.querySelectorAll("[data-cut]").forEach(fit));
  }
  return [resize, seen];
}

/** `at` is "middle" for names and paths, "start" for links. */
export function cutText(text: string, at: CutAt = "middle"): Attachment<HTMLElement> {
  return (node) => {
    const [sizes, visible] = observers();
    options.set(node, { text, at });
    node.dataset["cut"] = "";
    node.title = text;
    node.textContent = text;
    // The first entry of each observer fits the text once it is on screen.
    visible.observe(node);
    return () => {
      visible.unobserve(node);
      sizes.unobserve(node);
    };
  };
}
