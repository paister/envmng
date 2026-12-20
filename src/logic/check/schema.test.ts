import { describe, expect, it } from "vite-plus/test";
import { parseEnvSchema } from "../core/schema.ts";
import { decodeEnvValue, parseEnvFile } from "../core/parse.ts";
import { analyzeProfile } from "./analysis.ts";
import { analyzeProfileSchema, analyzeSchema } from "./schema.ts";

const check = (schemaText: string, centralText: string | null, referenced: string[] = []) =>
  analyzeSchema({
    schema: parseEnvSchema(schemaText),
    schemaFile: ".env.example",
    valuesFile: ".envmng.local",
    values:
      centralText === null
        ? null
        : new Map([...parseEnvFile(centralText)].map(([k, v]) => [k, decodeEnvValue(v)])),
    inUse: new Set(referenced),
    usage: "still referenced by templates",
  });

const codes = (issues: ReturnType<typeof check>) => issues.map((i) => `${i.code}:${i.key ?? ""}`);

describe("analyzeSchema", () => {
  it("passes valid values for every supported type", () => {
    const schema = [
      '# @type=string(minLength=3, maxLength=8, startsWith="sk_", endsWith="z", matches="^sk_[a-z]+$")',
      "S=",
      "# @type=number(min=1, max=10, isInt=true)",
      "N=",
      "# @type=boolean",
      "B=",
      "# @type=url",
      "U=",
      "# @type=email",
      "E=",
      "# @type=port",
      "P=",
      "# @type=enum(dev, prod)",
      "M=",
      "# @type=uuid",
      "X=",
    ].join("\n");
    const central = [
      "S=sk_abz",
      "N=7",
      "B=Yes",
      "U=postgres://user@db.internal:5432/app",
      "E=dev@example.test",
      'P="8080"',
      "M=prod # inline comment",
      "X=anything",
    ].join("\n");
    expect(check(schema, central)).toEqual([]);
  });

  it.each([
    ["@type=string(startsWith=sk_)", "pk_private", 'must start with "sk_"'],
    ["@type=string(minLength=20)", "short-private", "at least 20 characters"],
    ["@type=string(matches=^[0-9]+$)", "abc", "must match"],
    ["@type=number", "12abc", "must be a number"],
    ["@type=number(isInt=true)", "1.5", "must be an integer"],
    ["@type=number(max=10)", "11", "at most 10"],
    ["@type=boolean", "maybe", "must be true, false"],
    ["@type=url", "not a url", "absolute URL"],
    ["@type=email", "nobody", "email address"],
    ["@type=port", "70000", "at most 65535"],
    ["@type=port(min=1024)", "80", "at least 1024"],
    ["@type=enum(dev, prod)", "stage", "one of dev, prod"],
  ])("rejects %s without echoing the value", (decorator, value, reason) => {
    const issues = check(`# ${decorator}\nKEY=\n`, `KEY=${value}\n`);
    expect(codes(issues)).toEqual(["invalid_type:KEY"]);
    expect(issues[0]!.severity).toBe("error");
    expect(issues[0]!.message).toContain(reason);
    expect(JSON.stringify(issues)).not.toContain(value);
  });

  it("requires values only for @required keys and skips type checks for empty values", () => {
    const schema = "# @required @type=url\nA=\n# @required\nB=\n# @type=url\nC=\n";
    expect(codes(check(schema, 'A=""\nC=\n'))).toEqual(["required_empty:A", "required_empty:B"]);
    expect(check(schema, 'A=""\n')[1]!.message).toContain("missing from .envmng.local");
  });

  it("warns about deprecated keys only while templates reference them", () => {
    const schema = '# @deprecated="use NEW"\nOLD=\n';
    expect(check(schema, "OLD=x\n")).toEqual([]);
    const [issue] = check(schema, "OLD=x\n", ["OLD"]);
    expect(issue).toMatchObject({ code: "deprecated_key", severity: "warning", refs: ["use NEW"] });
  });

  it("reports schema problems as warnings and keeps checking", () => {
    expect(codes(check('A="unterminated\n', "A=x\n"))).toEqual(["invalid_schema:"]);
    const issues = check('# @type=string(matches="[")\nA=\n# @type=port\nB=\n', "A=x\nB=x\n");
    expect(codes(issues)).toEqual(["invalid_schema:A", "invalid_type:B"]);
  });

  it("skips value rules when the central profile is missing", () => {
    expect(check("# @required\nA=\n", null)).toEqual([]);
  });
});

describe("analyzeProfile with a schema", () => {
  it("merges schema findings and replaces empty_value for required keys", () => {
    const report = analyzeProfile({
      name: "local",
      profileFile: ".envmng.local",
      rootExampleText: "# @required\nTOKEN=\n# @type=port\nPORT=\n",
      centralText: "TOKEN=\nPORT=http\n",
      apps: [
        {
          relPath: "apps/api",
          exampleText: "T={{TOKEN}}\nP={{PORT}}\n",
          templateText: "T={{TOKEN}}\nP={{PORT}}\n",
        },
      ],
    });
    expect(report.issues.map((i) => `${i.code}:${i.key}`)).toEqual([
      "invalid_type:PORT",
      "required_empty:TOKEN",
    ]);
    expect(report.errorCount).toBe(2);
  });
});

describe("analyzeProfileSchema for consumers", () => {
  const snap = (
    templateText: string | null,
    centralText: string | null = "HOST_IP=10.0.0.1\n",
  ) => ({
    name: "local",
    profileFile: ".envmng.local",
    rootExampleText: "HOST_IP=\n",
    centralText,
    apps: [
      {
        relPath: "apps/api",
        exampleText: [
          "# @required @type=url",
          "HOST_URL=https://{{HOST_IP}}/api",
          "# @type=enum(json, pretty)",
          "FORMAT=json",
          '# @deprecated="use FORMAT"',
          "OLD_FORMAT=",
        ].join("\n"),
        templateText,
      },
    ],
  });
  const found = (issues: ReturnType<typeof analyzeProfileSchema>) =>
    issues.map((i) => `${i.file}:${i.code}:${i.key ?? ""}`);

  it("checks rendered and app-only values against the consumer schema", () => {
    expect(analyzeProfileSchema(snap("HOST_URL=https://{{HOST_IP}}/api\nFORMAT=json\n"))).toEqual(
      [],
    );
    const issues = analyzeProfileSchema(
      snap("HOST_URL={{HOST_IP}}/api\nFORMAT=yaml\nOLD_FORMAT=x\n"),
    );
    expect(found(issues)).toEqual([
      "apps/api/.envmng.local:invalid_type:FORMAT",
      "apps/api/.envmng.local:invalid_type:HOST_URL",
      "apps/api/.env.example:deprecated_key:OLD_FORMAT",
    ]);
    expect(JSON.stringify(issues)).not.toMatch(/10\.0\.0\.1|yaml/);
  });

  it("requires rendered values and leaves unresolved placeholders to other findings", () => {
    expect(found(analyzeProfileSchema(snap("FORMAT=json\n")))).toEqual([
      "apps/api/.envmng.local:required_empty:HOST_URL",
    ]);
    expect(found(analyzeProfileSchema(snap("HOST_URL=https://{{MISSING}}\n")))).toEqual([]);
  });

  it("skips consumer values without a template or central profile", () => {
    expect(analyzeProfileSchema(snap(null))).toEqual([]);
    expect(analyzeProfileSchema(snap("FORMAT=yaml\n", null))).toEqual([]);
  });
});
