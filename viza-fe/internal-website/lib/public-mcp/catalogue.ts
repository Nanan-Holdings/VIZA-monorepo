/**
 * Public product catalogue for the VIZA MCP server and data API.
 *
 * Mirrors the product codes in `viza-be/agent-backend/src/config/visa-product-registry.ts`
 * (plus the three form schemas that registry reaches through aliases: AU_VISITOR_600,
 * EG_E_VISA, JP_TOURIST). Names and kinds only: no prices, no applicant data.
 */

export type PublicProductKind =
  | "visa"
  | "entry_permit"
  | "travel_authorization"
  | "arrival_declaration"
  | "departure_declaration";

export type PublicProduct = {
  code: string;
  /** Destination slug used across VIZA (`thailand`, `south_korea`, `us`, `uk`). */
  destination: string;
  kind: PublicProductKind;
  nameEn: string;
  nameZh: string;
  /** Where the official application lives, when VIZA only points to it. */
  officialUrl?: string;
};

const p = (product: PublicProduct): PublicProduct => product;

export const PUBLIC_PRODUCTS: readonly PublicProduct[] = [
  p({ code: "SG_ARRIVAL_CARD", destination: "singapore", kind: "arrival_declaration", nameEn: "Singapore SG Arrival Card", nameZh: "新加坡电子入境卡" }),
  p({ code: "SG_VISITOR_VISA", destination: "singapore", kind: "visa", nameEn: "Singapore Entry Visa", nameZh: "新加坡入境签证" }),
  p({ code: "MY_MDAC_ARRIVAL_CARD", destination: "malaysia", kind: "arrival_declaration", nameEn: "Malaysia Digital Arrival Card (MDAC)", nameZh: "马来西亚电子入境卡" }),
  p({ code: "MY_TOURIST_E_VISA", destination: "malaysia", kind: "visa", nameEn: "Malaysia Tourist eVISA", nameZh: "马来西亚旅游电子签证" }),
  p({ code: "TH_TDAC_ARRIVAL_CARD", destination: "thailand", kind: "arrival_declaration", nameEn: "Thailand Digital Arrival Card (TDAC)", nameZh: "泰国电子入境卡" }),
  p({ code: "TH_TOURIST_E_VISA", destination: "thailand", kind: "visa", nameEn: "Thailand Tourist e-Visa", nameZh: "泰国旅游电子签证" }),
  p({ code: "VN_E_VISA", destination: "vietnam", kind: "visa", nameEn: "Vietnam e-Visa", nameZh: "越南旅游电子签证" }),
  p({ code: "VN_PREARRIVAL_DECLARATION", destination: "vietnam", kind: "arrival_declaration", nameEn: "Vietnam Pre-Arrival Declaration", nameZh: "越南入境前申报" }),
  p({ code: "ID_B1_EVOA", destination: "indonesia", kind: "visa", nameEn: "Indonesia B1 e-VoA", nameZh: "印度尼西亚落地电子签证" }),
  p({ code: "ID_C1_TOURIST", destination: "indonesia", kind: "visa", nameEn: "Indonesia C1 Tourist Visa", nameZh: "印度尼西亚C1旅游签证" }),
  p({ code: "PH_ETRAVEL_ARRIVAL_CARD", destination: "philippines", kind: "arrival_declaration", nameEn: "Philippines eTravel Arrival", nameZh: "菲律宾电子入境申报" }),
  p({ code: "PH_ETRAVEL_DEPARTURE_CARD", destination: "philippines", kind: "departure_declaration", nameEn: "Philippines eTravel Departure", nameZh: "菲律宾电子出境申报" }),
  p({ code: "PH_TEMPORARY_VISITOR_VISA", destination: "philippines", kind: "visa", nameEn: "Philippines Temporary Visitor Visa", nameZh: "菲律宾临时访客签证" }),
  p({ code: "KR_E_ARRIVAL_CARD", destination: "south_korea", kind: "arrival_declaration", nameEn: "Korea e-Arrival Card", nameZh: "韩国电子入境卡" }),
  p({ code: "KR_C39_SHORT_TERM_VISIT", destination: "south_korea", kind: "visa", nameEn: "Korea C-3-9 Short-Term Visit Visa", nameZh: "韩国C-3-9短期旅游签证" }),
  p({ code: "KR_KETA", destination: "south_korea", kind: "travel_authorization", nameEn: "Korea K-ETA", nameZh: "韩国电子旅行许可", officialUrl: "https://www.k-eta.go.kr/portal/apply/index.do" }),
  p({ code: "JP_VISIT_JAPAN_WEB", destination: "japan", kind: "arrival_declaration", nameEn: "Japan Visit Japan Web", nameZh: "日本入境与海关申报" }),
  p({ code: "JP_TOURIST", destination: "japan", kind: "visa", nameEn: "Japan Short-Term Tourist Visa", nameZh: "日本短期旅游签证" }),
  p({ code: "TW_ENTRY_PERMIT", destination: "taiwan", kind: "entry_permit", nameEn: "Taiwan Entry Permit", nameZh: "台湾入境许可证" }),
  p({ code: "TW_ARRIVAL_CARD", destination: "taiwan", kind: "arrival_declaration", nameEn: "Taiwan Arrival Card", nameZh: "台湾网络入境卡", officialUrl: "https://twac.immigration.gov.tw/" }),
  p({ code: "IN_E_VISA", destination: "india", kind: "visa", nameEn: "India e-Tourist Visa", nameZh: "印度电子旅游签证" }),
  p({ code: "AE_TOURIST_VISA", destination: "united_arab_emirates", kind: "visa", nameEn: "UAE 5-Year Multiple-Entry Tourist Visa", nameZh: "阿联酋五年多次入境旅游签证" }),
  p({ code: "SA_E_VISA", destination: "saudi_arabia", kind: "visa", nameEn: "Saudi Arabia Tourist eVisa", nameZh: "沙特阿拉伯旅游电子签证" }),
  p({ code: "TR_E_VISA", destination: "turkey", kind: "visa", nameEn: "Türkiye Tourist e-Visa", nameZh: "土耳其旅游电子签证" }),
  p({ code: "EG_E_VISA", destination: "egypt", kind: "visa", nameEn: "Egypt e-Visa", nameZh: "埃及电子签证" }),
  p({ code: "KE_ETA", destination: "kenya", kind: "travel_authorization", nameEn: "Kenya eTA", nameZh: "肯尼亚电子旅行授权" }),
  p({ code: "AU_VISITOR_600", destination: "australia", kind: "visa", nameEn: "Australia Visitor Visa (subclass 600)", nameZh: "澳大利亚访客签证（600类）" }),
  p({ code: "CA_TRV", destination: "canada", kind: "visa", nameEn: "Canada Visitor Visa (TRV)", nameZh: "加拿大旅游访客签证" }),
  p({ code: "DS160", destination: "us", kind: "visa", nameEn: "U.S. Visitor Visa (DS-160)", nameZh: "美国访客签证申请表" }),
  p({ code: "US_ESTA", destination: "us", kind: "travel_authorization", nameEn: "U.S. ESTA", nameZh: "美国电子旅行授权", officialUrl: "https://esta.cbp.dhs.gov/" }),
  p({ code: "UK_STANDARD_VISITOR", destination: "uk", kind: "visa", nameEn: "UK Standard Visitor Visa", nameZh: "英国标准访客签证" }),
  p({ code: "UK_ETA", destination: "uk", kind: "travel_authorization", nameEn: "UK ETA", nameZh: "英国电子旅行许可", officialUrl: "https://www.gov.uk/guidance/apply-for-an-electronic-travel-authorisation-eta" }),
  p({ code: "EU_SCHENGEN_C_SHORT_STAY", destination: "france", kind: "visa", nameEn: "Schengen Short-Stay Visa (France)", nameZh: "法国申根短期旅游签证" }),
  p({ code: "EU_ETIAS", destination: "france", kind: "travel_authorization", nameEn: "EU ETIAS", nameZh: "欧洲旅行信息和授权", officialUrl: "https://travel-europe.europa.eu/etias_en" }),
];

const BY_CODE = new Map(PUBLIC_PRODUCTS.map((product) => [product.code, product]));

const CODE_ALIASES: Readonly<Record<string, string>> = {
  TDAC: "TH_TDAC_ARRIVAL_CARD",
  MDAC: "MY_MDAC_ARRIVAL_CARD",
  SGAC: "SG_ARRIVAL_CARD",
  VJW: "JP_VISIT_JAPAN_WEB",
  ETRAVEL: "PH_ETRAVEL_ARRIVAL_CARD",
  KETA: "KR_KETA",
  ESTA: "US_ESTA",
  ETIAS: "EU_ETIAS",
  B1_B2: "DS160",
  SCHENGEN: "EU_SCHENGEN_C_SHORT_STAY",
  SHORT_TERM_TOURISM_EVISA: "JP_TOURIST",
  STANDARD_VISITOR: "UK_STANDARD_VISITOR",
};

export function findProduct(input: string): PublicProduct | null {
  const key = input.trim().toUpperCase().replace(/[\s-]+/g, "_");
  return BY_CODE.get(key) ?? BY_CODE.get(CODE_ALIASES[key] ?? "") ?? null;
}

const DESTINATION_ALIASES: Readonly<Record<string, string>> = {
  korea: "south_korea",
  "south korea": "south_korea",
  usa: "us",
  "united states": "us",
  america: "us",
  "united kingdom": "uk",
  britain: "uk",
  england: "uk",
  uae: "united_arab_emirates",
  "united arab emirates": "united_arab_emirates",
  dubai: "united_arab_emirates",
  turkiye: "turkey",
  "türkiye": "turkey",
  schengen: "france",
  "hong kong": "hong_kong",
  "new zealand": "new_zealand",
  "sri lanka": "sri_lanka",
  "saudi arabia": "saudi_arabia",
  "south africa": "south_africa",
  "czech republic": "czech_republic",
  czechia: "czech_republic",
};

/** Normalises "South Korea", "south-korea", "KOREA" to the slug VIZA stores. */
export function normaliseDestination(input: string): string {
  const lowered = input.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  return DESTINATION_ALIASES[lowered] ?? lowered.replace(/ /g, "_");
}

export function productsForDestination(destination: string): PublicProduct[] {
  return PUBLIC_PRODUCTS.filter((product) => product.destination === destination);
}

/** Portal link that starts the free VIZA application for a product. */
export function applyUrl(product: PublicProduct): string {
  if (product.officialUrl) return product.officialUrl;
  if (product.code === "KR_E_ARRIVAL_CARD") return "https://app.viza.it.com/client/arrival-cards/south-korea";
  const country = product.destination === "us" ? "united_states" : product.destination === "uk" ? "united_kingdom" : product.destination;
  const visaType = product.code === "JP_TOURIST" ? "short_term_tourism_evisa" : product.code;
  const params = new URLSearchParams({ country, visaType });
  return `https://app.viza.it.com/client/application?${params.toString()}`;
}
