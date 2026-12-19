# Working on envmng

These guidelines apply to the entire repository. Use pnpm from the repository root.

## Before changing a command

- Compare the request with the [CLI reference](docs/cli.md), command registration in `src/presentation/cli/index.ts` and existing tests. Check flags as well as command names.
- Extend an existing command when it already serves the same purpose. For a new command, explain when users should choose it over related commands.
- Preserve the public library API, exit codes, JSON schemas and scriptable output unless a breaking change is explicitly requested. For example, `current` prints only the profile name.

## Design and dependencies

Follow the [code map](docs/development.md#code-map) and the boundaries tested in `src/architecture.test.ts`.

- **Presentation** owns argument parsing, prompts, terminal output and JSON serialization. Reuse helpers in `src/presentation/output/`. Respect `NO_COLOR` and redirected output.
- **Logic** owns validation and business rules. Keep `core/` and `check/` pure. Use cases coordinate infrastructure calls and return structured results.
- **Infrastructure** owns filesystem access, watchers and subprocesses. It may use pure logic. Keep it independent of use cases and presentation.
- Keep dependencies acyclic. Give each function one responsibility, share repeated rules and avoid speculative abstractions. Explain the benefit of any new dependency.
- Support the Node.js versions and operating systems in [CI](.github/workflows/ci.yml). Use portable paths and explicit `.ts` imports for local source modules.

## Protect user data

- Keep values out of logs, errors and JSON. Only reveal values through an explicit option such as `diff --show-values`. Use synthetic secrets in tests and examples.
- Validate all targets before writing. Preserve production confirmations, dry-run behavior and unchanged file timestamps. Test mutations in temporary workspaces.

## Verify and deliver

- Add unit tests for new rules and CLI tests for observable changes. Cover regressions with a test that reproduces the bug. Check failure paths, redaction and exit codes.
- Update help, the [README](README.md) and relevant docs when behavior changes. For documentation-only changes, verify links, examples and command names.
- For code changes, run the same checks as CI.

```sh
pnpm exec vp fmt --check src tests scripts vite.config.ts
pnpm exec vp lint --deny-warnings src tests scripts vite.config.ts
pnpm run validate
pnpm run test:package
```

- Keep commits focused. Use the requested branch and PR for related changes. Separate unrelated work and leave user files untouched.
- Follow semantic versioning and the [publishing guide](docs/publishing.md) for releases. Run `pnpm run release:check` before publishing. It includes validation and the installed package test. Only publish when explicitly requested.
