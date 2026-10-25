"use client";

import { DeveloperNavigation } from "@/components/developer/developer-navigation";
import { PremiumAnimatedBackground } from "@/components/ui/premium-animated-background";
import { Search, Menu, LayoutGrid, Users, ShieldCheck, BarChart3, Settings as SettingsIcon, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { RoutePrefetcher } from "@/components/navigation/route-prefetcher";
import Link from "next/link";
import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";

const developerRoutes = [
  "/developer",
  "/developer/users",
  "/developer/employees",
  "/developer/organizations",
  "/developer/customers",
  "/developer/approvals",
  "/developer/subscriptions",
  "/developer/features",
  "/developer/analytics",
  "/developer/settings",
  "/developer/whatsapp",
  "/developer/audit-logs",
  "/developer/errors",
  "/developer/api-keys",
  "/developer/ai",
  "/developer/intelligence",
  "/developer/secrets",
  "/developer/ocr",
  "/developer/jobs",
  "/developer/connector-installer",
  "/developer/storage",
  "/developer/health",
  "/developer/search",
  "/developer/announcements",
] as const;

export function DeveloperPortalClient({ children }: { children: React.ReactNode }) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const pathname = usePathname();

  // Close mobile menu on navigation
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  // Prevent body scroll when mobile menu is open
  useEffect(() => {
    if (isMobileMenuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [isMobileMenuOpen]);

  return (
    <>
      <RoutePrefetcher routes={developerRoutes} />
      <PremiumAnimatedBackground />
      <div className="relative flex min-h-[100dvh] text-foreground">
        
        {/* Desktop & Tablet Sidebar */}
        <div className="hidden md:block fixed inset-y-0 left-0 z-40">
          <DeveloperNavigation variant="sidebar" />
        </div>

        {/* Mobile Sidebar Overlay */}
        {isMobileMenuOpen && (
          <div 
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm md:hidden"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Mobile Sidebar Drawer */}
        <div 
          className={`fixed inset-y-0 left-0 z-50 w-72 transform bg-[#070a10] transition-transform duration-300 ease-out md:hidden ${
            isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"
          }`}
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div className="flex h-full flex-col">
            <div className="flex h-16 items-center justify-between px-5 border-b border-white/[0.06]">
              <span className="text-lg font-black tracking-[0.2em] text-accent-cyan">FLUXΛ</span>
              <button 
                onClick={() => setIsMobileMenuOpen(false)} 
                className="rounded-lg bg-white/[0.04] p-2 hover:bg-white/[0.08] transition-colors"
                aria-label="Close navigation"
              >
                <X className="size-5 text-muted-foreground" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <DeveloperNavigation variant="drawer" />
            </div>
          </div>
        </div>
        
        {/* Main Content Area */}
        <div className="flex-1 transition-all duration-300 md:pl-20 lg:pl-64 flex flex-col min-h-[100dvh]">
          
          {/* Header */}
          <header className="sticky top-0 z-30 flex h-14 md:h-16 items-center justify-between border-b border-white/[0.06] bg-background/90 px-4 md:px-6 backdrop-blur-lg">
            <div className="flex items-center gap-3 md:gap-6 flex-1">
              <div className="flex items-center gap-3 md:hidden">
                <button 
                  onClick={() => setIsMobileMenuOpen(true)}
                  className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2 hover:bg-white/[0.06] transition-colors"
                  aria-label="Open navigation menu"
                >
                  <Menu className="size-5 text-foreground" />
                </button>
                <span className="text-base font-black tracking-[0.15em] text-accent-cyan">FLUXΛ</span>
              </div>
              
              <div className="relative hidden max-w-md flex-1 md:block">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <input 
                  type="text" 
                  placeholder="Search anything..." 
                  aria-label="Search the developer portal"
                  className="h-10 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] pl-10 pr-4 text-sm outline-none focus:border-accent-cyan/40 focus:bg-white/[0.05] transition-all placeholder:text-muted-foreground"
                />
              </div>
            </div>

            <div className="flex items-center gap-2.5 md:gap-4">
              <NotificationBell portalType="developer" />
              
              <div className="flex items-center gap-2.5 pl-1.5">
                <p className="hidden text-right lg:block">
                  <span className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-tight">Welcome back,</span>
                  <span className="block text-xs font-bold text-foreground">Master Developer</span>
                </p>
                <div className="rounded-full border-2 border-accent-cyan/40 p-0.5 shadow-cyan">
                  <Avatar className="size-7 md:size-8" name="Master Developer" />
                </div>
              </div>
            </div>
          </header>

          <main className="flex-1 p-4 md:p-6 lg:p-8 pb-20 md:pb-6 lg:pb-8 overflow-x-hidden">
            <div className="mx-auto max-w-7xl">
              {children}
            </div>
          </main>

          {/* Bottom Nav for Mobile */}
          <nav className="fixed bottom-0 left-0 z-40 flex w-full border-t border-white/[0.06] bg-background/95 px-3 py-2.5 backdrop-blur-lg md:hidden" aria-label="Quick navigation">
            <div className="flex w-full items-center justify-between">
              <Link href="/developer" className={`flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center ${pathname === '/developer' ? 'text-accent-cyan' : 'text-muted-foreground'}`}>
                <LayoutGrid className="size-5" />
                <span className="text-[9px] font-bold uppercase">Home</span>
              </Link>
              <Link href="/developer/users" className={`flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center ${pathname?.startsWith('/developer/users') ? 'text-accent-cyan' : 'text-muted-foreground'}`}>
                <Users className="size-5" />
                <span className="text-[9px] font-bold uppercase">Users</span>
              </Link>
              <Link href="/developer/organizations" className={`flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center ${pathname?.startsWith('/developer/organizations') ? 'text-accent-cyan' : 'text-muted-foreground'}`}>
                <ShieldCheck className="size-5" />
                <span className="text-[9px] font-bold uppercase">Orgs</span>
              </Link>
              <Link href="/developer/analytics" className={`flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center ${pathname?.startsWith('/developer/analytics') ? 'text-accent-cyan' : 'text-muted-foreground'}`}>
                <BarChart3 className="size-5" />
                <span className="text-[9px] font-bold uppercase">Stats</span>
              </Link>
              <Link href="/developer/settings" className={`flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] justify-center ${pathname?.startsWith('/developer/settings') ? 'text-accent-cyan' : 'text-muted-foreground'}`}>
                <SettingsIcon className="size-5" />
                <span className="text-[9px] font-bold uppercase">Config</span>
              </Link>
            </div>
          </nav>

          {/* Footer */}
          <footer className="border-t border-white/[0.04] p-6 text-center pb-20 md:pb-6">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              © 2026 <span className="text-foreground">FLUXA</span>. All rights reserved.
            </p>
          </footer>
        </div>
      </div>
    </>
  );
}
