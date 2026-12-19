import type { Target } from "../../logic/use-cases/profile.ts";
export const warnings = (target: Pick<Target, "missing" | "empty">, verbose: boolean) => {
  const messages: string[] = [];
  const describe = (keys: string[]) => (verbose ? keys.join(", ") : String(keys.length));
  if (target.missing.length) messages.push("unresolved placeholders: " + describe(target.missing));
  if (target.empty.length) messages.push("empty referenced values: " + describe(target.empty));
  return messages;
};
