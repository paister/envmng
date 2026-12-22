/**
 * Parse dotenv text the way the `dotenv` package (v16) does, so the runtime reads the `.env`
 * that `envmng set` writes without depending on it. Ported from dotenv's `parse`
 * (BSD-2-Clause, https://github.com/motdotla/dotenv); parity tests compare both.
 *
 * - `KEY=value`, `export KEY=value` and `KEY: value`; keys may contain letters, digits, `_`, `.`, `-`.
 * - Single, double and backtick quotes are removed; double quotes expand `\n` and `\r`.
 * - Quoted values may span lines; ` # comment` after a value is removed.
 * - The last assignment of a key wins. Variables are not expanded.
 */
const LINE =
  /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

export const parseDotenv = (source: string): Record<string, string> => {
  const out: Record<string, string> = Object.create(null);
  const text = source.replace(/\r\n?/g, "\n");
  LINE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINE.exec(text)) !== null) {
    let value = (match[2] ?? "").trim();
    const quote = value[0];
    value = value.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
    if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    out[match[1]!] = value;
  }
  return out;
};
