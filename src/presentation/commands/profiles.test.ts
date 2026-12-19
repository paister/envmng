import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { openPromptSession } from "../cli/prompt.ts";
import { confirmProd, confirmYes } from "../interactive/confirm.ts";
import { readActiveEnv } from "../../infrastructure/workspace/config.ts";
import { switchProfile } from "./profiles.ts";

vi.mock("../cli/prompt.ts", () => ({ openPromptSession: vi.fn() }));
vi.mock("../interactive/confirm.ts", () => ({ confirmProd: vi.fn(), confirmYes: vi.fn() }));

describe("switch", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "envmng-switch-"));
    writeFileSync(join(root, ".envmng.local"), "KEY=private-local");
    writeFileSync(join(root, ".envmng.prod"), "KEY=private-prod");
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    rmSync(root, { recursive: true, force: true });
  });
  const select = (choice: string) => {
    const close = vi.fn();
    vi.mocked(openPromptSession).mockReturnValue({
      ask: vi.fn(),
      askUntil: async (_, validate) => {
        expect(() => validate("unknown")).toThrow();
        validate(choice);
        return choice;
      },
      close,
    });
    return close;
  };
  it("previews the numbered selection before confirming", async () => {
    const close = select("1");
    vi.mocked(confirmYes).mockImplementation(async () => {
      expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Environment preview"));
      expect(existsSync(join(root, ".env"))).toBe(false);
      return true;
    });
    await switchProfile(root, true);
    expect(close).toHaveBeenCalledOnce();
    expect(readActiveEnv(root)).toBe("local");
    expect(readFileSync(join(root, ".env"), "utf8")).toContain("KEY=private-local");
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain("private-");
  });
  it.each(["", "prod", "local"])("leaves files alone on cancellation for %s", async (choice) => {
    select(choice);
    vi.mocked(confirmProd).mockResolvedValue(false);
    vi.mocked(confirmYes).mockResolvedValue(false);
    await expect(switchProfile(root, false)).rejects.toThrow("Aborted");
    expect(confirmProd).toHaveBeenCalledTimes(choice === "prod" ? 1 : 0);
    expect(confirmYes).toHaveBeenCalledTimes(choice === "local" ? 1 : 0);
    expect(readActiveEnv(root)).toBeNull();
    expect(existsSync(join(root, ".env"))).toBe(false);
  });
});
