/**
 * Node.js loader for `envmng/runtime/node`: reads a `.env` file into `process.env`.
 * Only for Node.js backends; frameworks, browsers and edge runtimes load their own env and
 * use `envmng/runtime` alone.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseDotenv } from "./dotenv.ts";

export type LoadDotenvOptions = {
  /** File to read; relative paths resolve against the working directory. Default `.env`. */
  path?: string;
  /** Replace values that are already set in `process.env`. Default false. */
  override?: boolean;
};

export type LoadDotenvResult = {
  /** Absolute path of the file. */
  path: string;
  /** False when the file does not exist, as in production where the platform sets the env. */
  loaded: boolean;
  /** Keys written to `process.env`; keys that were already set are left out unless `override`. */
  keys: string[];
};

/**
 * Load `.env` (or `path`) into `process.env` when the file exists. A missing file is not an
 * error. Existing values win unless `override` is set, as with dotenv. Never logs values.
 */
export const loadDotenv = (options: LoadDotenvOptions = {}): LoadDotenvResult => {
  const path = resolve(options.path ?? ".env");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { path, loaded: false, keys: [] };
    throw new Error(`Cannot read ${path}: ${(error as NodeJS.ErrnoException).code ?? "error"}`);
  }
  const keys: string[] = [];
  for (const [key, value] of Object.entries(parseDotenv(text))) {
    if (!options.override && process.env[key] !== undefined) continue;
    process.env[key] = value;
    keys.push(key);
  }
  return { path, loaded: true, keys };
};
