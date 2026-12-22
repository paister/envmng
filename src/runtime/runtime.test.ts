import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { parse as dotenvParse } from "dotenv";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  coerceType,
  createEnv,
  detectPhase,
  EnvValidationError,
  parseDotenv,
  parseEnv,
  validateType,
  type EnvSpec,
} from "./index.ts";
import { loadDotenv } from "./node.ts";

afterEach(() => vi.unstubAllEnvs());

describe("coerceType", () => {
  it.each([
    ["number", "1.5", 1.5],
    ["number", " 42 ", 42],
    ["port", "3000", 3000],
    ["boolean", "TRUE", true],
    ["boolean", "yes", true],
    ["boolean", "On", true],
    ["boolean", "1", true],
    ["boolean", "false", false],
    ["boolean", "0", false],
    ["boolean", "off", false],
    ["url", "https://example.com", "https://example.com"],
    ["uuid", "not-checked", "not-checked"],
    ["string", " keeps spaces ", " keeps spaces "],
  ])("%s %j becomes %j", (name, value, expected) => {
    expect(validateType(value, { name })).toBeNull();
    expect(coerceType(value, { name })).toBe(expected);
  });

  it("splits lists, trims items, drops empty ones and converts each item", () => {
    expect(coerceType("a, b,,c ", { name: "list" })).toEqual(["a", "b", "c"]);
    expect(coerceType("80;443", { name: "list", options: { of: "port", separator: ";" } })).toEqual(
      [80, 443],
    );
    expect(coerceType("", { name: "list" })).toEqual([]);
    expect(Object.isFrozen(coerceType("a", { name: "list" }))).toBe(true);
  });

  it("validates list items and sizes", () => {
    const ports = { name: "list", options: { of: "port" } };
    expect(validateType("80, http", ports)).toBe("item 2 must be a port number");
    expect(validateType("a", { name: "list", options: { minItems: 2 } })).toBe(
      "must have at least 2 items",
    );
    expect(validateType("a,b,c", { name: "list", options: { maxItems: 2 } })).toBe(
      "must have at most 2 items",
    );
    expect(() => validateType("a", { name: "list", options: { of: "enum" } })).toThrow(
      "option of must be one of",
    );
    expect(() => validateType("a", { name: "list", options: { separator: "" } })).toThrow(
      "option separator must be text",
    );
  });
});

const spec: EnvSpec = {
  DATABASE_URL: { type: { name: "url" }, required: true, sensitive: true },
  PORT: { type: { name: "port" }, default: "3000" },
  DEBUG: { type: { name: "boolean" } },
  LOG_LEVEL: { type: { name: "enum", args: ["debug", "info"] }, default: "info" },
  HOSTS: { type: { name: "list" } },
  PUBLIC_URL: { type: { name: "url" }, required: true, phase: "build" },
};

const valid = {
  DATABASE_URL: "postgres://app@localhost/app",
  PORT: "8080",
  DEBUG: "1",
  HOSTS: "a.test, b.test",
  PUBLIC_URL: "https://app.test",
};

describe("createEnv", () => {
  it("returns frozen, converted values with defaults", () => {
    const env = createEnv(spec, { ...valid, PORT: "" }, { phase: "runtime" });
    expect({ ...env }).toEqual({
      DATABASE_URL: "postgres://app@localhost/app",
      PORT: 3000,
      DEBUG: true,
      LOG_LEVEL: "info",
      HOSTS: ["a.test", "b.test"],
      PUBLIC_URL: "https://app.test",
    });
    expect(Object.isFrozen(env)).toBe(true);
  });

  it("leaves optional keys without value undefined", () => {
    const env = createEnv(spec, { ...valid, DEBUG: undefined }, { phase: "runtime" });
    expect(env.DEBUG).toBeUndefined();
  });

  it("lists every problem at once and never the values", () => {
    const secret = "postgres-secret-value";
    let error: unknown;
    try {
      createEnv(spec, { DATABASE_URL: "", PORT: "99999", DEBUG: secret }, { phase: "runtime" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EnvValidationError);
    const { message, issues } = error as EnvValidationError;
    expect(issues.map((issue) => issue.key)).toEqual(["DATABASE_URL", "PORT", "DEBUG"]);
    expect(message).toBe(
      [
        "Invalid environment (3 problems):",
        "  - DATABASE_URL: required but missing or empty",
        "  - PORT: the value is not a valid port: must be at most 65535",
        "  - DEBUG: the value is not a valid boolean: must be true, false, 1, 0, yes, no, on or off",
      ].join("\n"),
    );
    expect(message).not.toContain(secret);
  });

  it("reports an invalid default and a broken type option", () => {
    const { issues } = parseEnv(
      {
        A: { type: { name: "port" }, default: "http" },
        B: { type: { name: "enum" } },
      },
      { B: "x" },
      { phase: "runtime" },
    );
    expect(issues).toEqual([
      { key: "A", message: "the @default is not a valid port: must be a port number" },
      { key: "B", message: "invalid @type: enum needs at least one member" },
    ]);
  });

  it("during the build checks build-time keys and defers missing runtime keys", () => {
    const env = createEnv(spec, { PUBLIC_URL: "https://app.test" }, { phase: "build" });
    expect(env.PUBLIC_URL).toBe("https://app.test");
    expect(env.PORT).toBe(3000);
    expect(() => env.DATABASE_URL).toThrow(
      "DATABASE_URL is a runtime variable and is not set during the build",
    );
    expect(Object.keys(env)).not.toContain("DATABASE_URL");
    expect(() => createEnv(spec, {}, { phase: "build" })).toThrow("PUBLIC_URL: required");
  });

  it("still rejects invalid values of the other phase when they are set", () => {
    expect(() =>
      createEnv(spec, { PUBLIC_URL: "https://app.test", PORT: "x" }, { phase: "build" }),
    ).toThrow("PORT: the value is not a valid port");
  });

  it("at runtime defers missing build-time keys", () => {
    const env = createEnv(spec, { ...valid, PUBLIC_URL: undefined }, { phase: "runtime" });
    expect(() => env.PUBLIC_URL).toThrow("PUBLIC_URL is a build-time variable");
  });

  it("hides sensitive values from JSON and inspection", () => {
    const env = createEnv(spec, valid, { phase: "runtime" });
    expect(JSON.stringify(env)).not.toContain("postgres://");
    expect(JSON.parse(JSON.stringify(env))).toMatchObject({
      DATABASE_URL: "[redacted]",
      PORT: 8080,
    });
    expect(inspect(env)).not.toContain("postgres://");
    expect(inspect(env)).toContain("[redacted]");
    expect(env.DATABASE_URL).toBe("postgres://app@localhost/app");
  });

  it("keeps a key named toJSON readable", () => {
    const env = createEnv<{ toJSON: string }>(
      { toJSON: {} },
      { toJSON: "x" },
      { phase: "runtime" },
    );
    expect(env.toJSON).toBe("x");
  });

  it("converts non-string inputs such as Vite's import.meta.env flags to text", () => {
    expect(createEnv({ A: { type: { name: "boolean" } } }, { A: true }).A).toBe(true);
  });
});

describe("detectPhase", () => {
  it("reads ENVMNG_PHASE first, then Next.js' build phase", () => {
    vi.stubEnv("ENVMNG_PHASE", "");
    vi.stubEnv("NEXT_PHASE", "");
    expect(detectPhase()).toBe("runtime");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(detectPhase()).toBe("build");
    vi.stubEnv("ENVMNG_PHASE", "runtime");
    expect(detectPhase()).toBe("runtime");
    vi.stubEnv("NEXT_PHASE", "");
    vi.stubEnv("ENVMNG_PHASE", "build");
    expect(detectPhase()).toBe("build");
    // Without a phase option, createEnv uses the detected phase.
    const env = createEnv<{ A: string }>({ A: { required: true } }, {});
    expect(() => env.A).toThrow("A is a runtime variable and is not set during the build");
  });

  it("works without process, as in browsers and edge runtimes", () => {
    vi.stubGlobal("process", undefined);
    try {
      expect(detectPhase()).toBe("runtime");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("parseDotenv", () => {
  const samples = [
    "A=1\nB = two words \nexport C=3\n",
    "QUOTED=\"a # not a comment\"\nSINGLE='x\\ny'\nBACK=`b`\n",
    'NL="line1\\nline2\\r"\nRAW=a\\nb\n',
    'MULTI="one\ntwo"\nAFTER=1\n',
    "INLINE=value # comment\nEMPTY=\nHASH=#start\n",
    "DUP=1\nDUP=2\n",
    "COLON: yes\ndotted.key=1\ndash-key=2\n",
    "CRLF=1\r\nNEXT=2\r\n",
    "  SPACED  =  padded  \n# comment\n\nnovalue\n",
    'MIXED="a\'b"\nURL=postgres://u:p@h:5432/db?ssl=true\n',
    'JSON={"a":1}\nEQ=a=b=c\n',
  ];
  it.each(samples)("matches dotenv for %j", (text) => {
    expect({ ...parseDotenv(text) }).toEqual(dotenvParse(text));
  });
});

describe("loadDotenv", () => {
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), "envmng-runtime-"));
    return { dir, [Symbol.dispose]: () => rmSync(dir, { recursive: true, force: true }) };
  };

  it("loads a file without replacing values that are already set", () => {
    using t = temp();
    const path = join(t.dir, ".env");
    writeFileSync(path, "ENVMNG_TEST_A=file\nENVMNG_TEST_B=file\n");
    vi.stubEnv("ENVMNG_TEST_A", "process");
    delete process.env.ENVMNG_TEST_B;
    try {
      expect(loadDotenv({ path })).toEqual({
        path,
        loaded: true,
        keys: ["ENVMNG_TEST_B"],
        generatedFor: null,
      });
      expect(process.env.ENVMNG_TEST_A).toBe("process");
      expect(process.env.ENVMNG_TEST_B).toBe("file");
      loadDotenv({ path, override: true });
      expect(process.env.ENVMNG_TEST_A).toBe("file");
    } finally {
      delete process.env.ENVMNG_TEST_B;
    }
  });

  it("reads .env from the working directory and accepts a missing file", () => {
    using t = temp();
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(t.dir);
    try {
      expect(loadDotenv()).toEqual({
        path: join(t.dir, ".env"),
        loaded: false,
        keys: [],
        generatedFor: null,
      });
    } finally {
      cwd.mockRestore();
    }
  });

  it("warns when the file was generated for another app, without values", () => {
    using t = temp();
    const path = join(t.dir, ".env");
    const header = (source: string) =>
      `# Generated by \`pnpm envmng set local\` from ${source} — do not edit; change the template / central values and re-run.\n\nENVMNG_TEST_C=secret-value\n`;
    const warnings: string[] = [];
    const warn = (message: string) => warnings.push(message);
    try {
      writeFileSync(path, header(".envmng.local"));
      expect(loadDotenv({ path, app: "apps/api", warn }).generatedFor).toBe("");
      expect(warnings).toEqual([
        `envmng: loaded ${path}, which envmng generated for the repository root, but this env belongs to apps/api. Start the app from apps/api or pass the path of its .env.`,
      ]);
      writeFileSync(path, header("apps/web/.envmng.local"));
      loadDotenv({ path, app: "apps/api", warn });
      expect(warnings[1]).toContain("generated for apps/web, but this env belongs to apps/api");
      writeFileSync(path, header("apps/api/.envmng.local"));
      expect(loadDotenv({ path, app: "apps/api", warn }).generatedFor).toBe("apps/api");
      writeFileSync(path, "ENVMNG_TEST_C=hand-written\n");
      expect(loadDotenv({ path, app: "apps/api", warn }).generatedFor).toBeNull();
      expect(warnings).toHaveLength(2);
      expect(warnings.join("")).not.toContain("secret-value");
    } finally {
      delete process.env.ENVMNG_TEST_C;
    }
  });

  it("emits a process warning by default", () => {
    using t = temp();
    const path = join(t.dir, ".env");
    writeFileSync(path, "# Generated by `envmng set local` from .envmng.local — do not edit\n");
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    try {
      loadDotenv({ path, app: "apps/api" });
      expect(emit).toHaveBeenCalledWith(expect.stringContaining("belongs to apps/api"));
    } finally {
      emit.mockRestore();
    }
  });

  it("reports unreadable files without their contents", () => {
    using t = temp();
    expect(() => loadDotenv({ path: t.dir })).toThrow(/^Cannot read .*: EISDIR$/);
  });
});
