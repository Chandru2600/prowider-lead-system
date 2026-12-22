"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Zap,
} from "lucide-react";

interface PendingState {
  pendingLeads: Array<{
    id: string;
    customerName: string;
    mobile: string;
    city: string;
    service: { name: string; code: string };
    pendingReason: string | null;
    createdAt: string;
  }>;
  failedNotifications: Array<{
    id: string;
    leadId: string;
    providerName: string;
    customerName: string;
    serviceName: string;
    status: string;
    attempts: number;
    lastError: string | null;
  }>;
  providers: Array<{
    id: string;
    code: string;
    name: string;
    active: boolean;
    subscriptionStatus: string;
    monthlyQuota: number;
    leadsReceived: number;
    remainingQuota: number;
    totalHistoricalLeads: number;
    services: Array<{ name: string; isMandatory: boolean }>;
  }>;
  cursors: Array<{
    serviceCode: string;
    serviceName: string;
    poolProviderCodes: string[];
    lastIndex: number;
  }>;
  recentPayments: Array<{
    id: string;
    providerId: string;
    providerName: string;
    amount: number;
    currency: string;
    status: string;
    failureReason: string | null;
    createdAt: string;
    events: Array<{ eventId: string; eventType: string; createdAt: string }>;
  }>;
  recentWebhooks: Array<{
    id: string;
    eventId: string | null;
    eventType: string;
    signatureValid: boolean;
    processingStatus: string;
    httpStatus: number;
    errorMessage: string | null;
    receivedAt: string;
  }>;
}

interface LogEntry {
  id: string;
  timestamp: string;
  action: string;
  ok: boolean;
  summary: string;
  payload?: unknown;
}

export function TestToolsClient({
  initialAuthenticated,
}: {
  initialAuthenticated: boolean;
}) {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [state, setState] = useState<PendingState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const [leadServiceMode, setLeadServiceMode] = useState<
    "MIXED" | "SERVICE_1" | "SERVICE_2" | "SERVICE_3"
  >("MIXED");
  const [simulateNotifFailure, setSimulateNotifFailure] = useState(false);

  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [lastPaymentId, setLastPaymentId] = useState("");
  const [lastEventId, setLastEventId] = useState("");

  const addLog = useCallback(
    (action: string, ok: boolean, summary: string, payload?: unknown) => {
      setLogs((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toLocaleTimeString(),
          action,
          ok,
          summary,
          payload,
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  const refreshState = useCallback(async () => {
    const res = await fetch("/api/test/pending", { cache: "no-store" });
    if (res.status === 401) {
      setAuthenticated(false);
      return;
    }
    if (!res.ok) return;
    const data = (await res.json()) as PendingState;
    setState(data);
    if (!selectedProviderId && data.providers.length > 0) {
      setSelectedProviderId(data.providers[0].id);
    }
  }, [selectedProviderId]);

  useEffect(() => {
    if (authenticated) {
      refreshState();
    }
  }, [authenticated, refreshState]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/test/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error ?? "Authentication failed.");
        return;
      }
      setPassword("");
      setAuthenticated(true);
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/test/auth", { method: "DELETE" });
    setAuthenticated(false);
    setState(null);
  }

  async function runGenerateLeads(count: 1 | 10 | 20) {
    setBusy(`gen_${count}`);
    try {
      const res = await fetch("/api/test/generate-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count,
          serviceCode: leadServiceMode,
          simulateNotificationFailure: simulateNotifFailure,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        addLog(`Generate ${count} Leads`, false, data.error ?? `HTTP ${res.status}`, data);
      } else {
        addLog(
          `Generate ${count} Leads (${leadServiceMode})`,
          data.errors === 0,
          `${data.allocated} allocated, ${data.pending} pending, ${data.duplicates} duplicates, ${data.errors} errors in ${data.durationMs}ms`,
          data
        );
      }
      await refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function runSubscribe() {
    if (!selectedProviderId) return;
    setBusy("subscribe");
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: selectedProviderId }),
      });
      const data = await res.json();
      if (!res.ok) {
        addLog("POST /api/subscribe", false, data.error ?? `HTTP ${res.status}`, data);
      } else {
        setLastPaymentId(data.paymentId);
        addLog(
          "POST /api/subscribe",
          true,
          `Created PENDING payment ${data.paymentId} for ${data.providerName}. Subscription unchanged until webhook.`,
          data
        );
      }
      await refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function runWebhook(
    action:
      | "payment_success"
      | "payment_failure"
      | "duplicate_webhook"
      | "invalid_signature"
  ) {
    setBusy(action);
    try {
      const res = await fetch("/api/test/simulate-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          providerId: selectedProviderId || undefined,
          paymentId: lastPaymentId || undefined,
          eventId: action === "duplicate_webhook" ? lastEventId || undefined : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        addLog(`Webhook: ${action}`, false, data.error ?? `HTTP ${res.status}`, data);
      } else {
        if (action === "payment_success" && data.eventId) {
          setLastEventId(data.eventId);
          setLastPaymentId(data.paymentId ?? "");
        }
        const ok =
          action === "invalid_signature"
            ? data.webhookHttpStatus === 401
            : data.webhookHttpStatus === 200;
        addLog(
          `Webhook: ${action}`,
          ok,
          `HTTP ${data.webhookHttpStatus} · event=${data.eventId ?? "n/a"} · status=${data.result?.status ?? data.result?.error ?? "done"}`,
          data
        );
      }
      await refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function runRetryAllocations() {
    setBusy("retry_alloc");
    try {
      const res = await fetch("/api/test/retry-allocations", { method: "POST" });
      const data = await res.json();
      addLog(
        "Retry Pending Allocations",
        res.ok,
        res.ok
          ? `Checked ${data.checked}: ${data.allocated} allocated, ${data.stillPending} still pending`
          : data.error ?? `HTTP ${res.status}`,
        data
      );
      await refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function runRetryNotifications() {
    setBusy("retry_notif");
    try {
      const res = await fetch("/api/test/retry-notifications", { method: "POST" });
      const data = await res.json();
      addLog(
        "Retry Failed Notifications",
        res.ok,
        res.ok
          ? `Attempted ${data.attempted}: ${data.sent} sent, ${data.failed} failed`
          : data.error ?? `HTTP ${res.status}`,
        data
      );
      await refreshState();
    } finally {
      setBusy(null);
    }
  }

  async function toggleProviderActive(providerId: string, active: boolean) {
    setBusy(`toggle_${providerId}`);
    try {
      const res = await fetch("/api/test/toggle-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId, active }),
      });
      const data = await res.json();
      addLog(
        "Toggle Provider Active",
        res.ok,
        res.ok
          ? `${data.provider.name} is now ${data.provider.active ? "ACTIVE" : "INACTIVE"}`
          : data.error ?? `HTTP ${res.status}`,
        data
      );
      await refreshState();
    } finally {
      setBusy(null);
    }
  }

  if (!authenticated) {
    return (
      <div className="max-w-sm mx-auto py-12 space-y-5">
        <div className="text-center space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/prowider-logo.jpg"
            alt="Prowider"
            width={48}
            height={48}
            className="mx-auto rounded-md border border-[#d0d7de] object-cover"
          />
          <h1 className="text-xl font-semibold tracking-tight text-[#1f2328]">
            Unlock test tools
          </h1>
          <p className="text-xs text-[#656d76]">
            Enter <code className="font-mono text-[#1f2328]">TEST_TOOLS_PASSWORD</code> to access
            admin actions.
          </p>
        </div>

        <form onSubmit={handleLogin} className="rounded-md border border-[#d0d7de] bg-[#f6f8fa] p-5 space-y-4">
          {authError && (
            <div
              role="alert"
              className="rounded-md border border-[#ffcecb] bg-[#ffebe9] px-3 py-2 text-xs text-[#cf222e]"
            >
              {authError}
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="admin-password" className="block text-xs font-semibold text-[#1f2328]">
              Admin password
            </label>
            <input
              id="admin-password"
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="gh-input bg-white"
            />
          </div>
          <button type="submit" disabled={authLoading} className="btn-primary w-full">
            {authLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Sign in to console
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#d8dee4] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1f2328]">
            Test tools
          </h1>
          <p className="mt-0.5 text-sm text-[#656d76]">
            Concurrency bursts, signed webhook simulation, provider toggles, and retry controls.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button type="button" onClick={() => refreshState()} className="btn-secondary text-xs py-1 px-2.5">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button type="button" onClick={handleLogout} className="btn-danger text-xs py-1 px-2.5">
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Lock
          </button>
        </div>
      </div>

      {/* 3 Operational Control Boxes */}
      <div className="grid lg:grid-cols-3 gap-4">
        <section className="gh-box flex flex-col">
          <div className="gh-box-header flex items-center gap-2 text-xs font-semibold text-[#1f2328]">
            <Zap className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
            Concurrency lead bursts
          </div>
          <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
            <div className="space-y-2.5 text-xs">
              <div className="space-y-1">
                <label className="block font-medium text-[#1f2328]">Target service</label>
                <select
                  value={leadServiceMode}
                  onChange={(e) =>
                    setLeadServiceMode(
                      e.target.value as "MIXED" | "SERVICE_1" | "SERVICE_2" | "SERVICE_3"
                    )
                  }
                  className="gh-input text-xs py-1.5"
                >
                  <option value="MIXED">Mixed (Services 1, 2, 3)</option>
                  <option value="SERVICE_1">Service 1 only</option>
                  <option value="SERVICE_2">Service 2 only</option>
                  <option value="SERVICE_3">Service 3 only</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-[#656d76] cursor-pointer">
                <input
                  type="checkbox"
                  checked={simulateNotifFailure}
                  onChange={(e) => setSimulateNotifFailure(e.target.checked)}
                  className="rounded border-[#d0d7de]"
                />
                Simulate email notification failure
              </label>
            </div>

            <div className="grid gap-2 pt-2">
              {([1, 10, 20] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => runGenerateLeads(n)}
                  className={n === 20 ? "btn-primary w-full text-xs" : "btn-secondary w-full text-xs"}
                >
                  {busy === `gen_${n}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Generate {n} {n === 1 ? "test lead" : "leads simultaneously"}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="gh-box flex flex-col">
          <div className="gh-box-header flex items-center gap-2 text-xs font-semibold text-[#1f2328]">
            <CreditCard className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
            Subscription &amp; webhooks
          </div>
          <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
            <div className="space-y-1.5 text-xs">
              <label className="block font-medium text-[#1f2328]">Provider</label>
              <select
                value={selectedProviderId}
                onChange={(e) => {
                  setSelectedProviderId(e.target.value);
                  setLastPaymentId("");
                }}
                className="gh-input text-xs py-1.5"
              >
                {(state?.providers ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.leadsReceived}/{p.monthlyQuota} used)
                  </option>
                ))}
              </select>
              <div className="text-[11px] font-mono text-[#656d76] truncate">
                payment={lastPaymentId || "auto"} · event={lastEventId || "none"}
              </div>
            </div>

            <div className="grid gap-1.5">
              <button
                type="button"
                disabled={busy !== null}
                onClick={runSubscribe}
                className="btn-secondary w-full justify-start text-xs py-1.5"
              >
                1. Create pending payment (/api/subscribe)
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => runWebhook("payment_success")}
                className="btn-primary w-full justify-start text-xs py-1.5"
              >
                2. Simulate payment success (signed)
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => runWebhook("duplicate_webhook")}
                className="btn-secondary w-full justify-start text-xs py-1.5 text-[#9a6700]"
              >
                3. Replay duplicate webhook (idempotent)
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => runWebhook("payment_failure")}
                className="btn-secondary w-full justify-start text-xs py-1.5 text-[#cf222e]"
              >
                4. Simulate payment failure (no reset)
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => runWebhook("invalid_signature")}
                className="btn-danger w-full justify-start text-xs py-1.5"
              >
                5. Send invalid signature (expect 401)
              </button>
            </div>
          </div>
        </section>

        <section className="gh-box flex flex-col">
          <div className="gh-box-header flex items-center gap-2 text-xs font-semibold text-[#1f2328]">
            <RotateCcw className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
            Recovery &amp; cursors
          </div>
          <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
            <div className="grid grid-cols-2 rounded-md border border-[#d8dee4] divide-x divide-[#d8dee4]">
              <div className="p-2.5 text-center">
                <div className="text-xl font-semibold font-mono tabular-nums text-[#9a6700]">
                  {state?.pendingLeads.length ?? 0}
                </div>
                <div className="text-[11px] text-[#656d76]">Pending leads</div>
              </div>
              <div className="p-2.5 text-center">
                <div className="text-xl font-semibold font-mono tabular-nums text-[#cf222e]">
                  {state?.failedNotifications.length ?? 0}
                </div>
                <div className="text-[11px] text-[#656d76]">Failed emails</div>
              </div>
            </div>

            <div className="grid gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={runRetryAllocations}
                className="btn-secondary w-full text-xs"
              >
                {busy === "retry_alloc" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Retry pending allocations
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={runRetryNotifications}
                className="btn-secondary w-full text-xs"
              >
                {busy === "retry_notif" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Retry failed notifications
              </button>
            </div>

            <div className="pt-2 border-t border-[#d8dee4] space-y-1">
              <div className="text-[11px] font-semibold text-[#656d76]">Rotation cursors</div>
              {(state?.cursors ?? []).map((c) => (
                <div
                  key={c.serviceCode}
                  className="flex justify-between text-[11px] font-mono text-[#24292f]"
                >
                  <span>{c.serviceName}</span>
                  <span className="text-[#656d76]">
                    lastIndex={c.lastIndex} (pool={c.poolProviderCodes.length})
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Console Log (GitHub dark code-block style) */}
      <section className="rounded-md border border-[#d0d7de] overflow-hidden">
        <div className="gh-box-header flex items-center justify-between text-xs font-semibold text-[#1f2328]">
          <span>Operation log</span>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => setLogs([])}
              className="text-xs font-normal text-[#0969da] hover:underline cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
        <div className="bg-[#0d1117] text-[#e6edf3] p-4 max-h-72 overflow-y-auto space-y-2 font-mono text-xs">
          {logs.length === 0 ? (
            <div className="text-[#8b949e]">
              # No operations run yet. Trigger a burst or webhook above.
            </div>
          ) : (
            logs.map((entry) => (
              <details key={entry.id} className="rounded border border-[#30363d] bg-[#161b22] px-3 py-2">
                <summary className="cursor-pointer flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    {entry.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#3fb950] shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-[#f85149] shrink-0" aria-hidden="true" />
                    )}
                    <span className="font-semibold text-white shrink-0">{entry.action}</span>
                    <span className="text-[#8b949e] truncate">{entry.summary}</span>
                  </span>
                  <span className="text-[#6e7681] shrink-0 tabular-nums">{entry.timestamp}</span>
                </summary>
                {entry.payload !== undefined && (
                  <pre className="mt-2 pt-2 border-t border-[#30363d] text-[11px] overflow-x-auto text-[#7ee787]">
                    {JSON.stringify(entry.payload, null, 2)}
                  </pre>
                )}
              </details>
            ))
          )}
        </div>
      </section>

      {/* Provider Quotas Table */}
      <section className="gh-box overflow-hidden">
        <div className="gh-box-header text-xs font-semibold text-[#1f2328]">
          Provider quotas &amp; availability
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-[#d8dee4] text-[#656d76]">
                <th className="py-2 pl-4 pr-3 font-medium">Provider</th>
                <th className="py-2 px-3 font-medium">Services</th>
                <th className="py-2 px-3 font-medium">Status</th>
                <th className="py-2 px-3 font-medium text-right">Used / Quota</th>
                <th className="py-2 px-3 font-medium text-right">Remaining</th>
                <th className="py-2 px-3 font-medium text-right">Lifetime</th>
                <th className="py-2 pl-3 pr-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#d8dee4]">
              {(state?.providers ?? []).map((p) => {
                const isActive = p.active && p.subscriptionStatus === "ACTIVE";
                return (
                  <tr key={p.id} className="hover:bg-[#f6f8fa]">
                    <td className="py-2.5 pl-4 pr-3 font-semibold text-[#1f2328]">{p.name}</td>
                    <td className="py-2.5 px-3 text-[#656d76]">
                      {p.services.map((s) => `${s.name}${s.isMandatory ? " ★" : ""}`).join(", ")}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                          isActive
                            ? "bg-[#dafbe1] text-[#1a7f37] border-[#aceebb]"
                            : "bg-[#ffebe9] text-[#cf222e] border-[#ffcecb]"
                        }`}
                      >
                        {p.active ? p.subscriptionStatus : "INACTIVE"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#24292f]">
                      {p.leadsReceived}/{p.monthlyQuota}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                        p.remainingQuota === 0 ? "text-[#cf222e]" : "text-[#1a7f37]"
                      }`}
                    >
                      {p.remainingQuota}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#656d76]">
                      {p.totalHistoricalLeads}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => toggleProviderActive(p.id, !p.active)}
                        className="btn-secondary text-[11px] py-0.5 px-2"
                      >
                        {p.active ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Allocations & Webhook Audit */}
      <div className="grid lg:grid-cols-2 gap-4">
        <section className="gh-box overflow-hidden">
          <div className="gh-box-header text-xs font-semibold text-[#1f2328]">
            Pending allocations ({state?.pendingLeads.length ?? 0})
          </div>
          <div className="divide-y divide-[#d8dee4] max-h-64 overflow-y-auto">
            {(state?.pendingLeads ?? []).length === 0 ? (
              <p className="p-4 text-xs text-[#656d76]">No pending allocations.</p>
            ) : (
              state!.pendingLeads.map((l) => (
                <div key={l.id} className="p-3.5 text-xs space-y-1">
                  <div className="flex justify-between font-semibold text-[#1f2328]">
                    <span>
                      {l.customerName}{" "}
                      <span className="font-mono font-normal text-[#656d76]">{l.mobile}</span>
                    </span>
                    <span className="font-mono text-[#656d76]">{l.service.name}</span>
                  </div>
                  <p className="text-[#9a6700]">{l.pendingReason}</p>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="gh-box overflow-hidden">
          <div className="gh-box-header flex items-center gap-1.5 text-xs font-semibold text-[#1f2328]">
            <ShieldAlert className="h-3.5 w-3.5 text-[#656d76]" aria-hidden="true" />
            Webhook audit log ({state?.recentWebhooks.length ?? 0})
          </div>
          <div className="divide-y divide-[#d8dee4] max-h-64 overflow-y-auto text-xs">
            {(state?.recentWebhooks ?? []).length === 0 ? (
              <p className="p-4 text-xs text-[#656d76]">No webhooks received yet.</p>
            ) : (
              state!.recentWebhooks.map((w) => (
                <div key={w.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] truncate text-[#1f2328]">
                      {w.eventId ?? "(no eventId)"}
                    </div>
                    <div className="text-[11px] text-[#656d76]">
                      {w.eventType} · {w.processingStatus}
                      {w.errorMessage ? ` · ${w.errorMessage}` : ""}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold border ${
                      w.signatureValid && w.httpStatus === 200
                        ? "bg-[#dafbe1] text-[#1a7f37] border-[#aceebb]"
                        : "bg-[#ffebe9] text-[#cf222e] border-[#ffcecb]"
                    }`}
                  >
                    {w.httpStatus}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
