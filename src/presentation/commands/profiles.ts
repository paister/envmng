import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import { openPromptSession } from "../cli/prompt.ts";
import { AbortedError } from "../../logic/core/errors.ts";
import { parseEnvFile } from "../../logic/core/parse.ts";
import { readActiveEnv } from "../../infrastructure/workspace/config.ts";
import { setEnv } from "./set.ts";

const inventory = (root: string) => {
  const { profiles, apps, snapshot } = openWorkspace(root);
  const active = readActiveEnv(root);
  return {
    active,
    consumers: apps.length,
    profiles: profiles.map((name) => {
      const data = snapshot(name);
      return {
        name,
        templates: data.apps.filter((app) => app.templateText !== null).length,
        variables: data.centralText === null ? null : parseEnvFile(data.centralText).size,
      };
    }),
  };
};

export const showProfiles = (root: string, json: boolean) => {
  const { active, consumers, profiles } = inventory(root);
  if (json) return console.log(JSON.stringify({ active, consumers, profiles }));
  if (!profiles.length) return console.log("No profiles found. Run envmng create local.");
  const width = profiles.reduce((n, p) => Math.max(n, p.name.length), 7);
  console.log("  " + "PROFILE".padEnd(width) + "  APPS  VARIABLES");
  for (const { name, templates, variables } of profiles) {
    const mark = name === active ? "*" : " ";
    console.log(
      `${mark} ${name.padEnd(width)}  ${templates}/${consumers}   ${variables ?? "missing root profile"}`,
    );
  }
};

export const switchProfile = async (root: string, strict: boolean) => {
  const { active, profiles } = inventory(root);
  const choices = profiles.filter((p) => p.variables !== null);
  if (!choices.length) throw new Error("No central profiles found. Run envmng create local.");
  const prompt = openPromptSession();
  if (!prompt)
    throw new Error("switch requires an interactive TTY. Use envmng set <name> instead.");
  let name: string;
  try {
    choices.forEach((p, i) =>
      console.log(`${i + 1}. ${p.name}${active === p.name ? " (active)" : ""}`),
    );
    const input = await prompt.askUntil(
      "Choose a profile by name or number (Enter cancels): ",
      (value) => {
        if (value && !choices.some((p, i) => p.name === value || String(i + 1) === value))
          throw new Error("Choose a listed profile.");
      },
    );
    if (!input) throw new AbortedError();
    name = choices[Number(input) - 1]?.name ?? input;
  } finally {
    prompt.close();
  }
  await setEnv({
    root,
    name,
    yes: false,
    strict,
    verbose: true,
    interactive: true,
  });
};
