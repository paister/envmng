/**
 * Self-contained reader for `@env-spec` decorator comments in dotenv files.
 * It imports nothing from envmng; see README.md in this directory.
 */
export {
  isDecoratorComment,
  parseDecoratorLine,
  type DecoratorLine,
  type EnvSpecCall,
  type EnvSpecDecorator,
  type EnvSpecLineError,
  type EnvSpecValue,
} from "./decorators.ts";
export { parseEnvSpecFile, type EnvSpecError, type EnvSpecFile, type EnvSpecItem } from "./file.ts";
