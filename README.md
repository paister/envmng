[![npm version](https://img.shields.io/npm/v/envmng?logo=npm&logoColor=red)](https://www.npmjs.com/package/envmng)
[![NPM Downloads](https://img.shields.io/npm/dw/envmng?logo=npm&logoColor=red&label=npm%20downloads)](https://www.npmjs.com/package/envmng)
[![CI](https://github.com/paister/envmng/actions/workflows/ci.yml/badge.svg)](https://github.com/paister/envmng/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/envmng.svg)](LICENSE)

<h1 align="center">🗂️ envmng</h1>
<p align="center">
  <strong>Define environment variables once. Generate the <code>.env</code> files each app needs.</strong>
  <br/>
  Central profiles, per-app templates, and checks for missing values before you generate.
</p>

<p align="center">
  <a href="./docs/getting-started.md"><strong>Documentation</strong></a> ·
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="https://github.com/paister/envmng/issues"><strong>Report Bug</strong></a>
</p>

## Install

Requires **Node.js ≥22.12**.

```bash
npm install --save-dev envmng
```

Or use `pnpm add -D envmng`. See [installation and setup](./docs/getting-started.md) for global and local builds.

## Quick start

At the target repository root, create a `.env.example` with safe samples. Add `.env.example` in each app directory, using placeholders such as `DATABASE_URL={{DATABASE_URL}}`.

```bash
# Copy examples to .envmng.local files without generating runtime output.
npx envmng create local

# Fill in real values in the root .envmng.local, then:
npx envmng check local && npx envmng set local
```

Apps load the generated `.env` files with their usual framework or runtime loader. Edit profiles, not generated files; run `set` again after changes.

```text
.
├── .env.example                    # DATABASE_URL=
├── .envmng.local                   # DATABASE_URL=postgres://…  (create)
└── apps/
    ├── api/
    │   ├── .env.example            # DATABASE_URL={{DATABASE_URL}}
    │   ├── .envmng.local           # DATABASE_URL={{DATABASE_URL}}  (create)
    │   └── .env                    # DATABASE_URL=postgres://…  (set)
    └── web/
        ├── .env.example            # DATABASE_URL={{DATABASE_URL}}
        ├── .envmng.local           # DATABASE_URL={{DATABASE_URL}}  (create)
        └── .env                    # DATABASE_URL=postgres://…  (set)
```

## Keep files in sync during development

Run `npx envmng watch local` to activate the profile and regenerate changed files as you edit profiles and templates. Missing templates or keys block updates. Empty values warn and are written unless you pass `--strict`. The [watch log](docs/cli.md#watch) groups warnings by application and timestamps each refresh. Use `--verbose` for key names and unchanged paths. Switching profiles stops the watcher. Restart apps that only read their environment at startup.

## Validate values with a schema

Describe keys in the root `.env.example` with schema decorator comments. The syntax is compatible with [`@env-spec`](https://varlock.dev/env-spec/overview/), so varlock schemas work too. Describe app values, such as `API_URL=https://{{HOST}}/api` or app-only keys, in that app's `.env.example`; they are checked after rendering. `check` then reports missing required values and values that do not match their type, without printing them.

```dotenv
# Connection string for the main database
# @required @type=url
DATABASE_URL=

# @type=port @example=3000
PORT=

# @deprecated="use DATABASE_URL"
DB_HOST=
```

Add a new key with its rule in one step: `npx envmng add local --key API_URL --value https://api.example.test --schema "@required @type=url"` checks the value before writing. Start from the values you already have: `npx envmng schema` suggests `@required`, `@sensitive` and type rules for the root and every app from your profiles, and `--write` adds them. `set --strict`, `run --strict` and `watch` refuse invalid values too, and `inspect` shows the description, type and documentation links. The [schema reference](./docs/schema.md) shows every decorator, type and option with example values and results, and the [schema example](./examples/schema/) for a complete workspace with a valid and a broken profile.

## Typed variables in code

Add `# @generateTypes(lang=ts, path=src/env.ts)` to the header of an app's `.env.example`, and `check --fix` or `set` generates a checked-in `env.ts` with types, defaults and validation from the decorators:

```dotenv
# @generateTypes(lang=ts, path=src/env.ts)
# ---

# @required @sensitive @type=url
DATABASE_URL={{DATABASE_URL}}

# @type=port @default=3000
PORT={{PORT}}
```

```ts
import { env } from "./env.ts";

server.listen(env.PORT); // number, with autocomplete
```

Importing it loads `.env` (for Node.js backends), converts values and stops the app at startup with a list of every invalid key, never the values. `@buildtime` separates values needed during `next build` or `docker build` from runtime secrets, and `check` rejects `@sensitive` keys that would end up in a build or a `VITE_`/`NEXT_PUBLIC_` bundle. Next.js, Vite and edge runtimes read their own env through the same file, without plugins. See [Typed environment](./docs/typed-env.md) and the [typed env example](./examples/typed-env/).

## Set up envmng with an AI coding agent

The package ships an [Agent Skill](./skills/envmng-integrate/SKILL.md) that walks an agent through introducing envmng into an existing repository: survey the apps, declare variables, move existing values into a profile without exposing them, add schema rules, generate a typed `env.ts` per app (Node.js, Next.js, Vite) and wire up CI. It links to these docs instead of repeating them, so it stays current with the installed version.

- **Agents with skill support** (such as Claude Code): copy or link the folder into the project's skills directory, for example `cp -r node_modules/envmng/skills/envmng-integrate .claude/skills/`.
- **Any other agent:** no installation needed. Tell it: "Follow `node_modules/envmng/skills/envmng-integrate/SKILL.md` to set up envmng in this repository." Before installing, point it at [the file on GitHub](https://github.com/paister/envmng/blob/main/skills/envmng-integrate/SKILL.md).
- **From a local envmng checkout** (unreleased versions): point the agent at the skill in the checkout, for example "Follow `/path/to/envmng/skills/envmng-integrate/SKILL.md` and use the local checkout at `/path/to/envmng`." It builds the checkout, links it with `link:` and knows when to rebuild.

## Preview or run a profile

```bash
npx envmng set staging --strict --dry-run
npx envmng run local --app apps/api -- pnpm dev
```

Both commands leave generated files and the active profile untouched. With `--app`, envmng adds only the rendered app assignments to the inherited process environment. Existing process variables take precedence unless you pass `--override`.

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
| Which profile is active and are its files up to date? | `envmng status` |
| What changes between two profiles? | `envmng diff local staging` |
| Where does a central variable reach my code? | `envmng inspect DATABASE_URL` |
| Which apps reference each variable? | `envmng matrix` |
| Which profiles have each variable set? | `envmng matrix --profiles` |

A passing `check` can still mean several apps depend on a key. Before renaming it, use `inspect` to follow aliases such as `DB_CONNECTION={{DATABASE_URL}}` to their static source locations. `list`, `check`, `status`, `diff`, `inspect` and `matrix` support [JSON output](./docs/cli.md#json-output).

## Commands

| Command                        | Purpose                                                 |
| ------------------------------ | ------------------------------------------------------- |
| `init [name]`                  | Create, check, and activate a profile; default: `local` |
| `create <name>`                | Create missing profile files from examples              |
| `check [name]`                 | Validate profiles, source declarations and generated `env.ts` files |
| `list [--json]`                | Show profile names, template coverage and key counts    |
| `current`                      | Print the active name for scripts                       |
| `switch [--strict]`            | Choose, preview and confirm a profile interactively     |
| `watch [name]`                 | Activate and regenerate on valid edits                  |
| `set <name>`                   | Generate `.env` files (and typed `env.ts` files) from a profile |
| `run <name> -- <command>`       | Run with profile variables in memory, optionally per app |
| `inspect <key>`                | Trace a central key through templates to source locations |
| `matrix [--profiles]`          | List references by app or availability by profile       |
| `schema [--write]`             | Suggest schema decorators from profile values           |
| `status`                       | Check generated files against the active profile        |
| `diff <from> <to>`             | Compare rendered profiles by key, with values hidden    |
| `diff --active`                | Compare files on disk with the active profile           |
| `add [name]` / `remove <name>` | Manage central values, optionally with `--schema` rules |
| `prune [name]`                 | Remove profile keys that no `.env.example` declares, with preview and backup |
| `format`                       | Sort assignments within comment groups                  |
| `delete <name>`                | Delete profile files                                    |

Run `npx envmng --help` or see the [CLI reference](./docs/cli.md) for options.

## Safety

envmng writes plaintext files; it is not a secret store. Keep central profiles and generated `.env` files out of Git. Use `set <name> --strict --dry-run` to preview changes and catch rendering problems. Run `check` for catalogue and source validation.

`add` stores values in the selected root profile and declares new root example keys as `KEY=`; it never activates a profile. Run `check <name> && set <name>` explicitly. Prefer editing private profiles for secrets: command-line values may appear in shell history or process listings. See the [safe variable workflow](./docs/workflows.md#add-a-variable-safely).

## Documentation

- [Installation and setup](./docs/getting-started.md)
- [File layout and templates](./docs/concepts.md)
- [Everyday workflows](./docs/workflows.md)
- [CLI reference](./docs/cli.md)
- [Validation and troubleshooting](./docs/check.md)
- [Schema reference](./docs/schema.md)
- [Typed environment](./docs/typed-env.md)
- [Library API](./docs/library.md)
- [Development](./docs/development.md)

## License

[MIT](./LICENSE) © 2026 Marvin Pöperny.
