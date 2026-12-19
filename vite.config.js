import { defineConfig } from "vite";

export default defineConfig({
  base: "./", // relative URLs so GitHub Pages project sites (/repo/) work
  server: { port: 5173, strictPort: true },
  build: { outDir: "dist" },
});
