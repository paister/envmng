---
name: envmng-integrate
description: Introduce envmng into an existing repository or app - central env profiles, generated .env files, schema decorators and a typed, validated env.ts. Use when asked to set up, adopt or migrate to envmng, or to add typed env variables to a Node.js, Next.js or Vite app.
---

# Integrate envmng into an existing project

envmng keeps environment values in central profiles (`.envmng.<name>`) at the repository root, renders one `.env` per app from templates, validates values against schema decorators in `.env.example`, and can generate a typed `env.ts` per app. This skill is the order of work and the decisions to make. Before envmng is installed, open this file from wherever it is: the envmng repository on GitHub, or `skills/envmng-integrate/SKILL.md` in a local envmng checkout; afterwards it is also at `node_modules/envmng/skills/envmng-integrate/`. The linked docs are the reference; read them instead of guessing flags or syntax. Links are relative to this file and work both in the repository and in the installed package (`node_modules/envmng/skills/envmng-integrate/`).

## Rules

- **Never print, log, commit or paste secret values.** Read existing `.env` files only to move values into the root profile; do not echo them in messages, commit messages or PR descriptions. Use synthetic values in examples.
- **Do not overwrite existing `.env` files before their values are in a profile.** `envmng set` replaces generated `.env` files.
- Profiles (`.envmng.*`), generated `.env` files and `.envmng` stay out of Git. Commit `.env.example` files and generated `env.ts` files.
- Run `envmng check` after every step. Read each finding code in [check.md](../../docs/check.md#troubleshoot-findings) before changing anything to silence it.
- Change one app first, verify it starts, then repeat for the others.

## 1. Survey the repository

Find out, without changing anything:

- **Root:** envmng uses the nearest directory upward with `pnpm-workspace.yaml` or `turbo.json`, otherwise the working directory. See [names and discovery](../../docs/concepts.md#names-and-discovery).
- **Apps:** which directories need their own env (each becomes a *consumer* with its own `.env.example`).
- **Current loading per app:** `dotenv`/`dotenv/config`, a framework (`next`, `vite`, TanStack Start), a validation library (zod, t3-env, envalid), or plain `process.env`.
- **Existing files:** `.env`, `.env.local`, `.env.example` per app, and which keys are shared between apps (database URLs, ports, public URLs).
- **Deployment:** where production values come from (for example Coolify or another platform). envmng profiles are for development and CI; production keeps setting variables on the platform.

## 2. Install

Ask which source to use if the user has not said: the **npm registry** (default) or a **local envmng checkout** (for unreleased versions, or when developing envmng alongside the project). Requires Node.js 22.12 or later. Apps that import a generated `env.ts` need envmng as a runtime dependency (`dependencies`, not `devDependencies`), because the file imports `envmng/runtime`.

### From npm

```bash
pnpm add -D envmng            # CLI at the repository root
pnpm add envmng --filter api  # each app that will import a generated env.ts
```

See [installation](../../docs/getting-started.md#install).

### From a local checkout

1. Take the checkout path from the user. Confirm it is envmng: its `package.json` has `"name": "envmng"`.
2. Build it: `pnpm install && pnpm run build` in the checkout. `envmng/runtime`, `envmng/runtime/node` and the `envmng` binary point to files in its `dist/` (`dist/runtime.mjs`, `dist/runtime-node.mjs`, `dist/envmng.mjs`), so nothing works from an unbuilt checkout.
3. Add it with `link:`, which symlinks the checkout so a rebuild arrives without reinstalling. Use a path relative to each `package.json`:
   - repository root, as `devDependencies`: `"envmng": "link:../envmng"` (gives the `envmng` command);
   - each app that will import `env.ts`, as `dependencies`: `"envmng": "link:../../../envmng"`.

   Then run the project's install (`pnpm install`). Do not use `file:` for a directory: pnpm copies it, and every rebuild would need a reinstall.
4. Verify from an app directory: `node -e "import('envmng/runtime').then(() => console.log('ok'))"` prints `ok`.

**Rebuild** the checkout (`pnpm run build`) before continuing whenever `dist/` is missing, after the checkout changed (pull, branch switch, edits), or when `find src -name '*.ts' ! -name '*.test.ts' -newer dist/runtime.mjs` in the checkout lists files. A stale build shows up as unknown decorators, missing exports or an old `envmng --version`.

**Next.js with Turbopack** may refuse files that a symlink places outside the project root. If its build reports such a module error for `envmng`, use a tarball for that app instead: run `pnpm pack` in the checkout and depend on `"envmng": "file:/path/to/envmng-<version>.tgz"`. Repeat after each rebuild. Node.js apps are not affected.

## 3. Declare variables

1. Root `.env.example`: one line per shared key with a safe sample or empty value (`DATABASE_URL=`).
2. Each app's `.env.example`: the keys that app needs, as placeholders for shared values (`DATABASE_URL={{DATABASE_URL}}`), renames (`DB_URL={{DATABASE_URL}}`), composed values (`API_URL=http://localhost:{{PORT}}/api`) or app-only literals.
3. Let the source scan find keys the code reads but no example declares: `envmng check --fix` adds them (`used_missing`). Exclude keys only libraries read with a root `.envmngignore` ([details](../../docs/check.md#ignore-keys-that-only-libraries-read)).

Layout and placeholder rules: [concepts.md](../../docs/concepts.md).

## 4. Create the local profile and move values

1. Make sure a root `.gitignore` exists, then run `envmng create local`. It copies the examples to `.envmng.local` files and adds ignore rules.
2. Move the real values from the existing `.env` files into the **root** `.envmng.local`. Keep placeholders in the app profiles.
3. `envmng check local`, fix findings, then `envmng set local --dry-run` to preview, then `envmng set local`.
4. Compare: each app must start as before with the generated `.env`. Only then delete or stop maintaining the old hand-written files.

Commands: [CLI reference](../../docs/cli.md). Day-to-day use: [workflows](../../docs/workflows.md).

## 5. Add schema rules

Describe keys with decorators in the root `.env.example` (shared values) or the app's `.env.example` (app values):

```dotenv
# @required @sensitive @type=url
DATABASE_URL=
# @type=port @default=3000
PORT=
```

Start from the existing values: `envmng schema -p local` suggests rules, `--write` adds them. Every decorator, type and option: [schema.md](../../docs/schema.md).

Mark values that a bundler or `docker build` needs with `@buildtime` (for example `NEXT_PUBLIC_*`, `VITE_*`). Never mark them `@sensitive`; `check` rejects secrets that would end up in a build or client bundle.

## 6. Generate a typed env.ts per app

Add one header decorator to the app's `.env.example`, separated from the first key by a blank line or `# ---`, then run `envmng check --fix` and commit the generated file. Choose `source` by how the app gets its env:

| App | Decorator(s) | Then |
| --- | --- | --- |
| Node.js API or worker | `@generateTypes(lang=ts, path=src/env.ts)` | Replace `import "dotenv/config"` and `process.env.X` with `import { env } from "./env.ts"`, imported first in the entry file. |
| Next.js | `@generateTypes(lang=ts, path=src/env.ts, source=process.env)` and `@generateTypes(lang=ts, path=src/env.client.ts, source=process.env, prefix=NEXT_PUBLIC_)` | Server code imports `env.ts`, client components `env.client.ts`. Import `env.ts` in `next.config.ts` and build with `ENVMNG_PHASE=build next build`. |
| Vite (client) | `@generateTypes(lang=ts, path=src/env.ts, source=import.meta.env, prefix=VITE_)` | Import `env` instead of `import.meta.env`. Run `envmng check` before `vite build` in CI. |
| TanStack Start | Vite client file plus a `source=process.env` server file | As Vite and Next.js. |
| Edge or worker with per-request bindings | `@generateTypes(lang=ts, path=src/env.ts, source=none)` | Call `createEnv<Env>(envSpec, bindings)` from `envmng/runtime`. |

Then remove the app's own parsing and validation code (`Number(process.env.PORT)`, zod env schemas) that the generated file now covers. Keys that only pass a shared value through (`KEY={{KEY}}`) inherit the root rules.

Full guide, options, phases and the runtime API: [typed-env.md](../../docs/typed-env.md). A complete workspace: [examples/typed-env](https://github.com/paister/envmng/tree/main/examples/typed-env).

## 7. Wire up CI and verify

- CI runs `envmng check --strict` (or `envmng check` for errors only). It fails when a generated `env.ts` is out of date with its `.env.example` (`outdated_types`) or a secret is exposed (`sensitive_exposed`).
- Each converted app starts with the generated `.env`, and fails with a list of keys when a required value is removed.
- `git status` shows no profile, `.env` or `.envmng` file staged.

## Report back

Summarize per app what changed: which keys were declared, which rules were added, which files were generated, and which manual steps remain (for example setting new variables on the deployment platform). Do not include values.
