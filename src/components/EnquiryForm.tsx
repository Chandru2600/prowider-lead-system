"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, Loader2, Send } from "lucide-react";
import { z } from "zod";

interface ServiceOption {
  id: string;
  code: string;
  name: string;
  description: string | null;
}

const formSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters.")
    .max(100, "Customer name must be under 100 characters."),
  mobile: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Mobile number must be exactly 10 digits."),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters.")
    .max(80, "City must be under 80 characters."),
  serviceId: z.string().trim().min(1, "Please select a service."),
  description: z
    .string()
    .trim()
    .min(10, "Please describe your requirement (at least 10 characters).")
    .max(1000, "Description must be under 1000 characters."),
});

interface SubmitSuccessResponse {
  leadId: string;
  serviceName: string;
  status: "ALLOCATED" | "PENDING_ALLOCATION";
  pendingReason: string | null;
  assignedProviders: Array<{ name: string; isMandatory: boolean }>;
  message: string;
}

export function EnquiryForm({ services }: { services: ServiceOption[] }) {
  const [customerName, setCustomerName] = useState("");
  const [mobile, setMobile] = useState("");
  const [city, setCity] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [description, setDescription] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmitSuccessResponse | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setGlobalError(null);
    setResult(null);

    const parsed = formSchema.safeParse({
      customerName,
      mobile,
      city,
      serviceId,
      description,
    });

    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.fields) setFieldErrors(data.fields);
        setGlobalError(data.error ?? "Failed to submit enquiry.");
        return;
      }

      setResult(data as SubmitSuccessResponse);
      setCustomerName("");
      setCity("");
      setDescription("");
      // Keep mobile and service visible? Reset service so user can easily test same mobile + different service!
      setServiceId("");
    } catch {
      setGlobalError("Network error. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-5"
      >
        {globalError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-rose-600" />
            <div>{globalError}</div>
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="customerName" className="block text-sm font-medium text-slate-700">
              Customer Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="customerName"
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g. Aarav Sharma"
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500 ${
                fieldErrors.customerName ? "border-rose-400 bg-rose-50/40" : "border-slate-300"
              }`}
            />
            {fieldErrors.customerName && (
              <p className="text-xs text-rose-600">{fieldErrors.customerName}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="mobile" className="block text-sm font-medium text-slate-700">
              Mobile Number (10 digits) <span className="text-rose-500">*</span>
            </label>
            <input
              id="mobile"
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
              placeholder="9999999999"
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm tabular-nums outline-none focus:ring-2 focus:ring-indigo-500 ${
                fieldErrors.mobile ? "border-rose-400 bg-rose-50/40" : "border-slate-300"
              }`}
            />
            {fieldErrors.mobile && (
              <p className="text-xs text-rose-600">{fieldErrors.mobile}</p>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="city" className="block text-sm font-medium text-slate-700">
              City <span className="text-rose-500">*</span>
            </label>
            <input
              id="city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Bengaluru"
              className={`w-full rounded-lg border px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500 ${
                fieldErrors.city ? "border-rose-400 bg-rose-50/40" : "border-slate-300"
              }`}
            />
            {fieldErrors.city && (
              <p className="text-xs text-rose-600">{fieldErrors.city}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="serviceId" className="block text-sm font-medium text-slate-700">
              Service Type <span className="text-rose-500">*</span>
            </label>
            <select
              id="serviceId"
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500 ${
                fieldErrors.serviceId ? "border-rose-400 bg-rose-50/40" : "border-slate-300"
              }`}
            >
              <option value="">Select a service...</option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id}>
                  {svc.name}
                </option>
              ))}
            </select>
            {fieldErrors.serviceId && (
              <p className="text-xs text-rose-600">{fieldErrors.serviceId}</p>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="description" className="block text-sm font-medium text-slate-700">
            Description of Requirement <span className="text-rose-500">*</span>
          </label>
          <textarea
            id="description"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe your service requirement, timeline, and key details..."
            className={`w-full rounded-lg border px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500 ${
              fieldErrors.description ? "border-rose-400 bg-rose-50/40" : "border-slate-300"
            }`}
          />
          {fieldErrors.description && (
            <p className="text-xs text-rose-600">{fieldErrors.description}</p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
          <p className="text-xs text-slate-500">
            Duplicate rule: one enquiry per mobile number per service (different services allowed).
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60 transition-colors"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Submit Enquiry
              </>
            )}
          </button>
        </div>
      </form>

      {result && (
        <div
          className={`rounded-2xl border p-6 shadow-sm space-y-3 ${
            result.status === "ALLOCATED"
              ? "border-emerald-200 bg-emerald-50"
              : "border-amber-200 bg-amber-50"
          }`}
        >
          <div className="flex items-start gap-3">
            {result.status === "ALLOCATED" ? (
              <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <Clock className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1.5">
              <h3
                className={`text-base font-semibold ${
                  result.status === "ALLOCATED" ? "text-emerald-900" : "text-amber-900"
                }`}
              >
                {result.status === "ALLOCATED"
                  ? "Enquiry Distributed Successfully"
                  : "Enquiry Saved — Pending Allocation"}
              </h3>
              <p
                className={`text-sm ${
                  result.status === "ALLOCATED" ? "text-emerald-800" : "text-amber-800"
                }`}
              >
                {result.message}
              </p>

              {result.assignedProviders.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {result.assignedProviders.map((prov) => (
                    <span
                      key={prov.name}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border ${
                        prov.isMandatory
                          ? "bg-indigo-100 text-indigo-800 border-indigo-200"
                          : "bg-white text-slate-700 border-emerald-200"
                      }`}
                    >
                      {prov.name}
                      <span className="opacity-70">
                        ({prov.isMandatory ? "Mandatory" : "Rotation"})
                      </span>
                    </span>
                  ))}
                </div>
              )}

              <div className="pt-2 flex flex-wrap gap-3 text-xs font-medium">
                <Link
                  href="/dashboard"
                  className="underline text-slate-800 hover:text-indigo-700"
                >
                  View live update on Provider Dashboard →
                </Link>
                <span className="text-slate-500 font-mono">Lead ID: {result.leadId}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
