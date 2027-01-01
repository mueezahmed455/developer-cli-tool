import type { CliSpec, CommandDef, FlagDef } from "./parser.ts";

export const SUPPORTED_SHELLS = ["bash", "zsh", "fish"] as const;
export type Shell = (typeof SUPPORTED_SHELLS)[number];

function escapeSingle(value: string): string {
  return value.replaceAll("'", "'\\''");
}

function escapeZshDesc(value: string): string {
  return escapeSingle(value.replaceAll(":", "\\:"));
}

function flagWords(flags: readonly FlagDef[]): string[] {
  const words: string[] = [];
  for (const flag of flags) {
    words.push(`--${flag.name}`);
    if (flag.alias) words.push(`-${flag.alias}`);
  }
  return words;
}

function generateBash(spec: CliSpec): string {
  const rootCmds = spec.commands.map((c) => c.name).join(" ");
  const globalFlagWords = flagWords(spec.globalFlags).join(" ");
  const fnName = `_${spec.name.replaceAll(/[^a-zA-Z0-9_]/g, "_")}_completions`;
  const lines: string[] = [
    `# bash completion for ${spec.name} (generated from command registry)`,
    `${fnName}() {`,
    `  local cur prev words cword`,
    `  cur="\${COMP_WORDS[COMP_CWORD]}"`,
    `  prev="\${COMP_WORDS[COMP_CWORD-1]}"`,
    `  local cmd=""`,
    `  local sub=""`,
    `  local i`,
    `  for ((i = 1; i < COMP_CWORD; i++)); do`,
    `    case "\${COMP_WORDS[i]}" in`,
    `      -*) ;;`,
    `      *)`,
    `        if [[ -z "$cmd" ]]; then cmd="\${COMP_WORDS[i]}"`,
    `        elif [[ -z "$sub" ]]; then sub="\${COMP_WORDS[i]}"`,
    `        fi ;;`,
    `    esac`,
    `  done`,
    ``,
  ];

  // Value completions for flags with choices
  const choiceFlags = new Map<string, readonly string[]>();
  const recordChoices = (flags: readonly FlagDef[]) => {
    for (const flag of flags) {
      if (!flag.choices) continue;
      choiceFlags.set(`--${flag.name}`, flag.choices);
      if (flag.alias) choiceFlags.set(`-${flag.alias}`, flag.choices);
    }
  };
  recordChoices(spec.globalFlags);
  for (const cmd of spec.commands) {
    if (cmd.flags) recordChoices(cmd.flags);
    for (const sub of cmd.subcommands ?? []) {
      if (sub.flags) recordChoices(sub.flags);
    }
  }

  if (choiceFlags.size > 0) {
    lines.push(`  case "$prev" in`);
    for (const [flagToken, choices] of choiceFlags) {
      lines.push(`    ${flagToken})`);
      lines.push(`      COMPREPLY=( $(compgen -W "${choices.join(" ")}" -- "$cur") )`);
      lines.push(`      return 0 ;;`);
    }
    lines.push(`  esac`);
    lines.push(``);
  }

  lines.push(`  if [[ -z "$cmd" ]]; then`);
  lines.push(`    COMPREPLY=( $(compgen -W "${rootCmds} ${globalFlagWords}" -- "$cur") )`);
  lines.push(`    return 0`);
  lines.push(`  fi`);
  lines.push(``);
  lines.push(`  case "$cmd" in`);

  for (const cmd of spec.commands) {
    lines.push(`    ${cmd.name})`);
    const cmdFlags = [...flagWords(cmd.flags ?? []), globalFlagWords].filter(Boolean).join(" ");
    if (cmd.subcommands?.length) {
      const subNames = cmd.subcommands.map((s) => s.name).join(" ");
      lines.push(`      if [[ -z "$sub" ]]; then`);
      lines.push(`        COMPREPLY=( $(compgen -W "${subNames} ${cmdFlags}" -- "$cur") )`);
      lines.push(`      else`);
      lines.push(`        case "$sub" in`);
      for (const sub of cmd.subcommands) {
        const subFlags = [...flagWords(sub.flags ?? []), cmdFlags].filter(Boolean).join(" ");
        const argChoices = sub.args?.[0]?.choices?.join(" ") ?? "";
        const candidates = [argChoices, subFlags].filter(Boolean).join(" ");
        lines.push(`          ${sub.name}) COMPREPLY=( $(compgen -W "${candidates}" -- "$cur") ) ;;`);
      }
      lines.push(`        esac`);
      lines.push(`      fi ;;`);
    } else {
      const argChoices = cmd.args?.[0]?.choices?.join(" ") ?? "";
      const candidates = [argChoices, cmdFlags].filter(Boolean).join(" ");
      lines.push(`      COMPREPLY=( $(compgen -W "${candidates}" -- "$cur") ) ;;`);
    }
  }

  lines.push(`  esac`);
  lines.push(`}`);
  lines.push(`complete -F ${fnName} ${spec.name}`);
  return lines.join("\n") + "\n";
}

function zshFlagSpecs(flags: readonly FlagDef[]): string[] {
  const specs: string[] = [];
  for (const flag of flags) {
    const desc = escapeZshDesc(flag.description);
    const valSpec =
      flag.type === "boolean"
        ? ""
        : flag.choices
          ? `:${flag.valueName ?? flag.name}:(${flag.choices.join(" ")})`
          : `:${flag.valueName ?? flag.name}:`;
    if (flag.alias) {
      specs.push(`'(-${flag.alias} --${flag.name})'{-${flag.alias},--${flag.name}}'[${desc}]${valSpec}'`);
    } else {
      specs.push(`'--${flag.name}[${desc}]${valSpec}'`);
    }
  }
  return specs;
}

function generateZsh(spec: CliSpec): string {
  const fnName = `_${spec.name.replaceAll(/[^a-zA-Z0-9_]/g, "_")}`;
  const globalSpecs = zshFlagSpecs(spec.globalFlags);
  const cmdDescs = spec.commands.map((c) => `'${c.name}:${escapeZshDesc(c.description)}'`);

  const lines: string[] = [
    `#compdef ${spec.name}`,
    `# zsh completion for ${spec.name} (generated from command registry)`,
    `${fnName}() {`,
    `  local context state state_descr line`,
    `  typeset -A opt_args`,
    ``,
    `  _arguments -C \\`,
    ...globalSpecs.map((s) => `    ${s} \\`),
    `    '1:command:->commands' \\`,
    `    '*::arg:->args'`,
    ``,
    `  case "$state" in`,
    `    commands)`,
    `      local -a commands=(`,
    ...cmdDescs.map((d) => `        ${d}`),
    `      )`,
    `      _describe 'command' commands`,
    `      ;;`,
    `    args)`,
    `      case "$words[1]" in`,
  ];

  for (const cmd of spec.commands) {
    lines.push(`        ${cmd.name})`);
    if (cmd.subcommands?.length) {
      const subDescs = cmd.subcommands.map((s) => `'${s.name}:${escapeZshDesc(s.description)}'`);
      const cmdFlags = zshFlagSpecs(cmd.flags ?? []);
      lines.push(`          local -a subcommands=(`);
      for (const sd of subDescs) lines.push(`            ${sd}`);
      lines.push(`          )`);
      lines.push(`          _arguments \\`);
      for (const f of cmdFlags) lines.push(`            ${f} \\`);
      lines.push(`            '1:subcommand:->subcmds' \\`);
      lines.push(`            '*::subarg:->subargs'`);
      lines.push(`          case "$state" in`);
      lines.push(`            subcmds) _describe 'subcommand' subcommands ;;`);
      lines.push(`            subargs)`);
      lines.push(`              case "$words[1]" in`);
      for (const sub of cmd.subcommands) {
        const subFlags = zshFlagSpecs(sub.flags ?? []);
        const argSpec = sub.args?.[0]?.choices
          ? `'1:${sub.args[0].name}:(${sub.args[0].choices.join(" ")})'`
          : "";
        if (subFlags.length === 0 && !argSpec) {
          lines.push(`                ${sub.name}) ;;`);
        } else {
          const all = [...subFlags, ...(argSpec ? [argSpec] : [])];
          lines.push(`                ${sub.name}) _arguments ${all.join(" ")} ;;`);
        }
      }
      lines.push(`              esac ;;`);
      lines.push(`          esac`);
    } else {
      const all = [...zshFlagSpecs(cmd.flags ?? [])];
      cmd.args?.forEach((arg, idx) => {
        if (arg.choices) {
          all.push(`'${idx + 1}:${arg.name}:(${arg.choices.join(" ")})'`);
        } else {
          all.push(`'${idx + 1}:${arg.name}:'`);
        }
      });
      if (all.length > 0) {
        lines.push(`          _arguments ${all.join(" ")}`);
      }
    }
    lines.push(`          ;;`);
  }

  lines.push(`      esac`);
  lines.push(`      ;;`);
  lines.push(`  esac`);
  lines.push(`}`);
  lines.push(``);
  lines.push(`${fnName} "$@"`);
  return lines.join("\n") + "\n";
}

function fishFlagLine(bin: string, condition: string, flag: FlagDef): string {
  const parts = [`complete -c ${bin}`];
  if (condition) parts.push(`-n '${condition}'`);
  if (flag.alias) parts.push(`-s ${flag.alias}`);
  parts.push(`-l ${flag.name}`);
  if (flag.type !== "boolean") {
    parts.push("-r");
    if (flag.choices) parts.push(`-a '${flag.choices.join(" ")}'`);
  }
  parts.push(`-d '${escapeSingle(flag.description)}'`);
  return parts.join(" ");
}

function generateFishCommandLines(bin: string, cmd: CommandDef): string[] {
  const lines: string[] = [];
  lines.push(
    `complete -c ${bin} -n '__fish_use_subcommand' -a '${cmd.name}' -d '${escapeSingle(cmd.description)}'`,
  );
  for (const flag of cmd.flags ?? []) {
    lines.push(fishFlagLine(bin, `__fish_seen_subcommand_from ${cmd.name}`, flag));
  }
  if (cmd.subcommands?.length) {
    const subNames = cmd.subcommands.map((s) => s.name).join(" ");
    for (const sub of cmd.subcommands) {
      lines.push(
        `complete -c ${bin} -n '__fish_seen_subcommand_from ${cmd.name}; and not __fish_seen_subcommand_from ${subNames}' -a '${sub.name}' -d '${escapeSingle(sub.description)}'`,
      );
      for (const flag of sub.flags ?? []) {
        lines.push(
          fishFlagLine(
            bin,
            `__fish_seen_subcommand_from ${cmd.name}; and __fish_seen_subcommand_from ${sub.name}`,
            flag,
          ),
        );
      }
    }
  } else if (cmd.args?.[0]?.choices) {
    lines.push(
      `complete -c ${bin} -n '__fish_seen_subcommand_from ${cmd.name}' -a '${cmd.args[0].choices.join(" ")}'`,
    );
  }
  return lines;
}

function generateFish(spec: CliSpec): string {
  const lines: string[] = [
    `# fish completion for ${spec.name} (generated from command registry)`,
    `complete -c ${spec.name} -f`,
  ];
  for (const flag of spec.globalFlags) {
    lines.push(fishFlagLine(spec.name, "", flag));
  }
  for (const cmd of spec.commands) {
    lines.push(...generateFishCommandLines(spec.name, cmd));
  }
  return lines.join("\n") + "\n";
}

export function generateCompletions(spec: CliSpec, shell: string): string {
  switch (shell) {
    case "bash":
      return generateBash(spec);
    case "zsh":
      return generateZsh(spec);
    case "fish":
      return generateFish(spec);
    default:
      throw new Error(
        `Unsupported shell "${shell}". Expected one of: ${SUPPORTED_SHELLS.join(", ")}`,
      );
  }
}
