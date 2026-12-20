import { describe, expect, it } from "vite-plus/test";
import { printable } from "./printable.ts";

describe("printable", () => {
  it("keeps ordinary text, including non-Latin letters and emoji", () => {
    expect(printable("Connection string für die DB — 数据库 ✓ 🚀")).toBe(
      "Connection string für die DB — 数据库 ✓ 🚀",
    );
  });

  it("escapes terminal control sequences", () => {
    expect(printable("a\u001b[2Jb")).toBe("a\\u001b[2Jb");
    expect(printable("\u001b]52;c;Zm9v\u0007")).toBe("\\u001b]52;c;Zm9v\\u0007");
    expect(printable("x\u009b31m")).toBe("x\\u009b31m");
    expect(printable("tab\there\r\nnext\u007f")).toBe("tab\\u0009here\\u000d\\u000anext\\u007f");
  });

  it("escapes bidirectional overrides and line separators", () => {
    expect(printable("a\u202eb\u2066c\u2028d")).toBe("a\\u202eb\\u2066c\\u2028d");
  });
});
