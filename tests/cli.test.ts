import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { CLI_SPEC, runCli } from "../src/cli.ts";
import { createColors, shouldUseColor } from "../src/color.ts";
import { generateCompletions } from "../src/completions.ts";
import { ConfigError, DEFAULT_CONFIG, loadConfig, loadConfigFile } from "../src/config.ts";
import { CliError, parseArgs, type CliSpec } from "../src/parser.ts";

const withTempDir = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "devctl-test-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const captureCli = (argv: string[], env: NodeJS.ProcessEnv = {}, cwd = process.cwd(), isTTY = false) => {
  let stdout = "";
  let stderr = "";
  const code = runCli(argv, {
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
    env,
    cwd,
    isTTY,
  });
  return { code, stdout, stderr };
};

describe("parser", () => {
  const sampleSpec: CliSpec = {
    name: "sample",
    version: "0.1.0",
    description: "Test CLI",
    globalFlags: [
      { name: "help", alias: "h", type: "boolean", description: "Help" },
      { name: "verbose", alias: "v", type: "boolean", description: "Verbose" },
      { name: "debug", alias: "d", type: "boolean", description: "Debug" },
    ],
    commands: [
      {
        name: "build",
        description: "Build project",
        flags: [
          { name: "target", alias: "t", type: "string", required: true, description: "Target" },
          { name: "jobs", alias: "j", type: "number", default: 2, description: "Parallel jobs" },
          { name: "mode", type: "string", choices: ["dev", "prod"], description: "Build mode" },
        ],
        args: [{ name: "entry", description: "Entry file", required: true }],
      },
    ],
  };

  it("parses subcommands, --flag=value, --flag value, short flags, and defaults", () => {
    const parsed = parseArgs(sampleSpec, [
      "build",
      "--target=web",
      "-j",
      "4",
      "--mode",
      "prod",
      "-vd",
      "src/index.ts",
    ]);
    assert.deepEqual(parsed.commandPath, ["build"]);
    assert.equal(parsed.flags.target, "web");
    assert.equal(parsed.flags.jobs, 4);
    assert.equal(parsed.flags.mode, "prod");
    assert.equal(parsed.flags.verbose, true);
    assert.equal(parsed.flags.debug, true);
    assert.deepEqual(parsed.positionals, ["src/index.ts"]);
  });

  it("treats everything after -- as positionals", () => {
    const parsed = parseArgs(sampleSpec, ["build", "--target", "node", "--", "--not-a-flag", "-x"]);
    assert.equal(parsed.flags.jobs, 2);
    assert.deepEqual(parsed.positionals, ["--not-a-flag", "-x"]);
  });

  it("throws CliError with help output on unknown flag", () => {
    assert.throws(
      () => parseArgs(sampleSpec, ["build", "--bogus"]),
      (err: unknown) => {
        assert.ok(err instanceof CliError);
        assert.match(err.message, /Unknown flag: --bogus/);
        assert.match(err.helpText, /Usage: sample build/);
        return true;
      },
    );
  });

  it("enforces required flags, required args, numeric types, and choices", () => {
    assert.throws(() => parseArgs(sampleSpec, ["build", "index.ts"]), /Missing required flag: --target/);
    assert.throws(() => parseArgs(sampleSpec, ["build", "--target", "web"]), /Missing required argument: <entry>/);
    assert.throws(() => parseArgs(sampleSpec, ["build", "--target", "web", "--jobs", "abc", "index.ts"]), /Invalid number/);
    assert.throws(() => parseArgs(sampleSpec, ["build", "--target", "web", "--mode", "qa", "index.ts"]), /Invalid value/);
    assert.throws(() => parseArgs(sampleSpec, ["build", "--target"]), /Missing value for flag: --target/);
  });

  it("bypasses required checks when --help is present", () => {
    const parsed = parseArgs(sampleSpec, ["build", "--help"]);
    assert.equal(parsed.flags.help, true);
  });
});

describe("color", () => {
  it("respects NO_COLOR, FORCE_COLOR, and TTY", () => {
    assert.equal(shouldUseColor({ NO_COLOR: "1" }, true), false);
    assert.equal(shouldUseColor({ NO_COLOR: "1", FORCE_COLOR: "1" }, true), false);
    assert.equal(shouldUseColor({ NO_COLOR: "" }, true), true);
    assert.equal(shouldUseColor({ FORCE_COLOR: "1" }, false), true);
    assert.equal(shouldUseColor({ FORCE_COLOR: "0" }, true), false);
    assert.equal(shouldUseColor({}, true), true);
    assert.equal(shouldUseColor({}, false), false);
  });

  it("wraps or passes through ANSI codes", () => {
    const on = createColors(true);
    const off = createColors(false);
    assert.equal(on.green("ok"), "\x1b[32mok\x1b[0m");
    assert.equal(off.green("ok"), "ok");
  });
});

describe("config", () => {
  it("applies defaults < file JSON < env vars < CLI flags", () => {
    withTempDir((dir) => {
      const cfgPath = join(dir, ".devctlrc.json");
      writeFileSync(
        cfgPath,
        JSON.stringify({ projectName: "from-file", env: "staging", logLevel: "warn", timeoutMs: 2000 }),
        "utf8",
      );

      const loaded = loadConfig({
        cwd: dir,
        env: { DEVCTL_ENV: "production", DEVCTL_LOG_LEVEL: "debug", DEVCTL_COLOR: "false" },
        cli: { logLevel: "error", format: "json" },
      });

      assert.equal(loaded.filePath, cfgPath);
      assert.equal(loaded.config.projectName, "from-file");
      assert.equal(loaded.sources.projectName, "file");
      assert.equal(loaded.config.env, "production");
      assert.equal(loaded.sources.env, "env");
      assert.equal(loaded.config.logLevel, "error");
      assert.equal(loaded.sources.logLevel, "cli");
      assert.equal(loaded.config.format, "json");
      assert.equal(loaded.sources.format, "cli");
      assert.equal(loaded.config.color, false);
      assert.equal(loaded.sources.color, "env");
      assert.equal(loaded.config.timeoutMs, 2000);
      assert.equal(loaded.sources.timeoutMs, "file");
    });
  });

  it("uses defaults when default config file is absent", () => {
    withTempDir((dir) => {
      const loaded = loadConfig({ cwd: dir, env: {} });
      assert.deepEqual(loaded.config, DEFAULT_CONFIG);
      assert.equal(loaded.filePath, null);
    });
  });

  it("throws ConfigError on malformed JSON, unknown keys, bad env vars, or missing explicit file", () => {
    withTempDir((dir) => {
      const badJson = join(dir, "bad.json");
      writeFileSync(badJson, "{ not valid json", "utf8");
      assert.throws(() => loadConfigFile(badJson), /Malformed JSON/);

      const unknownKey = join(dir, "unknown.json");
      writeFileSync(unknownKey, JSON.stringify({ bogus: 123 }), "utf8");
      assert.throws(() => loadConfigFile(unknownKey), ConfigError);

      assert.throws(
        () => loadConfig({ cwd: dir, configPath: "missing.json", env: {} }),
        /Failed to read config file/,
      );
      assert.throws(
        () => loadConfig({ cwd: dir, env: { DEVCTL_TIMEOUT_MS: "-5" } }),
        /Invalid positive integer/,
      );
    });
  });
});

describe("completions", () => {
  it("generates bash, zsh, and fish scripts from the command registry", () => {
    const bash = generateCompletions(CLI_SPEC, "bash");
    assert.match(bash, /complete -F _devctl_completions devctl/);
    assert.match(bash, /\benv\b/);
    assert.match(bash, /\bcheck\b/);
    assert.match(bash, /bash zsh fish/);

    const zsh = generateCompletions(CLI_SPEC, "zsh");
    assert.match(zsh, /^#compdef devctl/m);
    assert.match(zsh, /config:Inspect effective configuration/);
    assert.match(zsh, /bash zsh fish/);

    const fish = generateCompletions(CLI_SPEC, "fish");
    assert.match(fish, /complete -c devctl -f/);
    assert.match(fish, /__fish_seen_subcommand_from config/);
    assert.match(fish, /bash zsh fish/);
  });

  it("rejects unsupported shells", () => {
    assert.throws(() => generateCompletions(CLI_SPEC, "powershell"), /Unsupported shell/);
  });
});

describe("devctl end-to-end", () => {
  it("prints help and version", () => {
    const help = captureCli(["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /devctl v1\.0\.0/);
    assert.match(help.stdout, /completions/);

    const version = captureCli(["--version"]);
    assert.equal(version.code, 0);
    assert.equal(version.stdout.trim(), "1.0.0");
  });

  it("runs env check and config show with JSON output", () => {
    withTempDir((dir) => {
      const envRes = captureCli(["env", "check", "--format", "json"], { NO_COLOR: "1" }, dir, true);
      assert.equal(envRes.code, 0);
      const envData = JSON.parse(envRes.stdout);
      assert.equal(envData.nodeSupported, true);
      assert.equal(envData.colorEnabled, false);

      const cfgRes = captureCli(["config", "show", "--format", "json", "--log-level", "warn"], {}, dir, false);
      assert.equal(cfgRes.code, 0);
      const cfgData = JSON.parse(cfgRes.stdout);
      assert.equal(cfgData.config.logLevel, "warn");
      assert.equal(cfgData.sources.logLevel, "cli");
    });
  });

  it("initializes .devctlrc.json and respects --force", () => {
    withTempDir((dir) => {
      const first = captureCli(["init", "--name", "demo-svc"], { NO_COLOR: "1" }, dir);
      assert.equal(first.code, 0);
      const written = JSON.parse(readFileSync(join(dir, ".devctlrc.json"), "utf8"));
      assert.equal(written.projectName, "demo-svc");

      const second = captureCli(["init", "--name", "other"], { NO_COLOR: "1" }, dir);
      assert.equal(second.code, 1);
      assert.match(second.stderr, /already exists/);

      const third = captureCli(["init", "--name", "other", "--force"], { NO_COLOR: "1" }, dir);
      assert.equal(third.code, 0);
      const updated = JSON.parse(readFileSync(join(dir, ".devctlrc.json"), "utf8"));
      assert.equal(updated.projectName, "other");
    });
  });

  it("returns non-zero exit code on unknown flag and runs cleanly via node subprocess", () => {
    const bad = captureCli(["env", "check", "--nope"], { NO_COLOR: "1" });
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /Unknown flag: --nope/);

    const cliPath = resolve("src/cli.ts");
    const out = execFileSync(process.execPath, [cliPath, "completions", "zsh"], { encoding: "utf8" });
    assert.match(out, /^#compdef devctl/m);
  });
});
