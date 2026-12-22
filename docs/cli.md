# CLI reference

[Documentation home](./index.md) · [Getting started](./getting-started.md) · [Concepts](./concepts.md) · [Workflows](./workflows.md)

Run commands from the repository root:

```bash
pnpm exec envmng <command> --help
```

Every command supports `--help` / `-h`. The CLI uses the nearest ancestor containing `pnpm-workspace.yaml` or `turbo.json`, falling back to the current directory—not the installation directory.

## Which command should I use?

| Question | Command |
| --- | --- |
| Which profiles exist and how many apps have templates? | `envmng list` |
| Which profile name should my script use? | `envmng current` |
| How can I preview and confirm a profile interactively? | `envmng switch` |
| How can I keep generated files in sync while editing? | `envmng watch local` |
| What's wrong with my profiles, declarations or schema rules? | `envmng check` |
| How do I remove keys from a profile that no `.env.example` declares anymore? | `envmng prune local` |
| How do I start a schema from the values I already have? | `envmng schema` |
| How do I get typed, validated variables in my code? | `@generateTypes`, then `envmng check --fix` ([guide](./typed-env.md)) |
| Which profile is active and are its files up to date? | `envmng status` |
| What changes between two profiles? | `envmng diff local staging` |
| Where does a central variable reach my code? | `envmng inspect DATABASE_URL` |
| Which apps reference each variable? | `envmng matrix` |
| Which profiles have each variable set? | `envmng matrix --profiles` |

## Files and scope

Root `.envmng.<name>` holds central values; each non-root directory owning `.env.example` is a **consumer**, with `.envmng.<name>` templates. Discovery skips hidden, dependency, build, and cache directories and stops at each consumer. See [Concepts](./concepts.md) for the file model.

Profile names match `[a-z][a-z0-9_-]*`; `example` is reserved. Only the exact name `prod` triggers production confirmation.

## init

```bash
pnpm exec envmng init [name=local]
```

Runs `create` → `check` (including source scanning) → `set`. Requires root `.env.example`. Validation errors stop activation; scaffolding is not rolled back. Empty referenced values are warnings unless strict mode is enabled. Does not provision secrets, start Docker, or run migrations.

| Flag              | Effect                                                                             |
| ----------------- | ---------------------------------------------------------------------------------- |
| `--force`         | Replace complete existing profile files during creation, including private values. |
| `--no-set`        | Scaffold and check without activation.                                             |
| `--strict`        | Stop on warnings too.                                                              |
| `--yes`, `-y`     | Bypass `prod` confirmation, not validation.                                        |
| `--verbose`, `-v` | Expand check and unresolved-placeholder output.                                    |

## create

```bash
pnpm exec envmng create <name>
```

Copies root and consumer `.env.example` files to `.envmng.<name>`, skipping existing targets. Requires the root example; does not activate the profile. Adds envmng ignore rules to root `.gitignore` **only if that file exists**; otherwise add rules yourself before storing secrets.

| Flag      | Effect                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `--force` | Overwrite complete profile files, including secrets and template customizations, without confirmation. |

## list

```bash
pnpm exec envmng list
pnpm exec envmng list --json
```

Lists profiles discovered at the root or in consumers. A filled circle (`●`) marks the recorded active name. APPS shows existing named templates over discovered consumers. VARIABLES counts distinct central keys, including empty assignments. A missing root profile is marked explicitly. Counts describe file coverage. Use `check` to validate the contents or `matrix --profiles` to see individual keys.

## current

`pnpm exec envmng current` prints only the profile name recorded in root `.envmng`, followed by a newline. Without a recorded name it exits 1 with a message on stderr and empty stdout. This command does not read the generated files. Use `status` to check them.

## switch

Run `pnpm exec envmng switch` in a terminal. Enter the name or number of an existing central profile. The preview shows the same file changes as `set --dry-run`. Press Enter at selection to cancel or decline the confirmation to leave files untouched. The exact profile `prod` has an explicit production prompt. Use `--strict` to block activation on rendering warnings. For scripts use `set <name>`.

## watch

```bash
pnpm exec envmng watch local
# Or reuse the profile recorded by set or switch
pnpm exec envmng watch
```

Starts by activating the selected profile, which can overwrite generated files. Empty referenced values such as `PORT=` warn and render as empty by default. Use `--strict` to reject them, or `--verbose` (`-v`) to see affected keys instead of counts. Initial validation failures exit before watching. For `prod`, confirm once at startup or pass `--yes` (`-y`). Subsequent valid saves update files automatically without further confirmation.

The watcher observes the selected central file, its templates and every `.env.example` in consumer directories discovered at startup. Saving an `.env.example` re-runs schema validation and regenerates the [typed `env.ts` files](./typed-env.md) it asks for. It groups rapid saves and writes only changed outputs. Missing templates, unresolved placeholders and [schema](./check.md#describe-keys-with-schema-decorators) errors always block the update. The same strictness applies at startup and on every save. Correct the input and save again to resume. Filesystem errors during writes can still leave partial changes.

At startup, the summary counts consumer applications and distinct central variables. The warning counts applications with at least one empty reference. For example, saving a template produces the following output.

```text
Watching profile: local

  ✓ 8 applications
  ✓ 92 variables
  ⚠ Empty values in 7 applications

Watching for changes...

  14:32:01  apps/api/.envmng.local changed
  14:32:01  ✓ apps/api/.env updated
  14:32:01  · 7 applications unchanged

Watching for changes...
```

Times use the local clock. Use `--verbose` to list affected key names and individual unchanged files. The watcher hides variable values. Set `NO_COLOR=1` to disable terminal colors. Redirected output also omits colors.

Stop with Ctrl+C. A change or removal of the active profile name stops the watcher. Restart after adding, removing or moving consumers. Changes to source code and generated files do not trigger regeneration. Run `check` separately to validate declarations. Running apps may need their own restart.

## set

```bash
pnpm exec envmng set staging --strict --dry-run
pnpm exec envmng set staging --strict
```

Prepares the root and all discovered consumer outputs before writing. It also writes the [typed `env.ts` files](./typed-env.md) that `@generateTypes` asks for when they are missing or out of date, and lists them in `--dry-run`. Changed files are replaced, unchanged files retain their timestamps, and root `.envmng` records the active profile after successful writes. A missing template leaves the existing output in place, potentially from another profile.

By default missing templates, unresolved placeholders, empty referenced central values and [schema findings](./check.md#describe-keys-with-schema-decorators) produce warnings. Unresolved placeholders render as empty strings. Use `check` for example drift and source analysis. A filesystem error during writing can leave some files updated.

| Flag | Effect |
| --- | --- |
| `--dry-run` | Preview creation (+), updates (~), unchanged files (=) and skips (!). No writes or production prompt. |
| `--strict` | Fail before writing on any rendering warning or schema finding. Also returns failure for a preview with warnings. |
| `--yes`, `-y` | Skip confirmation for `prod`. Required to apply it without a TTY. |
| `--verbose`, `-v` | Show affected keys instead of counts. Strict mode and previews include keys automatically. |

## run

```bash
pnpm exec envmng run test -- pnpm test
pnpm exec envmng run local --app apps/api --strict -- pnpm dev
```

Starts the executable after `--` directly with its arguments and inherited standard streams. No shell is added. Use a native executable on Windows (batch files require an explicit interpreter). The child exit code is returned. On Unix, envmng forwards SIGINT and SIGTERM to the direct child and reports signal exits as 128 plus the signal number.

By default the command runs at the workspace root with the central profile parsed by dotenv. With `--app`, the command runs in the selected consumer and receives only its rendered assignments from the profile. Missing profiles, missing selected templates and unresolved references prevent execution. Empty referenced central values warn by default. Root execution has no template references to validate.

| Flag | Effect |
| --- | --- |
| `--app <path>` | Select a discovered consumer relative to the workspace root. |
| `--override` | Let profile assignments replace inherited variables, including empty ones. |
| `--strict` | Reject empty referenced central values and any schema finding. Schema errors print as warnings otherwise. |
| `--yes`, `-y` | Skip the production prompt for `prod`. |
| `--verbose`, `-v` | Print execution details and warning keys to stderr without values. |

Use trusted profiles and programs. The child inherits the parent environment, including secrets, and can read existing files or print values. Frameworks may load their own `.env` files. envmng itself writes no files and leaves the active profile unchanged.

## inspect

```bash
pnpm exec envmng inspect DATABASE_URL
pnpm exec envmng inspect DATABASE_URL --include-tests --json
```

Look up a central key across all discovered profiles. For example, suppose a worker template assigns `DB_CONNECTION={{DATABASE_URL}}` and line 12 of its source reads `process.env.DB_CONNECTION`. Even when `check` passes, removing the central key would leave this template unresolved.

```text
DATABASE_URL
Profiles
  local  set
Template dependencies
  apps/worker/.envmng.local  DB_CONNECTION ← DATABASE_URL
Static references
  apps/worker/src/db.ts:12:1  DB_CONNECTION
Impact: 1 app, 1 template, 1 source reference
```

When the root `.env.example` describes the key with [schema decorators](./check.md#describe-keys-with-schema-decorators), a `Schema` block lists its description, type, required and sensitive flags, example, documentation links and deprecation. An `App rules` block lists [app rules](./check.md#rules-for-app-values) for consumer keys built from this key, such as `API_BASE_URL=http://localhost:{{PORT}}/api`.

Use the central name as the argument. Each link identifies the profile, consumer and local assignment. Multiple placeholders in a value can link the same assignment to different central keys. Repeated references to one key in that assignment count once. Counts cover distinct consumers, template files and static accesses. A source location shared by several profiles counts once. Paths start at the workspace root. Line and column numbers start at one and point to the beginning of the access.

Only linked consumers are scanned. Test files are excluded unless you pass `--include-tests`. The [source scan limits](./check.md#understand-source-scan-limits) apply. A static match cannot prove a code path runs. An unknown central key returns a successful empty lookup with `found: false` in JSON.

## matrix

```bash
pnpm exec envmng matrix
pnpm exec envmng matrix --profiles
```

Rows include root example keys, central profile keys and placeholders in consumer profile assignments, including unresolved ones. Examples alone do not create profiles or dependencies. The analysis uses the same line-based, first-assignment parsing as `check`. Both commands are read-only and work without an active profile.

- By app, ✓ means at least one named template references the central key. A dot (·) means no such reference was found. This view does not scan source code.
- With `--profiles`, ✓ means set, ○ means empty and × means absent from that central profile. A missing central file also yields ×. Use `check` to diagnose missing files.

## schema

```bash
pnpm exec envmng schema
pnpm exec envmng schema -p local -p staging --write
```

Suggests [schema decorators](./check.md#describe-keys-with-schema-decorators) for the root `.env.example`, learned from central profile values, and for each consumer `.env.example`, learned from its [rendered values](./check.md#rules-for-app-values). By default it reads every root `.envmng.<name>`; `--profile` (`-p`, repeatable) selects profiles. Consumer keys that only pass a central value through, such as `PORT={{PORT}}`, get no suggestions because the root rule covers them.

| Rule | Suggested when |
| --- | --- |
| `@required` | Every selected profile sets a non-empty value. `@optional` instead when the header sets `@defaultRequired` and a value is empty. |
| `@sensitive` | The name contains `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `PRIVATE`, `CREDENTIAL` or `API_KEY`, ends in `_KEY`, or a value is a URL with a password. A consumer key is also sensitive when its template references such a central key or one marked `@sensitive`. `@public` instead when the header sets `@defaultSensitive`. |
| `@type` | Every non-empty value fits the type, checked in this order: `boolean` (`true`/`false`), `port` (name contains `PORT`, integer up to 65535), `number`, `url` (contains `://`), `email`. |

A key keeps every decorator kind it already has, so running the command again adds nothing new. Enums, string rules and `@deprecated` are left to you. The output lists keys and rules but never values.

Without `--write`, the command only prints the suggestions. With `--write`, it adds one comment line directly above each key and keeps existing comments and line endings. It prepares and verifies every file first and writes nothing when an example has syntax errors or a suggestion would not attach to its key. Review the change before committing: suggestions reflect today's values, not the intended contract. Add `--json` for `profiles`, `files` (each with `file` and `suggestions` of key and decorators) and `written`.

## JSON output

Append `--json` to any command below for one JSON document on stdout. Reports omit assignment values and source text. Invalid arguments and operational errors go to stderr. Check the exit status separately.

| Command | JSON fields |
| --- | --- |
| `list` | `active` (name or null), `consumers` (count), and `profiles` with `name`, `templates` (count) and `variables` (count or null if the central file is missing) |
| `check` | `ok`, `reports` with issues and counts, and `fixed` with repair messages. With no discovered profiles, `error` explains the failure. |
| `status` | `profile`, `pending`, and `files` with path, existence flag and planned action |
| `diff` | `from`, `to`, and `files` with optional notes and per-key changes (+, - or ~). Incompatible with `--show-values`. |
| `inspect` | `key`, `found`, `profiles`, `schema`, `links`, `appRules`, `sources` and `impact`. `schema` is null without a root example entry; otherwise it has `description`, `required`, `sensitive`, `type`, `typeChecked`, `example`, `docs` and `deprecated`. `appRules` lists consumer keys with decorators that use the key, with `consumer`, `localKey`, `required`, `sensitive`, `type` and `deprecated`. |
| `schema` | `profiles`, `files` with `file` and `suggestions` (key and decorators), and `written` |
| `matrix` | `mode`, `columns` and `rows`. Each row has a key and cells in column order. Cells are `referenced` or `none` for apps and `set`, `empty` or `missing` for profiles. |

```bash
pnpm exec envmng check local --strict --json > report.json
pnpm exec envmng inspect DATABASE_URL --json | jq '.sources'
```

Validation failures still return exit code 1 and a complete report. Combining `check --fix` with `--json` still applies repairs and returns the post-repair report.

## status

```bash
pnpm exec envmng status
```

Reads the active profile from root `.envmng` and checks the root and each consumer against the exact output of `set`, including headers and whitespace. Reports missing files, outdated content and missing templates. An existing file without a template may still contain values from another profile. Use `check` separately to validate the profile.

## diff

```bash
pnpm exec envmng diff local staging
pnpm exec envmng diff --active
pnpm exec envmng diff local staging --show-values
```

Compare the root and rendered consumer assignments from left to right. The symbols `+`, `-` and `~` mark added, removed and changed keys. Profile comparisons use parsed dotenv values, ignoring comments, ordering and equivalent quoting. A template present on only one side is flagged even if empty.

With `--active`, compare current files on disk to what running `set` again would produce. This also reports content-only changes and skipped files. Omit both profile names in this mode.

Values stay hidden unless you pass `--show-values`, which can expose secrets in terminal or CI logs.

Both commands are read-only and exit successfully even when differences are found. Missing required root profiles, missing active state when needed and invalid arguments cause exit code 1.

## add

```bash
pnpm exec envmng add [name] --key KEY --value VALUE
pnpm exec envmng add local --key API_URL --value https://api.example.test --schema "@required @type=url"
```

Upserts the selected root profile assignment (creating the file if needed and removing duplicate assignments for that key). If root `.env.example` exists and lacks the key, it always receives `KEY=` with an empty value; existing example values stay unchanged. A missing root example is skipped, not created. Consumer templates are not updated.

The supplied value goes only into the selected root profile unless `--sync-profiles` is explicitly requested. `add` never runs `set` or activates a profile; generated `.env` files and `.envmng` stay unchanged. Activate explicitly with `pnpm exec envmng check <name> && pnpm exec envmng set <name>`; `set prod` asks for confirmation as usual.

Prefer editing private profiles for secrets. Command-line values may appear in shell history or process listings.

| Flag              | Effect                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--key KEY`       | Assignment key.                                                                                                                                                                |
| `--value VALUE`   | Assignment value; `--value ''` sets an empty value.                                                                                                                            |
| `--schema TEXT`   | [schema decorators](./schema.md) for the key, such as `"@required @type=url"`. Added as one comment line above the key in root `.env.example`. |
| `--sync-profiles` | Opt in to copying the same value into other existing root profiles missing the key, potentially including production. Existing values stay unchanged; no profile is activated. |

With `--schema`, `add` checks everything before changing a file: the text must be a list of decorators, root `.env.example` must exist and parse, the key must not already have a rule of the same kind (`@required`/`@optional`, `@sensitive`/`@public`, `@type`, …), and the value must satisfy the new rules. Otherwise it exits with code 1, names the rule without the value, and writes nothing. Existing rules are never overwritten; edit them in the file. To add root rules for many keys at once, use [`schema`](#schema).

Missing name, key, or value is prompted interactively; supply all three without a TTY. The interactive mode also asks for an optional schema; Enter skips it. Values use dotenv-compatible quoting; already-quoted input is preserved. Unquoted values that cannot round-trip on one assignment line are rejected (for example, literal `\n` combined with an actual newline).

## remove

```bash
pnpm exec envmng remove <name> --key KEY
```

Removes the required `--key KEY` from the root profile only. A missing profile fails; an absent key is a no-op. Examples, consumer templates, other profiles, and generated files remain unchanged. Does not run `set`; resolve remaining references before rendering again.

To remove every key that the examples no longer declare at once, use [`prune`](#prune).

## prune

```bash
pnpm exec envmng prune local --dry-run
pnpm exec envmng prune local
pnpm exec envmng prune
```

Brings profiles back in line with the examples after keys were dropped from them. `prune` removes every key from a profile file that its `.env.example` does not declare: keys of the root `.envmng.<name>` missing from the root `.env.example`, and keys of each consumer `<dir>/.envmng.<name>` missing from `<dir>/.env.example`. With a name it prunes that profile; without one it prunes every profile found on disk. Choose `remove` instead to delete one key you name, and `delete` to delete a whole profile.

A key stays, and the preview lists it as kept with the reason, when:

- the root [`.envmngignore`](./check.md#ignore-keys-that-only-libraries-read) lists it, by name or `PREFIX*`;
- the source scan finds it, for example `process.env.KEY`: anywhere in the workspace for root profile keys, inside the consumer for template keys. The scan includes test files and follows the [source scan limits](./check.md#understand-source-scan-limits);
- for root profile keys, a consumer template or example still references it as `{{KEY}}`, so rendering would break without it. Template lines that the same run removes do not count: when an app's stale `OLD={{OLD}}` is the last reference, one run removes both that line and `OLD` from the root profile, with one confirmation.

A file whose `.env.example` is missing is left alone, because nothing says which keys belong there. That applies to root profiles when the root example is missing.

First, `prune` prints a preview per profile and file: the keys it removes (`-`) and the keys it keeps (`·`). It never prints values. Then it asks for confirmation. Without a TTY, pass `--yes`. For `prod` it always asks, even with `--yes`: type `prod` to confirm. Without a TTY, pruning `prod` is not possible; when pruning every profile, any removal from `prod` stops the whole run, so prune the other profiles by name.

Before it changes a file, `prune` copies it to `<file>.bak` next to it, for example `.envmng.local.bak`, replacing an older backup. Profiles are not in Git, so this copy is the way back: rename it to restore. The managed ignore rule `.envmng.*` keeps backups out of Git. Comments, blank lines and the other keys stay as they are; files without removals keep their timestamps. Generated `.env` files are not changed: run `set <name>` afterwards.

For example, `prune local --dry-run` in a workspace whose `.envmngignore` lists `DEBUG`:

```text
prune local  2 keys
  .envmng.local  (not in .env.example)
    - OLD_API_URL
    · DEBUG  kept: listed in .envmngignore
  apps/api/.envmng.local  (not in apps/api/.env.example)
    - LEGACY_FLAG

Dry run: would remove 2 keys from 2 files. Nothing was written.
```

| Flag | Effect |
| --- | --- |
| `--dry-run` | Show the preview and write nothing. No confirmation, also for `prod`. |
| `--yes`, `-y` | Skip the confirmation. Required without a TTY. Does not apply to `prod`. |

Exits `0` after pruning, a dry run, or when there is nothing to remove; `1` when the confirmation is declined or impossible, no profile exists, or the name is invalid. [`check`](#check) reports the same keys as `unused_in_profile` warnings.

## check

```bash
pnpm exec envmng check [name]
```

Checks one profile or all profiles found at root and in consumers. Source comparison and the check of [generated `env.ts` files](./typed-env.md#keep-the-file-current) run once across all consumers, independently of the selected profile. Read-only unless repairs are requested; never activates a profile.

| Flag              | Effect                                                                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--strict`        | Fail on warnings as well as errors.                                                                                                                  |
| `--verbose`, `-v` | Expand collapsed lists, empty-value references, and missing-declaration hints.                                                                       |
| `--no-source`     | Skip source/example comparison and source-driven repairs.                                                                                            |
| `--ignore KEY`    | Exclude a key, or a prefix such as `MASTRA_*`, from source/example comparison and its repairs only; repeatable. Adds to the keys in [`.envmngignore`](./check.md#ignore-keys-that-only-libraries-read). Does not suppress profile findings. |
| `--include-tests` | Include test directories and test/spec files in source scanning.                                                                                     |
| `--unused`        | Opt in to `declared_unused` warnings (example keys with no static source hit). Off by default — noisy for shared packages and dynamic access.        |
| `--fix`           | Apply one catalogue/drift repair pass, regenerate outdated typed `env.ts` files, then re-analyze changed files. Can overwrite assignments in other consumer profiles, even with a named check. |

Exits `1` for errors, no discovered profiles, or strict-mode warnings; otherwise `0`. Repairs use the post-fix report, so writes do not imply success. See [Troubleshooting](./check.md) for codes, repair scope, and scan limits.

## format / fmt

```bash
pnpm exec envmng format
```

`fmt` is an alias; there are no command-specific flags. Sorts keys alphabetically (case-sensitive) in root and consumer `.env`, `.env.example`, and profile files, rewriting only changed files. Does not activate a profile.

Standalone comments and unrecognized lines delimit groups. A comment block directly above an assignment that contains [schema decorators](./schema.md) belongs to that key and moves with it, so sorting never attaches a rule or description to another key. Blank lines stay in place, but assignments can sort across them. Values, spacing, quotes, inline comments, placeholders, multiline quoted values, line endings, and duplicate-key order are preserved. An unclosed quote without a later closing quote stays unchanged. Generated `.env` files are included; format profiles/templates to retain ordering after rendering.

## delete

```bash
pnpm exec envmng delete <name>
```

Lists and permanently deletes matching root and consumer profile files after confirmation by typing the exact name. Fails if none exist. Clears matching active-profile metadata, removing `.envmng` if only comments/blank lines remain.

| Flag          | Effect                                        |
| ------------- | --------------------------------------------- |
| `--yes`, `-y` | Bypass confirmation, including without a TTY. |

Examples and generated `.env` files remain. **Deleted active profiles can still be in use through generated output**; explicitly activate another profile.
