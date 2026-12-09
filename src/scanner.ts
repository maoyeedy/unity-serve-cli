import type { Dirent } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'

export type ArtifactKind =
  | 'wasm'
  | 'mem'
  | 'data'
  | 'framework'
  | 'loader'
  | 'symbols'
  | 'other'

export interface BuildArtifact {
  name: string
  kind: ArtifactKind
  size: number
  encoding: 'br' | 'gzip' | null
}

export type BuildWarningCode =
  | 'mt-disabled'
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

async function inspectDir(
  dirPath: string,
): Promise<{ size: number; latestMtimeMs: number }> {
  let size = 0
  let latestMtimeMs = 0
  try {
    latestMtimeMs = (await stat(dirPath)).mtimeMs
  } catch {
    return { size: 0, latestMtimeMs: 0 }
  }

  async function recurse(currentDir: string): Promise<void> {
    let items: string[]
    try {
      items = await readdir(currentDir)
    } catch {
      return
    }
    for (const item of items) {
      const itemPath = join(currentDir, item)
      try {
        const stats = await lstat(itemPath)
        if (stats.mtimeMs > latestMtimeMs) {
          latestMtimeMs = stats.mtimeMs
        }
        if (stats.isDirectory()) {
          await recurse(itemPath)
        } else if (stats.isFile()) {
          size += stats.size
        }
      } catch {
        // Skip inaccessible files
      }
    }
  }

  await recurse(dirPath)
  return { size, latestMtimeMs }
}

async function directoryExists(path: string): Promise<boolean> {
  try {
    const stats = await stat(path)
    return stats.isDirectory()
  } catch {
    return false
  }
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
        'Build has a .mem heap image (multithreaded), but COOP/COEP headers are disabled (--no-mt).',
    })
  }
  if (
    build.compressionType === 'Brotli' &&
    !LOOPBACK_HOSTS.has(context.hostname.toLowerCase())
  ) {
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
    const templateDataPaths: string[] = []
    await walk(
      targetDir,
      (entry, relPath) => {
        if (entry.isDirectory() && entry.name === 'TemplateData') {
          templateDataPaths.push(relPath)
        }
        return false
      },
      ignoredDirs,
    )

    for (const relativePath of templateDataPaths) {
      const buildDir = join(
        targetDir,
        relativePath.replace(/TemplateData$/, ''),
      )
      const buildSubDir = join(buildDir, 'Build')
      if (!(await directoryExists(buildSubDir))) continue

      const artifacts = await collectBuildArtifacts(buildSubDir)
      if (!artifacts.some((artifact) => artifact.kind === 'wasm')) continue

      const pathParts = relativePath.split(/[/\\]/)
      let buildName: string | undefined
      if (pathParts.length >= 2) {
        buildName = pathParts[pathParts.length - 2]
      }
      if (!buildName) {
        buildName = basename(targetDir) || 'Unity WebGL Build'
      }

      const relPath = relative(targetDir, buildDir)
        .split(sep)
        .filter(Boolean)
        .join('/')
      const { size, latestMtimeMs } = await inspectDir(buildDir)
      const compressionType = detectCompressionType(artifacts)
      const multithreaded = artifacts.some(
        (artifact) => artifact.kind === 'mem',
      )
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

function formatSizeToMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)}MB`
}

function escapeHtml(value: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }
  return String(value).replace(/[&<>"']/g, (ch) => map[ch] ?? ch)
}

export type BuildSummary = Pick<
  BuildInfo,
  'name' | 'path' | 'size' | 'compressionType'
>

function generateBuildsList(builds: readonly BuildSummary[]): string {
  if (builds.length === 0) {
    return '<p>No builds available.</p>'
  }

  const buildItems = builds
    .map(
      (build) =>
        `<li><a href="${escapeHtml(build.path)}"><span class="build-name">${escapeHtml(build.name)}</span><span class="build-size">${escapeHtml(build.compressionType)} ${formatSizeToMB(build.size)}</span></a></li>`,
    )
    .join('')

  return `<ul>${buildItems}</ul>`
}

export async function generateHomepage(
  targetDir: string,
  discoveredBuilds?: readonly BuildSummary[],
): Promise<string> {
  const builds = [...(discoveredBuilds ?? (await scanBuilds(targetDir)))]
  builds.sort((a, b) => a.name.localeCompare(b.name))

  const content = generateBuildsList(builds)

  const styles = `
    body {
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      margin: 0;
      background-color: #f8f9fa;
      color: #333;
    }

    .container {
      max-width: 600px;
      margin: 0 auto;
      padding: 30px 20px;
    }

    h1 {
      color: #2c3e50;
      margin-bottom: 30px;
      font-weight: 600;
      border-bottom: 2px solid #e9ecef;
      padding-bottom: 15px;
      font-size: 24px;
      font-style: italic;
    }

    ul {
      list-style-type: none;
      padding: 0;
      margin: 0;
    }

    li {
      margin: 0 0 20px 0;
      padding: 0;
      border-radius: 8px;
      box-shadow: 0 3px 9px rgba(0,0,0,0.08);
      transition: transform 0.2s, box-shadow 0.2s;
      background: white;
      overflow: hidden;
      width: 100%;
    }

    li:hover {
      transform: translateY(-3px);
      box-shadow: 0 3px 12px rgba(0,0,0,0.1);
    }

    a {
      color: #3498db;
      text-decoration: none;
      font-size: 18px;
      display: block;
      padding: 20px;
      text-align: left;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    a:hover {
      color: #2980b9;
    }

    .build-name {
      font-weight: 500;
    }

    .build-size {
      font-size: 12px;
      color: #7f8c8d;
      font-weight: normal;
    }

    p {
      background: white;
      padding: 20px;
      border-radius: 8px;
      box-shadow: 0 3px 10px rgba(0,0,0,0.08);
    }
  `

  return `
    <html>
        <head>
            <title>Unity WebGL Builds</title>
            <style>${styles}</style>
        </head>
        <body>
            <div class="container">
                <h1>Unity WebGL Builds</h1>
                ${content}
            </div>
        </body>
    </html>
  `
}
