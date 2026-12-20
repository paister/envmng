# Schema example

A small workspace that shows how envmng validates values with [`@env-spec`](https://varlock.dev/env-spec/overview/) decorators. The tests in [`tests/cli.test.mjs`](../../tests/cli.test.mjs) run every command below against these files, so the output shown here stays accurate.

| File | Purpose |
| --- | --- |
| [`.env.example`](./.env.example) | Central keys with the schema in comments |
| [`.envmng.local`](./.envmng.local) | A valid profile with synthetic values |
| [`.envmng.broken`](./.envmng.broken) | A profile with one mistake per rule |
| [`apps/api/.env.example`](./apps/api/.env.example) | Variables the API needs, as placeholders |
| `apps/api/.envmng.<name>` | Profile templates for the API |
| [`apps/api/src/server.ts`](./apps/api/src/server.ts) | Source code that reads the variables |

Both profiles contain synthetic values so that the example works out of the box. In a real repository, keep `.envmng.<name>` files out of Git.

## Start a schema from existing values

Without a schema, `envmng schema` suggests decorators from the values in your profiles: `@required` when every profile sets the key, `@sensitive` for names such as `SECRET` or `TOKEN` and URLs with a password, and a `@type` when every value fits it. It prints rules only, never values. Review the suggestions, then add them with `--write`.

```bash
envmng schema -p local
envmng schema -p local --write
```

This example already has a schema, so only the keys without a required rule remain:

```text
Schema suggestions for .env.example (profiles: local)
  PORT            @required
  LOG_LEVEL       @required
  ENABLE_METRICS  @required
3 keys, 3 decorators. Review them, then run envmng schema --write to add them.
```

Choose the profiles to learn from with `-p`. A value that is empty in one of them makes the key optional, and a type is suggested only when every value fits it. Enums, string rules and `@deprecated` are left to you.

## Try it

Run these commands from this directory, using a global envmng or `npx envmng`:

```bash
envmng check local --strict
envmng set local --strict
envmng inspect DATABASE_URL
envmng check broken -v
```

The valid profile passes and generates `.env` and `apps/api/.env`. The broken profile fails with exit code 1 and names each rule without printing a value:

```text
check broken  ✕ 5 error(s) · 1 warning(s)
├── .envmng.broken
│   └── ✕ errors (5)
│       ├── DATABASE_URL  value does not match @type
│       │   └── url: must be an absolute URL
│       ├── ENABLE_METRICS  value does not match @type
│       │   └── boolean: must be true, false, 1, 0, yes, no, on or off
│       ├── LOG_LEVEL  value does not match @type
│       │   └── enum: must be one of debug, info, warn, error
│       ├── PORT  value does not match @type
│       │   └── port: must be at least 1024
│       └── SESSION_SECRET  required value missing or empty
└── .env.example
    └── ⚠ warnings (1)
        └── DB_HOST  deprecated, still referenced
            └── use DATABASE_URL
```

`set broken --strict` refuses to write files for the same reasons. Without `--strict`, `set broken` writes the files and prints the findings as warnings.
