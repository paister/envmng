import { fileNames, readText, writeText } from "../../infrastructure/workspace/files.ts";
import { join } from "node:path";
import { formatEnvFile } from "../core/format.ts";
import { NAMED_ENV_FILE_RE } from "../core/names.ts";
import { consumerRelPath, listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";

/** Format existing env files in the root and known consumer directories in place. */
export const formatFiles = ({ root }: { root: string }) => {
  const paths: string[] = [];
  let total = 0;
  for (const dir of [root, ...listConsumerDirs(root)]) {
    for (const file of fileNames(dir)) {
      if (file !== ".env" && file !== ".env.example" && !NAMED_ENV_FILE_RE.test(file)) continue;
      const path = join(dir, file);
      const text = readText(path);
      const formatted = formatEnvFile(text);
      total++;
      if (formatted === text) continue;
      writeText(path, formatted);
      paths.push(consumerRelPath(root, path));
    }
  }
  return { paths, total };
};
