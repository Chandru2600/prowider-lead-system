import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prowider — Lead Generation & Automatic Distribution",
  description:
    "Automated lead distribution platform with strict allocation rules, PostgreSQL transactional concurrency, real-time SSE dashboard, and signed payment webhooks.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col bg-slate-50 text-slate-900 antialiased">
        <Navbar />
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </main>
        <footer className="border-t border-slate-200 bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <span>Prowider — Lead Generation &amp; Automatic Distribution System</span>
            <span>Next.js · PostgreSQL · Prisma · SSE · HMAC Webhooks</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
