import { stat } from 'node:fs/promises'
import type { Server as HttpServer } from 'node:http'
import { createAdaptorServer } from '@hono/node-server'
import { getRuntimeKey } from 'hono/adapter'
import type { ServerConfig } from './config.ts'

export interface FetchApp {
  fetch: (request: Request) => Response | Promise<Response>
}

export interface RunningServer {
  port: number
  hostname: string
  close(): Promise<void>
}

function isAddrInUse(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const record = err as { code?: unknown; message?: unknown }
  if (record.code === 'EADDRINUSE') return true
  return (
    typeof record.message === 'string' && record.message.includes('EADDRINUSE')
  )
}

function listenNode(
  server: HttpServer,
  port: number,
  hostname: string,
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      resolvePromise()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, hostname)
  })
}

async function startBunServer(
  app: FetchApp,
  config: ServerConfig,
): Promise<RunningServer> {
  let port = config.port
  while (true) {
    try {
      const bunServer = Bun.serve({
        fetch: app.fetch,
        hostname: config.hostname,
        port,
      })
      const boundPort = bunServer.port ?? port
      console.log(
        `Web server serving at http://${config.hostname}:${boundPort}`,
      )
      return {
        port: boundPort,
        hostname: config.hostname,
        async close(): Promise<void> {
          await bunServer.stop(true)
        },
      }
    } catch (err) {
      if (!isAddrInUse(err) || port >= 65535) throw err
      console.log(`Port ${port} is in use, trying ${port + 1}...`)
      port += 1
    }
  }
}

async function startNodeServer(
  app: FetchApp,
  config: ServerConfig,
): Promise<RunningServer> {
  const server = createAdaptorServer({ fetch: app.fetch }) as HttpServer
  server.keepAliveTimeout = 72000

  let port = config.port
  while (true) {
    try {
      await listenNode(server, port, config.hostname)
      const addr = server.address()
      const boundPort = typeof addr === 'object' && addr ? addr.port : port
      console.log(
        `Web server serving at http://${config.hostname}:${boundPort}`,
      )
      return {
        port: boundPort,
        hostname: config.hostname,
        close(): Promise<void> {
          return new Promise((resolveClose) => {
            server.close(() => resolveClose())
            server.closeAllConnections()
          })
        },
      }
    } catch (err) {
      if (!isAddrInUse(err) || port >= 65535) throw err
      console.log(`Port ${port} is in use, trying ${port + 1}...`)
      port += 1
    }
  }
}

export async function startServer(
  app: FetchApp,
  config: ServerConfig,
): Promise<RunningServer> {
  const targetStats = await stat(config.targetDir)
  if (!targetStats.isDirectory()) {
    throw new Error(`Target is not a directory: ${config.targetDir}`)
  }

  if (getRuntimeKey() === 'bun') {
    return startBunServer(app, config)
  }
  return startNodeServer(app, config)
}
