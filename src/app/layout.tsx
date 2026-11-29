import type { Metadata, Viewport } from "next";
import "./globals.css";
import { getT } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "Laced · Delivery",
  description: "Orders and couriers for Laced",
  applicationName: "Laced Delivery",
  appleWebApp: { capable: true, title: "Laced", statusBarStyle: "default" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { lang, dir } = await getT();
  return (
    <html lang={lang} dir={dir} className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
