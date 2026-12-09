# Task prompt: fix the Linux CI failure of the Brotli fixture

Goal: make `bun run check` pass on Linux for branch `2.0`. It passes on Windows.

## Verified on 2026-12-09

- CI runs 48212179074 (commit `2bd2f0f`) and 48213114895 (commit `4a218ad`)
  failed on the ubuntu runner with Bun 1.4.5 and Node 22.23.5. Both failed the
  same two tests in `test/server.test.ts`; the second run had 126 passing tests.
  - `Unity content type, Content-Encoding, and default CORS off per file
    suffix`: `brotliDecompressSync` throws "Decompression failed" in
    `decodeBody` for `/b1/Build/a.wasm.br`.
  - `built Node CLI (dist/cli.js) boots via @hono/node-server and supports
    PORT=0`: `fetch` reports `BrotliDecompressionError` for the same path.
- Reproduced in WSL (Ubuntu 26.04) with Bun 1.4.5, the same revision as CI.
  The body of `/b1/Build/a.wasm.br` is 10 bytes, `7761736d2d6279746573`, which
  is the text `wasm-bytes`, not Brotli data.
- Cause, in the `beforeAll` of `test/server.test.ts`:
  `makeBuild(join(root, 'b1'), 'a.wasm.br')` writes `Build/a.wasm.br` as
  `wasm-bytes`. The list written after it holds `A.WASM.BR` with valid Brotli
  data but not `a.wasm.br`. On Windows both names are one file, so the later
  write replaces the content. On Linux they are two files.
- With `'a.wasm.br'` added to that list, the first test passes in WSL and all
  16 tests of the file pass on Windows.
- The WSL distro is `Ubuntu-26.04`. At the time of writing it had no `bun` and
  no `node` on `PATH`. The repository is at `/mnt/e/Repos/unity-serve-cli`
  there.
- At the time of writing, another session had uncommitted changes in this
  working tree: `biome.json`, `package.json`, `src/app.ts`, `src/scanner.ts`,
  `test/api.test.ts`, `test/homepage.test.ts`, `tsconfig.json`, and new files
  under `src/ui/` and `scripts/`.

## Change

In the `beforeAll` of `test/server.test.ts`, add `'a.wasm.br'` to the list of
files written with `brPayload`, next to `'a.wasm'`.

## Not verified

- The `dist/cli.js` test after the change. The WSL used for the check had no
  Node, so only CI can run it.