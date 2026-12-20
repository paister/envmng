import { describe, expect, it } from "vite-plus/test";
import { isDecoratorComment, MAX_DEPTH, parseDecoratorLine } from "./decorators.ts";

const ok = (text: string) => {
  const result = parseDecoratorLine(text);
  expect(result.error).toBeNull();
  return result.decorators;
};
const fail = (text: string) => {
  const result = parseDecoratorLine(text);
  expect(result.decorators).toEqual([]);
  return result.error!;
};

describe("parseDecoratorLine", () => {
  it("reads flags, values and several decorators per line", () => {
    expect(ok(" @required @sensitive=false @example=3000 @label=hello")).toEqual([
      { name: "required", value: true, bare: false },
      { name: "sensitive", value: false, bare: false },
      { name: "example", value: 3000, bare: false },
      { name: "label", value: "hello", bare: false },
    ]);
  });

  it("coerces unquoted text and keeps quoted text as strings", () => {
    expect(ok("@a=true @b=-1.5 @c=\"true\" @d='42' @e=`x y` @f=1.2.3").map((d) => d.value)).toEqual(
      [true, -1.5, "true", "42", "x y", "1.2.3"],
    );
  });

  it("decodes escapes inside quotes", () => {
    expect(
      ok(String.raw`@a="say \"hi\"\n" @b='it\'s' @c="back\\slash"`).map((d) => d.value),
    ).toEqual(['say "hi"\n', "it's", "back\\slash"]);
  });

  it("reads function calls with positional arguments and options", () => {
    expect(ok('@type=string(startsWith="sk_", minLength=5)')).toEqual([
      {
        name: "type",
        value: {
          type: "call",
          name: "string",
          args: [],
          options: { startsWith: "sk_", minLength: 5 },
        },
        bare: false,
      },
    ]);
    expect(ok("@type=enum(dev, prod , test)")[0]!.value).toEqual({
      type: "call",
      name: "enum",
      args: ["dev", "prod", "test"],
      options: {},
    });
    expect(ok("@type=url()")[0]!.value).toEqual({
      type: "call",
      name: "url",
      args: [],
      options: {},
    });
  });

  it("keeps spaces and symbols in unquoted call arguments", () => {
    expect(
      ok("@type=string(matches=^[0-9]+$) @docs(Stripe keys, https://example.test/a?b=c)"),
    ).toEqual([
      {
        name: "type",
        value: { type: "call", name: "string", args: [], options: { matches: "^[0-9]+$" } },
        bare: false,
      },
      {
        name: "docs",
        value: {
          type: "call",
          name: "docs",
          args: ["Stripe keys", "https://example.test/a?b=c"],
          options: {},
        },
        bare: true,
      },
    ]);
  });

  it("reads nested calls and arrays", () => {
    expect(
      ok("@required=forEnv(prod) @type=array(enum(a, b), separator=';') @tags=[a, 'b c', 3]").map(
        (d) => d.value,
      ),
    ).toEqual([
      { type: "call", name: "forEnv", args: ["prod"], options: {} },
      {
        type: "call",
        name: "array",
        args: [{ type: "call", name: "enum", args: ["a", "b"], options: {} }],
        options: { separator: ";" },
      },
      ["a", "b c", 3],
    ]);
    expect(ok("@x=[]")[0]!.value).toEqual([]);
  });

  it("ignores a trailing comment", () => {
    expect(ok("@required # explained elsewhere")).toEqual([
      { name: "required", value: true, bare: false },
    ]);
    expect(ok("@required#note").map((d) => d.name)).toEqual(["required"]);
  });

  it.each([
    ["note @required", 1, 'decorator comments start with "@"'],
    ["@", 2, "expected a name starting with a letter"],
    ["@1st", 2, "expected a name starting with a letter"],
    ["@Required!", 2, "invalid character in decorator name @Required"],
    ["@required stray", 11, 'unexpected text; decorators start with "@"'],
    ["@required@sensitive", 2, "invalid character in decorator name @required"],
    ["@type=", 7, "missing value for @type"],
    ["@type= url", 7, "missing value for @type"],
    ['@example="open', 10, 'unterminated " string'],
    ["@type=string(minLength=5", 25, "unterminated call to string"],
    ["@type=enum(a b c d", 19, "unterminated call to enum"],
    ["@type=string(a=1, a=2)", 21, "duplicate option a"],
    ["@x=[a, b", 9, 'expected "]"'],
    ['@a="x"@b', 7, "expected a space between decorators"],
    ["@type=enum(a,,b)", 14, "expected a value"],
  ])("reports %j at column %i", (text, column, message) => {
    expect(fail(text)).toEqual({ column, message });
  });
});

describe("isDecoratorComment", () => {
  it("checks the first character after spaces", () => {
    expect(isDecoratorComment("  @required")).toBe(true);
    expect(isDecoratorComment(" note @required")).toBe(false);
    expect(isDecoratorComment("")).toBe(false);
  });
});

describe("hostile input", () => {
  const nested = (depth: number) => `@x=${"[".repeat(depth)}1${"]".repeat(depth)}`;

  it(`reads arrays and calls nested ${MAX_DEPTH} levels deep`, () => {
    expect(parseDecoratorLine(nested(MAX_DEPTH)).error).toBeNull();
    expect(
      parseDecoratorLine(`@x=${"f(".repeat(MAX_DEPTH)}1${")".repeat(MAX_DEPTH)}`).error,
    ).toBeNull();
  });

  it("reports deeper nesting instead of overflowing the stack", () => {
    const message = `values are nested more than ${MAX_DEPTH} levels deep`;
    expect(parseDecoratorLine(nested(MAX_DEPTH + 1)).error).toEqual({
      column: MAX_DEPTH + 4,
      message,
    });
    expect(parseDecoratorLine(`@x=${"[".repeat(100_000)}`).error?.message).toBe(message);
    expect(parseDecoratorLine(`@x=${"f(".repeat(100_000)}`).error?.message).toBe(message);
  });

  it("keeps option names as own properties and never changes the prototype", () => {
    const [decorator] = ok("@type=number(constructor=1, toString=2, __proto__=3)");
    const call = decorator!.value as { options: object; args: unknown[] };
    expect(Object.getPrototypeOf(call.options)).toBe(Object.prototype);
    expect(Object.keys(call.options)).toEqual(["constructor", "toString"]);
    expect(call.args).toEqual(["__proto__=3"]);
  });

  it("reads a line with many options in linear time", () => {
    const options = Array.from({ length: 20_000 }, (_, i) => `o${i}=${i}`).join(", ");
    const started = performance.now();
    expect(parseDecoratorLine(`@type=string(${options})`).error).toBeNull();
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
