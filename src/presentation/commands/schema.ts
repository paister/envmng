import { suggestSchema, type SchemaOptions } from "../../logic/use-cases/schema.ts";
import { count, row } from "../output/terminal.ts";

export const showSchemaSuggestions = (options: SchemaOptions & { json: boolean }) => {
  const result = suggestSchema(options);
  if (options.json) return console.log(JSON.stringify(result));
  const { file, profiles, suggestions, written } = result;
  console.log(`Schema suggestions for ${file} (profiles: ${profiles.join(", ") || "none"})`);
  if (!suggestions.length) return console.log(row("✓", "Nothing to suggest"));
  const width = suggestions.reduce((n, { key }) => Math.max(n, key.length), 0);
  for (const { key, decorators } of suggestions)
    console.log(`  ${key.padEnd(width)}  ${decorators.join(" ")}`);
  const total = suggestions.reduce((n, { decorators }) => n + decorators.length, 0);
  const summary = `${count(suggestions.length, "key")}, ${count(total, "decorator")}`;
  console.log(
    written
      ? row("✓", `${summary} added to ${file}`)
      : `${summary}. Review them, then run envmng schema --write to add them.`,
  );
};
