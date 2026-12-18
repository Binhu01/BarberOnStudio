import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [{
      source: "/Barber-On-Painel.url",
      headers: [{
        key: "Content-Disposition",
        value: 'attachment; filename="Barber-On-Painel.url"',
      }],
    }];
  },
  typescript: {
    tsconfigPath: "tsconfig.build.json",
  },
  // cacheComponents disabled — incompatible with redirect() in server components
  // that also use Supabase (which calls Date.now() internally). Re-enable when
  // all dashboard routes are migrated to use cache/private patterns.
  // cacheComponents: true,
  // partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
