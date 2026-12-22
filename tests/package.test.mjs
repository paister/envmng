import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

const run = (label, command, args, cwd, env, timeout = 15_000) => {
  // Windows supplies npm and package binaries as batch shims.
  if (process.platform === "win32" && command === "npm") {
    args = [join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), ...args];
    command = process.execPath;
  } else if (process.platform === "win32" && command !== process.execPath) {
    args = ["/d", "/c", "node_modules\\.bin\\envmng.cmd", ...args];
    command = "cmd.exe";
  }
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout,
    maxBuffer: 4 * 1024 * 1024,
  });
  // npm output can contain registry credentials; report process metadata instead.
  assert.ok(
    !result.error && result.status === 0,
    `${label} failed (exit=${result.status}, signal=${result.signal ?? "none"}, error=${result.error?.code ?? "none"}, timeout=${timeout}ms); subprocess output omitted to protect credentials.`,
  );
  return result.stdout;
};

// The caller builds first; pack must not invoke prepack or test hooks recursively.
test(
  "the real npm tarball installs and exposes a working CLI and library",
  { timeout: 300_000 },
  (t) => {
    const temp = mkdtempSync(join(tmpdir(), "envmng-package-"));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    const consumer = join(temp, "consumer");
    const cache = join(temp, "npm-cache");
    mkdirSync(consumer);
    const env = { ...process.env };
    // Test normal Node resolution, without inherited preload hooks or fallback paths.
    delete env.NODE_OPTIONS;
    delete env.NODE_PATH;
    // Nested npm must not inherit publish/lifecycle config (e.g. npm_config_dry_run
    // from `npm publish --dry-run` makes `npm pack` report a tarball it never writes).
    for (const key of Object.keys(env)) {
      if (/^npm_/i.test(key)) delete env[key];
    }

    const packOutput = run(
      "npm pack",
      "npm",
      ["pack", "--ignore-scripts", "--json", "--pack-destination", temp, "--cache", cache],
      projectRoot,
      env,
      60_000,
    );
    let packages;
    try {
      packages = JSON.parse(packOutput);
    } catch {
      assert.fail("npm pack did not return valid JSON (output omitted to protect credentials)");
    }
    assert.equal(packages.length, 1, "npm pack must produce exactly one package");
    const packed = packages[0];
    assert.equal(packed.name, "envmng");
    assert.ok(packed.filename && !/[\\/]/.test(packed.filename), "expected a tarball filename");
    const files = new Map(packed.files.map((file) => [file.path, file]));
    for (const path of [
      "package.json",
      "README.md",
      "dist/envmng.mjs",
      "dist/index.mjs",
      "dist/index.d.mts",
      "dist/runtime.mjs",
      "dist/runtime.d.mts",
      "dist/runtime-node.mjs",
      "dist/runtime-node.d.mts",
      "skills/envmng-integrate/SKILL.md",
      "docs/typed-env.md",
    ]) {
      assert.ok(files.has(path), `tarball is missing ${path}`);
    }
    assert.ok(
      [...files.keys()].some((path) => /^docs\/.+\.md$/.test(path)),
      "tarball must include documentation",
    );
    if (process.platform !== "win32")
      assert.equal(
        files.get("dist/envmng.mjs").mode & 0o111,
        0o111,
        "packed CLI must be executable",
      );
    for (const path of files.keys()) {
      const segments = path.split("/");
      assert.ok(
        !segments.some((segment) => ["src", "tests", "node_modules"].includes(segment)),
        `tarball includes a development-only path: ${path}`,
      );
      assert.ok(
        !segments.some(
          (segment) =>
            /^\.env(?:\.|$)/i.test(segment) ||
            /\.env$/i.test(segment) ||
            [".npmrc", ".netrc"].includes(segment),
        ),
        `tarball includes an environment or credentials file: ${path}`,
      );
    }

    writeFileSync(
      join(consumer, "package.json"),
      JSON.stringify({ name: "envmng-package-consumer", private: true }),
    );
    run(
      "install packed envmng into the consumer repository",
      "npm",
      [
        "install",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--package-lock=false",
        "--cache",
        cache,
        join(temp, packed.filename),
      ],
      consumer,
      env,
      120_000,
    );

    const bin = join(consumer, "node_modules", ".bin", "envmng");
    assert.match(run("installed CLI --help", bin, ["--help"], consumer, env), /envmng <command>/);
    writeFileSync(join(consumer, "pnpm-workspace.yaml"), "packages: []\n");
    writeFileSync(join(consumer, ".env.example"), "PACKAGE_TEST_VALUE=sample\n");
    run("installed CLI create local", bin, ["create", "local"], consumer, env);
    assert.equal(
      readFileSync(join(consumer, ".envmng.local"), "utf8"),
      "PACKAGE_TEST_VALUE=sample\n",
    );
    const report = JSON.parse(
      run("installed CLI inspect", bin, ["inspect", "PACKAGE_TEST_VALUE", "--json"], consumer, env),
    );
    assert.deepEqual(report.profiles, [{ profile: "local", state: "set" }]);
    const matrix = JSON.parse(
      run("installed CLI matrix", bin, ["matrix", "--profiles", "--json"], consumer, env),
    );
    assert.deepEqual(matrix.rows, [{ key: "PACKAGE_TEST_VALUE", cells: ["set"] }]);
    run("installed CLI set local", bin, ["set", "local"], consumer, env);
    assert.equal(run("installed CLI current", bin, ["current"], consumer, env).trim(), "local");
    const inventory = JSON.parse(run("installed CLI list", bin, ["list", "--json"], consumer, env));
    assert.equal(inventory.active, "local");
    assert.match(readFileSync(join(consumer, ".env"), "utf8"), /^PACKAGE_TEST_VALUE=sample$/m);

    // Typed env: generate env.ts with the installed CLI and run it against envmng/runtime.
    writeFileSync(
      join(consumer, ".env.example"),
      "# @generateTypes(lang=ts, path=env.ts)\n# ---\n\nPACKAGE_TEST_VALUE=sample\n" +
        "# @type=port @default=3000\nPACKAGE_TEST_PORT=\n",
    );
    run(
      "installed CLI check --fix generates env.ts",
      bin,
      ["check", "local", "--fix"],
      consumer,
      env,
    );
    assert.match(readFileSync(join(consumer, "env.ts"), "utf8"), /^\/\/ @generated by envmng/);
    writeFileSync(
      join(consumer, "main.ts"),
      'import { env } from "./env.ts";\nconsole.log(JSON.stringify(env));\n',
    );
    assert.equal(
      run(
        "run generated env.ts with the installed runtime",
        process.execPath,
        ["--experimental-strip-types", "--no-warnings", "main.ts"],
        consumer,
        env,
      ).trim(),
      '{"PACKAGE_TEST_VALUE":"sample","PACKAGE_TEST_PORT":3000}',
    );

    run(
      "import and exercise public library exports from the installed package",
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict";
      const { renderTemplate, parseEnvFile } = await import("envmng");
      const values = parseEnvFile("PACKAGE_TEST_VALUE=sample\\n");
      assert.ok(values instanceof Map);
      assert.equal(values.get("PACKAGE_TEST_VALUE"), "sample");
      assert.deepEqual(renderTemplate("VALUE={{PACKAGE_TEST_VALUE}}\\n", values), {
        text: "VALUE=sample\\n",
        missing: [],
      });
      assert.deepEqual(renderTemplate("{{MISSING}}", values), { text: "", missing: ["MISSING"] });
      const { createEnv } = await import("envmng/runtime");
      assert.deepEqual({ ...createEnv({ A: { type: { name: "boolean" } } }, { A: "on" }) }, { A: true });
      const { loadDotenv } = await import("envmng/runtime/node");
      assert.equal(loadDotenv({ path: "missing.env" }).loaded, false);
    `,
      ],
      consumer,
      env,
    );
  },
);
