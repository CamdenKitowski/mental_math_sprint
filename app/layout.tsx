import type { Metadata } from "next";
import "./globals.css";

const SITE_TITLE = "Arithmetic Sprint — Focused Mental Math Practice";
const SITE_DESCRIPTION =
  "Sharpen your arithmetic under pressure, review every answer, and track your best scores across timed mental math sprints.";
const FALLBACK_ORIGIN = "http://localhost:3000";

// Fonts load from Google Fonts with a plain stylesheet link.
// --font in styles/base.css names the family.
const GOOGLE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,300..800&display=swap";

/**
 * Where the site is served, for the canonical link and social images: SITE_URL
 * if set, otherwise the production address Vercel gives the build.
 */
function configuredOrigin(): URL {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  try {
    const origin = new URL(
      process.env.SITE_URL ?? (vercelHost ? `https://${vercelHost}` : FALLBACK_ORIGIN),
    );
    return origin.protocol === "http:" || origin.protocol === "https:"
      ? origin
      : new URL(FALLBACK_ORIGIN);
  } catch {
    return new URL(FALLBACK_ORIGIN);
  }
}

const origin = configuredOrigin();
const canonicalUrl = new URL("/", origin);
const socialImageUrl = new URL("/og.png", origin);

export const metadata: Metadata = {
  metadataBase: origin,
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: "Arithmetic Sprint",
  alternates: { canonical: canonicalUrl },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: canonicalUrl,
    siteName: "Arithmetic Sprint",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: socialImageUrl,
        width: 1731,
        height: 909,
        alt: "Arithmetic Sprint mental math trainer",
        type: "image/png",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: socialImageUrl,
        width: 1731,
        height: 909,
        alt: "Arithmetic Sprint mental math trainer",
        type: "image/png",
      },
    ],
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link rel="stylesheet" href={GOOGLE_FONTS_HREF} />
      </head>
      <body>{children}</body>
    </html>
  );
}
