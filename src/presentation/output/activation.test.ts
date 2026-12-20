import { test, expect, vi, afterEach } from "vite-plus/test";
import type { ActivationReport } from "../../logic/use-cases/activation.ts";
import { watchSummary, watchUpdate } from "./activation.ts";
import { supportsColor } from "./terminal.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});
test("color requires a capable terminal and respects NO_COLOR", () => {
  expect(supportsColor(true, {})).toBe(true);
  expect(supportsColor(false, {})).toBe(false);
  expect(supportsColor(true, { NO_COLOR: "1" })).toBe(false);
  expect(supportsColor(true, { TERM: "dumb" })).toBe(false);
});
test("watch groups warnings and unchanged apps, with details on request", () => {
  vi.stubEnv("NO_COLOR", "1");
  const report: ActivationReport = {
    name: "local",
    current: "local",
    blocked: false,
    schema: [],
    variables: 92,
    types: [],
    files: Array.from({ length: 9 }, (_, i) => ({
      path: i ? "apps/" + i + "/.env" : ".env",
      existing: true,
      missing: [],
      empty: i > 1 ? ["PORT"] : [],
      action: i === 1 ? "update" : "unchanged",
    })),
  };
  expect(watchSummary(report, false)).toBe(`Watching profile: local

  ✓ 8 applications
  ✓ 92 variables
  ⚠ Empty values in 7 applications

Watching for changes...`);
  expect(watchSummary(report, true)).toContain("apps/2/.env  1  PORT");
  const update = (verbose: boolean) =>
    watchUpdate(report, ["apps/1/.envmng.local"], "14:32:01", verbose);
  expect(update(false)).toBe(`  14:32:01  apps/1/.envmng.local changed
  14:32:01  ✓ apps/1/.env updated
  14:32:01  · 7 applications unchanged`);
  expect(update(true)).toContain("· apps/2/.env unchanged");
});
