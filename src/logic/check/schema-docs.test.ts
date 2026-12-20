/**
 * Runs every example in docs/schema.md. Each ```dotenv block followed by a
 * "| Value | Result |" table is checked row by row, and every supported type and option
 * must have an example.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { decodeEnvValue, parseEnvFile } from "../core/parse.ts";
import { parseEnvSchema } from "../core/schema.ts";
import { parseDecoratorFile } from "../../lib/env-schema/index.ts";
import { analyzeSchema, SUPPORTED_TYPES } from "./schema.ts";

type Example = { block: string; key: string; rows: { value: string; result: string }[] };

const doc = readFileSync(new URL("../../../docs/schema.md", import.meta.url), "utf8").replace(
  /\r\n/g,
  "\n",
);

const examples = (): Example[] => {
  const lines = doc.split("\n");
  const found: Example[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== "```dotenv") continue;
    const start = ++i;
    while (lines[i] !== "```") i++;
    const block = lines.slice(start, i).join("\n") + "\n";
    let j = i + 1;
    while (lines[j] === "") j++;
    const rows: Example["rows"] = [];
    if (lines[j] === "| Value | Result |") {
      for (j += 2; lines[j]?.startsWith("|"); j++) {
        const [, value, result] = /^\| (.*) \| (.*) \|$/.exec(lines[j]!)!;
        rows.push({
          value: value === "(empty)" ? "" : value!.replace(/^`|`$/g, ""),
          result: result!,
        });
      }
    }
    const keys = [...parseEnvFile(block).keys()];
    found.push({ block, key: keys[keys.length - 1]!, rows });
  }
  return found;
};

/** What `check` reports for one value, in the notation of the doc tables. */
const outcome = (block: string, key: string, raw: string) => {
  const issues = analyzeSchema({
    schema: parseEnvSchema(block),
    schemaFile: ".env.example",
    valuesFile: ".envmng.local",
    values: new Map([[key, decodeEnvValue(raw)]]),
    inUse: new Set(),
    usage: "still referenced by templates",
  });
  if (!issues.length) return "✓";
  return issues
    .map((issue) => {
      if (issue.code === "required_empty") return "✗ required value missing or empty";
      if (issue.code === "invalid_type") return `✗ ${issue.refs![0]!.replace(/^[^:]+: /, "")}`;
      if (issue.severity === "error") return `✗ ${issue.refs![0]}`;
      return `⚠ ${issue.refs![0]}`;
    })
    .join("; ");
};

const all = examples();
const tested = all.filter((example) => example.rows.length);

describe("docs/schema.md", () => {
  it("has examples with results", () => {
    expect(tested.length).toBeGreaterThanOrEqual(20);
  });

  it("uses only decorator comments that parse", () => {
    for (const { block } of all) expect(parseEnvSchema(block).errors, block).toEqual([]);
  });

  it.each(
    tested.flatMap(({ block, key, rows }) =>
      rows.map((row) => [key, row.value, row.result, block]),
    ),
  )("%s=%s gives %s", (key, value, result, block) => {
    expect(outcome(block, key, value)).toBe(result);
  });

  it("shows every supported type and every option", () => {
    const written = all.map(({ block }) => block).join("\n");
    for (const type of SUPPORTED_TYPES) expect(written).toMatch(new RegExp(`@type=${type}\\b`));
    const options: Record<string, string[]> = {
      string: ["minLength", "maxLength", "startsWith", "endsWith", "matches"],
      number: ["min", "max", "isInt"],
      port: ["min", "max"],
      list: ["of", "separator", "minItems", "maxItems"],
    };
    for (const [type, names] of Object.entries(options))
      for (const name of names)
        expect(written, `${type} ${name}`).toMatch(new RegExp(`@type=${type}\\([^)]*\\b${name}=`));
  });

  it("uses every decorator envmng reads in an example", () => {
    const used = new Set(
      all.flatMap(({ block }) => {
        const file = parseDecoratorFile(block);
        return [...file.header, ...file.items.flatMap((item) => item.decorators)].map(
          (decorator) => decorator.name,
        );
      }),
    );
    for (const name of [
      "required",
      "optional",
      "defaultRequired",
      "sensitive",
      "public",
      "defaultSensitive",
      "type",
      "example",
      "docs",
      "deprecated",
      "default",
      "buildtime",
      "runtime",
      "generateTypes",
    ])
      expect(used, `@${name}`).toContain(name);
  });
});
