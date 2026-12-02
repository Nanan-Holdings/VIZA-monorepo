import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ApplicationsIndex } from "@/app/client/status/applications-index";
import { getClientStatusIndexData } from "@/app/client/status/status-data";
import { CANONICAL_APPLICATION_FORM_PATH } from "@/lib/client/recent-application-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const dynamic = "force-dynamic";

function toQueryString(params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) query.append(key, item);
    }
  }
  return query.toString();
}

/**
 * The 申请 tab. A link that names an application or destination (country,
 * visaType, applicationId, ...) goes straight to the form. Without one, the
 * tab is a chooser: the client's applications by country, and a picker to
 * start a new one, which asks continue/start-new before opening a form.
 */
export default async function ApplicationChooserPage({
  searchParams,
}: {
  searchParams?: SearchParams;
}) {
  const query = toQueryString(searchParams ? await searchParams : {});
  if (query) redirect(`${CANONICAL_APPLICATION_FORM_PATH}?${query}`);

  const [t, locale, data] = await Promise.all([
    getTranslations("clientStatus"),
    getLocale(),
    getClientStatusIndexData(),
  ]);
  if (data.unavailable) throw new Error("Client applications are temporarily unavailable");
  if (!data.authenticated) redirect("/client/login");

  return <ApplicationsIndex data={data} locale={locale} t={t} expandedCountry={null} />;
}
