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

/** Variables that configure the CLI or style its output. */
const MANAGED_ENV = [
  'PORT',
  'HOST',
  'ENABLE_CORS',
  'ENABLE_WASM_MULTITHREADING',
  'NO_COLOR',
  'FORCE_COLOR',
] as const

export type EnvOverrides = Record<string, string | null | undefined>

/**
 * process.env without the variables under test, then with the overrides
 * applied. A null value removes a variable.
 */
export function cliEnv(overrides: EnvOverrides = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const name of MANAGED_ENV) delete env[name]
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null || value === undefined) delete env[name]
    else env[name] = value
  }
  return env
}

const ESCAPE = String.fromCharCode(27)
/** Matches one ANSI Select Graphic Rendition sequence, such as a color. */
export const ANSI_SEQUENCE = new RegExp(`${ESCAPE}\\[[0-9;]*m`)
export const stripAnsi = (text: string): string =>
  text.replace(new RegExp(ANSI_SEQUENCE.source, 'g'), '')

export function randomPort(): number {
  return 20000 + Math.floor(Math.random() * 20000)
}

export interface CliRuntime {
  /** Executable that runs the entry. Defaults to the test runner's own. */
  command?: string
  /** CLI entry to run. Defaults to src/cli.ts. */
  entry?: string
}

export interface CliResult {
  code: number | null
  stdout: string
  stderr: string
}

/** Runs the CLI to completion with piped output. */
export function runCli(
  args: readonly string[],
  env: EnvOverrides = {},
  runtime: CliRuntime = {},
  timeoutMs = 8000,
): Promise<CliResult> {
  const child = spawn(
    runtime.command ?? process.execPath,
    [runtime.entry ?? srcCliEntry, ...args],
    {
      env: cliEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString()
  })
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`CLI did not exit: ${stdout}${stderr}`))
    }, timeoutMs)
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
}

export interface StartedServer {
  base: string
  port: number
  stdout: () => string
  stderr: () => string
  stop: () => void
}

/** Starts the CLI as a child process and resolves once its summary is out. */
export function startServer(
  dir: string,
  env: EnvOverrides = {},
  runtime: CliRuntime = {},
): Promise<StartedServer> {
  const child = spawn(
    runtime.command ?? process.execPath,
    [runtime.entry ?? srcCliEntry, dir],
    {
      env: cliEnv({ PORT: String(randomPort()), ...env }),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let stdout = ''
  let stderr = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`server did not start: ${stdout}${stderr}`)),
      8000,
    )
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      // The summary may carry ANSI styling when a test forces color.
      const match = /Local:\s+(http:\/\/\S+)/.exec(stripAnsi(stdout))
      if (match?.[1]) {
        clearTimeout(timer)
        const port = Number(new URL(match[1]).port)
        resolve({
          base: `http://localhost:${port}`,
          port,
          stdout: () => stdout,
          stderr: () => stderr,
          stop: () => child.kill(),
        })
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`server exited early (${code}): ${stdout}${stderr}`))
    })
  })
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
