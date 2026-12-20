import { join } from "node:path";
import { readOptional, writeText } from "../../infrastructure/workspace/files.ts";
import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import { inferSchema } from "../check/infer.ts";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { decodeEnvValue, parseEnvFile } from "../core/parse.ts";
import { insertDecorators, parseEnvSchema } from "../core/schema.ts";

export type SchemaOptions = {
  root: string;
  /** Profiles to learn from; default: every profile with a central file. */
  profiles?: string[];
  /** Add the suggestions to the root `.env.example` instead of only reporting them. */
  write: boolean;
};

const decoded = (text: string) => {
  const values = new Map<string, string>();
  for (const [key, raw] of parseEnvFile(text)) values.set(key, decodeEnvValue(raw));
  return values;
};

/** Suggest `@env-spec` decorators for the root example from central profile values. */
export const suggestSchema = ({ root, profiles: selected, write }: SchemaOptions) => {
  const { profiles: discovered, rootExampleText } = openWorkspace(root);
  if (rootExampleText === null)
    throw new Error("Missing root .env.example. Create it before suggesting a schema.");
  const schema = parseEnvSchema(rootExampleText);
  if (schema.error) throw new Error(`.env.example: ${schema.error}. Fix it first.`);

  const used: string[] = [];
  const values: Map<string, string>[] = [];
  for (const name of selected?.length ? selected : discovered) {
    assertEnvName(name);
    const central = readOptional(join(root, namedEnvFile(name)));
    if (central === null) {
      if (selected?.length) throw new Error(`Missing ${namedEnvFile(name)}.`);
      continue;
    }
    used.push(name);
    values.push(decoded(central));
  }

  const keys = [...parseEnvFile(rootExampleText).keys()];
  const suggestions = inferSchema({ schema, keys, profiles: values });
  let written = false;
  if (write && suggestions.length) {
    const next = insertDecorators(
      rootExampleText,
      new Map(suggestions.map(({ key, decorators }) => [key, decorators])),
    );
    const check = parseEnvSchema(next);
    const placed = suggestions.every(({ key, decorators }) =>
      decorators.every((decorator) =>
        check.items.get(key)?.decorators.includes(decorator.slice(1).split("=")[0]!),
      ),
    );
    if (check.error || !placed)
      throw new Error("Could not place the suggestions safely. No changes written.");
    writeText(join(root, ".env.example"), next);
    written = true;
  }
  return { file: ".env.example", profiles: used, suggestions, written };
};
