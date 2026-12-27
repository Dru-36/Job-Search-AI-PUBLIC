import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Sidebar } from "./_shell/sidebar";
import { AppBar, TabBar } from "./_shell/tabbar";
import { appUrl } from "@/lib/app-url";
import { getSetupStatus, readOwnProfile } from "@/lib/profile-store";

// The shell reads the setup files on every request, so it must never be prerendered.
export const dynamic = "force-dynamic";

const NAME = "Job Search AI";
const DESCRIPTION = "Finds jobs that fit your master CV, scores them, tailors each application and tells you what needs you today.";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl()),
  title: { default: NAME, template: `%s | ${NAME}` },
  description: DESCRIPTION,
  applicationName: NAME,
  openGraph: { type: "website", siteName: NAME, title: NAME, description: DESCRIPTION, locale: "en_IN" },
  twitter: { card: "summary_large_image", title: NAME, description: DESCRIPTION },
  appleWebApp: { capable: true, title: "Job Search", statusBarStyle: "default" },
  formatDetection: { telephone: false, email: false, address: false },
  // Your own data: search engines must never list it, even if you put the app on a private address.
  robots: { index: false, follow: false, nocache: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover", // lets the phone layout use env(safe-area-inset-*)
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eff3f7" },
    { media: "(prefers-color-scheme: dark)", color: "#10141a" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Set by the Electron wrapper: hidden title bar, so leave room for the traffic lights.
  // "cached": never waits on the Claude CLI (it only counts the Claude step once a fresh result exists).
  const status = await getSetupStatus({ claude: "cached" });
  const required = status.steps.filter((s) => s.required);
  const setup = status.complete ? null : { done: required.filter((s) => s.done).length, total: required.length };
  const own = readOwnProfile();
  const owner = own.exists && "value" in own ? { name: own.value.name, headline: own.value.headline } : null;
  const desktop = process.env.JOB_DESKTOP === "1";
  return (
    <html lang="en" className={desktop ? "desktop" : undefined}>
      <body>
        <a href="#content" className="skip-link">Skip to content</a>
        <div className="shell">
          <Sidebar setup={setup} owner={owner} />
          <div className="main">
            <AppBar />
            <main id="content" className="content">{children}</main>
          </div>
        </div>
        <TabBar setup={setup} />
      </body>
    </html>
  );
}
