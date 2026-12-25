import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import packageJson from '../package.json' with { type: 'json' }
import { CliError, parseCli, type ServerConfig } from '../src/config.ts'

const DEFAULTS: ServerConfig = {
  hostname: 'localhost',
  port: 8080,
  targetDir: resolve('.'),
  enableCORS: false,
  enableWasmMultithreading: true,
}

type Overrides = Partial<ServerConfig> & { open?: boolean }

const HELP = /lanyard --help/

function serve(argv: readonly string[], env: NodeJS.ProcessEnv = {}) {
  const command = parseCli(argv, env)
  if (command.kind !== 'serve') {
    throw new Error(`expected a serve command, got ${command.kind}`)
  }
  return { ...command.config, open: command.open }
}

function failure(argv: readonly string[], env: NodeJS.ProcessEnv = {}) {
  try {
    parseCli(argv, env)
  } catch (err) {
    if (err instanceof CliError) return err
    throw err
  }
  throw new Error('expected parseCli to throw')
}

describe('parseCli', () => {
  test('serves the current directory on localhost:8080 by default', () => {
    expect(serve([], {})).toEqual({ ...DEFAULTS, open: false })
  })

  const precedence: ReadonlyArray<
    readonly [string, readonly string[], NodeJS.ProcessEnv, Overrides]
  > = [
    ['PORT sets the port', [], { PORT: '9000' }, { port: 9000 }],
    [
      '--port overrides PORT',
      ['--port', '9100'],
      { PORT: '9000' },
      { port: 9100 },
    ],
    [
      '--port overrides an invalid PORT',
      ['--port', '9100'],
      { PORT: 'abc' },
      { port: 9100 },
    ],
    ['--port=VALUE', ['--port=9100'], {}, { port: 9100 }],
    ['-p VALUE', ['-p', '9100'], {}, { port: 9100 }],
    ['-pVALUE', ['-p9100'], {}, { port: 9100 }],
    [
      'the last --port wins',
      ['--port', '9000', '--port', '9100'],
      {},
      { port: 9100 },
    ],
    ['HOST sets the host', [], { HOST: '0.0.0.0' }, { hostname: '0.0.0.0' }],
    [
      '--host overrides HOST',
      ['--host', '127.0.0.1'],
      { HOST: '0.0.0.0' },
      { hostname: '127.0.0.1' },
    ],
    ['-H VALUE', ['-H', '127.0.0.1'], {}, { hostname: '127.0.0.1' }],
    [
      'ENABLE_CORS=true enables CORS',
      [],
      { ENABLE_CORS: 'true' },
      { enableCORS: true },
    ],
    ['--cors', ['--cors'], {}, { enableCORS: true }],
    [
      '--cors applies whatever ENABLE_CORS says',
      ['--cors'],
      { ENABLE_CORS: 'false' },
      { enableCORS: true },
    ],
    [
      'ENABLE_WASM_MULTITHREADING=false disables isolation headers',
      [],
      { ENABLE_WASM_MULTITHREADING: 'false' },
      { enableWasmMultithreading: false },
    ],
    ['--no-mt', ['--no-mt'], {}, { enableWasmMultithreading: false }],
    [
      '--no-mt overrides ENABLE_WASM_MULTITHREADING',
      ['--no-mt'],
      { ENABLE_WASM_MULTITHREADING: 'true' },
      { enableWasmMultithreading: false },
    ],
    ['--open', ['--open'], {}, { open: true }],
    [
      'both booleans accept their default spelled out',
      [],
      { ENABLE_CORS: 'false', ENABLE_WASM_MULTITHREADING: 'true' },
      {},
    ],
    [
      'flags override invalid boolean variables',
      ['--cors', '--no-mt'],
      { ENABLE_CORS: '1', ENABLE_WASM_MULTITHREADING: '0' },
      { enableCORS: true, enableWasmMultithreading: false },
    ],
    [
      'no environment variable opens the browser',
      [],
      { OPEN: 'true', BROWSER: 'firefox' },
      { open: false },
    ],
    [
      'flags after the directory',
      ['Builds', '--port', '9000'],
      {},
      { targetDir: resolve('Builds'), port: 9000 },
    ],
    [
      'flags before the directory',
      ['--port', '9000', 'Builds'],
      {},
      { targetDir: resolve('Builds'), port: 9000 },
    ],
    [
      '-- ends the options',
      ['--', '--weird'],
      {},
      { targetDir: resolve('--weird') },
    ],
    ['a lone dash is a directory', ['-'], {}, { targetDir: resolve('-') }],
  ]

  for (const [name, argv, env, expected] of precedence) {
    test(`flags override environment variables, which override defaults: ${name}`, () => {
      expect(serve(argv, env)).toEqual({
        ...DEFAULTS,
        open: false,
        ...expected,
      })
    })
  }

  test('accepts every port from 0 to 65535', () => {
    for (const [raw, port] of [
      ['0', 0],
      ['80', 80],
      ['0080', 80],
      ['65535', 65535],
    ] as const) {
      expect(serve(['--port', raw], {}).port).toBe(port)
      expect(serve([], { PORT: raw }).port).toBe(port)
    }
  })

  const invalid: ReadonlyArray<
    readonly [
      string,
      readonly string[],
      NodeJS.ProcessEnv,
      message: RegExp,
      hint: RegExp | null,
    ]
  > = [
    ['unknown long option', ['--bogus'], {}, /Unknown option '--bogus'/, HELP],
    ['unknown short option', ['-x'], {}, /Unknown option '-x'/, HELP],
    [
      'long option without its value',
      ['--port'],
      {},
      /Option '--port' requires a value/,
      /Try '--port <port>'\./,
    ],
    [
      'short option without its value',
      ['-H'],
      {},
      /Option '--host' requires a value/,
      /Try '--host <host>'\./,
    ],
    [
      'value given to a flag that takes none',
      ['--open=true'],
      {},
      /Option '--open' does not take a value/,
      HELP,
    ],
    [
      'non-numeric port',
      ['--port', 'abc'],
      {},
      /Invalid value for --port: 'abc' \(expected an integer from 0 to 65535\)/,
      null,
    ],
    [
      'negative port',
      ['--port', '-1'],
      {},
      /Invalid value for --port: '-1'/,
      null,
    ],
    [
      'fractional port',
      ['--port', '80.5'],
      {},
      /Invalid value for --port: '80\.5'/,
      null,
    ],
    [
      'port above 65535',
      ['--port', '65536'],
      {},
      /Invalid value for --port: '65536'/,
      null,
    ],
    ['empty port', ['--port='], {}, /Invalid value for --port: ''/, null],
    [
      'invalid PORT',
      [],
      { PORT: 'abc' },
      /Invalid value for PORT: 'abc'/,
      null,
    ],
    ['empty PORT', [], { PORT: '' }, /Invalid value for PORT: ''/, null],
    ['empty host', ['--host='], {}, /Invalid value for --host: ''/, null],
    ['empty HOST', [], { HOST: '' }, /Invalid value for HOST: ''/, null],
    [
      'empty directory',
      [''],
      {},
      /Invalid value for directory: '' \(expected a folder path\)/,
      null,
    ],
    [
      'ENABLE_CORS="1"',
      [],
      { ENABLE_CORS: '1' },
      /Invalid value for ENABLE_CORS: '1' \(expected true or false\)/,
      null,
    ],
    [
      'ENABLE_CORS="True"',
      [],
      { ENABLE_CORS: 'True' },
      /Invalid value for ENABLE_CORS: 'True' \(expected true or false\)/,
      null,
    ],
    [
      'ENABLE_CORS=""',
      [],
      { ENABLE_CORS: '' },
      /Invalid value for ENABLE_CORS: '' \(expected true or false\)/,
      null,
    ],
    [
      'ENABLE_WASM_MULTITHREADING="0"',
      [],
      { ENABLE_WASM_MULTITHREADING: '0' },
      /Invalid value for ENABLE_WASM_MULTITHREADING: '0' \(expected true or false\)/,
      null,
    ],
    [
      'ENABLE_WASM_MULTITHREADING="FALSE"',
      [],
      { ENABLE_WASM_MULTITHREADING: 'FALSE' },
      /Invalid value for ENABLE_WASM_MULTITHREADING: 'FALSE' \(expected true or false\)/,
      null,
    ],
    [
      'a second directory',
      ['Builds', 'Other'],
      {},
      /Unexpected argument 'Other': only one directory can be served/,
      HELP,
    ],
  ]

  for (const [name, argv, env, message, hint] of invalid) {
    test(`rejects invalid input: ${name}`, () => {
      const err = failure(argv, env)
      expect(err.message).toMatch(message)
      if (hint) expect(err.hint).toMatch(hint)
      else expect(err.hint).toBeUndefined()
    })
  }

  test('--help or --version before a problem answers instead of an error', () => {
    expect(parseCli(['--help', '--bogus'], {}).kind).toBe('help')
    expect(parseCli(['--version', '--bogus'], {}).kind).toBe('version')
    expect(parseCli(['-hv'], {}).kind).toBe('help')
    expect(failure(['--bogus', '--help'], {}).message).toMatch(/Unknown option/)
  })

  test('--help prints the usage, every flag, its environment variables, and examples', () => {
    const texts = [['--help'], ['-h'], ['-hv'], ['Builds', '--help']].map(
      (argv) => {
        const command = parseCli(argv, {}, { version: '9.9.9' })
        expect(command.kind).toBe('help')
        return command.kind === 'help' ? command.text : ''
      },
    )
    for (const text of texts) {
      expect(text).toContain('lanyard 9.9.9')
      expect(text).toMatch(/^Usage\n {2}lanyard \[options\] \[directory\]$/m)
      for (const expected of [
        '-p, --port <port>',
        '-H, --host <host>',
        '--open',
        '--cors',
        '--no-mt',
        '-v, --version',
        '-h, --help',
        'PORT',
        'HOST',
        'ENABLE_CORS=true',
        'ENABLE_WASM_MULTITHREADING=false',
        '8080',
        'localhost',
        'Examples',
      ]) {
        expect(text).toContain(expected)
      }
      expect(text).not.toMatch(/[^\x20-\x7e\n]/)
      expect(text.endsWith('\n')).toBe(true)
    }
  })

  test('--version prints the package version alone', () => {
    for (const argv of [['-v'], ['--version']]) {
      expect(parseCli(argv, {})).toEqual({
        kind: 'version',
        text: `${packageJson.version}\n`,
      })
    }
    expect(parseCli(['--version'], {}, { version: '9.9.9' })).toEqual({
      kind: 'version',
      text: '9.9.9\n',
    })
  })

  test('--help wins over --version', () => {
    expect(parseCli(['--version', '--help'], {}).kind).toBe('help')
    expect(parseCli(['--help', '--version'], {}).kind).toBe('help')
  })
})
