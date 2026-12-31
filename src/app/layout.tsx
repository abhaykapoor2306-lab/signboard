import type { Metadata } from "next";
import type { ReactNode } from "react";
import { APP_URL } from "@/lib/hosts";
import { Toasts } from "@/ui/kit";
import "./globals.css";

const name = process.env.PLATFORM_NAME ?? "Signboard";
export const metadata: Metadata = {
  title: { default: `${name}: websites, leads and marketing for small businesses`, template: `%s | ${name}` },
  description: "Describe your business and get a complete website, with enquiries, WhatsApp, SEO and ads run from the same place.",
  metadataBase: new URL(APP_URL),
};

export default function Root({ children }: { children: ReactNode }) {
  return <html lang="en"><body><Toasts>{children}</Toasts></body></html>;
}
