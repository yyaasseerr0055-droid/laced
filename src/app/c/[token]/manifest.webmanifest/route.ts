// Each courier installs the app from their own link, so the installed app opens that link.
export async function GET(_req: Request, ctx: RouteContext<"/c/[token]/manifest.webmanifest">) {
  const { token } = await ctx.params;
  if (!/^[0-9a-f]{20,80}$/.test(token)) return new Response("not found", { status: 404 });
  const body = {
    id: `/c/${token}`,
    name: "Delivery OS · Courier",
    short_name: "Courier",
    description: "Your deliveries",
    start_url: `/c/${token}`,
    scope: `/c/${token}`,
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/manifest+json", "cache-control": "no-store" },
  });
}
