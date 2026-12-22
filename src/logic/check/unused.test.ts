import { describe, expect, it } from "vite-plus/test";
import type { ProfileSnapshot } from "./analysis.ts";
import { findUnusedProfileKeys, unusedProfileIssues, type KeepRules } from "./unused.ts";

const snap = (overrides: Partial<ProfileSnapshot> = {}): ProfileSnapshot => ({
  name: "local",
  profileFile: ".envmng.local",
  rootExampleText: "A=\n",
  centralText: "A=1\nOLD=fake-old\n",
  apps: [],
  ...overrides,
});

const rules = (
  ignored: string[] = [],
  used: Record<string, string[]> = {},
): KeepRules & { scans: (string | null)[] } => {
  const scans: (string | null)[] = [];
  return {
    scans,
    ignored: new Set(ignored),
    usedIn: (consumer) => {
      scans.push(consumer);
      return new Set(used[consumer ?? "*"] ?? []);
    },
  };
};

describe("findUnusedProfileKeys", () => {
  it("lists root keys that the root example does not declare", () => {
    expect(findUnusedProfileKeys(snap(), rules())).toEqual([
      { file: ".envmng.local", example: ".env.example", remove: ["OLD"], kept: [] },
    ]);
  });

  it("does not scan sources when every key is declared", () => {
    const keep = rules();
    expect(findUnusedProfileKeys(snap({ centralText: "A=1\n" }), keep)).toEqual([]);
    expect(keep.scans).toEqual([]);
  });

  it("keeps ignored keys, template references and keys used anywhere in source", () => {
    const files = findUnusedProfileKeys(
      snap({
        centralText: "A=1\nDEBUG=1\nMASTRA_X=1\nREF=1\nEX_REF=1\nCODE=1\nOLD=1\n",
        apps: [{ relPath: "apps/api", exampleText: "B={{EX_REF}}\n", templateText: "B={{REF}}\n" }],
      }),
      rules(["DEBUG", "MASTRA_X"], { "*": ["CODE"] }),
    );
    expect(files[0]).toEqual({
      file: ".envmng.local",
      example: ".env.example",
      remove: ["OLD"],
      kept: [
        { key: "CODE", reason: "source" },
        { key: "DEBUG", reason: "ignored" },
        { key: "EX_REF", reason: "template" },
        { key: "MASTRA_X", reason: "ignored" },
        { key: "REF", reason: "template" },
      ],
    });
  });

  it("compares consumer templates with their own example and that consumer's sources", () => {
    const files = findUnusedProfileKeys(
      snap({
        centralText: "A=1\n",
        apps: [
          {
            relPath: "apps/api",
            exampleText: "A={{A}}\n",
            templateText: "A={{A}}\nGONE=1\nLOCAL_USE=1\nOTHER_USE=1\n",
          },
        ],
      }),
      rules([], { "apps/api": ["LOCAL_USE"], "apps/web": ["OTHER_USE"] }),
    );
    expect(files).toEqual([
      {
        file: "apps/api/.envmng.local",
        example: "apps/api/.env.example",
        remove: ["GONE", "OTHER_USE"],
        kept: [{ key: "LOCAL_USE", reason: "source" }],
      },
    ]);
  });

  it("skips files without an example or without a profile file", () => {
    const files = findUnusedProfileKeys(
      snap({
        rootExampleText: null,
        apps: [{ relPath: "apps/api", exampleText: "A={{A}}\n", templateText: null }],
      }),
      rules(),
    );
    expect(files).toEqual([]);
    expect(findUnusedProfileKeys(snap({ centralText: null }), rules())).toEqual([]);
  });

  it("does not treat a root key as declared because a consumer example uses the same name", () => {
    const files = findUnusedProfileKeys(
      snap({ apps: [{ relPath: "apps/api", exampleText: "OLD=literal\n", templateText: "" }] }),
      rules(),
    );
    expect(files[0]?.remove).toEqual(["OLD"]);
  });
});

describe("findUnusedProfileKeys in one pass", () => {
  const twoApps = (adminTemplate: string) =>
    snap({
      centralText: "A=1\nOLD=fake-old\n",
      apps: [
        { relPath: "web", exampleText: "A={{A}}\n", templateText: "A={{A}}\nOLD={{OLD}}\n" },
        { relPath: "admin", exampleText: "A={{A}}\n", templateText: adminTemplate },
      ],
    });

  it("frees a root key whose only references are placeholders removed in the same run", () => {
    const files = findUnusedProfileKeys(twoApps("A={{A}}\nLEGACY=x-{{OLD}}\n"), rules());
    expect(files.map(({ file, remove }) => `${file}: ${remove.join(",")}`)).toEqual([
      ".envmng.local: OLD",
      "web/.envmng.local: OLD",
      "admin/.envmng.local: LEGACY",
    ]);
  });

  it("keeps the root key while a template line that stays references it", () => {
    // ALIAS is kept by the source scan, so its {{OLD}} still needs the root value.
    const files = findUnusedProfileKeys(
      twoApps("A={{A}}\nALIAS={{OLD}}\n"),
      rules([], { admin: ["ALIAS"] }),
    );
    expect(files[0]).toEqual({
      file: ".envmng.local",
      example: ".env.example",
      remove: [],
      kept: [{ key: "OLD", reason: "template" }],
    });
    expect(files.find(({ file }) => file === "web/.envmng.local")!.remove).toEqual(["OLD"]);
  });

  it("still counts placeholders in comments and in consumer examples", () => {
    const comment = findUnusedProfileKeys(twoApps("A={{A}}\n# was {{OLD}}\n"), rules());
    expect(comment[0]!.kept).toEqual([{ key: "OLD", reason: "template" }]);
  });
});

describe("unusedProfileIssues", () => {
  it("warns once per removable key without values and names the prune command", () => {
    const issues = unusedProfileIssues(
      "local",
      findUnusedProfileKeys(
        snap({ centralText: "A=1\nOLD=fake-old\nDEBUG=1\n" }),
        rules(["DEBUG"]),
      ),
    );
    expect(issues).toEqual([
      {
        severity: "warning",
        code: "unused_in_profile",
        key: "OLD",
        file: ".envmng.local",
        message:
          "Key OLD is in .envmng.local but not in .env.example. Remove with: pnpm envmng prune local",
      },
    ]);
    expect(JSON.stringify(issues)).not.toContain("fake-old");
  });
});
