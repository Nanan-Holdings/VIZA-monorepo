import { matchesSearchText, normalizeSearchText } from "@/lib/utils";
import { isCountryLaunched } from "@/lib/launched-countries";

export type PopularVisaDestination = {
  id: string;
  country: string;
  countryName: string;
  countryNameZh: string;
  visaType: string;
  visaName: string;
  visaNameZh: string;
  description: string;
  descriptionZh: string;
  flag: string;
  region: string;
  supportLabel: string;
  kind?: "destination" | "group";
  href?: string;
  countryCount?: number;
  searchAliases?: string[];
  /** False for legacy catalogue rows that must remain displayable in history but not recommended. */
  recommendable?: boolean;
  /**
   * Listed in pickers but not selectable yet ("coming soon"). Existing
   * applications for this package still open normally; only new picks are blocked.
   */
  comingSoon?: boolean;
};

export type VisaDestinationRegionId =
  | "indonesia"
  | "vietnam"
  | "philippines"
  | "south-korea"
  | "north-america"
  | "south-america"
  | "middle-east"
  | "africa"
  | "schengen"
  | "europe-non-schengen"
  | "southeast-asia"
  | "east-asia"
  | "south-asia"
  | "oceania";

/**
 * Matches country names and explicit product aliases. Region/group aliases
 * allow product searches such as "eTravel" to resolve to one country entry.
 */
export function matchesVisaDestinationSearch(
  destinationItem: PopularVisaDestination,
  searchQuery: string,
): boolean {
  const normalizedSearch = normalizeSearchText(searchQuery);
  if (!normalizedSearch) return true;

  const isChinese = /\p{Script=Han}/u.test(normalizedSearch);
  const canMatchProductAliases = destinationItem.kind !== "group" || destinationItem.supportLabel === "Application categories";
  const productCandidates = normalizedSearch.length >= 4 && canMatchProductAliases
    ? [
        isChinese ? destinationItem.visaNameZh : destinationItem.visaName,
        ...(destinationItem.searchAliases ?? []),
      ]
    : [];
  return matchesSearchText(normalizedSearch, [
    isChinese ? destinationItem.countryNameZh : destinationItem.countryName,
    ...productCandidates,
  ]);
}

export type VisaDestinationRegionGroup = {
  id: VisaDestinationRegionId;
  name: string;
  nameZh: string;
  description: string;
  descriptionZh: string;
  flag: string;
  destinationIds: string[];
  href: string;
};

type DestinationInput = Omit<PopularVisaDestination, "id" | "kind" | "supportLabel"> & {
  id?: string;
  supportLabel?: string;
};

const VISITOR_INTAKE_SUPPORT_LABEL = "Visitor intake";
const SCHENGEN_VISA_TYPE = "EU_SCHENGEN_C_SHORT_STAY";

function slug(value: string): string {
  return value.toLowerCase().replace(/_/g, "-");
}

function destination(input: DestinationInput): PopularVisaDestination {
  return {
    ...input,
    id: input.id ?? `${slug(input.country)}-${slug(input.visaType)}`,
    kind: "destination",
    supportLabel: input.supportLabel ?? VISITOR_INTAKE_SUPPORT_LABEL,
  };
}

function schengenDestination(
  country: string,
  countryName: string,
  countryNameZh: string,
  flag: string,
): PopularVisaDestination {
  return destination({
    country,
    countryName,
    countryNameZh,
    visaType: SCHENGEN_VISA_TYPE,
    visaName: "Schengen Short-Stay Visa",
    visaNameZh: "申根短期签证",
    description: `Type C short-stay form for ${countryName} as main destination.`,
    descriptionZh: `以${countryNameZh}为主要目的地的申根 C 类短期签证表单。`,
    flag,
    region: "Schengen",
    supportLabel: "Schengen Type C",
    searchAliases: ["Schengen", "申根"],
  });
}

function sortDestinations(destinations: PopularVisaDestination[]): PopularVisaDestination[] {
  return [...destinations].sort((a, b) => a.countryName.localeCompare(b.countryName, "en"));
}

export const SCHENGEN_VISA_DESTINATIONS: PopularVisaDestination[] = sortDestinations([
  schengenDestination("austria", "Austria", "奥地利", "🇦🇹"),
  schengenDestination("belgium", "Belgium", "比利时", "🇧🇪"),
  schengenDestination("bulgaria", "Bulgaria", "保加利亚", "🇧🇬"),
  schengenDestination("croatia", "Croatia", "克罗地亚", "🇭🇷"),
  schengenDestination("czech_republic", "Czech Republic", "捷克", "🇨🇿"),
  schengenDestination("denmark", "Denmark", "丹麦", "🇩🇰"),
  schengenDestination("estonia", "Estonia", "爱沙尼亚", "🇪🇪"),
  schengenDestination("finland", "Finland", "芬兰", "🇫🇮"),
  schengenDestination("france", "France", "法国", "🇫🇷"),
  schengenDestination("germany", "Germany", "德国", "🇩🇪"),
  schengenDestination("greece", "Greece", "希腊", "🇬🇷"),
  schengenDestination("hungary", "Hungary", "匈牙利", "🇭🇺"),
  schengenDestination("iceland", "Iceland", "冰岛", "🇮🇸"),
  schengenDestination("italy", "Italy", "意大利", "🇮🇹"),
  schengenDestination("latvia", "Latvia", "拉脱维亚", "🇱🇻"),
  schengenDestination("liechtenstein", "Liechtenstein", "列支敦士登", "🇱🇮"),
  schengenDestination("lithuania", "Lithuania", "立陶宛", "🇱🇹"),
  schengenDestination("luxembourg", "Luxembourg", "卢森堡", "🇱🇺"),
  schengenDestination("malta", "Malta", "马耳他", "🇲🇹"),
  schengenDestination("netherlands", "Netherlands", "荷兰", "🇳🇱"),
  schengenDestination("norway", "Norway", "挪威", "🇳🇴"),
  schengenDestination("poland", "Poland", "波兰", "🇵🇱"),
  schengenDestination("portugal", "Portugal", "葡萄牙", "🇵🇹"),
  schengenDestination("romania", "Romania", "罗马尼亚", "🇷🇴"),
  schengenDestination("slovakia", "Slovakia", "斯洛伐克", "🇸🇰"),
  schengenDestination("slovenia", "Slovenia", "斯洛文尼亚", "🇸🇮"),
  schengenDestination("spain", "Spain", "西班牙", "🇪🇸"),
  schengenDestination("sweden", "Sweden", "瑞典", "🇸🇪"),
  schengenDestination("switzerland", "Switzerland", "瑞士", "🇨🇭"),
]);

export const NON_SCHENGEN_VISA_DESTINATIONS: PopularVisaDestination[] = sortDestinations([
  destination({
    country: "australia",
    countryName: "Australia",
    countryNameZh: "澳大利亚",
    visaType: "visitor_subclass_600",
    visaName: "Visitor Visa Subclass 600",
    visaNameZh: "600 类访客签证",
    description: "Visitor visa intake for tourism, family visits or short business visits.",
    descriptionZh: "适合旅游、探亲访友或短期商务访问的澳大利亚访客签证信息采集。",
    flag: "🇦🇺",
    region: "Oceania",
    searchAliases: ["澳洲", "Home Affairs", "ImmiAccount"],
  }),
  destination({
    country: "argentina",
    countryName: "Argentina",
    countryNameZh: "阿根廷",
    visaType: "tourist_visa_or_ave",
    visaName: "Tourist Visa / AVE",
    visaNameZh: "旅游签证 / 电子旅行授权",
    description: "Tourist visa or electronic travel authorization intake for Argentina travel.",
    descriptionZh: "适合阿根廷旅游签证或电子旅行授权路径的信息采集。",
    flag: "🇦🇷",
    region: "South America",
    searchAliases: ["AVE Argentina", "Argentina.gob.ar", "Cancilleria Argentina"],
  }),
  destination({
    country: "brazil",
    countryName: "Brazil",
    countryNameZh: "巴西",
    visaType: "visitor_visa_or_evisa",
    visaName: "Visitor Visa / eVisa",
    visaNameZh: "访客签证 / 电子签证",
    description: "Visitor visa or eVisa intake for Brazil tourism and short stays.",
    descriptionZh: "适合巴西旅游和短期停留的访客签证或电子签证信息采集。",
    flag: "🇧🇷",
    region: "South America",
    searchAliases: ["Brazil eVisa", "VFS Brazil", "MRE Brazil"],
    recommendable: false,
  }),
  destination({
    country: "cambodia",
    countryName: "Cambodia",
    countryNameZh: "柬埔寨",
    visaType: "tourist_evisa",
    visaName: "Tourist eVisa / e-Arrival",
    visaNameZh: "旅游电子签证 / 电子入境申报",
    description: "Tourist eVisa and Cambodia e-Arrival intake for short tourism visits.",
    descriptionZh: "适合短期旅游访问的柬埔寨电子签证和 e-Arrival 入境资料采集。",
    flag: "🇰🇭",
    region: "Asia",
    searchAliases: ["Cambodia e-Arrival", "arrival.gov.kh"],
  }),
  destination({
    country: "canada",
    countryName: "Canada",
    countryNameZh: "加拿大",
    visaType: "CA_TRV",
    visaName: "Tourist Visitor Visa (TRV)",
    visaNameZh: "访客签证",
    description: "Temporary resident visa intake for tourism; eTA eligibility is routed separately.",
    descriptionZh: "适合赴加拿大旅游的临时居民签证；eTA 资格另行分流。",
    flag: "🇨🇦",
    region: "North America",
    searchAliases: ["TRV", "IRCC"],
  }),
  destination({
    country: "chile",
    countryName: "Chile",
    countryNameZh: "智利",
    visaType: "tourist_visa",
    visaName: "Tourist Visa",
    visaNameZh: "旅游签证",
    description: "Tourist visa intake for Chile visitor travel where a visa is required.",
    descriptionZh: "适合需要签证时赴智利旅游访问的信息采集。",
    flag: "🇨🇱",
    region: "South America",
    searchAliases: ["Chile Consulado", "Chile tourist visa"],
  }),
  destination({
    country: "china",
    countryName: "China",
    countryNameZh: "中国",
    visaType: "tourist_l_visa",
    visaName: "Tourist Visa (L Visa)",
    visaNameZh: "L 类旅游签证",
    description: "Tourist L visa intake for mainland China visitor travel.",
    descriptionZh: "适合赴中国大陆旅游访问的 L 字旅游签证信息采集。",
    flag: "🇨🇳",
    region: "Asia",
    searchAliases: ["China L visa", "COVA", "visaforchina"],
  }),
  destination({
    country: "colombia",
    countryName: "Colombia",
    countryNameZh: "哥伦比亚",
    visaType: "check_mig_or_visitor_visa",
    visaName: "Check-Mig / Visitor Visa",
    visaNameZh: "入境预登记 / 访客签证",
    description: "Check-Mig pre-registration and visitor visa intake for Colombia travel.",
    descriptionZh: "适合哥伦比亚 Check-Mig 预登记和访客签证路径的信息采集。",
    flag: "🇨🇴",
    region: "South America",
    searchAliases: ["Check-Mig", "Migracion Colombia"],
  }),
  destination({
    country: "cuba",
    countryName: "Cuba",
    countryNameZh: "古巴",
    visaType: "dviajeros_entry_form",
    visaName: "D'Viajeros Entry Form",
    visaNameZh: "旅客入境申报",
    description: "D'Viajeros traveller information intake for Cuba entry.",
    descriptionZh: "适合古巴 D'Viajeros 旅客信息和入境申报资料采集。",
    flag: "🇨🇺",
    region: "North America",
    searchAliases: ["D'Viajeros", "DViajeros Cuba"],
  }),
  destination({
    country: "dominican_republic",
    countryName: "Dominican Republic",
    countryNameZh: "多米尼加共和国",
    visaType: "eticket_entry_exit",
    visaName: "e-Ticket Entry / Exit Form",
    visaNameZh: "电子入出境表",
    description: "Electronic entry and exit ticket intake for Dominican Republic travel.",
    descriptionZh: "适合多米尼加共和国电子入境和离境表的信息采集。",
    flag: "🇩🇴",
    region: "North America",
    searchAliases: ["Dominican Republic e-Ticket", "eticket migracion"],
  }),
  destination({
    country: "egypt",
    countryName: "Egypt",
    countryNameZh: "埃及",
    visaType: "evisa_tourism",
    visaName: "Tourist e-Visa",
    visaNameZh: "旅游电子签证",
    description: "Official e-Visa portal intake for tourism travel to Egypt.",
    descriptionZh: "基于埃及官方 e-Visa 入口的旅游签证信息采集。",
    flag: "🇪🇬",
    region: "Africa",
    searchAliases: ["visa2egypt", "Egypt e-Visa Portal"],
  }),
  destination({
    country: "india",
    countryName: "India",
    countryNameZh: "印度",
    visaType: "IN_E_VISA",
    visaName: "e-Tourist Visa",
    visaNameZh: "电子旅游签证",
    description: "Official e-Tourist Visa intake for recreation, sightseeing and eligible short tourist activities.",
    descriptionZh: "适合赴印度休闲、观光及其他符合条件的短期旅游活动。",
    flag: "🇮🇳",
    region: "Asia",
  }),
  destination({
    country: "indonesia",
    countryName: "Indonesia",
    countryNameZh: "印度尼西亚",
    visaType: "ID_C1_TOURIST",
    visaName: "C1 Tourist Single Entry eVisa",
    visaNameZh: "C1 单次入境旅游电子签证",
    description: "Official Indonesia eVisa tourist route for single-entry short stays.",
    descriptionZh: "通过印尼官方 eVisa 门户办理的单次入境短期旅游签证。",
    flag: "🇮🇩",
    region: "Asia",
    supportLabel: "Indonesia eVisa",
    searchAliases: ["Indonesia C1", "Tourist Single Entry", "evisa.imigrasi.go.id"],
    // Shown but not selectable until the C1 official account step is verified
    // end to end in production. Remove to reopen C1.
    comingSoon: true,
  }),
  destination({
    country: "indonesia",
    countryName: "Indonesia",
    countryNameZh: "印度尼西亚",
    visaType: "ID_B1_EVOA",
    visaName: "B1 e-VoA",
    visaNameZh: "B1 电子落地签",
    description: "Official Indonesia eVisa route for eligible short tourist arrivals.",
    descriptionZh: "通过印尼官方 eVisa 门户办理，适合符合条件旅客短期旅游入境。",
    flag: "🇮🇩",
    region: "Asia",
    supportLabel: "Indonesia e-VoA",
    searchAliases: ["Indonesia B1", "e-VoA", "eVOA", "Visa on Arrival", "evisa.imigrasi.go.id"],
  }),
  destination({
    country: "ireland",
    countryName: "Ireland",
    countryNameZh: "爱尔兰",
    visaType: "short_stay_c_visit_visa",
    visaName: "Short Stay C Visit Visa",
    visaNameZh: "短期 C 类访问签证",
    description: "Short stay visit or holiday visa intake for Ireland travel.",
    descriptionZh: "适合赴爱尔兰短期访问或旅游的 C 类签证信息采集。",
    flag: "🇮🇪",
    region: "Europe",
    searchAliases: ["Irish short stay C visa", "AVATS"],
  }),
  destination({
    country: "israel",
    countryName: "Israel",
    countryNameZh: "以色列",
    visaType: "eta_il_or_visitor_visa",
    visaName: "ETA-IL / Visitor Visa",
    visaNameZh: "电子旅行授权 / 访客签证",
    description: "ETA-IL or visitor visa intake for Israel short-stay travel.",
    descriptionZh: "适合以色列 ETA-IL 或短期访客签证路径的信息采集。",
    flag: "🇮🇱",
    region: "Middle East",
    searchAliases: ["ETA-IL", "Israel Population and Immigration Authority"],
  }),
  destination({
    country: "japan",
    countryName: "Japan",
    countryNameZh: "日本",
    visaType: "short_term_tourism_evisa",
    visaName: "Tourist Visa (Short-Term Stay)",
    visaNameZh: "短期停留旅游签证",
    description: "Japan eVISA or consular intake plus Visit Japan Web entry and customs preparation.",
    descriptionZh: "适合日本电子签证或领馆路径，并准备 Visit Japan Web 入境和海关资料。",
    flag: "🇯🇵",
    region: "Asia",
    searchAliases: ["Japan eVISA", "Visit Japan Web", "VJW", "JP_TOURIST"],
  }),
  destination({
    country: "japan",
    countryName: "Japan",
    countryNameZh: "日本",
    visaType: "JP_VISIT_JAPAN_WEB",
    visaName: "Visit Japan Web (Entry & Customs)",
    visaNameZh: "入境与海关申报",
    description: "Free online arrival and customs declaration for Japan. VIZA is an independent service, not the Japanese government website.",
    descriptionZh: "日本免费的在线入境与海关申报。VIZA 是独立服务，不是日本政府网站。",
    flag: "🇯🇵",
    region: "Asia",
    supportLabel: "Arrival declaration · compliance review",
    searchAliases: ["VJW", "Visit Japan Web", "Japan arrival declaration", "Japan customs declaration"],
  }),
  destination({
    country: "jordan",
    countryName: "Jordan",
    countryNameZh: "约旦",
    visaType: "evisa_or_visitor_visa",
    visaName: "eVisa / Visitor Visa",
    visaNameZh: "电子签证 / 访客签证",
    description: "eVisa or visitor visa intake for Jordan tourism travel.",
    descriptionZh: "适合约旦旅游访问的电子签证或访客签证信息采集。",
    flag: "🇯🇴",
    region: "Middle East",
    searchAliases: ["Jordan eVisa", "Jordan Pass"],
  }),
  destination({
    country: "kenya",
    countryName: "Kenya",
    countryNameZh: "肯尼亚",
    visaType: "KE_ETA",
    visaName: "Kenya Electronic Travel Authorisation (eTA)",
    visaNameZh: "电子旅行授权",
    description: "Online Kenya eTA application preparation and status tracking.",
    descriptionZh: "在线办理肯尼亚电子旅行授权；官方费用由 VIZA 按申请单独管理并跟踪申请结果。",
    flag: "🇰🇪",
    region: "Africa",
    supportLabel: "Electronic travel authorization",
    searchAliases: ["Kenya eTA", "Electronic Travel Authorisation", "etakenya"],
  }),
  destination({
    country: "laos",
    countryName: "Laos",
    countryNameZh: "老挝",
    visaType: "tourist_evisa",
    visaName: "Tourist eVisa",
    visaNameZh: "旅游电子签证",
    description: "Tourist eVisa intake for short tourism visits.",
    descriptionZh: "适合短期旅游访问的老挝电子签证信息采集。",
    flag: "🇱🇦",
    region: "Asia",
  }),
  destination({
    country: "malaysia",
    countryName: "Malaysia",
    countryNameZh: "马来西亚",
    visaType: "MY_MDAC_ARRIVAL_CARD",
    visaName: "Malaysia Digital Arrival Card",
    visaNameZh: "数字入境卡",
    description: "Malaysia Digital Arrival Card traveller declaration preparation.",
    descriptionZh: "适合马来西亚 MDAC 数字入境卡旅客申报资料准备。",
    flag: "🇲🇾",
    region: "Asia",
    searchAliases: ["MDAC", "Malaysia Digital Arrival Card"],
  }),
  destination({
    country: "maldives",
    countryName: "Maldives",
    countryNameZh: "马尔代夫",
    visaType: "tourist_visa_on_arrival",
    visaName: "Tourist Visa on Arrival",
    visaNameZh: "旅游落地签",
    description: "Arrival-card and tourism intake for Maldives visitor travel.",
    descriptionZh: "适合马尔代夫旅游落地签和入境资料准备的信息采集。",
    flag: "🇲🇻",
    region: "Asia",
  }),
  destination({
    country: "mexico",
    countryName: "Mexico",
    countryNameZh: "墨西哥",
    visaType: "visitor_visa_or_exemption",
    visaName: "Visitor Visa / Exemption",
    visaNameZh: "访客签证 / 豁免",
    description: "Visitor intake for Mexico visa or eligible exemption scenarios.",
    descriptionZh: "适合墨西哥访客签证或符合条件豁免场景的信息采集。",
    flag: "🇲🇽",
    region: "North America",
  }),
  destination({
    country: "morocco",
    countryName: "Morocco",
    countryNameZh: "摩洛哥",
    visaType: "visa_free_or_evisa",
    visaName: "Visitor Entry / eVisa",
    visaNameZh: "访客入境 / 电子签证",
    description: "Tourism intake for visa-free or eVisa routes where applicable.",
    descriptionZh: "适合摩洛哥免签或电子签证路径的信息采集。",
    flag: "🇲🇦",
    region: "Africa",
  }),
  destination({
    country: "nepal",
    countryName: "Nepal",
    countryNameZh: "尼泊尔",
    visaType: "tourist_visa_on_arrival",
    visaName: "Tourist Visa on Arrival",
    visaNameZh: "旅游落地签",
    description: "Tourist visa on arrival intake for Nepal travel.",
    descriptionZh: "适合尼泊尔旅游落地签的信息采集。",
    flag: "🇳🇵",
    region: "Asia",
  }),
  destination({
    country: "new_zealand",
    countryName: "New Zealand",
    countryNameZh: "新西兰",
    visaType: "visitor_visa",
    visaName: "Visitor Visa / NZeTA / NZTD",
    visaNameZh: "访客签证 / 电子旅行授权 / 旅客申报",
    description: "Visitor visa, NZeTA and New Zealand Traveller Declaration intake.",
    descriptionZh: "适合新西兰访客签证、NZeTA 和 NZTD 旅客申报资料采集。",
    flag: "🇳🇿",
    region: "Oceania",
    searchAliases: ["NZeTA", "NZTD", "New Zealand Traveller Declaration"],
  }),
  destination({
    country: "oman",
    countryName: "Oman",
    countryNameZh: "阿曼",
    visaType: "tourist_evisa",
    visaName: "Tourist eVisa",
    visaNameZh: "旅游电子签证",
    description: "Tourist eVisa intake for Oman visitor travel.",
    descriptionZh: "适合阿曼旅游访问的电子签证信息采集。",
    flag: "🇴🇲",
    region: "Middle East",
    searchAliases: ["Oman eVisa", "Royal Oman Police eVisa"],
  }),
  destination({
    country: "peru",
    countryName: "Peru",
    countryNameZh: "秘鲁",
    visaType: "tourist_visa",
    visaName: "Tourist Visa",
    visaNameZh: "旅游签证",
    description: "Tourist visa intake for Peru visitor travel where a visa is required.",
    descriptionZh: "适合需要签证时赴秘鲁旅游访问的信息采集。",
    flag: "🇵🇪",
    region: "South America",
    searchAliases: ["Peru tourist visa", "Gob.pe Peru visa"],
  }),
  destination({
    country: "philippines",
    countryName: "Philippines",
    countryNameZh: "菲律宾",
    visaType: "PH_ETRAVEL_ARRIVAL_CARD",
    visaName: "Philippines eTravel Arrival Card",
    visaNameZh: "电子入境卡",
    description: "Philippines eTravel arrival declaration intake for border, health, and customs information.",
    descriptionZh: "适合菲律宾 eTravel 入境申报，采集边检、健康和海关资料。",
    flag: "🇵🇭",
    region: "Asia",
    searchAliases: ["Philippines eTravel", "eTravel", "Philippines arrival card"],
  }),
  destination({
    country: "philippines",
    countryName: "Philippines",
    countryNameZh: "菲律宾",
    visaType: "PH_ETRAVEL_DEPARTURE_CARD",
    visaName: "Philippines eTravel Departure Card",
    visaNameZh: "电子出境卡",
    description: "Departure registration for Filipino travellers; foreign travellers can use supported customs and currency declaration branches without implying universal registration.",
    descriptionZh: "菲律宾籍旅客办理出境登记；外国旅客可按官网适用分支办理海关及货币申报，不代表所有外国旅客均须登记。",
    flag: "🇵🇭",
    region: "Asia",
    supportLabel: "Philippines eTravel",
    searchAliases: ["Philippines eTravel", "eTravel", "Philippines departure card"],
  }),
  destination({
    country: "qatar",
    countryName: "Qatar",
    countryNameZh: "卡塔尔",
    visaType: "hayya_a1_tourist_visa",
    visaName: "Hayya A1 Tourist Visa",
    visaNameZh: "A1 旅游签证",
    description: "Hayya tourist intake for Qatar visitor travel.",
    descriptionZh: "适合卡塔尔 Hayya A1 旅游签证的信息采集。",
    flag: "🇶🇦",
    region: "Middle East",
  }),
  destination({
    country: "russia",
    countryName: "Russia",
    countryNameZh: "俄罗斯",
    visaType: "unified_evisa",
    visaName: "Unified eVisa",
    visaNameZh: "统一电子签证",
    description: "Unified electronic visa intake for eligible short visits to Russia.",
    descriptionZh: "适合符合条件的俄罗斯短期访问统一电子签证信息采集。",
    flag: "🇷🇺",
    region: "Europe",
    searchAliases: ["Russia eVisa", "Unified e-visa", "evisa.kdmid.ru"],
    recommendable: false,
  }),
  destination({
    country: "saudi_arabia",
    countryName: "Saudi Arabia",
    countryNameZh: "沙特阿拉伯",
    visaType: "SA_E_VISA",
    visaName: "Tourist eVisa",
    visaNameZh: "旅游电子签证",
    description: "Tourist eVisa intake for Saudi Arabia visitor travel.",
    descriptionZh: "适合沙特阿拉伯旅游电子签证的信息采集。",
    flag: "🇸🇦",
    region: "Middle East",
  }),
  destination({
    country: "singapore",
    countryName: "Singapore",
    countryNameZh: "新加坡",
    visaType: "SG_ARRIVAL_CARD",
    visaName: "SG Arrival Card",
    visaNameZh: "入境卡",
    description: "SG Arrival Card traveller declaration and ICA submission preparation.",
    descriptionZh: "适合新加坡 SG Arrival Card 入境申报资料填写和 ICA 提交准备。",
    flag: "🇸🇬",
    region: "Asia",
    searchAliases: ["SG Arrival Card", "ICA Singapore", "SGAC"],
  }),
  destination({
    country: "south_africa",
    countryName: "South Africa",
    countryNameZh: "南非",
    visaType: "visitor_visa_tourism",
    visaName: "Visitor Visa",
    visaNameZh: "访客签证",
    description: "Visitor visa intake for tourism travel to South Africa.",
    descriptionZh: "适合赴南非旅游访问的签证信息采集。",
    flag: "🇿🇦",
    region: "Africa",
  }),
  destination({
    country: "south_korea",
    countryName: "South Korea",
    countryNameZh: "韩国",
    visaType: "KR_C39_SHORT_TERM_VISIT",
    visaName: "C-3 Visa / K-ETA",
    visaNameZh: "C-3 签证 / 电子旅行授权",
    description: "Short-stay visitor intake for South Korea travel.",
    descriptionZh: "适合韩国短期访问签证或 K-ETA 路径的信息采集。",
    flag: "🇰🇷",
    region: "Asia",
  }),
  destination({
    country: "south_korea",
    countryName: "South Korea",
    countryNameZh: "韩国",
    visaType: "KR_E_ARRIVAL_CARD",
    visaName: "Korea e-Arrival Card",
    visaNameZh: "韩国电子入境卡",
    description: "Korea e-Arrival Card traveller declaration for eligible foreign arrivals. It is separate from a visa or K-ETA.",
    descriptionZh: "韩国电子入境卡入境申报，适用于符合条件的外国旅客；与签证和 K-ETA 分开。",
    flag: "🇰🇷",
    region: "Asia",
    supportLabel: "Korea e-Arrival Card",
    searchAliases: [
      "Korea e-Arrival Card",
      "Korea Arrival Card",
      "e-Arrival Card",
      "e-arrivalcard.go.kr",
      "韩国入境卡",
      "韩国电子入境卡",
    ],
    href: "/client/arrival-cards/south-korea",
  }),
  destination({
    country: "sri_lanka",
    countryName: "Sri Lanka",
    countryNameZh: "斯里兰卡",
    visaType: "eta_tourism",
    visaName: "Tourist ETA",
    visaNameZh: "旅游电子旅行授权",
    description: "Tourist ETA intake for Sri Lanka visitor travel.",
    descriptionZh: "适合斯里兰卡旅游 ETA 的信息采集。",
    flag: "🇱🇰",
    region: "Asia",
  }),
  destination({
    country: "taiwan",
    countryName: "Taiwan",
    countryNameZh: "中国台湾",
    visaType: "TW_ENTRY_PERMIT",
    visaName: "Taiwan Online Entry Permit",
    visaNameZh: "台湾入境许可证",
    description: "Online entry permit application for mainland Chinese nationals residing abroad or in Hong Kong/Macau visiting Taiwan.",
    descriptionZh: "适合旅居海外或港澳的大陆地区人民申请来台观光入境许可证的信息采集。",
    flag: "🇹🇼",
    region: "Asia",
    searchAliases: ["taiwan", "台湾", "entry permit", "COA", "入境许可证"],
  }),
  destination({
    country: "tanzania",
    countryName: "Tanzania",
    countryNameZh: "坦桑尼亚",
    visaType: "tourist_evisa",
    visaName: "Tourist eVisa",
    visaNameZh: "旅游电子签证",
    description: "Tourist eVisa intake for Tanzania visitor travel.",
    descriptionZh: "适合坦桑尼亚旅游访问的电子签证信息采集。",
    flag: "🇹🇿",
    region: "Africa",
    searchAliases: ["Tanzania eVisa", "Immigration Tanzania"],
  }),
  destination({
    country: "thailand",
    countryName: "Thailand",
    countryNameZh: "泰国",
    visaType: "TH_TDAC_ARRIVAL_CARD",
    visaName: "Thailand Digital Arrival Card",
    visaNameZh: "数字入境卡",
    description: "Thailand Digital Arrival Card traveller declaration preparation.",
    descriptionZh: "适合泰国 TDAC 数字入境卡旅客申报资料准备。",
    flag: "🇹🇭",
    region: "Asia",
    searchAliases: ["TDAC", "Thailand Digital Arrival Card"],
  }),
  destination({
    country: "turkey",
    countryName: "Turkiye",
    countryNameZh: "土耳其",
    visaType: "TR_E_VISA",
    visaName: "Tourist e-Visa",
    visaNameZh: "旅游电子签证",
    description: "Official e-Visa intake for eligible tourist travel to Türkiye.",
    descriptionZh: "适合符合条件的土耳其旅游电子签证申请。",
    flag: "🇹🇷",
    region: "Europe / Asia",
    searchAliases: ["Turkey"],
  }),
  destination({
    country: "united_arab_emirates",
    countryName: "United Arab Emirates",
    countryNameZh: "阿联酋",
    visaType: "AE_TOURIST_VISA",
    visaName: "5-Year Multiple-Entry Tourist Visa",
    visaNameZh: "五年多次入境旅游签证",
    description: "ICP self-sponsored five-year multiple-entry tourist visa for stays of up to 90 days per year.",
    descriptionZh: "阿联酋 ICP 自助申请的五年多次入境旅游签证，每年最多停留 90 天。",
    flag: "🇦🇪",
    region: "Middle East",
    searchAliases: ["UAE", "Dubai", "Abu Dhabi", "迪拜", "阿布扎比"],
  }),
  destination({
    country: "united_kingdom",
    countryName: "United Kingdom",
    countryNameZh: "英国",
    visaType: "UK_STANDARD_VISITOR",
    visaName: "Standard Visitor Visa",
    visaNameZh: "标准访客签证",
    description: "Visitor route for tourism, family visits, business and short study.",
    descriptionZh: "适合旅游、探亲、商务和短期学习的访客路线。",
    flag: "🇬🇧",
    region: "Europe",
    supportLabel: "UKVI form",
    searchAliases: ["UK", "Britain", "England", "GOV.UK"],
  }),
  destination({
    country: "united_states",
    countryName: "United States",
    countryNameZh: "美国",
    visaType: "DS160",
    visaName: "B1/B2 Visitor Visa",
    visaNameZh: "B1/B2 访客签证",
    description: "DS-160 based tourism or business visitor workflow.",
    descriptionZh: "基于 DS-160 的旅游或商务访客申请流程。",
    flag: "🇺🇸",
    region: "North America",
    supportLabel: "DS-160 form",
    searchAliases: ["US", "USA", "B1/B2", "DS-160"],
  }),
  destination({
    country: "vietnam",
    countryName: "Vietnam",
    countryNameZh: "越南",
    visaType: "evisa_tourism",
    visaName: "Tourist eVisa",
    visaNameZh: "旅游电子签证",
    description: "Tourist eVisa intake for Vietnam visitor travel.",
    descriptionZh: "适合越南旅游电子签证的信息采集。",
    flag: "🇻🇳",
    region: "Asia",
  }),
  destination({
    country: "vietnam",
    countryName: "Vietnam",
    countryNameZh: "越南",
    visaType: "VN_PREARRIVAL_DECLARATION",
    visaName: "Pre-Arrival Information Declaration",
    visaNameZh: "入境前申报",
    description: "Official pre-arrival information declaration for eligible Vietnam arrivals.",
    descriptionZh: "适合符合条件旅客入境越南前填写的官方入境信息申报。",
    flag: "🇻🇳",
    region: "Asia",
    supportLabel: "Vietnam pre-arrival declaration",
    searchAliases: ["Vietnam arrival card", "Pre-arrival", "prearrival.immigration.gov.vn"],
  }),
]);

export const SCHENGEN_GROUP_DESTINATION: PopularVisaDestination = {
  id: "schengen-area",
  country: "schengen_area",
  countryName: "Schengen Area",
  countryNameZh: "申根区",
  visaType: SCHENGEN_VISA_TYPE,
  visaName: "Schengen Short-Stay Visa",
  visaNameZh: "申根短期签证",
  description: "Choose a main destination country inside the Schengen Area.",
  descriptionZh: "先进入申根国家列表，再选择主要目的地国家。",
  flag: "🇪🇺",
  region: "Schengen",
  supportLabel: "Schengen countries",
  kind: "group",
  href: "/client/destinations/schengen",
  countryCount: SCHENGEN_VISA_DESTINATIONS.length,
  searchAliases: SCHENGEN_VISA_DESTINATIONS.flatMap((destinationItem) => [
    destinationItem.countryName,
    destinationItem.countryNameZh,
    ...(destinationItem.searchAliases ?? []),
  ]),
};

const DESTINATION_REGION_INPUTS: Array<Omit<VisaDestinationRegionGroup, "destinationIds" | "href"> & { countries: string[] }> = [
  {
    id: "indonesia",
    name: "Indonesia",
    nameZh: "印度尼西亚",
    description: "Choose the Indonesia visa category you want to apply for, then load the matching form.",
    descriptionZh: "选择要申请的印尼签证类别，并加载对应申请表。",
    flag: "🇮🇩",
    countries: ["indonesia"],
  },
  {
    id: "vietnam",
    name: "Vietnam",
    nameZh: "越南",
    description: "Choose the Vietnam visa or arrival-card schema you want to complete.",
    descriptionZh: "选择要填写的越南签证或入境卡类别，并加载对应表单。",
    flag: "🇻🇳",
    countries: ["vietnam"],
  },
  {
    id: "philippines",
    name: "Philippines",
    nameZh: "菲律宾",
    description: "Choose the Philippines eTravel arrival or departure declaration you want to complete.",
    descriptionZh: "选择要填写的菲律宾 eTravel 入境或出境申报。",
    flag: "🇵🇭",
    countries: ["philippines"],
  },
  {
    id: "south-korea",
    name: "South Korea",
    nameZh: "韩国",
    description: "Choose the South Korea visa/K-ETA or e-Arrival Card workflow.",
    descriptionZh: "选择韩国签证/K-ETA 或电子入境卡流程。",
    flag: "🇰🇷",
    countries: ["south_korea"],
  },
  {
    id: "north-america",
    name: "North America",
    nameZh: "北美",
    description: "United States, Canada, Mexico, Caribbean and nearby visitor routes.",
    descriptionZh: "美国、加拿大、墨西哥、加勒比等北美访客签证和入境路线。",
    flag: "🇺🇸",
    countries: ["canada", "cuba", "dominican_republic", "mexico", "united_states"],
  },
  {
    id: "south-america",
    name: "South America",
    nameZh: "南美",
    description: "Argentina, Colombia, Chile, Peru and other South America visitor workflows.",
    descriptionZh: "阿根廷、哥伦比亚、智利、秘鲁等南美访客签证和入境路线。",
    flag: "🇦🇷",
    countries: ["argentina", "chile", "colombia", "peru"],
  },
  {
    id: "middle-east",
    name: "Middle East",
    nameZh: "中东",
    description: "Gulf and Middle East eVisa or visitor-entry workflows.",
    descriptionZh: "海湾及中东地区电子签证、访客入境资料采集。",
    flag: "🇦🇪",
    countries: ["israel", "jordan", "oman", "qatar", "saudi_arabia", "united_arab_emirates"],
  },
  {
    id: "africa",
    name: "Africa",
    nameZh: "非洲",
    description: "Africa tourist eVisa and visitor visa intake routes.",
    descriptionZh: "非洲旅游电子签证和访客签证信息采集路线。",
    flag: "🇪🇬",
    countries: ["egypt", "kenya", "morocco", "south_africa", "tanzania"],
  },
  {
    id: "schengen",
    name: "Schengen Area",
    nameZh: "申根区",
    description: "Choose the main Schengen destination for the shared Type C form.",
    descriptionZh: "进入申根国家列表，选择 C 类短期签证的主要目的地。",
    flag: "🇪🇺",
    countries: SCHENGEN_VISA_DESTINATIONS.map((destinationItem) => destinationItem.country),
  },
  {
    id: "europe-non-schengen",
    name: "Europe outside Schengen",
    nameZh: "欧洲非申根区",
    description: "European visitor routes that do not use the Schengen Type C form.",
    descriptionZh: "不使用申根 C 类表单的欧洲访客签证路线。",
    flag: "🇬🇧",
    countries: ["ireland", "turkey", "united_kingdom"],
  },
  {
    id: "southeast-asia",
    name: "Southeast Asia",
    nameZh: "东南亚",
    description: "ASEAN visitor entry, eVisa and short-stay workflows.",
    descriptionZh: "东南亚访客入境、电子签证和短期停留资料采集。",
    flag: "🇸🇬",
    countries: [
      "cambodia",
      "indonesia",
      "laos",
      "malaysia",
      "philippines",
      "singapore",
      "thailand",
      "vietnam",
    ],
  },
  {
    id: "east-asia",
    name: "East Asia",
    nameZh: "东亚",
    description: "China, Japan, Korea and Taiwan short-stay visitor workflows.",
    descriptionZh: "中国、日本、韩国、中国台湾等东亚短期访问签证或入境路线。",
    flag: "🇯🇵",
    countries: ["china", "japan", "south_korea", "taiwan"],
  },
  {
    id: "south-asia",
    name: "South Asia",
    nameZh: "南亚",
    description: "South Asia tourist visa, ETA and arrival-card routes.",
    descriptionZh: "南亚旅游签证、ETA 和落地入境资料路线。",
    flag: "🇮🇳",
    countries: ["india", "maldives", "nepal", "sri_lanka"],
  },
  {
    id: "oceania",
    name: "Oceania",
    nameZh: "大洋洲",
    description: "Australia and New Zealand visitor visa workflows.",
    descriptionZh: "澳大利亚、新西兰访客签证资料采集。",
    flag: "🇦🇺",
    countries: ["australia", "new_zealand"],
  },
];

const SELECTABLE_VISA_DESTINATIONS = [
  ...NON_SCHENGEN_VISA_DESTINATIONS,
  ...SCHENGEN_VISA_DESTINATIONS,
].filter((destinationItem) => destinationItem.recommendable !== false);

function destinationIdsForCountries(countries: string[]): string[] {
  const countrySet = new Set(countries);
  return SELECTABLE_VISA_DESTINATIONS
    .filter((destinationItem) => countrySet.has(destinationItem.country))
    .map((destinationItem) => destinationItem.id);
}

/**
 * Region URLs are presentation slugs while package rows use stable country
 * keys. Keep that distinction explicit so the Korea country picker can use
 * `/client/destinations/south-korea` without creating a second country card
 * for `south_korea` on the East Asia page.
 */
function schemaChoiceCountryForRegionId(regionId: string): string | null {
  switch (regionId) {
    case "indonesia":
    case "vietnam":
    case "philippines":
      return regionId;
    case "south-korea":
    case "south_korea":
      return "south_korea";
    default:
      return null;
  }
}

function canonicalRegionId(regionId: string): string {
  return regionId === "south_korea" ? "south-korea" : regionId;
}

function regionGroupToDestination(group: VisaDestinationRegionGroup): PopularVisaDestination {
  const destinations = getVisaDestinationsForRegion(group.id);
  const schemaChoiceCountry = schemaChoiceCountryForRegionId(group.id);
  const isSchemaChoiceGroup = schemaChoiceCountry !== null;
  const isPhilippines = group.id === "philippines";
  return {
    id: `region-${group.id}`,
    country: schemaChoiceCountry ?? group.id,
    countryName: group.name,
    countryNameZh: group.nameZh,
    visaType: "REGION_GROUP",
    visaName: isPhilippines ? "Choose declaration category" : isSchemaChoiceGroup ? "Choose application category" : "Browse destination forms",
    visaNameZh: isPhilippines ? "选择申报类别" : isSchemaChoiceGroup ? "选择申请类别" : "浏览分区签证表单",
    description: group.description,
    descriptionZh: group.descriptionZh,
    flag: group.flag,
    region: group.name,
    supportLabel: isSchemaChoiceGroup ? "Application categories" : "Destination region",
    kind: "group",
    href: group.href,
    countryCount: destinations.length,
    // Only a single-country category group (Indonesia, Vietnam, ...) answers
    // product searches such as "eTravel". Member country names are never
    // aliases: a country search must return that country alone, not also the
    // region that contains it.
    searchAliases: isSchemaChoiceGroup
      ? destinations.flatMap((destinationItem) => [
          destinationItem.visaName,
          destinationItem.visaNameZh,
          ...(destinationItem.searchAliases ?? []),
        ])
      : [],
  };
}

function groupMemberDestinations(destinationItem: PopularVisaDestination): PopularVisaDestination[] {
  if (destinationItem.id === SCHENGEN_GROUP_DESTINATION.id) return SCHENGEN_VISA_DESTINATIONS;
  if (destinationItem.id.startsWith("region-")) {
    return getVisaDestinationsForRegion(destinationItem.id.slice("region-".length));
  }
  return [];
}

/**
 * Whether a client can pick this destination now. A country is pickable when
 * it is launched (`lib/launched-countries.ts`); a group when at least one of
 * its member countries is.
 */
export function isVisaDestinationLaunched(destinationItem: PopularVisaDestination): boolean {
  if (destinationItem.kind === "group") {
    return groupMemberDestinations(destinationItem).some((member) => isCountryLaunched(member.country));
  }
  return isCountryLaunched(destinationItem.country);
}

/** Whether a client can start a new application for this destination now. */
export function isVisaDestinationSelectable(destinationItem: PopularVisaDestination): boolean {
  return isVisaDestinationLaunched(destinationItem) && !destinationItem.comingSoon;
}

/**
 * The pickable subset of a destination list, for every place a client picks a
 * country. Not-launched countries are left out (no "coming soon" cards), and a
 * group's count covers only its launched members.
 */
export function filterLaunchedVisaDestinations(
  destinations: readonly PopularVisaDestination[],
): PopularVisaDestination[] {
  return destinations.flatMap((destinationItem) => {
    if (!isVisaDestinationLaunched(destinationItem)) return [];
    if (destinationItem.kind !== "group") return [destinationItem];
    const launchedMembers = groupMemberDestinations(destinationItem)
      .filter((member) => isCountryLaunched(member.country));
    return [{ ...destinationItem, countryCount: launchedMembers.length }];
  });
}

export const VISA_DESTINATION_REGION_GROUPS: VisaDestinationRegionGroup[] = DESTINATION_REGION_INPUTS.map((group) => ({
  id: group.id,
  name: group.name,
  nameZh: group.nameZh,
  description: group.description,
  descriptionZh: group.descriptionZh,
  flag: group.flag,
  destinationIds: group.id === "schengen"
    ? SCHENGEN_VISA_DESTINATIONS.map((destinationItem) => destinationItem.id)
    : destinationIdsForCountries(group.countries),
  href: group.id === "schengen" ? "/client/destinations/schengen" : `/client/destinations/${group.id}`,
}));

const INDONESIA_DESTINATION_GROUP = VISA_DESTINATION_REGION_GROUPS.find((group) => group.id === "indonesia");
const VIETNAM_DESTINATION_GROUP = VISA_DESTINATION_REGION_GROUPS.find((group) => group.id === "vietnam");
const PHILIPPINES_DESTINATION_GROUP = VISA_DESTINATION_REGION_GROUPS.find((group) => group.id === "philippines");

export const FEATURED_VISA_DESTINATIONS: PopularVisaDestination[] = [
  ...(INDONESIA_DESTINATION_GROUP ? [regionGroupToDestination(INDONESIA_DESTINATION_GROUP)] : []),
  ...(VIETNAM_DESTINATION_GROUP ? [regionGroupToDestination(VIETNAM_DESTINATION_GROUP)] : []),
  ...(PHILIPPINES_DESTINATION_GROUP ? [regionGroupToDestination(PHILIPPINES_DESTINATION_GROUP)] : []),
]
  .filter((destinationItem): destinationItem is PopularVisaDestination => Boolean(destinationItem));

export const DESTINATION_REGION_GROUP_DESTINATIONS: PopularVisaDestination[] =
  VISA_DESTINATION_REGION_GROUPS
    .filter((group) => !schemaChoiceCountryForRegionId(group.id))
    .map(regionGroupToDestination);

export const POPULAR_VISA_DESTINATIONS: PopularVisaDestination[] = [
  ...FEATURED_VISA_DESTINATIONS,
  ...DESTINATION_REGION_GROUP_DESTINATIONS,
];

export const SEARCHABLE_VISA_DESTINATIONS: PopularVisaDestination[] = sortDestinations([
  ...SELECTABLE_VISA_DESTINATIONS.filter((destinationItem) => destinationItem.country !== "philippines"),
  ...(INDONESIA_DESTINATION_GROUP ? [regionGroupToDestination(INDONESIA_DESTINATION_GROUP)] : []),
  ...(VIETNAM_DESTINATION_GROUP ? [regionGroupToDestination(VIETNAM_DESTINATION_GROUP)] : []),
  ...(PHILIPPINES_DESTINATION_GROUP ? [regionGroupToDestination(PHILIPPINES_DESTINATION_GROUP)] : []),
  ...DESTINATION_REGION_GROUP_DESTINATIONS,
]);

export type VisaDestinationCountryGroup = {
  /** Internal country code, unique across the catalogue. */
  key: string;
  countryName: string;
  countryNameZh: string;
  flag: string;
  region: string;
  /** Visa categories offered for this country, in catalogue order. */
  destinations: PopularVisaDestination[];
};

/**
 * Country-level view of the catalogue: one entry per country with its visa
 * categories nested. Used by the "add a destination" browser on
 * `/client/status`, which shows a card per country rather than per package.
 *
 * The 29 Schengen main-destination countries collapse into the single
 * `SCHENGEN_GROUP_DESTINATION` entry — picking Schengen drills into
 * `/client/destinations/schengen` to choose the main destination first.
 */
export const VISA_DESTINATION_COUNTRY_GROUPS: VisaDestinationCountryGroup[] = (() => {
  const groups = new Map<string, VisaDestinationCountryGroup>();
  for (const destinationItem of [...SELECTABLE_VISA_DESTINATIONS, SCHENGEN_GROUP_DESTINATION]) {
    const existing = groups.get(destinationItem.country);
    if (existing) {
      existing.destinations.push(destinationItem);
      continue;
    }
    groups.set(destinationItem.country, {
      key: destinationItem.country,
      countryName: destinationItem.countryName,
      countryNameZh: destinationItem.countryNameZh,
      flag: destinationItem.flag,
      region: destinationItem.region,
      destinations: [destinationItem],
    });
  }
  return [...groups.values()].sort((a, b) => a.countryName.localeCompare(b.countryName, "en"));
})();

/** `VISA_DESTINATION_COUNTRY_GROUPS` with only launched products, and no empty countries. */
export const LAUNCHED_VISA_DESTINATION_COUNTRY_GROUPS: VisaDestinationCountryGroup[] =
  VISA_DESTINATION_COUNTRY_GROUPS.flatMap((group) => {
    const destinations = filterLaunchedVisaDestinations(group.destinations);
    return destinations.length > 0 ? [{ ...group, destinations }] : [];
  });

/** Regions that have at least one country card, in catalogue order. */
export const VISA_DESTINATION_COUNTRY_REGIONS: string[] = [
  ...new Set(VISA_DESTINATION_COUNTRY_GROUPS.map((group) => group.region)),
].sort((a, b) => a.localeCompare(b, "en"));

/** Regions that have at least one launched country card. */
export const LAUNCHED_VISA_DESTINATION_COUNTRY_REGIONS: string[] = [
  ...new Set(LAUNCHED_VISA_DESTINATION_COUNTRY_GROUPS.map((group) => group.region)),
].sort((a, b) => a.localeCompare(b, "en"));

const COUNTRY_FLAGS = new Map(
  SELECTABLE_VISA_DESTINATIONS.map((destinationItem) => [
    destinationItem.country,
    destinationItem.flag,
  ]),
);

const LEGACY_COUNTRY_FLAGS = new Map([
  ["brazil", "🇧🇷"],
  ["russia", "🇷🇺"],
]);

const COUNTRY_NAMES = new Map(
  SELECTABLE_VISA_DESTINATIONS.map((destinationItem) => [
    destinationItem.country,
    destinationItem.countryName,
  ]),
);

const COUNTRY_NAMES_ZH = new Map(
  SELECTABLE_VISA_DESTINATIONS.map((destinationItem) => [
    destinationItem.country,
    destinationItem.countryNameZh,
  ]),
);

const LEGACY_COUNTRY_NAMES = new Map([
  ["brazil", "Brazil"],
  ["russia", "Russia"],
]);

const LEGACY_COUNTRY_NAMES_ZH = new Map([
  ["brazil", "巴西"],
  ["russia", "俄罗斯"],
]);

/**
 * Indonesia visa used when a link or package names only the country. The B1
 * e-VOA suits most travellers; the C1 visit visa must be chosen explicitly.
 */
export const DEFAULT_INDONESIA_VISA_TYPE = "ID_B1_EVOA";

const VISA_TYPE_LABELS: Record<string, string> = {
  tourist_b211a: "C1 Tourist Visa (formerly B211A)",
  B211A: "C1 Tourist Visa (formerly B211A)",
  ID_C1_TOURIST: "C1 Tourist Single Entry eVisa",
  ID_B1_EVOA: "B1 e-VoA",
  B1_B2: "DS-160 Visitor Visa",
  DS160: "DS-160 Visitor Visa",
  UK_STANDARD_VISITOR: "UK Standard Visitor Visa",
  EU_SCHENGEN_C_SHORT_STAY: "Schengen Short-Stay Visa",
  CA_TRV: "Tourist Visitor Visa (TRV)",
  IN_E_VISA: "e-Tourist Visa",
  SA_E_VISA: "Tourist eVisa",
  TR_E_VISA: "Tourist e-Visa",
  AE_TOURIST_VISA: "5-Year Multiple-Entry Tourist Visa",
  visitor_subclass_600: "Australia Visitor Visa Subclass 600",
  AU_VISITOR_600: "Australia Visitor Visa Subclass 600",
  EG_E_VISA: "Egypt Tourist eVisa",
  visitor_visa: "Visitor Visa",
  VN_E_VISA: "e-Visa",
  evisa_tourism: "Tourist eVisa",
  tourist_evisa: "Tourist eVisa",
  short_term_tourism_evisa: "Tourist Visa (Short-Term Stay)",
  JP_TOURIST: "Tourist Visa (Short-Term Stay)",
  regular_tourist_visa: "Tourist Visa",
  visa_exemption_or_evisa_tourism: "Tourism Entry / eVisa",
  tourist_visa_on_arrival: "Tourist Visa on Arrival",
  visitor_visa_or_exemption: "Visitor Visa / Exemption",
  visitor_visa_or_evisa: "Visitor Visa / eVisa",
  tourist_visa_or_ave: "Tourist Visa / AVE",
  tourist_visa: "Tourist Visa",
  tourist_l_visa: "Tourist Visa (L Visa)",
  check_mig_or_visitor_visa: "Check-Mig / Visitor Visa",
  dviajeros_entry_form: "D'Viajeros Entry Form",
  eticket_entry_exit: "e-Ticket Entry / Exit Form",
  short_stay_c_visit_visa: "Short Stay C Visit Visa",
  eta_il_or_visitor_visa: "ETA-IL / Visitor Visa",
  evisa_or_visitor_visa: "eVisa / Visitor Visa",
  eta_travel_authorization: "Electronic Travel Authorisation",
  unified_evisa: "Unified eVisa",
  TW_ENTRY_PERMIT: "Taiwan Online Entry Permit",
  visa_free_or_evisa: "Visitor Entry / eVisa",
  visa_free_14_days_or_evisa: "Visitor Entry / eVisa",
  hayya_a1_tourist_visa: "Hayya A1 Tourist Visa",
  entry_visa_or_visit_pass: "Entry Visa / Visit Pass",
  visitor_visa_tourism: "Visitor Visa",
  SG_ARRIVAL_CARD: "SG Arrival Card",
  MY_MDAC_ARRIVAL_CARD: "Malaysia Digital Arrival Card",
  TH_TDAC_ARRIVAL_CARD: "Thailand Digital Arrival Card",
  PH_ETRAVEL_ARRIVAL_CARD: "Philippines eTravel Arrival Card",
  PH_ETRAVEL_DEPARTURE_CARD: "Philippines eTravel Departure Card",
  VN_PREARRIVAL_DECLARATION: "Vietnam Pre-Arrival Information Declaration",
  KR_C39_SHORT_TERM_VISIT: "C-3 Visa / K-ETA",
  KR_E_ARRIVAL_CARD: "Korea e-Arrival Card",
  c3_or_keta: "C-3 Visa / K-ETA",
  JP_VISIT_JAPAN_WEB: "Visit Japan Web (Entry & Customs)",
  KE_ETA: "Kenya Electronic Travel Authorisation (eTA)",
  eta_tourism: "Tourist ETA",
  visa_exemption_or_tourist_visa: "Tourist Entry",
  evisa_tourism_business: "eVisa Tourism / Business",
  visa_free_or_tourist_visa: "Tourist Entry / Visa",
};

const VISA_TYPE_LABELS_ZH: Record<string, string> = {
  tourist_b211a: "C1 旅游签证（原 B211A）",
  B211A: "C1 旅游签证（原 B211A）",
  ID_C1_TOURIST: "C1 单次入境旅游电子签证",
  ID_B1_EVOA: "B1 电子落地签",
  B1_B2: "B1/B2 访客签证",
  DS160: "B1/B2 访客签证",
  UK_STANDARD_VISITOR: "英国标准访客签证",
  EU_SCHENGEN_C_SHORT_STAY: "申根短期签证",
  CA_TRV: "旅游访客签证",
  IN_E_VISA: "电子旅游签证",
  SA_E_VISA: "旅游电子签证",
  TR_E_VISA: "旅游电子签证",
  AE_TOURIST_VISA: "五年多次入境旅游签证",
  visitor_subclass_600: "澳大利亚 600 类访客签证",
  AU_VISITOR_600: "澳大利亚 600 类访客签证",
  EG_E_VISA: "埃及旅游电子签证",
  visitor_visa: "访客签证",
  VN_E_VISA: "电子签证",
  evisa_tourism: "旅游电子签证",
  tourist_evisa: "旅游电子签证",
  short_term_tourism_evisa: "短期停留旅游签证",
  JP_TOURIST: "短期停留旅游签证",
  regular_tourist_visa: "旅游签证",
  visa_exemption_or_evisa_tourism: "旅游入境 / 电子签证",
  tourist_visa_on_arrival: "旅游落地签",
  visitor_visa_or_exemption: "访客签证 / 豁免",
  visitor_visa_or_evisa: "访客签证 / 电子签证",
  tourist_visa_or_ave: "旅游签证 / 电子旅行授权",
  tourist_visa: "旅游签证",
  tourist_l_visa: "L 类旅游签证",
  check_mig_or_visitor_visa: "入境预登记 / 访客签证",
  dviajeros_entry_form: "旅客入境申报",
  eticket_entry_exit: "电子入出境表",
  short_stay_c_visit_visa: "短期 C 类访问签证",
  eta_il_or_visitor_visa: "电子旅行授权 / 访客签证",
  evisa_or_visitor_visa: "电子签证 / 访客签证",
  eta_travel_authorization: "电子旅行授权",
  unified_evisa: "统一电子签证",
  TW_ENTRY_PERMIT: "台湾入境许可证",
  visa_free_or_evisa: "访客入境 / 电子签证",
  visa_free_14_days_or_evisa: "访客入境 / 电子签证",
  hayya_a1_tourist_visa: "A1 旅游签证",
  entry_visa_or_visit_pass: "入境签证 / 访问准证",
  visitor_visa_tourism: "访客签证",
  SG_ARRIVAL_CARD: "入境卡",
  MY_MDAC_ARRIVAL_CARD: "数字入境卡",
  TH_TDAC_ARRIVAL_CARD: "数字入境卡",
  PH_ETRAVEL_ARRIVAL_CARD: "电子入境卡",
  PH_ETRAVEL_DEPARTURE_CARD: "电子出境卡",
  VN_PREARRIVAL_DECLARATION: "越南入境前申报",
  KR_C39_SHORT_TERM_VISIT: "C-3 签证 / 电子旅行授权",
  KR_E_ARRIVAL_CARD: "韩国电子入境卡",
  c3_or_keta: "C-3 签证 / 电子旅行授权",
  JP_VISIT_JAPAN_WEB: "入境与海关申报",
  KE_ETA: "电子旅行授权",
  eta_tourism: "旅游电子旅行授权",
  visa_exemption_or_tourist_visa: "旅游入境",
  evisa_tourism_business: "旅游 / 商务电子签证",
  visa_free_or_tourist_visa: "旅游入境 / 签证",
};

const REGION_LABELS_ZH: Record<string, string> = {
  Africa: "非洲",
  Asia: "亚洲",
  Europe: "欧洲",
  "Europe / Asia": "欧洲 / 亚洲",
  "Europe outside Schengen": "欧洲非申根区",
  "Middle East": "中东",
  "North America": "北美",
  Oceania: "大洋洲",
  Schengen: "申根区",
  "Schengen Area": "申根区",
  "South America": "南美",
  "Southeast Asia": "东南亚",
  "East Asia": "东亚",
  "South Asia": "南亚",
};

export function getPopularVisaDestination(destinationId: string): PopularVisaDestination | null {
  return SELECTABLE_VISA_DESTINATIONS.find((destinationItem) => destinationItem.id === destinationId) ?? null;
}

export function getVisaDestinationRegionGroup(regionId: string): VisaDestinationRegionGroup | null {
  const canonicalId = canonicalRegionId(regionId);
  return VISA_DESTINATION_REGION_GROUPS.find((group) => group.id === canonicalId) ?? null;
}

export function getVisaDestinationsForRegion(regionId: string): PopularVisaDestination[] {
  const group = VISA_DESTINATION_REGION_GROUPS.find((regionGroup) => regionGroup.id === canonicalRegionId(regionId));
  if (!group) return [];
  const destinationIdSet = new Set(group.destinationIds);
  return SELECTABLE_VISA_DESTINATIONS.filter((destinationItem) => destinationIdSet.has(destinationItem.id));
}

export function getDisplayVisaDestinationsForRegion(regionId: string): PopularVisaDestination[] {
  const destinations = getVisaDestinationsForRegion(regionId);
  const schemaChoiceCountries = new Set([
    "indonesia",
    "vietnam",
    "philippines",
    "south_korea",
  ]);

  // A country's own page must keep its separate visa/arrival-card choices.
  // Broader region pages show one country entry and defer that choice to the
  // dedicated country page.
  if (schemaChoiceCountryForRegionId(regionId) !== null) return destinations;

  const groupedCountries = new Set<string>();
  return destinations.flatMap((destinationItem) => {
    if (!schemaChoiceCountries.has(destinationItem.country)) return [destinationItem];
    if (groupedCountries.has(destinationItem.country)) return [];

    groupedCountries.add(destinationItem.country);
    const countryGroup = VISA_DESTINATION_REGION_GROUPS.find(
      (regionGroup) => schemaChoiceCountryForRegionId(regionGroup.id) === destinationItem.country,
    );
    return countryGroup ? [regionGroupToDestination(countryGroup)] : [destinationItem];
  });
}

export function getPopularVisaDestinationByPackage(country: string, visaType: string): PopularVisaDestination | null {
  const formVisaType = getFormVisaType(visaType);
  const normalizedVisaType = formVisaType.toLowerCase();
  const normalizedCountry = getCanonicalApplicationProductCountryForVisaType(
    country,
    formVisaType.trim().toLowerCase(),
  );
  return getIndexedValue(
    VISA_DESTINATION_BY_PACKAGE_INDEX,
    `${normalizedCountry}::${normalizedVisaType}`,
  ) ?? null;
}

export function getDestinationFlag(country: string): string {
  const canonicalCountry = getCanonicalVisaDestinationCountry(country);
  return COUNTRY_FLAGS.get(canonicalCountry) ?? LEGACY_COUNTRY_FLAGS.get(canonicalCountry) ?? "🌐";
}

export function getDestinationDisplayName(country: string): string {
  const canonicalCountry = getCanonicalVisaDestinationCountry(country);
  return COUNTRY_NAMES.get(canonicalCountry) ?? LEGACY_COUNTRY_NAMES.get(canonicalCountry) ?? country.replace(/_/g, " ");
}

export function getDestinationDisplayNameZh(country: string): string {
  const canonicalCountry = getCanonicalVisaDestinationCountry(country);
  return COUNTRY_NAMES_ZH.get(canonicalCountry) ?? LEGACY_COUNTRY_NAMES_ZH.get(canonicalCountry) ?? getDestinationDisplayName(country);
}

function isChineseDisplayLocale(locale?: string | null): boolean {
  return locale?.toLowerCase().startsWith("zh") ?? false;
}

export function getDestinationDisplayNameForLocale(country: string, locale?: string | null): string {
  return isChineseDisplayLocale(locale) ? getDestinationDisplayNameZh(country) : getDestinationDisplayName(country);
}

export function getVisaTypeDisplayName(visaType: string): string {
  return VISA_TYPE_LABELS[visaType] ?? visaType.replace(/_/g, " ");
}

export function getVisaTypeDisplayNameZh(visaType: string): string {
  return VISA_TYPE_LABELS_ZH[visaType] ?? getVisaTypeDisplayName(visaType);
}

export function getVisaTypeDisplayNameForLocale(visaType: string, locale?: string | null): string {
  return isChineseDisplayLocale(locale) ? getVisaTypeDisplayNameZh(visaType) : getVisaTypeDisplayName(visaType);
}

export function getVisaDestinationCountryName(
  destinationItem: Pick<PopularVisaDestination, "countryName" | "countryNameZh">,
  locale?: string | null,
): string {
  return isChineseDisplayLocale(locale) ? destinationItem.countryNameZh : destinationItem.countryName;
}

export function getVisaDestinationVisaName(
  destinationItem: Pick<PopularVisaDestination, "visaName" | "visaNameZh">,
  locale?: string | null,
): string {
  return isChineseDisplayLocale(locale) ? destinationItem.visaNameZh : destinationItem.visaName;
}

export function getVisaDestinationDescription(
  destinationItem: Pick<PopularVisaDestination, "description" | "descriptionZh">,
  locale?: string | null,
): string {
  return isChineseDisplayLocale(locale) ? destinationItem.descriptionZh : destinationItem.description;
}

export function getVisaDestinationRegionName(region: string, locale?: string | null): string {
  return isChineseDisplayLocale(locale) ? REGION_LABELS_ZH[region] ?? region : region;
}

export function getFormVisaType(visaType: string): string {
  const normalized = visaType.trim().toLowerCase().replace(/[\s/-]+/g, "_");
  if (
    normalized === "b1_b2" ||
    normalized === "b_1_b_2" ||
    normalized === "ds_160" ||
    normalized === "ds160"
  ) {
    return "DS160";
  }
  if (normalized === "tourist_b211a" || normalized === "b211a") return "B211A";
  return visaType;
}

function normalizeCountryLookup(value: string): string {
  return value.trim().toLowerCase().replace(/[\s/-]+/g, "_");
}

function normalizeCountryNameLookup(value: string): string {
  return value.toLowerCase().replace(/[\s/-]+/g, "_");
}

function hasOwnProperty<T>(record: Readonly<Record<string, T>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function buildFirstValueIndex<T>(entries: readonly (readonly [string, T])[]): Readonly<Record<string, T>> {
  const index = Object.create(null) as Record<string, T>;
  for (const [key, value] of entries) {
    if (!hasOwnProperty(index, key)) index[key] = value;
  }
  return Object.freeze(index);
}

function getIndexedValue<T>(index: Readonly<Record<string, T>>, key: string): T | undefined {
  return hasOwnProperty(index, key) ? index[key] : undefined;
}

// The catalogue is static at runtime. Keep these lookup records frozen so
// repeated status/home reads do not rescan every destination or recreate Sets.
const VISA_DESTINATION_BY_PACKAGE_INDEX = buildFirstValueIndex<PopularVisaDestination>(
  SELECTABLE_VISA_DESTINATIONS
    .map((destinationItem) => [
      `${destinationItem.country}::${getFormVisaType(destinationItem.visaType).toLowerCase()}`,
      destinationItem,
    ] as const),
);

const VISA_TYPE_DESTINATION_COUNTRY_INDEX = (() => {
  const countriesByVisaType = new Map<string, Set<string>>();

  for (const destinationItem of SELECTABLE_VISA_DESTINATIONS) {
    if (destinationItem.kind === "group") continue;
    const normalizedVisaType = getFormVisaType(destinationItem.visaType).trim().toLowerCase();
    if (!normalizedVisaType) continue;

    const countries = countriesByVisaType.get(normalizedVisaType) ?? new Set<string>();
    countries.add(destinationItem.country);
    countriesByVisaType.set(normalizedVisaType, countries);
  }

  const index = Object.create(null) as Record<string, string | null>;
  for (const [visaType, countries] of countriesByVisaType) {
    // A product may identify its country only when it is unambiguous.
    index[visaType] = countries.size === 1 ? [...countries][0] ?? null : null;
  }
  return Object.freeze(index);
})();

const CANONICAL_COUNTRY_ALIASES = buildFirstValueIndex<string>([
  ["america", "united_states"],
  ["england", "united_kingdom"],
  ["great_britain", "united_kingdom"],
  ["u_k", "united_kingdom"],
  ["uk", "united_kingdom"],
  ["united_states_of_america", "united_states"],
  ["us", "united_states"],
  ["usa", "united_states"],
  ["viet_nam", "vietnam"],
  ["vn", "vietnam"],
  ["越南", "vietnam"],
  ["巴西", "brazil"],
  ["brazil", "brazil"],
  ["俄罗斯", "russia"],
  ["russia", "russia"],
]);

const CANONICAL_COUNTRY_NAME_INDEX = buildFirstValueIndex<string>(
  SELECTABLE_VISA_DESTINATIONS.flatMap((destinationItem) => [
    [destinationItem.country, destinationItem.country] as const,
    [normalizeCountryNameLookup(destinationItem.countryName), destinationItem.country] as const,
    [normalizeCountryNameLookup(destinationItem.countryNameZh), destinationItem.country] as const,
  ]),
);

function getVisaTypeDestinationCountryFromNormalizedVisaType(normalizedVisaType: string): string | null {
  return getIndexedValue(VISA_TYPE_DESTINATION_COUNTRY_INDEX, normalizedVisaType) ?? null;
}

function getCanonicalApplicationProductCountryForVisaType(
  country: string,
  normalizedVisaType: string,
): string {
  return (
    getVisaTypeDestinationCountryFromNormalizedVisaType(normalizedVisaType) ??
    getCanonicalVisaDestinationCountry(country)
  );
}

/**
 * Resolve a product code to its country only when the catalogue contains that
 * exact visa type for one country. Dedicated products such as Philippines
 * eTravel and Vietnam Pre-Arrival are authoritative even when a stale link or
 * legacy application row carries the wrong country alongside the product.
 */
export function getVisaTypeDestinationCountry(visaType: string): string | null {
  const normalizedVisaType = getFormVisaType(visaType).trim().toLowerCase();
  if (!normalizedVisaType) return null;
  return getVisaTypeDestinationCountryFromNormalizedVisaType(normalizedVisaType);
}

export function getCanonicalApplicationProductCountry(
  country: string,
  visaType: string,
): string {
  return getCanonicalApplicationProductCountryForVisaType(
    country,
    getFormVisaType(visaType).trim().toLowerCase(),
  );
}

export function getCanonicalVisaDestinationCountry(country: string): string {
  const normalized = normalizeCountryLookup(country);
  return (
    getIndexedValue(CANONICAL_COUNTRY_ALIASES, normalized) ??
    getIndexedValue(CANONICAL_COUNTRY_NAME_INDEX, normalized) ??
    normalized
  );
}

export function getVisaDestinationKey(country: string, visaType: string): string {
  const formVisaType = getFormVisaType(visaType);
  return `${getCanonicalApplicationProductCountryForVisaType(
    country,
    formVisaType.trim().toLowerCase(),
  )}::${formVisaType.toLowerCase()}`;
}

/**
 * Join Chinese package labels without repeating a country suffix already
 * included in the product name (for example, 中国台湾 + 台湾入境许可证).
 *
 * Chinese destination labels may be more specific than the product label's
 * country wording, so checking only whether the visa label starts with the
 * full destination label is not enough. The longest suffix/prefix overlap
 * keeps the canonical destination label while removing only the duplicated
 * portion.
 */
function joinChineseVisaPackageTitle(countryName: string, visaName: string): string {
  const country = countryName.trim();
  const visa = visaName.trim();
  if (!country) return visa;
  if (!visa) return country;

  const maxOverlapLength = Math.min(country.length, visa.length);
  for (let overlapLength = maxOverlapLength; overlapLength >= 2; overlapLength -= 1) {
    const countrySuffix = country.slice(-overlapLength);
    const visaPrefix = visa.slice(0, overlapLength);
    if (countrySuffix.toLocaleLowerCase() === visaPrefix.toLocaleLowerCase()) {
      return `${country}${visa.slice(overlapLength)}`;
    }
  }

  return `${country}${visa}`;
}

export function getVisaPackageTitleZh(country: string, visaType: string): string {
  const destinationItem = getPopularVisaDestinationByPackage(country, visaType);
  if (destinationItem) {
    return joinChineseVisaPackageTitle(destinationItem.countryNameZh, destinationItem.visaNameZh);
  }
  return joinChineseVisaPackageTitle(getDestinationDisplayNameZh(country), getVisaTypeDisplayNameZh(visaType));
}

export function getVisaPackageTitle(country: string, visaType: string, locale?: string | null): string {
  if (isChineseDisplayLocale(locale)) return getVisaPackageTitleZh(country, visaType);

  const destinationItem = getPopularVisaDestinationByPackage(country, visaType);
  if (destinationItem) {
    if (
      destinationItem.country === "south_korea" &&
      getFormVisaType(visaType) === "KR_E_ARRIVAL_CARD"
    ) {
      return destinationItem.visaName;
    }
    return `${destinationItem.countryName} ${destinationItem.visaName}`;
  }
  return `${getDestinationDisplayName(country)} ${getVisaTypeDisplayName(visaType)}`;
}
