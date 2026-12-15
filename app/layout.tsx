import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono, Noto_Sans_Arabic } from "next/font/google";
import "./globals.css";
import { ServiceWorker } from "./service-worker";
import { AppNav } from "./app-nav";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Arabic names (Figma: Noto Sans Arabic).
const notoArabic = Noto_Sans_Arabic({
  variable: "--font-noto-arabic",
  subsets: ["arabic"],
});

export const metadata: Metadata = {
  title: "AidLedger",
  description: "Beneficiary registry and QR-based aid distribution",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${notoArabic.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col has-[[data-bottom-nav]]:pb-20 md:flex-row md:has-[[data-bottom-nav]]:pb-0">
        <Suspense fallback={null}>
          <AppNav />
        </Suspense>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
