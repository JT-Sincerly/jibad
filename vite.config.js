import { defineConfig } from "vite";
import { resolve } from "path";
import { readdirSync } from "fs";

const rootFiles = readdirSync(process.cwd());

const htmlPages = Object.fromEntries(
  rootFiles
    .filter(file => file.endsWith(".html"))
    .map(file => [
      file.replace(/\.html$/i, ""),
      resolve(process.cwd(), file)
    ])
);

export default defineConfig({
  build: {
    rollupOptions: {
      input: htmlPages
    }
  }
});
