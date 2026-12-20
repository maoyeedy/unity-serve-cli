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

export type SortKey = 'name' | 'modified' | 'size'

export type FreshnessState = 'watching' | 'updated' | 'reconnecting'

export interface InitialUiState {
  targetDir: string
  hasRootBuild: boolean
  builds: BuildInfo[]
  server: ServerInfoPayload
}
