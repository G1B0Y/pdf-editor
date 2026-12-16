import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps the build working from any folder (GitHub Pages, a USB stick, Tauri).
export default defineConfig({
  base: "./",
  plugins: [react()],
});
