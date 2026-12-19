import { row } from "../output/terminal.ts";
import { status, diff } from "../../logic/use-cases/inspect.ts";
export const showStatus = (root: string, json = false) => {
  const report = status(root);
  if (json) return console.log(JSON.stringify(report));
  const { profile: name, files: plan, pending } = report;
  console.log(`Active env: ${name}`);
  const states = {
    create: "missing .env",
    update: "outdated",
    unchanged: "up to date",
    skip: "missing template",
  };
  for (const { action, existing, path } of plan) {
    const suffix = action === "skip" && existing ? " (existing .env left untouched)" : "";
    console.log(row(action === "unchanged" ? "✓" : "⚠", `${path}  ${states[action]}${suffix}`));
  }
  console.log(`${plan.length - 1} apps, ${pending} files need attention`);
};

export const showDiff = (
  root: string,
  from: string | undefined,
  to: string | undefined,
  active: boolean,
  showValues: boolean,
  json = false,
) => {
  const { from: source, to: target, files } = diff(root, from, to, active, showValues && !json);
  if (json) return console.log(JSON.stringify({ from: source, to: target, files }));
  console.log(`${source} -> ${target}`);
  for (const file of files) {
    console.log(file.path);
    if (file.note) console.log("  " + file.note);
    for (const { change, key, detail } of file.changes)
      console.log(row(change, `${key}${detail ? "  " + detail : ""}`));
  }
  if (!files.length) console.log("No differences");
};
