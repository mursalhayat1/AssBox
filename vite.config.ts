import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import path from "path";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL;

  // Mirror the production /sb rewrite so local dev uses the same same-origin
  // path as the deployed app. See src/lib/supabase/client.ts.
  const proxy = supabaseUrl
    ? {
        "/sb": {
          target: supabaseUrl,
          changeOrigin: true,
          rewrite: (requestPath: string) => requestPath.replace(/^\/sb/, ""),
          ws: true,
        },
      }
    : undefined;

  // Dev-only bridge to the real serverless functions (scripts/dev-api.ts),
  // since `vercel dev` does not run on this Windows setup. Never part of a build.
  const apiDevPort = env.VITE_API_DEV_PORT || process.env.VITE_API_DEV_PORT || "3001";
  const devProxy = {
    ...proxy,
    "/api": {
      target: `http://127.0.0.1:${apiDevPort}`,
      changeOrigin: true,
    },
  };

  return {
    plugins: [
      react(),
      svgr({
        svgrOptions: {
          icon: true,
          exportType: "named",
          namedExport: "ReactComponent",
        },
      }),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
    },
    server: { proxy: devProxy },
    preview: { proxy },
  };
});
