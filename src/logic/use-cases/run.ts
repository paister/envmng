import { resolve } from "node:path";
import { parse } from "dotenv";
import { consumerRelPath, listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";
import { checkProfileSchema, loadProfile } from "./profile.ts";
export type RunOptions = {
  root: string;
  name: string;
  app?: string;
  strict: boolean;
  override: boolean;
  yes: boolean;
  verbose: boolean;
};

export const prepareRun = ({ root, name, app, override }: RunOptions) => {
  const cwd = app === undefined ? root : resolve(root, app);
  if (app !== undefined && !listConsumerDirs(root).includes(cwd)) {
    throw new Error("--app must select a discovered consumer in this workspace");
  }
  const target = loadProfile(root, name)(cwd);
  if (target.content === null) throw new Error("Missing template for selected app");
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
  return {
    cwd,
    env,
    overridden,
    count: variables.length,
    missing: target.missing,
    empty: target.empty,
    schema: checkProfileSchema(root, name).filter(({ file }) => {
      // Root findings apply to every run; consumer findings only to the selected app.
      if (!file?.includes("/")) return true;
      return app !== undefined && file.startsWith(`${consumerRelPath(root, cwd)}/`);
    }),
  };
};
