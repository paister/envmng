/** File at the workspace root that lists keys the source scan leaves out. */
export const IGNORE_FILE = ".envmngignore";

/** A key such as `DEBUG`, or a prefix pattern such as `MASTRA_*`. */
const ENTRY = /^[A-Za-z_][A-Za-z0-9_]*\*?$/;

/** Matches keys against exact names and `PREFIX*` patterns. */
export type KeyFilter = { has(key: string): boolean };

/**
 * Read `.envmngignore`: one key or `PREFIX*` pattern per line; blank lines and lines starting
 * with `#` are skipped. Throws on any other line, naming the line number.
 */
export const parseIgnoreFile = (text: string): string[] =>
  text.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return [];
    if (!ENTRY.test(line))
      throw new Error(
        `${IGNORE_FILE} line ${index + 1}: expected a key such as DEBUG or a prefix such as MASTRA_*`,
      );
    return [line];
  });

/** A filter for exact keys and `PREFIX*` patterns. */
export const keyFilter = (patterns: Iterable<string>): KeyFilter => {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const pattern of patterns) {
    if (pattern.endsWith("*")) prefixes.push(pattern.slice(0, -1));
    else exact.add(pattern);
  }
  return { has: (key) => exact.has(key) || prefixes.some((prefix) => key.startsWith(prefix)) };
};
