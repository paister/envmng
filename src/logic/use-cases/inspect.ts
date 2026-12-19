import { parse } from "dotenv";
import { requireActiveEnv } from "../../infrastructure/workspace/config.ts";
import { listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";
import { label, loadProfile, planEnvironment, readOutput } from "./profile.ts";

export const status = (root: string) => {
  const profile = requireActiveEnv(root);
  const files = planEnvironment(root, profile).map(({ action, existing, path }) => ({
    action,
    existing,
    path,
  }));
  return { profile, files, pending: files.filter((file) => file.action !== "unchanged").length };
};
const changes = (before: string, after: string, showValues: boolean) => {
  const left = parse(before);
  const right = parse(after);
  const items = [];
  for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    const a = Object.hasOwn(left, key) ? left[key] : undefined;
    const b = Object.hasOwn(right, key) ? right[key] : undefined;
    if (a === b) continue;
    const prefix: "+" | "-" | "~" = a === undefined ? "+" : b === undefined ? "-" : "~";
    const detail = showValues
      ? [a, b]
          .filter((v) => v !== undefined)
          .map((v) => JSON.stringify(v))
          .join(" -> ")
      : undefined;
    items.push({ key, change: prefix, detail } as const);
  }
  return items;
};

export const diff = (
  root: string,
  from: string | undefined,
  to: string | undefined,
  active: boolean,
  showValues: boolean,
) => {
  if (active ? from !== undefined || to !== undefined : !from || !to) {
    throw new Error("Use envmng diff <from> <to> or envmng diff --active");
  }
  const target = active ? requireActiveEnv(root) : to!;
  const before = active ? null : loadProfile(root, from!);
  const after = loadProfile(root, target);
  const files = [];
  for (const dir of [root, ...listConsumerDirs(root)]) {
    const a = before ? before(dir).content : readOutput(dir);
    const b = after(dir).content;
    const items = active && b === null ? [] : changes(a ?? "", b ?? "", showValues);
    let note;
    if (active && b === null) note = "missing template (set skips this file)";
    else if (a === null && b !== null) note = active ? "missing .env" : "+ template";
    else if (a !== null && b === null) note = "- template";
    else if (active && a !== b && !items.length) note = "file content differs, same parsed values";
    if (note || items.length) files.push({ path: label(root, dir, ".env"), note, changes: items });
  }
  const source = from ?? "disk";
  return { from: source, to: target, files };
};
