import { resolve } from "node:path";
import {
  copyFile,
  readOptional,
  readText,
  writeText,
} from "../../infrastructure/workspace/files.ts";
import { collectWorkspaceUsage } from "../../infrastructure/workspace/scan-usage.ts";
import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import {
  findUnusedProfileKeys,
  type KeepRules,
  type KeptKey,
  type UnusedProfileFile,
} from "../check/index.ts";
import { IGNORE_FILE, keyFilter, parseIgnoreFile } from "../core/ignore.ts";
import { removeEnvKey } from "../core/parse.ts";

/** Suffix of the copy `prune` writes next to each file before changing it. */
export const BACKUP_SUFFIX = ".bak";

/** Patterns from the root `.envmngignore`, or none when the file does not exist. */
export const readIgnorePatterns = (root: string): string[] => {
  const text = readOptional(resolve(root, IGNORE_FILE));
  return text === null ? [] : parseIgnoreFile(text);
};

/**
 * What protects undeclared profile keys in this workspace: `.envmngignore` and the source
 * scan. The scan runs once, and only when a profile file has keys that no example declares.
 */
export const workspaceKeepRules = (
  root: string,
  apps: ReturnType<typeof openWorkspace>["apps"],
): KeepRules => {
  let usage: ReturnType<typeof collectWorkspaceUsage> | undefined;
  return {
    ignored: keyFilter(readIgnorePatterns(root)),
    usedIn: (consumer) => {
      usage ??= collectWorkspaceUsage(root, apps);
      return consumer === null ? usage.anywhere : (usage.byConsumer.get(consumer) ?? new Set());
    },
  };
};

export type PruneProfile = { name: string; files: UnusedProfileFile[] };

export type PruneResult = {
  /** Backup copies, relative to the workspace root. */
  backups: string[];
  /** Changed files with the keys removed from each. */
  changed: { file: string; keys: string[] }[];
};

/**
 * Find the keys to remove from one profile, or from every profile on disk when `name` is
 * omitted. Nothing is written until `apply` runs.
 */
export const planPrune = (root: string, name?: string) => {
  const { profiles: names, apps, snapshot } = openWorkspace(root, name);
  if (!names.length) throw new Error("No profiles found. Run: pnpm envmng create local");
  const rules = workspaceKeepRules(root, apps);
  const profiles: PruneProfile[] = names.map((profile) => ({
    name: profile,
    files: findUnusedProfileKeys(snapshot(profile), rules),
  }));
  const targets = profiles.flatMap((profile) => profile.files.filter((f) => f.remove.length));
  const keyCount = targets.reduce((n, file) => n + file.remove.length, 0);

  return {
    profiles,
    keyCount,
    fileCount: targets.length,
    /** Names of the profiles that lose keys. */
    affected: profiles.filter((p) => p.files.some((f) => f.remove.length)).map((p) => p.name),
    /** Back up and rewrite every affected file. Other files keep their timestamps. */
    apply(): PruneResult {
      // Prepare every file before the first write.
      const writes = targets.map(({ file, remove }) => {
        const path = resolve(root, file);
        const text = remove.reduce(
          (current, key) => removeEnvKey(current, key).text,
          readText(path),
        );
        return { file, path, text, keys: remove };
      });
      for (const { path } of writes) copyFile(path, path + BACKUP_SUFFIX);
      for (const { path, text } of writes) writeText(path, text);
      return {
        backups: writes.map(({ file }) => file + BACKUP_SUFFIX),
        changed: writes.map(({ file, keys }) => ({ file, keys })),
      };
    },
  };
};

export type PrunePlan = ReturnType<typeof planPrune>;
export type { KeptKey };
