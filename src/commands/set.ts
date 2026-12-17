import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AbortedError } from "../core/errors.ts";
import { confirmProd } from "../interactive/confirm.ts";
import { readActiveEnv, writeActiveEnv } from "../workspace/config.ts";
import { planEnvironment, warnings } from "../workspace/profile.ts";

export type SetOptions = {
  root: string;
  name: string;
  yes: boolean;
  verbose: boolean;
  strict?: boolean;
  dryRun?: boolean;
};

export const setEnv = async ({ root, name, yes, verbose, strict, dryRun }: SetOptions) => {
  const plan = planEnvironment(root, name);
  const current = readActiveEnv(root);
  const counts = { create: 0, update: 0, unchanged: 0, skip: 0 };
  const symbols = { create: "+", update: "~", unchanged: "=", skip: "!" };
  if (dryRun) console.log(`Environment preview: ${current ?? "(none)"} -> ${name}`);
  let hasWarnings = false;
  for (const target of plan) {
    const { action, path, existing } = target;
    counts[action]++;
    if (dryRun) console.log(`${symbols[action]} ${path}`);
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
  if (dryRun)
    console.log(
      `${counts.update} updated, ${counts.create} created, ${counts.unchanged} unchanged, ${counts.skip} skipped. No files written.`,
    );
  if (strict && hasWarnings) throw new Error("Environment validation failed. No files written.");
  if (dryRun) return;
  if (name === "prod" && !yes && !(await confirmProd())) throw new AbortedError();

  for (const { action, dir, path, content } of plan) {
    if (content === null || action === "unchanged") continue;
    writeFileSync(join(dir, ".env"), content, "utf8");
    console.log(`wrote ${path}`);
  }
  if (current !== name) writeActiveEnv(root, name);
  console.log(`Active env: ${name}`);
};
