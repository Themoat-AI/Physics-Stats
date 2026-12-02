import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" makes the build work on GitHub Pages, Netlify, Vercel or any
// static host, in the site root or a sub-folder.
export default defineConfig({
  base: "./",
  plugins: [react()],
  test: { environment: "node" },
});
