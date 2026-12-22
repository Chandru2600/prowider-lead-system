import { prisma } from "@/lib/prisma";
import { EnquiryForm } from "@/components/EnquiryForm";

export const dynamic = "force-dynamic";

export default async function RequestServicePage() {
  const services = await prisma.service.findMany({
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, description: true },
  });

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Request a Service
        </h1>
        <p className="text-sm text-slate-600">
          Submit your requirement below. Our system validates your enquiry, enforces duplicate
          protection at the database level, and automatically routes it to three eligible providers.
        </p>
      </div>

      <EnquiryForm services={services} />
    </div>
  );
}
