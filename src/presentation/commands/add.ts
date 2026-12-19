import { addKey, type AddOptions } from "../../logic/use-cases/add.ts";
import { formatUpsertLog } from "../../infrastructure/catalogue/index.ts";
export type { AddOptions, AddInput } from "../../logic/use-cases/add.ts";
export const addEnvKey = async (options: AddOptions) => {
  const { name, key } = options;
  const { catalogue, updates, skipped } = addKey(options);
  console.log("→ catalogue");
  console.log(catalogue.message);
  console.log(`\n→ profile ${name}`);
  for (const { file, result } of updates) console.log(formatUpsertLog(file, result, key));
  for (const file of skipped) console.log(`ok ${key} already in ${file}`);
  console.log(
    `\nProfile updated. To validate and apply: envmng check ${name} && envmng set ${name}`,
  );
};
