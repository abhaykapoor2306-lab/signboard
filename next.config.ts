import type { NextConfig } from "next";

const appHeaders = [
  { key: "x-content-type-options", value: "nosniff" },
  { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
  { key: "x-frame-options", value: "SAMEORIGIN" },
  { key: "strict-transport-security", value: "max-age=31536000" },
  { key: "permissions-policy", value: "camera=(), microphone=(), geolocation=()" },
];

export default {
  poweredByHeader: false,
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  // Read from disk at run time, so serverless builds must carry them.
  outputFileTracingIncludes: { "/**": ["./drizzle/**", "./src/db/security.sql", "./public/fonts/**", "./demo/**", "./node_modules/@electric-sql/pglite/dist/*.{js,wasm,data}"] },
  // Published pages declare addresses with a trailing slash; redirecting them away would contradict that.
  skipTrailingSlashRedirect: true,
  headers: async () => [
    { source: "/((?!hosted|s/).*)", headers: appHeaders },
    // Preview frames have an opaque origin, so they need permission to load the fonts.
    { source: "/fonts/:file*", headers: [{ key: "access-control-allow-origin", value: "*" }, { key: "cache-control", value: "public, max-age=31536000, immutable" }] },
  ],
} satisfies NextConfig;
