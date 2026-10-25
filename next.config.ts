import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: "/org", destination: "/organization", permanent: true },
      { source: "/organisation", destination: "/organization", permanent: true },
      { source: "/org-portal", destination: "/organization", permanent: true },
      { source: "/organisation-portal", destination: "/organization", permanent: true },
      { source: "/organization-portal", destination: "/organization", permanent: true },
      { source: "/orgs", destination: "/organization", permanent: true },
      { source: "/organizations", destination: "/organization", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
        ],
      },
    ];
  },
  reactStrictMode: true,
  output: 'standalone',
  poweredByHeader: false,
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  experimental: {
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
};

export default nextConfig;
