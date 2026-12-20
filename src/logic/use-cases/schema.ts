import { join } from "node:path";
import { readOptional, writeText } from "../../infrastructure/workspace/files.ts";
import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import { inferSchema, looksSensitive, type SchemaSuggestion } from "../check/infer.ts";
import { renderConsumerValues } from "../check/schema.ts";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { decodeEnvValue, parseEnvFile } from "../core/parse.ts";
import { collectPlaceholders } from "../core/render.ts";
import { insertDecorators, parseEnvSchema, type EnvSchema } from "../core/schema.ts";

export type SchemaOptions = {
  root: string;
  /** Profiles to learn from; default: every profile with a central file. */
  profiles?: string[];
  /** Add the suggestions to the examples instead of only reporting them. */
  write: boolean;
};

const PASS_THROUGH = /^\{\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/;

type Target = {
  file: string;
  keys: string[];
  path: string;
  text: string;
  schema: EnvSchema;
  values: Map<string, string>[];
  sensitiveKeys: Set<string>;
};

/**
 * Suggest `@env-spec` decorators for the root example from central values, and for each
 * consumer example from its rendered template values.
 */
export const suggestSchema = ({ root, profiles: selected, write }: SchemaOptions) => {
  const { profiles: discovered, rootExampleText, apps } = openWorkspace(root);

  const used: { name: string; central: Map<string, string> }[] = [];
  for (const name of selected?.length ? selected : discovered) {
    assertEnvName(name);
    const central = readOptional(join(root, namedEnvFile(name)));
    if (central === null) {
      if (selected?.length) throw new Error(`Missing ${namedEnvFile(name)}.`);
      continue;
    }
    used.push({ name, central: parseEnvFile(central) });
  }

  const rootSchema = parseEnvSchema(rootExampleText);
  const targets: Target[] = [];
  if (rootExampleText !== null)
    targets.push({
      file: ".env.example",
      path: join(root, ".env.example"),
      text: rootExampleText,
      keys: [...parseEnvFile(rootExampleText).keys()],
      schema: rootSchema,
      values: used.map(
        ({ central }) =>
          new Map([...central].map(([key, raw]) => [key, decodeEnvValue(raw)] as const)),
      ),
      sensitiveKeys: new Set(),
    });
  for (const { dir, relPath, exampleText } of apps) {
    if (exampleText === null) continue;
    const values: Map<string, string>[] = [];
    const sensitiveKeys = new Set<string>();
    for (const { name, central } of used) {
      const template = readOptional(join(dir, namedEnvFile(name)));
      if (template === null) continue;
      values.push(renderConsumerValues(template, central).values);
      for (const [key, raw] of parseEnvFile(template)) {
        const secret = collectPlaceholders(raw).some(
          (ref) => looksSensitive(ref) || rootSchema.items.get(ref)?.sensitive,
        );
        if (secret) sensitiveKeys.add(key);
      }
    }
    targets.push({
      file: `${relPath}/.env.example`,
      path: join(dir, ".env.example"),
      text: exampleText,
      // A bare `{{KEY}}` passes a central value through; the root schema already covers it.
      keys: [...parseEnvFile(exampleText)]
        .filter(([, raw]) => !PASS_THROUGH.test(raw.trim()))
        .map(([key]) => key),
      schema: parseEnvSchema(exampleText),
      values,
      sensitiveKeys,
    });
  }
  if (!targets.length)
    throw new Error("No .env.example found. Create one before suggesting a schema.");
  for (const { file, schema } of targets)
    if (schema.errors.length) throw new Error(`${file}: ${schema.errors[0]}. Fix it first.`);

  const results = targets.map((target) => ({
    target,
    suggestions: inferSchema({
      schema: target.schema,
      keys: target.keys,
      profiles: target.values,
      sensitiveKeys: target.sensitiveKeys,
    }),
  }));
  const pending = results.filter(({ suggestions }) => suggestions.length);

  let written = false;
  if (write && pending.length) {
    // Prepare and verify every file before writing any of them.
    const updates = pending.map(({ target, suggestions }) => {
      const next = insertDecorators(
        target.text,
        new Map(suggestions.map(({ key, decorators }) => [key, decorators])),
      );
      if (!placed(next, suggestions))
        throw new Error(
          `Could not place the suggestions for ${target.file} safely. No changes written.`,
        );
      return { path: target.path, next };
    });
    for (const { path, next } of updates) writeText(path, next);
    written = true;
  }
  return {
    profiles: used.map(({ name }) => name),
    files: pending.map(({ target, suggestions }) => ({ file: target.file, suggestions })),
    written,
  };
};

const placed = (text: string, suggestions: SchemaSuggestion[]) => {
  const check = parseEnvSchema(text);
  return (
    !check.errors.length &&
    suggestions.every(({ key, decorators }) =>
      decorators.every((decorator) =>
        check.items.get(key)?.decorators.includes(decorator.slice(1).split("=")[0]!),
      ),
    )
  );
};
