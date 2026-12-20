/**
 * Data types for environment values: one rule per type that validates a string and turns it
 * into the value the application reads. `envmng check` and the runtime share these rules, so a
 * value that passes `check` also loads at startup.
 *
 * This module imports nothing, so it runs in Node.js, browsers and edge runtimes alike.
 */

/** A `@type` decorator: a type name plus its options, as written in the schema. */
export type TypeSpec = {
  name: string;
  /** Named options such as `minLength=5`. */
  options?: Readonly<Record<string, unknown>>;
  /** Positional arguments such as enum members. */
  args?: readonly unknown[];
};

/** Problem in the schema itself (bad option, invalid pattern), not in a value. */
export class SchemaProblem extends Error {}

type Rule = {
  /** Reason the value is invalid, or null. */
  validate: (value: string, type: TypeSpec) => string | null;
  /** The value the application reads; only called for valid values. */
  coerce: (value: string, type: TypeSpec) => unknown;
};

const option = (type: TypeSpec, name: string): unknown =>
  type.options && Object.hasOwn(type.options, name) ? type.options[name] : undefined;

const numberOption = (type: TypeSpec, name: string): number | undefined => {
  const value = option(type, name);
  if (value === undefined) return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) throw new SchemaProblem(`option ${name} must be a number`);
  return parsed;
};

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const INTEGER = /^[+-]?\d+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TRUE = new Set(["true", "1", "yes", "on"]);
const FALSE = new Set(["false", "0", "no", "off"]);

const range = (value: number, type: TypeSpec, defaults: { min?: number; max?: number } = {}) => {
  const min = numberOption(type, "min") ?? defaults.min;
  const max = numberOption(type, "max") ?? defaults.max;
  if (min !== undefined && value < min) return `must be at least ${min}`;
  if (max !== undefined && value > max) return `must be at most ${max}`;
  return null;
};

const same = (value: string) => value;
const toNumber = (value: string) => Number(value.trim());

/** Item types a `list` may hold: types without required options. */
export const LIST_ITEM_TYPES: readonly string[] = [
  "string",
  "number",
  "boolean",
  "url",
  "email",
  "port",
];

const separatorOf = (type: TypeSpec) => {
  const separator = option(type, "separator");
  if (separator === undefined) return ",";
  if (typeof separator !== "string" || !separator)
    throw new SchemaProblem("option separator must be text");
  return separator;
};

const itemTypeOf = (type: TypeSpec): TypeSpec => {
  const of = option(type, "of") ?? "string";
  if (typeof of !== "string" || !LIST_ITEM_TYPES.includes(of))
    throw new SchemaProblem(`option of must be one of ${LIST_ITEM_TYPES.join(", ")}`);
  return { name: of };
};

/** Items of a list value: split at the separator, trimmed, empty items left out. */
const itemsOf = (value: string, type: TypeSpec) =>
  value
    .split(separatorOf(type))
    .map((item) => item.trim())
    .filter((item) => item !== "");

const rules: Record<string, Rule> = {
  string: {
    validate(value, type) {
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
    coerce: same,
  },
  number: {
    validate(value, type) {
      if (!NUMBER.test(value.trim())) return "must be a number";
      if (option(type, "isInt") === true && !INTEGER.test(value.trim()))
        return "must be an integer";
      return range(Number(value), type);
    },
    coerce: toNumber,
  },
  boolean: {
    validate: (value) => {
      const normalized = value.trim().toLowerCase();
      return TRUE.has(normalized) || FALSE.has(normalized)
        ? null
        : "must be true, false, 1, 0, yes, no, on or off";
    },
    coerce: (value) => TRUE.has(value.trim().toLowerCase()),
  },
  url: {
    validate: (value) =>
      value.includes("://") && URL.canParse(value)
        ? null
        : "must be an absolute URL with a scheme, such as https://",
    coerce: same,
  },
  email: {
    validate: (value) => (EMAIL.test(value) ? null : "must be an email address"),
    coerce: same,
  },
  port: {
    validate(value, type) {
      if (!INTEGER.test(value.trim())) return "must be a port number";
      return range(Number(value), type, { min: 0, max: 65535 });
    },
    coerce: toNumber,
  },
  enum: {
    validate(value, type) {
      if (!type.args?.length) throw new SchemaProblem("enum needs at least one member");
      const members = type.args.map(String);
      return members.includes(value) ? null : `must be one of ${members.join(", ")}`;
    },
    coerce: same,
  },
  list: {
    validate(value, type) {
      const itemType = itemTypeOf(type);
      const items = itemsOf(value, type);
      const minItems = numberOption(type, "minItems");
      const maxItems = numberOption(type, "maxItems");
      if (minItems !== undefined && items.length < minItems)
        return `must have at least ${minItems} items`;
      if (maxItems !== undefined && items.length > maxItems)
        return `must have at most ${maxItems} items`;
      for (const [index, item] of items.entries()) {
        const reason = rules[itemType.name]!.validate(item, itemType);
        if (reason) return `item ${index + 1} ${reason}`;
      }
      return null;
    },
    coerce: (value, type) => {
      const itemType = itemTypeOf(type);
      return Object.freeze(
        itemsOf(value, type).map((item) => rules[itemType.name]!.coerce(item, itemType)),
      );
    },
  },
};

const ruleFor = (name: string): Rule | undefined =>
  Object.hasOwn(rules, name) ? rules[name] : undefined;

/** Data types that envmng validates. */
export const SUPPORTED_TYPES: readonly string[] = Object.keys(rules);

/** varlock data types that envmng accepts without checking them; their values stay strings. */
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

/** True when envmng validates this type. */
export const isSupportedType = (name: string): boolean => ruleFor(name) !== undefined;

/**
 * Why `value` does not match `type`, or null when it does or the type is not checked.
 * Throws `SchemaProblem` when the type's options are invalid. Reasons never quote the value.
 */
export const validateType = (value: string, type: TypeSpec): string | null =>
  ruleFor(type.name)?.validate(value, type) ?? null;

/**
 * The application value for a valid `value`: numbers for `number` and `port`, booleans for
 * `boolean`, frozen arrays for `list`, otherwise the string itself.
 */
export const coerceType = (value: string, type: TypeSpec): unknown => {
  const rule = ruleFor(type.name);
  return rule ? rule.coerce(value, type) : value;
};
