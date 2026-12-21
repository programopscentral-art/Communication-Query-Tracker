import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Assets student lists (0076) are sent to a server action as JSON: up to 5,000 students (worst case ~2 MB at the
  // field limits; a typical list is ~0.3 MB). Default limit is 1 MB; Vercel's request limit is 4.5 MB.
  experimental: {
    serverActions: { bodySizeLimit: "3mb" },
  },
  // WhatsApp is hidden (reminders are moving to Teams). The page and its code are kept;
  // remove this redirect (and re-add the menu item in admin/layout.tsx) to bring it back.
  async redirects() {
    return [{ source: "/admin/whatsapp", destination: "/admin", permanent: false }];
  },
};

export default nextConfig;
