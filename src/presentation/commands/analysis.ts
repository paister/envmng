import { buildMatrix, inspectKey } from "../../logic/use-cases/dependencies.ts";

export const showKey = (root: string, key: string, includeTests: boolean, json: boolean) => {
  const result = inspectKey(root, key, includeTests);
  if (json) return console.log(JSON.stringify(result));
  if (!result.found)
    return console.log(`${key}: no central declaration or template reference found`);
  console.log(key);
  console.log("Profiles");
  for (const { profile, state } of result.profiles) console.log(`  ${profile}  ${state}`);
  console.log("Template dependencies");
  for (const { consumer, profile, localKey } of result.links)
    console.log(`  ${consumer}/.envmng.${profile}  ${localKey} ← ${key}`);
  console.log("Static references");
  for (const ref of result.sources)
    console.log(`  ${ref.file}:${ref.line}:${ref.column}  ${ref.key}`);
  const { consumers, templates, references } = result.impact;
  const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");
  console.log(
    `Impact: ${count(consumers, "app")}, ${count(templates, "template")}, ${count(references, "source reference")}`,
  );
};

export const showMatrix = (root: string, profiles: boolean, json: boolean) => {
  const matrix = buildMatrix(root, profiles);
  if (json) return console.log(JSON.stringify(matrix));
  const { rows, columns } = matrix;
  if (!rows.length) return console.log("No profile keys found");
  const width = rows.reduce((n, row) => Math.max(n, row.key.length), 8);
  const symbols = { set: "✓", empty: "○", missing: "×", referenced: "✓", none: "·" };
  console.log(["Variable".padEnd(width), ...columns].join("  "));
  for (const { key, cells } of rows) {
    const values = cells.map((cell, i) => symbols[cell].padEnd(columns[i].length));
    console.log([key.padEnd(width), ...values].join("  ").trimEnd());
  }
  console.log(profiles ? "✓ set   ○ empty   × missing" : "✓ referenced   · no reference");
};
