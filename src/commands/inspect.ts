import { parse } from "dotenv";
import { readActiveEnv } from "../workspace/config.ts";
import { listConsumerDirs } from "../workspace/consumers.ts";
import { label, loadProfile, planEnvironment, readOutput } from "../workspace/profile.ts";

const activeName = (root: string) => {
  const name = readActiveEnv(root);
  if (!name) throw new Error("No active profile. Run envmng set <name> first.");
  return name;
};

export const showStatus = (root: string) => {
  const name = activeName(root);
  const plan = planEnvironment(root, name);
  console.log(`Active env: ${name}`);
  const states = {
    create: "missing .env",
    update: "outdated",
    unchanged: "up to date",
    skip: "missing template",
  };
  for (const { action, existing, path } of plan) {
    const suffix = action === "skip" && existing ? " (existing .env left untouched)" : "";
    console.log(`${path}  ${states[action]}${suffix}`);
  }
  const pending = plan.filter((target) => target.action !== "unchanged").length;
  console.log(`${plan.length - 1} apps, ${pending} files need attention`);
};

const changes = (before: string, after: string, showValues: boolean) => {
  const left = parse(before);
  const right = parse(after);
  const lines: string[] = [];
  for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    const a = Object.hasOwn(left, key) ? left[key] : undefined;
    const b = Object.hasOwn(right, key) ? right[key] : undefined;
    if (a === b) continue;
    const prefix = a === undefined ? "+" : b === undefined ? "-" : "~";
    const detail = showValues
      ? [a, b]
          .filter((v) => v !== undefined)
          .map((v) => JSON.stringify(v))
          .join(" -> ")
      : "";
    lines.push(`  ${prefix} ${key}${detail ? "  " + detail : ""}`);
  }
  return lines;
};

export const showDiff = (
  root: string,
  from: string | undefined,
  to: string | undefined,
  active: boolean,
  showValues: boolean,
) => {
  if (active ? from !== undefined || to !== undefined : !from || !to) {
    throw new Error("Use envmng diff <from> <to> or envmng diff --active");
  }
  const target = active ? activeName(root) : to!;
  const before = active ? null : loadProfile(root, from!);
  const after = loadProfile(root, target);
  console.log(`${from ?? "disk"} -> ${target}`);
  let different = false;
  for (const dir of [root, ...listConsumerDirs(root)]) {
    const a = before ? before(dir).content : readOutput(dir);
    const b = after(dir).content;
    const lines = changes(a ?? "", b ?? "", showValues);
    if (active && b === null) {
      lines.length = 0;
      lines.push("  missing template (set skips this file)");
    } else if (a === null && b !== null) lines.unshift(active ? "  missing .env" : "  + template");
    else if (a !== null && b === null) lines.unshift("  - template");
    else if (active && a !== b && !lines.length)
      lines.push("  file content differs, same parsed values");
    if (!lines.length) continue;
    different = true;
    console.log(label(root, dir, ".env"));
    for (const line of lines) console.log(line);
  }
  if (!different) console.log("No differences");
};
