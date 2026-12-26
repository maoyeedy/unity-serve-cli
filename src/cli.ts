#!/usr/bin/env node
import { createApp } from './app.ts'
import { CLI_NAME, CliError, parseCli } from './config.ts'
import { createShutdownHandler, startServer } from './server.ts'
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
    onDevice: (address) => process.stdout.write(`${address} connected\n`),
  })

  let running: Awaited<ReturnType<typeof startServer>>
  try {
    running = await startServer(app, command.config, {
      open: command.open,
      // Report the actual bound port (fallback or ephemeral) to the app as
      // soon as the socket listens, not after the startup scan finishes.
      onListening: (port) => {
        boundPort = port
      },
    })
  } catch (err) {
    watcher.close()
    throw err
  }

  const onSignal = createShutdownHandler({ watcher, running })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, onSignal)
  }
}

main().catch(reportError)
