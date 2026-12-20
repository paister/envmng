/**
 * Self-contained reader for schema decorator comments in dotenv files (syntax compatible with @env-spec).
 * It imports nothing from envmng; see README.md in this directory.
 */
export {
  isDecoratorComment,
  MAX_DEPTH,
  parseDecoratorLine,
  type DecoratorLine,
  type DecoratorCall,
  type Decorator,
  type DecoratorLineError,
  type DecoratorValue,
} from "./decorators.ts";
export {
  parseDecoratorFile,
  type DecoratorError,
  type DecoratorFile,
  type DecoratedItem,
} from "./file.ts";
