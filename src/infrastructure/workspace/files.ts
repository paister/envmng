import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { dirname } from "node:path";
export const readText = (path: string) => readFileSync(path, "utf8");
export const readOptional = (path: string) => (existsSync(path) ? readText(path) : null);
export const writeText = (path: string, text: string) => writeFileSync(path, text, "utf8");
export const fileNames = (dir: string) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
export const removeFile = (path: string) => {
  if (!existsSync(path)) return false;
  unlinkSync(path);
  return true;
};
export { existsSync as exists, copyFileSync as copyFile } from "node:fs";
/** Write a file, creating missing parent directories. */
export const writeTextWithDirs = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
};
