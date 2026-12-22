import type { ActivationReport } from "../../logic/use-cases/activation.ts";
import { count, row, symbol } from "./terminal.ts";
import { warnings } from "./warnings.ts";

const marks = { create: "+", update: "~", skip: "⚠", unchanged: "·" } as const;
export const preview = (report: ActivationReport, dryRun: boolean) => {
  const counts = { create: 0, update: 0, skip: 0, unchanged: 0 };
  const lines = [`Environment preview: ${report.current ?? "(none)"} -> ${report.name}`];
  for (const { path, action } of report.files) {
    counts[action]++;
    lines.push(row(marks[action], path));
  }
  for (const { path, action } of report.types) {
    if (action === "create" || action === "update") lines.push(row(marks[action], path));
  }
  lines.push(
    `${counts.update} updated, ${counts.create} created, ${counts.unchanged} unchanged, ${counts.skip} skipped.${dryRun ? " No files written." : ""}`,
  );
  return lines.join("\n");
};

export const diagnostics = (report: ActivationReport, verbose: boolean) => {
  const lines: string[] = [];
  for (const file of report.files) {
    const issues = warnings(file, verbose);
    if (file.action === "skip")
      issues.push(
        file.existing ? "missing template (existing .env left untouched)" : "missing template",
      );
    for (const issue of issues) lines.push(`${file.path}: ${issue}`);
  }
  for (const issue of report.schema) lines.push(issue.message);
  return lines;
};

export const watchSummary = (report: ActivationReport, verbose: boolean) => {
  const lines = [
    `Watching profile: ${report.name}`,
    "",
    row("✓", count(report.files.length - 1, "application")),
    row("✓", count(report.variables, "variable")),
  ];
  lines.push(...emptyValues(report, verbose), "", "Watching for changes...");
  return lines.join("\n");
};

export const emptyValues = (report: ActivationReport, verbose: boolean) => {
  const affected = report.files.filter((file) => file.empty.length);
  if (!affected.length) return [];
  const lines = [row("⚠", "Empty values in " + count(affected.length, "application"))];
  if (verbose)
    for (const file of affected)
      lines.push(`    ${file.path}  ${file.empty.length}  ${file.empty.join(", ")}`);
  return lines;
};

export const watchUpdate = (
  report: ActivationReport,
  paths: string[],
  time: string,
  verbose: boolean,
) => {
  const lines = paths.map((path) => `  ${time}  ${path} changed`);
  let unchanged = 0;
  for (const { path, action } of report.files) {
    if (action === "unchanged" && !verbose) {
      if (path !== ".env") unchanged++;
      continue;
    }
    if (action === "skip") continue;
    const mark = action === "unchanged" ? "·" : "✓";
    const state = action === "create" ? "created" : action === "update" ? "updated" : "unchanged";
    lines.push(`  ${time}  ${symbol(mark)} ${path} ${state}`);
  }
  if (unchanged)
    lines.push(`  ${time}  ${symbol("·")} ${count(unchanged, "application")} unchanged`);
  for (const { path, action } of report.types) {
    if (action === "create" || action === "update")
      lines.push(
        `  ${time}  ${symbol("✓")} ${path} ${action === "create" ? "generated" : "regenerated"}`,
      );
  }
  return lines.join("\n");
};
