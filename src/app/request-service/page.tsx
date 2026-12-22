import { prisma } from "@/lib/prisma";
import { EnquiryForm } from "@/components/EnquiryForm";

export const dynamic = "force-dynamic";

export default async function RequestServicePage() {
  let services: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
  }> = [];
  let dbError = false;

  try {
    services = await prisma.service.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, description: true },
    });
  } catch {
    dbError = true;
  }

  return (
    <div className="space-y-5">
      <div className="border-b border-[#d8dee4] pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-[#1f2328]">
          New service enquiry
        </h1>
        <p className="mt-1 text-sm text-[#656d76]">
          Submit a customer requirement to deduplicate and automatically distribute across three
          eligible providers.
        </p>
      </div>

      {dbError ? (
        <div className="rounded-md border border-[#ffcecb] bg-[#ffebe9] p-4 text-sm text-[#cf222e]">
          PostgreSQL is not connected yet. Set <code className="font-mono">DATABASE_URL</code> and{" "}
          <code className="font-mono">DIRECT_URL</code> in <code className="font-mono">.env</code>{" "}
          and seed the database to load service options.
        </div>
      ) : (
        <EnquiryForm services={services} />
      )}
    </div>
  );
}
