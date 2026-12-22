"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, LayoutDashboard, Lock, Plus, Send } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: BookOpen },
  { href: "/request-service", label: "Request service", icon: Send },
  { href: "/dashboard", label: "Provider dashboard", icon: LayoutDashboard, badge: "8" },
  { href: "/test-tools", label: "Test tools", icon: Lock },
];

export function Navbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 bg-[#f6f8fa] border-b border-[#d0d7de]">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
        {/* Top GitHub-style identity bar */}
        <div className="h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0969da] rounded-md"
              aria-label="Prowider home"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/prowider-logo.jpg"
                alt="Prowider logo"
                width={30}
                height={30}
                className="h-[30px] w-[30px] rounded-md border border-[#d0d7de] bg-white object-cover"
              />
            </Link>

            <div className="flex items-center gap-1.5 min-w-0 text-[15px] leading-none">
              <Link
                href="/"
                className="text-[#0969da] hover:underline font-normal truncate"
              >
                prowider
              </Link>
              <span className="text-[#656d76] select-none">/</span>
              <Link
                href="/"
                className="text-[#1f2328] hover:underline font-semibold truncate"
              >
                lead-router
              </Link>
              <span className="hidden sm:inline-flex items-center rounded-full border border-[#d0d7de] px-2 py-0.5 text-[11px] font-medium text-[#656d76] ml-1">
                PostgreSQL
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/request-service"
              className="btn-primary text-xs py-1 px-2.5 sm:px-3"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New enquiry</span>
              <span className="sm:hidden">New</span>
            </Link>
          </div>
        </div>

        {/* GitHub-style underline navigation tabs (adapted from 21st.dev tabs-roving-focus) */}
        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-1 overflow-x-auto -mb-px"
        >
          {NAV_ITEMS.map(({ href, label, icon: Icon, badge }) => {
            const active =
              href === "/" ? pathname === "/" : pathname?.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[13px] whitespace-nowrap border-b-2 transition-colors rounded-t-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0969da] ${
                  active
                    ? "border-[#fd8c73] text-[#1f2328] font-semibold"
                    : "border-transparent text-[#656d76] hover:text-[#1f2328] hover:bg-[#eff1f3]/70 font-normal"
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${active ? "text-[#1f2328]" : "text-[#656d76]"}`}
                  aria-hidden="true"
                />
                <span>{label}</span>
                {badge && (
                  <span className="ml-0.5 rounded-full bg-[#afb8c1]/25 px-1.5 py-0.5 text-[11px] font-medium font-mono leading-none text-[#1f2328] tabular-nums">
                    {badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
