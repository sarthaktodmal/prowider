"use client";

import { useState, type FormEvent } from "react";
import type { ServiceItem } from "@/lib/types";

type SubmitResponse = {
  leadId?: number;
  serviceName?: string;
  allocationStatus?: "assigned" | "pending_allocation";
  pendingReason?: string | null;
  assignedProviders?: Array<{ id: number; name: string }>;
  notifications?: { sent: number; failed: number };
  error?: string;
};

const EMPTY_FORM = {
  customerName: "",
  mobileNumber: "",
  city: "",
  serviceCode: "",
  description: "",
};

export default function RequestForm({ services }: { services: ServiceItem[] }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setResult(null);

    if (!form.serviceCode) {
      setError("Please select a service type.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });

      const data = (await response.json()) as SubmitResponse;
      if (!response.ok) {
        setError(data.error ?? "Failed to submit enquiry.");
        return;
      }

      setResult(data);
      setForm(EMPTY_FORM);
    } catch {
      setError("Network error while submitting enquiry.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="box form-box">
      <form onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="customerName">Customer Name</label>
          <input
            id="customerName"
            type="text"
            required
            value={form.customerName}
            onChange={(e) => setForm({ ...form, customerName: e.target.value })}
          />
        </div>

        <div className="field">
          <label htmlFor="mobileNumber">Mobile Number</label>
          <input
            id="mobileNumber"
            type="tel"
            required
            placeholder="10-digit mobile number"
            value={form.mobileNumber}
            onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
          />
        </div>

        <div className="field">
          <label htmlFor="city">City</label>
          <input
            id="city"
            type="text"
            required
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
          />
        </div>

        <div className="field">
          <label htmlFor="serviceCode">Service Type</label>
          <select
            id="serviceCode"
            required
            value={form.serviceCode}
            onChange={(e) => setForm({ ...form, serviceCode: e.target.value })}
          >
            <option value="">Select a service</option>
            {services.map((service) => (
              <option key={service.id} value={service.code}>
                {service.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="description">Description of the Requirement</label>
          <textarea
            id="description"
            required
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>

        <button type="submit" className="btn" disabled={submitting}>
          {submitting ? "Submitting..." : "Submit"}
        </button>
      </form>

      {error && (
        <div className="notice notice-error" role="alert">
          {error}
        </div>
      )}

      {result && result.allocationStatus === "assigned" && (
        <div className="notice notice-ok" role="status">
          <div>
            Enquiry #{result.leadId} saved for {result.serviceName} and assigned to:{" "}
            {result.assignedProviders?.map((p) => p.name).join(", ")}.
          </div>
          {result.notifications && result.notifications.failed > 0 && (
            <div className="status-warn">
              Email notifications: {result.notifications.sent} sent,{" "}
              {result.notifications.failed} failed (can be retried in Test Tools).
            </div>
          )}
        </div>
      )}

      {result && result.allocationStatus === "pending_allocation" && (
        <div className="notice notice-warn" role="status">
          <div>
            Enquiry #{result.leadId} saved for {result.serviceName}, marked as{" "}
            <strong>pending allocation</strong>.
          </div>
          <div>Reason: {result.pendingReason}</div>
        </div>
      )}
    </div>
  );
}
