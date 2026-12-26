import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'

export type ArtifactKind =
  'wasm' | 'mem' | 'data' | 'framework' | 'loader' | 'symbols' | 'other'

export interface BuildArtifact {
  name: string
  kind: ArtifactKind
  size: number
  encoding: 'br' | 'gzip' | null
}

export type BuildWarningCode =
  | 'mt-disabled'
  | 'mt-non-localhost'
  | 'brotli-non-localhost'
  | 'uncompressed-large'

export interface BuildWarning {
  code: BuildWarningCode
  severity: 'warning' | 'info'
  message: string
}

export interface BuildInfo {
  name: string
  path: string
  size: number
  compressionType: string
  modifiedAt: string
  multithreaded: boolean
  artifacts: BuildArtifact[]
  warnings: BuildWarning[]
}

export interface ScanBuildsOptions {
  ignoredDirs?: readonly string[]
  enableWasmMultithreading?: boolean
  hostname?: string
}

export const DEFAULT_IGNORED_DIRS: readonly string[] = [
  'node_modules',
  '.git',
  'Library',
  'Temp',
  'Obj',
]

const LARGE_UNCOMPRESSED_BYTES = 20 * 1024 * 1024

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
])

interface BuildTreeScan {
  size: number
  latestMtimeMs: number
  artifacts: BuildArtifact[]
}

/**
 * Single traversal of one build tree collecting size, latest mtime, and Build
 * artifacts. Hidden entries, ignored directories, and symlinked entries are
 * excluded consistently; the build root and the Build directory root are
 * followed even when symlinked. An inaccessible subdirectory is skipped
 * without discarding the data already collected.
 */
async function scanBuildTree(
  buildDir: string,
  ignoredDirs: readonly string[],
): Promise<BuildTreeScan> {
  let size = 0
  let latestMtimeMs = 0
  const artifacts: BuildArtifact[] = []

  const rootStats = await stat(buildDir).catch(() => null)
  if (!rootStats) return { size, latestMtimeMs, artifacts }
  latestMtimeMs = rootStats.mtimeMs

  async function recurse(absDir: string, relDir: string): Promise<void> {
    let entries: Dirent[]
    try {
      entries = await readdir(absDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const entryRel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isDirectory() && ignoredDirs.includes(entry.name)) continue
      const entryAbs = join(absDir, entry.name)
      if (entry.isSymbolicLink()) {
        // The Build directory root is followed even when symlinked, matching
        // the previous directoryExists/collectBuildArtifacts root behavior;
        // symlinked entries within the tree are excluded.
        if (entryRel !== 'Build' || ignoredDirs.includes(entry.name)) continue
        const targetStats = await stat(entryAbs).catch(() => null)
        if (!targetStats?.isDirectory()) continue
        if (targetStats.mtimeMs > latestMtimeMs) {
          latestMtimeMs = targetStats.mtimeMs
        }
        await recurse(entryAbs, entryRel)
        continue
      }
      const stats = await lstat(entryAbs).catch(() => null)
      if (!stats) continue
      if (stats.mtimeMs > latestMtimeMs) {
        latestMtimeMs = stats.mtimeMs
      }
      if (entry.isDirectory()) {
        await recurse(entryAbs, entryRel)
      } else if (entry.isFile()) {
        size += stats.size
        if (relDir === 'Build' || relDir.startsWith('Build/')) {
          const artifactName =
            relDir === 'Build'
              ? entry.name
              : `${relDir.slice('Build/'.length)}/${entry.name}`
          const { kind, encoding } = classifyArtifact(artifactName)
          artifacts.push({
            name: artifactName,
            kind,
            size: stats.size,
            encoding,
          })
        }
      }
    }
  }

  await recurse(buildDir, '')
  artifacts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return { size, latestMtimeMs, artifacts }
}

/**
 * Text that Unity's loader template compiles in only for threaded builds
 * (BuildTools/UnityLoader/UnityLoader.js, under USE_THREADS).
 */
const THREADED_LOADER_MARKERS = [
  'Your browser does not support multithreading.',
  'mainScriptUrlOrBlob',
]

const MAX_LOADER_BYTES = 2 * 1024 * 1024

/**
 * True only with proof of threads: a pthread worker file, or a loader that was
 * built with them. False means no proof, not a single-threaded build.
 */
async function detectThreads(
  buildDir: string,
  artifacts: readonly BuildArtifact[],
): Promise<boolean> {
  if (
    artifacts.some((a) => /\.worker\.js(\.(br|gz|unityweb))?$/i.test(a.name))
  ) {
    return true
  }
  for (const { name, size } of artifacts) {
    // Unity never compresses the loader, so it can be read as text.
    if (!name.toLowerCase().endsWith('.loader.js') || name.includes('/')) {
      continue
    }
    if (size > MAX_LOADER_BYTES) continue
    const text = await readFile(join(buildDir, 'Build', name), 'utf8').catch(
      () => '',
    )
    if (THREADED_LOADER_MARKERS.some((marker) => text.includes(marker))) {
      return true
    }
  }
  return false
}

/** A loader directly inside Build, which every custom template still ships. */
function hasLoader(artifacts: readonly BuildArtifact[]): boolean {
  return artifacts.some((a) => a.kind === 'loader' && !a.name.includes('/'))
}

/**
 * Whether the scanner lists this directory as a build: TemplateData and a wasm
 * artifact, or index.html and a loader.
 */
export async function isBuildDir(
  dir: string,
  ignoredDirs: readonly string[] = DEFAULT_IGNORED_DIRS,
): Promise<boolean> {
  const [templateData, index] = await Promise.all(
    ['TemplateData', 'index.html'].map((name) =>
      stat(join(dir, name)).catch(() => null),
    ),
  )
  if (!templateData?.isDirectory() && !index?.isFile()) return false
  const { artifacts } = await scanBuildTree(dir, ignoredDirs)
  return (
    (!!templateData?.isDirectory() &&
      artifacts.some((a) => a.kind === 'wasm')) ||
    (!!index?.isFile() && hasLoader(artifacts))
  )
}

async function walk(
  root: string,
  visit: (entry: Dirent, relPath: string) => boolean,
  ignoredDirs: readonly string[] = [],
): Promise<boolean> {
  async function recurse(relDir: string): Promise<boolean> {
    let entries: Dirent[]
    try {
      entries = await readdir(join(root, relDir), { withFileTypes: true })
    } catch {
      return false
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
      if (visit(entry, relPath)) return true
      if (
        entry.isDirectory() &&
        !ignoredDirs.includes(entry.name) &&
        (await recurse(relPath))
      ) {
        return true
      }
    }
    return false
  }
  return recurse('')
}

function classifyArtifact(name: string): {
  kind: ArtifactKind
  encoding: 'br' | 'gzip' | null
} {
  const lower = name.toLowerCase()
  const encoding: 'br' | 'gzip' | null = lower.endsWith('.br')
    ? 'br'
    : lower.endsWith('.gz')
      ? 'gzip'
      : null
  const base = lower.replace(/\.(br|gz|unityweb)$/, '')
  let kind: ArtifactKind = 'other'
  if (base.endsWith('.symbols.json')) kind = 'symbols'
  else if (base.endsWith('.framework.js')) kind = 'framework'
  else if (base.endsWith('.loader.js')) kind = 'loader'
  else if (base.endsWith('.wasm')) kind = 'wasm'
  else if (base.endsWith('.mem')) kind = 'mem'
  else if (base.endsWith('.data')) kind = 'data'
  return { kind, encoding }
}

export async function collectBuildArtifacts(
  buildSubDir: string,
): Promise<BuildArtifact[]> {
  const filePaths: string[] = []
  await walk(buildSubDir, (entry, relPath) => {
    if (!entry.isSymbolicLink() && entry.isFile()) {
      filePaths.push(relPath)
    }
    return false
  })

  const artifacts: BuildArtifact[] = []
  for (const relPath of filePaths) {
    let size = 0
    try {
      const stats = await lstat(join(buildSubDir, relPath))
      size = stats.size
    } catch {
      // Keep 0 if size cannot be read
    }
    const { kind, encoding } = classifyArtifact(relPath)
    artifacts.push({ name: relPath, kind, size, encoding })
  }

  artifacts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return artifacts
}

function detectCompressionType(artifacts: readonly BuildArtifact[]): string {
  const wasmNames = artifacts
    .filter((artifact) => artifact.kind === 'wasm')
    .map((artifact) => artifact.name.toLowerCase())

  if (wasmNames.some((name) => name.endsWith('.wasm.br'))) return 'Brotli'
  if (wasmNames.some((name) => name.endsWith('.wasm.gz'))) return 'Gzip'
  if (wasmNames.some((name) => name.endsWith('.wasm'))) return 'Uncompressed'
  if (wasmNames.some((name) => name.endsWith('.wasm.unityweb'))) {
    return 'Decompression fallback'
  }
  return 'Unknown'
}

export function computeBuildWarnings(
  build: Pick<BuildInfo, 'compressionType' | 'multithreaded' | 'size'>,
  context: { enableWasmMultithreading: boolean; hostname: string },
): BuildWarning[] {
  const warnings: BuildWarning[] = []
  if (build.multithreaded && !context.enableWasmMultithreading) {
    warnings.push({
      code: 'mt-disabled',
      severity: 'warning',
      message:
        'Build is multithreaded, but COOP/COEP headers are disabled (--no-mt).',
    })
  }
  const network = !LOOPBACK_HOSTS.has(context.hostname.toLowerCase())
  if (build.multithreaded && network) {
    warnings.push({
      code: 'mt-non-localhost',
      severity: 'warning',
      message:
        'Build is multithreaded, which needs HTTPS on other devices; over HTTP it runs only through localhost.',
    })
  }
  if (build.compressionType === 'Brotli' && network) {
    warnings.push({
      code: 'brotli-non-localhost',
      severity: 'warning',
      message:
        'Brotli compression over non-localhost HTTP may be rejected by browsers without HTTPS.',
    })
  }
  if (
    build.compressionType === 'Uncompressed' &&
    build.size >= LARGE_UNCOMPRESSED_BYTES
  ) {
    warnings.push({
      code: 'uncompressed-large',
      severity: 'info',
      message:
        'Uncompressed build is 20 MB or larger; enabling Gzip or Brotli reduces download size.',
    })
  }
  return warnings
}

export async function scanBuilds(
  targetDir: string,
  options: ScanBuildsOptions = {},
): Promise<BuildInfo[]> {
  const ignoredDirs = options.ignoredDirs ?? DEFAULT_IGNORED_DIRS
  const enableWasmMultithreading = options.enableWasmMultithreading ?? true
  const hostname = options.hostname ?? 'localhost'
  const builds: BuildInfo[] = []

  try {
    // Directories are named by their path below the target, '' being itself.
    const withTemplateData = new Set<string>()
    const withIndex = new Set<string>()
    const withBuild = new Set<string>()
    await walk(
      targetDir,
      (entry, relPath) => {
        const parent = relPath.slice(0, -entry.name.length - 1)
        if (entry.isDirectory() && entry.name === 'TemplateData') {
          withTemplateData.add(parent)
        } else if (entry.name === 'index.html' && !entry.isDirectory()) {
          withIndex.add(parent)
        } else if (
          entry.name === 'Build' &&
          (entry.isDirectory() || entry.isSymbolicLink())
        ) {
          withBuild.add(parent)
        }
        return false
      },
      ignoredDirs,
    )
    const candidates = new Set(withTemplateData)
    for (const dir of withIndex) {
      if (withBuild.has(dir)) candidates.add(dir)
    }

    for (const relativePath of candidates) {
      const buildDir = join(targetDir, relativePath)
      const { size, latestMtimeMs, artifacts } = await scanBuildTree(
        buildDir,
        ignoredDirs,
      )
      const listed =
        (withTemplateData.has(relativePath) &&
          artifacts.some((artifact) => artifact.kind === 'wasm')) ||
        (withIndex.has(relativePath) && hasLoader(artifacts))
      if (!listed) continue

      const pathParts = relativePath.split(/[/\\]/)
      let buildName: string | undefined
      buildName = pathParts[pathParts.length - 1]
      if (!buildName) {
        buildName = basename(targetDir) || 'Unity WebGL Build'
      }

      const relPath = relative(targetDir, buildDir)
        .split(sep)
        .filter(Boolean)
        .join('/')
      const compressionType = detectCompressionType(artifacts)
      const multithreaded = await detectThreads(buildDir, artifacts)
      const modifiedAt = new Date(latestMtimeMs).toISOString()
      const warnings = computeBuildWarnings(
        { compressionType, multithreaded, size },
        { enableWasmMultithreading, hostname },
      )

      builds.push({
        name: buildName,
        path: relPath
          ? `/${relPath.split('/').map(encodeURIComponent).join('/')}/`
          : '/',
        size,
        compressionType,
        modifiedAt,
        multithreaded,
        artifacts,
        warnings,
      })
    }

    return builds
  } catch (err) {
    console.error('Error scanning builds:', err)
    return []
  }
}
