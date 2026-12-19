import { readText, writeText, exists } from "../../infrastructure/workspace/files.ts";
import { resolve } from "node:path";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { assertEnvKey, removeEnvKey } from "../core/parse.ts";

export type RemoveOptions = {
  root: string;
  name: string;
  key: string;
};

/** Remove KEY from the root named profile file. */
export const removeKey = ({ root, name, key }: RemoveOptions) => {
  assertEnvName(name);
  assertEnvKey(key);

  const file = namedEnvFile(name);
  const path = resolve(root, file);
  if (!exists(path)) {
    throw new Error(`Missing ${file}. Nothing to remove.`);
  }

  const previous = readText(path);
  const { text, removed } = removeEnvKey(previous, key);
  if (removed) writeText(path, text);
  return { file, removed };
};
