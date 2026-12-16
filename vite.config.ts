import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * The OCR engine and its Spanish model are served by Pliego itself, never by a CDN:
 * pages stay on this computer, and OCR keeps working offline once it was used.
 */
const OCR_FILES: Record<string, string> = {
  "ocr/worker.min.js": "node_modules/tesseract.js/dist/worker.min.js",
  "ocr/tesseract-core-lstm.wasm.js": "node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js",
  "ocr/tesseract-core-simd-lstm.wasm.js": "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  "ocr/tesseract-core-relaxedsimd-lstm.wasm.js": "node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js",
  "ocr/spa.traineddata.gz": "node_modules/@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz",
};

function ocrAssets(): Plugin {
  return {
    name: "pliego-ocr-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0].replace(/^\/+/, "");
        const file = OCR_FILES[path];
        if (!file) return next();
        res.setHeader("Content-Type", path.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(resolve(file)));
      });
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(OCR_FILES)) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(resolve(file)) });
      }
    },
  };
}

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

/**
 * Writes the service worker that lets Pliego open without a connection: it keeps a copy of
 * the app (not of your files), and a version number that changes whenever the app does.
 */
function serviceWorker(): Plugin {
  return {
    name: "pliego-service-worker",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const hash = createHash("sha256");
      const urls = new Set<string>(["./", "index.html"]);
      for (const [name, item] of Object.entries(bundle)) {
        if (name.endsWith(".map") || name.startsWith("ocr/")) continue;
        urls.add(name);
        hash.update(name);
        hash.update(item.type === "chunk" ? item.code : item.source);
      }
      const pub = resolve("public");
      for (const file of listFiles(pub)) {
        const name = relative(pub, file).split("\\").join("/");
        urls.add(name);
        hash.update(name);
        hash.update(readFileSync(file));
      }
      const template = readFileSync(resolve("src/sw-template.js"), "utf8");
      hash.update(template);
      const version = hash.digest("hex").slice(0, 12);
      const source = template.replace("__VERSION__", version).replace("__PRECACHE__", JSON.stringify([...urls], null, 1));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

// base "./" keeps the build working from any folder (GitHub Pages, a USB stick, Tauri).
export default defineConfig({
  base: "./",
  plugins: [react(), ocrAssets(), serviceWorker()],
});
