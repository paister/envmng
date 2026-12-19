import { createFiles, type CreateOptions } from "../../logic/use-cases/create.ts";
export const createEnv = (options: CreateOptions) => {
  const { file, files, gitignore } = createFiles(options);
  if (!gitignore.path) console.log("skip .gitignore (not found)");
  else if (gitignore.updated)
    console.log(`updated .gitignore (+${gitignore.added.length}): ${gitignore.added.join(", ")}`);
  else console.log("ok .gitignore (envmng entries present)");
  for (const { path, action } of files)
    console.log(
      `${action} ${path} ${action === "skip" ? "(exists; use --force to overwrite)" : "from .env.example"}`,
    );
  if (!options.quiet)
    console.log(`Env "${options.name}" ready. Edit ${file}, then: pnpm envmng set ${options.name}`);
};
