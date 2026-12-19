const colors = {
  "✓": 32,
  "✗": 31,
  "⚠": 33,
  "·": 90,
  "+": 32,
  "~": 33,
  "-": 31,
  "●": 36,
  "❯": 36,
  "→": 36,
};
export type SymbolName = keyof typeof colors;

export const supportsColor = (tty: boolean | undefined, env: NodeJS.ProcessEnv) =>
  !!tty && env.NO_COLOR === undefined && env.TERM !== "dumb";

export const symbol = (mark: SymbolName, stream: { isTTY?: boolean } = process.stdout) =>
  supportsColor(stream.isTTY, process.env) ? `\x1b[${colors[mark]}m${mark}\x1b[0m` : mark;
export const row = (mark: SymbolName, message: string) => `  ${symbol(mark)} ${message}`;
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
export const warn = (message: string) =>
  console.warn(`  ${symbol("⚠", process.stderr)} ${message}`);
export const failure = (message: string) =>
  console.error(`  ${symbol("✗", process.stderr)} ${message}`);
