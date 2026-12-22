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
  ShieldCheck,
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
          `Created PENDING payment ${data.paymentId} for ${data.providerName}. Subscription NOT activated yet.`,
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
          paymentId:
            action === "duplicate_webhook"
              ? lastPaymentId || undefined
              : action === "payment_success" || action === "payment_failure"
              ? lastPaymentId || undefined
              : lastPaymentId || undefined,
          eventId:
            action === "duplicate_webhook" ? lastEventId || undefined : undefined,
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
      <div className="max-w-md mx-auto py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm space-y-6">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Protected Test Tools</h1>
              <p className="text-xs text-slate-500">
                Enter <code className="font-mono">TEST_TOOLS_PASSWORD</code> to unlock
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            {authError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
                {authError}
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor="admin-password" className="block text-sm font-medium text-slate-700">
                Admin Password
              </label>
              <input
                id="admin-password"
                type="password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter admin password"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="submit"
              disabled={authLoading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {authLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Unlock Testing Panel
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Testing &amp; Verification Panel
          </h1>
          <p className="text-sm text-slate-600">
            Protected admin console for concurrency bursts, webhook simulation, quota inspection,
            and failure recovery.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refreshState()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh State
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Lock / Sign Out
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-5">
        {/* Lead Generation */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 text-slate-900 font-semibold">
            <Zap className="h-4 w-4 text-indigo-600" />
            Concurrency Lead Bursts
          </div>

          <div className="space-y-2 text-xs">
            <label className="block font-medium text-slate-700">Target Service</label>
            <select
              value={leadServiceMode}
              onChange={(e) =>
                setLeadServiceMode(
                  e.target.value as "MIXED" | "SERVICE_1" | "SERVICE_2" | "SERVICE_3"
                )
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="MIXED">Mixed (Services 1, 2, 3)</option>
              <option value="SERVICE_1">Service 1 Only</option>
              <option value="SERVICE_2">Service 2 Only</option>
              <option value="SERVICE_3">Service 3 Only</option>
            </select>

            <label className="flex items-center gap-2 pt-1 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={simulateNotifFailure}
                onChange={(e) => setSimulateNotifFailure(e.target.checked)}
                className="rounded border-slate-300"
              />
              Simulate email notification failure
            </label>
          </div>

          <div className="grid gap-2">
            {([1, 10, 20] as const).map((n) => (
              <button
                key={n}
                type="button"
                disabled={busy !== null}
                onClick={() => runGenerateLeads(n)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {busy === `gen_${n}` ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                Generate {n} {n === 1 ? "Test Lead" : "Leads Simultaneously"}
              </button>
            ))}
          </div>
        </section>

        {/* Webhook Simulation */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 text-slate-900 font-semibold">
            <CreditCard className="h-4 w-4 text-emerald-600" />
            Subscription &amp; Payment Webhooks
          </div>

          <div className="space-y-2 text-xs">
            <label className="block font-medium text-slate-700">Provider</label>
            <select
              value={selectedProviderId}
              onChange={(e) => {
                setSelectedProviderId(e.target.value);
                setLastPaymentId("");
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {(state?.providers ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.leadsReceived}/{p.monthlyQuota} used)
                </option>
              ))}
            </select>
            <div className="text-[11px] text-slate-500 font-mono truncate">
              Payment ID: {lastPaymentId || "(auto-creates pending)"}
            </div>
            <div className="text-[11px] text-slate-500 font-mono truncate">
              Last Event ID: {lastEventId || "(none yet)"}
            </div>
          </div>

          <div className="grid gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={runSubscribe}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              1. Create Pending Payment (/api/subscribe)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => runWebhook("payment_success")}
              className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              2. Simulate Payment Success (Signed)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => runWebhook("duplicate_webhook")}
              className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
            >
              3. Trigger Duplicate Webhook (Idempotency)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => runWebhook("payment_failure")}
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              4. Simulate Payment Failure (No Activation)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => runWebhook("invalid_signature")}
              className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              5. Test Invalid Signature (Expect 401)
            </button>
          </div>
        </section>

        {/* Recovery Actions */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 text-slate-900 font-semibold">
            <RotateCcw className="h-4 w-4 text-amber-600" />
            Recovery &amp; Retries
          </div>

          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <div className="text-2xl font-bold tabular-nums text-amber-800">
                {state?.pendingLeads.length ?? 0}
              </div>
              <div className="text-[11px] font-medium text-amber-700">Pending Allocations</div>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
              <div className="text-2xl font-bold tabular-nums text-rose-800">
                {state?.failedNotifications.length ?? 0}
              </div>
              <div className="text-[11px] font-medium text-rose-700">Failed Notifications</div>
            </div>
          </div>

          <div className="grid gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={runRetryAllocations}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {busy === "retry_alloc" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
              Retry Pending Allocations
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={runRetryNotifications}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {busy === "retry_notif" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
              Retry Failed Notifications
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <div className="text-xs font-semibold text-slate-600">
              Persistent Rotation Cursors
            </div>
            {(state?.cursors ?? []).map((c) => (
              <div key={c.serviceCode} className="text-[11px] text-slate-600 flex justify-between">
                <span className="font-medium">{c.serviceName}</span>
                <span className="font-mono">
                  lastIndex={c.lastIndex} (pool={c.poolProviderCodes.length})
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Action Result Log */}
      <section className="rounded-2xl border border-slate-200 bg-slate-900 text-slate-100 p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Operation Result Log
          </h2>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => setLogs([])}
              className="text-xs text-slate-400 hover:text-white"
            >
              Clear
            </button>
          )}
        </div>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-400">
            Run any action above to inspect HTTP status, allocation outcomes, and webhook responses.
          </p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {logs.map((entry) => (
              <details
                key={entry.id}
                className="rounded-lg bg-slate-800/80 border border-slate-700 p-3 text-xs"
              >
                <summary className="cursor-pointer flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    {entry.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                    )}
                    <span className="font-semibold text-white">{entry.action}</span>
                    <span className="text-slate-300">{entry.summary}</span>
                  </span>
                  <span className="text-slate-400 tabular-nums shrink-0">{entry.timestamp}</span>
                </summary>
                {entry.payload !== undefined && (
                  <pre className="mt-2 p-2 rounded bg-slate-950 text-[11px] overflow-x-auto text-emerald-300">
                    {JSON.stringify(entry.payload, null, 2)}
                  </pre>
                )}
              </details>
            ))}
          </div>
        )}
      </section>

      {/* Provider Quotas Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Provider Quotas &amp; Status</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-4">Provider</th>
                <th className="py-2 px-3">Services</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Used / Quota</th>
                <th className="py-2 px-3">Remaining</th>
                <th className="py-2 px-3">Lifetime</th>
                <th className="py-2 pl-3 text-right">Toggle Active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(state?.providers ?? []).map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 pr-4 font-semibold text-slate-900">{p.name}</td>
                  <td className="py-2.5 px-3 text-slate-600">
                    {p.services.map((s) => `${s.name}${s.isMandatory ? "★" : ""}`).join(", ")}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded font-medium ${
                        p.active && p.subscriptionStatus === "ACTIVE"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {p.active ? p.subscriptionStatus : "INACTIVE"}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums">
                    {p.leadsReceived} / {p.monthlyQuota}
                  </td>
                  <td
                    className={`py-2.5 px-3 font-semibold tabular-nums ${
                      p.remainingQuota === 0 ? "text-rose-600" : "text-slate-900"
                    }`}
                  >
                    {p.remainingQuota}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-slate-600">
                    {p.totalHistoricalLeads}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => toggleProviderActive(p.id, !p.active)}
                      className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50"
                    >
                      {p.active ? "Deactivate" : "Activate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Allocations & Webhook Audit */}
      <div className="grid lg:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            Pending Lead Allocations ({state?.pendingLeads.length ?? 0})
          </h2>
          {(state?.pendingLeads ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No leads currently pending allocation.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {state!.pendingLeads.map((l) => (
                <div
                  key={l.id}
                  className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs space-y-1"
                >
                  <div className="flex justify-between font-semibold text-amber-900">
                    <span>
                      {l.customerName} ({l.mobile})
                    </span>
                    <span>{l.service.name}</span>
                  </div>
                  <p className="text-amber-800">{l.pendingReason}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Recent Webhook Audit Log ({state?.recentWebhooks.length ?? 0})
            </h2>
          </div>
          {(state?.recentWebhooks ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No webhooks received yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
              {state!.recentWebhooks.map((w) => (
                <div
                  key={w.id}
                  className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] truncate text-slate-800">
                      {w.eventId ?? "(no eventId)"}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {w.eventType} · {w.processingStatus}
                      {w.errorMessage ? ` · ${w.errorMessage}` : ""}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${
                      w.signatureValid && w.httpStatus === 200
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-rose-50 text-rose-700"
                    }`}
                  >
                    {w.httpStatus}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
