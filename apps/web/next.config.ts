import path from "node:path";
import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";
// Photos come from a private S3 link and map tiles from OpenStreetMap or Amazon Location. The local API is allowed only on your own computer.
const local = process.env.API_URL ? "" : " http://127.0.0.1:4000 http://localhost:4000";
const csp = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${local}`, `connect-src 'self' https:${local}${dev ? " ws:" : ""}`, "font-src 'self' https:", "worker-src 'self' blob:",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

const config: NextConfig = {
  transpilePackages: ["@homefinder/core"],
  turbopack: { root: path.join(__dirname, "../..") },
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1"],
  headers: async () => [{ source: "/:path*", headers: [
    { key: "Content-Security-Policy", value: csp }, { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ] }],
};
export default config;
