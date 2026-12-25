/* sync-kit sha256:c781b945904c761c7687a09d2ebe6d3d58845d105f29f4eab0acc52e50125b57 from unity-farm/scripts/sync-kit.ts; edit there, then sync */
// sync-kit.ts -- copy the design kit into a member, and check that the copies are untouched.
// Usage: bun scripts/sync-kit.ts <member> [--check]      in the farm
//        bun scripts/sync-kit.ts --check                 in a member, which gets its own copy
// <member> is texel, unity-serve-cli or unitypackage-inspector, or a path to a clone of one.
// The farm's --check fails on a copy that differs from the kit, edited or out of date. A member's
// --check has no kit to compare with: it fails on a copy that no longer matches its recorded hash.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";

interface Target {
  css: string;
  fonts: string;
  svelte: string;
  /** Folders only the kit writes to: any other file in them fails --check. */
  owned: string[];
}

const TARGETS: Record<string, Target> = {
  texel: {
    css: "src/client/resources/static/css",
    fonts: "src/client/resources/static/fonts",
    svelte: "src/client/ui/kit",
    owned: ["src/client/ui/kit"],
  },
  "unity-serve-cli": { css: "src/ui/kit", fonts: "src/ui/kit/fonts", svelte: "src/ui/kit", owned: ["src/ui/kit"] },
  "unitypackage-inspector": {
    css: "packages/frontend/src/kit",
    fonts: "packages/frontend/src/kit/fonts",
    svelte: "packages/frontend/src/kit",
    owned: ["packages/frontend/src/kit"],
  },
};

const CHECKER = "scripts/sync-kit.ts";
const MANIFEST = "scripts/sync-kit.json";
// Files by their path under design/assets/fonts; the icons' licence ships beside the font's.
const FONTS = ["inter-latin-wght-normal.woff2", "inter-latin-ext-wght-normal.woff2", "INTER-LICENSE.txt", "../PHOSPHOR-LICENSE.txt"];
const HEADER = /^(?:\/\*|<!--|\/\/) sync-kit sha256:([0-9a-f]{64}) [^\n]*\n/;

const here = join(import.meta.dir, "..");
const inFarm = existsSync(join(here, "design", "kit", "tokens.css"));

function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Text is compared with LF line ends, so a CRLF checkout is not an edit. */
function content(path: string): string | Uint8Array {
  return path.endsWith(".woff2") ? readFileSync(path) : readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

function withHeader(source: string, body: string): string {
  const note = `sync-kit sha256:${sha256(body)} from unity-farm/${source}; edit there, then sync`;
  return source.endsWith(".svelte") ? `<!-- ${note} -->\n${body}` : `/* ${note} */\n${body}`;
}

/** Every file the member should hold, by its path there. */
function expected(target: Target): Map<string, string | Uint8Array> {
  const files = new Map<string, string | Uint8Array>();
  const text = (from: string, to: string, change = (body: string) => body): void => {
    files.set(to, withHeader(from, change(content(join(here, from)) as string)));
  };
  const fontUrl = posix.relative(target.css, target.fonts) || ".";
  text("design/kit/tokens.css", `${target.css}/tokens.css`, (body) => body.replaceAll("../assets/fonts/", `${fontUrl}/`));
  text("design/kit/kit.css", `${target.css}/kit.css`);
  for (const name of readdirSync(join(here, "design/kit/svelte"))) {
    if (!/\.(svelte|ts)$/.test(name) || name === "vite.config.ts") continue;
    text(`design/kit/svelte/${name}`, `${target.svelte}/${name}`);
  }
  for (const name of FONTS) files.set(`${target.fonts}/${basename(name)}`, content(join(here, "design/assets/fonts", name)));
  text("scripts/sync-kit.ts", CHECKER);
  return files;
}

function filesUnder(root: string, folder: string): string[] {
  const full = join(root, folder);
  if (!existsSync(full)) return [];
  return readdirSync(full, { recursive: true, encoding: "utf8" })
    .filter((name) => statSync(join(full, name)).isFile())
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`);
}

function readManifest(member: string): Record<string, string> {
  const path = join(member, MANIFEST);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, string>) : {};
}

/** The member's own check: each recorded file is there and still has its hash. */
function verify(member: string): string[] {
  const manifest = readManifest(member);
  if (Object.keys(manifest).length === 0) return [`${MANIFEST}: missing or empty`];
  const problems: string[] = [];
  for (const [path, hash] of Object.entries(manifest)) {
    const full = join(member, path);
    if (!existsSync(full)) {
      problems.push(`${path}: missing`);
      continue;
    }
    const data = content(full);
    const header = typeof data === "string" ? HEADER.exec(data) : null;
    const headerWrong = header !== null && typeof data === "string" && sha256(data.slice(header[0].length)) !== header[1];
    if (headerWrong || sha256(data) !== hash) problems.push(`${path}: edited; edit the source in unity-farm and sync`);
  }
  const kitFolders = new Set(
    Object.keys(manifest)
      .map((path) => posix.dirname(path))
      .filter((folder) => posix.basename(folder) === "kit"),
  );
  for (const folder of kitFolders) {
    for (const path of filesUnder(member, folder)) if (!(path in manifest)) problems.push(`${path}: not from the kit`);
  }
  return problems;
}

function compare(member: string, target: Target): string[] {
  const files = expected(target);
  const problems = verify(member);
  for (const [path, data] of files) {
    const full = join(member, path);
    if (!existsSync(full)) problems.push(`${path}: not synced`);
    else if (sha256(content(full)) !== sha256(data)) problems.push(`${path}: differs from the kit`);
  }
  for (const folder of target.owned) {
    for (const path of filesUnder(member, folder)) if (!files.has(path)) problems.push(`${path}: not from the kit`);
  }
  return [...new Set(problems)];
}

function sync(member: string, target: Target): void {
  const files = expected(target);
  // A file the kit no longer has goes too.
  for (const path of Object.keys(readManifest(member))) {
    if (!files.has(path)) rmSync(join(member, path), { force: true });
  }
  const manifest: Record<string, string> = {};
  for (const [path, data] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    mkdirSync(dirname(join(member, path)), { recursive: true });
    writeFileSync(join(member, path), data);
    manifest[path] = sha256(data);
  }
  writeFileSync(join(member, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`SYNC  ${member}: ${files.size} files`);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const check = args.includes("--check");
const name = args.find((arg) => !arg.startsWith("--"));
const usage = "Usage: bun scripts/sync-kit.ts <member> [--check], or --check alone inside a member";

let problems: string[] = [];
if (!inFarm) {
  if (!check || name) fail(usage);
  problems = verify(here);
} else {
  if (!name) fail(usage);
  const member = existsSync(join(name, "package.json")) ? resolve(name) : join(here, name);
  const target = TARGETS[basename(member)];
  if (!target) fail(`Unknown member "${basename(member)}"; known: ${Object.keys(TARGETS).join(", ")}`);
  if (!existsSync(join(member, "package.json"))) fail(`No clone at ${member}`);
  if (check) problems = compare(member, target);
  else sync(member, target);
}
if (problems.length > 0) fail(problems.join("\n"));
if (check) console.log("sync-kit: copies match");
