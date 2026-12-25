import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ZY4 Nexus — Unified Hosting Control Platform',
  description:
    'Next-generation control plane for game servers, containers, virtual machines, and multi-node infrastructure.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-obsidian-950 font-sans text-slate-100">
        {children}
      </body>
    </html>
  );
}
