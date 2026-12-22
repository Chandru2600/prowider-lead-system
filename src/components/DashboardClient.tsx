"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Mail,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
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

function NotificationBadge({
  notification,
}: {
  notification: ProviderLead["notification"];
}) {
  if (!notification) return null;
  if (notification.status === "SENT") {
    return (
      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
        <CheckCircle2 className="h-3 w-3" />
        Email Sent
      </span>
    );
  }
  if (notification.status === "FAILED") {
    return (
      <span
        title={notification.lastError ?? "Notification failed"}
        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200"
      >
        <AlertCircle className="h-3 w-3" />
        Failed ({notification.attempts}x)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
      <Clock className="h-3 w-3" />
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

  // Debounce search text.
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
        setError("Failed to fetch live dashboard data.");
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

  // Keep a ref to latest fetchDashboard so SSE listener never churns connections.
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
          // Activate polling fallback while EventSource retries connecting.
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
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Provider Dashboard
          </h1>
          <p className="text-sm text-slate-600">
            All 8 providers updated live via Server-Sent Events without refreshing the browser.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border ${
              connectionMode === "sse"
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : connectionMode === "polling"
                ? "bg-amber-50 text-amber-700 border-amber-200"
                : "bg-slate-100 text-slate-600 border-slate-200"
            }`}
          >
            {connectionMode === "sse" ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            {connectionMode === "sse"
              ? "Live (SSE)"
              : connectionMode === "polling"
              ? "Polling Fallback (5s)"
              : "Connecting..."}
          </span>

          {data?.updatedAt && (
            <span className="text-xs text-slate-500 tabular-nums">
              Updated {new Date(data.updatedAt).toLocaleTimeString()}
              {lastEventReason ? ` · ${lastEventReason}` : ""}
            </span>
          )}

          <button
            type="button"
            onClick={() => fetchDashboard()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">Total Leads</div>
            <div className="text-xl font-bold tabular-nums text-slate-900">
              {data.summary.totalLeads}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">Allocated</div>
            <div className="text-xl font-bold tabular-nums text-emerald-700">
              {data.summary.allocatedLeads}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">Pending Allocation</div>
            <div className="text-xl font-bold tabular-nums text-amber-700">
              {data.summary.pendingLeads}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">Active Providers</div>
            <div className="text-xl font-bold tabular-nums text-indigo-700">
              {data.summary.activeProviders}/{data.summary.totalProviders}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs text-slate-500">Failed Notifications</div>
            <div
              className={`text-xl font-bold tabular-nums ${
                data.summary.failedNotifications > 0 ? "text-rose-700" : "text-slate-900"
              }`}
            >
              {data.summary.failedNotifications}
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col md:flex-row gap-3 md:items-center justify-between shadow-sm">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by customer name, mobile, city, or requirement..."
            className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={serviceFilter}
            onChange={(e) => {
              setServiceFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="ALL">All Services</option>
            {(data?.services ?? []).map((s) => (
              <option key={s.id} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value={5}>5 per provider</option>
            <option value={10}>10 per provider</option>
            <option value={20}>20 per provider</option>
          </select>

          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 text-xs">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1 rounded hover:bg-white disabled:opacity-40"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-1.5 font-medium tabular-nums text-slate-700">
              Page {page} / {maxTotalPages}
            </span>
            <button
              type="button"
              disabled={page >= maxTotalPages}
              onClick={() => setPage((p) => Math.min(maxTotalPages, p + 1))}
              className="p-1 rounded hover:bg-white disabled:opacity-40"
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid lg:grid-cols-2 gap-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-56 rounded-2xl border border-slate-200 bg-white animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="grid lg:grid-cols-2 gap-5">
          {(data?.providers ?? []).map((prov) => {
            const pct =
              prov.monthlyQuota > 0
                ? Math.min(100, Math.round((prov.leadsReceived / prov.monthlyQuota) * 100))
                : 100;
            const exhausted = prov.remainingQuota === 0;

            return (
              <section
                key={prov.id}
                className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col"
              >
                <div className="p-5 border-b border-slate-100 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-lg font-semibold text-slate-900">
                          {prov.name}
                        </h2>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                            prov.active && prov.subscriptionStatus === "ACTIVE"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                        >
                          {prov.active ? prov.subscriptionStatus : "INACTIVE"}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {prov.services.map((s) => (
                          <span
                            key={s.id}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border ${
                              s.isMandatory
                                ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                : "bg-slate-50 text-slate-600 border-slate-200"
                            }`}
                          >
                            {s.name}
                            {s.isMandatory && <span className="text-[10px]">★ Mandatory</span>}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs text-slate-500">Remaining</div>
                      <div
                        className={`text-xl font-bold tabular-nums ${
                          exhausted ? "text-rose-600" : "text-slate-900"
                        }`}
                      >
                        {prov.remainingQuota}
                        <span className="text-xs font-normal text-slate-400">
                          /{prov.monthlyQuota}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                      <span>
                        Cycle leads received:{" "}
                        <strong className="text-slate-900">{prov.leadsReceived}</strong> /{" "}
                        {prov.monthlyQuota}
                      </span>
                      <span>
                        Lifetime assignments:{" "}
                        <strong className="text-slate-900">{prov.totalHistoricalLeads}</strong>
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          exhausted
                            ? "bg-rose-500"
                            : pct >= 80
                            ? "bg-amber-500"
                            : "bg-indigo-600"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="p-4 flex-1 bg-slate-50/40">
                  {prov.leads.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      No matching leads assigned to {prov.name}
                      {page > 1 ? " on this page" : " yet"}.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {prov.leads.map((lead) => (
                        <article
                          key={lead.assignmentId}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-semibold text-sm text-slate-900">
                              {lead.customerName}
                              <span className="ml-2 font-normal text-xs text-slate-500 tabular-nums">
                                {lead.mobile}
                              </span>
                            </div>
                            <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              {lead.service.name}
                            </span>
                          </div>
                          <p className="text-slate-600 line-clamp-2">{lead.description}</p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                            <div className="flex items-center gap-2">
                              <span>{lead.city}</span>
                              <span>·</span>
                              <span className="tabular-nums">{formatDate(lead.assignedAt)}</span>
                              {lead.isMandatory && (
                                <span className="text-indigo-600 font-medium">Mandatory</span>
                              )}
                            </div>
                            <div className="inline-flex items-center gap-1">
                              <Mail className="h-3 w-3 text-slate-400" />
                              <NotificationBadge notification={lead.notification} />
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                <div className="px-4 py-2 border-t border-slate-100 bg-white text-[11px] text-slate-500 flex justify-between">
                  <span className="tabular-nums">
                    Showing {prov.leads.length} of {prov.pagination.totalItems} matching leads
                  </span>
                  <span className="tabular-nums">
                    Page {prov.pagination.page} / {prov.pagination.totalPages}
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
