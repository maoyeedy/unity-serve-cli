/* sync-kit sha256:81a160cf77190682754176827acb5479112984e240229382d99702d2fbdcd61c from unity-farm/design/kit/svelte/cut.ts; edit there, then sync */
// Cut user data so the part that differs stays: names and paths in the middle, links at the start.

export type CutAt = "middle" | "start";

/** `keep` characters of `text` around "...". A trailing number and extension are cut last. */
export function cut(text: string, at: CutAt, keep: number): string {
  if (keep >= text.length) return text;
  if (at === "start") return "..." + text.slice(text.length - keep);
  const ending = (/[_-]?\d+(\.[^.]+)?$|\.[^.]+$/.exec(text)?.[0] ?? "").length;
  const tail = Math.min(Math.max(keep - 1, 0), Math.max(Math.floor(keep / 2), ending));
  return text.slice(0, keep - tail) + "..." + text.slice(text.length - tail);
}

/** The search for the longest cut that fits, never under four characters: yields a candidate, takes whether it
 *  fits and returns the text to show. A caller with many elements can so ask about all of them at once. */
export function* fitting(text: string, at: CutAt): Generator<string, string, boolean> {
  if (yield text) return text;
  let low = Math.min(4, text.length);
  let high = text.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (yield cut(text, at, mid)) low = mid;
    else high = mid - 1;
  }
  return cut(text, at, low);
}

/** The longest cut that `fits`, never fewer than four characters. */
export function fitText(text: string, at: CutAt, fits: (candidate: string) => boolean): string {
  const search = fitting(text, at);
  let step = search.next();
  while (!step.done) step = search.next(fits(step.value));
  return step.value;
}
