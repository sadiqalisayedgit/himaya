import type { NextConfig } from "next";

// HIMAYA-FIXTURE: HARD-01 (no security headers anywhere)
const nextConfig: NextConfig = {
  // HIMAYA-FIXTURE: HARD-04 (production source maps are public)
  productionBrowserSourceMaps: true,
};

export default nextConfig;
