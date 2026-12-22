import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { consumerRelPath, listConsumerDirs } from "../workspace/consumers.ts";
import { ENVMNG_CONFIG_FILE } from "../workspace/config.ts";
import { namedEnvFile } from "../../logic/core/names.ts";

/**
 * Observe directories to catch atomic renames. Coalesce bursts without losing distinct paths.
 * Reacts to the profile files, the root `.envmng`, and every `.env.example`, whose schema can
 * change validation and the generated `env.ts` files.
 */
export const watchInputs = (
  root: string,
  name: string,
  onChange: (paths: string[]) => void,
  onError: (error: Error) => void,
) => {
  const input = namedEnvFile(name);
  const watchers: FSWatcher[] = [];
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  };
  try {
    for (const dir of [root, ...listConsumerDirs(root)]) {
      const watcher = watch(dir, (_event, file) => {
        if (
          file !== null &&
          file !== input &&
          file !== ".env.example" &&
          !(dir === root && file === ENVMNG_CONFIG_FILE)
        )
          return;
        pending.add(consumerRelPath(root, join(dir, file ?? input)));
        clearTimeout(timer);
        timer = setTimeout(() => {
          const paths = [...pending].sort();
          pending.clear();
          onChange(paths);
        }, 150);
      });
      watchers.push(watcher);
      watcher.on("error", (error) => {
        stop();
        onError(error);
      });
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
};
