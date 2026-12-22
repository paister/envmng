import { parseEnvFile } from "../core/parse.ts";
import { collectPlaceholders } from "../core/render.ts";
import type { CheckIssue, ProfileSnapshot } from "./analysis.ts";

/** Why a key that no `.env.example` declares stays in its profile file. */
export type KeepReason =
  /** Listed in the root `.envmngignore`. */
  | "ignored"
  /** A consumer template or example references it as `{{KEY}}` (root profile only). */
  | "template"
  /** The source scan finds `process.env.KEY` or `import.meta.env.KEY`. */
  | "source";

export type KeptKey = { key: string; reason: KeepReason };

/** Keys of one profile file that its `.env.example` does not declare. */
export type UnusedProfileFile = {
  /** Path relative to the workspace root, such as `.envmng.local` or `apps/api/.envmng.local`. */
  file: string;
  /** The `.env.example` the file was compared with. */
  example: string;
  /** Keys that `prune` removes. */
  remove: string[];
  /** Keys that stay, with the reason. */
  kept: KeptKey[];
};

export type KeepRules = {
  /** Keys and `PREFIX*` patterns from `.envmngignore`. */
  ignored: { has(key: string): boolean };
  /**
   * Keys referenced in source code: under the consumer with this path, or anywhere in the
   * workspace for `null` (the root profile). Called only when a file has undeclared keys.
   */
  usedIn: (consumer: string | null) => ReadonlySet<string>;
};

const keepReason = (
  key: string,
  rules: KeepRules,
  consumer: string | null,
  templateRefs: ReadonlySet<string>,
): KeepReason | null => {
  if (rules.ignored.has(key)) return "ignored";
  if (consumer === null && templateRefs.has(key)) return "template";
  if (rules.usedIn(consumer).has(key)) return "source";
  return null;
};

const compare = (
  file: string,
  example: string,
  profileText: string,
  exampleText: string,
  consumer: string | null,
  rules: KeepRules,
  templateRefs: ReadonlySet<string>,
): UnusedProfileFile | null => {
  const declared = parseEnvFile(exampleText);
  const extra = [...parseEnvFile(profileText).keys()].filter((key) => !declared.has(key)).sort();
  if (!extra.length) return null;
  const remove: string[] = [];
  const kept: KeptKey[] = [];
  for (const key of extra) {
    const reason = keepReason(key, rules, consumer, templateRefs);
    if (reason) kept.push({ key, reason });
    else remove.push(key);
  }
  return { file, example, remove, kept };
};

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/** `{{KEY}}` references in a template, leaving out the assignments of `removed` keys. */
const placeholdersKept = (text: string, removed: ReadonlySet<string>): string[] =>
  text.split(/\r?\n/).flatMap((line) => {
    const key = ASSIGNMENT.exec(line)?.[1];
    return key !== undefined && removed.has(key) ? [] : collectPlaceholders(line);
  });

/**
 * Profile keys that no `.env.example` declares. The root profile is compared with the root
 * example, each consumer template with its own example. A file whose example is missing is
 * skipped, because nothing says which keys belong there.
 *
 * Keys stay when `.envmngignore` lists them, when the source scan finds them, and, for the
 * root profile, when a consumer template or example still references them as `{{KEY}}`.
 * Template lines that the same run removes do not count, so one `prune` frees both a stale app
 * placeholder and the root value that only it used.
 * Pure: the caller supplies the source scan through `rules.usedIn`.
 */
export const findUnusedProfileKeys = (
  snap: ProfileSnapshot,
  rules: KeepRules,
): UnusedProfileFile[] => {
  const consumers: UnusedProfileFile[] = [];
  const removedIn = new Map<string, ReadonlySet<string>>();
  for (const app of snap.apps) {
    if (app.templateText === null || app.exampleText === null) continue;
    const consumer = compare(
      `${app.relPath}/${snap.profileFile}`,
      `${app.relPath}/.env.example`,
      app.templateText,
      app.exampleText,
      app.relPath,
      rules,
      new Set(),
    );
    if (!consumer) continue;
    consumers.push(consumer);
    removedIn.set(app.relPath, new Set(consumer.remove));
  }
  const files: UnusedProfileFile[] = [];
  if (snap.centralText !== null && snap.rootExampleText !== null) {
    const templateRefs = new Set(
      snap.apps.flatMap((app) => [
        ...placeholdersKept(app.templateText ?? "", removedIn.get(app.relPath) ?? new Set()),
        ...collectPlaceholders(app.exampleText ?? ""),
      ]),
    );
    const root = compare(
      snap.profileFile,
      ".env.example",
      snap.centralText,
      snap.rootExampleText,
      null,
      rules,
      templateRefs,
    );
    if (root) files.push(root);
  }
  files.push(...consumers);
  return files;
};

/** `unused_in_profile` warnings for the keys `prune` would remove. */
export const unusedProfileIssues = (name: string, files: UnusedProfileFile[]): CheckIssue[] =>
  files.flatMap(({ file, example, remove }) =>
    remove.map((key): CheckIssue => ({
      severity: "warning",
      code: "unused_in_profile",
      key,
      file,
      message: `Key ${key} is in ${file} but not in ${example}. Remove with: pnpm envmng prune ${name}`,
    })),
  );
