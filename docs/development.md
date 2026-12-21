# Development

[Documentation](./index.md)

In the envmng checkout:

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run test:cli
pnpm run test:package
```

`build` generates the CLI, library, and declarations in `dist/`. `test:cli` tests the compiled CLI against temporary repositories. `test:package` packs and installs the actual tarball into an isolated npm project, checking its binary and library exports; it needs access to the npm registry.

`pnpm run validate` combines type checking, unit tests, and CLI smoke tests. GitHub CI runs validation and the package installation test on Ubuntu (Node.js 22.12, 24 and 26), macOS and Windows (Node.js 24). The Ubuntu Node.js 24 job also runs the following checks.

```bash
pnpm exec vp fmt --check src tests scripts vite.config.ts
pnpm exec vp lint --deny-warnings src tests scripts vite.config.ts
```

## Run from source

Without building, run the CLI straight from the TypeScript sources, for example in another repository:

```bash
node --experimental-strip-types /path/to/envmng/src/envmng.ts check
```

Node.js only strips type annotations; it cannot run TypeScript syntax that generates code, such as parameter properties (`constructor(readonly x: string)`), `enum` or `namespace`. `tsconfig.json` sets `erasableSyntaxOnly`, so `pnpm run typecheck` rejects that syntax, and a CLI test runs `src/envmng.ts` this way.

## Package

```bash
pnpm pack
```

The `prepack` hook builds automatically. The tarball contains compiled output, the README, and documentation. Runtime dependencies are installed by the consuming package manager.

See [Publishing](./publishing.md) for release metadata, verification, and npm publication. Publishing is manual; CI does not receive npm credentials or publish packages.

## Code map

| Location | Responsibility |
| --- | --- |
| `src/envmng.ts` | CLI entry point |
| `src/presentation/` | Parse arguments, prompt users, render command results and JSON |
| `src/lib/env-schema/` | env-schema: self-contained reader for schema decorator comments, compatible with the `@env-spec` syntax. It imports nothing from envmng and has its own [README](https://github.com/paister/envmng/tree/main/src/lib/env-schema#readme) and tests, including parity tests against `@env-spec/parser`, a devDependency used only there. |
| `src/logic/core/`, `src/logic/check/` | Parse, render and validate environment data without I/O. `core/schema.ts` turns decorators from `src/lib/env-schema/` into schema rules; `check/schema.ts` applies them. |
| `src/logic/use-cases/` | Coordinate workspace operations and return results to commands |
| `src/infrastructure/` | Read files, discover consumers, maintain catalogues, watch directories and run subprocesses |
| `src/index.ts` | Public library API |
| `src/runtime/` | `envmng/runtime` and `envmng/runtime/node`, shipped into applications: validation and conversion of values, the dotenv parser and the `.env` loader. Self-contained; only `node.ts` may import Node.js modules, so the rest runs in browsers and edge runtimes. `check` uses the same type rules from `runtime/types.ts`. |
| `src/logic/core/typegen.ts` | Renders the typed `env.ts` for `@generateTypes`; `src/logic/use-cases/types.ts` compares it with the files on disk and writes it for `set` and `check --fix`. |
| `skills/envmng-integrate/` | Agent Skill for introducing envmng into a project; shipped in the package. `src/skills.test.ts` checks its frontmatter and that every relative link resolves to a packaged file and heading. Update it when commands or setup steps change. |
| `examples/typed-env/` | Typed env workspace; a CLI test runs its API and compares the output in its README |
| `tests/cli.test.mjs` | Built CLI smoke tests |
| `examples/schema/` | Documented schema workspace; a CLI test runs it and compares its README output and the schema embedded in `docs/check.md` |
| `docs/schema.md` | Schema reference; `src/logic/check/schema-docs.test.ts` runs every example table against the validator, and a CLI test compares its `inspect` and `check` output |

Libraries under `src/lib/` and the runtime under `src/runtime/` only import their own files, and production code never imports `@env-spec/parser`. A parity test compares `src/runtime/dotenv.ts` with the `dotenv` package. Use cases can call infrastructure adapters. Adapters can use the pure logic modules. Keep terminal output in presentation and direct filesystem access in infrastructure. The architecture test checks these boundaries during the unit test run.

For example, `set` and `watch` both call `prepareActivation`. It returns a report for display and an operation that holds the rendered files privately. Each command chooses how to present the report.


Dependency direction: `cli → commands → {check, catalogue, workspace, core, interactive}`. Domain packages (`check`, `core`, `catalogue`, `workspace`) do not import `cli` or `commands`.

Update the relevant docs when changing behavior. Use fake values in tests and examples, never real credentials.
