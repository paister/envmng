import { buildMatrix, inspectKey } from "../../logic/use-cases/dependencies.ts";

export const showKey = (root: string, key: string, includeTests: boolean, json: boolean) => {
  const result = inspectKey(root, key, includeTests);
  if (json) return console.log(JSON.stringify(result));
  if (!result.found)
    return console.log(`${key}: no central declaration or template reference found`);
  console.log(key);
  if (result.schema) {
    const { description, required, sensitive, type, typeChecked, example, docs, deprecated } =
      result.schema;
    console.log("Schema");
    if (description) for (const line of description.split("\n")) console.log(`  ${line}`);
    const flags = [required ? "required" : "optional", sensitive ? "sensitive" : "public"];
    const typeLabel = type === null ? "no @type" : typeChecked ? type : `${type} (not checked)`;
    console.log(`  ${[typeLabel, ...flags].join("  ")}`);
    if (example !== null) console.log(`  example: ${example}`);
    for (const link of docs) console.log(`  docs: ${link}`);
    if (deprecated) console.log(`  deprecated${deprecated === true ? "" : ": " + deprecated}`);
  }
  console.log("Profiles");
  for (const { profile, state } of result.profiles) console.log(`  ${profile}  ${state}`);
  console.log("Template dependencies");
  for (const { consumer, profile, localKey } of result.links)
    console.log(`  ${consumer}/.envmng.${profile}  ${localKey} ← ${key}`);
  if (result.appRules.length) {
    console.log("App rules");
    for (const rule of result.appRules) {
      const flags = [
        rule.type ?? "no @type",
        rule.required ? "required" : "optional",
        ...(rule.sensitive ? ["sensitive"] : []),
        ...(rule.deprecated ? ["deprecated"] : []),
      ];
      console.log(`  ${rule.consumer}/.env.example  ${rule.localKey}  ${flags.join("  ")}`);
    }
  }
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
