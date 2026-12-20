import { parseEnvSpecDotEnvFile } from "@env-spec/parser";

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
  /** Names of the decorators written for this key, in order. */
  decorators: string[];
};

export type EnvSchema = {
  items: Map<string, SchemaItem>;
  /** Header defaults from `@defaultRequired` and `@defaultSensitive`. */
  defaults: { required: boolean; sensitive: boolean };
  /** Syntax problem that prevented reading decorators; never contains file contents. */
  error: string | null;
};

/** Compact label such as `string(startsWith=sk_)` or `enum(dev, prod)`. */
export const describeType = ({ name, options, args }: SchemaType): string => {
  const parts = [
    ...args.map(String),
    ...Object.entries(options).map(([key, value]) => `${key}=${String(value)}`),
  ];
  return parts.length ? `${name}(${parts.join(", ")})` : name;
};

type Decorator = { name: string; simplifiedValue: unknown; value?: unknown };

const NO_DEFAULTS = { required: false, sensitive: false };
const EMPTY: EnvSchema = { items: new Map(), defaults: NO_DEFAULTS, error: null };

const flag = (decorator: Decorator | undefined, fallback: boolean): boolean => {
  if (!decorator) return fallback;
  const value = decorator.simplifiedValue;
  return typeof value === "boolean" ? value : fallback;
};

const text = (decorator: Decorator | undefined): string | null => {
  const value = decorator?.simplifiedValue;
  return value === undefined || value === null || typeof value === "boolean" ? null : String(value);
};

const typeOf = (decorator: Decorator | undefined): SchemaType | null => {
  if (!decorator?.value) return null;
  const value = decorator.value as { name?: unknown; simplifiedArgs?: unknown };
  if (typeof value.name === "string" && "simplifiedArgs" in value) {
    const args = value.simplifiedArgs;
    return Array.isArray(args)
      ? { name: value.name, options: {}, args }
      : { name: value.name, options: (args ?? {}) as Record<string, unknown>, args: [] };
  }
  const name = text(decorator);
  return name ? { name, options: {}, args: [] } : null;
};

const docsOf = (decorators: Decorator[]): string[] =>
  decorators
    .filter((decorator) => decorator.name === "docs" || decorator.name === "docsUrl")
    .flatMap((decorator) => {
      const args = (decorator.value as { simplifiedValues?: unknown } | undefined)
        ?.simplifiedValues;
      if (Array.isArray(args)) return [args.map(String).join(" ")];
      const value = text(decorator);
      return value ? [value] : [];
    });

/**
 * Read `@env-spec` decorators from a schema file (envmng uses the root `.env.example`).
 * Only decorator comments are interpreted; assignment values are left to `parseEnvFile`.
 * Unknown decorators and data types are kept or ignored so varlock schemas still load.
 */
export const parseEnvSchema = (source: string | null): EnvSchema => {
  if (source === null) return EMPTY;
  let file;
  try {
    file = parseEnvSpecDotEnvFile(source);
  } catch (error) {
    const start = (error as { location?: { start?: { line?: number; column?: number } } }).location
      ?.start;
    const where = start?.line ? ` at line ${start.line}, column ${start.column ?? 1}` : "";
    return {
      items: new Map(),
      defaults: NO_DEFAULTS,
      error: `cannot read @env-spec decorators${where}`,
    };
  }
  const root = file.decoratorsObject as Record<string, Decorator>;
  const defaultRequired = flag(root.defaultRequired, false);
  const defaultSensitive = flag(root.defaultSensitive, false);
  const items = new Map<string, SchemaItem>();
  for (const item of file.configItems) {
    if (items.has(item.key)) continue;
    const decorators = item.decoratorsArray as Decorator[];
    const find = (name: string) => decorators.find((decorator) => decorator.name === name);
    const optional = find("optional");
    const isPublic = find("public");
    const deprecated = find("deprecated");
    items.set(item.key, {
      key: item.key,
      description: item.description,
      required: optional ? !flag(optional, true) : flag(find("required"), defaultRequired),
      sensitive: isPublic ? !flag(isPublic, true) : flag(find("sensitive"), defaultSensitive),
      type: typeOf(find("type")),
      example: text(find("example")),
      docs: docsOf(decorators),
      deprecated: !deprecated
        ? null
        : deprecated.simplifiedValue === false
          ? null
          : (text(deprecated) ?? true),
      decorators: decorators.map((decorator) => decorator.name),
    });
  }
  return {
    items,
    defaults: { required: defaultRequired, sensitive: defaultSensitive },
    error: null,
  };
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

/** Decorator names that configure the same rule, such as `@required` and `@optional`. */
const RULE_KIND: Record<string, string> = {
  required: "required",
  optional: "required",
  sensitive: "sensitive",
  public: "sensitive",
};
export const decoratorKind = (name: string) => RULE_KIND[name] ?? name;

/**
 * Parse decorators written on their own, such as `@required @type=url`, for one key.
 * Throws when the text is not a list of valid decorators.
 */
export const parseDecoratorText = (text: string): SchemaItem => {
  const trimmed = text.trim();
  const usage = `Schema must list decorators such as "@required @type=url"`;
  if (!trimmed.startsWith("@") || /[\r\n]/.test(trimmed)) throw new Error(usage);
  let item;
  try {
    item = parseEnvSpecDotEnvFile(`# ${trimmed}\nKEY=\n`).configItems[0];
  } catch {
    throw new Error(`${usage}: cannot parse the decorators`);
  }
  const decorators = (item?.decoratorsArray ?? []) as (Decorator & {
    strayText?: string;
    hasInvalidName?: boolean;
  })[];
  const invalid = decorators.find((decorator) => decorator.hasInvalidName || decorator.strayText);
  if (!decorators.length || item?.description || invalid)
    throw new Error(`${usage}${invalid ? `: check @${invalid.name}` : ""}`);
  return parseEnvSchema(`# ${trimmed}\nKEY=\n`).items.get("KEY")!;
};
