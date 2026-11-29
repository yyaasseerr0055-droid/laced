import type { Metadata, Viewport } from "next";
import "./globals.css";
import { getT, pick } from "@/lib/i18n";
import Toast from "@/components/Toast";
import { PwaRegister } from "@/components/Pwa";

const splash = (w: number, h: number, dw: number, dh: number, r: number) => ({
  url: `/splash/${w}x${h}.png`,
  media: `(device-width: ${dw}px) and (device-height: ${dh}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)`,
});

export const metadata: Metadata = {
  title: { default: "Delivery OS", template: "%s · Delivery OS" },
  description: "Orders and couriers, simply managed.",
  applicationName: "Delivery OS",
  appleWebApp: {
    capable: true,
    title: "Delivery OS",
    statusBarStyle: "default",
    startupImage: [
      splash(1290, 2796, 430, 932, 3),
      splash(1179, 2556, 393, 852, 3),
      splash(1170, 2532, 390, 844, 3),
      splash(1125, 2436, 375, 812, 3),
      splash(828, 1792, 414, 896, 2),
      splash(750, 1334, 375, 667, 2),
      splash(1536, 2048, 768, 1024, 2),
      splash(1668, 2388, 834, 1194, 2),
    ],
  },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { lang, dir, t } = await getT();
  const toasts = { ...pick(lang, "ok_"), error: t("somethingWrong"), assign: t("somethingWrong"), save: t("somethingWrong"), status: t("somethingWrong") };
  return (
    <html lang={lang} dir={dir} className="h-full antialiased">
      <body className="min-h-full">
        {children}
        <Toast messages={toasts} />
        <PwaRegister />
      </body>
    </html>
  );
}
