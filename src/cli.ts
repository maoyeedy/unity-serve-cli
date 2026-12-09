#!/usr/bin/env node
import { createApp } from './app.ts'
import { CLI_NAME, CliError, parseCli } from './config.ts'
import { startServer } from './server.ts'
import { createBuildWatcher } from './watcher.ts'

function reportError(err: unknown): void {
  if (err instanceof CliError) {
    process.stderr.write(`${CLI_NAME}: ${err.message}\n`)
    if (err.hint !== undefined) process.stderr.write(`  ${err.hint}\n`)
    process.exitCode = 1
    return
  }
  console.error(err)
  process.exit(1)
}

async function main(): Promise<void> {
  const command = parseCli()
  if (command.kind === 'help' || command.kind === 'version') {
    process.stdout.write(command.text)
    return
  }

  let boundPort = command.config.port
  const watcher = createBuildWatcher(command.config.targetDir)
  const app = createApp(command.config, {
    watcher,
    getPort: () => boundPort,
  })

  let running: Awaited<ReturnType<typeof startServer>>
  try {
    running = await startServer(app, command.config, {
      open: command.open,
    })
  } catch (err) {
    watcher.close()
    throw err
  }
  boundPort = running.port

  let stopping = false
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (stopping) return
      stopping = true
      watcher.close()
      void running.close().then(() => {
        console.log('Server stopped.')
        process.exit(0)
      })
    })
  }
}

main().catch(reportError)
