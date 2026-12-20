import { describe, expect, it } from "vite-plus/test";
import { parseDecoratorFile } from "./file.ts";

const names = (decorators: { name: string }[]) => decorators.map((d) => d.name);
const summary = (source: string) =>
  parseDecoratorFile(source).items.map(
    ({ key, line, description, decorators }) =>
      `${line}:${key}[${names(decorators).join(",")}]${description ? ` ${JSON.stringify(description)}` : ""}`,
  );

describe("parseDecoratorFile", () => {
  it("attaches comment blocks to the assignment below and keeps descriptions", () => {
    const source = [
      "# Database connection",
      "# used by every app",
      "# @required @sensitive",
      "DATABASE_URL=",
      "PLAIN=1",
      "# @type=port",
      "export PORT=3000 # inline",
    ].join("\n");
    expect(summary(source)).toEqual([
      '4:DATABASE_URL[required,sensitive] "Database connection\\nused by every app"',
      "5:PLAIN[]",
      "7:PORT[type]",
    ]);
    expect(parseDecoratorFile(source).errors).toEqual([]);
  });

  it("reads header decorators from detached blocks before the first item", () => {
    const file = parseDecoratorFile(
      "# Project settings\n# @defaultRequired @defaultSensitive=false\n# ---\n\n# @type=url\nA=\n",
    );
    expect(names(file.header)).toEqual(["defaultRequired", "defaultSensitive"]);
    expect(file.header[1]!.value).toBe(false);
    expect(summary("# @defaultRequired\n\nA=\n")).toEqual(["3:A[]"]);
    expect(names(parseDecoratorFile("# @defaultRequired\n#===\n# @optional\nA=\n").header)).toEqual(
      ["defaultRequired"],
    );
    expect(summary("# @required\nA=\n")).toEqual(["2:A[required]"]);
  });

  it("reports decorators that a blank line or divider separates from their key", () => {
    const file = parseDecoratorFile("A=1\n# @required\n\nB=\n# @type=url\n# ---\nC=\n# @x\n");
    expect(summary("A=1\n# @required\n\nB=\n")).toEqual(["1:A[]", "4:B[]"]);
    expect(file.errors.map(({ line, column }) => `${line}:${column}`)).toEqual([
      "2:1",
      "5:1",
      "8:1",
    ]);
    expect(file.errors[0]!.message).toMatch(/not attached to a key/);
  });

  it("reports a broken decorator line with its position and keeps the rest", () => {
    const file = parseDecoratorFile(
      "# Key\n# @required\n#   @type=string(minLength=5\nA=\n# @type=url\nB=\n",
    );
    expect(file.errors).toEqual([{ line: 3, column: 29, message: "unterminated call to string" }]);
    expect(
      summary("# Key\n# @required\n#   @type=string(minLength=5\nA=\n# @type=url\nB=\n"),
    ).toEqual(['4:A[required] "Key"', "6:B[type]"]);
  });

  it("keeps plain comments that mention decorators and commented-out items out of the way", () => {
    expect(summary("# see @required below\n# OLD=1\n# export OLDER=2\nA=\n")).toEqual([
      '4:A[] "see @required below"',
    ]);
  });

  it("skips multi-line values so their lines are not read as comments or keys", () => {
    const source = [
      'CERT="-----BEGIN',
      "# @required",
      'X=inside"',
      "KEY='a\\'",
      "# not yet closed",
      "b'",
      'JSON="""',
      "# @type=url",
      '"""',
      "TEXT=```",
      "Y=1",
      "```",
      'SAME="one line" # @required',
      'FENCED="""closed here"""',
      "# @required",
      "AFTER=1",
      "# @type=port",
      "PORT=1",
    ].join("\n");
    expect(summary(source)).toEqual([
      "1:CERT[]",
      "4:KEY[]",
      "7:JSON[]",
      "10:TEXT[]",
      "13:SAME[]",
      "14:FENCED[]",
      "16:AFTER[required]",
      "18:PORT[type]",
    ]);
  });

  it("resets a block on lines that are neither comments nor assignments", () => {
    expect(summary("# @required\nnot an assignment\nA=\n")).toEqual(["3:A[]"]);
  });

  it("keeps duplicate keys in order and accepts CRLF", () => {
    expect(summary("# @required\r\nA=1\r\n# @optional\r\nA=2\r\n")).toEqual([
      "2:A[required]",
      "4:A[optional]",
    ]);
  });

  it("handles empty input and comment-only files", () => {
    expect(parseDecoratorFile("")).toEqual({ header: [], items: [], errors: [] });
    expect(parseDecoratorFile("# @defaultRequired\n")).toMatchObject({ items: [], errors: [] });
  });
});
