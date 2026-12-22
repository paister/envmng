/**
 * `envmng/runtime`: validate and convert environment values against the schema that envmng
 * generates into each app's `env.ts`. Imports nothing outside this directory and never touches
 * the filesystem, so it runs in Node.js, browsers and edge runtimes. Error messages name keys
 * and rules, never values.
 */
import { coerceType, SchemaProblem, validateType, type TypeSpec } from "./types.ts";

export {
  coerceType,
  isSupportedType,
  LIST_ITEM_TYPES,
  SchemaProblem,
  SUPPORTED_TYPES,
  UNCHECKED_TYPES,
  validateType,
  type TypeSpec,
} from "./types.ts";
export { parseDotenv } from "./dotenv.ts";

/** When a key must be present: while building the app, or when it starts. */
export type EnvPhase = "build" | "runtime";

/** Rules for one key, as generated from its decorators. */
export type EnvVarSpec = {
  type?: TypeSpec;
  /** Missing and empty values are errors (`@required`). */
  required?: boolean;
  /** Hidden when the env object is serialized or inspected (`@sensitive`). */
  sensitive?: boolean;
  /** Used when the value is missing or empty (`@default`). */
  default?: string;
  /** Default `runtime` (`@buildtime` sets `build`). */
  phase?: EnvPhase;
};

export type EnvSpec = Readonly<Record<string, EnvVarSpec>>;

export type EnvIssue = { key: string; message: string };

/** Thrown by `createEnv` with every problem at once. The message lists keys and rules only. */
export class EnvValidationError extends Error {
  readonly issues: readonly EnvIssue[];
  constructor(issues: readonly EnvIssue[]) {
    const count = issues.length === 1 ? "1 problem" : `${issues.length} problems`;
    super(
      `Invalid environment (${count}):\n${issues.map(({ key, message }) => `  - ${key}: ${message}`).join("\n")}`,
    );
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

export type CreateEnvOptions = {
  /** Which keys must be present. Default: `detectPhase()`. */
  phase?: EnvPhase;
};

type ProcessLike = { process?: { env?: Record<string, string | undefined> } };

/**
 * `build` when `ENVMNG_PHASE=build` is set or Next.js reports a production build
 * (`NEXT_PHASE=phase-production-build`), otherwise `runtime`. Safe where `process` does not exist.
 */
export const detectPhase = (): EnvPhase => {
  const env = (globalThis as ProcessLike).process?.env;
  if (env?.ENVMNG_PHASE === "build") return "build";
  if (env?.ENVMNG_PHASE === "runtime") return "runtime";
  return env?.NEXT_PHASE === "phase-production-build" ? "build" : "runtime";
};

const REDACTED = "[redacted]";
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

const text = (value: unknown): string | undefined =>
  value === undefined || value === null ? undefined : String(value);

const unavailable = (key: string, phase: EnvPhase) =>
  phase === "build"
    ? `${key} is a runtime variable and is not set during the build. Read it when the app runs, or mark it @buildtime.`
    : `${key} is a build-time variable and is not set at runtime.`;

export type ParsedEnv = {
  /** Converted values; keys of the other phase that are not set are left out. */
  values: Record<string, unknown>;
  /** Keys of the other phase that are required but not set in this phase. */
  deferred: string[];
  issues: EnvIssue[];
};

/**
 * Validate and convert `values` against `spec` without throwing. Keys of the current phase must
 * pass their rules. Keys of the other phase are checked only when they are set.
 */
export const parseEnv = (
  spec: EnvSpec,
  values: Readonly<Record<string, unknown>>,
  options: CreateEnvOptions = {},
): ParsedEnv => {
  const phase = options.phase ?? detectPhase();
  const out: Record<string, unknown> = {};
  const deferred: string[] = [];
  const issues: EnvIssue[] = [];
  for (const [key, item] of Object.entries(spec)) {
    const current = (item.phase ?? "runtime") === phase;
    const given = text(values[key]);
    const value = given === undefined || given === "" ? item.default : given;
    if (value === undefined || value === "") {
      if (!item.required) out[key] = undefined;
      else if (current) issues.push({ key, message: "required but missing or empty" });
      else deferred.push(key);
      continue;
    }
    if (!item.type) {
      out[key] = value;
      continue;
    }
    let reason: string | null;
    try {
      reason = validateType(value, item.type);
    } catch (error) {
      if (!(error instanceof SchemaProblem)) throw error;
      issues.push({ key, message: `invalid @type: ${error.message}` });
      continue;
    }
    if (reason) {
      const source = given === undefined || given === "" ? "the @default" : "the value";
      issues.push({ key, message: `${source} is not a valid ${item.type.name}: ${reason}` });
      continue;
    }
    out[key] = coerceType(value, item.type);
  }
  return { values: out, deferred, issues };
};

/**
 * Validate and convert `values` against `spec` and return a frozen env object.
 * Throws `EnvValidationError` listing every problem. Reading a required key of the other phase
 * that is not set throws. Serializing or inspecting the object (JSON, Node.js util.inspect) hides sensitive values.
 */
export const createEnv = <T extends object = Record<string, unknown>>(
  spec: EnvSpec,
  values: Readonly<Record<string, unknown>>,
  options: CreateEnvOptions = {},
): Readonly<T> => {
  const phase = options.phase ?? detectPhase();
  const parsed = parseEnv(spec, values, { phase });
  if (parsed.issues.length) throw new EnvValidationError(parsed.issues);
  const env: Record<string, unknown> = { ...parsed.values };
  const redacted = () =>
    Object.fromEntries(
      Object.entries(parsed.values).map(([key, value]) => [
        key,
        spec[key]?.sensitive && value !== undefined ? REDACTED : value,
      ]),
    );
  const hidden: PropertyDescriptorMap = { [INSPECT]: { value: redacted } };
  if (!Object.hasOwn(spec, "toJSON")) hidden.toJSON = { value: redacted };
  for (const key of parsed.deferred)
    hidden[key] = {
      get: () => {
        throw new Error(unavailable(key, phase));
      },
    };
  Object.defineProperties(env, hidden);
  return Object.freeze(env) as Readonly<T>;
};
