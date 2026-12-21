/**
 * The agent skills in skills/ ship in the npm package. Their frontmatter must follow the
 * Agent Skills format, every relative link must resolve (in the repository and in the package,
 * which contains docs/ and skills/), and options they name must exist.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { TYPE_SOURCES } from "./logic/core/typegen.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const skillsDir = join(root, "skills");
const skills = readdirSync(skillsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const packaged = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).files as string[];

/** GitHub's heading anchor: lowercase, punctuation removed, spaces to hyphens. */
const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");

const anchors = (file: string) =>
  new Set(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => /^#{1,6} /.test(line))
      .map((line) => slug(line.replace(/^#+ /, ""))),
  );

describe.each(skills)("skills/%s", (name) => {
  const file = join(skillsDir, name, "SKILL.md");
  const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const field = (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(frontmatter)?.[1];

  it("has Agent Skills frontmatter matching its directory", () => {
    expect(field("name")).toBe(name);
    expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(name.length).toBeLessThanOrEqual(64);
    const description = field("description")!;
    expect(description.length).toBeGreaterThan(50);
    expect(description.length).toBeLessThanOrEqual(1024);
    expect(description).not.toMatch(/[<>]/);
  });

  it("links only to files and headings that ship with it", () => {
    const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]!);
    expect(links.length).toBeGreaterThan(5);
    for (const link of links) {
      if (link.startsWith("https://")) continue;
      const [path, anchor] = link.split("#");
      const target = join(dirname(file), path!);
      expect(existsSync(target), link).toBe(true);
      const top = relative(root, target).split(/[\\/]/)[0]!;
      expect(packaged, `${link} is not in the npm package`).toContain(top);
      if (anchor) expect(anchors(target), link).toContain(anchor);
    }
  });

  it("names only @generateTypes sources that exist", () => {
    for (const [, source] of text.matchAll(/source=([\w.]+)/g))
      expect(TYPE_SOURCES, source).toContain(source);
  });
});

describe("skills/envmng-integrate", () => {
  const text = readFileSync(join(skillsDir, "envmng-integrate", "SKILL.md"), "utf8");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

  it("names the build script and the built files that a local checkout needs", () => {
    expect(text).toContain("pnpm run build");
    expect(pkg.scripts.build).toBeDefined();
    const built = [
      pkg.exports["./runtime"].import,
      pkg.exports["./runtime/node"].import,
      pkg.bin.envmng,
    ].map((path: string) => path.replace(/^\.\//, ""));
    for (const path of built) expect(text, path).toContain(path);
    expect(text).toContain("link:");
    expect(text).toContain("pnpm pack");
  });
});
