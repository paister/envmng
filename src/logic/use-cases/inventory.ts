import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import { parseEnvFile } from "../core/parse.ts";
import { readActiveEnv } from "../../infrastructure/workspace/config.ts";
export const inventory = (root: string) => {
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
