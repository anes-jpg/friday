import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteNavigation, SiteFooter } from "@/components/product/site-chrome";
import "../product.css";

export const metadata: Metadata = {
  title: { default: "FRIDAY — Your voice. Your desktop. Your work.", template: "%s · FRIDAY" },
  description: "A voice-first Windows desktop operator. Bring your projects, review the plan, and follow the work from request to result.",
  robots: { index: false, follow: false },
  applicationName: "FRIDAY",
  icons: { icon: "/friday-logo.svg" },
  other: { "page-type": "software", "site-kind": "software" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" data-type="software"><body>
    <a className="skip-link" href="#main">Skip to content</a>
    <SiteNavigation />{children}<SiteFooter />
  </body></html>;
}
