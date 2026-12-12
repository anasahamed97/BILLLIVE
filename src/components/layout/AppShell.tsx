"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ClipboardCheck,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  MessageSquareWarning,
  Receipt,
  Settings,
  ShieldCheck,
  Stethoscope,
  User,
  Users,
  Building2,
  ListChecks,
  Columns2,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { isDemoMode } from "@/lib/supabase/config";
import { cn } from "@/lib/utils";
import type { UserRole } from "@/lib/money";
import { Badge } from "@/components/ui/primitives";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_BY_ROLE: Record<UserRole, NavItem[]> = {
  patient: [
    { href: "/patient/dashboard", label: "Overview", icon: LayoutDashboard },
    { href: "/patient/bill", label: "Live Bill", icon: Receipt },
    { href: "/patient/queries", label: "Queries", icon: MessageSquareWarning },
    { href: "/patient/approvals", label: "Approvals", icon: ClipboardCheck },
    { href: "/patient/history", label: "History", icon: History },
    { href: "/patient/profile", label: "Profile", icon: User },
  ],
  staff: [
    { href: "/staff/dashboard", label: "Overview", icon: LayoutDashboard },
    { href: "/staff/patients", label: "Patients", icon: Users },
    { href: "/staff/billing", label: "Add Charge", icon: FileSpreadsheet },
    { href: "/staff/approvals", label: "Approvals", icon: ClipboardCheck },
    { href: "/staff/queries", label: "Queries", icon: MessageSquareWarning },
    { href: "/staff/history", label: "Audit Trail", icon: History },
    { href: "/demo", label: "Side-by-Side", icon: Columns2 },
  ],
  billing: [
    { href: "/billing/dashboard", label: "Billing Desk", icon: LayoutDashboard },
    { href: "/staff/patients", label: "Patients", icon: Users },
    { href: "/staff/billing", label: "Ledger & Reversals", icon: FileSpreadsheet },
    { href: "/staff/queries", label: "Dispute Inbox", icon: MessageSquareWarning },
    { href: "/staff/approvals", label: "Approvals", icon: ClipboardCheck },
    { href: "/staff/history", label: "Audit Trail", icon: History },
    { href: "/demo", label: "Side-by-Side", icon: Columns2 },
  ],
  admin: [
    { href: "/admin/dashboard", label: "System Overview", icon: LayoutDashboard },
    { href: "/admin/staff", label: "Staff & Roles", icon: Users },
    { href: "/admin/departments", label: "Departments", icon: Building2 },
    { href: "/admin/services", label: "Price Catalogue", icon: ListChecks },
    { href: "/admin/audit", label: "Audit Log", icon: ShieldCheck },
    { href: "/admin/settings", label: "Settings", icon: Settings },
    { href: "/staff/patients", label: "Patients", icon: Stethoscope },
    { href: "/demo", label: "Side-by-Side", icon: Columns2 },
  ],
};

const ROLE_LABELS: Record<UserRole, string> = {
  patient: "Patient Portal",
  staff: "Department Staff",
  billing: "Billing Desk",
  admin: "Administrator",
};

export function AppShell({
  role,
  userName,
  hospitalName,
  departmentName,
  isDemo = isDemoMode(),
  children,
}: {
  role: UserRole;
  userName: string;
  hospitalName?: string | null;
  departmentName?: string | null;
  isDemo?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const nav = NAV_BY_ROLE[role].filter((item) => isDemo || item.href !== "/demo");

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="no-print w-full lg:w-64 lg:min-h-screen border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col shrink-0">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between lg:block">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-md bg-teal-700 text-white flex items-center justify-center">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900">
                BillLive
              </div>
              <div className="text-[11px] text-slate-500 -mt-0.5">
                {ROLE_LABELS[role]}
              </div>
            </div>
          </Link>
          {isDemo && (
            <Badge variant="amber" className="lg:mt-3">
              DEMO — Synthetic Data
            </Badge>
          )}
        </div>

        <nav className="flex lg:flex-col gap-1 p-3 overflow-x-auto lg:overflow-visible flex-1">
          {nav.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href ||
              (item.href !== "/patient/dashboard" &&
                item.href !== "/staff/dashboard" &&
                item.href !== "/billing/dashboard" &&
                item.href !== "/admin/dashboard" &&
                pathname.startsWith(item.href + "/"));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap",
                  active
                    ? "bg-teal-50 text-teal-800"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", active ? "text-teal-700" : "text-slate-400")} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden lg:block p-4 border-t border-slate-100">
          <div className="text-xs font-semibold text-slate-900 truncate">
            {userName}
          </div>
          <div className="text-[11px] text-slate-500 truncate mt-0.5">
            {hospitalName || "Hospital"}
            {departmentName ? ` · ${departmentName}` : ""}
          </div>
          <button
            onClick={handleSignOut}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print h-14 border-b border-slate-200 bg-white px-4 lg:px-8 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-slate-500 truncate">
              {hospitalName || "BillLive Healthcare Finance"}
            </span>
            {departmentName && (
              <Badge variant="teal">{departmentName} Dept</Badge>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-xs font-medium text-slate-700">
              {userName}
            </span>
            <button
              onClick={handleSignOut}
              className="lg:hidden inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
