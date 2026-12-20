import { describe, expect, it } from "vite-plus/test";
import { keyFilter, parseIgnoreFile } from "./ignore.ts";

describe("parseIgnoreFile", () => {
  it("reads keys and prefix patterns, skipping blank lines and comments", () => {
    expect(parseIgnoreFile("# read by libraries\r\nDEBUG\n\n  MASTRA_*  \n# NODE_ENV\n")).toEqual([
      "DEBUG",
      "MASTRA_*",
    ]);
  });

  it.each(["bad key", "*", "MASTRA_*_X", "1KEY", "apps/ai/", "DEBUG # note"])(
    "rejects %j with its line number",
    (entry) => {
      expect(() => parseIgnoreFile(`DEBUG\n${entry}\n`)).toThrow(
        ".envmngignore line 2: expected a key such as DEBUG or a prefix such as MASTRA_*",
      );
    },
  );
});

describe("keyFilter", () => {
  it("matches exact keys and prefixes only", () => {
    const filter = keyFilter(["DEBUG", "MASTRA_*"]);
    expect(filter.has("DEBUG")).toBe(true);
    expect(filter.has("DEBUG_SQL")).toBe(false);
    expect(filter.has("MASTRA_")).toBe(true);
    expect(filter.has("MASTRA_BUILD_SKIP_INSTALL")).toBe(true);
    expect(filter.has("MASTRA")).toBe(false);
    expect(keyFilter([]).has("DEBUG")).toBe(false);
  });
});
