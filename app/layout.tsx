import type { Metadata, Viewport } from "next";
import { Tajawal, IBM_Plex_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { company } from "@/config/company";
import "./globals.css";

const tajawal = Tajawal({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
  variable: "--font-tajawal",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: `${company.nameAr} — المخزون والمصنع`, template: `%s — ${company.nameAr}` },
  description: "سيستم المخزون والعقود وطلبات التصنيع",
  icons: { icon: "/brand/icon-192.png", apple: "/brand/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "جراند", statusBarStyle: "default" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#FAF7F2",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" className={`${tajawal.variable} ${plexMono.variable}`}>
      <body className="bg-cream text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
