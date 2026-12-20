# Schema example

A small workspace that shows how envmng validates values with schema decorators (syntax compatible with [`@env-spec`](https://varlock.dev/env-spec/overview/)). The tests in [`tests/cli.test.mjs`](../../tests/cli.test.mjs) run every command below against these files, so the output shown here stays accurate. For every decorator, type and option on its own, with example values, see the [schema reference](../../docs/schema.md).

| File | Purpose |
| --- | --- |
| [`.env.example`](./.env.example) | Shared keys with the root schema in comments |
| [`.envmng.local`](./.envmng.local) | A valid profile with synthetic values |
| [`.envmng.broken`](./.envmng.broken) | A profile with one mistake per rule |
| [`apps/api/.env.example`](./apps/api/.env.example) | Variables the API needs, with the app schema for its own values |
| `apps/api/.envmng.<name>` | Profile templates for the API |
| [`apps/api/src/server.ts`](./apps/api/src/server.ts) | Source code that reads the variables |

Both profiles contain synthetic values so that the example works out of the box. In a real repository, keep `.envmng.<name>` files out of Git.

## Where rules live

- The root `.env.example` describes shared values. envmng checks them in the root profile, for example `PORT` and `DATABASE_URL`.
- An app's `.env.example` describes values that are built or set in that app. envmng checks them after rendering, so `API_BASE_URL=http://localhost:{{PORT}}/api` is checked as a complete URL, and `LOG_FORMAT`, which only the API uses, is checked although the root has no such key.
- An app key that only passes a shared value through, such as `PORT={{PORT}}`, needs no rule of its own: the root rule already checks that value.

## Start a schema from existing values

Without a schema, `envmng schema` suggests decorators from the values in your profiles, for the root and every app: `@required` when every profile sets the key, `@sensitive` for names such as `SECRET` or `TOKEN`, URLs with a password and app values built from a sensitive shared key, and a `@type` when every value fits it. It prints rules only, never values. Review the suggestions, then add them with `--write`.

```bash
envmng schema -p local
envmng schema -p local --write
```

This example already has a schema, so only the keys without a required rule remain:

```text
Schema suggestions (profiles: local)
.env.example
  PORT            @required
  LOG_LEVEL       @required
  ENABLE_METRICS  @required
apps/api/.env.example
  LOG_FORMAT      @required
4 keys, 4 decorators in 2 files. Review them, then run envmng schema --write to add them.
```

Choose the profiles to learn from with `-p`. A value that is empty in one of them makes the key optional, and a type is suggested only when every value fits it. Enums, string rules and `@deprecated` are left to you.

To add a new key together with its rule, pass the decorators to `add`. The value is checked first, and nothing is written if it breaks the rule:

```bash
envmng add local --key API_TIMEOUT --value 30 --schema "@required @type=number(min=1)"
```

## Try it

Run these commands from this directory, using a global envmng or `npx envmng`:

```bash
envmng check local --strict
envmng set local --strict
envmng inspect DATABASE_URL
envmng check broken -v
```

The valid profile passes and generates `.env` and `apps/api/.env`. The broken profile fails with exit code 1 and names each rule without printing a value. Root findings point to `.envmng.broken`, app findings to `apps/api/.envmng.broken`:

```text
check broken  ✕ 7 error(s) · 2 warning(s)
├── .envmng.broken
│   └── ✕ errors (5)
│       ├── DATABASE_URL  value does not match @type
│       │   └── url: must be an absolute URL with a scheme, such as https://
│       ├── ENABLE_METRICS  value does not match @type
│       │   └── boolean: must be true, false, 1, 0, yes, no, on or off
│       ├── LOG_LEVEL  value does not match @type
│       │   └── enum: must be one of debug, info, warn, error
│       ├── PORT  value does not match @type
│       │   └── port: must be at least 1024
│       └── SESSION_SECRET  required value missing or empty
├── .env.example
│   └── ⚠ warnings (1)
│       └── DB_HOST  deprecated, still referenced
│           └── use DATABASE_URL
└── apps/api/.envmng.broken
    ├── ✕ errors (2)
    │   ├── API_BASE_URL  value does not match @type
    │   │   └── url: must be an absolute URL with a scheme, such as https://
    │   └── LOG_FORMAT  value does not match @type
    │       └── enum: must be one of json, pretty
    └── ⚠ warnings (1)
        └── LEGACY_DB_HOST  in no .env.example, unused in profile

Remove keys that no .env.example declares: pnpm envmng prune broken
```

The broken API template also still sets `LEGACY_DB_HOST`, which `apps/api/.env.example` does not declare, so `check` warns that it is unused and suggests [`prune`](../../docs/cli.md#prune).

`set broken --strict` refuses to write files for the same reasons. Without `--strict`, `set broken` writes the files and prints the findings as warnings. `run broken --app apps/api --strict` checks the root and the API, but not other apps.
