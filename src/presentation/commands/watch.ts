import { watchInputs } from "../../infrastructure/runtime/watch.ts";
import { readActiveEnv } from "../../infrastructure/workspace/config.ts";
import { prepareActivation, type ActivationReport } from "../../logic/use-cases/activation.ts";
import { watchSummary, watchUpdate, emptyValues, diagnostics } from "../output/activation.ts";
import { failure, row } from "../output/terminal.ts";
import { confirmActivation } from "./set.ts";

const validate = (report: ActivationReport) => {
  if (report.blocked)
    throw new Error(
      ["Environment validation failed.", ...diagnostics(report, true), "No files written."].join(
        "\n",
      ),
    );
};

export const watchProfile = async (
  root: string,
  name: string,
  flags: { yes: boolean; strict: boolean; verbose: boolean },
) => {
  const options = { root, name, ...flags, requireComplete: true };
  const initial = prepareActivation(options);
  validate(initial.report);
  await confirmActivation(options);
  initial.apply("activate");
  let previous = emptyValues(initial.report, flags.verbose).join("\n");
  const finish = () => {
    stop();
    console.log(row("·", "Active profile changed. Stopping watch."));
  };
  const refresh = (paths: string[]) => {
    const time = new Date().toTimeString().slice(0, 8);
    try {
      if (readActiveEnv(root) !== name) return finish();
      const { report, apply } = prepareActivation(options);
      validate(report);
      if (!apply("refresh")) return finish();
      console.log("\n" + watchUpdate(report, paths, time, flags.verbose));
      const next = emptyValues(report, flags.verbose).join("\n");
      if (next !== previous) console.log(next || row("✓", "No empty values"));
      previous = next;
    } catch (error) {
      failure(
        `${time}  ${paths.join(", ")} changed\n${error instanceof Error ? error.message : error}`,
      );
    }
    console.log("\nWatching for changes...");
  };
  const stop = watchInputs(root, name, refresh, (error) => {
    failure(error.message);
    process.exitCode = 1;
  });
  console.log(watchSummary(initial.report, flags.verbose));
};
