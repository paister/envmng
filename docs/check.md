# Profile validation and troubleshooting

[Documentation home](./index.md) · [Getting started](./getting-started.md) · [CLI reference](./cli.md#check) · [Workflows](./workflows.md)

`check` compares profiles with examples and static consumer source references with declarations. It is read-only unless repairs are requested and never activates a profile. For flags and exit status, see the [CLI reference](./cli.md#check).

For a single key, [inspect](./cli.md#inspect) traces template aliases and static source locations. For a cross-app overview, use [matrix](./cli.md#matrix). Add [`--json`](./cli.md#json-output) to `check` for structured CI reports.

## Choose the scope

```bash
pnpm exec envmng check local
pnpm exec envmng check
```

A named check validates that profile; an unnamed check discovers profiles from root and consumer `.envmng.<name>` files. Examples alone do not create profiles. With none found, the unnamed check fails before scanning sources: create a profile first.

Source comparison runs once across all consumers. Its findings merge into a single-profile report or appear in a trailing `source` node for multiple profiles. Consumer discovery follows the [CLI scope](./cli.md#files-and-scope).

## Troubleshoot findings

Errors always fail; warnings fail only in strict mode.

| Code                     | Level   | Resolution                                                                                                                                                                                 |
| ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `missing_central`        | Error   | Restore root `.env.example` if needed, run `pnpm exec envmng create <name>`, then fill private values.                                                                                     |
| `missing_app_template`   | Error   | Run `pnpm exec envmng create <name>` to copy missing templates without replacing existing files.                                                                                           |
| `unresolved_placeholder` | Error   | Add the referenced key to the central profile, or correct/remove the consumer placeholder.                                                                                                 |
| `used_missing`           | Error   | Source uses a key absent from the consumer example. Confirm the runtime contract, declare `KEY={{KEY}}` in the example and profile templates (or use repairs), then supply central values. |
| `required_empty`         | Error   | A key marked `@required` is missing or empty: in the central profile for root rules, or after rendering a consumer template for app rules. Fill it, or mark the key `@optional`. |
| `invalid_type`           | Error   | A central value, or a rendered consumer value, does not match its `@type` rule. Run with `-v` to see the rule, then correct the value or the schema. The value itself is never printed. |
| `empty_value`            | Warning | A central value referenced by a consumer placeholder is blank, `""`, or `''`. Fill it or confirm the empty value is intentional.                                                           |
| `drift_central_key`      | Warning | Add the missing root example key to the central profile with an appropriate value. Repairs copy the sample.                                                                                |
| `drift_app_key`          | Warning | Add the missing consumer example assignment to its profile template. Repairs copy the example value.                                                                                       |
| `missing_root_example`   | Warning | Restore a root catalogue with empty/safe samples. Central drift cannot be checked; creation requires this file.                                                                            |
| `deprecated_key`         | Warning | A root key marked `@deprecated` is still referenced by a consumer template, or an app key marked `@deprecated` is still set in its template. Move to the replacement named in the message. |
| `invalid_schema`         | Warning | A decorator comment in a root or consumer `.env.example` cannot be read (the message gives line and column), is separated from its key by a blank line or divider, names an unknown `@type` (with a suggestion such as "did you mean port?"), or cannot be applied (for example an invalid `matches` pattern). Only the affected rules are skipped; fix the schema. |
| `unused_in_profile`      | Warning | A profile file sets a key that its `.env.example` does not declare, and neither `.envmngignore`, the source scan nor, for root profiles, a `{{KEY}}` in a consumer template keeps it. Typically left over after a key was removed from the examples. Run [`prune <name>`](./cli.md#prune) to remove it, or declare the key in the example if it is still needed. |
| `declared_unused`        | Warning | **Opt-in** (`--unused`). Check dynamic access, shared packages, and external configuration before removing a declaration; detection is not proof that a key is unused.                     |

Drift compares key presence, not values. Extra profile keys are reported separately as `unused_in_profile`. Empty-value warnings cover referenced central keys only—not every central value or literal consumer assignment. See the [CLI reference](./cli.md#check) for expanded diagnostic output and source-only exclusions.

## Describe keys with schema decorators

The root `.env.example` can carry a schema in decorator comments. The syntax is compatible with [`@env-spec`](https://varlock.dev/env-spec/overview/), so schemas written for varlock work too. Comments directly above a key describe it; decorators start with `@`. A header block, separated by `# ---` or a blank line, sets defaults for the whole file.

The [schema example](https://github.com/paister/envmng/tree/main/examples/schema) contains this root `.env.example`, a valid and a broken profile, and the expected `check` output:

```dotenv
# @defaultRequired=false
# ---

# Connection string for the main database
# @required @sensitive @type=url
# @docs(https://www.postgresql.org/docs/current/libpq-connect.html)
DATABASE_URL=

# Port the API listens on
# @type=port(min=1024) @example=3000
PORT=

# @type=enum(debug, info, warn, error) @example=info
LOG_LEVEL=

# Secret for signing session cookies
# @required @sensitive @type=string(minLength=32)
SESSION_SECRET=

# @type=boolean @example=false
ENABLE_METRICS=

# Former name of DATABASE_URL
# @deprecated="use DATABASE_URL"
DB_HOST=
```

To declare a new key together with its rule, use [`envmng add`](./cli.md#add) with `--schema "@required @type=url"`; the value is checked before anything is written. To start from existing values, run [`envmng schema`](./cli.md#schema). It suggests `@required`, `@sensitive` and simple `@type` rules from your profiles, for the root and every app, and adds them with `--write`. The [example README](https://github.com/paister/envmng/tree/main/examples/schema#start-a-schema-from-existing-values) shows the output.

envmng validates the selected central profile against these decorators.

### Rules for app values

A consumer `.env.example` takes decorators the same way. Its rules apply to the consumer's values **after rendering**, that is, the value that `set` writes to that app's `.env`. This covers values that the root cannot describe:

```dotenv
# Public address of the API, built from the shared port
# @required @type=url
API_BASE_URL=http://localhost:{{PORT}}/api

# Only this app uses it, so it has no root entry
# @type=enum(json, pretty)
LOG_FORMAT=json
```

- A composed value such as `https://{{HOST_IP}}/api` is checked as a whole, so the app can require a `url` while the root describes `HOST_IP` with its own rule.
- An app-only value such as `LOG_FORMAT=json` is checked even though the root has no such key.
- A key that only passes a shared value through, such as `PORT={{PORT}}` or `DB={{DATABASE_URL}}`, is already checked by the root rule and needs no app rule.
- A consumer key with an unresolved placeholder is reported as `unresolved_placeholder` and skipped by the schema check.
- App findings name the consumer template, for example `apps/api/.envmng.local`. An app-level `@deprecated` warns while that template still sets a non-empty value.

| Decorator | Effect in envmng |
| --- | --- |
| `@required`, `@optional` | `required_empty` when a required value is missing or empty. Keys are optional unless the header sets `@defaultRequired`. |
| `@type=…` | `invalid_type` when a non-empty value fails the rule. Empty values are only checked by `@required`. |
| `@sensitive`, `@public` | Recorded for `inspect`. Header default: `@defaultSensitive`. envmng never prints values either way. |
| `@deprecated`, `@deprecated="message"` | `deprecated_key` while a consumer template still references the key. |
| `@example`, `@docs(…)` | Shown by `inspect`. |

Supported types and options. The [schema reference](./schema.md) shows every decorator, type and option with example values and the result `check` reports for each:

| Type | Options | Accepts |
| --- | --- | --- |
| `string` | `minLength`, `maxLength`, `startsWith`, `endsWith`, `matches` (regular expression) | Any text |
| `number` | `min`, `max`, `isInt` | Decimal numbers, optionally with exponent |
| `boolean` | | `true`, `false`, `1`, `0`, `yes`, `no`, `on`, `off` (any case) |
| `url` | | Absolute URLs with any scheme, such as `https://…` or `postgres://…` |
| `email` | | Addresses of the form `name@domain.tld` |
| `port` | `min`, `max` | Integers from 0 to 65535 |
| `enum` | members as arguments | Exactly one of the listed members |

Values are decoded the way dotenv loads them, so quotes and inline comments are removed before validation. Other decorators from varlock, such as `@import`, and function values like `varlock(…)` are accepted without effect, so an existing varlock schema still loads. The varlock types `domain`, `ip`, `semver`, `isoDate`, `timeZone`, `uuid`, `md5`, `simpleObject`, `duration`, `array` and `record` are accepted but not checked; `inspect` marks them as not checked. Any other type name is probably a typo and produces an `invalid_schema` warning.

envmng reads decorators with its own reader, [env-schema](https://github.com/paister/envmng/tree/main/src/lib/env-schema), which is tested for compatibility with the `@env-spec` reference parser. It only reads comments, so an unusual value elsewhere in the file does not switch off the schema, and a broken decorator comment only skips its own rules. Keep decorators directly above their key: a blank line or divider in between detaches them and produces a warning.

An empty required value is reported once. A required central key that is empty yields `required_empty` at the root, not again for app keys built from it, and replaces the `empty_value` warning. When only an app rule requires a value, the app's `required_empty` replaces `empty_value` for that template.

Schema findings appear in `check`. `set`, `watch` and `run` evaluate them too: `set --strict` and `run --strict` refuse to proceed on any finding, `watch` blocks on errors, and a plain `set` or `run` prints them as warnings. `run` checks root rules, and with `--app` also the rules of that app only.

## Apply repairs with `--fix`

| Finding             | Repair                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `used_missing`      | Upsert `KEY={{KEY}}` in the consumer example and **all its existing profile templates**. Add `KEY=` to the root example if it exists and lacks the key. |
| `drift_app_key`     | Copy a missing assignment from the consumer example into the affected existing profile template.                                                        |
| `drift_central_key` | Copy a missing assignment from the root example into the affected existing central profile.                                                             |

**A named check is not a write boundary:** source-driven repairs affect every existing profile in that consumer and can overwrite literal/custom assignments for the key. Review examples and private profile diffs.

Repairs do not:

- Create missing profile files or a missing root example; use `create` after restoring the root example.
- Generate secrets, fill existing empty values, remove unused keys (use [`prune`](./cli.md#prune)), render `.env`, or activate a profile.
- Repeat until clean. One pass runs, then changed files are re-analyzed; new drift may require another pass.

Copied samples may not be usable values. A repair can leave missing central values or strict-mode warnings, so inspect the resulting report and edit private profiles before activation. Source-scan exclusions also constrain source-driven repairs; see [CLI flags](./cli.md#check).

Supply real values by editing private profiles or using [`add`](./cli.md#add), which leaves new example values empty and does not activate a profile. Prefer an editor for secrets to avoid command-line exposure. After checking, activate explicitly with `set <name>`.

## Understand source-scan limits

The scanner recursively reads `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts`, and `.cts` files under each consumer. It detects `process.env.KEY`, `process.env["KEY"]`, and the equivalent `import.meta.env` forms. `MODE`, `DEV`, `PROD`, `SSR`, and `BASE_URL` are ignored for `import.meta.env` only.

Inside a Git repository, the scanner reads only files that Git tracks or would track: untracked files that `.gitignore`, `.git/info/exclude` or your global excludes ignore are skipped. Build output that tools write into the app, such as `.mastra/`, therefore stays out of the scan as long as it is ignored. A tracked file is scanned even if an ignore pattern matches it. Git submodules are not scanned.

Dependency, build and cache directories are always skipped, in a Git repository and outside one: `node_modules`, `dist`, `build`, `out`, `coverage`, `storybook-static`, `.git`, `.angular`, `.astro`, `.cache`, `.docusaurus`, `.expo`, `.mastra`, `.netlify`, `.next`, `.nitro`, `.nuxt`, `.output`, `.parcel-cache`, `.serverless`, `.svelte-kit`, `.turbo`, `.vercel`, `.vinxi`, `.vite` and `.wrangler`.

Tests are excluded by default: `tests/`, `test/`, `__tests__/`, `e2e/`, `spec/`, `__mocks__/`, and test/spec JS/TS filenames. Dependency/build exclusions remain even when tests are included.

### Ignore keys that only libraries read

Some keys appear in your sources but are not part of your app's configuration, for example `DEBUG` or keys of a framework that are read in code you copied or generated. List them in a `.envmngignore` file at the workspace root and commit it, so `check` neither reports them as `used_missing` nor adds them with `--fix`:

```text
# Read by libraries, not configured by us
DEBUG
MASTRA_*
```

Each line is one key, or a prefix ending in `*`. Blank lines and lines starting with `#` are skipped; any other line makes `check` fail with its line number. `.envmngignore` also protects these keys in profiles: `check` does not report them as `unused_in_profile` and [`prune`](./cli.md#prune) keeps them. `--ignore KEY` adds keys for one run, only for the source comparison. Neither affects other profile findings.

This is a text/regex scan, not runtime or dependency analysis:

- Dynamic keys, destructuring, and JavaScript aliases are not detected.
- Matching comments or strings can produce findings.
- Imported shared packages outside the consumer are not followed.
- `declared_unused` is off unless you pass `--unused`; without it, only `used_missing` comes from the source scan.

## What a passing check does not guarantee

`check` does not inspect generated `.env`, validate credentials beyond the declared `@type` rules, contact services, or start applications. It does not require every central value to be non-empty.

If an app still reads old values, run `pnpm exec envmng set <name>` after reviewing the profile, then restart/reload it. Use `set --strict` to reject unresolved placeholders before writing. By default they become empty strings with warnings.
