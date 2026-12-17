import { parse } from "dotenv";
import { readActiveEnv } from "../workspace/config.ts";
import { listConsumerDirs } from "../workspace/consumers.ts";
import { label, loadProfile, planEnvironment, readOutput } from "../workspace/profile.ts";

const activeName = (root: string) => {
  const name = readActiveEnv(root);
  if (!name) throw new Error("No active profile. Run envmng set <name> first.");
  return name;
};

export const showStatus = (root: string, json = false) => {
  const name = activeName(root);
  const plan = planEnvironment(root, name);
  const pending = plan.filter((target) => target.action !== "unchanged").length;
  if (json)
    return console.log(
      JSON.stringify({
        profile: name,
        pending,
        files: plan.map(({ action, existing, path }) => ({ action, existing, path })),
      }),
    );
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
  console.log(`${plan.length - 1} apps, ${pending} files need attention`);
};

const changes = (before: string, after: string, showValues: boolean) => {
  const left = parse(before);
  const right = parse(after);
  const items = [];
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
      : undefined;
    items.push({ key, change: prefix, detail });
  }
  return items;
};

export const showDiff = (
  root: string,
  from: string | undefined,
  to: string | undefined,
  active: boolean,
  showValues: boolean,
  json = false,
) => {
  if (active ? from !== undefined || to !== undefined : !from || !to) {
    throw new Error("Use envmng diff <from> <to> or envmng diff --active");
  }
  const target = active ? activeName(root) : to!;
  const before = active ? null : loadProfile(root, from!);
  const after = loadProfile(root, target);
  const files = [];
  for (const dir of [root, ...listConsumerDirs(root)]) {
    const a = before ? before(dir).content : readOutput(dir);
    const b = after(dir).content;
    const items = active && b === null ? [] : changes(a ?? "", b ?? "", showValues && !json);
    let note;
    if (active && b === null) note = "missing template (set skips this file)";
    else if (a === null && b !== null) note = active ? "missing .env" : "+ template";
    else if (a !== null && b === null) note = "- template";
    else if (active && a !== b && !items.length) note = "file content differs, same parsed values";
    if (note || items.length) files.push({ path: label(root, dir, ".env"), note, changes: items });
  }
  const source = from ?? "disk";
  if (json) return console.log(JSON.stringify({ from: source, to: target, files }));
  console.log(`${source} -> ${target}`);
  for (const file of files) {
    console.log(file.path);
    if (file.note) console.log("  " + file.note);
    for (const { change, key, detail } of file.changes)
      console.log(`  ${change} ${key}${detail ? "  " + detail : ""}`);
  }
  if (!files.length) console.log("No differences");
};
