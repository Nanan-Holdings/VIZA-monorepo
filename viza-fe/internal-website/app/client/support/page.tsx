import { SupportCenterClient } from "./support-center-client";
import { SUPPORT_REQUEST_VIEW_PARAM, SUPPORT_REQUEST_VIEW_VALUE } from "./support-links";

type SupportPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function SupportPage({ searchParams }: SupportPageProps) {
  const params = await searchParams;
  const openRequestForm = params[SUPPORT_REQUEST_VIEW_PARAM] === SUPPORT_REQUEST_VIEW_VALUE;
  return <SupportCenterClient initialView={openRequestForm ? "request" : "knowledge"} />;
}
