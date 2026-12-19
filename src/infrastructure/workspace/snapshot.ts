import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertEnvName, namedEnvFile } from "../../logic/core/names.ts";
import {
  consumerRelPath,
  listConsumerDirs,
  listExistingProfileNames,
} from "./consumers.ts";
import type { ProfileSnapshot } from "../../logic/check/analysis.ts";

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);

/** Discover consumers and examples once per analysis, then load one profile at a time. */
export const openWorkspace = (root: string, selected?: string) => {
  if (selected) assertEnvName(selected);
  const dirs = listConsumerDirs(root).sort();
  const profiles = selected ? [selected] : listExistingProfileNames(root, dirs);
  const rootExampleText = read(join(root, ".env.example"));
  const apps = dirs.map((dir) => ({
    dir,
    relPath: consumerRelPath(root, dir),
    exampleText: read(join(dir, ".env.example")),
  }));
  const snapshot = (name: string): ProfileSnapshot => {
    const profileFile = namedEnvFile(name);
    return {
      name,
      profileFile,
      rootExampleText,
      centralText: read(join(root, profileFile)),
      apps: apps.map(({ dir, relPath, exampleText }) => ({
        relPath,
        exampleText,
        templateText: read(join(dir, profileFile)),
      })),
    };
  };
  return { profiles, apps, rootExampleText, snapshot };
};
