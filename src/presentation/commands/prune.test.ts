import { mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { planPrune } from "../../logic/use-cases/prune.ts";
import { checkEnv } from "./check.ts";

const workspace = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "envmng-prune-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return { root, read: (file: string) => readFileSync(join(root, file), "utf8") };
};

const base = {
  ".env.example": "A=\n",
  ".envmng.local": "# central\nA=1\nOLD=fake-old\nDEBUG=1\n",
  ".envmng.staging": "A=2\n",
  ".envmngignore": "DEBUG\n",
  "apps/api/.env.example": "A={{A}}\n",
  "apps/api/.envmng.local": "A={{A}}\nGONE=1\nKEPT=1\n",
  "apps/api/src/index.ts": "process.env.KEPT;\n",
};

describe("planPrune", () => {
  it("plans every profile, writes nothing until apply, then backs up and removes keys", () => {
    const { root, read } = workspace(base);
    const plan = planPrune(root);
    expect(plan.profiles.map((p) => p.name)).toEqual(["local", "staging"]);
    expect(plan.affected).toEqual(["local"]);
    expect([plan.keyCount, plan.fileCount]).toEqual([2, 2]);
    expect(read(".envmng.local")).toBe(base[".envmng.local"]);

    expect(plan.apply()).toEqual({
      backups: [".envmng.local.bak", "apps/api/.envmng.local.bak"],
      changed: [
        { file: ".envmng.local", keys: ["OLD"] },
        { file: "apps/api/.envmng.local", keys: ["GONE"] },
      ],
    });
    expect(read(".envmng.local")).toBe("# central\nA=1\nDEBUG=1\n");
    expect(read("apps/api/.envmng.local")).toBe("A={{A}}\nKEPT=1\n");
    expect(read(".envmng.local.bak")).toBe(base[".envmng.local"]);
    expect(read("apps/api/.envmng.local.bak")).toBe(base["apps/api/.envmng.local"]);
    expect(planPrune(root).keyCount).toBe(0);
  });

  it("limits the plan to a named profile and leaves other files and timestamps alone", () => {
    const { root, read } = workspace(base);
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(join(root, ".envmng.staging"), old, old);
    const plan = planPrune(root, "staging");
    expect(plan.keyCount).toBe(0);
    plan.apply();
    expect(statSync(join(root, ".envmng.staging")).mtime).toEqual(old);
    expect(read(".envmng.local")).toBe(base[".envmng.local"]);
  });

  it("fails without profiles and for invalid names", () => {
    expect(() => planPrune(workspace({ ".env.example": "A=\n" }).root)).toThrow(/No profiles/);
    expect(() => planPrune(workspace(base).root, "Bad")).toThrow(/Invalid env name/);
  });
});

describe("check unused_in_profile", () => {
  const options = (root: string) => ({
    root,
    strict: false,
    verbose: false,
    skipSource: true,
    ignore: [],
    fix: false,
    includeTests: false,
  });

  it("warns about the keys prune would remove, fails --strict, and clears after pruning", () => {
    const { root } = workspace(base);
    const unused = () =>
      checkEnv({ ...options(root), json: true })
        .reports.flatMap((r) => r.issues)
        .filter((i) => i.code === "unused_in_profile")
        .map((i) => `${i.file}:${i.key}`);
    expect(unused()).toEqual([".envmng.local:OLD", "apps/api/.envmng.local:GONE"]);
    expect(checkEnv({ ...options(root), json: true, strict: true }).ok).toBe(false);
    planPrune(root).apply();
    expect(unused()).toEqual([]);
  });
});
