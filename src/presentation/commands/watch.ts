import { watch, type FSWatcher } from "node:fs";
import { namedEnvFile } from "../../logic/core/names.ts";
import { ENVMNG_CONFIG_FILE, readActiveEnv } from "../../infrastructure/workspace/config.ts";
import { listConsumerDirs } from "../../infrastructure/workspace/consumers.ts";
import { setEnv, refreshActive } from "./set.ts";

/** Watch directories so editors can replace files by atomic rename. */
export const watchProfile = async (
  root: string,
  name: string,
  flags: { yes: boolean; strict: boolean; verbose: boolean },
) => {
  const options = { root, name, ...flags, requireComplete: true };
  await setEnv(options);
  const input = namedEnvFile(name);
  const watchers: FSWatcher[] = [];
  let timer: NodeJS.Timeout | undefined;

  const stop = () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  };

  const refresh = () => {
    try {
      if (readActiveEnv(root) !== name || !refreshActive(options)) {
        console.log("Active profile changed. Stopping watch.");
        stop();
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      console.error("Waiting for the next profile change.");
    }
  };

  try {
    for (const dir of [root, ...listConsumerDirs(root)]) {
      const watcher = watch(dir, (_event, file) => {
        if (file !== null && file !== input && !(dir === root && file === ENVMNG_CONFIG_FILE))
          return;
        clearTimeout(timer);
        timer = setTimeout(refresh, 150);
      });
      watchers.push(watcher);
      watcher.on("error", (error) => {
        console.error(error.message);
        process.exitCode = 1;
        stop();
      });
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    console.log(`Watching profile: ${name}`);
  } catch (error) {
    stop();
    throw error;
  }
};
