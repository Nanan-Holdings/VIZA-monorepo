import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { staticPageMetadata } from "@/lib/seo/page-meta";
import SiteHeader from "@/design-system/sections/SiteHeader";
import SiteFooter from "@/design-system/sections/SiteFooter";
import PageHead from "@/design-system/sections/PageHead";
import SectionHead from "@/design-system/sections/SectionHead";
import FactTiles from "@/design-system/sections/FactTiles";
import CompareTable from "@/design-system/sections/CompareTable";
import FaqSection, { type FaqItem } from "@/design-system/sections/FaqSection";
import Button from "@/design-system/ui/Button";
import { MCP_URL, REPO_URL, MCP_CLIENTS, MCP_TOOLS, DATA_FACTS } from "@/lib/developers";
import "./developers.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return staticPageMetadata(params, "developers", "/developers");
}

export default async function DevelopersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("developersPage");
  const faq = t.raw("faq.items") as FaqItem[];
  const planRows = t.raw("plans.rows") as { label: string; values: string[] }[];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebAPI",
    name: "VIZA MCP server",
    description: t("lede"),
    url: "https://viza.it.com/developers",
    documentation: "https://viza.it.com/developers.md",
    provider: { "@type": "Organization", name: "VIZA", url: "https://viza.it.com" },
  };

  return (
    <>
      <SiteHeader />
      <main className="ds-main dev">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        <PageHead title={t("title")} lede={t("lede")} />

        <section className="ds-section ds-section--ruled">
          <div className="ds-container ds-stack">
            <FactTiles facts={DATA_FACTS.map((f) => ({ value: f.value, label: t(`facts.${f.key}`) }))} />
          </div>
        </section>

        <section className="ds-section" id="connect">
          <div className="ds-container ds-stack">
            <SectionHead title={t("connect.title")} lede={t("connect.lede")} />
            <div className="ds-card dev-url" data-reveal="">
              <p className="ds-small">{t("connect.urlLabel")}</p>
              <code className="dev-code dev-code--big">{MCP_URL}</code>
              <a className="dev-link" href={REPO_URL} target="_blank" rel="noopener">
                {t("connect.repo")}
              </a>
            </div>
            <ul className="dev-clients">
              {MCP_CLIENTS.map((client) => (
                <li key={client.key} className="ds-card dev-client" data-reveal="">
                  <p className="dev-client-name">{client.name}</p>
                  {client.command ? <code className="dev-code">{client.command}</code> : null}
                  <p className="ds-small">{t(`connect.clients.${client.key}`)}</p>
                  {client.link ? (
                    <a className="dev-link" href={client.link} target="_blank" rel="noopener">
                      {t("connect.oneClick")}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="ds-section ds-section--ruled" id="tools">
          <div className="ds-container ds-stack">
            <SectionHead title={t("tools.title")} lede={t("tools.lede")} />
            <div className="ds-card dev-table-wrap" data-reveal="">
              <table className="dev-table">
                <caption className="ds-sr">{t("tools.title")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("tools.colTool")}</th>
                    <th scope="col">{t("tools.colWhat")}</th>
                    <th scope="col">{t("tools.colPlan")}</th>
                  </tr>
                </thead>
                <tbody>
                  {MCP_TOOLS.map((tool) => (
                    <tr key={tool.name}>
                      <th scope="row"><code className="dev-code">{tool.name}</code></th>
                      <td>{t(`tools.items.${tool.name}`)}</td>
                      <td><span className={`dev-plan dev-plan--${tool.plan}`}>{t(`plans.${tool.plan}`)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ds-card dev-ask" data-reveal="">
              <p className="ds-small">{t("tools.tryLabel")}</p>
              <ul>
                {(t.raw("tools.examples") as string[]).map((example) => (
                  <li key={example}>{example}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="ds-section" id="plans">
          <div className="ds-container ds-stack">
            <SectionHead
              title={t("plans.title")}
              lede={t("plans.lede")}
              action={<Button href="/contact">{t("plans.cta")}</Button>}
            />
            <CompareTable caption={t("plans.title")} criteriaLabel={t("plans.criteria")} columns={[t("plans.free"), t("plans.pro")]} rows={planRows} />
            <p className="ds-small dev-note">{t("plans.privacy")}</p>
          </div>
        </section>

        <FaqSection title={t("faq.title")} lede={t("faq.lede")} items={faq} schema />
      </main>
      <SiteFooter />
    </>
  );
}
