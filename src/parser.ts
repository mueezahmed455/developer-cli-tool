export type FlagType = "string" | "boolean" | "number";

export interface FlagDef {
  readonly name: string;
  readonly alias?: string;
  readonly type: FlagType;
  readonly description: string;
  readonly required?: boolean;
  readonly choices?: readonly string[];
  readonly default?: string | boolean | number;
  readonly valueName?: string;
}

export interface ArgDef {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean;
  readonly choices?: readonly string[];
}

export interface CommandDef {
  readonly name: string;
  readonly description: string;
  readonly flags?: readonly FlagDef[];
  readonly args?: readonly ArgDef[];
  readonly subcommands?: readonly CommandDef[];
}

export interface CliSpec {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly globalFlags: readonly FlagDef[];
  readonly commands: readonly CommandDef[];
}

export interface ParsedCli {
  commandPath: string[];
  command: CommandDef | null;
  flags: Record<string, string | boolean | number>;
  positionals: string[];
}

export class CliError extends Error {
  readonly exitCode: number;
  readonly helpText: string;

  constructor(message: string, helpText: string = "", exitCode: number = 1) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.helpText = helpText;
  }
}

export function findCommand(spec: CliSpec, commandPath: readonly string[]): CommandDef | null {
  let pool: readonly CommandDef[] = spec.commands;
  let current: CommandDef | null = null;
  for (const segment of commandPath) {
    const next = pool.find((cmd) => cmd.name === segment);
    if (!next) return null;
    current = next;
    pool = next.subcommands ?? [];
  }
  return current;
}

export function collectFlags(spec: CliSpec, commandPath: readonly string[]): FlagDef[] {
  const result: FlagDef[] = [...spec.globalFlags];
  let pool: readonly CommandDef[] = spec.commands;
  for (const segment of commandPath) {
    const cmd = pool.find((item) => item.name === segment);
    if (!cmd) break;
    if (cmd.flags) result.push(...cmd.flags);
    pool = cmd.subcommands ?? [];
  }
  return result;
}

function parseValue(def: FlagDef, raw: string, helpText: string): string | boolean | number {
  if (def.type === "boolean") {
    if (raw === "true" || raw === "1") return true;
    if (raw === "false" || raw === "0") return false;
    throw new CliError(`Invalid boolean value "${raw}" for --${def.name}`, helpText);
  }
  if (def.type === "number") {
    const num = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(num)) {
      throw new CliError(`Invalid number value "${raw}" for --${def.name}`, helpText);
    }
    return num;
  }
  if (def.choices && !def.choices.includes(raw)) {
    throw new CliError(
      `Invalid value "${raw}" for --${def.name}. Expected one of: ${def.choices.join(", ")}`,
      helpText,
    );
  }
  return raw;
}

export function formatHelp(spec: CliSpec, commandPath: readonly string[] = []): string {
  const cmd = commandPath.length > 0 ? findCommand(spec, commandPath) : null;
  const lines: string[] = [];

  const usageParts = [spec.name, ...commandPath];
  if (cmd?.subcommands?.length) usageParts.push("<subcommand>");
  else if (!cmd && spec.commands.length) usageParts.push("<command>");
  for (const arg of cmd?.args ?? []) {
    usageParts.push(arg.required ? `<${arg.name}>` : `[${arg.name}]`);
  }
  usageParts.push("[options]");

  lines.push(`${spec.name} v${spec.version} — ${cmd ? cmd.description : spec.description}`);
  lines.push("");
  lines.push(`Usage: ${usageParts.join(" ")}`);

  const subPool = cmd ? cmd.subcommands : spec.commands;
  if (subPool && subPool.length > 0) {
    lines.push("");
    lines.push(cmd ? "Subcommands:" : "Commands:");
    const pad = Math.max(...subPool.map((item) => item.name.length)) + 2;
    for (const item of subPool) {
      lines.push(`  ${item.name.padEnd(pad)}${item.description}`);
    }
  }

  if (cmd?.args?.length) {
    lines.push("");
    lines.push("Arguments:");
    const pad = Math.max(...cmd.args.map((arg) => arg.name.length)) + 2;
    for (const arg of cmd.args) {
      const choices = arg.choices ? ` (${arg.choices.join("|")})` : "";
      lines.push(`  ${arg.name.padEnd(pad)}${arg.description}${choices}`);
    }
  }

  const flags = collectFlags(spec, commandPath);
  if (flags.length > 0) {
    lines.push("");
    lines.push("Options:");
    const labels = flags.map((flag) => {
      const short = flag.alias ? `-${flag.alias}, ` : "    ";
      const val =
        flag.type === "boolean" ? "" : ` <${flag.valueName ?? (flag.choices ? flag.choices.join("|") : flag.type)}>`;
      return `${short}--${flag.name}${val}`;
    });
    const pad = Math.max(...labels.map((label) => label.length)) + 2;
    flags.forEach((flag, idx) => {
      const meta: string[] = [];
      if (flag.required) meta.push("required");
      if (flag.default !== undefined) meta.push(`default: ${String(flag.default)}`);
      const suffix = meta.length > 0 ? ` [${meta.join(", ")}]` : "";
      lines.push(`  ${labels[idx].padEnd(pad)}${flag.description}${suffix}`);
    });
  }

  return lines.join("\n");
}

export function parseArgs(spec: CliSpec, argv: readonly string[]): ParsedCli {
  const commandPath: string[] = [];
  const flags: Record<string, string | boolean | number> = {};
  const positionals: string[] = [];

  let subPool: readonly CommandDef[] = spec.commands;
  let afterDoubleDash = false;
  let acceptingSubcommands = true;

  const lookupByName = (name: string) => collectFlags(spec, commandPath).find((f) => f.name === name);
  const lookupByAlias = (alias: string) => collectFlags(spec, commandPath).find((f) => f.alias === alias);

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];

    if (afterDoubleDash) {
      positionals.push(token);
      continue;
    }

    if (token === "--") {
      afterDoubleDash = true;
      continue;
    }

    if (acceptingSubcommands && !token.startsWith("-")) {
      const matched = subPool.find((cmd) => cmd.name === token);
      if (matched) {
        commandPath.push(matched.name);
        subPool = matched.subcommands ?? [];
        continue;
      }
      acceptingSubcommands = false;
    }

    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      const name = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
      const help = formatHelp(spec, commandPath);
      const def = lookupByName(name);
      if (!def) {
        throw new CliError(`Unknown flag: --${name}`, help);
      }

      if (eqIdx !== -1) {
        flags[def.name] = parseValue(def, token.slice(eqIdx + 1), help);
      } else if (def.type === "boolean") {
        flags[def.name] = true;
      } else {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new CliError(`Missing value for flag: --${def.name}`, help);
        }
        i++;
        flags[def.name] = parseValue(def, next, help);
      }
      continue;
    }

    if (token.startsWith("-") && token.length > 1) {
      const help = formatHelp(spec, commandPath);
      const eqIdx = token.indexOf("=");
      const shortPart = eqIdx === -1 ? token.slice(1) : token.slice(1, eqIdx);

      if (shortPart.length === 1) {
        const def = lookupByAlias(shortPart);
        if (!def) {
          throw new CliError(`Unknown flag: -${shortPart}`, help);
        }
        if (eqIdx !== -1) {
          flags[def.name] = parseValue(def, token.slice(eqIdx + 1), help);
        } else if (def.type === "boolean") {
          flags[def.name] = true;
        } else {
          const next = argv[i + 1];
          if (next === undefined) {
            throw new CliError(`Missing value for flag: -${shortPart} (--${def.name})`, help);
          }
          i++;
          flags[def.name] = parseValue(def, next, help);
        }
      } else {
        if (eqIdx !== -1) {
          throw new CliError(`Unknown flag: ${token}`, help);
        }
        for (const ch of shortPart) {
          const def = lookupByAlias(ch);
          if (!def) {
            throw new CliError(`Unknown flag: -${ch}`, help);
          }
          if (def.type !== "boolean") {
            throw new CliError(`Flag -${ch} (--${def.name}) requires a value and cannot be bundled`, help);
          }
          flags[def.name] = true;
        }
      }
      continue;
    }

    acceptingSubcommands = false;
    positionals.push(token);
  }

  const command = findCommand(spec, commandPath);
  const help = formatHelp(spec, commandPath);

  if (flags.help !== true && flags.version !== true) {
    for (const def of collectFlags(spec, commandPath)) {
      if (def.required && flags[def.name] === undefined) {
        throw new CliError(`Missing required flag: --${def.name}`, help);
      }
    }

    const args = command?.args ?? [];
    for (let idx = 0; idx < args.length; idx++) {
      const arg = args[idx];
      const value = positionals[idx];
      if (arg.required && value === undefined) {
        throw new CliError(`Missing required argument: <${arg.name}>`, help);
      }
      if (value !== undefined && arg.choices && !arg.choices.includes(value)) {
        throw new CliError(
          `Invalid value "${value}" for <${arg.name}>. Expected one of: ${arg.choices.join(", ")}`,
          help,
        );
      }
    }
  }

  // Apply defaults after required validation so missing required flags still fail.
  for (const def of collectFlags(spec, commandPath)) {
    if (flags[def.name] === undefined && def.default !== undefined) {
      flags[def.name] = def.default;
    }
  }

  return { commandPath, command, flags, positionals };
}
