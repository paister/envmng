import { AbortedError } from "../../logic/core/errors.ts";
import { prepareActivation, type ActivationOptions } from "../../logic/use-cases/activation.ts";
import { confirmProd, confirmYes } from "../interactive/confirm.ts";
import { preview, diagnostics } from "../output/activation.ts";
import { row, warn } from "../output/terminal.ts";

type SetOptions = ActivationOptions & {
  yes: boolean;
  verbose: boolean;
  dryRun?: boolean;
  interactive?: boolean;
};

export const confirmActivation = async ({ name, yes, interactive }: SetOptions) => {
  if (name === "prod" && !yes) {
    if (!(await confirmProd())) throw new AbortedError();
  } else if (interactive && !(await confirmYes(`Apply ${name}? [y/N] `))) throw new AbortedError();
};

export const setEnv = async (options: SetOptions) => {
  const { report, apply } = prepareActivation(options);
  const { dryRun, interactive, verbose, strict, name } = options;
  if (dryRun || interactive) console.log(preview(report, !!dryRun));
  for (const issue of diagnostics(report, verbose || !!dryRun || !!strict)) warn(issue);
  if (report.blocked) throw new Error("Environment validation failed. No files written.");
  if (dryRun) return;
  await confirmActivation(options);
  apply("activate");
  for (const { path, action } of report.files) {
    if (action === "create" || action === "update")
      console.log(row("✓", path + (action === "create" ? " created" : " updated")));
  }
  for (const { path, action } of report.types) {
    if (action === "create" || action === "update")
      console.log(row("✓", `${path} ${action === "create" ? "generated" : "regenerated"}`));
  }
  console.log(row("●", `Active env: ${name}`));
};
