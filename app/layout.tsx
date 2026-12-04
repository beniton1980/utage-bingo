import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./party.css";
import "./self-use.css";
import "./tablet-host.css";
import "./host-settings.css";
import "./staff-devices.css";
import "./standalone-edge.css";

export const metadata: Metadata = {
  title: "宴のビンゴ｜みんなで、同じわくわくを。",
  description: "幹事はiPadで、参加者はスマホや紙で。みんなで楽しむ宴会ビンゴ。",
  robots: { index: false, follow: false },
  applicationName: "宴のビンゴ",
  appleWebApp: {
    capable: true,
    title: "宴のビンゴ",
    statusBarStyle: "default",
  },
  // Next.js emits the unprefixed capable tag; older iPadOS also needs Apple's tag.
  other: { "apple-mobile-web-app-capable": "yes" },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: [
      { url: "/icons/utage-bingo-180-v2.png", sizes: "180x180", type: "image/png" },
      { url: "/icons/utage-bingo-167-v2.png", sizes: "167x167", type: "image/png" },
      { url: "/icons/utage-bingo-152-v2.png", sizes: "152x152", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = { themeColor: "#153e33" };

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body className="antialiased"><div className="standalone-edge-strip" aria-hidden="true" />{children}</body>
    </html>
  );
}
