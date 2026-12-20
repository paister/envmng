import { readOptional as read } from "../../infrastructure/workspace/files.ts";
import { join } from "node:path";
import { isEmptyEnvValue } from "../check/analysis.ts";
import { analyzeProfileSchema } from "../check/schema.ts";
import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { parseEnvFile } from "../core/parse.ts";
import { collectPlaceholders, renderTemplate } from "../core/render.ts";
import {
  consumerRelPath,
  generatedEnvText,
  listConsumerDirs,
} from "../../infrastructure/workspace/consumers.ts";

export const label = (root: string, dir: string, file: string) =>
  dir === root ? file : `${consumerRelPath(root, dir)}/${file}`;

export const readOutput = (dir: string) => read(join(dir, ".env"));

export type Target = {
  content: string | null;
  missing: string[];
  empty: string[];
};

/** Load central values once. Resolving a single app never reads other apps' profiles. */
export const loadProfile = (root: string, name: string) => {
  assertEnvName(name);
  const file = namedEnvFile(name);
  const central = read(join(root, file));
  if (central === null)
    throw new Error(`Missing ${file}. Create it with: pnpm envmng create ${name}`);
  const values = parseEnvFile(central);
  return (dir: string): Target => {
    if (dir === root)
      return { content: generatedEnvText(central, name, file), missing: [], empty: [] };
    const template = read(join(dir, file));
    if (template === null) return { content: null, missing: [], empty: [] };
    const { text, missing } = renderTemplate(template, values);
    const empty = collectPlaceholders(template).filter(
      (key) => values.has(key) && isEmptyEnvValue(values.get(key)!),
    );
    return { content: generatedEnvText(text, name, label(root, dir, file)), missing, empty };
  };
};

const outputAction = (expected: string | null, current: string | null) => {
  if (expected === null) return "skip";
  if (current === null) return "create";
  return expected === current ? "unchanged" : "update";
};

export const planEnvironment = (root: string, name: string) => {
  const resolveTarget = loadProfile(root, name);
  return [root, ...listConsumerDirs(root)].map((dir) => {
    const target = resolveTarget(dir);
    const current = readOutput(dir);
    const action = outputAction(target.content, current);
    return {
      ...target,
      dir,
      action,
      existing: current !== null,
      path: label(root, dir, ".env"),
    } as const;
  });
};

/** `@env-spec` findings for one profile, root and consumers, without values. */
export const checkProfileSchema = (root: string, name: string) =>
  analyzeProfileSchema(openWorkspace(root, name).snapshot(name)).issues.map(
    ({ severity, code, key, file, message }) => ({ severity, code, key, file, message }),
  );

export type SchemaFinding = ReturnType<typeof checkProfileSchema>[number];
