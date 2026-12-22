import Link from "next/link";
import { LeadStatus, NotificationStatus } from "@prisma/client";
import {
  ArrowRight,
  Clock,
  Database,
  LayoutDashboard,
  Radio,
  Send,
  ShieldCheck,
  Users,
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
        name: s.name,
        mandatory: s.providerServices
          .filter((ps) => ps.isMandatory)
          .map((ps) => ps.provider.name)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        optional: s.providerServices
          .filter((ps) => !ps.isMandatory)
          .map((ps) => ps.provider.name)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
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

export default async function HomePage() {
  const stats = await loadLiveStats();

  const statCards = [
    { label: "Total Enquiries", value: stats.totalLeads, icon: Send, tone: "text-slate-900" },
    { label: "Allocated Leads", value: stats.allocatedLeads, icon: Users, tone: "text-emerald-700" },
    { label: "Pending Allocation", value: stats.pendingLeads, icon: Clock, tone: "text-amber-700" },
    {
      label: "Active Providers",
      value: `${stats.activeProviders}/${stats.totalProviders}`,
      icon: Database,
      tone: "text-indigo-700",
    },
    {
      label: "Remaining Quota Pool",
      value: stats.totalRemainingQuota,
      icon: Radio,
      tone: "text-slate-900",
    },
    {
      label: "Failed Notifications",
      value: stats.failedNotifications,
      icon: ShieldCheck,
      tone: stats.failedNotifications > 0 ? "text-rose-700" : "text-slate-900",
    },
  ];

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl space-y-3">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">
              <span
                className={`h-2 w-2 rounded-full ${
                  stats.dbConnected ? "bg-emerald-500" : "bg-rose-500"
                }`}
              />
              {stats.dbConnected ? "PostgreSQL Connected · Live Stats" : "Database Unavailable"}
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
              Automated Lead Generation &amp; Fair Distribution
            </h1>
            <p className="text-slate-600 text-base leading-relaxed">
              Every submitted enquiry is validated, deduplicated at the database level, and
              atomically assigned to exactly three eligible service providers inside a{" "}
              <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded font-mono">
                Serializable
              </code>{" "}
              PostgreSQL transaction with persistent round-robin rotation.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0">
            <Link
              href="/request-service"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors"
            >
              <Send className="h-4 w-4" />
              Submit Customer Enquiry
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <LayoutDashboard className="h-4 w-4" />
              Open Live Provider Dashboard
            </Link>
            <Link
              href="/test-tools"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-5 py-3 text-sm font-medium text-slate-700 hover:bg-slate-200/70 transition-colors"
            >
              <ShieldCheck className="h-4 w-4" />
              Protected Testing Panel
            </Link>
          </div>
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 mb-3">
          Live System Metrics
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {statCards.map(({ label, value, icon: Icon, tone }) => (
            <div
              key={label}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-medium">{label}</span>
                <Icon className="h-4 w-4" />
              </div>
              <div className={`text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900 mb-1">
          Persisted Allocation Rules (3 Providers per Lead)
        </h2>
        <p className="text-sm text-slate-600 mb-4">
          Rules live in PostgreSQL (<code className="text-xs bg-slate-100 px-1 py-0.5 rounded font-mono">ProviderService.isMandatory</code>{" "}
          and <code className="text-xs bg-slate-100 px-1 py-0.5 rounded font-mono">AllocationCursor</code>)
          and survive application restarts. Each provider has a strict cap of 10 leads per cycle.
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">Service</th>
                <th className="py-2.5 px-4 font-semibold">Mandatory Provider(s)</th>
                <th className="py-2.5 px-4 font-semibold">Fair Round-Robin Pool</th>
                <th className="py-2.5 pl-4 font-semibold">Fallback if Unavailable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.services.length > 0 ? (
                stats.services.map((svc) => (
                  <tr key={svc.id}>
                    <td className="py-3 pr-4 font-semibold text-slate-900 whitespace-nowrap">
                      {svc.name}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {svc.mandatory.map((m) => (
                          <span
                            key={m}
                            className="inline-flex px-2 py-0.5 rounded-md text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-200"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-slate-700">
                        Pick {3 - svc.mandatory.length} from {svc.optional.join(", ")}
                      </span>
                    </td>
                    <td className="py-3 pl-4 text-slate-600 text-xs">
                      Saved as <span className="font-mono font-medium">PENDING_ALLOCATION</span> with
                      reason recorded
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="py-4 text-slate-500">
                    Seed the database to display live service allocation rules.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
          <h3 className="font-semibold text-slate-900">Concurrency Safety</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            Lead creation, allocation, atomic conditional quota increments, and cursor updates run
            in a single Serializable transaction with retry backoff and unique constraints against
            duplicates and over-allocation.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
          <h3 className="font-semibold text-slate-900">Real-Time SSE Dashboard</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            <code className="text-xs bg-slate-100 px-1 py-0.5 rounded font-mono">/api/events</code>{" "}
            streams updates via Server-Sent Events backed by a PostgreSQL version fingerprint
            (plus polling fallback), so dashboards stay fresh across tabs and serverless instances.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
          <h3 className="font-semibold text-slate-900">Signed Idempotent Webhooks</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            Subscriptions only activate when verified via HMAC-SHA256{" "}
            <code className="text-xs bg-slate-100 px-1 py-0.5 rounded font-mono">
              x-webhook-signature
            </code>
            . Duplicate event IDs return 200 without double-resetting quotas.
          </p>
        </div>
      </section>
    </div>
  );
}
