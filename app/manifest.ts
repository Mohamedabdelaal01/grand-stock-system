import type { MetadataRoute } from "next";
import { company } from "@/config/company";

/** DECISIONS 94: lets the system be added to the home screen (needed for phone notifications on iPhone). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: `${company.nameAr} — المخزون والمصنع`,
    short_name: "جراند",
    description: "سيستم المخزون والعقود وطلبات التصنيع",
    lang: "ar",
    dir: "rtl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#FAF7F2",
    theme_color: "#FAF7F2",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
