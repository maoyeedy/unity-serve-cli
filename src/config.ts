import { resolve } from 'node:path'

export interface ServerConfig {
  hostname: string
  port: number
  targetDir: string
  enableCORS: boolean
  enableWasmMultithreading: boolean
}

export function resolveConfig(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const rawPort = env.PORT ?? '8080'
  const validDigits = /^\d+$/.test(rawPort)
  const port = Number.parseInt(rawPort, 10)
  if (!validDigits || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT ?? ''}`)
  }

  return {
    hostname: env.HOST ?? 'localhost',
    port,
    targetDir: resolve(argv[0] ?? '.'),
    enableCORS: env.ENABLE_CORS === 'true',
    enableWasmMultithreading: env.ENABLE_WASM_MULTITHREADING !== 'false',
  }
}
