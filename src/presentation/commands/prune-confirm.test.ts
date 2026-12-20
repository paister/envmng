import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AbortedError } from "../../logic/core/errors.ts";
import { confirmByTyping, confirmYes } from "../interactive/confirm.ts";
import { pruneEnv } from "./prune.ts";

vi.mock("../interactive/confirm.ts", () => ({ confirmByTyping: vi.fn(), confirmYes: vi.fn() }));

const workspace = () => {
  const root = mkdtempSync(join(tmpdir(), "envmng-prune-confirm-"));
  const files: Record<string, string> = {
    ".env.example": "A=\n",
    ".envmng.local": "A=1\nOLD=fake-local\n",
    ".envmng.prod": "A=2\nOLD=fake-prod\n",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return { root, read: (file: string) => readFileSync(join(root, file), "utf8") };
};

describe("prune confirmation", () => {
  let output: string[];
  beforeEach(() => {
    output = [];
    vi.spyOn(console, "log").mockImplementation((line = "") => void output.push(String(line)));
  });
  afterEach(() => vi.resetAllMocks());

  it("asks [y/N] without --yes and writes only after yes", async () => {
    const { root, read } = workspace();
    vi.mocked(confirmYes).mockResolvedValueOnce(false);
    await expect(pruneEnv({ root, name: "local", dryRun: false, yes: false })).rejects.toThrow(
      AbortedError,
    );
    expect(read(".envmng.local")).toBe("A=1\nOLD=fake-local\n");
    expect(existsSync(join(root, ".envmng.local.bak"))).toBe(false);
    expect(vi.mocked(confirmYes).mock.calls[0]?.[0]).toMatch(
      /Remove 1 key from 1 file\?.*\[y\/N\]/,
    );

    vi.mocked(confirmYes).mockResolvedValueOnce(true);
    await pruneEnv({ root, name: "local", dryRun: false, yes: false });
    expect(read(".envmng.local")).toBe("A=1\n");
    expect(confirmByTyping).not.toHaveBeenCalled();
  });

  it("makes prod type its name even with --yes and covers every profile in the run", async () => {
    const { root, read } = workspace();
    vi.mocked(confirmByTyping).mockResolvedValueOnce(false);
    await expect(pruneEnv({ root, dryRun: false, yes: true })).rejects.toThrow(AbortedError);
    expect(read(".envmng.local")).toBe("A=1\nOLD=fake-local\n");
    expect(vi.mocked(confirmByTyping).mock.calls[0]?.slice(0, 2)).toEqual([
      "prod",
      "\nRemove 2 keys from 2 files, including the PRODUCTION profile?\nType prod to confirm: ",
    ]);

    vi.mocked(confirmByTyping).mockResolvedValueOnce(true);
    await pruneEnv({ root, dryRun: false, yes: true });
    expect([read(".envmng.local"), read(".envmng.prod")]).toEqual(["A=1\n", "A=2\n"]);
    expect(confirmYes).not.toHaveBeenCalled();
    expect(output.join("\n")).not.toMatch(/fake-/);
  });

  it("does not ask for a dry run or when nothing is left to remove", async () => {
    const { root } = workspace();
    await pruneEnv({ root, name: "prod", dryRun: true, yes: false });
    writeFileSync(join(root, ".envmng.prod"), "A=2\n");
    await pruneEnv({ root, name: "prod", dryRun: false, yes: false });
    expect(confirmByTyping).not.toHaveBeenCalled();
    expect(confirmYes).not.toHaveBeenCalled();
    expect(output.join("\n")).toMatch(/Nothing to prune\./);
  });
});
