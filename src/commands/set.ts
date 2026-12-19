import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AbortedError } from "../core/errors.ts";
import { confirmProd, confirmYes } from "../interactive/confirm.ts";
import { readActiveEnv, writeActiveEnv } from "../workspace/config.ts";
import { planEnvironment, warnings } from "../workspace/profile.ts";

export type SetOptions = {
  root: string;
  name: string;
  yes: boolean;
  verbose: boolean;
  strict?: boolean;
  dryRun?: boolean;
  interactive?: boolean;
};

const prepare = ({ root, name, verbose, strict, dryRun, interactive }: SetOptions) => {
  const preview = dryRun || interactive;
  const plan = planEnvironment(root, name);
  const current = readActiveEnv(root);
  const counts = { create: 0, update: 0, unchanged: 0, skip: 0 };
  const symbols = { create: "+", update: "~", unchanged: "=", skip: "!" };
  if (preview) console.log(`Environment preview: ${current ?? "(none)"} -> ${name}`);
  let hasWarnings = false;
  for (const target of plan) {
    const { action, path, existing } = target;
    counts[action]++;
    if (preview) console.log(`${symbols[action]} ${path}`);
    const issues = warnings(target, verbose || !!dryRun || !!strict);
    if (action === "skip")
      issues.push(
        existing ? "missing template (existing .env left untouched)" : "missing template",
      );
    for (const issue of issues) {
      hasWarnings = true;
      console.warn(`${path}: ${issue}`);
    }
  }
  if (preview)
    console.log(
      `${counts.update} updated, ${counts.create} created, ${counts.unchanged} unchanged, ${counts.skip} skipped.${dryRun ? " No files written." : ""}`,
    );
  if (strict && hasWarnings) throw new Error("Environment validation failed. No files written.");
  return { plan, current };
};

const writeChanges = (plan: ReturnType<typeof planEnvironment>) => {
  for (const { action, dir, path, content } of plan) {
    if (content === null || action === "unchanged") continue;
    writeFileSync(join(dir, ".env"), content, "utf8");
    console.log(`wrote ${path}`);
  }
};

/** A watcher may refresh the active profile but must never reactivate it. */
export const refreshActive = (root: string, name: string) => {
  const { plan } = prepare({ root, name, strict: true, verbose: true, yes: false });
  if (readActiveEnv(root) !== name) return false;
  writeChanges(plan);
  return true;
};

export const setEnv = async (options: SetOptions) => {
  const { root, name, yes, interactive, dryRun } = options;
  const { plan, current } = prepare(options);
  if (dryRun) return;
  if (name === "prod" && !yes) {
    if (!(await confirmProd())) throw new AbortedError();
  } else if (interactive && !(await confirmYes(`Apply ${name}? [y/N] `))) throw new AbortedError();
  writeChanges(plan);
  if (current !== name) writeActiveEnv(root, name);
  console.log(`Active env: ${name}`);
};
