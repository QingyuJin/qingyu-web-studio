import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.QINGYU_NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@qingyu/auth", "@qingyu/config", "@qingyu/ui"],
  async headers() {
    const contentSecurityPolicy = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "upgrade-insecure-requests",
    ].join("; ");
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    }, {
      source: "/works/bookcrm/login",
      headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy.replace("connect-src 'self'", "connect-src 'self' https://*.supabase.co") }],
    }, {
      source: "/works/quoteflow/app/login",
      headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy.replace("connect-src 'self'", "connect-src 'self' https://*.supabase.co") }],
    }];
  },
};

export default nextConfig;
