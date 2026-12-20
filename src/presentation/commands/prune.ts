import { AbortedError } from "../../logic/core/errors.ts";
import { BACKUP_SUFFIX, planPrune, type KeptKey } from "../../logic/use-cases/prune.ts";
import { confirmByTyping, confirmYes } from "../interactive/confirm.ts";
import { count, row } from "../output/terminal.ts";

export type PruneOptions = {
  root: string;
  /** When omitted, prune every profile found on disk. */
  name?: string;
  dryRun: boolean;
  /** Skip the confirmation, except for `prod`. */
  yes: boolean;
};

const KEPT_LABEL: Record<KeptKey["reason"], string> = {
  ignored: "listed in .envmngignore",
  template: "referenced by a consumer template",
  source: "referenced in source",
};

const PROD = "prod";

/** Print the plan per profile and file. Shows key names only, never values. */
const printPlan = (plan: ReturnType<typeof planPrune>) => {
  for (const { name, files } of plan.profiles) {
    const removing = files.reduce((n, file) => n + file.remove.length, 0);
    console.log(`prune ${name}  ${removing ? count(removing, "key") : "nothing to remove"}`);
    for (const { file, example, remove, kept } of files) {
      console.log(`  ${file}  (not in ${example})`);
      for (const key of remove) console.log(`  ${row("-", key)}`);
      for (const { key, reason } of kept)
        console.log(`  ${row("·", `${key}  kept: ${KEPT_LABEL[reason]}`)}`);
    }
  }
};

const confirm = async (plan: ReturnType<typeof planPrune>, yes: boolean): Promise<boolean> => {
  const summary = `${count(plan.keyCount, "key")} from ${count(plan.fileCount, "file")}`;
  if (plan.affected.includes(PROD)) {
    // Production always asks, even with --yes.
    return confirmByTyping(
      PROD,
      `\nRemove ${summary}, including the PRODUCTION profile?\nType ${PROD} to confirm: `,
      `Pruning ${PROD} requires an interactive TTY, even with --yes. Prune other profiles by name.`,
    );
  }
  if (yes) return true;
  return confirmYes(`\nRemove ${summary}? Backups go to <file>${BACKUP_SUFFIX}. [y/N] `);
};

/** Remove profile keys that no `.env.example` declares, after a preview and confirmation. */
export const pruneEnv = async ({ root, name, dryRun, yes }: PruneOptions) => {
  const plan = planPrune(root, name);
  printPlan(plan);

  if (plan.keyCount === 0) {
    console.log("\nNothing to prune.");
    return;
  }
  if (dryRun) {
    console.log(
      `\nDry run: would remove ${count(plan.keyCount, "key")} from ${count(plan.fileCount, "file")}. Nothing was written.`,
    );
    return;
  }
  if (!(await confirm(plan, yes))) throw new AbortedError("Aborted. Nothing was written.");

  const { backups, changed } = plan.apply();
  console.log("");
  for (const backup of backups) console.log(`backup ${backup}`);
  for (const { file, keys } of changed)
    console.log(`removed ${count(keys.length, "key")} from ${file}`);
  console.log("\nGenerated .env files keep the removed keys until you regenerate them:");
  for (const profile of plan.affected) console.log(`  pnpm envmng set ${profile}`);
};
