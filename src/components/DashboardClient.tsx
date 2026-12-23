"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ProviderDashboardSection, ServiceItem } from "@/lib/types";

type DashboardClientProps = {
  initialProviders: ProviderDashboardSection[];
  initialServices: ServiceItem[];
  initialError?: string | null;
};

type DashboardApiResponse = {
  providers: ProviderDashboardSection[];
  services: ServiceItem[];
  eventVersion: number;
  error?: string;
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function serializePages(pages: Record<number, number>): string {
  return Object.entries(pages)
    .filter(([, page]) => page > 1)
    .map(([id, page]) => `${id}:${page}`)
    .join(",");
}

export default function DashboardClient({
  initialProviders,
  initialServices,
  initialError = null,
}: DashboardClientProps) {
  const [providers, setProviders] = useState<ProviderDashboardSection[]>(initialProviders);
  const [services, setServices] = useState<ServiceItem[]>(initialServices);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [pages, setPages] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [liveStatus, setLiveStatus] = useState<"connecting" | "connected" | "polling">(
    "connecting"
  );
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const filterRef = useRef({ search: "", serviceCode: "", pages: {} as Record<number, number> });
  const didMountRef = useRef(false);

  const fetchDashboard = useCallback(
    async (
      nextSearch: string,
      nextServiceCode: string,
      nextPages: Record<number, number>,
      showSpinner: boolean
    ) => {
      if (showSpinner) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (nextSearch.trim()) params.set("search", nextSearch.trim());
        if (nextServiceCode) params.set("service", nextServiceCode);
        params.set("limit", "5");
        const pagesParam = serializePages(nextPages);
        if (pagesParam) params.set("pages", pagesParam);

        const res = await fetch(`/api/dashboard?${params.toString()}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as DashboardApiResponse;
        if (!res.ok) {
          setError(data.error ?? "Failed to load dashboard.");
          return;
        }
        setProviders(data.providers);
        setServices(data.services);
        setError(null);
        setLastUpdated(new Date().toISOString());
      } catch {
        setError("Network error while loading dashboard.");
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    filterRef.current = { search, serviceCode, pages };
  }, [search, serviceCode, pages]);

  useEffect(() => {
    if (searchInput === search) return;
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPages({});
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    void fetchDashboard(search, serviceCode, pages, true);
  }, [search, serviceCode, pages, fetchDashboard]);

  useEffect(() => {
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let closed = false;

    const startPolling = () => {
      if (pollTimer) return;
      setLiveStatus("polling");
      pollTimer = setInterval(() => {
        const current = filterRef.current;
        void fetchDashboard(current.search, current.serviceCode, current.pages, false);
      }, 3000);
    };

    const stopPolling = () => {
      if (!pollTimer) return;
      clearInterval(pollTimer);
      pollTimer = null;
    };

    const connect = () => {
      if (closed) return;
      source = new EventSource("/api/events");

      source.addEventListener("connected", () => {
        stopPolling();
        setLiveStatus("connected");
      });

      source.addEventListener("update", () => {
        const current = filterRef.current;
        void fetchDashboard(current.search, current.serviceCode, current.pages, false);
      });

      source.onerror = () => {
        startPolling();
      };
    };

    connect();

    return () => {
      closed = true;
      stopPolling();
      if (source) source.close();
    };
  }, [fetchDashboard]);

  function handleServiceChange(nextService: string) {
    setServiceCode(nextService);
    setPages({});
  }

  function handleResetFilters() {
    setSearchInput("");
    setSearch("");
    setServiceCode("");
    setPages({});
  }

  function handlePageChange(providerId: number, nextPage: number) {
    setPages((prev) => ({ ...prev, [providerId]: nextPage }));
  }

  return (
    <div>
      <div className="row-between">
        <div>
          <h1>Provider Dashboard</h1>
          <p className="muted">
            All 8 providers. Updates automatically when new leads, retries, or payment webhooks arrive.
          </p>
        </div>
        <div className="muted">
          Live updates:{" "}
          <span
            className={
              liveStatus === "connected"
                ? "status-ok"
                : liveStatus === "polling"
                ? "status-warn"
                : ""
            }
          >
            {liveStatus === "connected"
              ? "Connected (SSE)"
              : liveStatus === "polling"
              ? "Polling fallback"
              : "Connecting..."}
          </span>
          {lastUpdated ? ` | Last sync: ${formatDate(lastUpdated)}` : ""}
        </div>
      </div>

      <div className="box">
        <div className="filters">
          <div>
            <label htmlFor="dashboard-search" className="muted">
              Search leads
            </label>
            <br />
            <input
              id="dashboard-search"
              type="text"
              placeholder="Name, mobile, city, description"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="dashboard-service" className="muted">
              Service filter
            </label>
            <br />
            <select
              id="dashboard-service"
              value={serviceCode}
              onChange={(e) => handleServiceChange(e.target.value)}
            >
              <option value="">All services</option>
              {services.map((service) => (
                <option key={service.id} value={service.code}>
                  {service.name}
                </option>
              ))}
            </select>
          </div>

          <button type="button" className="btn-secondary" onClick={handleResetFilters}>
            Clear
          </button>

          <button
            type="button"
            className="btn-secondary"
            onClick={() => fetchDashboard(search, serviceCode, pages, true)}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {error && (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        )}
      </div>

      {providers.map((provider) => (
        <section key={provider.id} className="box">
          <div className="row-between">
            <h2>{provider.name}</h2>
            <div className="row muted">
              <span>
                Status:{" "}
                <span className={provider.isActive ? "status-ok" : "status-error"}>
                  {provider.isActive ? "Active" : "Inactive"}
                </span>
              </span>
              <span>
                Subscription:{" "}
                <span
                  className={
                    provider.subscriptionStatus === "active" ? "status-ok" : ""
                  }
                >
                  {provider.subscriptionStatus}
                </span>
              </span>
            </div>
          </div>

          <div className="stats-line">
            <span>
              <strong>Services:</strong>{" "}
              {provider.services.map((s) => s.name).join(", ") || "None"}
            </span>
            <span>
              <strong>Monthly quota:</strong> {provider.monthlyQuota}
            </span>
            <span>
              <strong>Total leads received:</strong> {provider.totalLeadsReceived}
            </span>
            <span>
              <strong>Used this cycle:</strong> {provider.usedQuota}
            </span>
            <span>
              <strong>Remaining quota:</strong>{" "}
              <span className={provider.remainingQuota === 0 ? "status-error" : ""}>
                {provider.remainingQuota}
              </span>
            </span>
          </div>

          {provider.leads.length === 0 ? (
            <p className="muted">No matching leads received.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Lead #</th>
                    <th>Customer</th>
                    <th>Mobile</th>
                    <th>City</th>
                    <th>Service</th>
                    <th>Description</th>
                    <th>Date Received</th>
                    <th>Email</th>
                  </tr>
                </thead>
                <tbody>
                  {provider.leads.map((lead) => (
                    <tr key={lead.assignmentId}>
                      <td>{lead.leadId}</td>
                      <td>{lead.customerName}</td>
                      <td>{lead.mobileNumber}</td>
                      <td>{lead.city}</td>
                      <td>{lead.serviceName}</td>
                      <td>{lead.description}</td>
                      <td>{formatDate(lead.assignedAt)}</td>
                      <td>
                        {lead.notificationStatus === "sent" && (
                          <span className="status-ok">Sent</span>
                        )}
                        {lead.notificationStatus === "failed" && (
                          <span
                            className="status-error"
                            title={lead.notificationError ?? "Email failed"}
                          >
                            Failed
                          </span>
                        )}
                        {lead.notificationStatus === "pending" && (
                          <span className="status-warn">Pending</span>
                        )}
                        {!lead.notificationStatus && "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {provider.totalMatchingLeads > 0 && (
            <div className="pagination">
              <button
                type="button"
                className="btn-secondary btn-small"
                disabled={provider.page <= 1}
                onClick={() => handlePageChange(provider.id, provider.page - 1)}
              >
                Previous
              </button>
              <span>
                Page {provider.page} of {provider.totalPages} ({provider.totalMatchingLeads}{" "}
                matching)
              </span>
              <button
                type="button"
                className="btn-secondary btn-small"
                disabled={provider.page >= provider.totalPages}
                onClick={() => handlePageChange(provider.id, provider.page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
