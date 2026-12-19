import { formatFiles } from "../../logic/use-cases/format.ts";
export const formatEnv = (options: { root: string }) => {
  const { paths, total } = formatFiles(options);
  for (const path of paths) console.log(`formatted ${path}`);
  console.log(`Formatted ${paths.length} of ${total} env file(s).`);
};
