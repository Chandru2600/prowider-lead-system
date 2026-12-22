import Link from "next/link";
import { LeadStatus, NotificationStatus } from "@prisma/client";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Database,
  GitBranch,
  Lock,
  Radio,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

async function loadLiveStats() {
  try {
    const [
      totalLeads,
      allocatedLeads,
      pendingLeads,
      failedNotifications,
      providers,
      services,
    ] = await Promise.all([
      prisma.lead.count(),
      prisma.lead.count({ where: { status: LeadStatus.ALLOCATED } }),
      prisma.lead.count({ where: { status: LeadStatus.PENDING_ALLOCATION } }),
      prisma.notification.count({ where: { status: NotificationStatus.FAILED } }),
      prisma.provider.findMany({
        orderBy: { code: "asc" },
        select: { active: true, monthlyQuota: true, leadsReceived: true },
      }),
      prisma.service.findMany({
        orderBy: { code: "asc" },
        include: {
          providerServices: {
            include: { provider: { select: { code: true, name: true } } },
          },
          allocationCursor: {
            select: { lastIndex: true, poolProviderCodes: true },
          },
        },
      }),
    ]);

    const totalRemainingQuota = providers.reduce(
      (sum, p) => sum + Math.max(0, p.monthlyQuota - p.leadsReceived),
      0
    );

    return {
      dbConnected: true,
      totalLeads,
      allocatedLeads,
      pendingLeads,
      failedNotifications,
      activeProviders: providers.filter((p) => p.active).length,
      totalProviders: providers.length,
      totalRemainingQuota,
      services: services.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        mandatory: s.providerServices
          .filter((ps) => ps.isMandatory)
          .map((ps) => ps.provider.name)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        optional: s.providerServices
          .filter((ps) => !ps.isMandatory)
          .map((ps) => ps.provider.name)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        lastIndex: s.allocationCursor?.lastIndex ?? -1,
      })),
    };
  } catch {
    return {
      dbConnected: false,
      totalLeads: 0,
      allocatedLeads: 0,
      pendingLeads: 0,
      failedNotifications: 0,
      activeProviders: 0,
      totalProviders: 8,
      totalRemainingQuota: 0,
      services: [],
    };
  }
}

const API_ENDPOINTS = [
  { method: "POST", path: "/api/leads", desc: "Validate, deduplicate, and distribute enquiry" },
  { method: "GET", path: "/api/dashboard", desc: "Paginated leads across all 8 providers" },
  { method: "GET", path: "/api/events", desc: "SSE stream with PostgreSQL version cursor" },
  { method: "POST", path: "/api/subscribe", desc: "Create pending subscription payment record" },
  { method: "POST", path: "/api/webhook/payment-success", desc: "HMAC-verified quota reset (idempotent)" },
  { method: "POST", path: "/api/webhook/payment-failure", desc: "HMAC-verified failure audit without activation" },
];

export default async function HomePage() {
  const stats = await loadLiveStats();

  const metrics = [
    { label: "Enquiries", value: stats.totalLeads, tone: "text-[#1f2328]" },
    { label: "Allocated", value: stats.allocatedLeads, tone: "text-[#1a7f37]" },
    { label: "Pending", value: stats.pendingLeads, tone: stats.pendingLeads > 0 ? "text-[#9a6700]" : "text-[#1f2328]" },
    { label: "Providers", value: `${stats.activeProviders}/${stats.totalProviders}`, tone: "text-[#1f2328]" },
    { label: "Quota left", value: stats.totalRemainingQuota, tone: "text-[#0969da]" },
    {
      label: "Failed mail",
      value: stats.failedNotifications,
      tone: stats.failedNotifications > 0 ? "text-[#cf222e]" : "text-[#1f2328]",
    },
  ];

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_300px] gap-6 items-start">
      {/* Main repository-style column */}
      <div className="space-y-5 min-w-0">
        {/* Compact toolbar + status strip */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#d0d7de] bg-[#f6f8fa] px-2.5 py-1 text-xs font-medium text-[#24292f]">
              <GitBranch className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
              main
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border ${
                stats.dbConnected
                  ? "bg-[#dafbe1] text-[#1a7f37] border-[#aceebb]"
                  : "bg-[#ffebe9] text-[#cf222e] border-[#ffcecb]"
              }`}
            >
              {stats.dbConnected ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <XCircle className="h-3 w-3" aria-hidden="true" />
              )}
              {stats.dbConnected ? "PostgreSQL connected" : "Database disconnected"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link href="/dashboard" className="btn-secondary">
              Dashboard
            </Link>
            <Link href="/request-service" className="btn-primary">
              New enquiry
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Hairline-divided metrics bar (replaces floating AI stat cards) */}
        <div className="gh-box overflow-hidden">
          <div className="grid grid-cols-3 sm:grid-cols-6 divide-x divide-y sm:divide-y-0 divide-[#d8dee4]">
            {metrics.map((m) => (
              <div key={m.label} className="px-4 py-3">
                <div className="text-[11px] font-medium text-[#656d76]">{m.label}</div>
                <div className={`mt-0.5 text-lg font-semibold font-mono tabular-nums ${m.tone}`}>
                  {m.value}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Allocation Rules Box (adapted from 21st Data Table 04 hairline rows) */}
        <section className="gh-box overflow-hidden">
          <div className="gh-box-header flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#1f2328]">
              <Database className="h-4 w-4 text-[#656d76]" aria-hidden="true" />
              Allocation rules
            </div>
            <span className="text-xs font-mono text-[#656d76]">
              3 providers / lead · quota cap 10
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-[#d8dee4] text-xs font-medium text-[#656d76]">
                  <th className="py-2.5 pl-4 pr-3 font-medium">Service</th>
                  <th className="py-2.5 px-3 font-medium">Mandatory</th>
                  <th className="py-2.5 px-3 font-medium">Rotation pool</th>
                  <th className="py-2.5 px-3 font-medium text-right">Cursor</th>
                  <th className="py-2.5 pl-3 pr-4 font-medium">Fallback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#d8dee4]">
                {stats.services.length > 0 ? (
                  stats.services.map((svc) => (
                    <tr key={svc.id} className="hover:bg-[#f6f8fa] transition-colors">
                      <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                        <div className="font-semibold text-[#1f2328]">{svc.name}</div>
                        <div className="text-[11px] font-mono text-[#656d76]">{svc.code}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1">
                          {svc.mandatory.map((m) => (
                            <span
                              key={m}
                              className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium font-mono bg-[#ddf4ff] text-[#0969da] border border-[#b6e3ff]"
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#24292f]">
                        Pick <span className="font-mono font-semibold">{3 - svc.mandatory.length}</span>{" "}
                        from {svc.optional.join(", ")}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-[#656d76]">
                        idx={svc.lastIndex}
                      </td>
                      <td className="py-3 pl-3 pr-4 font-mono text-[11px] text-[#9a6700]">
                        PENDING_ALLOCATION
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-sm text-[#656d76]">
                      Connect PostgreSQL and run{" "}
                      <code className="rounded bg-[#eff1f3] px-1.5 py-0.5 font-mono text-xs text-[#1f2328]">
                        npm run db:seed
                      </code>{" "}
                      to inspect live rules and rotation cursors.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* README-style Engineering Overview Box */}
        <article className="gh-box overflow-hidden">
          <div className="gh-box-header flex items-center gap-2 text-xs font-semibold text-[#1f2328]">
            <BookOpen className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
            <span>README.md</span>
          </div>

          <div className="p-5 sm:p-6 space-y-5 text-sm text-[#1f2328]">
            <div className="space-y-1.5 border-b border-[#d8dee4] pb-4">
              <h1 className="text-2xl font-semibold tracking-tight text-[#1f2328]">
                Prowider Lead Router
              </h1>
              <p className="text-[#656d76]">
                Transactional lead generation and fair round-robin distribution built on Next.js
                App Router, PostgreSQL, Prisma, Server-Sent Events, and HMAC-signed webhooks.
              </p>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#656d76] flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5" aria-hidden="true" />
                  Concurrency
                </h2>
                <p className="text-xs text-[#24292f] leading-relaxed">
                  Single <code className="font-mono bg-[#eff1f3] px-1 rounded">Serializable</code>{" "}
                  transaction with <code className="font-mono bg-[#eff1f3] px-1 rounded">pg_advisory_xact_lock</code>,
                  3x retry backoff, atomic conditional quota updates, and DB unique constraints.
                </p>
              </div>
              <div className="space-y-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#656d76] flex items-center gap-1.5">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  Real-time SSE
                </h2>
                <p className="text-xs text-[#24292f] leading-relaxed">
                  <code className="font-mono bg-[#eff1f3] px-1 rounded">/api/events</code> pushes
                  updates via a PostgreSQL version fingerprint with automatic 5s polling fallback.
                </p>
              </div>
              <div className="space-y-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#656d76] flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Webhooks
                </h2>
                <p className="text-xs text-[#24292f] leading-relaxed">
                  HMAC-SHA256 verified with <code className="font-mono bg-[#eff1f3] px-1 rounded">timingSafeEqual</code>.
                  Duplicate <code className="font-mono bg-[#eff1f3] px-1 rounded">eventId</code> returns{" "}
                  <code className="font-mono bg-[#eff1f3] px-1 rounded">200</code> without double reset.
                </p>
              </div>
            </div>

            <div className="pt-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#656d76] mb-2">
                Core API Routes
              </h2>
              <div className="rounded-md border border-[#d8dee4] divide-y divide-[#d8dee4]">
                {API_ENDPOINTS.map((ep) => (
                  <div
                    key={ep.path}
                    className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                  >
                    <div className="flex items-center gap-2 font-mono">
                      <span
                        className={`inline-block w-11 text-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          ep.method === "GET"
                            ? "bg-[#ddf4ff] text-[#0969da]"
                            : "bg-[#dafbe1] text-[#1a7f37]"
                        }`}
                      >
                        {ep.method}
                      </span>
                      <span className="text-[#1f2328]">{ep.path}</span>
                    </div>
                    <span className="text-[#656d76]">{ep.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </article>
      </div>

      {/* GitHub-style Right "About" Sidebar */}
      <aside className="space-y-5">
        <div className="space-y-3 border-b border-[#d8dee4] pb-5">
          <h2 className="text-sm font-semibold text-[#1f2328]">About</h2>
          <p className="text-xs text-[#656d76] leading-relaxed">
            Lead generation and automatic distribution system enforcing strict mandatory routing,
            persistent round-robin rotation, duplicate blocking, and idempotent payment webhooks.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {["nextjs-15", "typescript", "postgresql", "prisma", "sse", "webhooks"].map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-[#ddf4ff] px-2.5 py-0.5 text-[11px] font-medium text-[#0969da]"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 border-b border-[#d8dee4] pb-5">
          <h2 className="text-sm font-semibold text-[#1f2328]">Quick links</h2>
          <ul className="space-y-2 text-xs">
            <li>
              <Link
                href="/request-service"
                className="flex items-center justify-between text-[#0969da] hover:underline"
              >
                <span>Submit customer enquiry</span>
                <span className="font-mono text-[#656d76]">/request-service</span>
              </Link>
            </li>
            <li>
              <Link
                href="/dashboard"
                className="flex items-center justify-between text-[#0969da] hover:underline"
              >
                <span>Live provider dashboard</span>
                <span className="font-mono text-[#656d76]">/dashboard</span>
              </Link>
            </li>
            <li>
              <Link
                href="/test-tools"
                className="flex items-center justify-between text-[#0969da] hover:underline"
              >
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3 text-[#656d76]" aria-hidden="true" />
                  Protected test console
                </span>
                <span className="font-mono text-[#656d76]">/test-tools</span>
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-[#1f2328] flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
            Local verification
          </h2>
          <pre className="rounded-md border border-[#d0d7de] bg-[#f6f8fa] p-3 text-[11px] font-mono text-[#24292f] overflow-x-auto leading-relaxed">
{`npx prisma db push
npm run db:seed
npm test`}
          </pre>
        </div>
      </aside>
    </div>
  );
}
