import {
  parseEnvSchema,
  publicPrefixOf,
  type EnvSchema,
  type SchemaItem,
  type SchemaType,
} from "../core/schema.ts";
import { decodeEnvValue, parseEnvFile } from "../core/parse.ts";
import { printable } from "../core/printable.ts";
import { collectPlaceholders, renderTemplate } from "../core/render.ts";
import type { CheckIssue, ProfileSnapshot } from "./analysis.ts";
import {
  isSupportedType,
  SchemaProblem,
  SUPPORTED_TYPES,
  UNCHECKED_TYPES,
  validateType,
} from "../../runtime/types.ts";

const validatorFor = (name: string) =>
  isSupportedType(name)
    ? (value: string, type: SchemaType) => validateType(value, type)
    : undefined;

export { SUPPORTED_TYPES, UNCHECKED_TYPES };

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
  /**
   * App keys without their own `@sensitive`/`@public` whose value is built from a sensitive
   * shared key, mapped to that key. They count as sensitive for `sensitive_exposed`.
   */
  sensitiveSources?: ReadonlyMap<string, string>;
};

/**
 * Why a sensitive key would end up in a build or client bundle, and how to fix that without
 * giving up the protection, or null.
 */
const exposureOf = (
  item: SchemaItem,
  source: string | undefined,
): { reason: string; fix: string } | null => {
  if (!item.sensitive && !source) return null;
  const prefix = publicPrefixOf(item.key);
  if (prefix)
    return {
      reason: `${source ? `it is built from @sensitive ${source} and ` : ""}its ${prefix} prefix exposes it to client code`,
      fix: `rename it without the ${prefix} prefix and update its uses`,
    };
  if (item.phase === "build")
    return {
      reason: `${source ? `it is built from @sensitive ${source} and ` : ""}@buildtime puts it into the build output`,
      fix: "remove @buildtime and read it when the app runs",
    };
  return null;
};

/** Appended to every `sensitive_exposed` finding: the shortcut that must not be taken. */
const KEEP_SENSITIVE =
  "Do not remove @sensitive to silence this; rotate the value if it has already been in a build or bundle";

/** Why a `@default` value fails its own `@type`, or null. */
const checkDefault = (value: string, item: SchemaItem): string | null => {
  if (!item.type || !validatorFor(item.type.name)) return null;
  try {
    const reason = validateType(value, item.type);
    return reason ? `is not a valid ${item.type.name}: ${reason}; the default is not used` : null;
  } catch (error) {
    if (error instanceof SchemaProblem) return null;
    throw error;
  }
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
  sensitiveSources,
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
    const source = item.sensitive ? undefined : sensitiveSources?.get(key);
    const exposure = exposureOf(item, source);
    if (exposure)
      issues.push({
        severity: "error",
        code: "sensitive_exposed",
        message: `${key} ${source ? "holds a secret" : "is @sensitive"} but ${exposure.reason}; ${exposure.fix}. ${KEEP_SENSITIVE}`,
        file: schemaFile,
        key,
        refs: [exposure.reason, `${exposure.fix}. ${KEEP_SENSITIVE}`],
      });
    const defaultProblem = item.default === null ? null : checkDefault(item.default, item);
    if (defaultProblem)
      issues.push({
        severity: "warning",
        code: "invalid_schema",
        message: `${schemaFile}: @default for ${key} ${defaultProblem}`,
        file: schemaFile,
        key,
        refs: [`@default ${defaultProblem}`],
      });
    if (values === null || skip?.has(key)) continue;
    const value = values.get(key) ?? "";
    if (value === "") {
      if (item.required && item.default === null)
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
 * App keys that do not decide their own sensitivity (`@sensitive`, `@public` or a header
 * default) but reference a sensitive root key in their example or template.
 */
const sensitiveSourcesOf = (
  app: EnvSchema,
  exampleText: string,
  templateText: string | null,
  root: EnvSchema,
): Map<string, string> => {
  const out = new Map<string, string>();
  if (app.defaults.sensitive) return out;
  const refs = new Map<string, string[]>();
  for (const text of [exampleText, templateText ?? ""])
    for (const [key, raw] of parseEnvFile(text))
      refs.set(key, [...(refs.get(key) ?? []), ...collectPlaceholders(raw)]);
  for (const item of app.items.values()) {
    if (item.decorators.some((name) => name === "sensitive" || name === "public")) continue;
    const source = refs.get(item.key)?.find((ref) => root.items.get(ref)?.sensitive);
    if (source) out.set(item.key, source);
  }
  return out;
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
  const rootSchema = parseEnvSchema(snap.rootExampleText);
  const issues = analyzeSchema({
    schema: rootSchema,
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
    const appSchema = parseEnvSchema(app.exampleText);
    const appIssues = analyzeSchema({
      schema: appSchema,
      sensitiveSources: sensitiveSourcesOf(
        appSchema,
        app.exampleText,
        app.templateText,
        rootSchema,
      ),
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
