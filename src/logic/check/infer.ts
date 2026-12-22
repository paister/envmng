import { publicPrefixOf, type EnvSchema } from "../core/schema.ts";

export type SchemaSuggestion = {
  key: string;
  /** Decorators to add, such as `@required` or `@type=url`. */
  decorators: string[];
};

export type InferInput = {
  schema: EnvSchema;
  /** Keys declared in the root example, in file order. */
  keys: readonly string[];
  /** Decoded central values per profile; a missing key is absent from its map. */
  profiles: readonly ReadonlyMap<string, string>[];
  /** Keys known to carry secrets, for example through a placeholder to a sensitive central key. */
  sensitiveKeys?: ReadonlySet<string>;
};

const BOOLEAN = /^(true|false)$/i;
const INTEGER = /^(0|[1-9]\d*)$/;
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SECRET_NAME = /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|API_?KEY|_KEY$|^KEY$)/i;

/** Name-based guess used for `@sensitive`. */
export const looksSensitive = (key: string) => SECRET_NAME.test(key);

const isUrl = (value: string) => value.includes("://") && URL.canParse(value);
const hasUrlPassword = (value: string) => isUrl(value) && new URL(value).password !== "";

/** Pick the narrowest type that every non-empty value satisfies, or null when unclear. */
export const inferType = (key: string, values: readonly string[]): string | null => {
  if (!values.length) return null;
  const all = (test: (value: string) => boolean) => values.every(test);
  if (all((v) => BOOLEAN.test(v))) return "boolean";
  if (/PORT/i.test(key) && all((v) => INTEGER.test(v) && Number(v) <= 65535)) return "port";
  if (all((v) => NUMBER.test(v))) return "number";
  if (all(isUrl)) return "url";
  if (all((v) => EMAIL.test(v))) return "email";
  return null;
};

/**
 * Suggest schema decorators from existing profile values.
 * Never overrides a decorator kind the key already has, and returns rules only, never values.
 */
export const inferSchema = ({
  schema,
  keys,
  profiles,
  sensitiveKeys,
}: InferInput): SchemaSuggestion[] => {
  const suggestions: SchemaSuggestion[] = [];
  for (const key of keys) {
    const item = schema.items.get(key);
    const written = new Set(item?.decorators ?? []);
    const values = profiles.map((profile) => profile.get(key) ?? "");
    const filled = values.filter((value) => value !== "");
    const decorators: string[] = [];

    if (!written.has("required") && !written.has("optional") && profiles.length) {
      const required = filled.length === values.length;
      if (required !== schema.defaults.required)
        decorators.push(required ? "@required" : "@optional");
    }
    if (!written.has("sensitive") && !written.has("public")) {
      const sensitive =
        // A client-prefixed key is public by construction; a secret-looking name there, such
        // as NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, is not evidence of a secret.
        (looksSensitive(key) && !publicPrefixOf(key)) ||
        !!sensitiveKeys?.has(key) ||
        filled.some(hasUrlPassword);
      if (sensitive !== schema.defaults.sensitive)
        decorators.push(sensitive ? "@sensitive" : "@public");
    }
    if (!written.has("type")) {
      const type = inferType(key, filled);
      if (type) decorators.push(`@type=${type}`);
    }
    if (decorators.length) suggestions.push({ key, decorators });
  }
  return suggestions;
};
