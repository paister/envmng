import { parseEnvSchema, type EnvSchema, type SchemaType } from "../core/schema.ts";
import { decodeEnvValue, parseEnvFile } from "../core/parse.ts";
import { printable } from "../core/printable.ts";
import { collectPlaceholders, renderTemplate } from "../core/render.ts";
import type { CheckIssue, ProfileSnapshot } from "./analysis.ts";

/** Problem in the schema itself (bad option, invalid pattern), not in a profile value. */
class SchemaProblem extends Error {}

type Validator = (value: string, type: SchemaType) => string | null;

const option = (type: SchemaType, name: string): unknown =>
  Object.hasOwn(type.options, name) ? type.options[name] : undefined;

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
  url: (value) =>
    value.includes("://") && URL.canParse(value)
      ? null
      : "must be an absolute URL with a scheme, such as https://",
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

const validatorFor = (name: string): Validator | undefined =>
  Object.hasOwn(validators, name) ? validators[name] : undefined;

/** Data types that envmng validates. */
export const SUPPORTED_TYPES: readonly string[] = Object.keys(validators);

/** varlock data types that envmng accepts without checking them. */
export const UNCHECKED_TYPES: readonly string[] = [
  "domain",
  "ip",
  "semver",
  "isoDate",
  "timeZone",
  "uuid",
  "md5",
  "simpleObject",
  "duration",
  "array",
  "record",
];

const distance = (a: string, b: string) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
};

/** Closest known type name for a typo, or null when nothing is close. */
export const suggestType = (name: string): string | null => {
  let best: string | null = null;
  let bestDistance = 3;
  for (const known of [...SUPPORTED_TYPES, ...UNCHECKED_TYPES]) {
    const d = distance(name.toLowerCase(), known.toLowerCase());
    if (d < bestDistance) {
      best = known;
      bestDistance = d;
    }
  }
  return best;
};

export type SchemaTarget = {
  schema: EnvSchema;
  /** File that holds the decorators, such as `.env.example` or `apps/api/.env.example`. */
  schemaFile: string;
  /** File whose values are checked, such as `.envmng.local` or `apps/api/.envmng.local`. */
  valuesFile: string;
  /** Decoded values; null skips value rules (for example when the profile file is missing). */
  values: ReadonlyMap<string, string> | null;
  /** Keys still in use, which makes `@deprecated` warn. */
  inUse: ReadonlySet<string>;
  /** How a deprecated key is still used, for the message. */
  usage: string;
  /** Keys whose value could not be rendered; other findings already cover them. */
  skip?: ReadonlySet<string>;
};

/**
 * Validate values against schema decorators.
 * Messages name keys and rules only, never values, and contain no control characters.
 */
export const analyzeSchema = ({
  schema,
  schemaFile,
  valuesFile,
  values,
  inUse,
  usage,
  skip,
}: SchemaTarget): CheckIssue[] => {
  const issues: CheckIssue[] = [];
  for (const error of schema.errors) {
    issues.push({
      severity: "warning",
      code: "invalid_schema",
      message: `${schemaFile}: ${error}; those decorators are skipped`,
      file: schemaFile,
      refs: [error],
    });
  }
  for (const item of [...schema.items.values()].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    const { key } = item;
    if (item.deprecated && inUse.has(key)) {
      const note = item.deprecated === true ? "" : `: ${item.deprecated}`;
      issues.push({
        severity: "warning",
        code: "deprecated_key",
        message: `${key} is deprecated but ${usage}${note}`,
        file: schemaFile,
        key,
        ...(item.deprecated === true ? {} : { refs: [item.deprecated] }),
      });
    }
    const typeName = item.type?.name;
    if (typeName && !validatorFor(typeName) && !UNCHECKED_TYPES.includes(typeName)) {
      const hint = suggestType(typeName);
      const reason = `unknown @type ${typeName}${hint ? `; did you mean ${hint}?` : ""}`;
      issues.push({
        severity: "warning",
        code: "invalid_schema",
        message: `${schemaFile}: ${reason} (${key}); type check skipped`,
        file: schemaFile,
        key,
        refs: [reason],
      });
    }
    if (values === null || skip?.has(key)) continue;
    const value = values.get(key) ?? "";
    if (value === "") {
      if (item.required)
        issues.push({
          severity: "error",
          code: "required_empty",
          message: `${key} is required but ${values.has(key) ? "empty in" : "missing from"} ${valuesFile}`,
          file: valuesFile,
          key,
        });
      continue;
    }
    const validate = item.type ? validatorFor(item.type.name) : undefined;
    if (!item.type || !validate) continue;
    try {
      const reason = validate(value, item.type);
      if (reason)
        issues.push({
          severity: "error",
          code: "invalid_type",
          message: `${key} in ${valuesFile} is not a valid ${item.type.name}: ${reason}`,
          file: valuesFile,
          key,
          refs: [`${item.type.name}: ${reason}`],
        });
    } catch (error) {
      if (!(error instanceof SchemaProblem)) throw error;
      issues.push({
        severity: "warning",
        code: "invalid_schema",
        message: `${schemaFile}: @type for ${key}: ${error.message}; type check skipped`,
        file: schemaFile,
        key,
        refs: [error.message],
      });
    }
  }
  // Messages quote schema text (type names, options, deprecation notes); keep it printable.
  return issues.map((issue) => ({
    ...issue,
    message: printable(issue.message),
    ...(issue.refs ? { refs: issue.refs.map(printable) } : {}),
  }));
};

const decodeAll = (text: string) => {
  const values = new Map<string, string>();
  for (const [key, raw] of parseEnvFile(text)) values.set(key, decodeEnvValue(raw));
  return values;
};

/**
 * Render each consumer assignment with central values and decode it like the generated `.env`.
 * Assignments with unresolved placeholders are returned in `unresolved` instead.
 */
export const renderConsumerValues = (
  templateText: string,
  central: ReadonlyMap<string, string>,
) => {
  const values = new Map<string, string>();
  const unresolved = new Set<string>();
  for (const [key, raw] of parseEnvFile(templateText)) {
    const { text, missing } = renderTemplate(raw, central as Map<string, string>);
    if (missing.length) unresolved.add(key);
    else values.set(key, decodeEnvValue(text));
  }
  return { values, unresolved };
};

export type ProfileSchemaReport = {
  issues: CheckIssue[];
  /**
   * `template file + "\n" + central key` pairs whose empty central value a schema finding
   * already reports, so `empty_value` can leave them out.
   */
  coveredEmpty: Set<string>;
};

/**
 * Schema findings for one profile: central values against the root example, and each
 * consumer's rendered values against that consumer's example. A required central key
 * that is empty is reported once at the root, not again in every app that uses it.
 */
export const analyzeProfileSchema = (snap: ProfileSnapshot): ProfileSchemaReport => {
  const central = snap.centralText === null ? null : parseEnvFile(snap.centralText);
  const referenced = new Set(
    snap.apps.flatMap(({ templateText }) => collectPlaceholders(templateText ?? "")),
  );
  const issues = analyzeSchema({
    schema: parseEnvSchema(snap.rootExampleText),
    schemaFile: ".env.example",
    valuesFile: snap.profileFile,
    values: snap.centralText === null ? null : decodeAll(snap.centralText),
    inUse: referenced,
    usage: "still referenced by templates",
  });
  const rootMissing = new Set(
    issues.filter((issue) => issue.code === "required_empty").map((issue) => issue.key!),
  );
  const coveredEmpty = new Set<string>();
  for (const app of snap.apps) {
    if (app.exampleText === null) continue;
    const templateFile = `${app.relPath}/${snap.profileFile}`;
    const rendered =
      central === null || app.templateText === null
        ? null
        : renderConsumerValues(app.templateText, central);
    const sources = new Map(
      [...parseEnvFile(app.templateText ?? "")].map(([key, raw]) => [
        key,
        collectPlaceholders(raw),
      ]),
    );
    // App keys built from a required central key that is empty are reported at the root.
    const skip = new Set(rendered?.unresolved);
    for (const [key, refs] of sources) if (refs.some((ref) => rootMissing.has(ref))) skip.add(key);
    const appIssues = analyzeSchema({
      schema: parseEnvSchema(app.exampleText),
      schemaFile: `${app.relPath}/.env.example`,
      valuesFile: templateFile,
      values: rendered?.values ?? null,
      inUse: new Set(
        [...(rendered?.values ?? [])].filter(([, value]) => value !== "").map(([key]) => key),
      ),
      usage: `still set in ${templateFile}`,
      skip,
    });
    for (const issue of appIssues)
      if (issue.code === "required_empty")
        for (const ref of sources.get(issue.key!) ?? [])
          coveredEmpty.add(`${templateFile}\n${ref}`);
    issues.push(...appIssues);
  }
  return { issues, coveredEmpty };
};
