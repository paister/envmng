import {
  parseDecoratorLine,
  parseDecoratorFile,
  type Decorator,
  type DecoratorValue,
} from "../../lib/env-schema/index.ts";
import { printable } from "./printable.ts";

/** A `@type` decorator: a data type name plus its options, as written in the schema. */
export type SchemaType = {
  name: string;
  /** Named options such as `minLength=5`. */
  options: Record<string, unknown>;
  /** Positional arguments such as enum members. */
  args: unknown[];
};

export type SchemaItem = {
  key: string;
  description: string;
  required: boolean;
  sensitive: boolean;
  type: SchemaType | null;
  example: string | null;
  docs: string[];
  /** `true` for a bare `@deprecated`, a message for `@deprecated="…"`, otherwise null. */
  deprecated: string | true | null;
  /** `@default` value used by the runtime when the key is missing or empty; null without one. */
  default: string | null;
  /** `build` for `@buildtime`, otherwise `runtime` (also written as `@runtime`). */
  phase: "build" | "runtime";
  /** Names of the decorators written for this key, in order. */
  decorators: string[];
};

export type EnvSchema = {
  items: Map<string, SchemaItem>;
  /** Header defaults from `@defaultRequired` and `@defaultSensitive`. */
  defaults: { required: boolean; sensitive: boolean };
  /**
   * Decorator comments that could not be read or attached, as `line N, column M: message`.
   * Other decorators still apply. Messages quote no file contents.
   */
  errors: string[];
};

/** Compact label such as `string(startsWith=sk_)` or `enum(dev, prod)`. */
export const describeType = ({ name, options, args }: SchemaType): string => {
  const parts = [
    ...args.map(String),
    ...Object.entries(options).map(([key, value]) => `${key}=${String(value)}`),
  ];
  return printable(parts.length ? `${name}(${parts.join(", ")})` : name);
};

const NO_DEFAULTS = { required: false, sensitive: false };

const isCall = (value: DecoratorValue) =>
  typeof value === "object" && !Array.isArray(value) ? value : null;

/** Literal flag value; anything else (such as `forEnv(prod)`) keeps the fallback. */
const flag = (decorator: Decorator | undefined, fallback: boolean): boolean =>
  typeof decorator?.value === "boolean" ? decorator.value : fallback;

/** A literal decorator value as text: `@default=3000` and `@default=true` included. */
const literal = (decorator: Decorator | undefined): string | null => {
  const value = decorator?.value;
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : null;
};

const text = (decorator: Decorator | undefined): string | null => {
  const value = decorator?.value;
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
};

/** Display text from the schema file, safe to print (see `printable`). */
const shown = (value: string | null) => (value === null ? null : printable(value));

const typeOf = (decorator: Decorator | undefined): SchemaType | null => {
  if (!decorator) return null;
  const call = isCall(decorator.value);
  if (call) return { name: call.name, options: call.options, args: call.args };
  const name = text(decorator);
  return name ? { name, options: {}, args: [] } : null;
};

const docsOf = (decorators: Decorator[]): string[] =>
  decorators
    .filter((decorator) => decorator.name === "docs" || decorator.name === "docsUrl")
    .flatMap((decorator) => {
      const call = isCall(decorator.value);
      if (call && decorator.bare) return [printable(call.args.map(String).join(" "))];
      const value = shown(text(decorator));
      return value ? [value] : [];
    });

const toItem = (
  key: string,
  description: string,
  decorators: Decorator[],
  defaults: EnvSchema["defaults"],
): SchemaItem => {
  const find = (name: string) => decorators.find((decorator) => decorator.name === name);
  const optional = find("optional");
  const isPublic = find("public");
  const deprecated = find("deprecated");
  const buildtime = flag(find("buildtime"), false);
  const runtime = flag(find("runtime"), false);
  return {
    key,
    description: description.split("\n").map(printable).join("\n"),
    required: optional ? !flag(optional, true) : flag(find("required"), defaults.required),
    sensitive: isPublic ? !flag(isPublic, true) : flag(find("sensitive"), defaults.sensitive),
    type: typeOf(find("type")),
    example: shown(text(find("example"))),
    docs: docsOf(decorators),
    deprecated:
      !deprecated || deprecated.value === false ? null : (shown(text(deprecated)) ?? true),
    default: literal(find("default")),
    phase: buildtime && !runtime ? "build" : "runtime",
    decorators: decorators.map((decorator) => decorator.name),
  };
};

/**
 * Read schema decorators from a schema file (a root or consumer `.env.example`).
 * Only decorator comments are interpreted; assignment values are left to `parseEnvFile`.
 * Unknown decorators are kept by name so varlock schemas still load.
 */
export const parseEnvSchema = (source: string | null): EnvSchema => {
  if (source === null) return { items: new Map(), defaults: NO_DEFAULTS, errors: [] };
  const file = parseDecoratorFile(source);
  const header = (name: string) => file.header.find((decorator) => decorator.name === name);
  const defaults = {
    required: flag(header("defaultRequired"), false),
    sensitive: flag(header("defaultSensitive"), false),
  };
  const items = new Map<string, SchemaItem>();
  for (const { key, description, decorators } of file.items) {
    if (!items.has(key)) items.set(key, toItem(key, description, decorators, defaults));
  }
  const errors = file.errors.map(({ line, column, message }) =>
    printable(`line ${line}, column ${column}: ${message}`),
  );
  return { items, defaults, errors };
};

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/**
 * Insert one decorator comment line directly above the first assignment of each key.
 * Keeps every other line, including existing comments, and the file's line endings.
 */
export const insertDecorators = (
  source: string,
  additions: ReadonlyMap<string, readonly string[]>,
): string => {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/);
  const pending = new Map(additions);
  const out: string[] = [];
  for (const line of lines) {
    const key = ASSIGNMENT.exec(line)?.[1];
    const decorators = key === undefined ? undefined : pending.get(key);
    if (key !== undefined && decorators?.length) {
      const indent = /^\s*/.exec(line)![0];
      out.push(`${indent}# ${decorators.join(" ")}`);
      pending.delete(key);
    }
    out.push(line);
  }
  return out.join(eol);
};

/** Prefixes that frameworks expose to client bundles, such as `VITE_` and `NEXT_PUBLIC_`. */
export const PUBLIC_PREFIXES: readonly string[] = [
  "NEXT_PUBLIC_",
  "VITE_",
  "PUBLIC_",
  "NUXT_PUBLIC_",
  "EXPO_PUBLIC_",
  "REACT_APP_",
  "VUE_APP_",
  "GATSBY_",
];

/** The client-bundle prefix of a key, or null. */
export const publicPrefixOf = (key: string): string | null =>
  PUBLIC_PREFIXES.find((prefix) => key.startsWith(prefix)) ?? null;

/** Decorator names that configure the same rule, such as `@required` and `@optional`. */
const RULE_KIND: Record<string, string> = {
  required: "required",
  optional: "required",
  sensitive: "sensitive",
  public: "sensitive",
  buildtime: "phase",
  runtime: "phase",
};
export const decoratorKind = (name: string) => RULE_KIND[name] ?? name;

/**
 * Parse decorators written on their own, such as `@required @type=url`, for one key.
 * Throws when the text is not a list of valid decorators.
 */
export const parseDecoratorText = (input: string): SchemaItem => {
  const trimmed = input.trim();
  const usage = `Schema must list decorators such as "@required @type=url"`;
  if (!trimmed.startsWith("@") || /[\r\n]/.test(trimmed)) throw new Error(usage);
  const parsed = parseDecoratorLine(trimmed);
  if (parsed.error)
    throw new Error(`${usage}: column ${parsed.error.column}: ${parsed.error.message}`);
  return toItem("KEY", "", parsed.decorators, NO_DEFAULTS);
};
