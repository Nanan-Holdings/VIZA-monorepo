import "../globals.css";
import "../../design-system/fonts.css";
import "../../design-system/tokens.css";
import "../../design-system/base.css";
import "../../design-system/motion.css";
import "../../design-system/chrome.css";
import "../../design-system/sections.css";
import "../../design-system/article.css";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { locales, type Locale } from "@/i18n";
import { CatalogueProvider } from "@/components/CatalogueProvider";
import { getPublishedCatalogue } from "@/lib/public-catalogue";
import Script from "next/script";
import { switzer, geist } from "../fonts";
import MotionScript from "@/design-system/motion/MotionScript";
import Reveal from "@/design-system/motion/Reveal";
import { PostHogAnalytics } from "@/components/PostHogAnalytics";
import { ENABLED_LOCALES, LOCALE_HTML_LANG, isLocale, localeDir } from "@/lib/locales";
import { ADDRESS, SAME_AS } from "@/lib/seo/site";

const gtmId = process.env.NEXT_PUBLIC_GTM_ID?.trim();
/* GA4 property 546131559 ("VIZA", in the Kelin Studio Analytics account).
   A constant with an env override rather than plain config, because the
   variable was not set in production and the whole GA4 block below therefore
   never rendered: viza.it.com's only measurement came from the GTM container,
   which fires a different property that nobody here can open. A missing
   environment variable is indistinguishable from a working install, and this
   is a public client-side value, so it belongs where a diff shows it. */
const gaMeasurementId =
  process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || "G-RKJ1ZKV7QK";
/* Microsoft Clarity project (session replay + heatmaps), under
   edward.zhang@kelin.studio. Constant with an env override for the same reason
   as the GA4 id above. /apply is wrapped in data-clarity-mask because it shows
   passport data; next.config.ts names *.clarity.ms in script-src/connect-src. */
const clarityProjectId =
  process.env.NEXT_PUBLIC_CLARITY_ID?.trim() || "ypb021bkpf";
/* PostHog project 662475 (US cloud): product analytics, session replay and
   exception capture. Constant with an env override for the same reason as the
   GA4 and Clarity ids above. This is the public, write-only client token that
   ships in every visitor's bundle, not a secret. Replay is never recorded on
   /apply or /contact; see components/PostHogAnalytics.tsx for how. Only
   initialises on viza.it.com and www.viza.it.com. */
const posthogToken =
  process.env.NEXT_PUBLIC_POSTHOG_TOKEN?.trim() || "phc_ykbi7hXZrmcm9kDYvsKMf3RgQ4yXPVAxC46WdBp5KiF5";

// Checkout completes on the portal origin, so GA4 has to be told these two
// hosts are one session, otherwise the purchase is attributed to a referral
// from viza.it.com instead of to the campaign that actually paid for the visit.
// Keep this list identical to the portal's `lib/analytics.ts`.
const analyticsLinkerDomains = (
  process.env.NEXT_PUBLIC_ANALYTICS_LINKER_DOMAINS ?? "viza.it.com,app.viza.it.com"
)
  .split(",")
  .map((domain) => domain.trim())
  .filter(Boolean);
const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://viza.it.com").replace(/\/$/, "");
const portalUrl = (process.env.NEXT_PUBLIC_PORTAL_URL ?? "https://app.viza.it.com").replace(/\/$/, "");
const portalHostname = (() => { try { return new URL(portalUrl).hostname; } catch { return ""; } })();

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": ["Organization", "TravelAgency"],
  "@id": `${siteUrl}/#organization`,
  name: "VIZA",
  alternateName: ["VIZA AI", "viza.it.com"],
  legalName: "Kelin Studio Pte. Ltd.",
  parentOrganization: { "@type": "Organization", name: "Kelin Studio", url: "https://kelin.studio" },
  url: siteUrl,
  /* Without a description an agent reading the graph knows the entity is
     called VIZA and nothing about what it does, which is the difference
     between being listed and being recommended. */
  description:
    "VIZA is an AI-powered visa agency. It plans, files and tracks tourist, business, work, student and long-term visa applications, with human consultants reviewing every submission.",
  logo: `${siteUrl}/assets/viza-logo-black.svg`,
  address: { "@type": "PostalAddress", ...ADDRESS },
  ...(SAME_AS.length > 0 ? { sameAs: SAME_AS } : {}),
  contactPoint: [
    {
      "@type": "ContactPoint",
      telephone: "+65-8410-6368",
      contactType: "customer support",
      areaServed: ["SG", "CN"],
      availableLanguage: ["English", "Chinese"],
    },
  ],
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${siteUrl}/#website`,
  name: "VIZA",
  url: siteUrl,
  inLanguage: ENABLED_LOCALES.map((l) => LOCALE_HTML_LANG[l]),
  publisher: { "@id": `${siteUrl}/#organization` },
};

// Every page sets its own finished title, description, canonical, hreflang and
// social card through lib/seo/metadata.ts, so there is no title template here.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "VIZA | AI-powered visa applications",
  description:
    "VIZA is an AI-powered visa agency. Apply for tourist, business, work, student, and long-term visas with expert human oversight.",
};

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!locales.includes(locale as Locale)) notFound();

  setRequestLocale(locale);
  const [messages, catalogue] = await Promise.all([getMessages(), getPublishedCatalogue()]);
  return (
    <html
      lang={isLocale(locale) ? LOCALE_HTML_LANG[locale] : "en"}
      dir={localeDir(locale)}
      suppressHydrationWarning
    >
      <head>
        <MotionScript />
        <link rel="preload" href="/fonts/inter-display/InterDisplay-Regular-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/inter-display/InterDisplay-Medium-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <Script id="redact-beta-url" strategy="beforeInteractive">
          {`
            (function () {
              function sanitizedLocation() {
                var url = new URL(window.location.href);
                url.searchParams.delete('beta');
                url.searchParams.delete('betaToken');
                return url.toString();
              }
              var initialUrl = new URL(window.location.href);
              var betaToken = (initialUrl.searchParams.get('betaToken') || initialUrl.searchParams.get('beta') || '').trim();
              if (betaToken) window.__vizaPendingBetaToken = betaToken.slice(0, 128);
              var cleanLocation = sanitizedLocation();
              window.__vizaAnalyticsPageLocation = sanitizedLocation;
              if (cleanLocation !== window.location.href) {
                window.history.replaceState(window.history.state, '', cleanLocation);
              }
            })();
          `}
        </Script>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
        {/* Markdown twin of the home page, for agents and language models that
            would rather read prose than execute a React bundle. Points at the
            one page that has a twin: advertising a .md that does not exist is
            worse than advertising none. */}
        <link rel="alternate" type="text/markdown" href="/index.md" />
        <link rel="preconnect" href="https://www.googletagmanager.com" />
        <link rel="preconnect" href={portalUrl} />
        <Script id="data-layer-init" strategy="beforeInteractive">
          {`window.dataLayer = window.dataLayer || [];`}
        </Script>
        {gtmId ? (
          <Script id="google-tag-manager" strategy="afterInteractive">
            {`
              (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
              new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
              j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
              'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
              })(window,document,'script','dataLayer','${gtmId}');
            `}
          </Script>
        ) : null}
        {gaMeasurementId ? (
          <>
            <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaMeasurementId}`} strategy="afterInteractive" />
            <Script id="google-analytics" strategy="afterInteractive">
              {`
                window.gtag = window.gtag || function(){ window.dataLayer.push(arguments); };
                window.gtag('js', new Date());
                window.gtag('config', '${gaMeasurementId}', {
                  linker: { domains: ${JSON.stringify(analyticsLinkerDomains)} },
                  page_location: window.__vizaAnalyticsPageLocation()
                });
              `}
            </Script>
          </>
        ) : null}
        {clarityProjectId !== "REPLACE_ME" ? (
          <Script id="microsoft-clarity" strategy="afterInteractive">
            {`
              (function(c,l,a,r,i,t,y){
                c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
                t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
                y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
              })(window,document,"clarity","script","${clarityProjectId}");
            `}
          </Script>
        ) : null}
        <Script id="marketing-click-tracking" strategy="afterInteractive">
          {`
            (function () {
              if (window.__vizaMarketingClickTracking) return;
              window.__vizaMarketingClickTracking = true;
              /* Same two-step send as lib/analytics.ts trackEvent: the plain object feeds the
                 PostHog mirror, and gtag("event") is what actually reaches GA4 (gtag.js ignores
                 plain dataLayer objects when there is no GTM container). */
              function ga4(name, params) {
                window.dataLayer = window.dataLayer || [];
                if (!window.gtag) window.gtag = function () { window.dataLayer.push(arguments); };
                window.gtag('event', name, params);
              }
              function push(event, params) {
                window.dataLayer = window.dataLayer || [];
                var full = Object.assign({
                  page_path: window.location.pathname,
                  page_location: window.__vizaAnalyticsPageLocation()
                }, params || {});
                window.dataLayer.push(Object.assign({ event: event }, full));
                try {
                  ga4(event, full);
                  if (event === 'contact_channel_click') ga4('contact_click', Object.assign({ method: full.channel }, full));
                } catch (err) {}
              }
              /* Ad click ids and UTMs of the landing, kept 90 days (first and last touch) and sent with the
                 contact form (components/ContactForm). Only written on a landing that carries one. */
              try {
                var q = new URLSearchParams(window.location.search);
                var keys = ['gclid','gbraid','wbraid','fbclid','ttclid','msclkid','utm_source','utm_medium','utm_campaign','utm_term','utm_content'];
                var t = {};
                keys.forEach(function (k) { var v = q.get(k); if (v) t[k] = v.slice(0, 200); });
                if (Object.keys(t).length) {
                  t.landing = window.location.pathname;
                  t.ts = Date.now();
                  var a = JSON.parse(localStorage.getItem('vz_attr') || '{}');
                  if (!a.first || Date.now() - a.first.ts > 7776e6) a.first = t;
                  a.last = t;
                  localStorage.setItem('vz_attr', JSON.stringify(a));
                }
              } catch (err) {}
              document.addEventListener('click', function (event) {
                var target = event.target;
                if (!target || !target.closest) return;
                var anchor = target.closest('a');
                if (!anchor || !anchor.href) return;
                try {
                  var url = new URL(anchor.href);
                  var label = anchor.getAttribute('aria-label') || (anchor.textContent || '').trim();
                  var country = url.searchParams.get('country') || anchor.dataset.country || undefined;
                  if (url.hostname === ${JSON.stringify(portalHostname)}) {
                    if (url.pathname.indexOf('/client/application') === 0) {
                      push('application_handoff', { destination_country: country });
                    } else {
                      push('portal_click', { link_text: label, destination_path: url.pathname });
                    }
                    return;
                  }
                  if (url.pathname === '/apply' || /\\/apply$/.test(url.pathname)) {
                    push('apply_start', { destination_country: country, link_text: label });
                    return;
                  }
                  if (url.protocol === 'tel:' || url.protocol === 'mailto:') {
                    push('contact_channel_click', {
                      channel: url.protocol.replace(':', ''),
                      link_text: label
                    });
                  } else if (url.hostname === 'wa.me' || url.hostname === 'api.whatsapp.com') {
                    push('contact_channel_click', { channel: 'whatsapp', link_text: label });
                  }
                } catch (err) {}
              }, true);
            })();
          `}
        </Script>
      </head>
      <body className={`${switzer.variable} ${geist.variable} font-sans antialiased`}>
        {gtmId ? (
          <noscript>
            <iframe
              src={`https://www.googletagmanager.com/ns.html?id=${gtmId}`}
              height="0"
              width="0"
              style={{ display: "none", visibility: "hidden" }}
            />
          </noscript>
        ) : null}
        <PostHogAnalytics token={posthogToken} />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <CatalogueProvider entries={catalogue}>{children}</CatalogueProvider>
        </NextIntlClientProvider>
        <Reveal />
      </body>
    </html>
  );
}
