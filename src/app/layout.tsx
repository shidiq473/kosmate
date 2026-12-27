import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

const plusJakartaSans = localFont({
  src: "./fonts/PlusJakartaSans-Variable.woff2",
  variable: "--font-plus-jakarta",
  weight: "200 800",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "KosMate — Live Together. Manage Smarter.",
    template: "%s | KosMate",
  },
  description:
    "Platform manajemen kehidupan bersama untuk mahasiswa dan penghuni kos: pengeluaran bersama, pembagian tagihan akurat hingga Rp 1, pelunasan transparan, dan jadwal piket.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={plusJakartaSans.variable}>
      <body className="min-h-screen bg-canvas font-sans text-ink">
        {children}
      </body>
    </html>
  );
}
