import { readFileSync, readdirSync } from "node:fs";
import { join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { preProcessFile } from "typescript";
import { test, expect } from "vite-plus/test";

test("domain modules stay independent and only presentation owns terminal output", () => {
  const root = fileURLToPath(new URL(".", import.meta.url));
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const file = name.split(sep).join("/");
    if (!file.endsWith(".ts") || file.endsWith(".test.ts") || !file.includes("/")) continue;
    const source = readFileSync(join(root, file), "utf8");
    const ui = file.startsWith("presentation/");
    const useCase = file.startsWith("logic/use-cases/");
    const infra = file.startsWith("infrastructure/");
    if (!ui) expect(source, file).not.toMatch(/\b(console\.|process\.exit)/);
    for (const { fileName } of preProcessFile(source).importedFiles) {
      const target = fileName.startsWith(".")
        ? posix.join(posix.dirname(file), fileName)
        : fileName;
      if (!ui) expect(target, file).not.toMatch(/^(presentation\/|yargs\b)/);
      if (!infra) expect(target, file).not.toMatch(/^(node:)?(fs|child_process)\b/);
      if (!ui && !useCase) expect(target, file).not.toMatch(/^logic\/use-cases\//);
      if (!ui && !useCase && !infra) expect(target, file).not.toMatch(/^infrastructure\//);
    }
  }
});
