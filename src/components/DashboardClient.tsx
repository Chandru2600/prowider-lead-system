"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  Search,
} from "lucide-react";

interface ServiceItem {
  id: string;
  code: string;
  name: string;
}

interface ProviderLead {
  assignmentId: string;
  leadId: string;
  isMandatory: boolean;
  assignedAt: string;
  customerName: string;
  mobile: string;
  city: string;
  description: string;
  service: ServiceItem;
  notification: {
    status: "PENDING" | "SENT" | "FAILED";
    attempts: number;
    lastError: string | null;
    sentAt: string | null;
  } | null;
}

interface ProviderCardData {
  id: string;
  code: string;
  name: string;
  email: string;
  active: boolean;
  subscriptionStatus: "ACTIVE" | "INACTIVE" | "PENDING";
  monthlyQuota: number;
  leadsReceived: number;
  remainingQuota: number;
  totalHistoricalLeads: number;
  services: Array<ServiceItem & { isMandatory: boolean }>;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  leads: ProviderLead[];
}

interface DashboardPayload {
  updatedAt: string;
  summary: {
    totalLeads: number;
    allocatedLeads: number;
    pendingLeads: number;
    failedNotifications: number;
    activeProviders: number;
    totalProviders: number;
  };
  services: ServiceItem[];
  providers: ProviderCardData[];
}

type ConnectionMode = "connecting" | "sse" | "polling";

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function NotificationStatusPill({
  notification,
}: {
  notification: ProviderLead["notification"];
}) {
  if (!notification) return <span className="text-[#8c959f]">—</span>;
  if (notification.status === "SENT") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#dafbe1] text-[#1a7f37] border border-[#aceebb] whitespace-nowrap">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Sent
      </span>
    );
  }
  if (notification.status === "FAILED") {
    return (
      <span
        title={notification.lastError ?? "Notification failed"}
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#ffebe9] text-[#cf222e] border border-[#ffcecb] whitespace-nowrap"
      >
        <AlertCircle className="h-3 w-3" aria-hidden="true" />
        Failed ({notification.attempts}x)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#fff8c5] text-[#9a6700] border border-[#f2cc60] whitespace-nowrap">
      <Clock className="h-3 w-3" aria-hidden="true" />
      Pending
    </span>
  );
}

export function DashboardClient() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serviceFilter, setServiceFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>("connecting");
  const [lastEventReason, setLastEventReason] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fetchIdRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchDashboard = useCallback(async () => {
    const currentId = ++fetchIdRef.current;
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (search) params.set("search", search);
      if (serviceFilter !== "ALL") params.set("service", serviceFilter);

      const res = await fetch(`/api/dashboard?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as DashboardPayload;
      if (currentId === fetchIdRef.current) {
        setData(json);
        setError(null);
      }
    } catch {
      if (currentId === fetchIdRef.current) {
        setError("Could not load dashboard data. Verify PostgreSQL connection in .env.");
      }
    } finally {
      if (currentId === fetchIdRef.current) {
        setLoading(false);
      }
    }
  }, [page, pageSize, search, serviceFilter]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const fetchRef = useRef(fetchDashboard);
  useEffect(() => {
    fetchRef.current = fetchDashboard;
  }, [fetchDashboard]);

  // Real-time SSE with automatic polling fallback.
  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const startPolling = () => {
      if (pollTimerRef.current || disposed) return;
      setConnectionMode("polling");
      pollTimerRef.current = setInterval(() => {
        fetchRef.current();
      }, 5000);
    };

    const stopPolling = () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      es?.close();
      try {
        es = new EventSource("/api/events");

        es.addEventListener("connected", () => {
          if (disposed) return;
          stopPolling();
          setConnectionMode("sse");
        });

        es.addEventListener("update", (evt: MessageEvent) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse(evt.data) as { reason?: string };
            if (parsed.reason) setLastEventReason(parsed.reason);
          } catch {
            // ignore malformed payload
          }
          fetchRef.current();
        });

        es.addEventListener("reconnect", () => {
          if (disposed) return;
          es?.close();
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            if (!disposed) {
              setConnectionMode("connecting");
              connect();
            }
          }, 500);
        });

        es.onerror = () => {
          if (disposed) return;
          startPolling();
        };
      } catch {
        startPolling();
      }
    };

    if (typeof EventSource === "undefined") {
      startPolling();
      return () => {
        disposed = true;
        stopPolling();
      };
    }

    connect();

    return () => {
      disposed = true;
      stopPolling();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, []);

  const maxTotalPages = data
    ? Math.max(1, ...data.providers.map((p) => p.pagination.totalPages))
    : 1;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#d8dee4] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1f2328]">
            Provider dashboard
          </h1>
          <p className="mt-0.5 text-sm text-[#656d76]">
            Live quota tracking and received enquiries across all 8 providers. Updates
            automatically without browser refresh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border ${
              connectionMode === "sse"
                ? "bg-[#dafbe1] text-[#1a7f37] border-[#aceebb]"
                : connectionMode === "polling"
                ? "bg-[#fff8c5] text-[#9a6700] border-[#f2cc60]"
                : "bg-[#f6f8fa] text-[#656d76] border-[#d0d7de]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                connectionMode === "sse"
                  ? "bg-[#1f883d] animate-pulse motion-reduce:animate-none"
                  : connectionMode === "polling"
                  ? "bg-[#9a6700]"
                  : "bg-[#8c959f]"
              }`}
              aria-hidden="true"
            />
            {connectionMode === "sse"
              ? "Live · SSE"
              : connectionMode === "polling"
              ? "Polling · 5s"
              : "Connecting"}
          </span>

          {data?.updatedAt && (
            <span className="text-xs font-mono text-[#656d76] tabular-nums">
              {new Date(data.updatedAt).toLocaleTimeString()}
              {lastEventReason ? ` (${lastEventReason})` : ""}
            </span>
          )}

          <button
            type="button"
            onClick={() => fetchDashboard()}
            className="btn-secondary text-xs py-1 px-2.5"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* Compact inline summary strip */}
      {data && (
        <div className="gh-box overflow-hidden">
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-x divide-y sm:divide-y-0 divide-[#d8dee4]">
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#656d76]">Total leads</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-[#1f2328]">
                {data.summary.totalLeads}
              </div>
            </div>
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#656d76]">Allocated</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-[#1a7f37]">
                {data.summary.allocatedLeads}
              </div>
            </div>
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#656d76]">Pending allocation</div>
              <div
                className={`text-lg font-semibold font-mono tabular-nums ${
                  data.summary.pendingLeads > 0 ? "text-[#9a6700]" : "text-[#1f2328]"
                }`}
              >
                {data.summary.pendingLeads}
              </div>
            </div>
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-[#656d76]">Active providers</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-[#0969da]">
                {data.summary.activeProviders}/{data.summary.totalProviders}
              </div>
            </div>
            <div className="px-4 py-2.5 col-span-2 sm:col-span-1">
              <div className="text-[11px] text-[#656d76]">Failed notifications</div>
              <div
                className={`text-lg font-semibold font-mono tabular-nums ${
                  data.summary.failedNotifications > 0 ? "text-[#cf222e]" : "text-[#1f2328]"
                }`}
              >
                {data.summary.failedNotifications}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Filter Toolbar (GitHub Issues filter bar style) */}
      <div className="flex flex-col md:flex-row gap-2.5 md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-4 w-4 text-[#656d76] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Filter leads by customer, mobile, city, or requirement..."
            className="gh-input pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by service"
            value={serviceFilter}
            onChange={(e) => {
              setServiceFilter(e.target.value);
              setPage(1);
            }}
            className="gh-input w-auto py-1.5 text-xs font-medium"
          >
            <option value="ALL">Service: All</option>
            {(data?.services ?? []).map((s) => (
              <option key={s.id} value={s.code}>
                Service: {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Leads per provider page"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="gh-input w-auto py-1.5 text-xs font-medium"
          >
            <option value={5}>Show: 5</option>
            <option value={10}>Show: 10</option>
            <option value={20}>Show: 20</option>
          </select>

          <div className="inline-flex items-center rounded-md border border-[#d0d7de] bg-[#f6f8fa] overflow-hidden text-xs">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2 py-1.5 hover:bg-[#eff1f3] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed border-r border-[#d0d7de]"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="px-2.5 py-1.5 font-mono tabular-nums text-[#24292f] bg-white">
              {page}/{maxTotalPages}
            </span>
            <button
              type="button"
              disabled={page >= maxTotalPages}
              onClick={() => setPage((p) => Math.min(maxTotalPages, p + 1))}
              className="px-2 py-1.5 hover:bg-[#eff1f3] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed border-l border-[#d0d7de]"
              aria-label="Next page"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-[#ffcecb] bg-[#ffebe9] px-4 py-3 text-xs text-[#cf222e]"
        >
          {error}
        </div>
      )}

      {/* Provider Boxes */}
      {loading && !data ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-36 rounded-md border border-[#d0d7de] bg-[#f6f8fa] animate-pulse motion-reduce:animate-none"
            />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {(data?.providers ?? []).map((prov) => {
            const pct =
              prov.monthlyQuota > 0
                ? Math.min(100, Math.round((prov.leadsReceived / prov.monthlyQuota) * 100))
                : 100;
            const exhausted = prov.remainingQuota === 0;
            const isActive = prov.active && prov.subscriptionStatus === "ACTIVE";

            return (
              <section key={prov.id} className="gh-box overflow-hidden">
                {/* Provider header bar */}
                <div className="gh-box-header flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        isActive ? "bg-[#1f883d]" : "bg-[#cf222e]"
                      }`}
                      aria-hidden="true"
                    />
                    <h2 className="text-sm font-semibold text-[#1f2328]">{prov.name}</h2>
                    <span className="font-mono text-[11px] text-[#656d76]">{prov.code}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                        isActive
                          ? "bg-[#dafbe1] text-[#1a7f37] border-[#aceebb]"
                          : "bg-[#ffebe9] text-[#cf222e] border-[#ffcecb]"
                      }`}
                    >
                      {prov.active ? prov.subscriptionStatus : "INACTIVE"}
                    </span>
                    <div className="flex flex-wrap gap-1 ml-0 sm:ml-1">
                      {prov.services.map((s) => (
                        <span
                          key={s.id}
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                            s.isMandatory
                              ? "bg-[#ddf4ff] text-[#0969da] border-[#b6e3ff]"
                              : "bg-white text-[#656d76] border-[#d0d7de]"
                          }`}
                        >
                          {s.name}
                          {s.isMandatory ? " · mandatory" : ""}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Right quota meter */}
                  <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[#656d76]">Quota</span>
                      <div className="w-24 h-1.5 rounded-full bg-[#d8dee4] overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            exhausted
                              ? "bg-[#cf222e]"
                              : pct >= 80
                              ? "bg-[#9a6700]"
                              : "bg-[#1f883d]"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-[#1f2328]">
                        {prov.leadsReceived}/{prov.monthlyQuota}
                      </span>
                    </div>
                    <div className="text-[#656d76]">
                      Left{" "}
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          exhausted ? "text-[#cf222e]" : "text-[#1a7f37]"
                        }`}
                      >
                        {prov.remainingQuota}
                      </span>
                    </div>
                    <div className="text-[#656d76]">
                      Lifetime{" "}
                      <span className="font-mono font-semibold tabular-nums text-[#1f2328]">
                        {prov.totalHistoricalLeads}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Hairline-divided leads table (no card-inside-card clutter) */}
                {prov.leads.length === 0 ? (
                  <div className="px-4 py-6 text-xs text-[#656d76] text-center">
                    No matching enquiries assigned to {prov.name}
                    {page > 1 ? " on this page" : " yet"}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#d8dee4] text-[11px] text-[#656d76] bg-white">
                          <th className="py-2 pl-4 pr-3 font-medium">Customer</th>
                          <th className="py-2 px-3 font-medium">Mobile</th>
                          <th className="py-2 px-3 font-medium">City</th>
                          <th className="py-2 px-3 font-medium">Service</th>
                          <th className="py-2 px-3 font-medium">Requirement</th>
                          <th className="py-2 px-3 font-medium">Received</th>
                          <th className="py-2 pl-3 pr-4 font-medium text-right">Email</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#d8dee4]">
                        {prov.leads.map((lead) => (
                          <tr key={lead.assignmentId} className="hover:bg-[#f6f8fa] transition-colors">
                            <td className="py-2.5 pl-4 pr-3 font-medium text-[#1f2328] whitespace-nowrap">
                              {lead.customerName}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#24292f] whitespace-nowrap">
                              {lead.mobile}
                            </td>
                            <td className="py-2.5 px-3 text-[#656d76] whitespace-nowrap">
                              {lead.city}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 font-medium text-[#24292f]">
                                {lead.service.name}
                                {lead.isMandatory && (
                                  <span className="rounded bg-[#ddf4ff] px-1 py-0 text-[10px] font-mono text-[#0969da]">
                                    M
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-[#656d76] max-w-xs truncate">
                              {lead.description}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#656d76] whitespace-nowrap">
                              {formatDate(lead.assignedAt)}
                            </td>
                            <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                              <NotificationStatusPill notification={lead.notification} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="px-4 py-1.5 border-t border-[#d8dee4] bg-[#f6f8fa]/60 text-[11px] text-[#656d76] flex justify-between font-mono tabular-nums">
                  <span>
                    {prov.leads.length} / {prov.pagination.totalItems} matching rows
                  </span>
                  <span>
                    page {prov.pagination.page} of {prov.pagination.totalPages}
                  </span>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
