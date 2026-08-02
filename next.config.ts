import type { NextConfig } from "next";

const isDevelopment = process.env.NODE_ENV !== "production";

/**
 * `script-src` nie jest tu ścisłe i nie udaje, że jest.
 *
 * `'unsafe-inline'` wymusza App Router, który wstrzykuje payload RSC w tagach
 * `<script>` bez nonce. Nonce wymagałby middleware na każdym żądaniu.
 * `'unsafe-eval'` wymaga pdf.js kompilujący programy fontów przez `new Function`
 * przy renderowaniu podglądu faktury.
 *
 * Realną wartość dają tu pozostałe dyrektywy: `frame-ancestors` (clickjacking),
 * `object-src`, `base-uri` oraz `form-action`, które odcinają wyprowadzenie
 * danych na obcy host nawet przy udanym wstrzyknięciu skryptu.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // pdf.js ładuje worker z tej samej domeny, z fallbackiem na blob.
  "worker-src 'self' blob:",
  isDevelopment ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Duplikat frame-ancestors dla klientów bez obsługi CSP poziomu 2.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["node-cron", "pdfjs-dist", "@napi-rs/canvas"],
  outputFileTracingIncludes: {
    "/api/upload/extract": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
  },
  devIndicators: false,
  turbopack: {
    root: process.cwd(),
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
