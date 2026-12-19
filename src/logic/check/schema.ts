import type { EnvSchema, SchemaType } from "../core/schema.ts";
import { decodeEnvValue } from "../core/parse.ts";
import type { CheckIssue } from "./analysis.ts";

/** Problem in the schema itself (bad option, invalid pattern), not in a profile value. */
class SchemaProblem extends Error {}

type Validator = (value: string, type: SchemaType) => string | null;

const option = (type: SchemaType, name: string): unknown => type.options[name];

const numberOption = (type: SchemaType, name: string): number | undefined => {
  const value = option(type, name);
  if (value === undefined) return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) throw new SchemaProblem(`option ${name} must be a number`);
  return parsed;
};

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const INTEGER = /^[+-]?\d+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BOOLEAN = new Set(["true", "false", "1", "0", "yes", "no", "on", "off"]);

const range = (value: number, type: SchemaType, defaults: { min?: number; max?: number } = {}) => {
  const min = numberOption(type, "min") ?? defaults.min;
  const max = numberOption(type, "max") ?? defaults.max;
  if (min !== undefined && value < min) return `must be at least ${min}`;
  if (max !== undefined && value > max) return `must be at most ${max}`;
  return null;
};

const validators: Record<string, Validator> = {
  string(value, type) {
    const minLength = numberOption(type, "minLength");
    const maxLength = numberOption(type, "maxLength");
    const startsWith = option(type, "startsWith");
    const endsWith = option(type, "endsWith");
    const matches = option(type, "matches");
    if (minLength !== undefined && value.length < minLength)
      return `must have at least ${minLength} characters`;
    if (maxLength !== undefined && value.length > maxLength)
      return `must have at most ${maxLength} characters`;
    if (startsWith !== undefined && !value.startsWith(String(startsWith)))
      return `must start with "${String(startsWith)}"`;
    if (endsWith !== undefined && !value.endsWith(String(endsWith)))
      return `must end with "${String(endsWith)}"`;
    if (matches !== undefined) {
      let pattern: RegExp;
      try {
        pattern = new RegExp(String(matches));
      } catch {
        throw new SchemaProblem("option matches is not a valid regular expression");
      }
      if (!pattern.test(value)) return `must match /${String(matches)}/`;
    }
    return null;
  },
  number(value, type) {
    if (!NUMBER.test(value.trim())) return "must be a number";
    if (option(type, "isInt") === true && !INTEGER.test(value.trim())) return "must be an integer";
    return range(Number(value), type);
  },
  boolean: (value) =>
    BOOLEAN.has(value.trim().toLowerCase())
      ? null
      : "must be true, false, 1, 0, yes, no, on or off",
  url: (value) => (URL.canParse(value) ? null : "must be an absolute URL"),
  email: (value) => (EMAIL.test(value) ? null : "must be an email address"),
  port(value, type) {
    if (!INTEGER.test(value.trim())) return "must be a port number";
    return range(Number(value), type, { min: 0, max: 65535 });
  },
  enum(value, type) {
    if (!type.args.length) throw new SchemaProblem("enum needs at least one member");
    const members = type.args.map(String);
    return members.includes(value) ? null : `must be one of ${members.join(", ")}`;
  },
};

/** Data types that envmng validates; other `@type` names are accepted without checks. */
export const SUPPORTED_TYPES: readonly string[] = Object.keys(validators);

export type ProfileSchemaInput = {
  schema: EnvSchema;
  profileFile: string;
  /** Raw central values; null when the central profile is missing. */
  centralValues: ReadonlyMap<string, string> | null;
  /** Central keys referenced by consumer templates through placeholders. */
  referenced: ReadonlySet<string>;
};

/**
 * Validate central profile values against `@env-spec` decorators in the root example.
 * Messages name keys and rules only, never values.
 */
export const analyzeSchema = ({
  schema,
  profileFile,
  centralValues,
  referenced,
}: ProfileSchemaInput): CheckIssue[] => {
  const issues: CheckIssue[] = [];
  if (schema.error) {
    issues.push({
      severity: "warning",
      code: "invalid_schema",
      message: `.env.example: ${schema.error}; schema validation skipped`,
      file: ".env.example",
      refs: [schema.error],
    });
  }
  for (const item of [...schema.items.values()].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    const { key } = item;
    if (item.deprecated && referenced.has(key)) {
      const note = item.deprecated === true ? "" : `: ${item.deprecated}`;
      issues.push({
        severity: "warning",
        code: "deprecated_key",
        message: `${key} is deprecated but still referenced by templates${note}`,
        file: ".env.example",
        key,
        ...(item.deprecated === true ? {} : { refs: [item.deprecated] }),
      });
    }
    if (centralValues === null) continue;
    const raw = centralValues.get(key);
    const value = raw === undefined ? "" : decodeEnvValue(raw);
    if (value === "") {
      if (item.required)
        issues.push({
          severity: "error",
          code: "required_empty",
          message: `${key} is required but ${raw === undefined ? "missing from" : "empty in"} ${profileFile}`,
          file: profileFile,
          key,
        });
      continue;
    }
    const validate = item.type ? validators[item.type.name] : undefined;
    if (!item.type || !validate) continue;
    try {
      const reason = validate(value, item.type);
      if (reason)
        issues.push({
          severity: "error",
          code: "invalid_type",
          message: `${key} in ${profileFile} is not a valid ${item.type.name}: ${reason}`,
          file: profileFile,
          key,
          refs: [`${item.type.name}: ${reason}`],
        });
    } catch (error) {
      if (!(error instanceof SchemaProblem)) throw error;
      issues.push({
        severity: "warning",
        code: "invalid_schema",
        message: `.env.example: @type for ${key}: ${error.message}; type check skipped`,
        file: ".env.example",
        key,
        refs: [error.message],
      });
    }
  }
  return issues;
};
