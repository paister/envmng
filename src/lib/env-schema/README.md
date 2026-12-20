# env-schema

A small, self-contained reader for schema decorator comments in dotenv files, such as `# @required @type=url` above a key. envmng uses it to read schema rules from `.env.example` files. The syntax is compatible with [`@env-spec`](https://varlock.dev/env-spec/overview/), the format used by varlock. It has no dependencies and imports nothing from envmng; `src/architecture.test.ts` enforces this.

It reads **only the comment structure**: which decorators belong to which key, the header and descriptions. Assignment values are not interpreted. envmng reads values with its own parser.

## API

```ts
import { parseDecoratorFile, parseDecoratorLine } from "./index.ts";

const file = parseDecoratorFile(source);
file.header; // Decorator[] from the header block
file.items; // { key, line, description, decorators }[] in file order, duplicates included
file.errors; // { line, column, message }[] for decorator comments that could not be used

parseDecoratorLine(" @required @type=url"); // one comment without its "#"
```

`parseDecoratorFile` never throws. A broken decorator comment is reported in `errors` and only its own decorators are left out. The rest of the file still applies.

A decorator is `{ name, value, bare }`:

| Written                                     | `value`                                                                                    | `bare`  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ | ------- |
| `@required`                                 | `true`                                                                                     | `false` |
| `@required=false`                           | `false`                                                                                    | `false` |
| `@example=3000`                             | `3000`                                                                                     | `false` |
| `@example="3000"`                           | `"3000"`                                                                                   | `false` |
| `@type=url`                                 | `"url"`                                                                                    | `false` |
| `@type=string(startsWith=sk_, minLength=5)` | `{ type: "call", name: "string", args: [], options: { startsWith: "sk_", minLength: 5 } }` | `false` |
| `@type=enum(dev, prod)`                     | `{ type: "call", name: "enum", args: ["dev", "prod"], options: {} }`                       | `false` |
| `@docs("Guide", https://example.test)`      | `{ type: "call", name: "docs", args: ["Guide", "https://example.test"], options: {} }`     | `true`  |
| `@tags=[a, b]`                              | `["a", "b"]`                                                                               | `false` |

## Syntax

**Comments and blocks.** A comment line whose text starts with `@` (after optional spaces) is a decorator comment; any other comment is plain text. Consecutive comment lines form a block. A block attaches to the assignment directly below it. A blank line or a divider (`# ---`, `# ===`, three or more characters) detaches it.

- Detached blocks before the first assignment form the **header**, for example `@defaultRequired`.
- A detached block after the first assignment applies to nothing. If it contains decorators, `errors` reports it, because a stray blank line would otherwise drop rules silently.
- Plain comment lines in an attached block form the item's `description`, joined with newlines. Commented-out assignments such as `# OLD=1` are left out.

**Assignments.** `KEY=…` and `export KEY=…`, with keys made of letters, digits and underscores, not starting with a digit. Values that open a quote without closing it on the same line, or start with `"""` or triple backticks, continue until the closing delimiter. Lines inside such a value are neither comments nor keys.

**Decorators.** Several decorators can share a line, separated by spaces: `# @required @sensitive`. Text after a separate `#` is a comment. Names start with a letter and contain letters, digits and underscores.

- `@name` is shorthand for `@name=true`.
- `@name=value` takes one value, which ends at the next space unless it is quoted or a call.
- `@name(args)` is the bare call form, as in `@docs(…)`.

**Values.**

- Quoted with `"`, `'` or backticks: always a string. A backslash escapes the next character; `\n` is a newline.
- Unquoted: `true` and `false` become booleans, decimal numbers such as `-1.5` become numbers, anything else stays a string.
- `name(…)`: a function call. Arguments are separated by commas. `key=value` arguments go to `options`, others to `args`. Unquoted arguments may contain spaces and symbols and end at `,` or `)`. Calls can nest: `array(enum(a, b))`.
- `[a, b]`: an array.
- Arrays and calls nest at most `MAX_DEPTH` (32) levels deep. Deeper nesting is reported as an error instead of exhausting the stack.

## Untrusted input

The reader is meant for files from any repository, including ones you have not reviewed:

- It never evaluates anything: function calls such as `varlock(…)` are only recorded.
- It never throws on file content. Deep nesting is limited by `MAX_DEPTH`, and the time to read a line grows linearly with its length.
- Option names start with a letter, so a key such as `__proto__` cannot become an option and change an object's prototype. Options are own properties of a plain object.
- It returns text exactly as written, control characters included. Escape it before printing it to a terminal; envmng does this with `printable` in `src/logic/core/printable.ts`.

## Differences from @env-spec/parser

The reference implementation parses the whole file, values included, and throws on the first syntax error. This reader:

- only reads comment structure, so a value that other tools reject does not switch off the schema;
- reports errors per decorator comment, with line and column, and keeps every other rule;
- reports decorators that a blank line or divider separates from their key.

For valid files both produce the same decorators, values and descriptions. `parity.test.ts` checks this against `@env-spec/parser`, which is a devDependency for that test only. Add a fixture there for every new syntax case.

## Tests

| File                 | Covers                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decorators.test.ts` | Every value form, escapes, calls, arrays, trailing comments, each error message with its column, and hostile input (deep nesting, prototype keys, long lines) |
| `file.test.ts`       | Block attachment, header, descriptions, detached decorators, multi-line values, CRLF, duplicates                                                              |
| `parity.test.ts`     | Same result as `@env-spec/parser` for the envmng examples and a fixture with every decorator form                                                             |
