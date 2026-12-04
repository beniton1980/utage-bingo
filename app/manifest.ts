import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "宴のビンゴ",
    short_name: "宴のビンゴ",
    description: "タブレット1台で、抽選と司会を切り替えて進行できます。",
    lang: "ja",
    start_url: "/operate",
    // Keep registration, administration, and game screens inside the same app.
    scope: "/",
    display: "standalone",
    background_color: "#faf8f1",
    theme_color: "#153e33",
    icons: [
      { src: "/icons/utage-bingo-192-v2.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/utage-bingo-512-v2.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/utage-bingo-maskable-512-v2.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
