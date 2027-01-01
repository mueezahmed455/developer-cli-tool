export interface Colors {
  readonly enabled: boolean;
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  green(text: string): string;
  yellow(text: string): string;
  cyan(text: string): string;
}

export function shouldUseColor(
  env: NodeJS.ProcessEnv = process.env,
  isTTY: boolean = Boolean(process.stdout.isTTY),
): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") {
    return false;
  }
  if (env.FORCE_COLOR !== undefined) {
    return env.FORCE_COLOR !== "" && env.FORCE_COLOR !== "0";
  }
  return isTTY;
}

function wrap(code: string, enabled: boolean): (text: string) => string {
  return enabled ? (text: string) => `\x1b[${code}m${text}\x1b[0m` : (text: string) => text;
}

export function createColors(enabled: boolean = shouldUseColor()): Colors {
  return {
    enabled,
    bold: wrap("1", enabled),
    dim: wrap("2", enabled),
    red: wrap("31", enabled),
    green: wrap("32", enabled),
    yellow: wrap("33", enabled),
    cyan: wrap("36", enabled),
  };
}
