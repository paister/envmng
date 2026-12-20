import { readText, exists, writeText } from "../../infrastructure/workspace/files.ts";
import { resolve } from "node:path";
import { ensureRootExample, upsertEnvFile } from "../../infrastructure/catalogue/index.ts";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import {
  assertEnvKey,
  decodeEnvValue,
  formatEnvValue,
  parseEnvFile,
  upsertEnvKey,
} from "../core/parse.ts";
import {
  decoratorKind,
  insertDecorators,
  parseDecoratorText,
  parseEnvSchema,
} from "../core/schema.ts";
import { analyzeSchema } from "../check/schema.ts";
import { listExistingProfileNames } from "../../infrastructure/workspace/consumers.ts";

export type AddOptions = {
  root: string;
  name: string;
  key: string;
  value: string;
  /** Also upsert the key into other root `.envmng.{name}` profiles that lack it. */
  syncProfiles: boolean;
  /** `@env-spec` decorators for the key, such as `@required @type=url`. */
  schema?: string;
};

export type AddInput = {
  root: string;
  name?: string;
  key?: string;
  /** `undefined` = missing; empty string is a valid value. */
  value?: string;
  syncProfiles?: boolean;
  schema?: string;
};

/**
 * Introduce KEY into the root env catalogue + a named profile:
 * root `.env.example` (empty declaration) and root `.envmng.{name}` (value).
 * Generated files and the active profile remain unchanged.
 * Consumer templates: edit `.env.example` or use `check --fix`.
 */
export const addKey = ({ root, name, key, value, syncProfiles, schema }: AddOptions) => {
  assertEnvName(name);
  assertEnvKey(key);

  // Validate the schema and the value before any file changes.
  const catalogueUpdate = schema === undefined ? null : planSchema(root, key, value, schema);
  const catalogue = catalogueUpdate ? catalogueUpdate() : ensureRootExample(root, key);
  const file = namedEnvFile(name);
  const updates = [{ file, result: upsertEnvFile(resolve(root, file), key, value, "") }];
  const skipped: string[] = [];
  if (syncProfiles) {
    for (const other of listExistingProfileNames(root)) {
      if (other === name) continue;
      const otherFile = namedEnvFile(other);
      const path = resolve(root, otherFile);
      if (!exists(path)) continue;
      if (parseEnvFile(readText(path)).has(key)) {
        skipped.push(otherFile);
        continue;
      }
      updates.push({ file: otherFile, result: upsertEnvFile(path, key, value, null) });
    }
  }
  return { catalogue, updates, skipped };
};

/**
 * Check `--schema` against the root example and the new value.
 * Returns the write step, which declares the key and adds the decorators above it.
 */
const planSchema = (root: string, key: string, value: string, schema: string) => {
  const rule = parseDecoratorText(schema);
  const text = schema.trim();
  const path = resolve(root, ".env.example");
  if (!exists(path)) throw new Error("--schema needs a root .env.example. Create it first.");
  const example = readText(path);
  const current = parseEnvSchema(example);
  if (current.errors.length)
    throw new Error(`.env.example: ${current.errors[0]}. Fix it first. No files changed.`);
  const existing = new Set((current.items.get(key)?.decorators ?? []).map(decoratorKind));
  const clash = rule.decorators.find((decorator) => existing.has(decoratorKind(decorator)));
  if (clash)
    throw new Error(
      `${key} already has a @${clash} rule in .env.example. Edit it there. No files changed.`,
    );
  const findings = analyzeSchema({
    schema: parseEnvSchema(`# ${text}\n${key}=\n`),
    schemaFile: "--schema",
    valuesFile: "--value",
    values: new Map([[key, decodeEnvValue(formatEnvValue(value))]]),
    inUse: new Set(),
    usage: "",
  });
  if (findings.length)
    throw new Error([...findings.map((f) => f.message), "No files changed."].join("\n"));

  const declared = parseEnvFile(example).has(key);
  const next = insertDecorators(
    declared ? example : upsertEnvKey(example, key, "").text,
    new Map([[key, [text]]]),
  );
  const placed = parseEnvSchema(next).items.get(key)?.decorators ?? [];
  if (!rule.decorators.every((decorator) => placed.includes(decorator)))
    throw new Error("Could not place the schema above the key safely. No files changed.");
  return () => {
    writeText(path, next);
    return {
      changed: true,
      message: `${declared ? "updated" : "added"} ${key} in .env.example with ${text}`,
    };
  };
};
