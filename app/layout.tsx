import type { Metadata, Viewport } from "next";
import { Figtree, Sora } from "next/font/google";
import { AppShell } from "../components/shell/AppShell.tsx";
import "./globals.css";
import "../components/styles/home.css";
import "../components/styles/workspace.css";
import "../components/styles/library.css";
import "../components/styles/pages.css";
import "../components/styles/onboarding.css";

// next/font descarga las fuentes al compilar y las sirve desde la propia app: funcionan sin conexión.
const display = Sora({ subsets: ["latin", "latin-ext"], weight: ["500", "600", "700"], variable: "--font-display", display: "swap" });
const text = Figtree({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], variable: "--font-text", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Nexusjutsu", template: "%s · Nexusjutsu" },
  description: "Estudio creativo de inteligencia artificial que funciona en tu propia computadora.",
  applicationName: "Nexusjutsu",
  icons: { icon: "/brand/nexusjutsu-mark.svg" },
};

export const viewport: Viewport = { themeColor: "#05070f", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${display.variable} ${text.variable}`}>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
