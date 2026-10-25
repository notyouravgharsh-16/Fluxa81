import type { Metadata, Viewport } from "next";
import { Outfit, JetBrains_Mono } from "next/font/google";
import { AppProviders } from "@/providers/app-providers";
import { RootBackground } from "@/layouts/root-background";
import "@/styles/globals.css";

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "FLUXA8", template: "%s | FLUXA8" },
  description: "Enterprise multi-tenant print management SaaS platform.",
  applicationName: "FLUXA8",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#07090d" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`dark ${outfit.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body className="bg-background text-foreground min-h-[100dvh] antialiased font-sans">
        <AppProviders>
          <RootBackground />
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
