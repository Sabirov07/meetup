import type { MetadataRoute } from "next";
import { DEFAULT_THEME, themeColor } from "@/shared/theme";

/**
 * Lets the product be added to a phone's home screen and opened like an app:
 * its own icon, no browser chrome, and a splash in the canvas colour rather
 * than a white flash.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Meetup",
    short_name: "Meetup",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: themeColor[DEFAULT_THEME],
    theme_color: themeColor[DEFAULT_THEME],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
