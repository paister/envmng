import { join } from "node:path";
import { readActiveEnv, writeActiveEnv } from "../../infrastructure/workspace/config.ts";
import { writeText } from "../../infrastructure/workspace/files.ts";
import { parseEnvFile } from "../core/parse.ts";
import { checkProfileSchema, planEnvironment } from "./profile.ts";

export type ActivationOptions = {
  root: string;
  name: string;
  strict?: boolean;
  requireComplete?: boolean;
};

/** Keep rendered content private to the operation, never in the printable report. */
export const prepareActivation = ({ root, name, strict, requireComplete }: ActivationOptions) => {
  const plan = planEnvironment(root, name);
  const current = readActiveEnv(root);
  const files = plan.map(({ path, action, existing, empty, missing }) => ({
    path,
    action,
    existing,
    empty,
    missing,
  }));
  const schema = checkProfileSchema(root, name);
  const incomplete = files.some((file) => file.action === "skip" || file.missing.length > 0);
  const invalid = schema.some((issue) => issue.severity === "error");
  const blocked = !!(
    ((strict || requireComplete) && (incomplete || invalid)) ||
    (strict && (schema.length > 0 || files.some((file) => file.empty.length)))
  );
  const report = {
    name,
    current,
    files,
    schema,
    blocked,
    variables: parseEnvFile(plan[0].content ?? "").size,
  };
  const apply = (mode: "activate" | "refresh") => {
    if (blocked) throw new Error("Environment validation failed. No files written.");
    if (mode === "refresh" && readActiveEnv(root) !== name) return false;
    for (const { action, dir, content } of plan) {
      if (content !== null && action !== "unchanged") writeText(join(dir, ".env"), content);
    }
    if (mode === "activate" && current !== name) writeActiveEnv(root, name);
    return true;
  };
  return { report, apply };
};

export type ActivationReport = ReturnType<typeof prepareActivation>["report"];
