import { join } from "node:path";
import { exists, removeFile } from "../../infrastructure/workspace/files.ts";
import { clearActiveEnvIf } from "../../infrastructure/workspace/config.ts";
import { consumerRelPath, listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
export const planDeletion = (root: string, name: string) => {
  assertEnvName(name);
  const file = namedEnvFile(name);
  const paths = [root, ...listConsumerDirs(root)].map((dir) => join(dir, file)).filter(exists);
  if (!paths.length) throw new Error(`No ${file} files found under root or consumers.`);
  const relative = (path: string) => consumerRelPath(root, path);
  return {
    targets: paths.map(relative),
    apply() {
      const deleted = paths.filter(removeFile).map(relative);
      return { deleted, cleared: clearActiveEnvIf(root, name) };
    },
  };
};
