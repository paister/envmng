import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  statSync,
  symlinkSync,
  utimesSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const cli = fileURLToPath(new URL(`../${packageJson.bin.envmng}`, import.meta.url));

const run = (cwd, ...args) => {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  return result.stdout;
};

const fixture = (t, parent = tmpdir()) => {
  const root = mkdtempSync(join(realpathSync(parent), "envmng-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

test("the packaged binary has a Node shebang and provides help outside its checkout", (t) => {
  assert.ok(readFileSync(cli, "utf8").startsWith("#!/usr/bin/env node\n"));
  assert.match(run(fixture(t), "--help"), /envmng <command>/);
});

test("creates profiles in the working directory when no root marker exists", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, ".env.example"), "CLI_TEST_VALUE=sample\n");

  run(root, "create", "local");

  assert.equal(readFileSync(join(root, ".envmng.local"), "utf8"), "CLI_TEST_VALUE=sample\n");
});

test("add prod declares an empty example key without activating or exposing its value", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, ".env.example"), "PORT=3000\n");
  writeFileSync(join(root, ".env"), "PORT=3000\n");
  writeFileSync(join(root, ".envmng"), "ENV=local\n");

  const output = run(root, "add", "prod", "--key", "API_TOKEN", "--value", "fake-cli-secret");

  assert.equal(readFileSync(join(root, ".env.example"), "utf8"), "PORT=3000\n\nAPI_TOKEN=\n");
  assert.equal(readFileSync(join(root, ".envmng.prod"), "utf8"), "API_TOKEN=fake-cli-secret\n");
  assert.equal(readFileSync(join(root, ".env"), "utf8"), "PORT=3000\n");
  assert.equal(readFileSync(join(root, ".envmng"), "utf8"), "ENV=local\n");
  assert.doesNotMatch(output, /fake-cli-secret/);
  assert.match(output, /envmng check prod && envmng set prod/);
});

for (const marker of ["pnpm-workspace.yaml", "turbo.json"]) {
  test(`finds the target repository from a nested working directory using ${marker}`, (t) => {
    const root = fixture(t);
    const consumer = join(root, "apps", "api");
    mkdirSync(consumer, { recursive: true });
    writeFileSync(join(root, marker), marker.endsWith(".json") ? "{}\n" : "packages: []\n");
    writeFileSync(join(root, ".env.example"), "CLI_TEST_VALUE=sample\n");
    writeFileSync(join(consumer, ".env.example"), "CLI_TEST_VALUE={{CLI_TEST_VALUE}}\n");

    run(consumer, "create", "local");
    run(consumer, "set", "local");

    assert.equal(readFileSync(join(root, ".envmng.local"), "utf8"), "CLI_TEST_VALUE=sample\n");
    assert.match(readFileSync(join(root, ".env"), "utf8"), /^CLI_TEST_VALUE=sample$/m);
    assert.match(readFileSync(join(consumer, ".env"), "utf8"), /^CLI_TEST_VALUE=sample$/m);
  });
}

test("status and active diff inspect generated files without updating them", (t) => {
  const root = fixture(t);
  const app = join(root, "web");
  mkdirSync(app);
  writeFileSync(join(app, ".env.example"), "URL={{HOST}}");
  writeFileSync(join(app, ".envmng.local"), "URL={{HOST}}");
  writeFileSync(join(root, ".envmng.local"), "HOST=private-host");
  run(root, "set", "local");
  assert.match(run(root, "status"), /web\/.env  up to date/);
  assert.match(run(root, "diff", "--active"), /No differences/);
  writeFileSync(join(root, ".envmng.local"), "HOST=updated-host");
  assert.match(run(root, "status"), /web\/.env  outdated/);
  const diff = run(root, "diff", "--active");
  assert.match(diff, /~ HOST[\s\S]*web\/.env\s+~ URL/);
  assert.doesNotMatch(diff, /private-host|updated-host/);
  assert.match(readFileSync(join(app, ".env"), "utf8"), /private-host/);
  rmSync(join(root, ".env"));
  rmSync(join(app, ".envmng.local"));
  assert.match(run(root, "status"), /missing .env[\s\S]*missing template/);
  assert.match(run(root, "diff", "--active"), /missing template/);
});

test("profile diff compares rendered values and only reveals values on request", (t) => {
  const root = fixture(t);
  mkdirSync(join(root, "api"));
  writeFileSync(join(root, "api/.env.example"), "");
  writeFileSync(join(root, "api/.envmng.local"), "URL={{HOST}}");
  writeFileSync(join(root, "api/.envmng.prod"), "URL={{HOST}}");
  writeFileSync(join(root, ".envmng.local"), "HOST=private-host\nOLD=\nSAME='value'");
  writeFileSync(join(root, ".envmng.prod"), "HOST=new-host\nNEW=\nSAME=value");
  const diff = run(root, "diff", "local", "prod");
  assert.match(diff, /~ HOST\s+\+ NEW\s+- OLD\s+api\/.env\s+~ URL/);
  assert.doesNotMatch(diff, /private-host|new-host|SAME/);
  assert.match(run(root, "diff", "local", "prod", "--show-values"), /"private-host" -> "new-host"/);
});

test("inspection rejects missing state, invalid profiles and ambiguous arguments", (t) => {
  const root = fixture(t);
  for (const args of [
    ["status"],
    ["diff", "--active"],
    ["diff", "local"],
    ["diff", "local", "--active"],
    ["diff", "../invalid", "prod"],
  ]) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No active profile|Use envmng diff|Invalid env name/);
  }
});

const executeCli = (cwd, args, expected = 0) => {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10000,
    env: { ...process.env, ENVMNG_INHERITED: "parent" },
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stdout + result.stderr);
  return result;
};

const workspace = (t) => {
  const root = fixture(t);
  const app = join(root, "web");
  mkdirSync(app);
  writeFileSync(join(root, "turbo.json"), "{}");
  writeFileSync(join(app, ".env.example"), "URL={{HOST}}");
  writeFileSync(join(app, ".envmng.local"), "URL={{HOST}}\nLITERAL=ok");
  writeFileSync(
    join(root, ".envmng.local"),
    'HOST="private host"\nENVMNG_INHERITED=profile\nPRIVATE_TEST_KEY=private-token',
  );
  return { root, app };
};

test("run passes literal arguments, respects inherited values and propagates exit status", (t) => {
  const { root, app } = workspace(t);
  const args = ["001", "two words", "$HOME", ";", "--", "--help", ""];
  const script =
    "console.log(JSON.stringify([process.cwd(),process.env.HOST,process.env.ENVMNG_INHERITED,...process.argv.slice(1)]));process.exitCode=23";
  for (const override of [false, true]) {
    const { stdout, stderr } = executeCli(
      app,
      [
        "run",
        "local",
        ...(override ? ["--override"] : []),
        "--",
        process.execPath,
        "-e",
        script,
        "--",
        ...args,
      ],
      23,
    );
    assert.deepEqual(JSON.parse(stdout), [
      root,
      "private host",
      override ? "profile" : "parent",
      ...args,
    ]);
    assert.equal(stderr, "");
  }
  assert.equal(existsSync(join(root, ".env")), false);
  assert.equal(existsSync(join(root, ".envmng")), false);
});

test("run --app scopes the child and leaves generated output and state alone", (t) => {
  const { root, app } = workspace(t);
  writeFileSync(join(root, ".envmng"), "ENV=prod");
  writeFileSync(join(app, ".env"), "URL=old");
  const script =
    "console.log(JSON.stringify([process.cwd(),process.env.URL,process.env.LITERAL,process.env.PRIVATE_TEST_KEY]))";
  const { stdout, stderr } = executeCli(root, [
    "run",
    "local",
    "--app",
    "web",
    "-v",
    "--",
    process.execPath,
    "-e",
    script,
  ]);
  assert.deepEqual(JSON.parse(stdout), [app, "private host", "ok", null]);
  assert.match(stderr, /Variables: 2/);
  assert.doesNotMatch(stderr, /private/);
  assert.equal(readFileSync(join(app, ".env"), "utf8"), "URL=old");
  assert.equal(readFileSync(join(root, ".envmng"), "utf8"), "ENV=prod");
});

test("run rejects invalid targets, missing commands and missing references", (t) => {
  const { root, app } = workspace(t);
  const child = ["--", process.execPath, "-e", "process.exit(42)"];
  const reject = (args, pattern) =>
    assert.match(executeCli(root, ["run", "local", ...args], 1).stderr, pattern);
  reject([], /command/);
  reject(["--", "envmng-does-not-exist"], /ENOENT/);
  for (const path of [".", "..", "unknown"]) reject(["--app", path, ...child], /consumer/);
  const args = ["--app", "web", ...child];
  writeFileSync(join(app, ".envmng.local"), "URL={{MISSING}}");
  reject(args, /unresolved/);
  writeFileSync(join(root, ".envmng.local"), 'MISSING=""');
  reject(["--strict", ...args], /empty referenced/);
  assert.match(executeCli(root, ["run", "local", ...args], 42).stderr, /empty referenced/);
  rmSync(join(app, ".envmng.local"));
  reject(args, /Missing template/);
});

test("prod requires confirmation except for previews and explicit --yes", (t) => {
  const { root } = workspace(t);
  writeFileSync(join(root, ".envmng.prod"), "HOST=prod-secret");
  const child = ["--", process.execPath, "-e", "process.exit(42)"];
  for (const args of [
    ["run", "prod", ...child],
    ["set", "prod"],
  ]) {
    assert.match(executeCli(root, args, 1).stderr, /--yes/);
  }
  executeCli(root, ["run", "prod", "-y", ...child], 42);
  const { stdout, stderr } = executeCli(root, ["set", "prod", "--dry-run"]);
  assert.match(stdout, /1 created.*1 skipped/);
  assert.doesNotMatch(stdout + stderr, /prod-secret/);
  assert.equal(existsSync(join(root, ".env")), false);
  assert.equal(existsSync(join(root, ".envmng")), false);
});

test("strict and preview inspect all targets before writing anything", (t) => {
  const { root, app } = workspace(t);
  run(root, "set", "local");
  const files = [join(root, ".env"), join(app, ".env"), join(root, ".envmng")];
  const snapshot = () => files.map((file) => readFileSync(file, "utf8"));
  const initial = snapshot();
  writeFileSync(join(root, ".envmng.stage"), "HOST=\nTOKEN=hidden-secret");
  writeFileSync(join(app, ".envmng.stage"), "URL={{HOST}}\nX={{UNKNOWN}}");
  for (const flags of [["--strict"], ["--strict", "--dry-run"], ["--dry-run"]]) {
    const { stdout, stderr } = executeCli(
      root,
      ["set", "stage", ...flags],
      flags.includes("--strict") ? 1 : 0,
    );
    assert.match(stderr, /UNKNOWN/);
    assert.match(stderr, /empty referenced values: HOST/);
    assert.doesNotMatch(stdout + stderr, /hidden-secret/);
    assert.deepEqual(snapshot(), initial);
  }
  rmSync(join(app, ".envmng.stage"));
  assert.match(
    executeCli(root, ["set", "stage", "--strict"], 1).stderr,
    /existing .env left untouched/,
  );
  assert.deepEqual(snapshot(), initial);
  assert.match(executeCli(root, ["set", "stage"]).stderr, /missing template/);
  assert.equal(snapshot()[1], initial[1]);
});

test("unchanged files keep their timestamps", (t) => {
  const { root, app } = workspace(t);
  run(root, "set", "local", "--strict");
  const file = join(app, ".env");
  utimesSync(file, 1000, 1000);
  assert.match(run(root, "set", "local", "--dry-run"), /2 unchanged/);
  run(root, "set", "local");
  assert.equal(statSync(file).mtimeMs, 1000000);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(
    `run forwards ${signal} to the child`,
    { skip: process.platform === "win32", timeout: 10000 },
    async (t) => {
      const { root } = workspace(t);
      const script = `process.on("${signal}",()=>process.exit(44));console.log("ready");setTimeout(()=>process.exit(2),5000)`;
      const child = spawn(
        process.execPath,
        [cli, "run", "local", "--", process.execPath, "-e", script],
        { cwd: root },
      );
      child.stdout.once("data", () => child.kill(signal));
      const code = await new Promise((resolve, reject) =>
        child.once("exit", resolve).once("error", reject),
      );
      assert.equal(code, 44);
    },
  );
}

test("init, check and status agree on generated profiles", (t) => {
  const root = fixture(t);
  const api = join(root, "api");
  mkdirSync(api);
  writeFileSync(join(root, ".env.example"), "PORT=3000\n");
  writeFileSync(join(api, ".env.example"), "PORT={{PORT}}\n");
  run(root, "init", "local", "--strict");
  run(root, "check", "local", "--strict");
  assert.match(readFileSync(join(api, ".env"), "utf8"), /PORT=3000/);
  assert.match(run(root, "status"), /0 files need attention/);
  assert.match(run(root, "diff", "--active"), /No differences/);
});

test("run uses the physical working directory under a linked temp directory", (t) => {
  const parent = fixture(t);
  const target = join(parent, "physical");
  const link = join(parent, "alias");
  mkdirSync(target);
  symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
  const root = fixture(t, link);
  writeFileSync(join(root, ".envmng.local"), "PORT=3000");
  const cwd = run(root, "run", "local", "--", process.execPath, "-p", "process.cwd()");
  assert.equal(cwd.trim(), root);
});
