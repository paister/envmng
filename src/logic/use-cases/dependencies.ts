import { join } from "node:path";
import { assertEnvKey, parseEnvFile } from "../core/parse.ts";
import { collectPlaceholders } from "../core/render.ts";
import { describeType, parseEnvSchema } from "../core/schema.ts";
import { consumerRelPath } from "../../infrastructure/workspace/consumers.ts";
import { isEmptyEnvValue } from "../check/analysis.ts";
import { SUPPORTED_TYPES } from "../check/schema.ts";
import { openWorkspace } from "../../infrastructure/workspace/snapshot.ts";
import {
  collectUsedEnvKeys,
  type SourceReference,
} from "../../infrastructure/workspace/scan-usage.ts";

type Link = { profile: string; consumer: string; localKey: string };
type Entry = { states: Map<string, "set" | "empty">; links: Link[] };

/** Index central keys without retaining values or source text. */
export const dependencyIndex = (root: string) => {
  const { profiles, apps, rootExampleText, snapshot } = openWorkspace(root);
  const appSchemas = new Map(
    apps.map(({ relPath, exampleText }) => [relPath, parseEnvSchema(exampleText)] as const),
  );
  const consumers = apps.map((app) => app.relPath);
  const entries = new Map<string, Entry>();
  const entry = (key: string) => {
    let item = entries.get(key);
    if (!item) {
      item = { states: new Map(), links: [] };
      entries.set(key, item);
    }
    return item;
  };
  for (const key of parseEnvFile(rootExampleText ?? "").keys()) entry(key);
  for (const profile of profiles) {
    const data = snapshot(profile);
    for (const [key, value] of parseEnvFile(data.centralText ?? "")) {
      entry(key).states.set(profile, isEmptyEnvValue(value) ? "empty" : "set");
    }
    for (const { relPath: consumer, templateText } of data.apps) {
      for (const [localKey, value] of parseEnvFile(templateText ?? "")) {
        for (const key of collectPlaceholders(value)) {
          entry(key).links.push({ profile, consumer, localKey });
        }
      }
    }
  }
  return { profiles, consumers, entries, rootExampleText, appSchemas };
};

export const inspectKey = (root: string, key: string, includeTests = false) => {
  assertEnvKey(key);
  const { profiles, entries, rootExampleText, appSchemas } = dependencyIndex(root);
  const item = entries.get(key);
  const spec = parseEnvSchema(rootExampleText).items.get(key);
  const links = item?.links ?? [];
  const apps = new Map<string, Set<string>>();
  for (const { consumer, localKey } of links) {
    if (!apps.has(consumer)) apps.set(consumer, new Set());
    apps.get(consumer)!.add(localKey);
  }
  const sources: SourceReference[] = [];
  for (const [consumer, keys] of apps) {
    collectUsedEnvKeys(join(root, consumer), {
      includeTests,
      onReference(ref) {
        if (keys.has(ref.key)) sources.push({ ...ref, file: consumerRelPath(root, ref.file) });
      },
    });
  }
  const appRules = [...apps].flatMap(([consumer, keys]) =>
    [...keys].sort().flatMap((localKey) => {
      const rule = appSchemas.get(consumer)?.items.get(localKey);
      if (!rule?.decorators.length) return [];
      return [
        {
          consumer,
          localKey,
          required: rule.required,
          sensitive: rule.sensitive,
          type: rule.type ? describeType(rule.type) : null,
          deprecated: rule.deprecated,
        },
      ];
    }),
  );
  return {
    key,
    found: !!item,
    profiles: profiles.map((profile) => ({
      profile,
      state: item?.states.get(profile) ?? "missing",
    })),
    schema: spec
      ? {
          description: spec.description,
          required: spec.required,
          sensitive: spec.sensitive,
          type: spec.type ? describeType(spec.type) : null,
          typeChecked: !!spec.type && SUPPORTED_TYPES.includes(spec.type.name),
          example: spec.example,
          docs: spec.docs,
          deprecated: spec.deprecated,
        }
      : null,
    links,
    appRules,
    sources,
    impact: {
      consumers: apps.size,
      templates: new Set(links.map((link) => link.consumer + "/" + link.profile)).size,
      references: sources.length,
    },
  };
};

export const buildMatrix = (root: string, byProfile: boolean) => {
  const { profiles, consumers, entries } = dependencyIndex(root);
  const columns = byProfile ? profiles : consumers;
  const rows = [...entries.keys()].sort().map((key) => {
    const { states, links } = entries.get(key)!;
    const used = new Set(links.map((link) => link.consumer));
    const cells = columns.map((column) =>
      byProfile ? (states.get(column) ?? "missing") : used.has(column) ? "referenced" : "none",
    );
    return { key, cells };
  });
  return { mode: byProfile ? "profiles" : "consumers", columns, rows };
};
