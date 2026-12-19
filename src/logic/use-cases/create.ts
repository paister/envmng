import { copyFile, exists } from "../../infrastructure/workspace/files.ts";
import { join, resolve } from "node:path";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { consumerRelPath, listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";
import { ensureGitignore } from "../../infrastructure/workspace/gitignore.ts";

export type CreateOptions = {
  root: string;
  name: string;
  force: boolean;
  /** Suppress the trailing "edit then set" hint (e.g. when init continues). */
  quiet?: boolean;
};

/** Copy .env.example into named profile files at repo root and under each consumer. */
export const createFiles = ({ root, name, force }: CreateOptions) => {
  assertEnvName(name);
  const file = namedEnvFile(name);
  const rootExample = resolve(root, ".env.example");
  if (!exists(rootExample))
    throw new Error("Missing root .env.example (template for central values).");
  const gitignore = ensureGitignore(root);
  const files = [root, ...listConsumerDirs(root)].map((dir) => {
    const target = join(dir, file);
    const existed = exists(target);
    const action = existed ? (force ? "overwrote" : "skip") : "created";
    if (action !== "skip") copyFile(join(dir, ".env.example"), target);
    return { path: consumerRelPath(root, target), action };
  });
  return { file, files, gitignore };
};
