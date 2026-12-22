# Typed env example

A small workspace that shows a generated, typed `env.ts`: a Node.js API that loads `.env` itself, and a Vite web app whose bundler inlines a public value. The tests in [`tests/cli.test.mjs`](../../tests/cli.test.mjs) run the commands below against these files and compare the output shown here. For the full guide, see [Typed environment](../../docs/typed-env.md).

| File | Purpose |
| --- | --- |
| [`.env.example`](./.env.example) | Shared keys and their rules |
| [`.envmng.local`](./.envmng.local) | A profile with synthetic values |
| [`apps/api/.env.example`](./apps/api/.env.example) | `@generateTypes` for the API, its own keys and rules |
| [`apps/api/src/env.ts`](./apps/api/src/env.ts) | Generated and checked in: types, rules and validation |
| [`apps/api/src/server.ts`](./apps/api/src/server.ts) | Reads typed values from `env` |
| [`apps/web/.env.example`](./apps/web/.env.example) | `@generateTypes` for the browser: only `VITE_` keys, read from `import.meta.env` |
| [`apps/web/src/env.ts`](./apps/web/src/env.ts) | Generated and checked in |
| [`apps/web/src/main.ts`](./apps/web/src/main.ts) | Uses `env.VITE_API_URL` |

The profile contains synthetic values so that the example works out of the box. In a real repository, keep `.envmng.<name>` files out of Git.

## How the API's types come about

`apps/api/.env.example` passes `DATABASE_URL`, `PORT` and `LOG_LEVEL` through from the root with `KEY={{KEY}}`. Such keys inherit their rules from the root `.env.example`, so the API's `env.ts` knows that `PORT` is a port with the default `3000` without repeating it. `CORS_ORIGINS` and `ENABLE_METRICS` only exist in the API and carry their own rules.

| Key | Rules | Type in `env.ts` |
| --- | --- | --- |
| `DATABASE_URL` | `@required @sensitive @type=url` (root) | `string` |
| `PORT` | `@type=port @default=3000` (root) | `number` |
| `LOG_LEVEL` | `@type=enum(debug, info, warn, error) @default=info` (root) | `"debug" \| "info" \| "warn" \| "error"` |
| `CORS_ORIGINS` | `@type=list(of=url) @default="http://localhost:5173"` | `readonly string[]` |
| `ENABLE_METRICS` | `@type=boolean @default=false` | `boolean` |

## Try it

Run these commands from this directory with envmng installed, so that `envmng/runtime` resolves:

```bash
envmng check local --strict
envmng set local
cd apps/api && node --experimental-strip-types src/server.ts
```

`check` confirms that both `env.ts` files match their `.env.example`. `set` writes the `.env` files, and the API prints typed values. `JSON.stringify(env)` hides the sensitive database URL:

```text
API listening on port 4000 with log level debug
CORS origins: http://localhost:5173, http://localhost:4173
Metrics: on
{"DATABASE_URL":"[redacted]","PORT":4000,"LOG_LEVEL":"debug","CORS_ORIGINS":["http://localhost:5173","http://localhost:4173"],"ENABLE_METRICS":true}
```

With an invalid value, the API stops before it does anything else and lists every problem, without the values:

```bash
PORT=http LOG_LEVEL=verbose node --experimental-strip-types src/server.ts
```

```text
EnvValidationError: Invalid environment (2 problems):
  - PORT: the value is not a valid port: must be a port number
  - LOG_LEVEL: the value is not a valid enum: must be one of debug, info, warn, error
```

Without `.env`, as in a container whose platform has not set `DATABASE_URL`, startup fails as well. During a build (`ENVMNG_PHASE=build`), the same file loads, because `DATABASE_URL` is only needed at runtime:

```text
EnvValidationError: Invalid environment (1 problem):
  - DATABASE_URL: required but missing or empty
```

## Change a rule

Edit a decorator, for example `@default=3000` to `@default=8080` in the root `.env.example`. `check` reports the API's `env.ts` as out of date until you regenerate it with `check --fix` or the next `set`:

```text
check local  ✕ 1 error(s) · 0 warning(s)
└── apps/api/src/env.ts
    └── ✕ errors (1)
        └── generated types missing or out of date
```
