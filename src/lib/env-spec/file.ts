import { isDecoratorComment, parseDecoratorLine, type EnvSpecDecorator } from "./decorators.ts";

export type EnvSpecItem = {
  key: string;
  /** 1-based line of the assignment. */
  line: number;
  /** Plain comment lines directly above the item, joined with newlines. */
  description: string;
  decorators: EnvSpecDecorator[];
};

export type EnvSpecError = {
  /** 1-based line and column in the file. */
  line: number;
  column: number;
  message: string;
};

export type EnvSpecFile = {
  /** Decorators from comment blocks before the first item that are not attached to an item. */
  header: EnvSpecDecorator[];
  /** Every assignment in file order, duplicates included. */
  items: EnvSpecItem[];
  /** Decorator comments that could not be parsed or attached; their decorators are left out. */
  errors: EnvSpecError[];
};

const ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=(.*)$/;
const DIVIDER = /^#[ \t]*(-{3,}|={3,})/;
/** A commented-out assignment such as `# KEY=value`; not part of a description. */
const COMMENTED_ITEM = /^[ \t]*(?:export[ \t]+)?[A-Za-z_][A-Za-z0-9_]*[ \t]*=/;

type Comment = { line: number; text: string };

/**
 * Where a multi-line value ends: `"""` and triple backticks close on a line with the same
 * delimiter; a single quote character closes at its next unescaped occurrence.
 */
const openValue = (value: string): ((line: string) => boolean) | null => {
  const text = value.trimStart();
  for (const fence of ['"""', "```"]) {
    if (text.startsWith(fence)) {
      return text.slice(3).includes(fence) ? null : (line) => line.includes(fence);
    }
  }
  const quote = text[0];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  const closes = (rest: string) => {
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "\\") i++;
      else if (rest[i] === quote) return true;
    }
    return false;
  };
  return closes(text.slice(1)) ? null : closes;
};

/**
 * Read the `@env-spec` structure of a dotenv file: header decorators, and for each
 * assignment its description and decorators. Values are not interpreted.
 *
 * A comment block attaches to the assignment directly below it. A blank line or a divider
 * (`# ---`, `# ===`) detaches it. Detached blocks before the first assignment form the header.
 */
export const parseEnvSpecFile = (source: string): EnvSpecFile => {
  const header: EnvSpecDecorator[] = [];
  const items: EnvSpecItem[] = [];
  const errors: EnvSpecError[] = [];
  let block: Comment[] = [];
  let inValue: ((line: string) => boolean) | null = null;

  const decoratorsOf = (comments: Comment[]) => {
    const decorators: EnvSpecDecorator[] = [];
    for (const { line, text } of comments) {
      if (!isDecoratorComment(text)) continue;
      const parsed = parseDecoratorLine(text);
      if (parsed.error) {
        // +1 for the "#" that was removed from the text.
        errors.push({ line, column: parsed.error.column + 1, message: parsed.error.message });
      } else decorators.push(...parsed.decorators);
    }
    return decorators;
  };
  const detach = () => {
    if (block.length && !items.length) header.push(...decoratorsOf(block));
    else {
      // After the first item, a detached block applies to nothing: say so instead of ignoring it.
      const stray = block.find(({ text }) => isDecoratorComment(text));
      if (stray)
        errors.push({
          line: stray.line,
          column: 1,
          message:
            "decorators are not attached to a key; remove the blank line or divider below them",
        });
    }
    block = [];
  };

  const lines = source.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = index + 1;
    if (inValue) {
      if (inValue(raw)) inValue = null;
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed) return detach();
    if (trimmed.startsWith("#")) {
      if (DIVIDER.test(trimmed)) return detach();
      block.push({ line, text: trimmed.slice(1) });
      return;
    }
    const assignment = ASSIGNMENT.exec(raw);
    if (!assignment) {
      block = [];
      return;
    }
    const description = block
      .filter(({ text }) => !isDecoratorComment(text) && !COMMENTED_ITEM.test(text))
      .map(({ text }) => text.replace(/^ /, "").trimEnd())
      .join("\n")
      .trim();
    items.push({ key: assignment[1]!, line, description, decorators: decoratorsOf(block) });
    block = [];
    inValue = openValue(assignment[2]!);
  });
  detach();
  return { header, items, errors };
};
