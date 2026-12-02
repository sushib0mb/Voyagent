import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // the history moved onto the People tab; old links still land on it
  async redirects() {
    return [{ source: "/trips/:id/history", destination: "/trips/:id/people#history", permanent: false }];
  },
};

export default nextConfig;
