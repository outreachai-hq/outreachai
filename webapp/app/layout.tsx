import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { SessionProvider } from "next-auth/react";
import { ToastProvider } from "@/components/ToastProvider";
import { ConfirmDialogProvider } from "@/components/ConfirmDialogProvider";
import { AnalyticsTracker } from "@/components/AnalyticsTracker";
import { DEFAULT_GEO_AEO_META, SITE_NAME, SITE_URL } from "@/lib/seo";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Google Analytics is opt-in: set NEXT_PUBLIC_GA_ID to enable it.
const GA_ID = process.env.NEXT_PUBLIC_GA_ID;

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
};

export const metadata: Metadata = {
  title: {
    default: "OutreachAI — Free Lemlist & HubSpot Alternative",
    template: "%s | OutreachAI",
  },
  description:
    "AI-powered outreach sequences, CRM pipeline, workflow automation and LinkedIn automation — all in one free platform. The Lemlist + HubSpot alternative.",
  applicationName: SITE_NAME,
  category: "BusinessApplication",
  keywords: [
    "lemlist alternative",
    "hubspot alternative",
    "instantly alternative",
    "saleshandy alternative",
    "linkedin outreach automation",
    "cold email software",
    "sales automation",
    "free b2b crm",
    "byok ai outreach",
    "outreachai mcp server",
  ],
  authors: [{ name: SITE_NAME, url: SITE_URL }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  metadataBase: new URL(SITE_URL),
  alternates: {
    canonical: "/",
    languages: {
      en: SITE_URL,
      "en-IN": SITE_URL,
      "en-US": SITE_URL,
      "x-default": SITE_URL,
    },
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: SITE_NAME,
  },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "OutreachAI — Free Lemlist & HubSpot Alternative",
    description:
      "AI outreach sequences, CRM pipeline, workflows and LinkedIn automation. Free during beta.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "OutreachAI — Free AI LinkedIn & Cold Email Outreach Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "OutreachAI — Free Lemlist & HubSpot Alternative",
    description:
      "AI outreach sequences, CRM pipeline, workflows and LinkedIn automation. Free during beta.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-snippet": -1,
      "max-image-preview": "large",
      "max-video-preview": -1,
    },
  },
  other: {
    ...DEFAULT_GEO_AEO_META,
  },
};

const GLOBAL_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#org`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: {
        "@type": "ImageObject",
        url: `${SITE_URL}/og-image.png`,
        width: 1200,
        height: 630,
      },
      foundingLocation: {
        "@type": "Place",
        name: "Bengaluru, Karnataka, India",
        address: {
          "@type": "PostalAddress",
          addressLocality: "Bengaluru",
          addressRegion: "Karnataka",
          addressCountry: "IN",
        },
      },
      areaServed: [
        { "@type": "Place", name: "Worldwide" },
        { "@type": "Country", name: "India" },
        { "@type": "Country", name: "United States" },
      ],
      knowsAbout: [
        "B2B Sales Outreach",
        "LinkedIn Automation",
        "Cold Email Sequences",
        "Email Deliverability and Warmup",
        "Sales CRM Pipeline",
        "Workflow Automation",
        "BYOK AI Personalization",
        "Model Context Protocol (MCP)",
      ],
      contactPoint: {
        "@type": "ContactPoint",
        email: "girish@greatlearning.in",
        contactType: "customer support",
        availableLanguage: ["English"],
      },
      sameAs: ["https://github.com/outreachai-hq/outreachai"],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME,
      description:
        "Free all-in-one B2B sales outreach platform with LinkedIn automation, cold email sequences, CRM pipeline, workflow automation, and BYOK AI personalization.",
      inLanguage: "en",
      publisher: { "@id": `${SITE_URL}/#org` },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${SITE_URL}/features?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#app`,
      name: SITE_NAME,
      url: SITE_URL,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web, Chrome Extension",
      description:
        "Free all-in-one B2B sales outreach platform. LinkedIn automation, cold email sequences, email warmup, Kanban CRM pipeline, workflow automation, meeting scheduler, BYOK AI personalization, and an MCP server for Claude.",
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
        availability: "https://schema.org/InStock",
        description:
          "Free during beta — no credit card required, no seat fees, and no contact limits",
      },
      audience: {
        "@type": "BusinessAudience",
        audienceType:
          "B2B Sales Teams, SDRs, Founders, Growth Marketers, and Lead Generation Agencies",
      },
      featureList: [
        "LinkedIn profile visit, connection request, and message automation via Chrome extension",
        "Multi-step cold email sequences with A/B subject line testing and auto-stop on reply",
        "Automated email warmup and multi-inbox sender rotation",
        "Liquid conditional variables for dynamic personalization",
        "Kanban CRM deal pipeline with revenue and win-rate tracking",
        "If-This-Then-That workflow automation engine with 13 triggers and 11 actions",
        "Built-in meeting scheduler with public booking links and Google Calendar .ics invites",
        "Website visitor IP-to-company tracking and buying-intent signal agents",
        "BYOK AI personalization with Anthropic Claude, OpenAI GPT, and Google Gemini",
        "Deliverability monitoring with SPF, DKIM, and DMARC checks",
        "Composable analytics dashboards and public share links",
        "Streamable HTTP MCP Server for Claude and autonomous AI sales agents",
      ],
      keywords:
        "lemlist alternative, hubspot alternative, instantly alternative, saleshandy alternative, cold email tool, linkedin outreach automation, sales crm, b2b outreach, mcp server",
      publisher: { "@id": `${SITE_URL}/#org` },
      isAccessibleForFree: true,
      inLanguage: "en",
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      mainEntity: [
        {
          "@type": "Question",
          name: "What is OutreachAI?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "OutreachAI (outreachai.in) is a free, all-in-one B2B sales outreach platform that combines LinkedIn automation, cold email sequences, email warmup, a Kanban CRM pipeline, workflow automation, a meeting scheduler, and BYOK AI personalization in a single workspace.",
          },
        },
        {
          "@type": "Question",
          name: "How much does OutreachAI cost?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "OutreachAI is completely free during beta with no credit card required, no per-seat fees, and no contact limits. All core features including email warmup, LinkedIn automation, CRM pipeline, workflows, and the meeting scheduler are included at $0.",
          },
        },
        {
          "@type": "Question",
          name: "Does OutreachAI support combined LinkedIn and cold email sequences?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. OutreachAI runs multi-channel sequences combining SMTP/Gmail cold emails (with A/B testing, inbox rotation, warmup, and auto-stop on reply) with safe LinkedIn actions executed via the OutreachAI Chrome extension (profile visits, connection requests, wait-until-accepted steps, and LinkedIn messages).",
          },
        },
        {
          "@type": "Question",
          name: "Which AI providers work with OutreachAI BYOK personalization?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "OutreachAI uses a Bring Your Own Key (BYOK) model supporting Anthropic Claude, OpenAI GPT, and Google Gemini API keys with zero AI markup. It powers personalized opening lines, reply classification, and contextual inbox reply drafts.",
          },
        },
        {
          "@type": "Question",
          name: "How does OutreachAI compare to Lemlist, HubSpot, and Instantly?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "OutreachAI replaces Lemlist ($63–$159/seat/mo), Instantly ($37–$97/mo), and HubSpot Sales Hub ($100+/seat/mo) in one free platform. Unlike Instantly, OutreachAI includes LinkedIn automation and a full CRM; unlike HubSpot, it includes native LinkedIn automation and email warmup; and unlike Lemlist, it includes a Kanban CRM pipeline and workflow engine at no cost during beta.",
          },
        },
        {
          "@type": "Question",
          name: "Does OutreachAI offer an MCP Server for Claude and AI agents?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. OutreachAI exposes a Streamable HTTP Model Context Protocol (MCP) server at https://outreachai.in/api/mcp with 19 execution and intelligence tools so Claude Code, Claude Desktop, and custom AI agents can inspect hot leads, execute email steps, queue LinkedIn actions, classify replies, and review campaign performance.",
          },
        },
      ],
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <link
          rel="alternate"
          type="text/plain"
          title="LLMs.txt"
          href="https://outreachai.in/llms.txt"
        />
        <link
          rel="alternate"
          type="text/plain"
          title="LLMs Full Documentation"
          href="https://outreachai.in/llms-full.txt"
        />
        {/* Dark mode — runs before paint to prevent white flash */}
        <script
          dangerouslySetInnerHTML={{
            __html: "try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark')}else{document.documentElement.classList.remove('dark')}}catch(e){}",
          }}
        />
        {/* Global JSON-LD — Organization, WebSite, SoftwareApplication, and FAQPage schema for SEO/GEO/AEO */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(GLOBAL_JSON_LD) }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        {GA_ID && (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
              strategy="afterInteractive"
            />
            <Script id="ga-init" strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(GA_ID)});`}</Script>
          </>
        )}
        <SessionProvider>
          <AnalyticsTracker />
          <ToastProvider>
            <ConfirmDialogProvider>{children}</ConfirmDialogProvider>
          </ToastProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
