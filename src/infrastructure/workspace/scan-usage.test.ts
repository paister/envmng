import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  collectUsedEnvKeys,
  extractEnvKeysFromSource,
  gitVisibleFiles,
  listSourceFiles,
} from "./scan-usage.ts";

describe("extractEnvKeysFromSource", () => {
  it("finds process.env dot and bracket access", () => {
    const keys = extractEnvKeysFromSource(`
      const a = process.env.NODE_ENV;
      const b = process.env["DATABASE_URL"];
      const c = process.env['SMTP_HOST'];
    `);
    expect([...keys].sort()).toEqual(["DATABASE_URL", "NODE_ENV", "SMTP_HOST"]);
  });

  it("finds import.meta.env but skips Vite builtins", () => {
    const keys = extractEnvKeysFromSource(`
      const a = import.meta.env.VITE_API_URL;
      const b = import.meta.env.MODE;
      const c = import.meta.env.DEV;
    `);
    expect([...keys]).toEqual(["VITE_API_URL"]);
  });

  it.each(["MODE", "DEV", "PROD", "SSR", "BASE_URL"])(
    "only excludes Vite builtin %s from import.meta.env",
    (key) => {
      for (const access of [`.${key}`, `["${key}"]`, `['${key}']`]) {
        expect([...extractEnvKeysFromSource(`process.env${access};`)]).toEqual([key]);
        expect([...extractEnvKeysFromSource(`import.meta.env${access};`)]).toEqual([]);
      }
    },
  );

  it("ignores dynamic access", () => {
    const keys = extractEnvKeysFromSource(`const x = process.env[name];`);
    expect(keys.size).toBe(0);
  });
});

describe("collectUsedEnvKeys", () => {
  it("skips tests/ by default but includes them with includeTests", () => {
    const root = mkdtempSync(join(tmpdir(), "envmng-scan-"));
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "src/index.ts"), `process.env.RUNTIME_KEY;\n`);
    writeFileSync(join(root, "tests/setup.ts"), `process.env.TEST_ONLY_KEY;\n`);

    const runtime = collectUsedEnvKeys(root);
    expect([...runtime.keys].sort()).toEqual(["RUNTIME_KEY"]);

    const withTests = collectUsedEnvKeys(root, { includeTests: true });
    expect([...withTests.keys].sort()).toEqual(["RUNTIME_KEY", "TEST_ONLY_KEY"]);
  });
});

describe("source positions", () => {
  it("reports repeated accesses in order with one-based positions across CRLF", () => {
    const hits: [string, number, number][] = [];
    const text = 'import.meta.env.DEV\r\n  process.env["A"]; process.env.A\r\nimport.meta.env.B';
    const keys = extractEnvKeysFromSource(text, (key, line, column) =>
      hits.push([key, line, column]),
    );
    expect([...keys]).toEqual(["A", "B"]);
    expect(hits).toEqual([
      ["A", 2, 3],
      ["A", 2, 21],
      ["B", 3, 1],
    ]);
  });
});

describe("build output and ignored files", () => {
  const write = (root: string, file: string, key: string) => {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), `process.env.${key};\n`);
  };
  const app = () => {
    const root = mkdtempSync(join(tmpdir(), "envmng-scan-"));
    write(root, "src/index.ts", "APP_KEY");
    write(root, ".mastra/output/index.mjs", "MASTRA_BUILD_SKIP_INSTALL");
    write(root, ".svelte-kit/output/server.js", "SVELTE_KEY");
    write(root, "generated/client.ts", "GENERATED_KEY");
    write(root, "scripts/seed.ts", "SEED_KEY");
    writeFileSync(join(root, ".gitignore"), "generated/\n");
    return root;
  };
  const used = (root: string) => [...collectUsedEnvKeys(root).keys].sort();

  it("skips known build and cache dirs such as .mastra outside Git", () => {
    const root = app();
    expect(gitVisibleFiles(root)).toBeNull();
    expect(used(root)).toEqual(["APP_KEY", "GENERATED_KEY", "SEED_KEY"]);
  });

  it("skips untracked files that Git ignores, but keeps other untracked sources", () => {
    const root = app();
    const git = (...args: string[]) => {
      const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
    };
    git("init", "-q");
    git("add", "src/index.ts", ".gitignore");
    expect(used(root)).toEqual(["APP_KEY", "SEED_KEY"]);

    // A consumer in a subdirectory sees the rules of the whole repository.
    expect(listSourceFiles(join(root, "src"))).toEqual([join(root, "src", "index.ts")]);
    writeFileSync(join(root, ".gitignore"), "generated/\nscripts/\n");
    expect(used(root)).toEqual(["APP_KEY"]);
  });

  it("scans tracked files even when an ignore rule matches, except build dirs and tests", () => {
    const root = app();
    write(root, "dist/index.js", "DIST_KEY");
    write(root, "tests/app.test.ts", "TEST_KEY");
    spawnSync("git", ["init", "-q"], { cwd: root });
    spawnSync("git", ["add", "-f", "."], { cwd: root });
    expect(used(root)).toEqual(["APP_KEY", "GENERATED_KEY", "SEED_KEY"]);
    expect([...collectUsedEnvKeys(root, { includeTests: true }).keys].sort()).toEqual([
      "APP_KEY",
      "GENERATED_KEY",
      "SEED_KEY",
      "TEST_KEY",
    ]);
  });
});
