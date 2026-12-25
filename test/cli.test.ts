import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import type { spawn as realSpawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { NetworkInterfaceInfo } from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import packageJson from '../package.json' with { type: 'json' }
import { createApp } from '../src/app.ts'
import type { ServerConfig } from '../src/config.ts'
import {
  formatStartupSummary,
  localUrl,
  type Output,
  openBrowser,
  startServer,
  supportsColor,
} from '../src/server.ts'
import {
  ANSI_SEQUENCE as ANSI,
  distCliEntry,
  makeBuild,
  runCli,
  startServer as startCli,
  stripAnsi,
} from './helpers.ts'

const HTTP_URL = /http:\/\/\S+/g
const HELP = /lanyard --help/

let outer: string
/** A directory that holds two builds. */
let root: string
/** A directory that is itself a build. */
let single: string

beforeAll(async () => {
  outer = await mkdtemp(join(tmpdir(), 'unity-cli-'))
  root = join(outer, 'Builds')
  await makeBuild(join(root, 'Spaceship'))
  await makeBuild(join(root, 'Racer'))
  single = join(outer, 'Solo')
  await makeBuild(single)
})

afterAll(async () => {
  await rm(outer, { recursive: true, force: true })
})

class Capture implements Output {
  text = ''

  write(chunk: string): void {
    this.text += chunk
  }
}

function makeConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    hostname: 'localhost',
    port: 0,
    targetDir: root,
    enableCORS: false,
    enableWasmMultithreading: true,
    ...overrides,
  }
}

const ipv4 = (address: string, internal = false): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal,
  cidr: `${address}/24`,
})

const ipv6 = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: 'ffff:ffff:ffff:ffff::',
  family: 'IPv6',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/64`,
  scopeid: 0,
})

const INTERFACES: readonly NetworkInterfaceInfo[] = [
  ipv4('192.168.1.102'),
  // A second interface that shares the first one's address.
  ipv4('192.168.1.102'),
  ipv4('127.0.0.1', true),
  ipv6('fe80::1'),
]

const urls = (text: string): string[] => text.match(HTTP_URL) ?? []

/** The value shown next to a label such as 'Builds:'. */
function rowValue(summary: string, label: string): string {
  const line = summary
    .split('\n')
    .find((candidate) => candidate.trimStart().startsWith(label))
  if (line === undefined) throw new Error(`no row starts with ${label}`)
  return line.trim().slice(label.length).trim()
}

function summary(
  overrides: Partial<ServerConfig> = {},
  buildPaths: readonly string[] = ['/Spaceship/', '/Racer/'],
  options: {
    color?: boolean
    interfaces?: readonly NetworkInterfaceInfo[]
  } = {},
): string {
  return formatStartupSummary(
    makeConfig(overrides),
    8080,
    buildPaths.map((path) => ({ path })),
    {
      color: false,
      ...options,
    },
  )
}

describe('startup summary', () => {
  test('shows where to connect, what is served, and which header flags are on', () => {
    const text = summary()
    expect(urls(text)).toEqual(['http://localhost:8080/'])
    expect(text).toContain(root)
    expect(rowValue(text, 'Builds:')).toMatch(/\b2\b/)
    expect(rowValue(text, 'Headers:')).toBe('COOP/COEP/CORP')
    expect(text).not.toContain('/__builds/')
    expect(text).not.toMatch(ANSI)
  })

  test('counts every discovered build, or none', () => {
    expect(rowValue(summary({}, []), 'Builds:')).toMatch(/\b(none|0)\b/i)
    expect(rowValue(summary({}, ['/']), 'Builds:')).toMatch(/\b1\b/)
    expect(
      rowValue(summary({}, ['/a/', '/b/', '/c/', '/d/']), 'Builds:'),
    ).toMatch(/\b4\b/)
  })

  const headerFlags: ReadonlyArray<
    readonly [string, Partial<ServerConfig>, string]
  > = [
    ['isolation headers only', {}, 'COOP/COEP/CORP'],
    [
      'isolation headers and CORS',
      { enableCORS: true },
      'COOP/COEP/CORP, CORS',
    ],
    [
      'CORS only',
      { enableCORS: true, enableWasmMultithreading: false },
      'CORS',
    ],
    ['neither', { enableWasmMultithreading: false }, 'none'],
  ]

  for (const [name, overrides, expected] of headerFlags) {
    test(`lists the active header flags: ${name}`, () => {
      expect(rowValue(summary(overrides), 'Headers:')).toBe(expected)
    })
  }

  for (const hostname of ['0.0.0.0', '::', '[::]']) {
    test(`lists each LAN address once when bound to ${hostname}`, () => {
      const text = summary({ hostname }, undefined, { interfaces: INTERFACES })
      expect(urls(text)).toEqual([
        'http://localhost:8080/',
        'http://192.168.1.102:8080/',
      ])
    })
  }

  for (const hostname of ['localhost', '127.0.0.1', '192.168.1.5', '::1']) {
    test(`lists no LAN address when bound to ${hostname}`, () => {
      const text = summary({ hostname }, undefined, { interfaces: INTERFACES })
      expect(urls(text)).toEqual([localUrl(hostname, 8080)])
    })
  }

  test('a wildcard bind without a network address still shows the local URL', () => {
    const text = summary({ hostname: '0.0.0.0' }, undefined, {
      interfaces: [ipv4('127.0.0.1', true), ipv6('fe80::1')],
    })
    expect(urls(text)).toEqual(['http://localhost:8080/'])
  })

  for (const [hostname, expected] of [
    ['localhost', 'http://localhost:8080/'],
    ['127.0.0.1', 'http://127.0.0.1:8080/'],
    ['0.0.0.0', 'http://localhost:8080/'],
    ['::', 'http://localhost:8080/'],
    ['[::]', 'http://localhost:8080/'],
    ['::1', 'http://[::1]:8080/'],
    ['[::1]', 'http://[::1]:8080/'],
  ] as const) {
    test(`the local URL for ${hostname} is ${expected}`, () => {
      expect(localUrl(hostname, 8080)).toBe(expected)
    })
  }

  test('points at /__builds/ when the target directory is itself a build', () => {
    const text = summary({ hostname: '0.0.0.0' }, ['/'], {
      interfaces: INTERFACES,
    })
    expect(urls(text)).toContain('http://localhost:8080/__builds/')
    expect(text).toMatch(/served at \//)
  })

  test('color adds styling and changes nothing else', () => {
    const config = makeConfig({ hostname: '0.0.0.0', enableCORS: true })
    const builds = [{ path: '/' }, { path: '/Nested/' }]
    const plain = formatStartupSummary(config, 8080, builds, {
      color: false,
      interfaces: INTERFACES,
    })
    const colored = formatStartupSummary(config, 8080, builds, {
      color: true,
      interfaces: INTERFACES,
    })
    expect(plain).not.toMatch(ANSI)
    expect(colored).toMatch(ANSI)
    expect(stripAnsi(colored)).toBe(plain)
  })
})

describe('connecting another device', () => {
  const HINT =
    'No line here when another device connects? Check that both are on the same network and that the firewall allows'
  const TWO = [ipv4('10.0.0.7'), ipv4('192.168.1.102')]
  /** The words of the summary with its line wrapping undone. */
  const unwrapped = (text: string): string => text.replace(/\s+/g, ' ')
  const connect = (
    hostname: string,
    options: Partial<Parameters<typeof formatStartupSummary>[3]> = {},
  ): string =>
    formatStartupSummary(makeConfig({ hostname }), 8658, [], {
      color: true,
      terminal: true,
      interfaces: TWO,
      runtime: 'Node.js',
      ...options,
    })
  /** The QR code rows: dark ink on a light ground, both outside the theme. */
  const qrRows = (text: string): string[] =>
    text.split('\n').filter((line) => line.includes('\x1b[38;5;16;48;5;231m'))

  for (const hostname of ['0.0.0.0', '::', '[::]']) {
    test(`the firewall hint and a QR code show when bound to ${hostname}`, () => {
      const text = connect(hostname)
      expect(unwrapped(stripAnsi(text))).toContain(`${HINT} Node.js.`)
      // A version 2 symbol with a border of 2: 29 columns by 15 rows.
      expect(
        qrRows(text).map((row) => [...stripAnsi(row).trim()].length <= 29),
      ).toEqual(Array<boolean>(15).fill(true))
    })
  }

  for (const hostname of ['localhost', '127.0.0.1', '10.0.0.7']) {
    test(`neither shows when bound to ${hostname}`, () => {
      const text = connect(hostname)
      expect(unwrapped(stripAnsi(text))).not.toContain('another device')
      expect(qrRows(text)).toEqual([])
    })
  }

  test('the hint names the runtime that the firewall has to allow', () => {
    const text = connect('0.0.0.0', { runtime: 'Bun' })
    expect(unwrapped(stripAnsi(text))).toContain(`${HINT} Bun.`)
  })

  const noCode: ReadonlyArray<
    readonly [string, Parameters<typeof connect>[1]]
  > = [
    ['output that is not a terminal', { terminal: false }],
    ['no color, which the code needs', { color: false }],
    ['no network address', { interfaces: [ipv4('127.0.0.1', true)] }],
  ]
  for (const [name, options] of noCode) {
    test(`no QR code with ${name}`, () => {
      expect(qrRows(connect('0.0.0.0', options))).toEqual([])
    })
  }

  test('the address of the outgoing route comes first and is the one in the code', () => {
    const routed = connect('0.0.0.0', { outgoing: '192.168.1.102' })
    expect(urls(stripAnsi(routed))).toEqual([
      'http://localhost:8658/',
      'http://192.168.1.102:8658/',
      'http://10.0.0.7:8658/',
    ])
    const only = connect('0.0.0.0', { interfaces: [ipv4('192.168.1.102')] })
    expect(qrRows(routed)).toEqual(qrRows(only))
    expect(qrRows(routed)).not.toEqual(qrRows(connect('0.0.0.0')))
  })
})

describe('color detection', () => {
  const cases: ReadonlyArray<
    readonly [string, isTTY: boolean, env: NodeJS.ProcessEnv, expected: boolean]
  > = [
    ['a terminal', true, {}, true],
    ['piped output', false, {}, false],
    ['NO_COLOR on a terminal', true, { NO_COLOR: '1' }, false],
    ['NO_COLOR of any value', true, { NO_COLOR: 'false' }, false],
    ['an empty NO_COLOR', true, { NO_COLOR: '' }, true],
    ['FORCE_COLOR when piped', false, { FORCE_COLOR: '1' }, true],
    ['an empty FORCE_COLOR', false, { FORCE_COLOR: '' }, false],
    ['FORCE_COLOR=0', true, { FORCE_COLOR: '0' }, false],
    ['FORCE_COLOR=false', true, { FORCE_COLOR: 'false' }, false],
    [
      'FORCE_COLOR over NO_COLOR',
      false,
      { NO_COLOR: '1', FORCE_COLOR: '1' },
      true,
    ],
  ]

  for (const [name, isTTY, env, expected] of cases) {
    test(`${name} ${expected ? 'allows' : 'forbids'} escapes`, () => {
      expect(supportsColor({ isTTY }, env)).toBe(expected)
    })
  }
})

function fakeSpawn(outcome: 'starts' | 'throws' | 'fails' = 'starts') {
  const calls: Array<{
    command: string
    args: string[]
    options: Record<string, unknown>
  }> = []
  const child = Object.assign(new EventEmitter(), { unref: () => {} })
  const spawn = ((
    command: string,
    args: readonly string[],
    options: Record<string, unknown>,
  ) => {
    calls.push({ command, args: [...args], options })
    if (outcome === 'throws') throw new Error('spawn xdg-open ENOENT')
    if (outcome === 'fails') {
      queueMicrotask(() =>
        child.emit('error', new Error('spawn xdg-open ENOENT')),
      )
    }
    return child
  }) as unknown as typeof realSpawn
  return { calls, spawn }
}

describe('openBrowser', () => {
  const URL_TO_OPEN = 'http://localhost:8080/'

  for (const [platform, command, args, verbatim] of [
    ['win32', 'cmd.exe', ['/d', '/c', `start "" "${URL_TO_OPEN}"`], true],
    ['darwin', 'open', [URL_TO_OPEN], false],
    ['linux', 'xdg-open', [URL_TO_OPEN], false],
    ['freebsd', 'xdg-open', [URL_TO_OPEN], false],
  ] as const) {
    test(`opens the URL with ${command} on ${platform}`, () => {
      const { calls, spawn } = fakeSpawn()
      openBrowser(URL_TO_OPEN, { platform, spawn })
      expect(calls).toEqual([
        {
          command,
          args: [...args],
          options: {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            windowsVerbatimArguments: verbatim,
          },
        },
      ])
    })
  }

  test('uses the command interpreter that ComSpec names on Windows', () => {
    const { calls, spawn } = fakeSpawn()
    openBrowser(URL_TO_OPEN, {
      platform: 'win32',
      env: { ComSpec: 'D:\\Windows\\system32\\cmd.exe' },
      spawn,
    })
    expect(calls[0]?.command).toBe('D:\\Windows\\system32\\cmd.exe')
  })

  test('a launcher that fails to start is reported and never thrown', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const failing = fakeSpawn('fails')
      expect(() =>
        openBrowser(URL_TO_OPEN, { platform: 'linux', spawn: failing.spawn }),
      ).not.toThrow()
      await Promise.resolve()
      expect(error).toHaveBeenCalledTimes(1)
      expect(String(error.mock.calls[0])).toContain(URL_TO_OPEN)

      const throwing = fakeSpawn('throws')
      expect(() =>
        openBrowser(URL_TO_OPEN, { platform: 'linux', spawn: throwing.spawn }),
      ).not.toThrow()
    } finally {
      error.mockRestore()
    }
  })
})

describe('server startup', () => {
  test('prints the summary once the server listens', async () => {
    const out = new Capture()
    const config = makeConfig()
    const running = await startServer(createApp(config), config, {
      color: false,
      stdout: out,
    })
    try {
      expect(out.text).toContain(`http://localhost:${running.port}/`)
      expect(out.text).toContain(root)
      expect(out.text).not.toMatch(ANSI)
      expect(
        (await fetch(`http://localhost:${running.port}/__builds/`)).status,
      ).toBe(200)
    } finally {
      await running.close()
    }
  })

  test('launches the browser with the local URL only when asked', async () => {
    const config = makeConfig()
    const launched: string[] = []
    const launch = (url: string): void => {
      launched.push(url)
    }
    const unasked = await startServer(createApp(config), config, {
      stdout: new Capture(),
      launch,
    })
    try {
      expect(launched).toEqual([])
    } finally {
      await unasked.close()
    }

    const out = new Capture()
    const running = await startServer(createApp(config), config, {
      open: true,
      color: false,
      stdout: out,
      launch,
    })
    try {
      expect(launched).toEqual([`http://localhost:${running.port}/`])
      expect(out.text).toContain(`http://localhost:${running.port}/`)
    } finally {
      await running.close()
    }
  })

  test('a browser that cannot open leaves the server running', async () => {
    const config = makeConfig()
    const running = await startServer(createApp(config), config, {
      open: true,
      stdout: new Capture(),
      launch: () => {
        throw new Error('no browser here')
      },
    })
    try {
      expect(
        (await fetch(`http://localhost:${running.port}/__builds/`)).status,
      ).toBe(200)
    } finally {
      await running.close()
    }
  })

  test('refuses a target that is not a directory before listening', async () => {
    const file = join(outer, 'file.txt')
    await writeFile(file, 'x')
    for (const [targetDir, message] of [
      [join(outer, 'missing'), /Target directory not found/],
      [file, /Target is not a directory/],
    ] as const) {
      const config = makeConfig({ targetDir })
      await expect(
        startServer(createApp(config), config, { stdout: new Capture() }),
      ).rejects.toThrow(message)
    }
  })
})

describe('CLI process', () => {
  test('piped output is plain text with the summary on stdout', async () => {
    const s = await startCli(root)
    try {
      expect(s.stdout()).not.toMatch(ANSI)
      expect(s.stdout()).toContain(`http://localhost:${s.port}/`)
      expect(s.stdout()).toContain(root)
      expect(s.stderr()).toBe('')
      expect((await fetch(`${s.base}/__builds/`)).status).toBe(200)
    } finally {
      s.stop()
    }
  })

  test('FORCE_COLOR styles the output even when piped', async () => {
    const s = await startCli(root, { FORCE_COLOR: '1' })
    try {
      expect(s.stdout()).toMatch(ANSI)
      expect(stripAnsi(s.stdout())).toContain(`http://localhost:${s.port}/`)
    } finally {
      s.stop()
    }
  })

  test('a target that is itself a build announces /__builds/', async () => {
    const s = await startCli(single)
    try {
      expect(s.stdout()).toContain(`http://localhost:${s.port}/__builds/`)
    } finally {
      s.stop()
    }
  })

  test('--help exits 0 and prints the help to stdout', async () => {
    const { code, stdout, stderr } = await runCli(['--help'])
    expect(code).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toContain('Usage')
    expect(stdout).not.toMatch(ANSI)
  })

  test('--version exits 0 and prints the package version to stdout', async () => {
    const { code, stdout, stderr } = await runCli(['--version'])
    expect(code).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toBe(`${packageJson.version}\n`)
  })

  const failures: ReadonlyArray<
    readonly [string, () => readonly string[], RegExp]
  > = [
    [
      'an invalid value',
      () => ['--port', 'abc'],
      /Invalid value for --port: 'abc'/,
    ],
    ['an unknown option', () => ['--bogus'], /Unknown option '--bogus'/],
    [
      'a missing target',
      () => [join(outer, 'missing')],
      /Target directory not found/,
    ],
  ]

  for (const [name, args, message] of failures) {
    test(`${name} exits 1 with the message on stderr`, async () => {
      const { code, stdout, stderr } = await runCli(args())
      expect(code).toBe(1)
      expect(stdout).toBe('')
      expect(stderr).toMatch(message)
      expect(stderr).toMatch(/^lanyard: /)
    })
  }

  test('an option the user gets wrong points at the help', async () => {
    const { stderr } = await runCli(['--bogus'])
    expect(stderr).toMatch(HELP)
  })

  test.each(['127.0.0.1', '0.0.0.0'])(
    'a port that %s holds at the top of the range exits 1 with a one-line error',
    async (other) => {
      const blocker = createServer()
      await new Promise<void>((resolve) => {
        // A port someone else already holds is just as busy.
        blocker.once('error', () => resolve())
        blocker.listen(65535, other, () => resolve())
      })
      try {
        const { code, stdout, stderr } = await runCli([
          '-H',
          '127.0.0.1',
          '-p',
          '65535',
          root,
        ])
        expect(code).toBe(1)
        expect(stdout).toBe('')
        expect(stderr.split('\n').filter(Boolean)).toHaveLength(1)
        expect(stderr).toMatch(/Cannot listen on 127\.0\.0\.1:65535/)
      } finally {
        blocker.close()
      }
    },
  )

  test.skipIf(!existsSync(distCliEntry) && !process.env.CI)(
    'the built Node CLI prints its version',
    async () => {
      const { code, stdout } = await runCli(
        ['--version'],
        {},
        { command: 'node', entry: distCliEntry },
      )
      expect(code).toBe(0)
      expect(stdout).toBe(`${packageJson.version}\n`)
    },
  )
})
