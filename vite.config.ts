import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      index: "src/index.ts",
      envmng: "src/envmng.ts",
      runtime: "src/runtime/index.ts",
      "runtime-node": "src/runtime/node.ts",
    },
    dts: true,
    format: ["esm"],
    sourcemap: true,
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
