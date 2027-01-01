#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createColors, shouldUseColor } from "./color.ts";
import { generateCompletions, SUPPORTED_SHELLS } from "./completions.ts";
import { ConfigError, loadConfig, type LogLevel, type OutputFormat } from "./config.ts";
import { CliError, formatHelp, parseArgs, type CliSpec } from "./parser.ts";

export const CLI_SPEC: CliSpec = {
  name: "devctl",
  version: "1.0.0",
  description: "Dependency-free developer CLI utility",
  globalFlags: [
    { name: "help", alias: "h", type: "boolean", description: "Show help output" },
    { name: "version", alias: "v", type: "boolean", description: "Print version" },
    { name: "config", alias: "c", type: "string", valueName: "path", description: "Path to JSON config file" },
    {
      name: "format",
      alias: "f",
      type: "string",
      choices: ["text", "json"],
      description: "Output format",
    },
    {
      name: "log-level",
      type: "string",
      choices: ["debug", "info", "warn", "error"],
      description: "Log verbosity",
    },
    { name: "no-color", type: "boolean", description: "Disable ANSI color output" },
  ],
  commands: [
    {
      name: "env",
      description: "Inspect runtime environment",
      subcommands: [
        {
          name: "check",
          description: "Check Node version, workspace, config, and TTY color status",
        },
      ],
    },
    {
      name: "config",
      description: "Inspect effective configuration",
      subcommands: [
        {
          name: "show",
          description: "Print resolved config values and their layer sources",
        },
      ],
    },
    {
      name: "init",
      description: "Create a starter .devctlrc.json file",
      flags: [
        { name: "dir", alias: "d", type: "string", valueName: "path", description: "Target directory" },
        { name: "name", alias: "n", type: "string", valueName: "string", description: "Project name" },
        { name: "force", type: "boolean", description: "Overwrite existing config file" },
      ],
    },
    {
      name: "completions",
      description: "Generate shell completion script from command registry",
      args: [
        {
          name: "shell",
          description: "Target shell",
          required: true,
          choices: SUPPORTED_SHELLS,
        },
      ],
    },
  ],
};

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: NodeJS.ProcessEnv;
  isTTY: boolean;
  cwd: string;
}

const defaultIO = (): CliIO => ({
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  isTTY: Boolean(process.stdout.isTTY),
  cwd: process.cwd(),
});

export function runCli(argv: readonly string[], overrides: Partial<CliIO> = {}): number {
  const io: CliIO = { ...defaultIO(), ...overrides };

  try {
    const parsed = parseArgs(CLI_SPEC, argv);
    const noColorFlag = parsed.flags["no-color"] === true;
    const colorEnabled = noColorFlag ? false : shouldUseColor(io.env, io.isTTY);
    const c = createColors(colorEnabled);

    if (parsed.flags.version === true) {
      io.stdout(`${CLI_SPEC.version}\n`);
      return 0;
    }

    if (parsed.flags.help === true || parsed.commandPath.length === 0) {
      io.stdout(`${formatHelp(CLI_SPEC, parsed.commandPath)}\n`);
      return 0;
    }

    const cliOverrides = {
      ...(parsed.flags.format !== undefined ? { format: parsed.flags.format as OutputFormat } : {}),
      ...(parsed.flags["log-level"] !== undefined ? { logLevel: parsed.flags["log-level"] as LogLevel } : {}),
      ...(noColorFlag ? { color: false } : {}),
    };

    const route = parsed.commandPath.join(" ");

    if (route === "completions") {
      const script = generateCompletions(CLI_SPEC, parsed.positionals[0]);
      io.stdout(script);
      return 0;
    }

    if (route === "env" || route === "config") {
      io.stdout(`${formatHelp(CLI_SPEC, parsed.commandPath)}\n`);
      return 0;
    }

    if (route === "init") {
      const targetDir = resolve(io.cwd, String(parsed.flags.dir ?? "."));
      const targetFile = join(targetDir, ".devctlrc.json");
      if (existsSync(targetFile) && parsed.flags.force !== true) {
        throw new CliError(`Config file already exists: ${targetFile} (pass --force to overwrite)`);
      }
      mkdirSync(targetDir, { recursive: true });
      const projectName = String(parsed.flags.name ?? (basename(targetDir) || "app"));
      const starter = {
        projectName,
        env: "development",
        logLevel: "info",
        format: "text",
        color: true,
        timeoutMs: 5000,
      };
      writeFileSync(targetFile, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
      io.stdout(`${c.green("created")} ${targetFile}\n`);
      return 0;
    }

    const loaded = loadConfig({
      cwd: io.cwd,
      configPath: parsed.flags.config !== undefined ? String(parsed.flags.config) : undefined,
      env: io.env,
      cli: cliOverrides,
    });
    const outColor = createColors(loaded.config.color ? colorEnabled : false);

    if (route === "config show") {
      if (loaded.config.format === "json") {
        io.stdout(
          `${JSON.stringify({ config: loaded.config, filePath: loaded.filePath, sources: loaded.sources }, null, 2)}\n`,
        );
      } else {
        io.stdout(`${outColor.bold("Effective config")}\n`);
        io.stdout(`  file: ${loaded.filePath ?? outColor.dim("(none)")}\n`);
        for (const [key, value] of Object.entries(loaded.config)) {
          const src = loaded.sources[key as keyof typeof loaded.sources];
          io.stdout(`  ${outColor.cyan(key)}: ${String(value)} ${outColor.dim(`[${src}]`)}\n`);
        }
      }
      return 0;
    }

    if (route === "env check") {
      const nodeMajor = Number(process.versions.node.split(".")[0]);
      const checks = {
        nodeVersion: process.version,
        nodeSupported: nodeMajor >= 24,
        platform: process.platform,
        arch: process.arch,
        cwd: io.cwd,
        configFile: loaded.filePath,
        colorEnabled: outColor.enabled,
        isTTY: io.isTTY,
      };
      if (loaded.config.format === "json") {
        io.stdout(`${JSON.stringify(checks, null, 2)}\n`);
      } else {
        const badge = checks.nodeSupported ? outColor.green("ok") : outColor.red("unsupported");
        io.stdout(`${outColor.bold("Environment check")}\n`);
        io.stdout(`  node: ${checks.nodeVersion} (${badge})\n`);
        io.stdout(`  platform: ${checks.platform}/${checks.arch}\n`);
        io.stdout(`  cwd: ${checks.cwd}\n`);
        io.stdout(`  config: ${checks.configFile ?? outColor.dim("(defaults only)")}\n`);
        io.stdout(`  color: ${checks.colorEnabled ? "enabled" : "disabled"} (tty: ${checks.isTTY})\n`);
      }
      return checks.nodeSupported ? 0 : 1;
    }

    throw new CliError(`Unhandled command: ${route}`, formatHelp(CLI_SPEC));
  } catch (err) {
    const colorEnabled = shouldUseColor(io.env, io.isTTY);
    const c = createColors(colorEnabled);
    if (err instanceof CliError) {
      io.stderr(`${c.red("error:")} ${err.message}\n`);
      if (err.helpText) io.stderr(`\n${err.helpText}\n`);
      return err.exitCode;
    }
    if (err instanceof ConfigError) {
      io.stderr(`${c.red("config error:")} ${err.message}\n`);
      return 1;
    }
    io.stderr(`${c.red("error:")} ${(err as Error).message}\n`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  process.exitCode = runCli(process.argv.slice(2));
}
