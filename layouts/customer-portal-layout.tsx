"use client";

import { useMemo, useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { RoutePrefetcher } from "@/components/navigation/route-prefetcher";

const customerRoutes = [
  "/customer",
] as const;

interface CustomerPortalLayoutProps {
  children: React.ReactNode;
  userEmail?: string;
}

export function CustomerPortalLayout({ children, userEmail = "fluxa1409@gmail.com" }: CustomerPortalLayoutProps) {
  const pathname = usePathname() || "";
  const router = useRouter();

  return (
    <div className="min-h-screen bg-[#050508] text-white flex items-center justify-center p-0 md:p-6 select-none relative overflow-x-hidden font-sans">
      <RoutePrefetcher routes={customerRoutes} />
      {/* Background radial neon decorative glows matching the image */}
      <div className="absolute top-1/4 left-1/4 -translate-x-1/2 -translate-y-1/2 w-96 h-96 rounded-full bg-accent-cyan/5 blur-[120px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 translate-x-1/2 translate-y-1/2 w-96 h-96 rounded-full bg-accent-magenta/5 blur-[120px] pointer-events-none" />

      {/* Styled Responsive Device Shell */}
      <div className="w-full max-w-md md:h-[880px] h-screen md:rounded-[40px] md:border md:border-white/10 bg-black flex flex-col relative overflow-hidden shadow-2xl shadow-accent-cyan/10">
        
        {/* TOP STATUS HEADER BAR (FLUXA BRAND & TOP NAV) */}
        <header className="px-5 pt-6 pb-4 bg-black/60 backdrop-blur-md flex items-center justify-center z-40 border-b border-white/5 sticky top-0">
          {/* Logo */}
          <Link href="/customer" prefetch={true} className="flex items-center gap-1.5 focus:outline-none">
            <span className="text-[22px] font-black tracking-[0.12em] text-accent-cyan font-sans filter drop-shadow-[0_0_12px_rgba(6,182,212,0.35)]">
              FLUXA
            </span>
          </Link>
        </header>

        {/* INNER SCROLL CONTAINER */}
        <main className="flex-1 overflow-y-auto px-4 py-5 pb-8 space-y-6 scrollbar-none scroll-smooth">
          {children}
        </main>

      </div>

      {/* Styled Injectable CSS for Custom Components */}
      <style jsx global>{`
        /* Custom scrollbar hiding */
        .scrollbar-none::-webkit-scrollbar {
          display: none;
        }
        .scrollbar-none {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        
        /* Glow animations matching the mock-up */
        .shadow-neon-cyan {
          box-shadow: 0 0 15px rgba(6, 182, 212, 0.35);
        }
        .shadow-neon-magenta {
          box-shadow: 0 0 15px rgba(217, 70, 239, 0.35);
        }
      `}</style>
    </div>
  );
}
