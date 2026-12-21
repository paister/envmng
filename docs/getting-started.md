# Installation and setup

[Documentation](./index.md) · [File layout](./concepts.md) · [CLI reference](./cli.md)

Requires **Node.js ≥22.12**.

## Install

Install at the target repository root:

```bash
npm install --save-dev envmng
npx envmng --help
```

With pnpm: `pnpm add -D envmng`, then `pnpm exec envmng --help`. The remaining docs use `pnpm exec envmng`; `npx envmng` is the npm equivalent after installation.

- **Global CLI:** `npm install -g envmng`, then use `envmng` directly. A project-local dependency is recommended for a consistent team version.
- **Library at runtime:** install without `--save-dev` / `-D` in the package that imports it. See the [library API](./library.md).

### Local development and unreleased builds

In the envmng checkout, run `pnpm install && pnpm pack`. The `prepack` hook builds the CLI and library. Install the resulting `envmng-0.9.0.tgz` at the target repository root:

```bash
npm install --save-dev /path/to/envmng-0.9.0.tgz
```

For active development, run `pnpm run build` in the checkout and depend on it with `link:`, which symlinks the checkout so each rebuild takes effect without reinstalling: `"envmng": "link:../envmng"` in the target's root `devDependencies`, and in the `dependencies` of every app that imports a [typed `env.ts`](./typed-env.md), because `envmng/runtime` is loaded at runtime. These exports point to `dist/`, so rebuild after every change to the checkout. The [envmng-integrate skill](../skills/envmng-integrate/SKILL.md#from-a-local-checkout) lets a coding agent do this setup.

## Set up the target repository

Run commands from its root. envmng searches upward from the working directory for `pnpm-workspace.yaml` or `turbo.json`; without either marker, it uses the working directory itself.

### 1. Declare variables

Create a root `.env.example` with safe samples:

```dotenv
DATABASE_URL=
PORT=3000
```

Create `apps/api/.env.example` with the variables that app needs:

```dotenv
DATABASE_URL={{DATABASE_URL}}
PORT={{PORT}}
```

Any non-root directory with `.env.example` is a **consumer**; it need not live under `apps/`.

Create a root `.gitignore` if it does not exist. envmng adds ignore rules during profile creation only when that file already exists.

### 2. Create a profile

```bash
pnpm exec envmng create local
```

This copies examples to `.envmng.local` files and preserves existing profiles. Fill in real values in the **root** `.envmng.local`; keep placeholders in consumer profiles when possible. Do not commit `.envmng.*` profiles (root or consumer) or real credentials — `create` / `init` ignore them when a root `.gitignore` exists.

### 3. Check and generate

```bash
pnpm exec envmng check local && pnpm exec envmng set local
```

Use `check local --strict` if warnings, including referenced empty values, should block generation. Apps then load their generated `.env` through their framework or the [library loader](./library.md#loadgeneratedenv).

After editing profiles, repeat this step and restart affected processes. `set` overwrites generated files; it does not update running processes.

**Shortcut for an already configured checkout:** `pnpm exec envmng init` runs create → check → set for `local`. Use `--no-set` to stop before generation or `--strict` to block it on warnings.

Next: [everyday workflows](./workflows.md) or [file layout and Git rules](./concepts.md).
