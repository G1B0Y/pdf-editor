import { defineConfig, type Plugin } from "vitest/config";
import { fileURLToPath } from "node:url";

const legacy = (p: string) => fileURLToPath(new URL(`./node_modules/pdfjs-dist/legacy/build/${p}`, import.meta.url));

/** In Node, pdf.js runs from its legacy build, with its worker in the same thread. */
function pdfjsForNode(): Plugin {
  return {
    name: "pdfjs-for-node",
    enforce: "pre",
    resolveId(id) {
      if (id === "pdfjs-dist") return legacy("pdf.mjs");
      if (id.startsWith("pdfjs-dist/build/") && id.endsWith("?url")) return "\0pdfjs-url:" + id;
      return null;
    },
    load(id) {
      if (!id.startsWith("\0pdfjs-url:")) return null;
      const file = id.includes("worker") ? "pdf.worker.mjs" : "pdf.renderer.mjs";
      return `export default ${JSON.stringify(legacy(file))};`;
    },
  };
}

export default defineConfig({
  plugins: [pdfjsForNode()],
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    setupFiles: ["tests/unit/setup.ts"],
    testTimeout: 30_000,
  },
});
