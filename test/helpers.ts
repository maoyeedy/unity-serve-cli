import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const srcCliEntry = fileURLToPath(
  new URL('../src/cli.ts', import.meta.url),
)
export const distCliEntry = fileURLToPath(
  new URL('../dist/cli.js', import.meta.url),
)

function withPort(env: Record<string, string | null | undefined>) {
  const merged: Record<string, string | undefined> = {
    ...process.env,
    PORT: String(randomPort()),
  }
  for (const [key, value] of Object.entries(env)) {
    if (value === null || value === undefined) {
      delete merged[key]
    } else {
      merged[key] = value
    }
  }
  return merged
}

export function randomPort(): number {
  return 20000 + Math.floor(Math.random() * 20000)
}

export interface StartedServer {
  base: string
  port: number
  output: () => string
  stop: () => void
}

export function startServer(
  dir: string,
  env: Record<string, string | null | undefined> = {},
  runtime: { command?: string; entry?: string } = {},
): Promise<StartedServer> {
  const command = runtime.command ?? process.execPath
  const entry = runtime.entry ?? srcCliEntry
  const child = spawn(command, [entry, dir], {
    env: withPort(env),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`server did not start: ${output}`)),
      8000,
    )
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
      const match = /serving at http:\/\/([^:]+):(\d+)/.exec(output)
      if (match?.[2]) {
        clearTimeout(timer)
        const port = Number(match[2])
        resolve({
          base: `http://localhost:${port}`,
          port,
          output: () => output,
          stop: () => child.kill(),
        })
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`server exited early (${code}): ${output}`))
    })
  })
}

export function runToExit(
  dir: string,
  env: Record<string, string | undefined> = {},
): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, [srcCliEntry, dir], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString()
  })
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString()
  })
  return new Promise((resolve) =>
    child.on('exit', (code) => resolve({ code, output })),
  )
}

export async function makeBuild(
  dir: string,
  wasmName = 'a.wasm',
): Promise<void> {
  await mkdir(join(dir, 'TemplateData'), { recursive: true })
  await mkdir(join(dir, 'Build'), { recursive: true })
  await writeFile(join(dir, 'index.html'), '<html>BUILD-INDEX</html>')
  await writeFile(join(dir, 'Build', wasmName), 'wasm-bytes')
}

export function rawGet(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<{
  status: number | undefined
  body: string
  headers: Record<string, string | string[] | undefined>
}> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: 'localhost', port, path, method: 'GET', headers },
      (res) => {
        let body = ''
        res.on('data', (chunk: Buffer) => {
          body += chunk.toString()
        })
        res.on('end', () =>
          resolve({ status: res.statusCode, body, headers: res.headers }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })
}
