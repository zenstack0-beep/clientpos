import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ['mongodb'],
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() }
};

export default nextConfig;
