import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  statSync,
  symlinkSync,
  utimesSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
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

const analysisWorkspace = (t) => {
  const { root, app } = workspace(t);
  writeFileSync(join(root, ".env.example"), "HOST=\nONLY_EXAMPLE=\n");
  writeFileSync(join(root, ".envmng.local"), "HOST=private-host\nPORT=\n");
  writeFileSync(join(root, ".envmng.prod"), "HOST=private-prod\n");
  writeFileSync(
    join(app, ".envmng.local"),
    "URL={{HOST}}:{{PORT}}\nOTHER={{ HOST }}/{{HOST}}\n# X={{IGNORED}}",
  );
  writeFileSync(join(app, ".envmng.prod"), "URL={{HOST}}\nOTHER=private-literal");
  writeFileSync(
    join(app, "main.ts"),
    '\n  process.env.URL;\nimport.meta.env["OTHER"];\nprocess.env[dynamic];',
  );
  writeFileSync(join(app, "main.test.ts"), "process.env.URL;");
  const api = join(root, "api");
  mkdirSync(api);
  writeFileSync(join(api, ".env.example"), "URL=");
  writeFileSync(join(api, ".envmng.local"), "URL={{UNRESOLVED}}");
  writeFileSync(join(api, "index.js"), "process.env.URL;");
  return root;
};

test("inspect follows aliases across profiles without duplicating source hits", (t) => {
  const root = analysisWorkspace(t);
  const output = run(root, "inspect", "HOST", "--json");
  assert.doesNotMatch(output, /private-|dynamic|index.js/);
  const report = JSON.parse(output);
  assert.deepEqual(report.impact, { consumers: 1, templates: 2, references: 2 });
  assert.deepEqual(report.links, [
    { profile: "local", consumer: "web", localKey: "URL" },
    { profile: "local", consumer: "web", localKey: "OTHER" },
    { profile: "prod", consumer: "web", localKey: "URL" },
  ]);
  assert.deepEqual(report.sources, [
    { key: "URL", file: "web/main.ts", line: 2, column: 3 },
    { key: "OTHER", file: "web/main.ts", line: 3, column: 1 },
  ]);
  const text = run(root, "inspect", "HOST", "--include-tests");
  assert.match(text, /web\/main.test.ts:1:1/);
  assert.match(text, /3 source references/);
  assert.doesNotMatch(text, /private-/);
  assert.equal(JSON.parse(run(root, "inspect", "UNKNOWN", "--json")).found, false);
  executeCli(root, ["inspect", "bad-key"], 1);
  assert.equal(existsSync(join(root, ".envmng")), false);
});

test("matrix distinguishes references, empty assignments and missing keys", (t) => {
  const root = analysisWorkspace(t);
  const apps = JSON.parse(run(root, "matrix", "--json"));
  assert.deepEqual(apps.columns, ["api", "web"]);
  assert.deepEqual(
    apps.rows.map((row) => row.key),
    ["HOST", "ONLY_EXAMPLE", "PORT", "UNRESOLVED"],
  );
  assert.deepEqual(apps.rows[0].cells, ["none", "referenced"]);
  assert.deepEqual(apps.rows[3].cells, ["referenced", "none"]);
  const profiles = JSON.parse(run(root, "matrix", "--profiles", "--json"));
  assert.deepEqual(profiles.columns, ["local", "prod"]);
  assert.deepEqual(
    profiles.rows.map((row) => row.cells),
    [
      ["set", "set"],
      ["missing", "missing"],
      ["empty", "missing"],
      ["missing", "missing"],
    ],
  );
  assert.match(run(root, "matrix"), /Variable\s+api\s+web/);
  assert.match(run(root, "matrix", "--profiles"), /PORT\s+○\s+×/);
  assert.doesNotMatch(JSON.stringify([apps, profiles]), /private-/);
});

test("analysis handles empty projects and example-only keys", (t) => {
  const root = fixture(t);
  assert.deepEqual(JSON.parse(run(root, "matrix", "--json")).rows, []);
  assert.equal(JSON.parse(executeCli(root, ["check", "--json"], 1).stdout).ok, false);
  writeFileSync(join(root, ".env.example"), "KEY=private-sample");
  const report = JSON.parse(run(root, "inspect", "KEY", "--json"));
  assert.equal(report.found, true);
  assert.deepEqual(report.profiles, []);
});

test("check --json returns a single report on failure and after repairs", (t) => {
  const { root } = workspace(t);
  writeFileSync(join(root, ".env.example"), "HOST=\nMISSING=private-sample");
  const result = executeCli(root, ["check", "local", "--strict", "--json"], 1);
  assert.equal(result.stderr, "");
  assert.equal(JSON.parse(result.stdout).reports[0].issues[0].code, "drift_central_key");
  const output = run(root, "check", "--fix", "--json");
  assert.doesNotMatch(result.stdout + output, /private/);
  const fixed = JSON.parse(output);
  assert.equal(fixed.ok, true);
  assert.equal(fixed.fixed.length, 1);
});

test("status and diff JSON never serialize profile contents", (t) => {
  const { root } = workspace(t);
  run(root, "set", "local");
  writeFileSync(join(root, ".envmng.prod"), "HOST=private-prod");
  const status = run(root, "status", "--json");
  const diff = run(root, "diff", "local", "prod", "--json");
  assert.doesNotMatch(status + diff, /private|content"/);
  assert.equal(JSON.parse(status).pending, 0);
  assert.equal(JSON.parse(diff).files[0].changes.find((c) => c.key === "HOST").change, "~");
  assert.deepEqual(JSON.parse(run(root, "diff", "--active", "--json")).files, []);
  executeCli(root, ["diff", "local", "prod", "--show-values", "--json"], 1);
});

test("list reports template coverage and current prints only the active name", (t) => {
  const { root, app } = workspace(t);
  writeFileSync(join(app, ".envmng.orphan"), "URL=private-url");
  writeFileSync(join(root, ".envmng.stage"), "HOST=");
  assert.equal(executeCli(root, ["current"], 1).stdout, "");
  assert.match(executeCli(root, ["switch"], 1).stderr, /interactive TTY/);
  assert.match(executeCli(root, ["watch"], 1).stderr, /No active profile/);
  assert.equal(existsSync(join(root, ".env")), false);
  run(root, "set", "local");
  assert.equal(run(app, "current"), "local\n");
  const text = run(root, "list");
  assert.match(text, /● local\s+1\/1\s+3/);
  assert.match(text, /orphan\s+1\/1\s+missing root profile/);
  assert.doesNotMatch(text, /private/);
  assert.deepEqual(JSON.parse(run(app, "list", "--json")), {
    active: "local",
    consumers: 1,
    profiles: [
      { name: "local", templates: 1, variables: 3 },
      { name: "orphan", templates: 1, variables: null },
      { name: "stage", templates: 0, variables: 1 },
    ],
  });
});

test("profile commands handle empty workspaces and guard production", (t) => {
  const root = fixture(t);
  assert.deepEqual(JSON.parse(run(root, "list", "--json")), {
    active: null,
    consumers: 0,
    profiles: [],
  });
  assert.match(run(root, "list"), /No profiles/);
  assert.match(executeCli(root, ["switch"], 1).stderr, /No central profiles/);
  writeFileSync(join(root, ".envmng.prod"), "SECRET=private");
  assert.match(executeCli(root, ["watch", "prod"], 1).stderr, /--yes/);
  assert.equal(existsSync(join(root, ".env")), false);
});

test(
  "watch reloads root and app inputs, recovers from invalid edits and stops on switch",
  { timeout: 30000 },
  async (t) => {
    const { root, app } = workspace(t);
    const input = join(root, ".envmng.local");
    const output = join(app, ".env");
    run(root, "set", "local");
    writeFileSync(input, "HOST=");
    const child = spawn(process.execPath, [cli, "watch"], { cwd: root });
    t.after(() => child.kill());
    let log = "";
    child.stdout.on("data", (chunk) => {
      log += chunk;
    });
    child.stderr.on("data", (chunk) => {
      log += chunk;
    });
    const waitFor = async (predicate) => {
      for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        if (child.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail("watch did not reach expected state: " + log);
    };
    await waitFor(() => log.includes("Watching profile: local"));
    await waitFor(() => log.includes("Empty values in 1 application"));
    assert.doesNotMatch(log, /Active env:|HOST/);
    assert.ok(!log.includes("\x1b"));
    const initial = readFileSync(output, "utf8");
    assert.match(initial, /^URL=$/m);
    writeFileSync(input, "OTHER=private-invalid");
    await waitFor(() => log.includes("No files written."));
    assert.equal(readFileSync(output, "utf8"), initial);
    assert.doesNotMatch(readFileSync(join(root, ".env"), "utf8"), /private-invalid/);
    writeFileSync(input + ".tmp", "HOST=private-updated");
    renameSync(input + ".tmp", input);
    await waitFor(() => readFileSync(output, "utf8").includes("URL=private-updated"));
    writeFileSync(join(app, ".envmng.local"), "API={{HOST}}");
    await waitFor(() => readFileSync(output, "utf8").includes("API=private-updated"));
    writeFileSync(input, "HOST=");
    await waitFor(() => /^API=$/m.test(readFileSync(output, "utf8")));
    writeFileSync(join(root, ".envmng.stage"), "HOST=private-stage");
    writeFileSync(join(app, ".envmng.stage"), "URL={{HOST}}");
    run(root, "set", "stage");
    await waitFor(() => child.exitCode === 0);
    assert.equal(run(root, "current"), "stage\n");
    assert.match(readFileSync(output, "utf8"), /URL=private-stage/);
    assert.doesNotMatch(log, /private-/);
    assert.match(log, /\d{2}:\d{2}:\d{2}  \.envmng\.local changed/);
    assert.match(log, /web\/\.envmng\.local changed/);
    assert.match(log, /✓ web\/\.env updated/);
  },
);

test("watch --strict rejects empty values and default watch still requires complete inputs", (t) => {
  const { root, app } = workspace(t);
  writeFileSync(join(root, ".envmng.local"), "HOST=");
  assert.match(
    executeCli(root, ["watch", "local", "--strict"], 1).stderr,
    /empty referenced values: HOST/,
  );
  writeFileSync(join(root, ".envmng.local"), "OTHER=secret");
  assert.match(
    executeCli(root, ["watch", "local", "-v"], 1).stderr,
    /unresolved placeholders: HOST/,
  );
  rmSync(join(app, ".envmng.local"));
  assert.match(executeCli(root, ["watch", "local"], 1).stderr, /missing template/);
  for (const path of [".env", ".envmng", "web/.env"])
    assert.equal(existsSync(join(root, path)), false);
});

test("schema decorators validate values in check, set, watch and run without exposing them", (t) => {
  const { root, app } = workspace(t);
  writeFileSync(
    join(root, ".env.example"),
    [
      "# Public host name",
      "# @required @type=url @docs(https://example.test/host)",
      "HOST=",
      "# @type=port",
      "PORT=",
      '# @deprecated="use HOST"',
      "LEGACY=",
    ].join("\n"),
  );
  writeFileSync(join(root, ".envmng.local"), "HOST=private host\nPORT=private-port\nLEGACY=x\n");
  writeFileSync(join(app, ".envmng.local"), "URL={{HOST}}\nOLD={{LEGACY}}");

  const checked = executeCli(root, ["check", "local", "--no-source", "--json"], 1);
  assert.doesNotMatch(checked.stdout, /private/);
  const issues = JSON.parse(checked.stdout).reports[0].issues;
  assert.deepEqual(
    issues.map((issue) => `${issue.severity}:${issue.code}:${issue.key}`),
    [
      "error:invalid_type:HOST",
      "warning:deprecated_key:LEGACY",
      "error:invalid_type:PORT",
      "warning:unused_in_profile:OLD",
    ],
  );
  assert.match(
    executeCli(root, ["check", "local", "--no-source"], 1).stdout,
    /does not match @type/,
  );

  const strict = executeCli(root, ["set", "local", "--strict"], 1);
  assert.match(strict.stderr, /HOST in \.envmng\.local is not a valid url/);
  assert.doesNotMatch(strict.stdout + strict.stderr, /private/);
  assert.equal(existsSync(join(root, ".env")), false);
  assert.match(executeCli(root, ["watch", "local", "--yes"], 1).stderr, /not a valid port/);
  assert.equal(existsSync(join(root, ".env")), false);
  executeCli(root, ["run", "local", "--strict", "--", process.execPath, "-e", ""], 1);

  const relaxed = executeCli(root, ["set", "local"]);
  assert.match(relaxed.stderr, /not a valid url/);
  assert.equal(existsSync(join(root, ".env")), true);

  const inspected = JSON.parse(run(root, "inspect", "HOST", "--json")).schema;
  assert.deepEqual(inspected, {
    description: "Public host name",
    required: true,
    sensitive: false,
    type: "url",
    typeChecked: true,
    example: null,
    docs: ["https://example.test/host"],
    deprecated: null,
  });
  assert.match(run(root, "inspect", "HOST"), /Schema\n {2}Public host name\n {2}url {2}required/);

  writeFileSync(join(root, ".envmng.local"), "HOST=https://example.test\nPORT=8080\nLEGACY=\n");
  writeFileSync(join(app, ".envmng.local"), "URL={{HOST}}");
  run(root, "check", "local", "--no-source", "--strict");
  run(root, "set", "local", "--strict");
});

test("the documented schema example passes, fails and prints as its README shows", (t) => {
  const example = fileURLToPath(new URL("../examples/schema/", import.meta.url));
  const text = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const schema = text(join(example, ".env.example"));
  const docs = text(new URL("../docs/check.md", import.meta.url));
  assert.ok(
    docs.includes("```dotenv\n" + schema + "```"),
    "docs/check.md embeds the example schema",
  );

  const root = fixture(t);
  cpSync(example, root, { recursive: true });
  const envmng = (args, expected = 0) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, NO_COLOR: "1" },
    });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return result;
  };

  envmng(["check", "local", "--strict"]);
  envmng(["set", "local", "--strict"]);
  assert.match(readFileSync(join(root, "apps/api/.env"), "utf8"), /^PORT=3000$/m);
  const inspected = envmng(["inspect", "DATABASE_URL"]).stdout;
  assert.match(
    inspected,
    /Connection string for the main database\n {2}url {2}required {2}sensitive/,
  );
  assert.match(inspected, /docs: https:\/\/www\.postgresql\.org/);

  assert.match(
    envmng(["inspect", "PORT"]).stdout,
    /App rules\n {2}apps\/api\/\.env\.example {2}API_BASE_URL {2}url {2}required\n/,
  );
  const broken = envmng(["check", "broken", "-v"], 1).stdout.trimEnd();
  const readme = text(join(example, "README.md"));
  const [suggested, documented] = [...readme.matchAll(/```text\n([\s\S]*?)\n```/g)].map(
    (match) => match[1],
  );
  assert.equal(broken, documented, "examples/schema/README.md shows the current check output");
  assert.equal(
    envmng(["schema", "-p", "local"]).stdout.trimEnd(),
    suggested,
    "examples/schema/README.md shows the current schema suggestions",
  );
  assert.doesNotMatch(broken, /localhost|verbose|maybe/);
  const report = JSON.parse(envmng(["check", "broken", "--json"], 1).stdout);
  assert.deepEqual(
    report.reports[0].issues.map((issue) => `${issue.file}:${issue.code}:${issue.key}`),
    [
      ".envmng.broken:invalid_type:DATABASE_URL",
      ".env.example:deprecated_key:DB_HOST",
      ".envmng.broken:invalid_type:ENABLE_METRICS",
      ".envmng.broken:invalid_type:LOG_LEVEL",
      ".envmng.broken:invalid_type:PORT",
      ".envmng.broken:required_empty:SESSION_SECRET",
      "apps/api/.envmng.broken:invalid_type:API_BASE_URL",
      "apps/api/.envmng.broken:invalid_type:LOG_FORMAT",
      "apps/api/.envmng.broken:unused_in_profile:LEGACY_DB_HOST",
    ],
  );
  assert.match(
    executeCli(
      root,
      ["run", "broken", "--app", "apps/api", "--strict", "--yes", "--", process.execPath, "-e", ""],
      1,
    ).stderr,
    /API_BASE_URL in apps\/api\/\.envmng\.broken is not a valid url/,
  );

  const before = readFileSync(join(root, "apps/api/.env"), "utf8");
  envmng(["set", "broken", "--strict", "--yes"], 1);
  assert.equal(readFileSync(join(root, "apps/api/.env"), "utf8"), before);
  assert.match(envmng(["set", "broken"]).stderr, /SESSION_SECRET is required but empty/);
});

test("schema suggests decorators for the root and apps and writes them only on request", (t) => {
  const example = fileURLToPath(new URL("../examples/schema/", import.meta.url));
  const root = fixture(t);
  cpSync(example, root, { recursive: true });
  const strip = (file) => {
    const plain = readFileSync(join(root, file), "utf8")
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("# @") && line !== "# ---")
      .join("\n");
    writeFileSync(join(root, file), plain);
    return plain;
  };
  const rootPlain = strip(".env.example");
  const appPlain = strip("apps/api/.env.example");

  const preview = run(root, "schema", "--json");
  assert.doesNotMatch(preview, /example-password|example-session-secret|localhost|verbose|yaml/);
  const report = JSON.parse(preview);
  assert.deepEqual(report.profiles, ["broken", "local"]);
  assert.equal(report.written, false);
  assert.equal(readFileSync(join(root, ".env.example"), "utf8"), rootPlain);
  assert.equal(readFileSync(join(root, "apps/api/.env.example"), "utf8"), appPlain);

  const local = JSON.parse(run(root, "schema", "-p", "local", "--json")).files;
  assert.deepEqual(local, [
    {
      file: ".env.example",
      suggestions: [
        { key: "DATABASE_URL", decorators: ["@required", "@sensitive", "@type=url"] },
        { key: "PORT", decorators: ["@required", "@type=port"] },
        { key: "LOG_LEVEL", decorators: ["@required"] },
        { key: "SESSION_SECRET", decorators: ["@required", "@sensitive"] },
        { key: "ENABLE_METRICS", decorators: ["@required", "@type=boolean"] },
      ],
    },
    {
      file: "apps/api/.env.example",
      suggestions: [
        { key: "API_BASE_URL", decorators: ["@required", "@type=url"] },
        { key: "LOG_FORMAT", decorators: ["@required"] },
      ],
    },
  ]);

  assert.match(
    run(root, "schema", "-p", "local", "--write"),
    /7 keys, 13 decorators in 2 files added/,
  );
  assert.match(
    readFileSync(join(root, ".env.example"), "utf8"),
    /# Connection string for the main database\n# @required @sensitive @type=url\nDATABASE_URL=/,
  );
  assert.match(
    readFileSync(join(root, "apps/api/.env.example"), "utf8"),
    /# @required @type=url\nAPI_BASE_URL=http:\/\/localhost:\{\{PORT\}\}\/api/,
  );
  assert.match(run(root, "schema", "-p", "local"), /Nothing to suggest/);
  run(root, "check", "local", "--strict");
  executeCli(root, ["check", "broken"], 1);

  executeCli(root, ["schema", "-p", "missing"], 1);
  const before = readFileSync(join(root, ".env.example"), "utf8");
  writeFileSync(join(root, "apps/api/.env.example"), "# @type=\nA=\n");
  assert.match(
    executeCli(root, ["schema", "--write"], 1).stderr,
    /apps\/api\/\.env\.example: line 1, column 9: missing value for @type/,
  );
  assert.equal(readFileSync(join(root, ".env.example"), "utf8"), before);
});

test("add --schema declares a rule, checks the value first and never overwrites rules", (t) => {
  const root = fixture(t);
  const example = join(root, ".env.example");
  const profile = join(root, ".envmng.local");
  writeFileSync(example, "# Existing\n# @type=port\nPORT=\n");
  writeFileSync(profile, "PORT=3000\n");

  run(
    root,
    "add",
    "local",
    "--key",
    "API_URL",
    "--value",
    "https://api.example.test",
    "--schema",
    "@required @type=url",
  );
  assert.equal(
    readFileSync(example, "utf8"),
    "# Existing\n# @type=port\nPORT=\n\n# @required @type=url\nAPI_URL=\n",
  );
  assert.match(readFileSync(profile, "utf8"), /^API_URL=https:\/\/api\.example\.test$/m);
  run(root, "check", "local", "--strict", "--no-source");

  const snapshot = () => [readFileSync(example, "utf8"), readFileSync(profile, "utf8")];
  const before = snapshot();
  const invalid = executeCli(
    root,
    ["add", "local", "--key", "TOKEN", "--value", "private-token", "--schema", "@type=url"],
    1,
  );
  assert.match(invalid.stderr, /TOKEN in --value is not a valid url/);
  assert.match(invalid.stderr, /No files changed/);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /private-token/);
  executeCli(root, ["add", "local", "--key", "TOKEN", "--value", "", "--schema", "@required"], 1);
  assert.match(
    executeCli(
      root,
      ["add", "local", "--key", "PORT", "--value", "4000", "--schema", "@type=number"],
      1,
    ).stderr,
    /PORT already has a @type rule/,
  );
  executeCli(root, ["add", "local", "--key", "X", "--value", "1", "--schema", "required"], 1);
  assert.deepEqual(snapshot(), before);

  run(root, "add", "local", "--key", "PORT", "--value", "4000", "--schema", "@required");
  assert.match(readFileSync(example, "utf8"), /# @type=port\n# @required\nPORT=/);
  assert.equal(JSON.parse(run(root, "inspect", "PORT", "--json")).schema.required, true);

  rmSync(example);
  executeCli(root, ["add", "local", "--key", "Y", "--value", "1", "--schema", "@required"], 1);
  assert.equal(existsSync(example), false);
});

test("check warns about unknown types and detached decorators but keeps the other rules", (t) => {
  const root = fixture(t);
  writeFileSync(
    join(root, ".env.example"),
    "# @type=prot\nPORT=\n# @required\n\nTOKEN=\n# @type=url\nURL=\n",
  );
  writeFileSync(join(root, ".envmng.local"), "PORT=3000\nTOKEN=\nURL=private-not-a-url\n");
  const result = executeCli(root, ["check", "local", "--no-source", "--json"], 1);
  assert.doesNotMatch(result.stdout, /private-not-a-url/);
  assert.deepEqual(
    JSON.parse(result.stdout).reports[0].issues.map((issue) => [
      issue.severity,
      issue.code,
      issue.message,
    ]),
    [
      [
        "warning",
        "invalid_schema",
        ".env.example: line 3, column 1: decorators are not attached to a key; remove the blank line or divider below them; those decorators are skipped",
      ],
      [
        "warning",
        "invalid_schema",
        ".env.example: unknown @type prot; did you mean port? (PORT); type check skipped",
      ],
      [
        "error",
        "invalid_type",
        "URL in .envmng.local is not a valid url: must be an absolute URL with a scheme, such as https://",
      ],
    ],
  );
});

test("the schema reference shows real inspect and check output", (t) => {
  const reference = readFileSync(new URL("../docs/schema.md", import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );
  const section = (heading) => {
    const body = reference.split(`\n## ${heading}\n`)[1].split("\n## ")[0];
    const block = (lang) => body.match(new RegExp("```" + lang + "\\n([\\s\\S]*?)```"))[1];
    return { dotenv: block("dotenv"), text: block("text").trimEnd() };
  };
  const documentation = section("Documentation");
  const deprecation = section("Deprecation");

  const root = fixture(t);
  writeFileSync(join(root, ".env.example"), documentation.dotenv + deprecation.dotenv);
  writeFileSync(
    join(root, ".envmng.local"),
    "DATABASE_URL=postgres://synthetic@db.test/app\nDB_HOST=db.test\n",
  );
  mkdirSync(join(root, "apps/api"), { recursive: true });
  writeFileSync(join(root, "apps/api/.env.example"), "DB_HOST=\n");
  writeFileSync(join(root, "apps/api/.envmng.local"), "DB_HOST={{DB_HOST}}\n");
  const envmng = (args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, NO_COLOR: "1" },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  };

  assert.ok(
    envmng(["inspect", "DATABASE_URL"]).startsWith(documentation.text + "\n"),
    "docs/schema.md shows the current inspect output",
  );
  assert.equal(
    envmng(["check", "local", "-v"]).trimEnd(),
    deprecation.text,
    "docs/schema.md shows the current deprecation warning",
  );
});

test("schema text cannot send control sequences to the terminal", (t) => {
  const root = fixture(t);
  const esc = "\u001b";
  writeFileSync(
    join(root, ".env.example"),
    [
      `# Desc ${esc}]8;;https://evil.test${esc}\\link${esc}]8;;${esc}\\ ${esc}[2J`,
      `# @type=enum(a${esc}[31m, b) @example="x${esc}[2J" @docs(https://example.test/${esc}[1m)`,
      `# @deprecated="use ${esc}]52;c;Zm9v${esc}\\"`,
      "KEY=",
      "",
    ].join("\n"),
  );
  writeFileSync(join(root, ".envmng.local"), "KEY=c\n");
  mkdirSync(join(root, "apps/api"), { recursive: true });
  writeFileSync(join(root, "apps/api/.env.example"), "KEY=\n");
  writeFileSync(join(root, "apps/api/.envmng.local"), "KEY={{KEY}}\n");

  const inspected = run(root, "inspect", "KEY");
  assert.match(inspected, /Desc \\u001b\]8;;https:\/\/evil\.test/);
  const checked = spawnSync(process.execPath, [cli, "check", "local", "-v"], {
    cwd: root,
    encoding: "utf8",
    timeout: 10_000,
    env: { ...process.env, NO_COLOR: "1" },
  });
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /must be one of a\\u001b\[31m, b/);
  for (const output of [inspected, checked.stdout, checked.stderr])
    // eslint-disable-next-line no-control-regex -- the test looks for control characters
    assert.doesNotMatch(output, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
});

test("runs from the TypeScript sources with Node's type stripping", (t) => {
  // Contributors run src/envmng.ts directly; tsconfig's erasableSyntaxOnly keeps this working.
  const root = fixture(t);
  cpSync(fileURLToPath(new URL("../examples/schema/", import.meta.url)), root, { recursive: true });
  const source = fileURLToPath(new URL("../src/envmng.ts", import.meta.url));
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "--no-warnings", source, "check", "local", "--strict"],
    { cwd: root, encoding: "utf8", timeout: 20_000, env: { ...process.env, NO_COLOR: "1" } },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /check local {2}✓ ok/);
});

test("check skips build output and keys listed in .envmngignore", (t) => {
  const root = fixture(t);
  const write = (file, text) => {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write(".env.example", "A=\n");
  write(".envmng.local", "A=1\n");
  write("apps/ai/.env.example", "A=\n");
  write("apps/ai/.envmng.local", "A={{A}}\n");
  write(
    "apps/ai/src/index.ts",
    "process.env.A;\nprocess.env.DEBUG;\nprocess.env.MASTRA_AGENT_SIGNALS;\n",
  );
  write(".gitignore", "apps/ai/generated/\n");
  write("apps/ai/generated/client.ts", "process.env.GENERATED_KEY;\n");
  write("apps/ai/.mastra/output/index.mjs", "process.env.MASTRA_BUILD_SKIP_INSTALL;\n");
  const check = (expected) => executeCli(root, ["check", "local", "--json"], expected).stdout;
  const missing = (output) =>
    JSON.parse(output)
      .reports.flatMap((report) => report.issues)
      .filter((issue) => issue.code === "used_missing")
      .map((issue) => issue.key);

  // Outside Git only the known build dirs are skipped.
  assert.deepEqual(missing(check(1)), ["DEBUG", "GENERATED_KEY", "MASTRA_AGENT_SIGNALS"]);
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
  assert.deepEqual(missing(check(1)), ["DEBUG", "MASTRA_AGENT_SIGNALS"]);

  write(".envmngignore", "# read by libraries, not by our code\nDEBUG\nMASTRA_*\n");
  assert.deepEqual(missing(check(0)), []);
  assert.deepEqual(
    missing(executeCli(root, ["check", "local", "--json", "--ignore", "A"], 0).stdout),
    [],
  );

  write(".envmngignore", "DEBUG\napps/ai/\n");
  assert.match(
    executeCli(root, ["check", "local"], 1).stderr,
    /\.envmngignore line 2: expected a key such as DEBUG or a prefix such as MASTRA_\*/,
  );
});

test("prune previews, asks, backs up and always guards prod without printing values", (t) => {
  const root = fixture(t);
  const write = (file, text) => {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const read = (file) => readFileSync(join(root, file), "utf8");
  write(".env.example", "A=\n");
  write(".envmngignore", "DEBUG\n");
  write(".envmng.local", "A=1\nOLD=fake-old-secret\nDEBUG=1\n");
  write(".envmng.prod", "A=2\nOLD=fake-prod-secret\n");
  write("apps/api/.env.example", "A={{A}}\n");
  write("apps/api/.envmng.local", "A={{A}}\nGONE=fake-gone\nUSED=1\n");
  write("apps/api/src/index.ts", "process.env.USED;\n");

  const check = executeCli(root, ["check", "local", "--no-source"]);
  assert.match(check.stdout, /OLD {2}in no \.env\.example, unused in profile/);
  assert.match(check.stdout, /GONE {2}in no \.env\.example, unused in profile/);
  assert.match(check.stdout, /pnpm envmng prune local/);
  executeCli(root, ["check", "local", "--no-source", "--strict"], 1);

  const preview = executeCli(root, ["prune", "--dry-run"]).stdout;
  assert.match(
    preview,
    /prune local {2}2 keys\n {2}\.envmng\.local {2}\(not in \.env\.example\)\n {4}- OLD\n {4}· DEBUG {2}kept: listed in \.envmngignore/,
  );
  assert.match(
    preview,
    /apps\/api\/\.envmng\.local[^\n]*\n {4}- GONE\n {4}· USED {2}kept: referenced in source/,
  );
  assert.match(preview, /prune prod {2}1 key/);
  assert.match(preview, /would remove 3 keys from 3 files\. Nothing was written/);

  // Without a terminal: --yes is required, and prod refuses even with --yes.
  assert.match(
    executeCli(root, ["prune", "local"], 1).stderr,
    /--yes[\s\S]*Aborted\. Nothing was written/,
  );
  assert.match(
    executeCli(root, ["prune", "--yes"], 1).stderr,
    /Pruning prod requires an interactive TTY, even with --yes/,
  );
  executeCli(root, ["prune", "prod", "-y"], 1);
  assert.equal(read(".envmng.prod"), "A=2\nOLD=fake-prod-secret\n");
  assert.equal(existsSync(join(root, ".envmng.local.bak")), false);

  const applied = executeCli(root, ["prune", "local", "--yes"]);
  assert.match(
    applied.stdout,
    /backup \.envmng\.local\.bak\nbackup apps\/api\/\.envmng\.local\.bak/,
  );
  assert.match(
    applied.stdout,
    /removed 1 key from \.envmng\.local\nremoved 1 key from apps\/api\/\.envmng\.local/,
  );
  assert.match(applied.stdout, /pnpm envmng set local/);
  assert.equal(read(".envmng.local"), "A=1\nDEBUG=1\n");
  assert.equal(read("apps/api/.envmng.local"), "A={{A}}\nUSED=1\n");
  assert.equal(read(".envmng.local.bak"), "A=1\nOLD=fake-old-secret\nDEBUG=1\n");
  assert.deepEqual(run(root, "list", "--json").match(/"name":"\w+"/g), [
    '"name":"local"',
    '"name":"prod"',
  ]);
  assert.match(executeCli(root, ["prune", "local"]).stdout, /Nothing to prune\./);

  for (const { stdout, stderr } of [check, applied, { stdout: preview, stderr: "" }]) {
    assert.doesNotMatch(stdout + stderr, /fake-/);
  }
});

test("the CLI reference shows real prune output", (t) => {
  const root = fixture(t);
  const write = (file, text) => {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write(".env.example", "API_URL=\n");
  write(".envmngignore", "DEBUG\n");
  write(
    ".envmng.local",
    "API_URL=https://api.example.test\nOLD_API_URL=https://old.example.test\nDEBUG=1\n",
  );
  write("apps/api/.env.example", "API_URL={{API_URL}}\n");
  write("apps/api/.envmng.local", "API_URL={{API_URL}}\nLEGACY_FLAG=1\n");
  const reference = readFileSync(new URL("../docs/cli.md", import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );
  const section = reference.split("\n## prune\n")[1].split("\n## ")[0];
  const documented = section.match(/```text\n([\s\S]*?)\n```/)[1];
  const result = spawnSync(process.execPath, [cli, "prune", "local", "--dry-run"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trimEnd(), documented);
});

/** Copy the typed env example and make `envmng/runtime` resolve to this checkout's build. */
const typedExample = (t) => {
  const root = fixture(t);
  cpSync(fileURLToPath(new URL("../examples/typed-env/", import.meta.url)), root, {
    recursive: true,
  });
  mkdirSync(join(root, "node_modules"));
  symlinkSync(
    fileURLToPath(new URL("../", import.meta.url)),
    join(root, "node_modules/envmng"),
    "junction",
  );
  return root;
};

const runServer = (root, env = {}) => {
  const result = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "--no-warnings", "src/server.ts"],
    {
      cwd: join(root, "apps/api"),
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, ENVMNG_PHASE: "", NEXT_PHASE: "", ...env },
    },
  );
  assert.ifError(result.error);
  // Windows may end the lines of an uncaught error's report with CRLF.
  return { ...result, stderr: result.stderr.replace(/\r\n/g, "\n") };
};

/** The ```text block after `marker` in the example README. */
const readmeBlock = (marker) => {
  const readme = readFileSync(
    new URL("../examples/typed-env/README.md", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const start = readme.indexOf("```text\n", readme.indexOf(marker)) + "```text\n".length;
  return readme.slice(start, readme.indexOf("```", start));
};

test("the typed env example is current, loads typed values and fails as its README shows", (t) => {
  const root = typedExample(t);
  run(root, "check", "local", "--strict");
  run(root, "set", "local");

  const ok = runServer(root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, readmeBlock("The API prints typed values"));
  assert.doesNotMatch(ok.stdout, /local-only/);

  // Started from the repository root, the API loads the root .env and says so.
  const fromRoot = spawnSync(
    process.execPath,
    ["--experimental-strip-types", "apps/api/src/server.ts"],
    { cwd: root, encoding: "utf8", timeout: 10_000, env: { ...process.env, ENVMNG_PHASE: "" } },
  );
  assert.equal(fromRoot.status, 0, fromRoot.stderr);
  assert.match(
    fromRoot.stderr,
    /which envmng generated for the repository root, but this env belongs to apps\/api/,
  );
  assert.doesNotMatch(fromRoot.stderr, /local-only/);
  assert.doesNotMatch(ok.stderr, /belongs to/);

  const invalid = runServer(root, { PORT: "http", LOG_LEVEL: "verbose" });
  assert.equal(invalid.status, 1);
  assert.ok(invalid.stderr.includes(readmeBlock("lists every problem")), invalid.stderr);
  assert.doesNotMatch(invalid.stderr, /local-only|verbose|http\b(?!s)/);

  rmSync(join(root, "apps/api/.env"));
  const missing = runServer(root, { DATABASE_URL: "" });
  assert.equal(missing.status, 1);
  assert.ok(missing.stderr.includes(readmeBlock("startup fails as well")), missing.stderr);
  const build = runServer(root, { DATABASE_URL: "", ENVMNG_PHASE: "build" });
  assert.equal(build.status, 0, build.stderr);
  assert.match(build.stdout, /port 3000 with log level info/);

  const rootExample = join(root, ".env.example");
  writeFileSync(
    rootExample,
    readFileSync(rootExample, "utf8").replace("@default=3000", "@default=8080"),
  );
  const stale = executeCli(root, ["check", "local"], 1);
  assert.equal(stale.stdout.split("\n\n")[0] + "\n", readmeBlock("out of date until"));
  assert.match(run(root, "set", "local"), /apps\/api\/src\/env\.ts regenerated/);
  run(root, "check", "local", "--strict");
});

test("check finds and fixes stale types, keeps foreign files and rejects exposed secrets", (t) => {
  const { root, app } = workspace(t);
  writeFileSync(join(root, ".env.example"), "HOST=\n");
  writeFileSync(join(root, ".envmng.local"), "HOST=https://example.test\n");
  writeFileSync(
    join(app, ".env.example"),
    [
      "# @generateTypes(lang=ts, path=src/env.ts, source=process.env)",
      "# @generateTypes(lang=ts, path=../outside/../../x.ts)",
      "# ---",
      "",
      "# @type=url",
      "URL={{HOST}}",
      "# @sensitive",
      "VITE_TOKEN=",
      "# @sensitive @buildtime",
      "BUILD_TOKEN=",
    ].join("\n"),
  );
  writeFileSync(join(app, ".envmng.local"), "URL={{HOST}}\nVITE_TOKEN=\nBUILD_TOKEN=\n");
  const generated = join(app, "src/env.ts");
  const codes = (args, status) =>
    JSON.parse(executeCli(root, [...args, "--json"], status).stdout)
      .reports.flatMap((report) => report.issues)
      .filter((issue) => !["empty_value", "unused_in_profile"].includes(issue.code))
      .map((issue) => `${issue.severity}:${issue.code}:${issue.key ?? issue.file}`);

  assert.deepEqual(codes(["check", "local", "--no-source"], 1), [
    "error:sensitive_exposed:BUILD_TOKEN",
    "error:sensitive_exposed:VITE_TOKEN",
    "error:invalid_types_config:web/.env.example",
    "error:outdated_types:web/src/env.ts",
  ]);
  const preview = executeCli(root, ["set", "local", "--dry-run"]);
  assert.match(preview.stdout, /\+ web\/src\/env\.ts/);
  assert.equal(existsSync(generated), false);

  const fixed = executeCli(root, ["check", "local", "--no-source", "--fix"], 1);
  assert.match(fixed.stdout, /generated web\/src\/env\.ts/);
  assert.match(readFileSync(generated, "utf8"), /URL: process\.env\.URL,/);
  assert.equal(existsSync(join(root, "x.ts")), false);

  // A formatter may rewrite the body; the recorded hash keeps the file current.
  const reformatted = readFileSync(generated, "utf8").replace(/"/g, "'");
  writeFileSync(generated, reformatted);
  assert.doesNotMatch(executeCli(root, ["check", "local", "--no-source"], 1).stdout, /out of date/);
  executeCli(root, ["check", "local", "--no-source", "--fix"], 1);
  assert.equal(readFileSync(generated, "utf8"), reformatted);

  writeFileSync(generated, "export const mine = 1;\n");
  const foreign = executeCli(root, ["check", "local", "--no-source", "--fix", "--json"], 1);
  assert.match(foreign.stdout, /web\/src\/env\.ts exists and was not generated by envmng/);
  const set = executeCli(root, ["set", "local"]);
  assert.match(set.stderr, /was not generated by envmng/);
  assert.equal(readFileSync(generated, "utf8"), "export const mine = 1;\n");
  assert.equal(existsSync(join(app, ".env")), true);
});

test("check --fix does not write back a key that only the generated env.ts reads", (t) => {
  const { root, app } = workspace(t);
  writeFileSync(join(root, ".env.example"), "HOST=\nOLD=\n");
  writeFileSync(join(root, ".envmng.local"), "HOST=https://example.test\nOLD=x\n");
  const header = "# @generateTypes(lang=ts, path=src/env.ts, source=process.env)\n\n";
  writeFileSync(join(app, ".env.example"), header + "URL={{HOST}}\nOLD={{OLD}}\n");
  writeFileSync(join(app, ".envmng.local"), "URL={{HOST}}\nOLD={{OLD}}\n");
  executeCli(root, ["check", "local", "--fix"]);
  assert.match(readFileSync(join(app, "src/env.ts"), "utf8"), /process\.env\.OLD/);

  // Remove OLD from the app: only the (now stale) env.ts still reads it.
  writeFileSync(join(app, ".env.example"), header + "URL={{HOST}}\n");
  const fixed = executeCli(root, ["check", "local", "--fix"]);
  assert.doesNotMatch(fixed.stdout, /added OLD/);
  assert.doesNotMatch(readFileSync(join(app, ".env.example"), "utf8"), /OLD/);
  assert.doesNotMatch(readFileSync(join(app, "src/env.ts"), "utf8"), /OLD/);
});

test(
  "watch regenerates typed env files when an .env.example changes",
  { timeout: 30000 },
  async (t) => {
    const { root, app } = workspace(t);
    writeFileSync(join(root, ".env.example"), "HOST=\n");
    writeFileSync(join(root, ".envmng.local"), "HOST=https://example.test\n");
    const header = "# @generateTypes(lang=ts, path=src/env.ts, source=process.env)\n\n";
    writeFileSync(join(app, ".env.example"), header + "URL={{HOST}}\n");
    const generated = join(app, "src/env.ts");
    const child = spawn(process.execPath, [cli, "watch", "local"], {
      cwd: root,
      env: { ...process.env, NO_COLOR: "1" },
    });
    // Stop the watcher before the fixture is removed: hooks run in the
    // order they were added, and Windows cannot delete a directory that a
    // running process still uses.
    const exited = new Promise((resolve) => child.once("exit", resolve));
    let log = "";
    child.stdout.on("data", (chunk) => (log += chunk));
    child.stderr.on("data", (chunk) => (log += chunk));
    const waitFor = async (predicate) => {
      for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        if (child.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail("watch did not reach expected state: " + log);
    };
    try {
      await waitFor(() => log.includes("Watching for changes"));
      assert.match(readFileSync(generated, "utf8"), /readonly URL: string \| undefined;/);
      writeFileSync(join(app, ".env.example"), header + "# @type=url @required\nURL={{HOST}}\n");
      await waitFor(() => /readonly URL: string;/.test(readFileSync(generated, "utf8")));
      await waitFor(() => /web[\\/]src[\\/]env\.ts regenerated/.test(log));
      assert.match(log, /web[\\/]\.env\.example changed/);
    } finally {
      child.kill();
      await exited;
    }
  },
);

test("one prune run removes stale app placeholders and the root value only they used", (t) => {
  const root = fixture(t);
  const write = (file, text) => {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write(".env.example", "A=\n");
  write(".envmng.local", "A=1\nOLD=fake-old-secret\n");
  for (const app of ["apps/web", "apps/admin"]) {
    write(`${app}/.env.example`, "A={{A}}\n");
    write(`${app}/.envmng.local`, "A={{A}}\nOLD={{OLD}}\n");
  }
  const preview = executeCli(root, ["prune", "local", "--dry-run"]).stdout;
  assert.match(preview, /Dry run: would remove 3 keys from 3 files/);
  executeCli(root, ["prune", "local", "--yes"]);
  assert.equal(readFileSync(join(root, ".envmng.local"), "utf8"), "A=1\n");
  for (const app of ["apps/web", "apps/admin"])
    assert.equal(readFileSync(join(root, app, ".envmng.local"), "utf8"), "A={{A}}\n");
  assert.match(executeCli(root, ["prune", "local", "--dry-run"]).stdout, /nothing to remove/i);
  assert.doesNotMatch(preview, /fake-old-secret/);
});
