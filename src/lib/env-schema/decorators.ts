/** A decorator value: a literal, a function call such as `string(minLength=5)`, or an array. */
export type DecoratorValue = string | number | boolean | DecoratorCall | DecoratorValue[];

/** A function call. Positional arguments go to `args`, `key=value` arguments to `options`. */
export type DecoratorCall = {
  type: "call";
  name: string;
  args: DecoratorValue[];
  options: Record<string, DecoratorValue>;
};

export type Decorator = {
  name: string;
  /**
   * `true` for `@name`, the parsed value for `@name=value`, and a call named after the
   * decorator for the bare form `@name(args)`.
   */
  value: DecoratorValue;
  /** True for the bare call form `@name(args)`. */
  bare: boolean;
};

export type DecoratorLineError = {
  /** 1-based column in the text passed to the parser. */
  column: number;
  message: string;
};

export type DecoratorLine =
  | { decorators: Decorator[]; error: null }
  | { decorators: []; error: DecoratorLineError };

const NAME_START = /[A-Za-z]/;
const NAME_CHAR = /[A-Za-z0-9_]/;
const SPACE = /[ \t]/;
const NUMBER = /^-?\d+(\.\d+)?$/;

class LineError extends Error {
  readonly index: number;
  constructor(index: number, message: string) {
    super(message);
    this.index = index;
  }
}

/** Unquoted text: `true`/`false` become booleans, decimal numbers become numbers. */
const coerce = (text: string): DecoratorValue => {
  if (text === "true") return true;
  if (text === "false") return false;
  if (NUMBER.test(text)) return Number(text);
  return text;
};

/** Deepest nesting of arrays and calls inside one value, such as `[[1]]` (depth 2). */
export const MAX_DEPTH = 32;

/** `name=` at the cursor (sticky), the start of a named option. */
const OPTION = /([A-Za-z][A-Za-z0-9_]*)[ \t]*=(?!=)/y;

/** Cursor-based reader over one line of decorator text. */
class Reader {
  index = 0;
  depth = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }

  /** Read a nested array or call; deep nesting is an error instead of a stack overflow. */
  nested<T>(read: () => T): T {
    if (this.depth >= MAX_DEPTH) this.fail(`values are nested more than ${MAX_DEPTH} levels deep`);
    this.depth++;
    try {
      return read();
    } finally {
      this.depth--;
    }
  }

  get done() {
    return this.index >= this.text.length;
  }
  peek(offset = 0) {
    return this.text[this.index + offset] ?? "";
  }
  fail(message: string, index = this.index): never {
    throw new LineError(index, message);
  }
  skipSpace() {
    while (SPACE.test(this.peek())) this.index++;
  }
  expect(char: string) {
    if (this.peek() !== char) this.fail(`expected "${char}"`);
    this.index++;
  }

  name(): string {
    const start = this.index;
    if (!NAME_START.test(this.peek())) this.fail("expected a name starting with a letter");
    while (NAME_CHAR.test(this.peek())) this.index++;
    return this.text.slice(start, this.index);
  }

  /** A string in `"`, `'` or backticks. A backslash escapes the next character; `\n` is a newline. */
  quoted(): string {
    const quote = this.peek();
    const start = this.index;
    this.index++;
    let out = "";
    while (!this.done) {
      const char = this.peek();
      this.index++;
      if (char === quote) return out;
      if (char === "\\" && !this.done) {
        const next = this.peek();
        this.index++;
        out += next === "n" ? "\n" : next;
        continue;
      }
      out += char;
    }
    return this.fail(`unterminated ${quote} string`, start);
  }

  /** Unquoted text up to one of `stops`; inside parentheses spaces are part of the text. */
  bare(stops: string): string {
    const start = this.index;
    while (!this.done && !stops.includes(this.peek())) this.index++;
    const text = this.text.slice(start, this.index).trim();
    if (!text) this.fail("expected a value", start);
    return text;
  }

  /** A value. `context` decides where unquoted text ends. */
  value(context: "top" | "args" | "array"): DecoratorValue {
    const char = this.peek();
    if (char === '"' || char === "'" || char === "`") return this.quoted();
    if (char === "[") return this.nested(() => this.array());
    if (NAME_START.test(char)) {
      // A name directly followed by "(" is a function call.
      let end = this.index;
      while (NAME_CHAR.test(this.text[end] ?? "")) end++;
      if (this.text[end] === "(") {
        const name = this.name();
        return this.nested(() => this.call(name));
      }
    }
    const stops = context === "top" ? " \t" : context === "args" ? ",)" : ",]";
    return coerce(this.bare(stops));
  }

  array(): DecoratorValue[] {
    this.expect("[");
    const items: DecoratorValue[] = [];
    this.skipSpace();
    if (this.peek() === "]") {
      this.index++;
      return items;
    }
    for (;;) {
      this.skipSpace();
      items.push(this.value("array"));
      this.skipSpace();
      if (this.peek() === ",") {
        this.index++;
        continue;
      }
      this.expect("]");
      return items;
    }
  }

  /** Arguments in parentheses: positional values and `key=value` options, comma separated. */
  call(name: string): DecoratorCall {
    this.expect("(");
    const call: DecoratorCall = { type: "call", name, args: [], options: {} };
    this.skipSpace();
    if (this.peek() === ")") {
      this.index++;
      return call;
    }
    for (;;) {
      this.skipSpace();
      OPTION.lastIndex = this.index;
      const option = OPTION.exec(this.text);
      if (option) {
        this.index += option[0].length;
        this.skipSpace();
        const key = option[1]!;
        if (Object.hasOwn(call.options, key)) this.fail(`duplicate option ${key}`);
        call.options[key] = this.value("args");
      } else {
        call.args.push(this.value("args"));
      }
      this.skipSpace();
      if (this.peek() === ",") {
        this.index++;
        continue;
      }
      if (this.done) this.fail(`unterminated call to ${name}`);
      this.expect(")");
      return call;
    }
  }

  decorator(): Decorator {
    this.expect("@");
    const nameStart = this.index;
    const name = this.name();
    const next = this.peek();
    if (next === "=") {
      this.index++;
      if (this.done || SPACE.test(this.peek())) this.fail(`missing value for @${name}`);
      return { name, value: this.value("top"), bare: false };
    }
    if (next === "(") return { name, value: this.call(name), bare: true };
    if (next && !SPACE.test(next) && next !== "#")
      this.fail(`invalid character in decorator name @${name}`, nameStart);
    return { name, value: true, bare: false };
  }
}

/**
 * Parse the decorators in one comment, given without its leading `#`, such as
 * ` @required @type=string(startsWith="sk_") # note`. Text after a separate `#` is ignored.
 */
export const parseDecoratorLine = (text: string): DecoratorLine => {
  const reader = new Reader(text);
  const decorators: Decorator[] = [];
  try {
    reader.skipSpace();
    if (reader.peek() !== "@") reader.fail('decorator comments start with "@"');
    while (!reader.done) {
      decorators.push(reader.decorator());
      const before = reader.index;
      reader.skipSpace();
      if (reader.done || reader.peek() === "#") break;
      if (reader.index === before) reader.fail("expected a space between decorators");
      if (reader.peek() !== "@") reader.fail('unexpected text; decorators start with "@"');
    }
    return { decorators, error: null };
  } catch (error) {
    if (!(error instanceof LineError)) throw error;
    return { decorators: [], error: { column: error.index + 1, message: error.message } };
  }
};

/** True when a comment (without `#`) is a decorator comment: its first character after spaces is `@`. */
export const isDecoratorComment = (text: string) => text.trimStart().startsWith("@");
