import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { isGeneratedTypes } from "../../logic/core/typegen.ts";

/**
 * Dependency, build and cache dirs. Skipped in every scan, also when Git tracks them; outside
 * a Git repository these are the only build outputs envmng knows to skip.
 */
export const SCAN_SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".angular",
  ".astro",
  ".cache",
  ".docusaurus",
  ".expo",
  ".mastra",
  ".netlify",
  ".next",
  ".nitro",
  ".nuxt",
  ".output",
  ".parcel-cache",
  ".serverless",
  ".svelte-kit",
  ".turbo",
  ".vercel",
  ".vinxi",
  ".vite",
  ".wrangler",
  "dist",
  "build",
  "out",
  "coverage",
  "storybook-static",
]);

/**
 * Test-only dirs — not part of the app runtime env contract.
 * Keys referenced only here should not force entries in `.env.example`.
 */
export const SCAN_SKIP_TEST_DIRS = new Set([
  "tests",
  "test",
  "__tests__",
  "e2e",
  "spec",
  "__mocks__",
]);

const SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

/** `*.test.ts`, `*.spec.tsx`, … */
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Vite `import.meta.env` builtins — not expected in .env.example. */
export const VITE_META_BUILTINS = new Set(["MODE", "DEV", "PROD", "SSR", "BASE_URL"]);

const ACCESS =
  /(process\.env|import\.meta\.env)(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*["']([A-Za-z_][A-Za-z0-9_]*)["']\s*\])/g;

export type SourceReference = { key: string; file: string; line: number; column: number };

/** Positions refer to the start of the access. Avoid computing them for key-only audits. */
export const extractEnvKeysFromSource = (
  text: string,
  onMatch?: (key: string, line: number, column: number) => void,
): Set<string> => {
  const keys = new Set<string>();
  let line = 1;
  let start = 0;
  let newline = text.indexOf("\n");
  for (const match of text.matchAll(ACCESS)) {
    const key = match[2] ?? match[3];
    if (match[1] === "import.meta.env" && VITE_META_BUILTINS.has(key)) continue;
    keys.add(key);
    if (!onMatch) continue;
    while (newline >= 0 && newline < match.index) {
      line++;
      start = newline + 1;
      newline = text.indexOf("\n", start);
    }
    onMatch(key, line, match.index - start + 1);
  }
  return keys;
};

export type ListSourceOptions = {
  /** Include `tests/`, `*.test.ts`, etc. Default false (runtime contract only). */
  includeTests?: boolean;
};

const shouldSkipDir = (name: string, includeTests: boolean): boolean => {
  if (SCAN_SKIP_DIRS.has(name)) return true;
  if (!includeTests && SCAN_SKIP_TEST_DIRS.has(name)) return true;
  return false;
};

const isSource = (name: string, includeTests: boolean) =>
  SOURCE_EXTS.has(extname(name)) && (includeTests || !TEST_FILE_RE.test(name));

/**
 * Files under `dir` that Git tracks or would track: tracked files plus untracked files that
 * no ignore rule (.gitignore, .git/info/exclude, global excludes) matches. Paths are relative
 * to `dir`, with `/`. Null when `dir` is not inside a Git work tree or Git is not installed.
 */
export const gitVisibleFiles = (dir: string): string[] | null => {
  const result = spawnSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "."],
    { cwd: dir, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, windowsHide: true },
  );
  if (result.error || result.status !== 0) return null;
  return [...new Set(result.stdout.split("\0").filter(Boolean))];
};

const walkSourceFiles = (dir: string, includeTests: boolean): string[] => {
  const out: string[] = [];
  const walk = (current: string) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const name = entry.name;
      const full = join(current, name);
      if (entry.isDirectory()) {
        if (shouldSkipDir(name, includeTests)) continue;
        walk(full);
        continue;
      }
      if (entry.isFile() && isSource(name, includeTests)) out.push(full);
    }
  };
  walk(dir);
  return out;
};

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * Recursively list source file paths under `dir`. Inside a Git repository, files that Git
 * ignores are skipped, so build output such as `.mastra/` stays out of the scan. The skip
 * lists apply in both cases.
 */
export const listSourceFiles = (dir: string, options: ListSourceOptions = {}): string[] => {
  const includeTests = Boolean(options.includeTests);
  if (!existsSync(dir)) return [];
  try {
    if (statSync(dir).isFile()) return SOURCE_EXTS.has(extname(dir)) ? [dir] : [];
  } catch {
    return [];
  }
  const visible = gitVisibleFiles(dir);
  if (visible === null) return walkSourceFiles(dir, includeTests).sort();
  return visible
    .filter((path) => {
      const parts = path.split("/");
      const name = parts.pop()!;
      return (
        parts.every((part) => !shouldSkipDir(part, includeTests)) && isSource(name, includeTests)
      );
    })
    .map((path) => join(dir, path))
    .filter(isFile)
    .sort();
};

/**
 * Union of env keys referenced under an app (or any) directory. Typed `env.ts` files that
 * envmng generated are skipped: they read every key their `.env.example` declares, so counting
 * them would keep removed keys alive and hide unused ones.
 */
export const collectUsedEnvKeys = (
  dir: string,
  options: {
    /** Keys to leave out, such as a `Set` or a pattern filter. */
    ignore?: { has(key: string): boolean };
    includeTests?: boolean;
    onReference?: (ref: SourceReference) => void;
  } = {},
): { keys: Set<string>; filesScanned: number } => {
  const ignore = options.ignore ?? new Set<string>();
  const keys = new Set<string>();
  const files = listSourceFiles(dir, { includeTests: options.includeTests });
  let filesScanned = 0;
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (isGeneratedTypes(text)) continue;
    filesScanned++;
    const { onReference } = options;
    const matches = extractEnvKeysFromSource(
      text,
      onReference
        ? (key, line, column) => {
            if (!ignore.has(key)) onReference({ key, file, line, column });
          }
        : undefined,
    );
    for (const key of matches) {
      if (ignore.has(key)) continue;
      keys.add(key);
    }
  }
  return { keys, filesScanned };
};

/**
 * Keys referenced anywhere under `root`, tests included, and per consumer directory. Scans the
 * workspace once; a reference counts for the consumer whose directory contains the file.
 */
export const collectWorkspaceUsage = (
  root: string,
  consumers: readonly { dir: string; relPath: string }[],
): { anywhere: Set<string>; byConsumer: Map<string, Set<string>> } => {
  const byConsumer = new Map(consumers.map(({ relPath }) => [relPath, new Set<string>()]));
  const { keys } = collectUsedEnvKeys(root, {
    includeTests: true,
    onReference: ({ key, file }) => {
      const owner = consumers.find(({ dir }) => file.startsWith(dir + sep));
      if (owner) byConsumer.get(owner.relPath)!.add(key);
    },
  });
  return { anywhere: keys, byConsumer };
};
