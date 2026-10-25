"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { developerLogoutAction } from "@/services/auth/actions";
import {
  BarChart3,
  Building2,
  Search,
  Settings,
  ShieldCheck,
  UsersRound,
  Activity,
  Database,
  KeyRound,
  Megaphone,
  BriefcaseBusiness,
  LayoutGrid,
  Users,
  ShieldAlert,
  Cpu,
  Brain,
  ScanText,
  Workflow,
  HardDrive,
  HeartPulse,
  Bell,
  Printer,
  FileText,
  AlertTriangle,
  LogOut,
  MessageCircle,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";

const items = [
  { label: "Dashboard", href: "/developer", icon: LayoutGrid },
  { label: "Users", href: "/developer/users", icon: Users },
  { label: "Employees", href: "/developer/employees", icon: ShieldCheck },
  { label: "Organizations", href: "/developer/organizations", icon: Building2 },
  { label: "Customers", href: "/developer/customers", icon: UsersRound },
  { label: "Approvals", href: "/developer/approvals", icon: BriefcaseBusiness },
  { label: "Subscriptions", href: "/developer/subscriptions", icon: FileText },
  { label: "Features", href: "/developer/features", icon: Cpu },
  { label: "Analytics", href: "/developer/analytics", icon: BarChart3 },
  { label: "Settings", href: "/developer/settings", icon: Settings },
  { label: "WhatsApp", href: "/developer/whatsapp", icon: MessageCircle },
  { label: "Audit", href: "/developer/audit-logs", icon: ShieldCheck },
  { label: "Errors", href: "/developer/errors", icon: AlertTriangle },
  { label: "API Keys", href: "/developer/api-keys", icon: KeyRound },
  { label: "AI", href: "/developer/ai", icon: Brain },
  { label: "AI Ops", href: "/developer/intelligence", icon: Workflow },
  { label: "Secrets", href: "/developer/secrets", icon: KeyRound },
  { label: "OCR", href: "/developer/ocr", icon: ScanText },
  { label: "Jobs", href: "/developer/jobs", icon: Printer },
  { label: "Connector", href: "/developer/connector-installer", icon: HardDrive },
  { label: "Storage", href: "/developer/storage", icon: HardDrive },
  { label: "Health", href: "/developer/health", icon: HeartPulse },
  { label: "Search", href: "/developer/search", icon: Search },
  { label: "Announcements", href: "/developer/announcements", icon: Megaphone },
] as const;

interface DeveloperNavigationProps {
  variant?: "sidebar" | "drawer";
}

export function DeveloperNavigation({ variant = "sidebar" }: DeveloperNavigationProps) {
  const pathname = usePathname();
  const isDrawer = variant === "drawer";

  const labelClass = isDrawer ? "block truncate" : "hidden lg:block truncate";
  const justifyClass = isDrawer ? "justify-start" : "justify-center lg:justify-start";
  const sidebarWidth = isDrawer ? "w-full" : "w-full md:w-20 lg:w-64";

  return (
    <aside className={`flex h-full flex-col bg-[#070a10] ${sidebarWidth} md:border-r md:border-white/[0.06] transition-all duration-300`}>
      {/* Branding */}
      {!isDrawer && (
        <div className="hidden md:flex h-16 items-center justify-center lg:justify-start lg:px-6 border-b border-white/[0.04]">
          <div className="flex items-center gap-3">
            <div className="flex flex-col items-center lg:items-start">
              <span className="text-lg lg:text-xl font-black tracking-[0.2em] text-accent-cyan leading-none">
                <span className="lg:hidden">FΛ</span>
                <span className="hidden lg:inline">FLUXΛ</span>
              </span>
              <p className="hidden lg:block mt-0.5 text-[8px] font-bold tracking-[0.3em] text-muted-foreground uppercase">Master Portal</p>
            </div>
          </div>
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 custom-scrollbar" aria-label="Developer portal navigation">
        <div className="space-y-0.5">
          {items.map((item) => {
            const isActive = pathname ? (item.href === "/developer" ? pathname === item.href : pathname.startsWith(item.href)) : false;
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`group flex items-center ${justifyClass} gap-3 rounded-xl p-2.5 ${isDrawer ? "px-3" : "lg:px-3"} text-[11px] font-semibold uppercase tracking-wider transition-all duration-200 relative ${
                  isActive
                    ? "bg-accent-cyan/10 text-accent-cyan"
                    : "text-muted-foreground hover:bg-white/[0.04] hover:text-foreground"
                }`}
                title={item.label}
              >
                <Icon className={`size-[18px] ${isDrawer ? "" : "lg:size-4"} shrink-0 transition-transform duration-200 group-hover:scale-105 ${isActive ? "text-accent-cyan" : ""}`} />
                <span className={labelClass}>{item.label}</span>
                {isActive && (
                  <div className={`absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-r-full bg-accent-cyan shadow-cyan ${isDrawer ? "" : "lg:relative lg:left-auto lg:top-auto lg:translate-y-0 lg:ml-auto lg:h-1.5 lg:w-1.5 lg:rounded-full"}`} />
                )}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Profile Section */}
      <div className="border-t border-white/[0.06] p-3 bg-[#060810] space-y-2.5">
        <div className={`flex items-center ${justifyClass} gap-3`}>
          <Avatar className="size-8 border border-white/[0.08] shrink-0" name="Master Developer" />
          <div className={isDrawer ? "flex-1 overflow-hidden" : "hidden lg:block flex-1 overflow-hidden"}>
            <p className="truncate text-[11px] font-bold text-foreground">Master Developer</p>
            <p className="text-[10px] text-accent-cyan font-semibold uppercase tracking-tight">Super Admin</p>
          </div>
        </div>
        <form action={developerLogoutAction} className="w-full">
          <button
            type="submit"
            title="Exit Developer Session"
            className={`flex w-full items-center ${justifyClass} gap-2 rounded-lg bg-danger/10 hover:bg-danger/15 border border-danger/15 p-2 text-[10px] font-bold uppercase tracking-widest text-danger transition-all duration-200 cursor-pointer`}
          >
            <LogOut className={`size-4 ${isDrawer ? "" : "lg:size-3.5"} shrink-0`} />
            <span className={labelClass}>Exit</span>
          </button>
        </form>
      </div>
    </aside>
  );
}
