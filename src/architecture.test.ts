import { readFileSync, readdirSync } from "node:fs";
import { join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { preProcessFile } from "typescript";
import { test, expect } from "vite-plus/test";

test("modules respect their layers, libraries stay self-contained, only presentation prints", () => {
  const root = fileURLToPath(new URL(".", import.meta.url));
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const file = name.split(sep).join("/");
    if (!file.endsWith(".ts") || file.endsWith(".test.ts") || !file.includes("/")) continue;
    const source = readFileSync(join(root, file), "utf8");
    const ui = file.startsWith("presentation/");
    const useCase = file.startsWith("logic/use-cases/");
    const infra = file.startsWith("infrastructure/");
    const lib = file.startsWith("lib/");
    // The runtime ships to applications: it stays self-contained, and only its Node.js
    // loader may use Node.js modules, so the rest also runs in browsers and edge runtimes.
    const runtime = file.startsWith("runtime/");
    if (!ui) expect(source, file).not.toMatch(/\b(console\.|process\.exit)/);
    for (const { fileName } of preProcessFile(source).importedFiles) {
      const target = fileName.startsWith(".")
        ? posix.join(posix.dirname(file), fileName)
        : fileName;
      if (!ui) expect(target, file).not.toMatch(/^(presentation\/|yargs\b)/);
      if (!infra && file !== "runtime/node.ts")
        expect(target, file).not.toMatch(/^(node:)?(fs|child_process)\b/);
      if (runtime) {
        const allowed = fileName.startsWith(".")
          ? target.startsWith("runtime/")
          : file === "runtime/node.ts" && /^node:(fs|path)$/.test(fileName);
        expect(allowed, `${file} imports ${fileName}`).toBe(true);
      }
      if (!ui && !useCase) expect(target, file).not.toMatch(/^logic\/use-cases\//);
      if (!ui && !useCase && !infra) expect(target, file).not.toMatch(/^infrastructure\//);
      // The reference parser is only for parity tests.
      expect(target, file).not.toMatch(/^@env-spec\//);
      // Libraries are self-contained: relative imports stay inside their own directory.
      if (lib) {
        const own = file.split("/").slice(0, 2).join("/") + "/";
        expect(fileName.startsWith(".") ? target.startsWith(own) : false, file).toBe(true);
      }
    }
  }
});
