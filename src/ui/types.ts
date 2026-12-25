import type { BuildInfo } from '../scanner.ts'

export interface ServerInfoPayload {
  name: string
  version: string
  hostname: string
  port: number
  targetDir: string
  enableCORS: boolean
  enableWasmMultithreading: boolean
  localUrl: string
  lanUrls: string[]
}

export interface BuildsPayload {
  targetDir: string
  hasRootBuild: boolean
  builds: BuildInfo[]
}

export type SortKey = 'name' | 'compression' | 'modified' | 'size'

export type SortDir = 'asc' | 'desc'

export interface SortState {
  key: SortKey
  dir: SortDir
}

/**
 * Live server-event connection status feeding the freshness derivation.
 * 'connecting' is the SSR/initial state and 'open' means the channel is live.
 * 'closed' may reconnect, 'unavailable' is a permanent channel failure, and
 * 'unsupported' means the browser has no EventSource implementation.
 */
export type ConnectionStatus =
  'connecting' | 'open' | 'closed' | 'unavailable' | 'unsupported'

/**
 * Inputs to the pure freshness presentation derivation in format.ts:
 * live connection, Refresh activity, per-target Refresh failures, and
 * whether an update was applied.
 */
export interface FreshnessInput {
  connection: ConnectionStatus
  refreshing: boolean
  buildsFailed: boolean
  serverFailed: boolean
  updated: boolean
}

export interface InitialUiState {
  targetDir: string
  hasRootBuild: boolean
  builds: BuildInfo[]
  server: ServerInfoPayload
}

/**
 * Props for the App component, server-rendered and client-mounted. The boot
 * tag is the escaped inline boot script embedded right after the splitter so
 * pre-init observers see the effective split; the client mount passes an
 * empty string because the script has already run by then.
 */
export interface AppProps {
  builds: readonly BuildInfo[]
  selectedPath: string | null
  server: ServerInfoPayload
  targetDir: string
  hasRootBuild: boolean
  bootTag: string
}
