import { describe, expect, it } from "vite-plus/test";
import { parseEnvSchema } from "../core/schema.ts";
import { inferSchema, inferType } from "./infer.ts";

describe("inferType", () => {
  it.each([
    ["FLAG", ["true", "FALSE"], "boolean"],
    ["PORT", ["3000", "8080"], "port"],
    ["TIMEOUT", ["30", "2.5", "-1"], "number"],
    ["DATABASE_URL", ["postgres://localhost/app", "https://example.test"], "url"],
    ["ADMIN_EMAIL", ["ops@example.test"], "email"],
    ["PORT", ["70000"], "number"],
  ])("infers %s as %s", (key, values, type) => {
    expect(inferType(key, values)).toBe(type);
  });

  it.each([
    ["ZIP", ["01234"]],
    ["MIXED", ["true", "3"]],
    ["HOST", ["localhost"]],
    ["NAME", []],
  ])("leaves %s untyped when values disagree or are unclear", (key, values) => {
    expect(inferType(key, values)).toBeNull();
  });
});

describe("inferSchema", () => {
  const profiles = [
    new Map([
      ["API_TOKEN", "t-1"],
      ["DB", "postgres://user:pw@db/app"],
      ["PORT", "3000"],
      ["NOTE", ""],
    ]),
    new Map([
      ["API_TOKEN", "t-2"],
      ["DB", "postgres://user:pw@db/other"],
      ["PORT", "4000"],
    ]),
  ];
  const keys = ["API_TOKEN", "DB", "PORT", "NOTE"];

  it("suggests required, sensitive and type rules from every profile", () => {
    expect(inferSchema({ schema: parseEnvSchema(""), keys, profiles })).toEqual([
      { key: "API_TOKEN", decorators: ["@required", "@sensitive"] },
      { key: "DB", decorators: ["@required", "@sensitive", "@type=url"] },
      { key: "PORT", decorators: ["@required", "@type=port"] },
    ]);
  });

  it("keeps decorator kinds the schema already has and follows header defaults", () => {
    const schema = parseEnvSchema(
      "# @defaultRequired @defaultSensitive\n# ---\n\n# @optional @type=string\nPORT=\nNOTE=\n",
    );
    expect(inferSchema({ schema, keys: ["PORT", "NOTE"], profiles })).toEqual([
      { key: "PORT", decorators: ["@public"] },
      { key: "NOTE", decorators: ["@optional", "@public"] },
    ]);
  });

  it("marks keys that carry a sensitive central value", () => {
    expect(
      inferSchema({
        schema: parseEnvSchema(""),
        keys: ["COOKIE"],
        profiles: [],
        sensitiveKeys: new Set(["COOKIE"]),
      }),
    ).toEqual([{ key: "COOKIE", decorators: ["@sensitive"] }]);
  });

  it("only suggests name-based rules without profiles", () => {
    expect(inferSchema({ schema: parseEnvSchema(""), keys, profiles: [] })).toEqual([
      { key: "API_TOKEN", decorators: ["@sensitive"] },
    ]);
  });
});
