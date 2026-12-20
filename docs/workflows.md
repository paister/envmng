# Everyday workflows

[Documentation](./index.md) · [Setup](./getting-started.md) · [CLI reference](./cli.md)

Run these commands from the target repository root. Examples use `local`; substitute your profile name.

## Work with profiles in a terminal

Use `pnpm exec envmng list` for the inventory and `pnpm exec envmng switch --strict` to select a profile and review the preview. Then start `pnpm exec envmng watch` in a separate terminal. Edits to that profile, including edits made by other commands such as `add`, can now cause automatic writes. Switching to another profile stops this watcher.

For scripts, read the active name without parsing a table.

```bash
profile=$(pnpm exec envmng current) || exit 1
pnpm exec envmng check "$profile"
```

## Change an existing value

Edit the root `.envmng.local`, then validate and regenerate:

```bash
pnpm exec envmng check local && pnpm exec envmng set local
```

Restart affected processes. Do not edit generated `.env` files: the next `set` replaces them.

For non-sensitive values, `pnpm exec envmng add local --key PORT --value 3001` updates the selected root profile without activation. Then run `check local && set local` with the CLI as shown above.

## Add a variable safely

Suppose `apps/api` needs `PAYMENT_API_KEY`:

1. Add `PAYMENT_API_KEY=` to root `.env.example`.
2. Add `PAYMENT_API_KEY={{PAYMENT_API_KEY}}` to `apps/api/.env.example` and its relevant profile templates, such as `.envmng.local`.
3. Add the real value to the ignored root `.envmng.local` using your editor. Supply values separately for other environments.
4. Run `check local && set local` with the CLI as shown above.

For existing files, `pnpm exec envmng check local --fix` can copy missing example assignments into profiles. [Review its write scope](./check.md#apply-repairs-with---fix) before using it; it may change other consumer profiles too.

Alternatively, `add local` stores the supplied value in the selected root profile and adds a missing key to an existing root `.env.example` as `KEY=` with an empty value. Existing example values stay unchanged; a missing root example is skipped. Only explicit `--sync-profiles` copies the same value to other existing root profiles missing the key; existing values are preserved. Consumer templates are not updated.

`add` never runs `set` or activates a profile, including `prod`; `.env` files and `.envmng` stay unchanged. Activate explicitly with `check <name> && set <name>` using the CLI; `set prod` asks for confirmation as usual.

**Prefer editing private profiles for secrets.** Values passed with `--value` may appear in shell history or process listings.

## Add a consumer

1. Create a `.env.example` in the new app's directory, for example `apps/worker/.env.example` with `DATABASE_URL={{DATABASE_URL}}`.
2. Ensure root `.env.example` declares `DATABASE_URL` with a safe sample.
3. Run `pnpm exec envmng create local` to create missing profile files. Existing ones are preserved; do not use `--force` for this.
4. Fill any missing root values, then validate and generate.
5. Configure the app to load its `.env` using its framework or the [library loader](./library.md#loadgeneratedenv).

Repeat for other profiles as needed. Do not nest the new consumer inside an existing one; discovery stops at the first `.env.example`.

## Create or switch profiles

```bash
pnpm exec envmng create staging
# Fill root .envmng.staging and review consumer templates.
pnpm exec envmng check staging && pnpm exec envmng set staging
```

`create` copies samples, not another profile's credentials. For an existing profile, only check and set are needed.

`set prod` asks for confirmation; `--yes` bypasses it. Other names, including `production`, do not trigger that protection. Switching writes local files—it does not deploy or restart anything.

## Remove a variable

To retire a variable, remove its code usage, consumer declarations, and consumer profile assignments. Remove the root example entry only when no consumer needs it. Remove its value from each relevant root profile:

```bash
pnpm exec envmng remove local --key OLD_KEY
```

Then check and regenerate. Removing a stored credential does not revoke it at the provider.

Once the example entries are gone, [`prune`](#bring-a-profile-back-in-sync-with-the-examples) removes the leftover values from every profile and template at once.

## Bring a profile back in sync with the examples

When keys were removed from the examples, existing profiles still contain them. `check` warns about each one as `unused_in_profile`. Preview and remove them:

```bash
pnpm exec envmng prune local --dry-run
pnpm exec envmng prune local
pnpm exec envmng set local
```

`prune` keeps keys that `.envmngignore` lists or that the code still reads, writes a `.bak` copy of every file it changes and always asks before changing `prod`. Leave out the name to prune all profiles. Keys that the examples declare but the profile lacks are the opposite case: `check --fix` adds them. See [prune](./cli.md#prune) for the rules.

## Delete a profile

To delete an entire profile:

```bash
pnpm exec envmng delete staging
```

Confirm by typing its name. This deletes root and consumer profile files, but **leaves generated `.env` files intact**. Activate another profile or remove obsolete output yourself.

## Validate in CI

For source/declaration checks without real credentials, use a disposable checkout with safe examples:

```bash
pnpm exec envmng create ci
pnpm exec envmng check ci
```

This permits warnings for empty samples. It checks declarations, not deployable credentials.

For a deployment profile, provision the root values and consumer templates through your CI secret process, then:

```bash
pnpm exec envmng check prod --strict && pnpm exec envmng set prod --yes
```

Strict mode rejects all warnings, including unused declarations. Review [source-scan limits](./check.md) before enforcing it. Never use `--fix` as a substitute for provisioning secrets or upload generated env files as artifacts.

## Before committing

Run `pnpm exec envmng check` for available profiles and optionally `pnpm exec envmng format`. Review staged files for secrets and tell teammates which new values they must supply through a secure channel.
