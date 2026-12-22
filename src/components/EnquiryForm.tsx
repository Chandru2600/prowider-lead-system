"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, Loader2 } from "lucide-react";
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

  const selectedService = services.find((s) => s.id === serviceId);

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
      setServiceId("");
    } catch {
      setGlobalError("Network error. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_280px] gap-6 items-start">
      <div className="space-y-4 min-w-0">
        <form onSubmit={handleSubmit} noValidate className="gh-box overflow-hidden">
          <div className="gh-box-header text-sm font-semibold text-[#1f2328]">
            Enquiry details
          </div>

          <div className="p-5 space-y-4">
            {globalError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-[#ffcecb] bg-[#ffebe9] px-3.5 py-2.5 text-xs text-[#cf222e]"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{globalError}</span>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label htmlFor="customerName" className="block text-xs font-semibold text-[#1f2328]">
                  Customer name <span className="text-[#cf222e]">*</span>
                </label>
                <input
                  id="customerName"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className={`gh-input ${fieldErrors.customerName ? "border-[#cf222e] bg-[#ffebe9]/30" : ""}`}
                />
                {fieldErrors.customerName && (
                  <p className="text-xs text-[#cf222e]">{fieldErrors.customerName}</p>
                )}
              </div>

              <div className="space-y-1">
                <label htmlFor="mobile" className="block text-xs font-semibold text-[#1f2328]">
                  Mobile number (10 digits) <span className="text-[#cf222e]">*</span>
                </label>
                <input
                  id="mobile"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  placeholder="9999999999"
                  className={`gh-input font-mono tabular-nums ${
                    fieldErrors.mobile ? "border-[#cf222e] bg-[#ffebe9]/30" : ""
                  }`}
                />
                {fieldErrors.mobile && (
                  <p className="text-xs text-[#cf222e]">{fieldErrors.mobile}</p>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label htmlFor="city" className="block text-xs font-semibold text-[#1f2328]">
                  City <span className="text-[#cf222e]">*</span>
                </label>
                <input
                  id="city"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Bengaluru"
                  className={`gh-input ${fieldErrors.city ? "border-[#cf222e] bg-[#ffebe9]/30" : ""}`}
                />
                {fieldErrors.city && (
                  <p className="text-xs text-[#cf222e]">{fieldErrors.city}</p>
                )}
              </div>

              <div className="space-y-1">
                <label htmlFor="serviceId" className="block text-xs font-semibold text-[#1f2328]">
                  Service type <span className="text-[#cf222e]">*</span>
                </label>
                <select
                  id="serviceId"
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  className={`gh-input ${fieldErrors.serviceId ? "border-[#cf222e] bg-[#ffebe9]/30" : ""}`}
                >
                  <option value="">Select a service...</option>
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.serviceId && (
                  <p className="text-xs text-[#cf222e]">{fieldErrors.serviceId}</p>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="description" className="block text-xs font-semibold text-[#1f2328]">
                Description of requirement <span className="text-[#cf222e]">*</span>
              </label>
              <textarea
                id="description"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe scope, timeline, and key details..."
                className={`gh-input resize-y ${fieldErrors.description ? "border-[#cf222e] bg-[#ffebe9]/30" : ""}`}
              />
              {fieldErrors.description && (
                <p className="text-xs text-[#cf222e]">{fieldErrors.description}</p>
              )}
            </div>
          </div>

          <div className="px-5 py-3 border-t border-[#d8dee4] bg-[#f6f8fa] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-[#656d76]">
              Validated client &amp; server with Zod. Unique on{" "}
              <code className="font-mono text-[#1f2328]">(mobile, serviceId)</code>.
            </span>
            <button type="submit" disabled={submitting} className="btn-primary shrink-0">
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Submitting...
                </>
              ) : (
                "Submit enquiry"
              )}
            </button>
          </div>
        </form>

        {result && (
          <div
            className={`rounded-md border p-4 space-y-2 ${
              result.status === "ALLOCATED"
                ? "border-[#aceebb] bg-[#dafbe1]/60"
                : "border-[#f2cc60] bg-[#fff8c5]/70"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {result.status === "ALLOCATED" ? (
                <CheckCircle2 className="h-5 w-5 text-[#1a7f37] shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Clock className="h-5 w-5 text-[#9a6700] shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="space-y-1.5 min-w-0">
                <h3
                  className={`text-sm font-semibold ${
                    result.status === "ALLOCATED" ? "text-[#1a7f37]" : "text-[#9a6700]"
                  }`}
                >
                  {result.status === "ALLOCATED"
                    ? "Distributed to 3 providers"
                    : "Saved as PENDING_ALLOCATION"}
                </h3>
                <p className="text-xs text-[#1f2328]">{result.message}</p>

                {result.assignedProviders.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {result.assignedProviders.map((prov) => (
                      <span
                        key={prov.name}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-mono border ${
                          prov.isMandatory
                            ? "bg-[#ddf4ff] text-[#0969da] border-[#b6e3ff]"
                            : "bg-white text-[#1f2328] border-[#d0d7de]"
                        }`}
                      >
                        {prov.name}
                        <span className="text-[10px] opacity-75">
                          {prov.isMandatory ? "mandatory" : "rotation"}
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                  <Link href="/dashboard" className="text-[#0969da] font-medium hover:underline">
                    View live on dashboard →
                  </Link>
                  <span className="font-mono text-[#656d76]">{result.leadId}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Sidebar metadata (GitHub New Issue style) */}
      <aside className="space-y-4">
        <div className="border-b border-[#d8dee4] pb-4 space-y-2">
          <h2 className="text-xs font-semibold text-[#1f2328]">Selected routing rule</h2>
          {selectedService ? (
            <div className="space-y-1">
              <div className="text-sm font-medium text-[#1f2328]">{selectedService.name}</div>
              <p className="text-xs text-[#656d76]">
                {selectedService.description ?? "Assigned to 3 eligible providers."}
              </p>
            </div>
          ) : (
            <p className="text-xs text-[#656d76]">
              Choose a service type to preview its mandatory and rotating provider pool.
            </p>
          )}
        </div>

        <div className="border-b border-[#d8dee4] pb-4 space-y-1.5">
          <h2 className="text-xs font-semibold text-[#1f2328]">Duplicate check</h2>
          <p className="text-xs text-[#656d76] leading-relaxed">
            Same mobile number cannot submit twice for the same service, enforced at PostgreSQL
            level with{" "}
            <code className="font-mono text-[#1f2328]">@@unique([mobile, serviceId])</code>.
            Different services are allowed.
          </p>
        </div>

        <div className="space-y-1.5">
          <h2 className="text-xs font-semibold text-[#1f2328]">Quota protection</h2>
          <p className="text-xs text-[#656d76] leading-relaxed">
            If a mandatory provider is inactive or has reached 10/10 leads, the enquiry is safely
            recorded as <code className="font-mono text-[#9a6700]">PENDING_ALLOCATION</code> with
            the reason stored.
          </p>
        </div>
      </aside>
    </div>
  );
}
