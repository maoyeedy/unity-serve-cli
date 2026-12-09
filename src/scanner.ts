import type { Dirent } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'

export interface BuildInfo {
  name: string
  path: string
  size: number
  compressionType: string
}

export const DEFAULT_IGNORED_DIRS: readonly string[] = [
  'node_modules',
  '.git',
  'Library',
  'Temp',
  'Obj',
]

async function calculateDirSize(dirPath: string): Promise<number> {
  let totalSize = 0
  try {
    const items = await readdir(dirPath)
    for (const item of items) {
      const itemPath = join(dirPath, item)
      try {
        const stats = await lstat(itemPath)
        if (stats.isDirectory()) {
          totalSize += await calculateDirSize(itemPath)
        } else if (stats.isFile()) {
          totalSize += stats.size
        }
      } catch {
        // Skip inaccessible files
      }
    }
  } catch {
    return 0
  }
  return totalSize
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

async function detectCompressionType(buildDir: string): Promise<string> {
  let compressionType = 'Unknown'
  try {
    const buildSubdir = join(buildDir, 'Build')
    if (await directoryExists(buildSubdir)) {
      const buildFiles = await readdir(buildSubdir)
      for (const file of buildFiles) {
        if (file.endsWith('.wasm.br')) {
          compressionType = 'Brotli'
          break
        }
        if (file.endsWith('.wasm.gz')) {
          compressionType = 'Gzip'
          break
        }
        if (file.endsWith('.wasm')) {
          compressionType = 'Uncompressed'
          break
        }
        if (file.endsWith('.wasm.unityweb')) {
          compressionType = 'Decompression fallback'
          break
        }
      }
    }
  } catch {
    // Skip if directory cannot be read
  }
  return compressionType
}

export async function scanBuilds(
  targetDir: string,
  ignoredDirs: readonly string[] = DEFAULT_IGNORED_DIRS,
): Promise<BuildInfo[]> {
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

      const hasWasm = await walk(
        buildSubDir,
        (entry) => !entry.isDirectory() && entry.name.indexOf('.wasm') > 0,
      )
      if (!hasWasm) continue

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
      const size = await calculateDirSize(buildDir)
      const compressionType = await detectCompressionType(buildDir)

      builds.push({
        name: buildName,
        path: relPath
          ? `/${relPath.split('/').map(encodeURIComponent).join('/')}/`
          : '/',
        size,
        compressionType,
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

function generateBuildsList(builds: readonly BuildInfo[]): string {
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
  discoveredBuilds?: BuildInfo[],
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
