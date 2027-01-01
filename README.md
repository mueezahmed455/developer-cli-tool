# developer-cli-tool (`devctl`)

[![CI](https://github.com/mueezahmed455/developer-cli-tool/actions/workflows/ci.yml/badge.svg)](https://github.com/mueezahmed455/developer-cli-tool/actions/workflows/ci.yml)

Dependency-free CLI framework and runnable `devctl` utility built with Node.js v24 native erasable TypeScript and standard library modules only. No Commander, Chalk, or runtime npm dependencies.

## Scope

- **Zero dependencies**: uses only `node:fs`, `node:path`, `node:url`, `node:test`, `node:assert/strict`, and `node:child_process`.
- **Native ANSI colors**: respects `NO_COLOR`, `FORCE_COLOR`, and `isTTY` directly.
- **Layered config**: `defaults < .devctlrc.json < env vars < CLI flags` with strict schema validation and explicit errors on malformed JSON.
- **Single-source completions**: generates valid `bash`, `zsh`, and `fish` completion scripts directly from the `CLI_SPEC` command registry.
- **Intended limit**: minimal framework tailored to `devctl` (no async middleware, plugins, or config file formats beyond JSON).

## Requirements

- Node.js `>=24.0.0` (native TypeScript type stripping)

## Usage

```bash
node src/cli.ts --help
node src/cli.ts --version
node src/cli.ts env check
node src/cli.ts env check --format json
node src/cli.ts config show
node src/cli.ts init --name my-service
node src/cli.ts completions bash   # or zsh, fish
```

## Development

```bash
npm test
npm run demo
```

## Files

- `src/parser.ts` — strict argument parser (subcommands, `--flag=value`, `--flag value`, `-f`, boolean flags/bundles, `--` separator, required/type/choice validation, help text)
- `src/color.ts` — minimal ANSI color helper (`NO_COLOR`, `FORCE_COLOR`, `isTTY`)
- `src/config.ts` — layered JSON/env/CLI config loader with strict validation
- `src/completions.ts` — bash, zsh, and fish completion generators driven by `CliSpec`
- `src/cli.ts` — runnable `devctl` entrypoint
- `tests/cli.test.ts` — unit and end-to-end test suite

## License

MIT — Copyright (c) 2027 Mueez Ahmed
