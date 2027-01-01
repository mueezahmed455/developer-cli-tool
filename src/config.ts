import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type OutputFormat = "text" | "json";
export type ConfigSource = "default" | "file" | "env" | "cli";

export interface DevctlConfig {
  projectName: string;
  env: string;
  logLevel: LogLevel;
  format: OutputFormat;
  color: boolean;
  timeoutMs: number;
}

export interface LoadedConfig {
  config: DevctlConfig;
  filePath: string | null;
  sources: Record<keyof DevctlConfig, ConfigSource>;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const LOG_LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"];
const FORMATS: readonly OutputFormat[] = ["text", "json"];
const ALLOWED_KEYS: readonly (keyof DevctlConfig)[] = [
  "projectName",
  "env",
  "logLevel",
  "format",
  "color",
  "timeoutMs",
];

export const DEFAULT_CONFIG: Readonly<DevctlConfig> = {
  projectName: "app",
  env: "development",
  logLevel: "info",
  format: "text",
  color: true,
  timeoutMs: 5000,
};

function validatePartialConfig(input: unknown, origin: string): Partial<DevctlConfig> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ConfigError(`${origin}: config must be a JSON object`);
  }

  const record = input as Record<string, unknown>;
  const out: Partial<DevctlConfig> = {};

  for (const key of Object.keys(record)) {
    if (!(ALLOWED_KEYS as readonly string[]).includes(key)) {
      throw new ConfigError(`${origin}: unknown config key "${key}"`);
    }
  }

  if (record.projectName !== undefined) {
    if (typeof record.projectName !== "string" || record.projectName.trim() === "") {
      throw new ConfigError(`${origin}: "projectName" must be a non-empty string`);
    }
    out.projectName = record.projectName;
  }

  if (record.env !== undefined) {
    if (typeof record.env !== "string" || record.env.trim() === "") {
      throw new ConfigError(`${origin}: "env" must be a non-empty string`);
    }
    out.env = record.env;
  }

  if (record.logLevel !== undefined) {
    if (typeof record.logLevel !== "string" || !(LOG_LEVELS as readonly string[]).includes(record.logLevel)) {
      throw new ConfigError(`${origin}: "logLevel" must be one of ${LOG_LEVELS.join(", ")}`);
    }
    out.logLevel = record.logLevel as LogLevel;
  }

  if (record.format !== undefined) {
    if (typeof record.format !== "string" || !(FORMATS as readonly string[]).includes(record.format)) {
      throw new ConfigError(`${origin}: "format" must be one of ${FORMATS.join(", ")}`);
    }
    out.format = record.format as OutputFormat;
  }

  if (record.color !== undefined) {
    if (typeof record.color !== "boolean") {
      throw new ConfigError(`${origin}: "color" must be a boolean`);
    }
    out.color = record.color;
  }

  if (record.timeoutMs !== undefined) {
    if (
      typeof record.timeoutMs !== "number" ||
      !Number.isInteger(record.timeoutMs) ||
      record.timeoutMs <= 0
    ) {
      throw new ConfigError(`${origin}: "timeoutMs" must be a positive integer`);
    }
    out.timeoutMs = record.timeoutMs;
  }

  return out;
}

export function loadConfigFile(filePath: string, optional: boolean = false): Partial<DevctlConfig> | null {
  const absPath = resolve(filePath);
  let raw: string;
  try {
    raw = readFileSync(absPath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (optional && code === "ENOENT") {
      return null;
    }
    throw new ConfigError(`Failed to read config file "${absPath}": ${(err as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ConfigError(`Malformed JSON in config file "${absPath}": ${(err as Error).message}`);
  }

  return validatePartialConfig(parsed, absPath);
}

function parseEnvBoolean(raw: string, varName: string): boolean {
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new ConfigError(`Invalid boolean in env var ${varName}: "${raw}"`);
}

function parseEnvInt(raw: string, varName: string): number {
  const num = Number(raw);
  if (raw.trim() === "" || !Number.isInteger(num) || num <= 0) {
    throw new ConfigError(`Invalid positive integer in env var ${varName}: "${raw}"`);
  }
  return num;
}

export function loadEnvConfig(env: NodeJS.ProcessEnv): Partial<DevctlConfig> {
  const raw: Record<string, unknown> = {};
  if (env.DEVCTL_PROJECT_NAME !== undefined) raw.projectName = env.DEVCTL_PROJECT_NAME;
  if (env.DEVCTL_ENV !== undefined) raw.env = env.DEVCTL_ENV;
  if (env.DEVCTL_LOG_LEVEL !== undefined) raw.logLevel = env.DEVCTL_LOG_LEVEL;
  if (env.DEVCTL_FORMAT !== undefined) raw.format = env.DEVCTL_FORMAT;
  if (env.DEVCTL_COLOR !== undefined) raw.color = parseEnvBoolean(env.DEVCTL_COLOR, "DEVCTL_COLOR");
  if (env.DEVCTL_TIMEOUT_MS !== undefined) raw.timeoutMs = parseEnvInt(env.DEVCTL_TIMEOUT_MS, "DEVCTL_TIMEOUT_MS");
  return validatePartialConfig(raw, "environment");
}

export interface LoadConfigOptions {
  cwd?: string;
  configPath?: string;
  env?: NodeJS.ProcessEnv;
  cli?: Partial<DevctlConfig>;
}

export function loadConfig(options: LoadConfigOptions = {}): LoadedConfig {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const config: DevctlConfig = { ...DEFAULT_CONFIG };
  const sources: Record<keyof DevctlConfig, ConfigSource> = {
    projectName: "default",
    env: "default",
    logLevel: "default",
    format: "default",
    color: "default",
    timeoutMs: "default",
  };

  const applyLayer = (layer: Partial<DevctlConfig>, source: ConfigSource) => {
    for (const key of ALLOWED_KEYS) {
      const value = layer[key];
      if (value !== undefined) {
        (config as Record<keyof DevctlConfig, DevctlConfig[keyof DevctlConfig]>)[key] = value;
        sources[key] = source;
      }
    }
  };

  const candidatePath = options.configPath ? resolve(cwd, options.configPath) : resolve(cwd, ".devctlrc.json");
  const fileConfig = loadConfigFile(candidatePath, !options.configPath);
  const usedFile = fileConfig ? candidatePath : null;
  if (fileConfig) applyLayer(fileConfig, "file");

  applyLayer(loadEnvConfig(env), "env");

  if (options.cli) {
    applyLayer(validatePartialConfig(options.cli, "cli flags"), "cli");
  }

  return { config, filePath: usedFile, sources };
}
