"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  FailedNotificationItem,
  PaymentEventItem,
  PendingLeadItem,
  ProviderSummary,
  ServiceItem,
} from "@/lib/types";

type StatusPayload = {
  providers: ProviderSummary[];
  services: ServiceItem[];
  pendingLeads: PendingLeadItem[];
  failedNotifications: FailedNotificationItem[];
  paymentEvents: PaymentEventItem[];
  error?: string;
};

type LastResult = {
  title: string;
  tone: "ok" | "warn" | "error";
  details: unknown;
};

type LastWebhookEvent = {
  eventId: string;
  orderId: string;
  providerId: number;
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function makeUniqueMobile(seed: number, index: number): string {
  const tail = String(((seed % 1_000_000) * 100 + index) % 100_000_000).padStart(8, "0");
  return `98${tail}`;
}

export default function TestToolsClient({
  initialAuthenticated,
}: {
  initialAuthenticated: boolean;
}) {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [pendingLeads, setPendingLeads] = useState<PendingLeadItem[]>([]);
  const [failedNotifications, setFailedNotifications] = useState<FailedNotificationItem[]>([]);
  const [paymentEvents, setPaymentEvents] = useState<PaymentEventItem[]>([]);

  const [serviceChoice, setServiceChoice] = useState("mixed");
  const [simulateEmailFail, setSimulateEmailFail] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<number>(1);
  const [lastWebhookEvent, setLastWebhookEvent] = useState<LastWebhookEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LastResult | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/test-tools/status", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      const data = (await res.json()) as StatusPayload;
      if (!res.ok) {
        setResult({
          title: "Failed to load status",
          tone: "error",
          details: data.error ?? "Unknown error",
        });
        return;
      }
      setProviders(data.providers);
      setServices(data.services);
      setPendingLeads(data.pendingLeads);
      setFailedNotifications(data.failedNotifications);
      setPaymentEvents(data.paymentEvents);
    } catch {
      setResult({
        title: "Network error",
        tone: "error",
        details: "Could not reach /api/test-tools/status",
      });
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    void loadStatus();
  }, [authenticated, loadStatus]);

  useEffect(() => {
    if (!authenticated) return;
    const source = new EventSource("/api/events");
    source.addEventListener("update", () => {
      void loadStatus();
    });
    return () => {
      source.close();
    };
  }, [authenticated, loadStatus]);

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/test-tools/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error ?? "Login failed.");
        return;
      }
      setPassword("");
      setAuthenticated(true);
    } catch {
      setAuthError("Network error during login.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/test-tools/logout", { method: "POST" });
    setAuthenticated(false);
    setResult(null);
  }

  function pickServiceCode(index: number): string {
    if (serviceChoice !== "mixed") return serviceChoice;
    const pool = ["service_1", "service_2", "service_3"];
    return pool[index % pool.length];
  }

  async function generateBatch(count: number) {
    setBusy(true);
    const seed = Date.now();
    const endpoint = simulateEmailFail ? "/api/test-tools/generate-lead" : "/api/leads";

    try {
      const requests = Array.from({ length: count }, (_, idx) => {
        const serviceCode = pickServiceCode(idx);
        const payload = {
          customerName: `Test Customer ${idx + 1}`,
          mobileNumber: makeUniqueMobile(seed, idx),
          city: "Mumbai",
          serviceCode,
          description: `Automated test enquiry #${idx + 1} for ${serviceCode}.`,
          ...(simulateEmailFail ? { simulateEmailFailure: true } : {}),
        };
        return fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }).then(async (res) => ({
          status: res.status,
          body: (await res.json()) as Record<string, unknown>,
        }));
      });

      const settled = await Promise.allSettled(requests);
      let assigned = 0;
      let pending = 0;
      let duplicates = 0;
      let failed = 0;
      let emailFailures = 0;
      const samples: Array<Record<string, unknown>> = [];

      for (const item of settled) {
        if (item.status === "rejected") {
          failed += 1;
          continue;
        }
        const { status, body } = item.value;
        if (status === 201) {
          if (body.allocationStatus === "assigned") assigned += 1;
          else pending += 1;
          const notif = body.notifications as { failed?: number } | undefined;
          if (notif && typeof notif.failed === "number") {
            emailFailures += notif.failed;
          }
        } else if (status === 409) {
          duplicates += 1;
        } else {
          failed += 1;
        }
        if (samples.length < 5) {
          samples.push({ status, ...body });
        }
      }

      setResult({
        title: `Generated ${count} simultaneous request(s): ${assigned} assigned, ${pending} pending, ${duplicates} duplicate, ${failed} error`,
        tone: failed > 0 ? "error" : pending > 0 || emailFailures > 0 ? "warn" : "ok",
        details: {
          count,
          serviceChoice,
          simulateEmailFail,
          assigned,
          pending,
          duplicates,
          failed,
          emailFailures,
          sampleResponses: samples,
        },
      });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function testSimultaneousDuplicates() {
    setBusy(true);
    const seed = Date.now();
    const mobileNumber = makeUniqueMobile(seed, 99);
    const serviceCode = serviceChoice === "mixed" ? "service_1" : serviceChoice;

    try {
      const requests = Array.from({ length: 5 }, (_, idx) =>
        fetch("/api/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerName: `Dup Test ${idx + 1}`,
            mobileNumber,
            city: "Pune",
            serviceCode,
            description: "Simultaneous duplicate enquiry check.",
          }),
        }).then(async (res) => ({
          status: res.status,
          body: (await res.json()) as Record<string, unknown>,
        }))
      );

      const outcomes = await Promise.all(requests);
      const createdCount = outcomes.filter((o) => o.status === 201).length;
      const rejectedCount = outcomes.filter((o) => o.status === 409).length;

      setResult({
        title: `Duplicate burst (${mobileNumber}, ${serviceCode}): ${createdCount} accepted, ${rejectedCount} blocked (409)`,
        tone: createdCount === 1 && rejectedCount === 4 ? "ok" : "error",
        details: outcomes,
      });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function simulatePayment(
    action: "success" | "failed" | "duplicate" | "invalid_signature"
  ) {
    setBusy(true);
    try {
      const payload =
        action === "duplicate"
          ? {
              action,
              eventId: lastWebhookEvent?.eventId,
              orderId: lastWebhookEvent?.orderId,
            }
          : { action, providerId: selectedProviderId };

      const res = await fetch("/api/test-tools/simulate-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        eventId?: string;
        orderId?: string;
        error?: string;
        webhook?: { message?: string; status?: string };
      };

      if (
        (action === "success" || action === "failed") &&
        data.eventId &&
        data.orderId
      ) {
        setLastWebhookEvent({
          eventId: data.eventId,
          orderId: data.orderId,
          providerId: selectedProviderId,
        });
      }

      const message = data.webhook?.message ?? data.error ?? `HTTP ${res.status}`;
      setResult({
        title: `Payment action "${action}" returned HTTP ${res.status}: ${message}`,
        tone:
          action === "duplicate" || action === "invalid_signature"
            ? res.status === 409 || res.status === 401
              ? "ok"
              : "error"
            : res.ok
            ? "ok"
            : "error",
        details: data,
      });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function toggleProviderActive(provider: ProviderSummary) {
    setBusy(true);
    try {
      const res = await fetch(`/api/test-tools/providers/${provider.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !provider.isActive }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      setResult({
        title: `${provider.name} is now ${!provider.isActive ? "Active" : "Inactive"}`,
        tone: res.ok ? "ok" : "error",
        details: data,
      });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function retryPending() {
    setBusy(true);
    try {
      const res = await fetch("/api/test-tools/retry-pending", { method: "POST" });
      const data = (await res.json()) as {
        assigned?: number;
        stillPending?: number;
        total?: number;
        error?: string;
      };
      setResult({
        title: res.ok
          ? `Retried ${data.total ?? 0} pending lead(s): ${data.assigned ?? 0} assigned, ${data.stillPending ?? 0} still pending`
          : `Retry failed: ${data.error ?? "Unknown error"}`,
        tone: res.ok ? (data.stillPending ? "warn" : "ok") : "error",
        details: data,
      });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function retryNotifications(notificationId?: number) {
    setBusy(true);
    try {
      const res = await fetch("/api/test-tools/retry-notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(notificationId ? { notificationId } : {}),
      });
      const data = (await res.json()) as Record<string, unknown>;
      setResult({
        title: res.ok
          ? notificationId
            ? `Retried notification #${notificationId}`
            : "Retried all failed notifications"
          : "Notification retry failed",
        tone: res.ok ? "ok" : "error",
        details: data,
      });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  if (!authenticated) {
    return (
      <div>
        <h1>Test Tools</h1>
        <p className="muted">
          Protected testing panel. Enter the password configured in TEST_TOOLS_PASSWORD.
        </p>
        <div className="box form-box">
          <form onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="test-password">Password</label>
              <input
                id="test-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <button type="submit" className="btn" disabled={authLoading}>
              {authLoading ? "Signing in..." : "Sign In"}
            </button>
          </form>
          {authError && (
            <div className="notice notice-error" role="alert">
              {authError}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="row-between">
        <div>
          <h1>Test Tools</h1>
          <p className="muted">
            Run concurrency tests, simulate webhooks, inspect quotas, and retry failed jobs.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => void loadStatus()}
            disabled={busy}
          >
            Refresh Data
          </button>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={() => void handleLogout()}
          >
            Sign Out
          </button>
        </div>
      </div>

      {result && (
        <div
          className={`notice ${
            result.tone === "ok"
              ? "notice-ok"
              : result.tone === "warn"
              ? "notice-warn"
              : "notice-error"
          }`}
          role="status"
        >
          <div>
            <strong>{result.title}</strong>
          </div>
          <pre className="result-box">{JSON.stringify(result.details, null, 2)}</pre>
        </div>
      )}

      <div className="box">
        <h2>Lead Generation and Concurrency</h2>
        <div className="row" style={{ marginBottom: 12 }}>
          <label htmlFor="test-service">Service:</label>
          <select
            id="test-service"
            value={serviceChoice}
            onChange={(e) => setServiceChoice(e.target.value)}
          >
            <option value="mixed">Mixed (Service 1, 2, 3)</option>
            {services.map((s) => (
              <option key={s.id} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={simulateEmailFail}
              onChange={(e) => setSimulateEmailFail(e.target.checked)}
            />
            Simulate email notification failure
          </label>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void generateBatch(1)}
          >
            Generate Test Lead
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void generateBatch(10)}
          >
            Generate 10 Simultaneously
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void generateBatch(20)}
          >
            Generate 20 Simultaneously
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void testSimultaneousDuplicates()}
          >
            Test 5 Simultaneous Duplicates
          </button>
        </div>
      </div>

      <div className="box">
        <h2>Subscription and Payment Webhooks</h2>
        <div className="row" style={{ marginBottom: 12 }}>
          <label htmlFor="test-provider">Provider:</label>
          <select
            id="test-provider"
            value={selectedProviderId}
            onChange={(e) => setSelectedProviderId(Number(e.target.value))}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} (Remaining: {p.remainingQuota}/{p.monthlyQuota})
              </option>
            ))}
          </select>
          {lastWebhookEvent && (
            <span className="muted">
              Last event: {lastWebhookEvent.eventId} (order {lastWebhookEvent.orderId})
            </span>
          )}
        </div>

        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void simulatePayment("success")}
          >
            Simulate Successful Payment
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void simulatePayment("failed")}
          >
            Simulate Failed Payment
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy || !lastWebhookEvent}
            onClick={() => void simulatePayment("duplicate")}
          >
            Trigger Duplicate Webhook
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void simulatePayment("invalid_signature")}
          >
            Test Invalid Signature
          </button>
        </div>
      </div>

      <div className="box">
        <h2>Provider Quotas</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Provider</th>
                <th>Services</th>
                <th>Status</th>
                <th>Subscription</th>
                <th>Used / Quota</th>
                <th>Remaining</th>
                <th>Total Assigned</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {providers.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.services.map((s) => s.name).join(", ")}</td>
                  <td className={p.isActive ? "status-ok" : "status-error"}>
                    {p.isActive ? "Active" : "Inactive"}
                  </td>
                  <td>{p.subscriptionStatus}</td>
                  <td>
                    {p.usedQuota} / {p.monthlyQuota}
                  </td>
                  <td className={p.remainingQuota === 0 ? "status-error" : ""}>
                    {p.remainingQuota}
                  </td>
                  <td>{p.totalLeadsReceived}</td>
                  <td>
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      disabled={busy}
                      onClick={() => void toggleProviderActive(p)}
                    >
                      {p.isActive ? "Deactivate" : "Activate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="box">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <h2>Pending Lead Allocations ({pendingLeads.length})</h2>
          <button
            type="button"
            className="btn-secondary btn-small"
            disabled={busy || pendingLeads.length === 0}
            onClick={() => void retryPending()}
          >
            Retry Pending Allocations
          </button>
        </div>
        {pendingLeads.length === 0 ? (
          <p className="muted">No pending lead allocations.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Lead #</th>
                  <th>Customer</th>
                  <th>Mobile</th>
                  <th>Service</th>
                  <th>Reason</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {pendingLeads.map((lead) => (
                  <tr key={lead.id}>
                    <td>{lead.id}</td>
                    <td>{lead.customerName}</td>
                    <td>{lead.mobileNumber}</td>
                    <td>{lead.serviceName}</td>
                    <td>{lead.pendingReason}</td>
                    <td>{formatDate(lead.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="box">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <h2>Failed Notifications ({failedNotifications.length})</h2>
          <button
            type="button"
            className="btn-secondary btn-small"
            disabled={busy || failedNotifications.length === 0}
            onClick={() => void retryNotifications()}
          >
            Retry All Failed
          </button>
        </div>
        {failedNotifications.length === 0 ? (
          <p className="muted">No failed notifications.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Lead #</th>
                  <th>Provider</th>
                  <th>Recipient</th>
                  <th>Attempts</th>
                  <th>Error</th>
                  <th>Updated</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {failedNotifications.map((item) => (
                  <tr key={item.id}>
                    <td>{item.id}</td>
                    <td>{item.leadId}</td>
                    <td>{item.providerName}</td>
                    <td>{item.recipient}</td>
                    <td>{item.attemptCount}</td>
                    <td>{item.lastError}</td>
                    <td>{formatDate(item.updatedAt)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn-secondary btn-small"
                        disabled={busy}
                        onClick={() => void retryNotifications(item.id)}
                      >
                        Retry
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="box">
        <h2>Payment Event History ({paymentEvents.length})</h2>
        {paymentEvents.length === 0 ? (
          <p className="muted">No webhook events recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Received</th>
                  <th>Event ID</th>
                  <th>Order ID</th>
                  <th>Type</th>
                  <th>Signature</th>
                  <th>Status</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {paymentEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td>{formatDate(ev.receivedAt)}</td>
                    <td>{ev.eventId ?? "-"}</td>
                    <td>{ev.orderId ?? "-"}</td>
                    <td>{ev.eventType}</td>
                    <td className={ev.signatureValid ? "status-ok" : "status-error"}>
                      {ev.signatureValid ? "Valid" : "Invalid"}
                    </td>
                    <td>{ev.processingStatus}</td>
                    <td>{ev.message ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
