import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(webRoot, "package.json"));

function resolvePkgDir(name: string): string {
  for (const base of [
    path.join(webRoot, "node_modules"),
    path.join(webRoot, "../../node_modules"),
  ]) {
    const dir = path.join(base, name);
    if (existsSync(path.join(dir, "package.json"))) return dir;
  }
  return path.join(webRoot, "node_modules", name);
}

function reactPlugins() {
  try {
    require.resolve("react-refresh/package.json");
    require.resolve("@babel/core/lib/index.js");
    const react = require("@vitejs/plugin-react").default;
    return [react()];
  } catch (err) {
    console.warn(
      "[vite] Using esbuild JSX (Babel/React plugin unavailable):",
      err instanceof Error ? err.message : err,
    );
    return [];
  }
}

const useReactPlugin = reactPlugins().length > 0;

const extensionBuild = process.env.INBUILT_MEMORY_EXTENSION_BUILD === "1";

export default defineConfig({
  base: extensionBuild ? "/dashboard/" : "/",
  plugins: reactPlugins(),
  esbuild: useReactPlugin
    ? undefined
    : {
        jsx: "automatic",
      },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      react: resolvePkgDir("react"),
      "react-dom": resolvePkgDir("react-dom"),
      "lodash-es": resolvePkgDir("lodash-es"),
    },
  },
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-force-graph-2d",
      "lodash-es",
      "bezier-js",
    ],
    esbuildOptions: useReactPlugin
      ? undefined
      : {
          jsx: "automatic",
        },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:9478",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ""),
      },
    },
  },
});
