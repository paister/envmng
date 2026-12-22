import { describe, expect, it } from "vite-plus/test";
import { printable } from "../core/printable.ts";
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

describe("analyzeProfileSchema exposure", () => {
  const snapshot = (example: string, template: string | null = null) => ({
    name: "local",
    profileFile: ".envmng.local",
    centralText: "API_SECRET=x\nPUBLIC_URL=https://a.test\n",
    rootExampleText: "# @sensitive\nAPI_SECRET=\n# @type=url\nPUBLIC_URL=\n",
    apps: [{ relPath: "web", exampleText: example, templateText: template ?? example }],
  });
  const exposed = (example: string, template?: string) =>
    analyzeProfileSchema(snapshot(example, template))
      .issues.filter((issue) => issue.code === "sensitive_exposed")
      .map((issue) => issue.message);

  it("flags a client-prefixed app key built from a sensitive shared key", () => {
    const [message] = exposed("VITE_SECRET={{API_SECRET}}\n");
    expect(message).toMatch(
      /^VITE_SECRET holds a secret but it is built from @sensitive API_SECRET and its VITE_ prefix exposes it to client code; rename it without the VITE_ prefix/,
    );
    expect(exposed("VITE_TOKEN=Bearer {{API_SECRET}}\n")).toHaveLength(1);
    expect(exposed("VITE_SECRET=\n", "VITE_SECRET={{API_SECRET}}\n")).toHaveLength(1);
    expect(exposed("# @buildtime\nSECRET={{API_SECRET}}\n")[0]).toContain("@buildtime");
  });

  it("accepts public values, server-only keys and an explicit decision", () => {
    expect(exposed("VITE_URL={{PUBLIC_URL}}\nSECRET={{API_SECRET}}\n")).toEqual([]);
    expect(exposed("# @public\nVITE_SECRET={{API_SECRET}}\n")).toEqual([]);
    expect(exposed("# @sensitive\nVITE_SECRET={{API_SECRET}}\n")[0]).toMatch(
      /^VITE_SECRET is @sensitive but its VITE_ prefix/,
    );
  });
});

describe("analyzeSchema", () => {
  it("rejects exposed secrets, suggests renaming and warns against dropping @sensitive", () => {
    const issues = check(
      [
        "# @sensitive",
        "PUBLIC_API_TOKEN=",
        "# @sensitive @buildtime",
        "SENTRY_AUTH_TOKEN=",
        "# @public",
        "VITE_PUBLISHABLE_KEY=",
        "# @sensitive",
        "API_TOKEN=",
      ].join("\n"),
      null,
    );
    expect(codes(issues)).toEqual([
      "sensitive_exposed:PUBLIC_API_TOKEN",
      "sensitive_exposed:SENTRY_AUTH_TOKEN",
    ]);
    expect(issues.every((issue) => issue.severity === "error")).toBe(true);
    expect(issues[0]!.message).toBe(
      "PUBLIC_API_TOKEN is @sensitive but its PUBLIC_ prefix exposes it to client code; " +
        "rename it without the PUBLIC_ prefix and update its uses. " +
        "Do not remove @sensitive to silence this; rotate the value if it has already been in a build or bundle",
    );
    expect(issues[1]!.message).toContain("remove @buildtime and read it when the app runs");
    for (const issue of issues) {
      expect(issue.message).not.toMatch(/mark it @public/);
      expect(issue.refs![1]).toContain("Do not remove @sensitive");
    }
  });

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
    ["@type=string(maxLength=3)", "too-long-private", "at most 3 characters"],
    ["@type=string(endsWith=.test)", "private.example", 'must end with ".test"'],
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
    const [broken] = check("# @type=\nA=\n", "A=x\n");
    expect(broken).toMatchObject({ code: "invalid_schema", severity: "warning" });
    expect(broken!.message).toBe(
      ".env.example: line 1, column 9: missing value for @type; those decorators are skipped",
    );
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
  const found = (issues: ReturnType<typeof analyzeProfileSchema>["issues"]) =>
    issues.map((i) => `${i.file}:${i.code}:${i.key ?? ""}`);

  it("checks rendered and app-only values against the consumer schema", () => {
    expect(
      analyzeProfileSchema(snap("HOST_URL=https://{{HOST_IP}}/api\nFORMAT=json\n")).issues,
    ).toEqual([]);
    const { issues } = analyzeProfileSchema(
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
    expect(found(analyzeProfileSchema(snap("FORMAT=json\n")).issues)).toEqual([
      "apps/api/.envmng.local:required_empty:HOST_URL",
    ]);
    expect(found(analyzeProfileSchema(snap("HOST_URL=https://{{MISSING}}\n")).issues)).toEqual([]);
  });

  it("skips consumer values without a template or central profile", () => {
    expect(analyzeProfileSchema(snap(null)).issues).toEqual([]);
    expect(analyzeProfileSchema(snap("FORMAT=yaml\n", null)).issues).toEqual([]);
  });
});

describe("unknown types", () => {
  it("warns about unknown names with a suggestion and accepts varlock types", () => {
    const issues = check(
      "# @type=prot\nA=\n# @type=uuid\nB=\n# @type=toString\nC=\n",
      "A=1\nB=x\nC=x\n",
    );
    expect(issues.map((i) => i.message)).toEqual([
      ".env.example: unknown @type prot; did you mean port? (A); type check skipped",
      ".env.example: unknown @type toString; did you mean string? (C); type check skipped",
    ]);
    expect(issues.every((i) => i.code === "invalid_schema" && i.severity === "warning")).toBe(true);
  });

  it("warns even without values", () => {
    expect(codes(check("# @type=emial\nA=\n", null))).toEqual(["invalid_schema:A"]);
  });
});

describe("one finding per empty required value", () => {
  const profile = (
    rootExampleText: string,
    exampleText: string,
    centralText = "TOKEN=\nHOST=\n",
  ) => ({
    name: "local",
    profileFile: ".envmng.local",
    rootExampleText,
    centralText,
    apps: [{ relPath: "web", exampleText, templateText: exampleText }],
  });

  it("reports a required central key at the root, not again in apps built from it", () => {
    const report = analyzeProfile(
      profile(
        "# @required\nTOKEN=\n",
        "# @required\nAUTH=Bearer {{TOKEN}}\n# @required\nT={{TOKEN}}\n",
      ),
    );
    expect(report.issues.map((i) => `${i.file}:${i.code}:${i.key}`)).toEqual([
      ".envmng.local:required_empty:TOKEN",
    ]);
  });

  it("replaces empty_value with the app finding when only the app requires the value", () => {
    const report = analyzeProfile(
      profile("TOKEN=\nHOST=\n", "# @required\nT={{TOKEN}}\nH={{HOST}}\n"),
    );
    expect(report.issues.map((i) => `${i.file}:${i.code}:${i.key}`)).toEqual([
      ".envmng.local:empty_value:HOST",
      "web/.envmng.local:required_empty:T",
    ]);
  });
});

describe("findings with control characters in the schema", () => {
  it("never contain raw control characters", () => {
    const esc = "\u001b";
    const issues = check(
      [
        `# @type=prot${esc}[2J`,
        "A=",
        `# @type=string(startsWith="sk${esc}[31m")`,
        "B=",
        `# @type=enum(x${esc}[0m)`,
        "C=",
        `# @deprecated="use ${esc}]52;c;Zm9v${esc}\\\\"`,
        "D=",
        "",
      ].join("\n"),
      "A=1\nB=nope\nC=y\nD=1\n",
      ["D"],
    );
    expect(issues.map((issue) => issue.code)).toEqual([
      "invalid_schema",
      "invalid_type",
      "invalid_type",
      "deprecated_key",
    ]);
    for (const issue of issues)
      for (const text of [issue.message, ...(issue.refs ?? [])]) expect(printable(text)).toBe(text);
  });
});
