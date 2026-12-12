import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // for the browser too: which Vercel deployment this build is (production, preview, or empty off Vercel), and
  // DEV_TOOLS=1 from .env.local for a local production build. the dev tools are on in development, on preview
  // deployments and with DEV_TOOLS=1, never on Vercel's production (lib/devClock.ts)
  env: {
    NEXT_PUBLIC_DEPLOY_ENV: process.env.VERCEL_ENV ?? "",
    NEXT_PUBLIC_DEV_TOOLS: process.env.VERCEL_ENV === "production" ? "" : (process.env.DEV_TOOLS ?? ""),
  },
  partialPrefetching: true,
  // the history moved onto the People tab; old links still land on it
  async redirects() {
    return [{ source: "/trips/:id/history", destination: "/trips/:id/people#history", permanent: false }];
  },
};

export default nextConfig;
