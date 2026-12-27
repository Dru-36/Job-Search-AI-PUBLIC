import type { MetadataRoute } from "next";

/** Lets you add the app to a phone's home screen. Colours match --bg in globals.css (light). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Job Search AI",
    short_name: "Job Search",
    description: "Your job search in one place.",
    start_url: "/today",
    display: "standalone",
    background_color: "#eff3f7",
    theme_color: "#eff3f7",
    icons: [{ src: "/icon.png", sizes: "512x512", type: "image/png" }],
  };
}
