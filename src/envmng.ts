#!/usr/bin/env node

import { failure } from "./presentation/output/terminal.ts";
import { runCli } from "./presentation/cli/index.ts";
import { findMonorepoRoot } from "./infrastructure/workspace/root.ts";

const main = async () => {
  const root = findMonorepoRoot(process.cwd());
  await runCli(root);
};

main().catch((error) => {
  failure(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
