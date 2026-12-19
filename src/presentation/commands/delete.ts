import { planDeletion } from "../../logic/use-cases/delete.ts";
import { confirmByTyping } from "../interactive/confirm.ts";
import { AbortedError } from "../../logic/core/errors.ts";
export const deleteEnv = async ({
  root,
  name,
  yes,
}: {
  root: string;
  name: string;
  yes: boolean;
}) => {
  const { targets, apply } = planDeletion(root, name);
  console.log(`Will delete ${targets.length} file(s):`);
  for (const path of targets) console.log(`  - ${path}`);
  if (!yes) {
    const ok = await confirmByTyping(
      name,
      `\nDelete profile "${name}" permanently?\nType the profile name (${name}) to confirm: `,
    );
    if (!ok) throw new AbortedError("Aborted.");
  }

  const { deleted, cleared } = apply();
  for (const path of deleted) console.log(`deleted ${path}`);
  if (cleared) console.log(`cleared .envmng ENV=${name}`);
  console.log(`Removed profile "${name}" (${deleted.length} file(s)).`);
  console.log("Generated .env files were left untouched — run: pnpm envmng set <other>");
};
