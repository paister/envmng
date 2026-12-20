/**
 * Parity with the reference implementation, @env-spec/parser (a devDependency only).
 * Every fixture must read the same with both parsers: header decorators, and for each
 * item its decorator names, values and description.
 */
import { readFileSync } from "node:fs";
import { parseEnvSpecDotEnvFile } from "@env-spec/parser";
import { describe, expect, it } from "vite-plus/test";
import type { EnvSpecDecorator, EnvSpecValue } from "./decorators.ts";
import { parseEnvSpecFile } from "./file.ts";

type Plain = unknown;

const ours = (value: EnvSpecValue): Plain => {
  if (Array.isArray(value)) return value.map(ours);
  if (typeof value !== "object") return value;
  const args = value.args.map(ours);
  const options = Object.fromEntries(Object.entries(value.options).map(([k, v]) => [k, ours(v)]));
  return { call: value.name, args: args.length ? args : options };
};
const oursDecorator = ({ name, value, bare }: EnvSpecDecorator) =>
  bare && typeof value === "object" && !Array.isArray(value)
    ? { name, value: (ours(value) as { args: Plain }).args }
    : { name, value: ours(value) };

type Reference = {
  name: string;
  simplifiedValue?: unknown;
  value?: { name?: string; simplifiedArgs?: unknown; simplifiedValues?: unknown };
  isBareFnCall?: boolean;
};
const theirs = (decorator: Reference) => {
  const { name, value } = decorator;
  if (decorator.isBareFnCall) return { name, value: value?.simplifiedValues };
  if (value && typeof value.name === "string" && "simplifiedArgs" in value)
    return { name, value: { call: value.name, args: value.simplifiedArgs } };
  return { name, value: decorator.simplifiedValue };
};

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const fixtures: Record<string, string> = {
  "examples/schema root": read("../../../examples/schema/.env.example"),
  "examples/schema api": read("../../../examples/schema/apps/api/.env.example"),
  "every decorator form": [
    "# Project header",
    "# @defaultRequired @defaultSensitive=false",
    "# ---",
    "",
    "# Stripe secret key",
    "# second line",
    '# @required @sensitive @type=string(startsWith="sk_", minLength=5)',
    "# @docs(https://docs.example.test/keys)",
    "STRIPE_KEY=",
    '# @optional @public @type=enum(dev, prod) @example="dev" @deprecated="use APP_MODE"',
    "MODE=dev",
    "# @type=port(min=1024, max=65535) @example=3000",
    "export PORT=3000",
    "# @type=number(min=-1.5, isInt=false) @label='quoted' @flag=true",
    "RATIO=1",
    '# @docs("Description", https://example.test) @tag(a, b)',
    "URL=https://{{HOST}}/api",
    '# @required=forEnv(prod) @type=array(separator=";")',
    "LIST=a;b",
    "# @type=url # trailing note",
    "HOME=",
    "# see @required below",
    "PLAIN=",
  ].join("\n"),
};

describe("parity with @env-spec/parser", () => {
  it.each(Object.entries(fixtures))("%s", (_name, source) => {
    const reference = parseEnvSpecDotEnvFile(source);
    const own = parseEnvSpecFile(source);
    expect(own.errors).toEqual([]);
    expect(own.items.length).toBeGreaterThan(1);
    expect(own.header.map(oursDecorator)).toEqual(
      (reference.decoratorsArray as Reference[]).map(theirs),
    );
    expect(
      own.items.map(({ key, description, decorators }) => ({
        key,
        description,
        decorators: decorators.map(oursDecorator),
      })),
    ).toEqual(
      reference.configItems.map((item) => ({
        key: item.key,
        description: item.description,
        decorators: (item.decoratorsArray as Reference[]).map(theirs),
      })),
    );
  });
});
