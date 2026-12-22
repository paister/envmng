# Typed environment

[Documentation home](./index.md) · [Schema reference](./schema.md) · [Example workspace](../examples/typed-env/)

envmng can generate a typed `env.ts` for each app from its `.env.example`. The app imports `env` from that file instead of reading `process.env` and gets typed, converted values with autocomplete. When the module loads, it checks every value against the schema decorators and stops the app with a list of all problems. The `.env.example` stays the only place where keys, types, defaults and secrets are declared.

```ts
import { env } from "./env.ts";

server.listen(env.PORT); // number, not "3000"
if (env.ENABLE_METRICS) startMetrics(); // boolean, not "false"
```

- [Set up](#set-up)
- [`@generateTypes` options](#generatetypes-options)
- [Types in code](#types-in-code)
- [Validation at startup](#validation-at-startup)
- [Build time and runtime](#build-time-and-runtime)
- [Frameworks](#frameworks): [Node.js backends](#nodejs-backends), [Next.js](#nextjs), [Vite](#vite), [TanStack Start](#tanstack-start), [Edge and workers](#edge-and-workers)
- [Keep the file current](#keep-the-file-current)
- [Runtime API](#runtime-api)
- [Security](#security)

## Set up

1. Add envmng as a **runtime dependency** of the app, because the generated file imports `envmng/runtime`: `pnpm add envmng --filter api`.
2. Put `@generateTypes` in the header of the app's `.env.example`, above the first key and separated from it by a blank line or `# ---`:

   ```dotenv
   # @generateTypes(lang=ts, path=src/env.ts)
   # ---

   # @required @sensitive @type=url
   DATABASE_URL={{DATABASE_URL}}

   # @type=port @default=3000
   PORT={{PORT}}
   ```

3. Run `envmng check --fix` or `envmng set <profile>`. Both write `apps/api/src/env.ts`.
4. Commit `env.ts`. It holds names, types and rules, never values, so it is safe in Git, and types work right after cloning and in CI without any `.env`.
5. Replace `import "dotenv/config"` and reads of `process.env` with `import { env } from "./env.ts"`.

The [example workspace](../examples/typed-env/) shows a Node.js API and a Vite app, with the output of each step. To let a coding agent do the migration, use the [envmng-integrate skill](../skills/envmng-integrate/SKILL.md).

Each app gets its own file with only its own keys, so the web app gets no autocomplete for the API's `STRIPE_SECRET_KEY`. The root `.env.example` gets a file only when its own header asks for one, for example for a shared `packages/env`.

### Rules from the root

App keys that only pass a shared value through, written exactly as `KEY={{ROOT_KEY}}`, inherit the rules of `ROOT_KEY` from the root `.env.example`: description, `@required`, `@sensitive`, `@type`, `@default` and the phase. Decorators written in the app win, one rule at a time. A value with more around the placeholder, such as `API_URL=https://{{HOST}}/api`, inherits nothing and needs its own rules.

## `@generateTypes` options

```dotenv
# @generateTypes(lang=ts, path=src/env.ts, source=dotenv, prefix=VITE_)
```

| Option | Default | Meaning |
| --- | --- | --- |
| `path` | required | Output file relative to the `.env.example`, ending in `.ts` or `.mts`. It must stay inside the repository and outside `node_modules` and `.git`. |
| `lang` | `ts` | Output language. Only `ts` exists. |
| `source` | `dotenv` | Where values come from. `dotenv` loads `.env` from the working directory, then reads `process.env`; for Node.js backends. `process.env` only reads `process.env`; for frameworks that load `.env` themselves, such as Next.js, and for edge runtimes. `import.meta.env` reads `import.meta.env`; for Vite client code. `none` writes only `Env` and `envSpec`, without an `env` object; for platforms that pass variables per request. |
| `prefix` | all keys | Only keys that start with this text, such as `VITE_` or `NEXT_PUBLIC_`. Use it for a client file that must not contain server keys. |

Write several `@generateTypes` lines for several files, for example a server file with every key and a client file with `prefix=NEXT_PUBLIC_`. Every key is read literally, such as `process.env.PORT` or `import.meta.env.VITE_API_URL`, never through `env[key]`, so bundlers that replace these expressions with values at build time find them.

`check` reports a misconfigured `@generateTypes` as `invalid_types_config`, for example a missing `path`, an unknown option, or a decorator attached to a key instead of the header.

## Types in code

| Schema | Type in `env.ts` | Value |
| --- | --- | --- |
| no `@type`, `string`, `url`, `email`, unchecked varlock types | `string` | The text |
| `number`, `port` | `number` | `Number(value)` |
| `boolean` | `boolean` | `true` for `true`, `1`, `yes`, `on`; `false` for `false`, `0`, `no`, `off`; any case |
| `enum(a, b)` | `"a" \| "b"` | The member |
| `list`, `list(of=port)` | `readonly string[]`, `readonly number[]` | Items split at the separator, trimmed, empty items left out |

A key that is neither `@required` nor has a `@default` adds `| undefined`, because it may be missing. Descriptions become JSDoc comments and `@deprecated` marks the property as deprecated, so editors show both.

```ts
export type Env = {
  /**
   * Connection string for the main database
   */
  readonly DATABASE_URL: string;
  readonly PORT: number;
  readonly LOG_LEVEL: "debug" | "info" | "warn" | "error";
  readonly CORS_ORIGINS: readonly string[];
  readonly SENTRY_DSN: string | undefined;
};
```

The file also exports `envSpec`, the rules as data, and `Env`, the type.

## Validation at startup

Importing `env.ts` validates every key once. Empty values count as missing, as in `check`. A missing or empty value takes its `@default`. If anything is wrong, the import throws an `EnvValidationError` that lists every problem, not only the first, and names keys and rules but never values:

```text
EnvValidationError: Invalid environment (2 problems):
  - DATABASE_URL: required but missing or empty
  - PORT: the value is not a valid port: must be a port number
```

A Node.js app therefore exits before it opens a port. On a platform such as Coolify, the health check of the new deployment fails and the previous version keeps running.

Static imports run before the importing module's body, so import `env.ts` from the entry file, or from a module that the entry imports first, to fail as early as possible.

## Build time and runtime

Some variables are needed while the app is built, such as `NEXT_PUBLIC_*` and `VITE_*` values that the bundler writes into client code. Most are only needed when the app runs, such as database URLs and secrets, and are often not available during `docker build`. Mark build-time keys with [`@buildtime`](./schema.md#build-time-and-runtime); every other key is a runtime key.

| Phase | Required | Checked when set |
| --- | --- | --- |
| Build | `@buildtime` keys | Runtime keys |
| Runtime | Runtime keys | `@buildtime` keys |

Reading a required key of the other phase that is not set throws a clear error instead of returning `undefined`. The phase is `build` when `ENVMNG_PHASE=build` is set or Next.js reports a production build (`NEXT_PHASE=phase-production-build`); otherwise it is `runtime`. `ENVMNG_PHASE=runtime` forces the runtime phase.

Secrets never belong in a build: build arguments end up in image layers, and public prefixes in client bundles. `check` therefore reports `sensitive_exposed` when a `@sensitive` key is `@buildtime` or has a client prefix such as `VITE_` or `NEXT_PUBLIC_`.

## Frameworks

envmng does not replace a framework's own env loading. The generated file reads what the framework has already loaded and validates it. No plugin is needed.

### Node.js backends

APIs and workers use the default `source=dotenv`. `env.ts` loads `.env` from the working directory if it exists, without overriding variables that are already set, then validates. In production, where the platform sets the variables and there is no `.env`, it validates `process.env`. Start the app from its directory, as `pnpm --filter api start` and turbo do, so the working directory contains the `.env` that `envmng set` wrote. If the loaded `.env` was generated for another directory, for example the root `.env` because the API was started with `node apps/api/src/main.ts` from the repository root, the app still starts but Node.js prints a warning that names both directories.

```dotenv
# apps/api/.env.example
# @generateTypes(lang=ts, path=src/env.ts)
# ---
```

```ts
// apps/api/src/main.ts
import { env } from "./env.ts";

app.listen(env.PORT);
```

### Next.js

Next.js loads `.env*` files itself. Generate a server file with every key and a client file with only public keys, both with `source=process.env`:

```dotenv
# apps/web/.env.example
# @generateTypes(lang=ts, path=src/env.ts, source=process.env)
# @generateTypes(lang=ts, path=src/env.client.ts, source=process.env, prefix=NEXT_PUBLIC_)
# ---

# @buildtime @required @type=url
NEXT_PUBLIC_API_URL={{PUBLIC_API_URL}}

# @required @sensitive @type=url
DATABASE_URL={{DATABASE_URL}}
```

Import `src/env.ts` in server code and `src/env.client.ts` in client components. Next.js replaces `process.env.NEXT_PUBLIC_API_URL` in the client file with the value at build time.

To let a build fail for a missing or invalid build-time value, import the server file in `next.config.ts`. Set `ENVMNG_PHASE=build` in the build script so that runtime secrets such as `DATABASE_URL` are not required while building; envmng also detects Next.js' `NEXT_PHASE` where Next.js sets it, but the explicit variable works in every setup:

```ts
// next.config.ts
import "./src/env.ts";

export default {};
```

```json
{ "scripts": { "build": "ENVMNG_PHASE=build next build", "start": "next start" } }
```

On Windows shells, set the variable with a tool such as `cross-env`. When the server starts, the phase is `runtime` and every runtime key is required.

### Vite

Vite exposes `VITE_*` variables through `import.meta.env` and replaces them in the bundle. Generate a client file with `source=import.meta.env` and `prefix=VITE_`:

```dotenv
# apps/web/.env.example
# @generateTypes(lang=ts, path=src/env.ts, source=import.meta.env, prefix=VITE_)
# ---

# @buildtime @required @type=url
VITE_API_URL={{PUBLIC_API_URL}}
```

```ts
// apps/web/src/main.ts
import { env } from "./env.ts";

fetch(new URL("/health", env.VITE_API_URL));
```

The file validates when the app loads in the browser. `vite build` does not run it, so run `envmng check <profile>` before the build in CI to catch missing values earlier. The file contains no Node.js imports.

### TanStack Start

TanStack Start builds on Vite: generate a client file as for [Vite](#vite) and a server file with `source=process.env` for server functions, as for [Next.js](#nextjs).

### Edge and workers

Edge runtimes and Cloudflare Workers have no filesystem. Where the platform provides `process.env`, use `source=process.env`: the file then imports only `envmng/runtime`, which uses no Node.js modules. Where variables arrive per request as bindings, use `source=none` and call the runtime yourself with the generated rules:

```dotenv
# @generateTypes(lang=ts, path=src/env.ts, source=none)
```

```ts
import { createEnv } from "envmng/runtime";
import { envSpec, type Env } from "./env.ts";

export default {
  fetch(request: Request, bindings: Record<string, string>) {
    const env = createEnv<Env>(envSpec, bindings, { phase: "runtime" });
    return new Response(`Region: ${env.REGION}`);
  },
};
```

## Keep the file current

- `envmng set <profile>`, `envmng check --fix` and a running `envmng watch` regenerate every file whose `.env.example` changed. `set --dry-run` lists them without writing.
- `envmng check` reports a missing or out-of-date file as `outdated_types`, an error, so CI fails when someone changes a decorator without regenerating.
- The first line records a hash of the generated content. envmng compares that hash, not the text, so formatters such as Prettier or Biome may reformat the file. Do not edit it by hand: the next regeneration replaces it.
- envmng only overwrites files whose first line says `// @generated by envmng`. If another file is at `path`, `check` reports `invalid_types_config` and leaves it alone.

## Runtime API

`envmng/runtime` has no dependencies and no Node.js imports. `envmng/runtime/node` adds the `.env` loader for Node.js.

| Export | Contract |
| --- | --- |
| `createEnv<T>(spec, values, options?)` | Validate and convert `values` (an object such as `process.env`) against `spec`. Returns a frozen object of type `Readonly<T>`; throws `EnvValidationError`. `options.phase` is `"build"` or `"runtime"`, default `detectPhase()`. |
| `parseEnv(spec, values, options?)` | Same checks without throwing: `{ values, deferred, issues }`. |
| `EnvValidationError` | `Error` with `issues: { key, message }[]`. |
| `detectPhase()` | `"build"` or `"runtime"`, as described in [Build time and runtime](#build-time-and-runtime). Safe where `process` does not exist. |
| `validateType(value, type)`, `coerceType(value, type)` | Check or convert one value; the rules `envmng check` uses. |
| `parseDotenv(text)` | Parse dotenv text as the `dotenv` package does. |
| `loadDotenv({ path?, override?, app?, warn? })` from `envmng/runtime/node` | Load `.env` (relative to the working directory) into `process.env` if it exists. Returns `{ path, loaded, keys, generatedFor }`. Existing values win unless `override`. With `app` (the app's repository-relative directory, set by the generated file), a file that `envmng set` generated for another directory triggers a warning through `warn`, by default `process.emitWarning`. |
| `EnvSpec`, `EnvVarSpec`, `EnvPhase`, `TypeSpec` | Types of the rules. |

## Security

- **No values in errors.** Validation messages name keys and rules only, so logs and crash reports of a failed start contain no secrets.
- **Sensitive values are hidden from logs.** `JSON.stringify(env)` and `console.log(env)` show `[redacted]` for `@sensitive` keys. Reading `env.DATABASE_URL` directly returns the value, and spreading the object (`{ ...env }`) copies it; treat those results as secret.
- **No secrets in builds or bundles.** `check` rejects `@sensitive` keys that are `@buildtime` or carry a client prefix, and a `prefix=` client file contains only matching keys.
- **Generated code is escaped.** Descriptions, enum members and defaults from `.env.example` are written as JSON string literals and comments with `*/` and control characters escaped, so a schema cannot inject code into `env.ts`.
- **Writes stay contained.** envmng writes only inside the repository, never into `node_modules` or `.git`, and never over a file it did not generate.
