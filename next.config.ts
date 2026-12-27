import type { NextConfig } from "next";

/**
 * Extra hostnames the app may be opened under, e.g. your Mac's private Tailscale name
 * (REMOTE_HOSTS=my-mac.tail1234.ts.net in .env.local; comma-separated for several).
 * The app still listens on 127.0.0.1 only: a private proxy such as `tailscale serve` forwards to it.
 * Without this, buttons pressed from another device can be refused when the proxy doesn't pass its own hostname on.
 */
export function remoteHosts(value = process.env.REMOTE_HOSTS): string[] {
  return (value ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter(Boolean);
}

const nextConfig: NextConfig = {
  // The app is local-first: it binds to your machine and stores data in ./data.
  poweredByHeader: false,
  // No other page may show the app in a frame and trick you into clicking its buttons.
  headers: async () => [
    { source: "/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "X-Frame-Options", value: "DENY" }] },
  ],
  // The Mac app (desktop/) bundles a self-contained server; only its build sets this, so `next start` is unaffected.
  // It builds into its own folder so it never touches a running `next dev`.
  ...(process.env.JOB_DESKTOP_BUILD === "1" ? { output: "standalone" as const, distDir: ".next-desktop" } : {}),
  experimental: {
    serverActions: {
      // Sponsor registers uploaded on /sources can be a few MB (the IND register as a saved web page).
      bodySizeLimit: "20mb",
      allowedOrigins: remoteHosts(),
    },
  },
};

export default nextConfig;
