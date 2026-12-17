import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "dotenv";
import { assertEnvName, namedEnvFile } from "../core/names.ts";
import { parseEnvFile } from "../core/parse.ts";
import { renderTemplate } from "../core/render.ts";
import { readActiveEnv } from "../workspace/config.ts";
import { consumerRelPath, generatedEnvText, listConsumerDirs } from "../workspace/consumers.ts";

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);

const activeName = (root: string) => {
  const name = readActiveEnv(root);
  if (!name) throw new Error("No active profile. Run envmng set <name> first.");
  return name;
};

const profile = (root: string, name: string) => {
  assertEnvName(name);
  const file = namedEnvFile(name);
  const central = read(join(root, file));
  if (central === null) throw new Error(`Missing ${file}`);
  const values = parseEnvFile(central);
  return (dir: string) => {
    if (dir === root) return generatedEnvText(central, name, file);
    const template = read(join(dir, file));
    if (template === null) return null;
    const rendered = renderTemplate(template, values);
    return generatedEnvText(rendered.text, name, joinLabel(root, dir, file));
  };
};

const joinLabel = (root: string, dir: string, file: string) =>
  dir === root ? file : `${consumerRelPath(root, dir)}/${file}`;

export const showStatus = (root: string) => {
  const name = activeName(root);
  const expected = profile(root, name);
  console.log(`Active env: ${name}`);
  const dirs = [root, ...listConsumerDirs(root)];
  let pending = 0;
  for (const dir of dirs) {
    const actual = read(join(dir, ".env"));
    const next = expected(dir);
    let status = "up to date";
    if (next === null)
      status =
        actual === null ? "missing template" : "missing template (existing .env left untouched)";
    else if (actual === null) status = "missing .env";
    else if (actual !== next) status = "outdated";
    if (status !== "up to date") pending++;
    console.log(`${joinLabel(root, dir, ".env")}  ${status}`);
  }
  console.log(`${dirs.length - 1} apps, ${pending} files need attention`);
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
  const before = active ? (dir: string) => read(join(dir, ".env")) : profile(root, from!);
  const after = profile(root, target);
  console.log(`${from ?? "disk"} -> ${target}`);
  let different = false;
  for (const dir of [root, ...listConsumerDirs(root)]) {
    const a = before(dir);
    const b = after(dir);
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
    console.log(joinLabel(root, dir, ".env"));
    for (const line of lines) console.log(line);
  }
  if (!different) console.log("No differences");
};
