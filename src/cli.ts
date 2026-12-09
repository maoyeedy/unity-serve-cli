#!/usr/bin/env node
import { createApp } from './app.ts'
import { resolveConfig } from './config.ts'
import { startServer } from './server.ts'

async function main(): Promise<void> {
  const config = resolveConfig()
  const app = createApp(config)
  const running = await startServer(app, config)

  let stopping = false
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (stopping) return
      stopping = true
      void running.close().then(() => {
        console.log('Server stopped.')
        process.exit(0)
      })
    })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
