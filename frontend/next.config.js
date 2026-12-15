/** @type {import('next').NextConfig} */
const path = require('path');

// Use empty string for local dev (NEXT_PUBLIC_BASE_PATH=""), otherwise default to production path
const basePath = process.env.NEXT_PUBLIC_BASE_PATH !== undefined
  ? process.env.NEXT_PUBLIC_BASE_PATH
  : "/us/missouri-income-tax-elimination";

const publicUrl = "https://www.policyengine.org/us/missouri-income-tax-elimination";
// Vercel forwards the original host, so the proxy and previews bypass these redirects.
const directVisit = [{
  type: "header",
  key: "x-forwarded-host",
  value: "missouri-income-tax-elimination\\.vercel\\.app",
}];

const nextConfig = {
  ...(basePath ? { basePath } : {}),
  async redirects() {
    return [
      // The host root is outside the base path.
      { source: "/", basePath: false, has: directVisit, destination: publicUrl, permanent: true },
      // Match the bare base path before the wildcard to avoid a trailing-slash hop.
      { source: "/", has: directVisit, destination: publicUrl, permanent: true },
      { source: "/:path*", has: directVisit, destination: `${publicUrl}/:path*`, permanent: true },
    ];
  },
  // Set the output file tracing root to this project's frontend directory
  // to avoid issues with lockfiles in parent directories
  outputFileTracingRoot: path.join(__dirname),
};

module.exports = nextConfig;
