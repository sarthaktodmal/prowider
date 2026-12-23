import type { Metadata } from "next";
import Nav from "@/components/Nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prowider",
  description: "Lead generation and automatic distribution system",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body suppressHydrationWarning>
        <Nav />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
