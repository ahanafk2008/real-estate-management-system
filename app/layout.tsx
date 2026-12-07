import type { Metadata } from "next";
import { headers } from "next/headers";
import { Libre_Caslon_Text, IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import localFont from "next/font/local";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { InlineScript } from "@/components/theme/inline-script";
import { themeInitScript } from "@/utils/theme";
import { LocaleProvider } from "@/components/i18n/locale-provider";
import { getMessages } from "@/lib/i18n/server";
import "./globals.css";

// Bengali-capable face for বাংলা mode, vendored (OFL) so builds stay offline.
// Latin text keeps the existing look; this family is only preferred under
// [lang="bn"] (see globals.css).
const notoSansBengali = localFont({
  src: "./fonts/NotoSansBengali-Variable.ttf",
  variable: "--font-bengali",
  weight: "100 900",
  display: "swap",
});

const libreCaslon = Libre_Caslon_Text({
  variable: "--font-libre-caslon",
  subsets: ["latin"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
  display: "swap",
});

const ibmPlexSans = IBM_Plex_Sans({
  variable: "--font-ibm-plex-sans",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Real Estate ERP",
    template: "%s · Real Estate ERP",
  },
  description: "Internal management system for a small real-estate company in Bangladesh.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const h = await headers();
  const nonce = h.get("x-csp-nonce") ?? "";
  const cspHeader = h.get("content-security-policy") || h.get("content-security-policy-report-only");
  if (process.env.NODE_ENV !== "production") {
    console.log(JSON.stringify({
      level: "debug",
      action: "layout:headers",
      xCspNoncePresent: !!nonce,
      xCspNonceLength: nonce.length,
      cspHeaderPresent: !!cspHeader,
      cspHeaderLength: cspHeader?.length ?? 0,
    }));
  }
  const { locale, messages } = await getMessages();
  return (
    <html
      lang={locale}
      className={`${libreCaslon.variable} ${ibmPlexSans.variable} ${ibmPlexMono.variable} ${notoSansBengali.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <InlineScript nonce={nonce} html={themeInitScript()} />
      </head>
      <body className="min-h-full bg-background text-foreground">
        <LocaleProvider locale={locale} messages={messages}>
          <ThemeProvider>{children}</ThemeProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
