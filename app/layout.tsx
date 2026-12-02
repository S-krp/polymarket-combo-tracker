import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Combo Tracker — Polymarket",
  description: "Track Polymarket combos, live scores, cash-outs, and lifetime P&L. Public data only.",
};
export const viewport: Viewport = { themeColor: "#09111b", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
