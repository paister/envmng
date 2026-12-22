import { showKey, showMatrix } from "../commands/analysis.ts";
import type { Argv } from "yargs";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { addEnvKey } from "../commands/add.ts";
import { checkEnv } from "../commands/check.ts";
import { createEnv } from "../commands/create.ts";
import { deleteEnv } from "../commands/delete.ts";
import { formatEnv } from "../commands/format.ts";
import { initEnv } from "../commands/init.ts";
import { removeEnvVar } from "../commands/remove.ts";
import { pruneEnv } from "../commands/prune.ts";
import { showStatus, showDiff } from "../commands/inspect.ts";
import { showSchemaSuggestions } from "../commands/schema.ts";
import { runEnv } from "../commands/run.ts";
import { showProfiles, switchProfile } from "../commands/profiles.ts";
import { watchProfile } from "../commands/watch.ts";
import { requireActiveEnv } from "../../infrastructure/workspace/config.ts";
import { setEnv } from "../commands/set.ts";
import { AbortedError } from "../../logic/core/errors.ts";
import { resolveAddInput } from "./add-input.ts";

const jsonOption = { type: "boolean", describe: "Write a single JSON document" } as const;

const withName = <T>(y: Argv<T>) =>
  y.positional("name", {
    describe: "Env profile slug (local, prod, prev, …)",
    type: "string",
    demandOption: true,
  });

const withOptionalName = <T>(y: Argv<T>) =>
  y.positional("name", {
    describe: "Env profile slug (default: local)",
    type: "string",
    default: "local",
  });

/** Wire yargs commands; `root` is the monorepo root. */
export const runCli = async (
  root: string,
  argv: string[] = hideBin(process.argv),
): Promise<void> => {
  try {
    // Keep child arguments out of yargs, including numeric strings and nested separators.
    const separator = argv[0] === "run" ? argv.indexOf("--") : -1;
    const command = separator < 0 ? [] : argv.slice(separator + 1);
    await yargs(separator < 0 ? argv : argv.slice(0, separator))
      .scriptName("envmng")
      .usage("$0 <command> [options]")
      .epilogue(
        [
          "Central values:   /.envmng.{name}                    (from root .env.example)",
          "Consumer templates: <dir>/.envmng.{name}             (dirs with .env.example, {{VAR}})",
          "Runtime output:   .env / <consumer>/.env",
        ].join("\n"),
      )
      .command("current", "Print only the recorded active profile name", {}, () =>
        console.log(requireActiveEnv(root)),
      )
      .command(
        "list",
        "List profiles, template coverage and central key counts",
        (y) => y.option("json", jsonOption),
        (args) => showProfiles(root, !!args.json),
      )
      .command(
        "switch",
        "Choose a profile interactively, preview and confirm activation",
        (y) =>
          y.option("strict", {
            type: "boolean",
            describe: "Reject rendering warnings and schema findings",
          }),
        (args) => switchProfile(root, !!args.strict),
      )
      .command(
        "watch [name]",
        "Activate and keep generated files in sync",
        (y) =>
          y
            .positional("name", {
              type: "string",
              describe: "Profile to watch (default: active profile)",
            })
            .option("strict", {
              type: "boolean",
              describe: "Reject empty referenced values and schema warnings",
            })
            .option("verbose", {
              type: "boolean",
              alias: "v",
              describe: "Show affected keys instead of counts",
            })
            .option("yes", {
              type: "boolean",
              alias: "y",
              describe: "Skip initial prod confirmation",
            }),
        (args) =>
          watchProfile(root, args.name ?? requireActiveEnv(root), {
            yes: !!args.yes,
            strict: !!args.strict,
            verbose: !!args.verbose,
          }),
      )
      .command(
        "inspect <key>",
        "Where is a central variable used?",
        (y) =>
          y
            .positional("key", { type: "string", demandOption: true })
            .option("include-tests", {
              type: "boolean",
              describe: "Include static references in test files",
            })
            .option("json", jsonOption),
        (args) => showKey(root, args.key, !!args.includeTests, !!args.json),
      )
      .command(
        "matrix",
        "Which apps reference each central variable?",
        (y) =>
          y
            .option("profiles", {
              type: "boolean",
              describe: "Show central key availability by profile",
            })
            .option("json", jsonOption),
        (args) => showMatrix(root, !!args.profiles, !!args.json),
      )
      .command(
        "schema",
        "Suggest schema decorators for the root .env.example from profile values",
        (y) =>
          y
            .option("profile", {
              alias: "p",
              type: "string",
              array: true,
              describe: "Profile to learn from; repeatable (default: all central profiles)",
            })
            .option("write", {
              type: "boolean",
              describe: "Add the suggestions to the root .env.example",
            })
            .option("json", jsonOption),
        (args) =>
          showSchemaSuggestions({
            root,
            profiles: args.profile?.map(String),
            write: !!args.write,
            json: !!args.json,
          }),
      )
      .command(
        "status",
        "Check generated files against the active profile",
        (y) => y.option("json", jsonOption),
        (args) => showStatus(root, !!args.json),
      )
      .command(
        "diff [from] [to]",
        "Compare two profiles or use --active to compare disk with expected output",
        (y) =>
          y
            .option("json", jsonOption)
            .conflicts("json", "show-values")
            .positional("from", { type: "string" })
            .positional("to", { type: "string" })
            .option("active", {
              type: "boolean",
              describe: "Compare existing .env files with the active profile",
            })
            .option("show-values", {
              type: "boolean",
              describe: "Print values, including secrets",
            }),
        (args) => showDiff(root, args.from, args.to, !!args.active, !!args.showValues, !!args.json),
      )
      .command(
        "init [name]",
        "Onboard a checkout: create → check → set (default profile: local)",
        (y) =>
          withOptionalName(y)
            .option("force", {
              type: "boolean",
              default: false,
              describe: "Overwrite existing profile files on create",
            })
            .option("set", {
              type: "boolean",
              default: true,
              describe: "Render generated .env files after create/check",
            })
            .option("yes", {
              alias: "y",
              type: "boolean",
              default: false,
              describe: 'Skip confirmation when name is "prod"',
            })
            .option("strict", {
              type: "boolean",
              default: false,
              describe: "Fail init when check reports warnings",
            })
            .option("verbose", {
              alias: "v",
              type: "boolean",
              default: false,
              describe: "Verbose check / set output",
            }),
        async (args) => {
          const name = String(args.name ?? "local");
          const { checkOk } = await initEnv({
            root,
            name,
            force: Boolean(args.force),
            apply: args.set !== false,
            yes: Boolean(args.yes),
            strict: Boolean(args.strict),
            verbose: Boolean(args.verbose),
          });
          if (!checkOk) process.exit(1);
        },
      )
      .command(
        "create <name>",
        "Copy .env.example → .envmng.<name> (root values + consumer templates)",
        (y) =>
          withName(y).option("force", {
            type: "boolean",
            default: false,
            describe: "Overwrite existing .envmng.<name> files",
          }),
        (args) => {
          createEnv({ root, name: String(args.name), force: Boolean(args.force) });
        },
      )
      .command(
        "run <name>",
        "Run with profile variables in memory. Put -- before the command",
        (y) =>
          withName(y)
            .option("app", {
              type: "string",
              requiresArg: true,
              describe: "Consumer path relative to the workspace root",
            })
            .option("override", { type: "boolean", describe: "Replace inherited variables" })
            .option("strict", {
              type: "boolean",
              describe: "Reject empty referenced values and schema findings",
            })
            .option("yes", { alias: "y", type: "boolean", describe: "Skip prod confirmation" })
            .option("verbose", {
              alias: "v",
              type: "boolean",
              describe: "Print execution details to stderr",
            }),
        async (args) => {
          process.exitCode = await runEnv(
            {
              root,
              name: String(args.name),
              app: args.app,
              override: !!args.override,
              strict: !!args.strict,
              yes: !!args.yes,
              verbose: !!args.verbose,
            },
            command,
          );
        },
      )
      .command(
        "set <name>",
        "Render consumer .envmng.{name} + root .envmng.{name} → .env files (+ @generateTypes env.ts)",
        (y) =>
          withName(y)
            .option("dry-run", {
              type: "boolean",
              describe: "Preview changes without writing files",
            })
            .option("strict", {
              type: "boolean",
              describe: "Abort before writing on rendering warnings or schema findings",
            })
            .option("yes", {
              alias: "y",
              type: "boolean",
              default: false,
              describe: 'Skip confirmation when name is "prod"',
            })
            .option("verbose", {
              alias: "v",
              type: "boolean",
              default: false,
              describe: "List unresolved {{placeholders}}",
            }),
        async (args) => {
          await setEnv({
            strict: !!args.strict,
            dryRun: !!args.dryRun,
            root,
            name: String(args.name),
            yes: Boolean(args.yes),
            verbose: Boolean(args.verbose),
          });
        },
      )
      .command(
        "add [name]",
        "Declare KEY in root .env.example and update profile value without activation",
        (y) =>
          y
            .positional("name", {
              describe: "Env profile slug (local, prod, …) — prompted if omitted",
              type: "string",
            })
            .option("key", {
              type: "string",
              describe: "Env key to set — prompted if omitted",
            })
            .option("value", {
              type: "string",
              describe: "Env value — prompted if omitted (use '' for empty)",
            })
            .option("sync-profiles", {
              type: "boolean",
              default: false,
              describe:
                "Also copy the value to other root .envmng.{name} profiles that lack the key",
            })
            .option("schema", {
              type: "string",
              describe: "schema decorators for the key in root .env.example",
            })
            .example("$0 add local --key NODE_ENV --value development", "Root catalogue + profile")
            .example(
              "$0 add local --key MY_KEY --value 'x' --sync-profiles",
              "Also sync other profiles",
            )
            .example(
              "$0 add local --key API_URL --value https://api.example.test --schema '@required @type=url'",
              "Declare a rule and check the value against it",
            )
            .example("$0 add", "Interactive: asks name, key, value and schema"),
        async (args) => {
          const resolved = await resolveAddInput({
            root,
            name: args.name === undefined || args.name === "" ? undefined : String(args.name),
            key: args.key === undefined ? undefined : String(args.key),
            value: args.value === undefined ? undefined : String(args.value),
            syncProfiles: Boolean(args["sync-profiles"]),
            schema: args.schema === undefined ? undefined : String(args.schema),
          });
          await addEnvKey(resolved);
        },
      )
      .command(
        "remove <name>",
        "Remove KEY from root .envmng.{name}",
        (y) =>
          withName(y)
            .option("key", {
              type: "string",
              demandOption: true,
              describe: "Env key to remove",
            })
            .example("$0 remove local --key MY_KEY", "Delete MY_KEY from .envmng.local"),
        (args) => {
          removeEnvVar({
            root,
            name: String(args.name),
            key: String(args.key),
          });
        },
      )
      .command(
        "prune [name]",
        "Remove profile keys that no .env.example declares; omit name = every profile",
        (y) =>
          y
            .positional("name", {
              describe: "Env profile slug (omit = all existing profiles)",
              type: "string",
            })
            .option("dry-run", {
              type: "boolean",
              default: false,
              describe: "Preview the keys to remove without writing files",
            })
            .option("yes", {
              alias: "y",
              type: "boolean",
              default: false,
              describe: 'Skip confirmation (not for "prod", which always asks)',
            })
            .example("$0 prune local --dry-run", "Show which keys would be removed")
            .example("$0 prune local", "Remove them after confirmation, with a .bak backup")
            .example("$0 prune --yes", "Every profile without asking; prod still asks"),
        async (args) => {
          await pruneEnv({
            root,
            name: args.name === undefined || args.name === "" ? undefined : String(args.name),
            dryRun: Boolean(args.dryRun),
            yes: Boolean(args.yes),
          });
        },
      )
      .command(
        "delete <name>",
        "Delete an entire profile (root + consumer .envmng.{name}) — requires confirmation",
        (y) =>
          withName(y).option("yes", {
            alias: "y",
            type: "boolean",
            default: false,
            describe: "Skip confirmation (dangerous)",
          }),
        async (args) => {
          await deleteEnv({
            root,
            name: String(args.name),
            yes: Boolean(args.yes),
          });
        },
      )
      .command(
        "check [name]",
        "Validate profile(s), source↔.env.example and generated env.ts; omit name = every profile",
        (y) =>
          y
            .option("json", jsonOption)
            .positional("name", {
              describe: "Env profile slug (omit = all existing profiles)",
              type: "string",
            })
            .option("strict", {
              type: "boolean",
              default: false,
              describe: "Treat warnings (empty values, key drift, schema, …) as failures",
            })
            .option("verbose", {
              alias: "v",
              type: "boolean",
              default: false,
              describe: "Extra summary output (add hints, empty-value refs)",
            })
            .option("source", {
              type: "boolean",
              default: true,
              describe: "Scan app sources vs .env.example (use --no-source to skip)",
            })
            .option("ignore", {
              type: "array",
              string: true,
              default: [],
              describe: "Keys to exclude from the source↔example scan",
            })
            .option("fix", {
              type: "boolean",
              default: false,
              describe:
                "Write missing keys into .env.example / drift gaps into profiles, regenerate env.ts (no secret values)",
            })
            .option("include-tests", {
              type: "boolean",
              default: false,
              describe: "Also scan tests/ and *.test.ts (default: runtime sources only)",
            })
            .option("unused", {
              type: "boolean",
              default: false,
              describe: "Also warn when .env.example keys have no static source reference",
            })
            .example("$0 check local", "One profile + source scan")
            .example("$0 check --fix", "Add used-but-missing keys to examples")
            .example("$0 check --no-source", "Profile completeness only")
            .example("$0 check --unused", "Include declared-but-unused warnings")
            .example("$0 check --ignore NODE_ENV", "Skip a key in source scan"),
        (args) => {
          const name = args.name === undefined || args.name === "" ? undefined : String(args.name);
          const ignore = (args.ignore as string[] | undefined) ?? [];
          const { ok } = checkEnv({
            json: !!args.json,
            root,
            name,
            strict: Boolean(args.strict),
            verbose: Boolean(args.verbose),
            skipSource: args.source === false,
            ignore,
            fix: Boolean(args.fix),
            includeTests: Boolean(args["include-tests"]),
            includeUnused: Boolean(args.unused),
          });
          if (!ok) process.exitCode = 1;
        },
      )
      .command(
        ["format", "fmt"],
        "Sort env files alphabetically within comment-delimited groups",
        (y) => y,
        () => formatEnv({ root }),
      )
      .demandCommand(
        1,
        "Use init | create | set | add | remove | prune | delete | check | format (fmt)",
      )
      .strict()
      .help()
      .alias("h", "help")
      .recommendCommands()
      .fail((msg, err, yargsInstance) => {
        if (err instanceof AbortedError) {
          console.error(err.message);
          process.exit(1);
        }

        const text = msg || (err instanceof Error ? err.message : "");
        const isUsageError =
          !err ||
          err.name === "YError" ||
          /Not enough non-option arguments|Missing required argument|Unknown argument|Invalid values|Did you mean/i.test(
            text,
          );

        if (err instanceof Error && !isUsageError) {
          console.error(err.message);
          process.exit(1);
        }

        if (text) console.error(`Error: ${text}\n`);
        yargsInstance.showHelp("error");
        process.exit(1);
      })
      .parseAsync();
  } catch (error) {
    if (error instanceof AbortedError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
};
