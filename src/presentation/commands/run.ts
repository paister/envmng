import { execute } from "../../infrastructure/runtime/execute.ts";
import { prepareRun, type RunOptions } from "../../logic/use-cases/run.ts";
import { AbortedError } from "../../logic/core/errors.ts";
import { confirmYes } from "../interactive/confirm.ts";
import { warnings } from "../output/warnings.ts";
export const runEnv = async (options: RunOptions, command: string[]) => {
  if (!command[0]) throw new Error("Use envmng run <name> [options] -- <command> [args...]");
  const { name, app, strict, verbose, yes } = options;
  const target = prepareRun(options);
  const { cwd, env, overridden, count } = target;
  const issues = [...warnings(target, verbose), ...target.schema.map((issue) => issue.message)];
  const invalid = target.schema.some((issue) => issue.severity === "error");
  if (target.missing.length || (strict && (issues.length || invalid)))
    throw new Error(issues.join("\n"));
  for (const issue of issues) console.warn(issue);

  if (
    name === "prod" &&
    !yes &&
    !(await confirmYes("Run this command with PRODUCTION variables? [y/N] "))
  ) {
    throw new AbortedError();
  }
  if (verbose)
    console.error(
      `Profile: ${name}\nApp: ${app ?? "(root)"}\nVariables: ${count}\nOverridden: ${overridden}\nFiles: unchanged`,
    );
  return execute(command, cwd, env);
};
