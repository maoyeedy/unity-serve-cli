import { resolve } from 'node:path'
import packageJson from '../package.json' with { type: 'json' }

export interface ServerConfig {
  hostname: string
  port: number
  targetDir: string
  enableCORS: boolean
  enableWasmMultithreading: boolean
}

export const PRODUCT_NAME = 'lanyard'
/** The installed command; the npm package is named lanyard-webgl. */
export const CLI_NAME = 'lanyard'
export const VERSION: string = packageJson.version

/**
 * A problem the user can fix, such as an unknown option or a directory that
 * does not exist. The CLI prints it as a message, without a stack trace.
 */
export class CliError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message)
    this.name = 'CliError'
  }
}

interface FlagSpec<Name extends string = string> {
  readonly name: Name
  readonly short?: string
  /** The flag takes a value, given as the next argument or after `=`. */
  readonly takesValue?: boolean
  /** Environment variable that applies when the flag is absent. */
  readonly env?: string
  /** The default, shown in the help when the flag takes a value. */
  readonly fallback?: string
  readonly description: readonly string[]
}

const FLAGS = [
  {
    name: 'port',
    short: 'p',
    takesValue: true,
    env: 'PORT',
    fallback: '8658',
    description: ['Port to listen on.'],
  },
  {
    name: 'host',
    short: 'H',
    takesValue: true,
    env: 'HOST',
    fallback: 'localhost',
    description: [
      'Host address to bind. 0.0.0.0 also serves the builds on',
      'the local network.',
    ],
  },
  {
    name: 'open',
    description: ['Open the local URL in the default browser after startup.'],
  },
  {
    name: 'cors',
    env: 'ENABLE_CORS=true',
    description: ['Send Access-Control-Allow-Origin: * on every response.'],
  },
  {
    name: 'no-mt',
    env: 'ENABLE_WASM_MULTITHREADING=false',
    description: [
      'Omit the cross-origin isolation headers (COOP/COEP/CORP),',
      'which multithreaded builds need.',
    ],
  },
  {
    name: 'version',
    short: 'v',
    description: ['Print the version and exit.'],
  },
  {
    name: 'help',
    short: 'h',
    description: ['Print this help and exit.'],
  },
] as const satisfies readonly FlagSpec[]

type FlagName = (typeof FLAGS)[number]['name']
type FlagValues = Partial<Record<FlagName, string | true>>

/** The same flags under one type, so optional properties can be read. */
const FLAG_SPECS: readonly FlagSpec<FlagName>[] = FLAGS

const FLAG_BY_NAME = new Map<string, FlagSpec<FlagName>>(
  FLAG_SPECS.map((flag) => [flag.name, flag]),
)
const FLAG_BY_SHORT = new Map(
  FLAG_SPECS.flatMap((flag) =>
    flag.short ? [[flag.short, flag] as const] : [],
  ),
)

const DEFAULT_PORT = '8658'
const DEFAULT_HOST = 'localhost'
const PORT_RANGE = 'an integer from 0 to 65535'
const HELP_HINT = `Run '${CLI_NAME} --help' to see the available options.`

const EXAMPLES: ReadonlyArray<readonly [command: string, note: string]> = [
  [CLI_NAME, 'Serve the current directory.'],
  [`${CLI_NAME} Builds -p 9000`, 'Serve Builds on port 9000.'],
  [`${CLI_NAME} Builds -H 0.0.0.0`, 'Serve Builds on the local network.'],
]

interface ParsedFlags {
  values: FlagValues
  positionals: string[]
  /** The first problem found. Parsing stops there. */
  error: CliError | null
}

function parseFlags(argv: readonly string[]): ParsedFlags {
  const values: FlagValues = {}
  const positionals: string[] = []
  const stop = (error: CliError): ParsedFlags => ({
    values,
    positionals,
    error,
  })
  const setValue = (
    name: FlagName,
    value: string | undefined,
  ): ParsedFlags | null => {
    if (value === undefined) {
      return stop(
        new CliError(
          `Option '--${name}' requires a value`,
          `Try '--${name} <${name}>'.`,
        ),
      )
    }
    values[name] = value
    return null
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === undefined) break

    if (arg === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals)
      const inline = equals === -1 ? undefined : arg.slice(equals + 1)
      const flag = FLAG_BY_NAME.get(name)
      if (!flag) {
        return stop(new CliError(`Unknown option '--${name}'`, HELP_HINT))
      }
      if (!flag.takesValue) {
        if (inline !== undefined) {
          return stop(
            new CliError(
              `Option '--${flag.name}' does not take a value`,
              HELP_HINT,
            ),
          )
        }
        values[flag.name] = true
        continue
      }
      const missing = setValue(flag.name, inline ?? argv[i + 1])
      if (missing) return missing
      if (inline === undefined) i++
      continue
    }

    if (arg.startsWith('-') && arg.length > 1) {
      const letters = arg.slice(1)
      for (let j = 0; j < letters.length; j++) {
        const letter = letters[j] ?? ''
        const flag = FLAG_BY_SHORT.get(letter)
        if (!flag) {
          return stop(new CliError(`Unknown option '-${letter}'`, HELP_HINT))
        }
        if (!flag.takesValue) {
          values[flag.name] = true
          continue
        }
        const attached = letters.slice(j + 1)
        const missing = setValue(flag.name, attached || argv[i + 1])
        if (missing) return missing
        if (!attached) i++
        break
      }
      continue
    }

    positionals.push(arg)
  }
  return { values, positionals, error: null }
}

function parsePort(raw: string, source: string): number {
  const port = Number(raw)
  if (!/^\d+$/.test(raw) || port > 65535) {
    throw new CliError(
      `Invalid value for ${source}: '${raw}' (expected ${PORT_RANGE})`,
    )
  }
  return port
}

function parseHost(raw: string, source: string): string {
  if (raw === '') {
    throw new CliError(
      `Invalid value for ${source}: '' (expected a host name or IP address)`,
    )
  }
  return raw
}

function parseTarget(raw: string | undefined): string {
  if (raw === '') {
    throw new CliError(
      `Invalid value for directory: '' (expected a folder path)`,
    )
  }
  return resolve(raw ?? '.')
}

function parseBoolean(
  env: NodeJS.ProcessEnv,
  variable: string,
): boolean | null {
  const raw = env[variable]
  if (raw === undefined) return null
  if (raw !== 'true' && raw !== 'false') {
    throw new CliError(
      `Invalid value for ${variable}: '${raw}' (expected true or false)`,
    )
  }
  return raw === 'true'
}

/**
 * Resolves a value that a flag, an environment variable, or the default
 * supplies, in that order of precedence.
 */
function flagOrEnv(
  values: FlagValues,
  name: FlagName,
  env: NodeJS.ProcessEnv,
  variable: string,
  fallback: string,
): readonly [value: string, source: string] {
  const flag = values[name]
  if (typeof flag === 'string') return [flag, `--${name}`]
  const fromEnv = env[variable]
  if (fromEnv !== undefined) return [fromEnv, variable]
  return [fallback, `default`]
}

function resolveConfig(
  values: FlagValues,
  target: string | undefined,
  env: NodeJS.ProcessEnv,
): ServerConfig {
  const [hostname, hostSource] = flagOrEnv(
    values,
    'host',
    env,
    'HOST',
    DEFAULT_HOST,
  )
  const [port, portSource] = flagOrEnv(
    values,
    'port',
    env,
    'PORT',
    DEFAULT_PORT,
  )
  return {
    hostname: parseHost(hostname, hostSource),
    port: parsePort(port, portSource),
    targetDir: parseTarget(target),
    // A flag leaves its variable unread, as --port does.
    enableCORS:
      values.cors === true || (parseBoolean(env, 'ENABLE_CORS') ?? false),
    enableWasmMultithreading:
      values['no-mt'] !== true &&
      (parseBoolean(env, 'ENABLE_WASM_MULTITHREADING') ?? true),
  }
}

function signature(flag: FlagSpec<FlagName>): string {
  const short = flag.short ? `-${flag.short}, ` : '    '
  const value = flag.takesValue ? ` <${flag.name}>` : ''
  return `${short}--${flag.name}${value}`
}

export function renderHelp(version: string): string {
  const optionWidth = Math.max(
    ...FLAG_SPECS.map((flag) => signature(flag).length),
  )
  const continuation = `  ${' '.repeat(optionWidth + 2)}`
  const options = FLAG_SPECS.flatMap((flag) => {
    const lines = [
      `  ${signature(flag).padEnd(optionWidth)}  ${flag.description[0] ?? ''}`,
      ...flag.description.slice(1).map((line) => `${continuation}${line}`),
    ]
    if (flag.env && flag.fallback) {
      lines.push(`${continuation}Env: ${flag.env}. Default: ${flag.fallback}.`)
    } else if (flag.env) {
      lines.push(`${continuation}Env: ${flag.env}.`)
    }
    return lines
  })
  const exampleWidth = Math.max(...EXAMPLES.map(([command]) => command.length))

  return [
    `${PRODUCT_NAME} ${version}`,
    packageJson.description,
    '',
    'Usage',
    `  ${CLI_NAME} [options] [directory]`,
    '',
    'Arguments',
    '  directory   Directory to serve. Defaults to the current directory. If it',
    '              is itself a Unity build, / runs that build and /__builds/',
    '              lists the builds. Otherwise / lists the builds.',
    '',
    'Options',
    ...options,
    '',
    '  A flag overrides its environment variable, which overrides the default.',
    '  NO_COLOR disables colored output. FORCE_COLOR keeps it when output is',
    '  piped.',
    '',
    'Examples',
    ...EXAMPLES.map(
      ([command, note]) => `  ${command.padEnd(exampleWidth)}  ${note}`,
    ),
    '',
  ].join('\n')
}

export type CliCommand =
  | {
      readonly kind: 'serve'
      readonly config: ServerConfig
      readonly open: boolean
    }
  | { readonly kind: 'help'; readonly text: string }
  | { readonly kind: 'version'; readonly text: string }

export interface ParseOptions {
  /** The version to print. Defaults to the package version. */
  readonly version?: string
}

/**
 * Turns the command line and environment into the command to run. Throws a
 * CliError for input the user has to fix.
 */
export function parseCli(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  options: ParseOptions = {},
): CliCommand {
  const { values, positionals, error } = parseFlags(argv)
  const version = options.version ?? VERSION
  // --help and --version are answered before any problem is reported.
  if (values.help) return { kind: 'help', text: renderHelp(version) }
  if (values.version) return { kind: 'version', text: `${version}\n` }
  if (error) throw error

  const [target, ...extra] = positionals
  const unexpected = extra[0]
  if (unexpected !== undefined) {
    throw new CliError(
      `Unexpected argument '${unexpected}': only one directory can be served`,
      HELP_HINT,
    )
  }

  return {
    kind: 'serve',
    config: resolveConfig(values, target, env),
    open: values.open === true,
  }
}
