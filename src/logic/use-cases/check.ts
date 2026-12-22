import { keyFilter, type KeyFilter } from "../core/ignore.ts";
import { collectUsedEnvKeys } from "../../infrastructure/workspace/scan-usage.ts";
import { readText, writeText, exists } from "../../infrastructure/workspace/files.ts";
import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import { resolve } from "node:path";
import {
  analyzeAudit,
  analyzeProfile,
  findUnusedProfileKeys,
  isCheckPassing,
  recountCheckReport,
  sourceCheckReport,
  unusedProfileIssues,
  type CheckIssue,
  type CheckReport,
} from "../check/index.ts";
import {
  consumerRelFromIssueFile,
  ensureConsumerTemplates,
  ensureRootExample,
} from "../../infrastructure/catalogue/index.ts";
import { namedEnvFile } from "../core/names.ts";
import { parseEnvFile, upsertEnvKey } from "../core/parse.ts";
import { readIgnorePatterns, workspaceKeepRules } from "./prune.ts";
import { inspectTypes, typesIssues } from "./types.ts";

export type CheckOptions = {
  root: string;
  /** When omitted, check every profile found on disk. */
  name?: string;
  strict: boolean;
  verbose: boolean;
  /** Skip static source ↔ `.env.example` scan. */
  skipSource: boolean;
  /** Keys or `PREFIX*` patterns excluded from the source ↔ example scan, besides `.envmngignore`. */
  ignore: string[];
  /**
   * Auto-fix safe catalogue gaps:
   * - `used_missing` → consumer + root `.env.example` (empty root sample)
   * - `drift_app_key` / `drift_central_key` → copy missing keys into profiles
   */
  fix: boolean;
  /** Include `tests/` / `*.test.ts` in the source scan (default: runtime only). */
  includeTests: boolean;
  /**
   * Report `declared_unused` (example keys with no static source hit).
   * Off by default — high false-positive rate (shared packages, dynamic access).
   */
  includeUnused?: boolean;
  json?: boolean;
};

export type CheckAllResult = {
  reports: CheckReport[];
  ok: boolean;
  fixed: string[];
};

/** Source ↔ example issues for every consumer (profile-independent). */
const collectSourceIssues = (
  apps: ReturnType<typeof openWorkspace>["apps"],
  ignore: KeyFilter,
  includeTests: boolean,
  includeUnused: boolean,
): CheckIssue[] => {
  const issues: CheckIssue[] = [];

  for (const { dir, relPath: rel, exampleText } of apps) {
    const exampleRel = `${rel}/.env.example`;
    const declared = new Set(
      [...parseEnvFile(exampleText ?? "").keys()].filter((key) => !ignore.has(key)),
    );
    const { keys: used, filesScanned } = collectUsedEnvKeys(dir, { ignore, includeTests });

    const audit = analyzeAudit({
      target: rel,
      exampleRel,
      declared,
      used,
      filesScanned,
      declareHint: (key) => `add ${key}={{${key}}} to ${exampleRel} (or: pnpm envmng check --fix)`,
    });

    for (const issue of audit.issues) {
      if (issue.code === "used_missing") {
        issues.push({
          severity: "error",
          code: "used_missing",
          key: issue.key,
          file: exampleRel,
          message: issue.message,
          refs: [issue.message],
        });
      } else if (includeUnused) {
        issues.push({
          severity: "warning",
          code: "declared_unused",
          key: issue.key,
          file: exampleRel,
          message: issue.message,
        });
      }
    }
  }

  return issues;
};

const attachSourceIssues = (
  profileReports: CheckReport[],
  sourceIssues: CheckIssue[],
): CheckReport[] => {
  if (sourceIssues.length === 0) return profileReports;
  if (profileReports.length === 1) {
    const only = profileReports[0]!;
    return [
      recountCheckReport({
        ...only,
        issues: [...only.issues, ...sourceIssues],
      }),
    ];
  }
  return [...profileReports, sourceCheckReport(sourceIssues)];
};

const buildReports = (
  root: string,
  name: string | undefined,
  skipSource: boolean,
  ignoreSet: KeyFilter,
  includeTests: boolean,
  includeUnused: boolean,
): { reports: CheckReport[]; sourceIssues: CheckIssue[] } | null => {
  const { profiles, snapshot, apps } = openWorkspace(root, name);
  if (!profiles.length) return null;
  const keep = workspaceKeepRules(root, apps);
  const profileReports = profiles.map((profile) => {
    const snap = snapshot(profile);
    const report = analyzeProfile(snap);
    const unused = unusedProfileIssues(profile, findUnusedProfileKeys(snap, keep));
    return unused.length
      ? recountCheckReport({ ...report, issues: [...report.issues, ...unused] })
      : report;
  });

  const sourceIssues = [
    ...(skipSource ? [] : collectSourceIssues(apps, ignoreSet, includeTests, includeUnused)),
    ...typesIssues(inspectTypes(root)),
  ];
  return {
    reports: attachSourceIssues(profileReports, sourceIssues),
    sourceIssues,
  };
};

/**
 * Apply safe catalogue / drift fixes. Returns log lines of what changed.
 * Does not invent secret values (root example samples stay empty for used_missing).
 */
export const applyCheckFixes = (root: string, reports: CheckReport[]): string[] => {
  const logs: string[] = [];
  const seenUsed = new Set<string>();

  for (const report of reports) {
    for (const issue of report.issues) {
      if (issue.code === "used_missing" && issue.key) {
        const consumerRel = consumerRelFromIssueFile(issue.file);
        if (!consumerRel) continue;
        const dedupe = `${consumerRel}:${issue.key}`;
        if (seenUsed.has(dedupe)) continue;
        seenUsed.add(dedupe);

        const rootEx = ensureRootExample(root, issue.key);
        if (rootEx.changed) logs.push(rootEx.message);

        const consumerFix = ensureConsumerTemplates(root, consumerRel, issue.key);
        if (consumerFix.changed) logs.push(...consumerFix.messages);
      }

      if (issue.code === "drift_central_key" && issue.key) {
        const profileFile = report.name === "source" ? null : namedEnvFile(report.name);
        if (!profileFile) continue;
        const path = resolve(root, profileFile);
        if (!exists(path)) continue;
        const previous = readText(path);
        if (parseEnvFile(previous).has(issue.key)) continue;
        // Prefer sample from root .env.example when present.
        const examplePath = resolve(root, ".env.example");
        const sample = exists(examplePath)
          ? (parseEnvFile(readText(examplePath)).get(issue.key) ?? "")
          : "";
        const { text } = upsertEnvKey(previous, issue.key, sample);
        writeText(path, text);
        logs.push(`added ${issue.key} in ${profileFile}`);
      }

      if (issue.code === "drift_app_key" && issue.key && issue.file) {
        // issue.file is the missing template path, e.g. apps/workers/.envmng.local
        const templatePath = resolve(root, issue.file);
        const consumerRel = consumerRelFromIssueFile(issue.file);
        if (!consumerRel || !exists(templatePath)) continue;
        const examplePath = resolve(root, consumerRel, ".env.example");
        if (!exists(examplePath)) continue;
        const exampleMap = parseEnvFile(readText(examplePath));
        const raw = exampleMap.get(issue.key);
        if (raw === undefined) continue;
        const previous = readText(templatePath);
        if (parseEnvFile(previous).has(issue.key)) continue;
        const { text } = upsertEnvKey(previous, issue.key, raw);
        writeText(templatePath, text);
        logs.push(`added ${issue.key} in ${issue.file}`);
      }
    }
  }

  return logs;
};

/**
 * Validate one profile, or every profile present on disk when `name` is omitted.
 * Always includes a static source ↔ `.env.example` scan (unless `--no-source`) and the
 * generated `@generateTypes` files.
 */

export const validateWorkspace = ({
  root,
  name,
  strict,
  skipSource,
  ignore,
  fix,
  includeTests,
  includeUnused = false,
}: CheckOptions): CheckAllResult => {
  const ignoreSet = keyFilter([...ignore, ...readIgnorePatterns(root)]);
  const first = buildReports(root, name, skipSource, ignoreSet, includeTests, includeUnused);
  if (!first) return { reports: [], fixed: [], ok: false };
  let { reports } = first;
  let fixed: string[] = [];

  if (fix) {
    fixed = applyCheckFixes(root, reports);
    // After catalogue fixes, so generated types include keys that were just declared.
    fixed.push(
      ...inspectTypes(root)
        .write()
        .map((path) => `generated ${path}`),
    );
    if (fixed.length > 0) {
      const again = buildReports(root, name, skipSource, ignoreSet, includeTests, includeUnused);
      if (again) {
        reports = again.reports;
      }
    }
  }

  const ok = reports.every((r) => isCheckPassing(r, strict));
  return { reports, ok, fixed };
};
