import { removeKey, type RemoveOptions } from "../../logic/use-cases/remove.ts";
export const removeEnvVar = (options: RemoveOptions) => {
  const { removed, file } = removeKey(options);
  if (!removed) return console.log(`skip ${options.key} — not found in ${file}`);
  console.log(`removed ${options.key} from ${file}`);
  console.log(`Run: pnpm envmng set ${options.name}`);
};
