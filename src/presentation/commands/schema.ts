import { suggestSchema, type SchemaOptions } from "../../logic/use-cases/schema.ts";
import { count, row } from "../output/terminal.ts";

export const showSchemaSuggestions = (options: SchemaOptions & { json: boolean }) => {
  const result = suggestSchema(options);
  if (options.json) return console.log(JSON.stringify(result));
  const { profiles, files, written } = result;
  console.log(`Schema suggestions (profiles: ${profiles.join(", ") || "none"})`);
  if (!files.length) return console.log(row("✓", "Nothing to suggest"));
  const width = files
    .flatMap(({ suggestions }) => suggestions)
    .reduce((n, { key }) => Math.max(n, key.length), 0);
  let keys = 0;
  let decorators = 0;
  for (const { file, suggestions } of files) {
    console.log(file);
    for (const suggestion of suggestions) {
      console.log(`  ${suggestion.key.padEnd(width)}  ${suggestion.decorators.join(" ")}`);
      keys++;
      decorators += suggestion.decorators.length;
    }
  }
  const summary = `${count(keys, "key")}, ${count(decorators, "decorator")} in ${count(files.length, "file")}`;
  console.log(
    written
      ? row("✓", `${summary} added`)
      : `${summary}. Review them, then run envmng schema --write to add them.`,
  );
};
