import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:os";
import { resolve } from "node:path";
import { parse } from "dotenv";
import { AbortedError } from "../../logic/core/errors.ts";
import { confirmYes } from "../interactive/confirm.ts";
import { listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";
import { loadProfile, warnings } from "../../logic/use-cases/profile.ts";

type RunOptions = {
  root: string;
  name: string;
  app?: string;
  strict: boolean;
  override: boolean;
  yes: boolean;
  verbose: boolean;
};

const execute = async (command: string[], cwd: string, env: NodeJS.ProcessEnv) => {
  const child = spawn(command[0], command.slice(1), { cwd, env, stdio: "inherit", shell: false });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    const [code, signal] = (await once(child, "exit")) as [number | null, NodeJS.Signals | null];
    return code ?? (signal ? 128 + constants.signals[signal] : 1);
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
};

export const runEnv = async (options: RunOptions, command: string[]) => {
  if (!command[0]) throw new Error("Use envmng run <name> [options] -- <command> [args...]");
  const { root, name, app, strict, verbose, override, yes } = options;
  const cwd = app === undefined ? root : resolve(root, app);
  if (app !== undefined && !listConsumerDirs(root).includes(cwd)) {
    throw new Error("--app must select a discovered consumer in this workspace");
  }
  const target = loadProfile(root, name)(cwd);
  if (target.content === null) throw new Error("Missing template for selected app");
  const issues = warnings(target, verbose);
  if (target.missing.length || (strict && issues.length)) throw new Error(issues.join("\n"));
  for (const issue of issues) console.warn(issue);

  const variables = Object.entries(parse(target.content));
  const env = { ...process.env };
  let overridden = 0;
  for (const [key, value] of variables) {
    if (value.includes("\0")) throw new Error("Environment values cannot contain null bytes");
    if (Object.hasOwn(process.env, key)) {
      if (!override) continue;
      // Windows treats environment names case-insensitively, even for PATH vs Path.
      if (process.platform === "win32") {
        const original = Object.keys(env).find((name) => name.toUpperCase() === key.toUpperCase());
        if (original) delete env[original];
      }
      overridden++;
    }
    env[key] = value;
  }
  if (
    name === "prod" &&
    !yes &&
    !(await confirmYes("Run this command with PRODUCTION variables? [y/N] "))
  ) {
    throw new AbortedError();
  }
  if (verbose)
    console.error(
      `Profile: ${name}\nApp: ${app ?? "(root)"}\nVariables: ${variables.length}\nOverridden: ${overridden}\nFiles: unchanged`,
    );
  return execute(command, cwd, env);
};
