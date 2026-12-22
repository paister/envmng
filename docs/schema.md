# Schema reference

[Documentation home](./index.md) · [Validation](./check.md#describe-keys-with-schema-decorators) · [CLI reference](./cli.md)

This page lists every schema decorator and every type with its options, each with an example. Put decorators in a comment directly above the key in an `.env.example`: the root file for shared values, or an app's file for [values built in that app](./check.md#rules-for-app-values). The syntax is compatible with [`@env-spec`](https://varlock.dev/env-spec/overview/), so schemas written for varlock work too.

Each table shows values for the key above it and what `envmng check` reports for them. ✓ means the value passes. ✗ is an error with the reason that `check -v` shows; the value itself is never printed. ⚠ is a warning. A unit test runs every example on this page, so the results stay accurate.

Values are decoded the way the generated `.env` is loaded: quotes and inline comments are removed before the check, so `PORT="8080"` and `PORT=8080 # main port` both check `8080`. Empty values are only checked by `@required`; a type rule applies to non-empty values.

- [Writing decorators](#writing-decorators)
- [Required values](#required-values): `@required`, `@optional`, `@defaultRequired`
- [Defaults](#defaults): `@default`
- [Types](#types): [`string`](#string), [`number`](#number), [`boolean`](#boolean), [`url`](#url), [`email`](#email), [`port`](#port), [`enum`](#enum), [`list`](#list), [other types](#other-types)
- [Sensitive values](#sensitive-values): `@sensitive`, `@public`, `@defaultSensitive`
- [Build time and runtime](#build-time-and-runtime): `@buildtime`, `@runtime`
- [Typed env files](#typed-env-files): `@generateTypes`
- [Documentation](#documentation): descriptions, `@example`, `@docs`
- [Deprecation](#deprecation): `@deprecated`
- [Common mistakes](#common-mistakes)

## Writing decorators

```dotenv
# Plain comment lines describe the key.
# @required @type=url
# @docs(https://example.com/database)
DATABASE_URL=
```

- A comment whose text starts with `@` holds decorators. Several can share a line, separated by spaces, and a block can have several decorator lines.
- `@name` alone means `@name=true`. `@name=value` sets a value. Values with spaces need quotes: `@example="two words"`.
- Options go in parentheses: `@type=string(minLength=8, startsWith=sk_)`. Quote option values that contain commas, parentheses or spaces: `matches="^[a-z]+(-[a-z]+)*$"`.
- Text after a separate `#` is a comment: `# @type=port # main port`.
- A blank line or a divider (`# ---`) between the comment and the key detaches it. Detached blocks at the top of the file form the header for file-wide defaults.

## Required values

### `@required`

The key must have a non-empty value. A missing key, `KEY=`, `KEY=""` and `KEY=''` all fail.

```dotenv
# @required
API_TOKEN=
```

| Value | Result |
| --- | --- |
| `tok_123` | ✓ |
| `" "` | ✓ |
| (empty) | ✗ required value missing or empty |
| `""` | ✗ required value missing or empty |

### `@optional`

The key may be empty. Keys are optional by default, so `@optional` matters with `@defaultRequired`.

### `@defaultRequired`

Put `@defaultRequired` in the header to make every key in the file required unless it says `@optional`.

```dotenv
# @defaultRequired
# ---

DATABASE_URL=
```

| Value | Result |
| --- | --- |
| `postgres://localhost/app` | ✓ |
| (empty) | ✗ required value missing or empty |

```dotenv
# @defaultRequired
# ---

# @optional
SENTRY_DSN=
```

| Value | Result |
| --- | --- |
| (empty) | ✓ |

## Defaults

### `@default`

`@default=value` is the value the [typed `env.ts`](./typed-env.md) uses when the key is missing or empty. A required key with a default therefore passes `check` when it is empty. The default must pass the key's `@type`; otherwise `check` warns and the runtime reports it.

```dotenv
# @required @type=port @default=3000
PORT=
```

| Value | Result |
| --- | --- |
| (empty) | ✓ |
| `8080` | ✓ |
| `http` | ✗ must be a port number |

```dotenv
# @type=port @default=http
PORT=
```

| Value | Result |
| --- | --- |
| `8080` | ⚠ @default is not a valid port: must be a port number; the default is not used |

`check`, `set` and the generated `.env` files do not fill in defaults; only the runtime applies them, so the `.env` stays exactly what the profile says. Unquoted numbers are normalized (`@default=007` becomes `7`); quote a default to keep it as written: `@default="007"`.

## Types

`@type=name` or `@type=name(options)` checks non-empty values. The [typed `env.ts`](./typed-env.md#types-in-code) also converts them: `number` and `port` become numbers, `boolean` becomes `true` or `false`, `list` becomes an array and `enum` a union of its members.

### `string`

Any text. Without options, every value passes; options restrict it.

| Option | Meaning |
| --- | --- |
| `minLength=n` | At least `n` characters |
| `maxLength=n` | At most `n` characters |
| `startsWith=text` | Begins with `text` |
| `endsWith=text` | Ends with `text` |
| `matches=pattern` | Matches the regular expression `pattern` (JavaScript syntax, not anchored unless you add `^` and `$`) |

```dotenv
# @type=string(minLength=32)
SESSION_SECRET=
```

| Value | Result |
| --- | --- |
| `0123456789abcdef0123456789abcdef` | ✓ |
| `too-short` | ✗ must have at least 32 characters |

```dotenv
# @type=string(maxLength=5)
COUNTRY_CODE=
```

| Value | Result |
| --- | --- |
| `de-AT` | ✓ |
| `germany` | ✗ must have at most 5 characters |

```dotenv
# @type=string(startsWith=sk_)
STRIPE_SECRET_KEY=
```

| Value | Result |
| --- | --- |
| `sk_live_51H` | ✓ |
| `pk_live_51H` | ✗ must start with "sk_" |

```dotenv
# @type=string(endsWith=.example.com)
COOKIE_DOMAIN=
```

| Value | Result |
| --- | --- |
| `app.example.com` | ✓ |
| `app.example.org` | ✗ must end with ".example.com" |

```dotenv
# @type=string(matches="^[a-z]+-[0-9]+$")
BUILD_ID=
```

| Value | Result |
| --- | --- |
| `build-42` | ✓ |
| `Build 42` | ✗ must match /^[a-z]+-[0-9]+$/ |

Options combine. All of them must hold:

```dotenv
# @type=string(startsWith=sk_, minLength=12)
STRIPE_SECRET_KEY=
```

| Value | Result |
| --- | --- |
| `sk_live_51Hx` | ✓ |
| `sk_live` | ✗ must have at least 12 characters |
| `pk_live_51Hx` | ✗ must start with "sk_" |

### `number`

A decimal number, optionally signed and with an exponent.

| Option | Meaning |
| --- | --- |
| `min=n` | At least `n` |
| `max=n` | At most `n` |
| `isInt=true` | A whole number |

```dotenv
# @type=number
TIMEOUT_SECONDS=
```

| Value | Result |
| --- | --- |
| `30` | ✓ |
| `-1.5` | ✓ |
| `1e3` | ✓ |
| `30s` | ✗ must be a number |

```dotenv
# @type=number(min=1, max=10)
WORKERS=
```

| Value | Result |
| --- | --- |
| `4` | ✓ |
| `0` | ✗ must be at least 1 |
| `11` | ✗ must be at most 10 |

```dotenv
# @type=number(isInt=true)
RETRIES=
```

| Value | Result |
| --- | --- |
| `3` | ✓ |
| `3.5` | ✗ must be an integer |

### `boolean`

`true`, `false`, `1`, `0`, `yes`, `no`, `on` or `off`, in any case. No options.

```dotenv
# @type=boolean
ENABLE_METRICS=
```

| Value | Result |
| --- | --- |
| `true` | ✓ |
| `FALSE` | ✓ |
| `1` | ✓ |
| `off` | ✓ |
| `maybe` | ✗ must be true, false, 1, 0, yes, no, on or off |

### `url`

An absolute URL with a scheme and `://`, such as `https://…` or `postgres://…`. No options.

```dotenv
# @type=url
DATABASE_URL=
```

| Value | Result |
| --- | --- |
| `postgres://app@localhost:5432/app` | ✓ |
| `https://api.example.com/v1` | ✓ |
| `localhost:5432` | ✗ must be an absolute URL with a scheme, such as https:// |
| `api.example.com` | ✗ must be an absolute URL with a scheme, such as https:// |

### `email`

An address of the form `name@domain.tld`. No options.

```dotenv
# @type=email
ALERT_EMAIL=
```

| Value | Result |
| --- | --- |
| `ops@example.com` | ✓ |
| `ops@localhost` | ✗ must be an email address |

### `port`

A whole number from 0 to 65535.

| Option | Meaning |
| --- | --- |
| `min=n` | At least `n` instead of 0 |
| `max=n` | At most `n` instead of 65535 |

```dotenv
# @type=port
PORT=
```

| Value | Result |
| --- | --- |
| `3000` | ✓ |
| `"8080"` | ✓ |
| `70000` | ✗ must be at most 65535 |
| `http` | ✗ must be a port number |

```dotenv
# @type=port(min=1024, max=49151)
PORT=
```

| Value | Result |
| --- | --- |
| `8080` | ✓ |
| `80` | ✗ must be at least 1024 |
| `50000` | ✗ must be at most 49151 |

### `enum`

Exactly one of the listed members. Members are case-sensitive. Quote members that contain commas or spaces: `enum("a, b", c)`.

```dotenv
# @type=enum(debug, info, warn, error)
LOG_LEVEL=
```

| Value | Result |
| --- | --- |
| `info` | ✓ |
| `INFO` | ✗ must be one of debug, info, warn, error |
| `verbose` | ✗ must be one of debug, info, warn, error |

### `list`

Several values in one variable, separated by commas. Spaces around items and empty items are ignored, so `a, b,,c` holds `a`, `b` and `c`. The typed `env.ts` returns an array.

| Option | Meaning |
| --- | --- |
| `of=type` | Every item must be a valid `string` (default), `number`, `boolean`, `url`, `email` or `port` |
| `separator=text` | Split at `text` instead of `,` |
| `minItems=n` | At least `n` items |
| `maxItems=n` | At most `n` items |

```dotenv
# @type=list
ALLOWED_ORIGINS=
```

| Value | Result |
| --- | --- |
| `https://a.example.com, https://b.example.com` | ✓ |
| `single` | ✓ |

```dotenv
# @type=list(of=port)
EXTRA_PORTS=
```

| Value | Result |
| --- | --- |
| `8080, 8443` | ✓ |
| `8080, http` | ✗ item 2 must be a port number |

```dotenv
# @type=list(of=url, separator=;)
WEBHOOK_URLS=
```

| Value | Result |
| --- | --- |
| `https://a.example.com/hook;https://b.example.com/hook` | ✓ |
| `a.example.com/hook;https://b.example.com/hook` | ✗ item 1 must be an absolute URL with a scheme, such as https:// |

```dotenv
# @type=list(minItems=1, maxItems=3)
ADMIN_EMAILS=
```

| Value | Result |
| --- | --- |
| `a@example.com, b@example.com` | ✓ |
| `,` | ✗ must have at least 1 items |
| `a, b, c, d` | ✗ must have at most 3 items |

### Other types

varlock also defines `domain`, `ip`, `semver`, `isoDate`, `timeZone`, `uuid`, `md5`, `simpleObject`, `duration`, `array` and `record`. envmng accepts them so that varlock schemas load, but does not check them yet; `inspect` marks them as not checked, and the typed `env.ts` returns their values as strings. For comma-separated values, use [`list`](#list).

```dotenv
# @type=uuid
TENANT_ID=
```

| Value | Result |
| --- | --- |
| `anything` | ✓ |

Any other name is probably a typo. It produces a warning, and the value is not checked:

```dotenv
# @type=prot
PORT=
```

| Value | Result |
| --- | --- |
| `3000` | ⚠ unknown @type prot; did you mean port? |

## Sensitive values

`@sensitive` marks a value as secret, `@public` as safe to show. `@defaultSensitive` in the header makes every key sensitive unless it says `@public`. envmng never prints values in either case; today the flag appears in `inspect` and guides `envmng schema` suggestions.

```dotenv
# @defaultSensitive
# ---

# @public @type=url
PUBLIC_SITE_URL=

STRIPE_SECRET_KEY=
```

A sensitive key must not reach a build or a browser. `check` reports an error (`sensitive_exposed`) when a `@sensitive` key is also [`@buildtime`](#build-time-and-runtime) or has a prefix that frameworks put into client bundles: `NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`, `NUXT_PUBLIC_`, `EXPO_PUBLIC_`, `REACT_APP_`, `VUE_APP_` or `GATSBY_`.

An app key that does not set `@sensitive` or `@public` itself counts as sensitive here when its value is built from a sensitive shared key. With `# @sensitive` above `API_SECRET` in the root `.env.example`, `VITE_SECRET={{API_SECRET}}` in an app is reported too, as is `VITE_AUTH=Bearer {{API_SECRET}}`.

Fix the key, not the flag:

- **Client prefix:** rename the key without the prefix, for example `PUBLIC_STRIPE_SECRET` to `STRIPE_SECRET`, and update its uses in code, templates and the deployment platform. Server code reads it from there.
- **`@buildtime`:** remove `@buildtime` and read the value when the app runs.
- **Never remove `@sensitive` just to silence the error.** The value would still reach the build or bundle, and envmng would stop protecting it. Only use `@public` for values that really are not secret, such as a publishable key.
- If the value has already been in a client bundle or image, rotate it.

```dotenv
# @defaultSensitive
# ---

VITE_STRIPE_KEY=
```

| Value | Result |
| --- | --- |
| `pk_test_123` | ✗ its VITE_ prefix exposes it to client code |

```dotenv
# @defaultSensitive
# ---

# @public
VITE_STRIPE_KEY=
```

| Value | Result |
| --- | --- |
| `pk_test_123` | ✓ |

The typed `env.ts` also hides sensitive values when the env object is serialized or logged as a whole.

## Build time and runtime

Most variables are only needed when the app runs: database URLs, API secrets, ports. Some are needed while the app is built, such as `NEXT_PUBLIC_*` and `VITE_*` values that the bundler writes into client code. `@buildtime` marks those; `@runtime` is the default and can be written for clarity.

The [typed `env.ts`](./typed-env.md#build-time-and-runtime) uses the phase: during a build it requires only `@buildtime` keys, so `next build` or `docker build` does not fail for a missing `DATABASE_URL` that only the running container receives. When the app starts, it requires the runtime keys. Values of the other phase are still checked when they are set.

```dotenv
# @buildtime @required @type=url
NEXT_PUBLIC_API_URL=

# @runtime @required @sensitive @type=url
DATABASE_URL=
```

```dotenv
# @buildtime @sensitive
SENTRY_AUTH_TOKEN=
```

| Value | Result |
| --- | --- |
| `sntrys_123` | ✗ @buildtime puts it into the build output |

`check` and `set` validate every key regardless of phase, because a profile describes the complete environment. Coolify distinguishes build and runtime variables in the same way.

## Typed env files

`@generateTypes` in the header of an `.env.example` generates a typed `env.ts` from the decorators above, with types, the rules, and validation when the app starts. See [Typed environment](./typed-env.md) for the options and examples.

```dotenv
# @generateTypes(lang=ts, path=src/env.ts)
# ---

# @required @type=port @default=3000
PORT=
```

| Value | Result |
| --- | --- |
| `3000` | ✓ |

## Documentation

Plain comment lines above the key become its description. `@example` gives a sample value, and `@docs` links to documentation; repeat `@docs` for several links, or pass a label first. `envmng inspect` shows all of them.

```dotenv
# Connection string for the main database
# @required @sensitive @type=url @example="postgres://app@localhost:5432/app"
# @docs(https://www.postgresql.org/docs/current/libpq-connect.html)
# @docs("Runbook", https://wiki.example.com/database)
DATABASE_URL=
```

`envmng inspect DATABASE_URL` starts with:

```text
DATABASE_URL
Schema
  Connection string for the main database
  url  required  sensitive
  example: postgres://app@localhost:5432/app
  docs: https://www.postgresql.org/docs/current/libpq-connect.html
  docs: Runbook https://wiki.example.com/database
```

`@example` is documentation only: `create` and `check --fix` copy the assignment value, not the example.

## Deprecation

`@deprecated` marks a key that should no longer be used; add a message for the replacement. In the root file it warns while a consumer template still references the key; in an app's file it warns while the app's template still sets a non-empty value.

```dotenv
# @deprecated="use DATABASE_URL"
DB_HOST=
```

With `apps/api/.envmng.local` still containing `DB_HOST={{DB_HOST}}`, `envmng check local -v` reports:

```text
check local  ✕ 0 error(s) · 1 warning(s)
└── .env.example
    └── ⚠ warnings (1)
        └── DB_HOST  deprecated, still referenced
            └── use DATABASE_URL
```

## Common mistakes

Each of these produces an `invalid_schema` warning, and only the affected rules are skipped. For syntax problems the warning gives line and column.

| Written | Problem |
| --- | --- |
| `# @required`, then a blank line, then `KEY=` | The blank line detaches the decorators from the key. |
| `# @type=` | The value is missing. |
| `# @type=string(minLength=5` | The closing parenthesis is missing. |
| `# @required strict` | Text that is not a decorator. Use a separate `# comment` or a plain comment line. |
| `# @type=prot` | Unknown type; the warning suggests the closest name. |
| `# @type=string(matches="[")` | The regular expression is invalid. |
| `# @type=port @default=http` | The default does not pass the type. |

## Security

- **Values stay private.** Findings name the key, the file and the rule, never the value. `envmng schema` prints rules only.
- **Schema text is escaped.** Descriptions, examples, links, deprecation messages, type options and error messages come from `.env.example`, which may come from someone else. envmng prints control characters in them as escapes such as `\u001b`, in text and JSON output, so a schema cannot clear the screen, change the terminal title, set the clipboard or forge links.
- **Broken comments are contained.** The reader never evaluates anything, limits nesting to 32 levels and reports a broken comment as an `invalid_schema` warning, so a hostile schema cannot crash envmng.
- **Review `matches` patterns like code.** A pattern runs on JavaScript's regular expression engine. Patterns with nested repetition, such as `^(a+)+$`, can take a very long time on long values. Review schema changes from others before running `check`, `set` or `watch` with real profiles, especially in CI.
