import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:os";
export const execute = async (command: string[], cwd: string, env: NodeJS.ProcessEnv) => {
  const child = spawn(command[0], command.slice(1), { cwd, env, stdio: "inherit", shell: false });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    const [code, signal] = (await once(child, "exit")) as [number | null, NodeJS.Signals | null];
    return code ?? (signal ? 128 + constants.signals[signal] : 1);
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
};
