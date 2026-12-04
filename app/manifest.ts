import type { MetadataRoute } from "next";

// Lets volunteers add AidLedger to the home screen on Android (HK-23).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "AidLedger",
    short_name: "AidLedger",
    description: "Beneficiary registry and QR-based aid distribution",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#14508a",
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}
