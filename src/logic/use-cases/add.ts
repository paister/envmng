import { readText, exists } from "../../infrastructure/workspace/files.ts";
import { resolve } from "node:path";
import { ensureRootExample, upsertEnvFile } from "../../infrastructure/catalogue/index.ts";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { assertEnvKey, parseEnvFile } from "../core/parse.ts";
import { listExistingProfileNames } from "../../infrastructure/workspace/consumers.ts";

export type AddOptions = {
  root: string;
  name: string;
  key: string;
  value: string;
  /** Also upsert the key into other root `.envmng.{name}` profiles that lack it. */
  syncProfiles: boolean;
};

export type AddInput = {
  root: string;
  name?: string;
  key?: string;
  /** `undefined` = missing; empty string is a valid value. */
  value?: string;
  syncProfiles?: boolean;
};

/**
 * Introduce KEY into the root env catalogue + a named profile:
 * root `.env.example` (empty declaration) and root `.envmng.{name}` (value).
 * Generated files and the active profile remain unchanged.
 * Consumer templates: edit `.env.example` or use `check --fix`.
 */
export const addKey = ({ root, name, key, value, syncProfiles }: AddOptions) => {
  assertEnvName(name);
  assertEnvKey(key);

  const catalogue = ensureRootExample(root, key);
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
