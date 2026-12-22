import { describe, expect, it } from "vite-plus/test";
import {
  decoratorKind,
  describeType,
  insertDecorators,
  parseDecoratorText,
  parseEnvSchema,
} from "./schema.ts";
import { printable } from "./printable.ts";

describe("parseEnvSchema", () => {
  it("reads item decorators, descriptions and header defaults", () => {
    const schema = parseEnvSchema(
      [
        "# @defaultRequired @defaultSensitive",
        "# ---",
        "",
        "# Stripe secret key",
        '# @type=string(startsWith="sk_", minLength=5) @docs(https://example.test/keys)',
        "STRIPE_KEY=",
        '# @optional @public @type=enum(dev, prod) @example="dev" @deprecated="use APP_MODE"',
        "MODE=dev",
        "PLAIN=",
      ].join("\n"),
    );
    expect(schema.errors).toEqual([]);
    expect(schema.items.get("STRIPE_KEY")).toEqual({
      key: "STRIPE_KEY",
      description: "Stripe secret key",
      required: true,
      sensitive: true,
      type: { name: "string", options: { startsWith: "sk_", minLength: 5 }, args: [] },
      example: null,
      docs: ["https://example.test/keys"],
      deprecated: null,
      default: null,
      phase: "runtime",
      decorators: ["type", "docs"],
    });
    expect(schema.items.get("MODE")).toMatchObject({
      required: false,
      sensitive: false,
      type: { name: "enum", options: {}, args: ["dev", "prod"] },
      example: "dev",
      deprecated: "use APP_MODE",
    });
    expect(schema.items.get("PLAIN")).toMatchObject({ required: true, type: null });
  });

  it("reads defaults and the build or runtime phase", () => {
    const schema = parseEnvSchema(
      [
        "# @type=port @default=3000",
        "PORT=",
        "# @default=true",
        "FLAG=",
        '# @default="007"',
        "CODE=",
        "# @buildtime",
        "VITE_URL=",
        "# @buildtime @runtime",
        "BOTH=",
        "# @runtime",
        "LATE=",
        "# @default=[1, 2]",
        "LIST=",
      ].join("\n"),
    );
    const item = (key: string) => schema.items.get(key)!;
    expect(item("PORT")).toMatchObject({ default: "3000", phase: "runtime" });
    expect(item("FLAG").default).toBe("true");
    expect(item("CODE").default).toBe("007");
    expect(item("VITE_URL").phase).toBe("build");
    expect(item("BOTH").phase).toBe("runtime");
    expect(item("LATE").phase).toBe("runtime");
    expect(item("LIST").default).toBeNull();
    expect(decoratorKind("buildtime")).toBe(decoratorKind("runtime"));
  });

  it("keeps undecorated keys optional and accepts envmng placeholders", () => {
    const schema = parseEnvSchema("A={{A}}\nexport B=1\n# @type=port\nC=3000 # note\n");
    expect([...schema.items.keys()]).toEqual(["A", "B", "C"]);
    expect(schema.items.get("A")).toMatchObject({ required: false, sensitive: false });
    expect(schema.items.get("C")?.type).toEqual({ name: "port", options: {}, args: [] });
  });

  it("reads documentation links in every form", () => {
    const schema = parseEnvSchema(
      '# @docs(https://a.test) @docs("Guide", https://b.test) @docsUrl=https://c.test\nA=\n',
    );
    expect(schema.items.get("A")?.docs).toEqual([
      "https://a.test",
      "Guide https://b.test",
      "https://c.test",
    ]);
  });

  it("keeps the first declaration and tolerates unknown decorators", () => {
    const schema = parseEnvSchema("# @required @custom(x)\nA=\n# @optional\nA=\n");
    expect(schema.items.get("A")?.required).toBe(true);
  });

  it("reports a broken decorator line by position and keeps the other rules", () => {
    const schema = parseEnvSchema(
      '# @type=string(startsWith="private-prefix\nA=private-value\n# @required\nB=\n',
    );
    expect(schema.errors).toEqual(['line 1, column 27: unterminated " string']);
    expect(schema.items.get("A")?.decorators).toEqual([]);
    expect(schema.items.get("B")?.required).toBe(true);
  });

  it("is not disturbed by values that other parsers reject", () => {
    const schema = parseEnvSchema('# @required\nA=un"balanced\n# @type=url\nB=\n');
    expect(schema.errors).toEqual([]);
    expect(schema.items.get("B")?.type?.name).toBe("url");
  });

  it("treats a missing file as an empty schema", () => {
    expect(parseEnvSchema(null)).toEqual({
      items: new Map(),
      defaults: { required: false, sensitive: false },
      errors: [],
    });
  });
});

describe("describeType", () => {
  it("formats positional and named arguments", () => {
    expect(describeType({ name: "url", options: {}, args: [] })).toBe("url");
    expect(describeType({ name: "enum", options: {}, args: ["a", "b"] })).toBe("enum(a, b)");
    expect(describeType({ name: "port", options: { min: 1024 }, args: [] })).toBe("port(min=1024)");
  });
});

describe("insertDecorators", () => {
  it("adds a line directly above the first assignment and keeps comments", () => {
    const source = "# Database\n# @sensitive\nDB=\n\nexport PORT=\nPORT=\nOTHER=\n";
    const next = insertDecorators(
      source,
      new Map([
        ["DB", ["@required"]],
        ["PORT", ["@type=port"]],
      ]),
    );
    expect(next).toBe(
      "# Database\n# @sensitive\n# @required\nDB=\n\n# @type=port\nexport PORT=\nPORT=\nOTHER=\n",
    );
    expect(parseEnvSchema(next).items.get("DB")).toMatchObject({
      description: "Database",
      required: true,
      sensitive: true,
    });
  });

  it("preserves CRLF line endings", () => {
    expect(insertDecorators("A=\r\nB=\r\n", new Map([["B", ["@required"]]]))).toBe(
      "A=\r\n# @required\r\nB=\r\n",
    );
  });
});

describe("parseDecoratorText", () => {
  it("reads a decorator list for one key", () => {
    expect(parseDecoratorText(" @required @type=enum(a, b) ")).toMatchObject({
      required: true,
      type: { name: "enum", args: ["a", "b"] },
      decorators: ["required", "type"],
    });
  });

  it.each(["", "required", "note @required", "@required stray", "@type=", "@bad!", "@a\nB=1"])(
    "rejects %j",
    (text) => {
      expect(() => parseDecoratorText(text)).toThrow(/Schema must list decorators/);
    },
  );

  it("groups counterpart decorators into one rule kind", () => {
    expect(decoratorKind("optional")).toBe(decoratorKind("required"));
    expect(decoratorKind("public")).toBe(decoratorKind("sensitive"));
    expect(decoratorKind("type")).toBe("type");
  });
});

describe("schema text with control characters", () => {
  it("escapes them in every field that is printed", () => {
    const esc = "\u001b";
    const schema = parseEnvSchema(
      [
        `# Desc ${esc}]8;;https://evil.test${esc}\\\\link`,
        `# @example="a${esc}[2J" @docs("x${esc}[31m", https://example.test)`,
        `# @docs=https://example.test/${esc}[1m @deprecated="use ${esc}[31mB"`,
        `# @type=enum(a${esc}[0m, b)`,
        "KEY=",
        "",
      ].join("\n"),
    );
    const item = schema.items.get("KEY")!;
    const printed = [
      item.description,
      item.example,
      ...item.docs,
      String(item.deprecated),
      describeType(item.type!),
    ];
    for (const text of printed) expect(printable(text!)).toBe(text);
    expect(item.example).toBe("a\\u001b[2J");
    expect(item.type!.args[0]).toBe(`a${esc}[0m`);
  });

  it("escapes them in error messages", () => {
    const schema = parseEnvSchema(`# @type=string(minLength=5 \u001b[2J\nKEY=\n`);
    expect(printable(schema.errors.join(""))).toBe(schema.errors.join(""));
  });
});
