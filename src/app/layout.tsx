import type { Metadata } from "next";
import { IBM_Plex_Sans, JetBrains_Mono } from "next/font/google";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "prowider / lead-router — Automatic Lead Distribution",
  description:
    "Automated lead distribution platform with strict allocation rules, PostgreSQL transactional concurrency, real-time SSE dashboard, and signed payment webhooks.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${ibmPlexSans.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen flex flex-col bg-white text-[#1f2328] antialiased">
        <Navbar />
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>
        <footer className="border-t border-[#d8dee4] bg-white mt-8">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#656d76]">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[#1f2328]">prowider</span>
              <span>·</span>
              <span>Lead Generation &amp; Automatic Distribution System</span>
            </div>
            <div className="font-mono text-[11px] text-[#656d76]">
              next.js · postgresql · prisma · sse · hmac-sha256
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
