import { validateWorkspace, type CheckOptions } from "../../logic/use-cases/check.ts";
import { formatCheckTree } from "../output/tree.ts";
export { applyCheckFixes } from "../../logic/use-cases/check.ts";
export const checkEnv = (options: CheckOptions) => {
  const { fix, skipSource, strict, verbose, json } = options;
  const result = validateWorkspace(options);
  const { reports, fixed, ok } = result;
  if (!reports.length) {
    if (json) console.log(JSON.stringify({ ...result, error: "No profiles found" }));
    else
      console.error(
        "No profiles found (no .envmng.{name} under root or consumers).\nRun: pnpm envmng create local",
      );
    return result;
  }
  if (json) {
    console.log(JSON.stringify(result));
    return result;
  }
  if (fix) {
    console.log(fixed.length ? `→ fix (${fixed.length})` : "→ fix (nothing to apply)");
    for (const line of fixed) console.log(`  ${line}`);
    console.log("");
  }
  console.log(formatCheckTree(reports, { verbose }));
  if (!ok && strict) {
    const warnings = reports.reduce((n, r) => n + r.warningCount, 0);
    const errors = reports.reduce((n, r) => n + r.errorCount, 0);
    if (errors === 0 && warnings > 0) {
      console.error(`\nFailed with --strict (${warnings} warning(s)).`);
    }
  }

  const fixable = (code: string) =>
    code === "outdated_types" || (code === "used_missing" && !skipSource && !verbose);
  if (!fix && reports.some((report) => report.issues.some((i) => fixable(i.code)))) {
    console.log(`\nFix missing: pnpm envmng check --fix`);
  }

  if (reports.some((report) => report.issues.some((i) => i.code === "unused_in_profile"))) {
    const target = options.name ? ` ${options.name}` : "";
    console.log(`\nRemove keys that no .env.example declares: pnpm envmng prune${target}`);
  }

  return result;
};
