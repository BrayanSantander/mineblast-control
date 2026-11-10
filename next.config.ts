import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagen de contenedor mínima para Amazon ECS en Fargate (ver Dockerfile).
  output: "standalone",
  poweredByHeader: false,

  allowedDevOrigins: [
    "169.254.225.215",
  ],

  serverExternalPackages: [
    "@databricks/sql",
    "lz4-napi",
    "better-sqlite3",
    "pg",
  ],

  async headers() {
    return [
      {
        // El service worker siempre se revisa: así una versión nueva llega a las tablets.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
