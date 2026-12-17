"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useLocale } from "next-intl";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowSquareOut as ExternalLink,
  ImageBroken as ImageOff,
  CircleNotch as Loader2,
  MapPin,
  ArrowsClockwise as RefreshCw,
  Star,
  X,
} from "@phosphor-icons/react";
import { ChatInput } from "@/components/client/companion/chat-input";
import { ChatMessage } from "@/components/client/companion/chat-message";
import { ClientErrorAlert } from "@/components/client/client-error-alert";
import { ScrollToBottomFab } from "@/components/client/companion/scroll-to-bottom-fab";
import { ThinkingIndicator } from "@/components/client/companion/thinking-indicator";
import type { TravelItineraryStateUpdate } from "@/components/client/travel/travel-itinerary-experience";
import {
  TRAVEL_ITINERARY_SHARE_PARAM,
  createTravelShareMessages,
  decodeTravelItinerarySharePayload,
  getTravelItineryRowsFromMessages,
  getTravelItineraryFromMessages,
  type TravelItinerarySharePayload,
} from "@/components/client/travel/travel-itinerary-data";
import { TravelPlannerForm } from "@/components/client/travel/travel-planner-form";
import { TravelSessionHistory } from "@/components/client/travel/travel-session-history";
import {
  findTravelAttraction,
  getTravelAttractionNamesForCity,
  getTravelCityCoordinates as getCuratedTravelCityCoordinates,
  getTravelCityImage,
} from "@/components/client/travel/travel-attraction-knowledge";
import type { TripMapPoint } from "@/components/client/travel/trip-route-map";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  FORM_PAYLOAD_PREFIX,
  buildTravelStateFromMessages,
  createInitialTravelState,
  createTravelFormMessage,
  getFieldQuestionForState,
  nextMissingField,
  toTravelPayload,
  type ChatLikeMessage,
  type FlightLegResult,
  type HotelStayResult,
  type ItineraryDay,
  type SelectedFlightOption,
  type SelectedHotelOption,
  type TravelState,
  type TravelField,
} from "@/lib/travel/planner";
import {
  LOCALE_COOKIE,
  isChineseLocale,
  normalizeInterfaceLocale,
  toTravelAgentLocale,
  type InterfaceLocale,
} from "@/lib/i18n/locale";
import type {
  TravelDestinationCard,
  TravelChatInputMessage,
  TravelChatMessage,
  TravelChatMessagePart,
  TravelPendingActionPreview,
  TravelQuickReply,
  TravelChatStatus,
} from "@/lib/travel/chat-types";
import {
  CURATED_CITIES_BY_COUNTRY,
  getCuratedCityLabel,
  CURATED_CITY_ZH_LABELS_BY_KEY,
} from "@/lib/travel/locations";
import {
  TRAVEL_PLACE_FALLBACK_IMAGE,
  type SupportedGoogleAttractionType,
  type TravelPlaceAttribution,
  type TravelPlaceCard,
  type TravelPlaceDetails,
} from "@/lib/travel/google-places";
import type { TravelGoogleEnrichedDestination } from "@/lib/travel/google-places-enrichment-types";
import { shouldHydrateRemoteTravelArchive } from "@/lib/travel/archive-hydration";
import { EVENT, currentRoute, track } from "@/lib/analytics/events";

const TravelItineraryExperience = dynamic(
  () =>
    import("@/components/client/travel/travel-itinerary-experience").then(
      (module) => module.TravelItineraryExperience
    ),
  {
    ssr: false,
    loading: () => <Skeleton className="h-full min-h-[420px] w-full" />,
  }
);

const TripRouteMap = dynamic(
  () =>
    import("@/components/client/travel/trip-route-map").then(
      (module) => module.TripRouteMap
    ),
  {
    ssr: false,
    loading: () => <Skeleton className="h-full min-h-[420px] w-full" />,
  }
);

type TravelChatClientProps = {
  applicationId?: string | null;
  embedded?: boolean;
};

type MapTarget = {
  id: string;
  kind: "route" | "city" | "hotel" | "hotspot";
  label: string;
  subtitle: string;
  localName?: string;
  intro?: string;
  countryLabel?: string;
  recommendedDays?: string;
  imageSrc: string;
  lat: number;
  lng: number;
  city?: string;
  source?: "google";
  placeCard?: TravelPlaceCard;
  placeId?: string;
  rating?: number | null;
  reviewCount?: number;
  googleMapsUri?: string;
  attribution?: TravelPlaceAttribution[];
};

type GoogleGeocodeCoordinate = {
  lat: number;
  lng: number;
  formattedAddress?: string;
  placeId?: string;
  locationType?: string;
};

type GoogleGeocodeResult = {
  key: string;
  query: string;
  lat?: number;
  lng?: number;
  formattedAddress?: string;
  placeId?: string;
  locationType?: string;
  status: string;
  error?: string;
};

type GoogleGeocodeRequestItem = {
  key: string;
  query: string;
};

type TravelAgentChatResponse = {
  reply?: string;
  mode?: string;
  quick_replies?: TravelQuickReply[];
  cards?: TravelDestinationCard[];
  state?: TravelState;
  state_version?: number;
  next_missing_field?: TravelField | null;
  ui_action?:
    | "none"
    | "collect_field"
    | "generate_itinerary"
    | "revise_itinerary";
  applied_operations?: unknown[];
  pending_confirmation?: boolean;
  pending_actions?: TravelPendingActionPreview[];
  sources?: Array<{ id?: string; title?: string; type?: string }>;
};

type TravelHealthResponse = {
  ok: boolean;
  llmConfigured: boolean;
  llmReachable: boolean;
  googlePlacesConfigured: boolean;
  cacheReachable: boolean;
  travelBackendReachable: boolean;
  services?: {
    openai: { configured: boolean; reachable: boolean };
    travelService: { configured: boolean; reachable: boolean };
    sessionDatabase: { configured: boolean; reachable: boolean };
    places: { configured: boolean; reachable: boolean };
  };
};

type TravelItineraryApiError = {
  code?: string;
  stage?: string;
  userMessageZh?: string;
  userMessageEn?: string;
  retryable?: boolean;
  fallbackAttempted?: boolean;
  fallbackUsed?: string[];
  debugId?: string;
};

type TravelItineraryApiResponse = {
  success?: boolean;
  itinerary?: unknown;
  reply?: unknown;
  result?: unknown;
  fallbackUsed?: string[];
  warnings?: string[];
  debugId?: string;
  enrichment?: TravelGoogleEnrichedDestination | null;
  diagnostics?: {
    googleFallbackAttempted?: boolean;
    googleFallbackSucceeded?: boolean;
    googleFallbackError?: string;
    localQualityReasons?: string[];
    finalDestination?: Record<string, unknown>;
    googleCallEvidence?: Record<string, unknown>;
  };
  error?: TravelItineraryApiError | string;
};

type TravelFormCandidatePayload = Parameters<typeof createTravelFormMessage>[0];

type ScrollThumbState = {
  top: number;
  height: number;
  visible: boolean;
};

type TravelIpLocation = {
  country: string;
  city: string;
  countryCode?: string;
  source?: string;
};

type TravelPlacesFetchStatus = "idle" | "loading" | "success" | "error";

type TravelPlacesSearchResponse = {
  cards?: unknown;
  source?: unknown;
  city?: unknown;
  count?: unknown;
  error?: unknown;
};

type TravelPlaceDetailsResponse = {
  details?: unknown;
  error?: unknown;
};

type TravelChatSession = {
  id: string;
  title: string;
  customTitle?: boolean;
  messages: TravelChatMessage[];
  activeVersionId?: string;
  versions?: TravelTripVersion[];
  savedGooglePlaces?: TravelGooglePlaceItineraryItem[];
  savedAttractions?: TravelSavedAttraction[];
  stateSnapshot?: TravelState;
  stateVersion?: number;
  pendingActions?: TravelPendingActionPreview[];
  legacyDestinationReview?: string[];
  updatedAt: string;
};

type TravelGooglePlaceItineraryItem = {
  source: "google";
  placeId: string;
  city?: string;
  dayIndex?: number;
  order: number;
  userNote?: string;
  customTitle?: string;
  addedAt: string;
};

type TravelSavedAttraction = {
  id: string;
  source: "google" | "curated";
  pointId: string;
  placeId?: string;
  label: string;
  city?: string;
  subtitle?: string;
  imageSrc?: string;
  lat?: number;
  lng?: number;
  order: number;
  addedAt: string;
};

type TravelChatArchiveMapState = {
  activeMapTargetId?: string;
  mapModeSessionIds?: string[];
  googleCityCoordinates?: Record<string, GoogleGeocodeCoordinate>;
};

type TravelChatArchivePayload = {
  version: number;
  updatedAt: string;
  sessions: TravelChatSession[];
  mapState?: TravelChatArchiveMapState;
};

type TravelTripVersion = {
  id: string;
  versionNumber: number;
  title: string;
  createdAt: string;
  parentVersionId?: string;
  sourceMessageId?: string;
  userPrompt?: string;
  editSummary?: string;
  travelState: TravelState;
  itinerary: ItineraryDay[];
  selectedFlights: SelectedFlightOption[];
  selectedHotels: SelectedHotelOption[];
  modulePatch?: Record<string, unknown>;
};

type TravelRevisionAction = "revise" | "restart" | "clarify";

type TravelRevisionResult = {
  action: TravelRevisionAction;
  reply: string;
  itinerary: ItineraryDay[];
  statePatch: Record<string, unknown>;
  modulePatch: Record<string, unknown>;
  editSummary: string;
  quickReplies: TravelQuickReply[];
};

const INITIAL_ASSISTANT_TEXT =
  "嗨，我是你的 VIZA 旅行顾问。目的地还没想好也没关系，我们可以从你喜欢的旅行感觉慢慢聊起。";
const INITIAL_ASSISTANT_TEXT_EN =
  "Hi, I’m your VIZA Travel Advisor. It’s completely fine if you have no destination yet—we can start with the kind of trip you enjoy.";

const INITIAL_QUICK_REPLIES: TravelQuickReply[] = [
  { label: "我不知道去哪", value: "我不知道去哪" },
  { label: "想去日本", value: "我想去日本" },
  { label: "想去欧洲", value: "我想去欧洲" },
];
const INITIAL_QUICK_REPLIES_EN: TravelQuickReply[] = [
  { label: "I’m not sure where to go", value: "I’m not sure where to go" },
  { label: "I want to visit Japan", value: "I want to visit Japan" },
  { label: "I want to visit Europe", value: "I want to visit Europe" },
];

const ITINERARY_REVISION_QUICK_REPLIES: TravelQuickReply[] = [
  { label: "便宜一点", value: "把这次旅行便宜一点" },
  { label: "减少航班", value: "把航班去掉，尽量用其他交通方式" },
  { label: "换4星酒店", value: "把酒店换成4星酒店" },
  { label: "加本地美食", value: "每天加更多本地美食" },
  { label: "重排行程", value: "重新安排每天的顺序" },
];
const ITINERARY_REVISION_QUICK_REPLIES_EN: TravelQuickReply[] = [
  { label: "Make it cheaper", value: "Make this trip cheaper" },
  {
    label: "Reduce flights",
    value: "Remove flights and use other transport where possible",
  },
  { label: "Use 4-star hotels", value: "Change the hotels to 4-star hotels" },
  { label: "Add local food", value: "Add more local food each day" },
  { label: "Reorder itinerary", value: "Reorder the daily itinerary" },
];

const EMPTY_TRAVEL_MESSAGES: TravelChatMessage[] = [];

const TRAVEL_CHAT_ARCHIVE_VERSION = 1;
const TRAVEL_JSON_CODE_BLOCK_PATTERN =
  /```json[^\S\r\n]*(?:\r?\n)?[\s\S]*?```/gi;
const TRAVEL_MARKDOWN_CODE_BLOCK_PATTERN =
  /```[a-zA-Z0-9_-]*[^\S\r\n]*(?:\r?\n)?([\s\S]*?)```/g;

const DESTINATION_IMAGE_BY_KEY: Record<string, string> = {
  tokyo: "/travel/cities/tokyo.jpg",
  singapore: "/travel/cities/singapore.jpg",
  sydney: "/travel/cities/sydney.jpg",
  london: "/travel/cities/london.jpg",
  paris: "/travel/cities/paris.jpg",
  newyork: "/travel/cities/newyork.jpg",
  nyc: "/travel/cities/newyork.jpg",
  beijing: "/travel/cities/beijing.jpg",
  shanghai: "/travel/cities/shanghai.jpg",
  guangzhou: "/travel/cities/guangzhou.jpg",
  hangzhou: "/travel/cities/hangzhou.jpg",
  sanfrancisco: "/travel/cities/sanfrancisco.jpg",
  sf: "/travel/cities/sanfrancisco.jpg",
  pisa: "/travel/cities/pisa.jpg",
  dubai: "/travel/cities/dubai.jpg",
  moscow: "/travel/cities/moscow.jpg",
  bali: "/travel/cities/bali.jpg",
  istanbul: "/travel/cities/istanbul.jpg",
  melbourne: "/travel/cities/melbourne.jpg",
  hawaii: "/travel/cities/hawaii.jpg",
  egypt: "/globe/egypt.jpg",
  japan: "/globe/tokyo.jpg",
  singaporecountry: "/globe/singapore.jpg",
  australia: "/globe/sydney.jpg",
  france: "/globe/paris.jpg",
  unitedkingdom: "/globe/london.jpg",
  unitedstates: "/globe/nyc.jpg",
  china: "/globe/beijing.jpg",
  italy: "/globe/pisa.jpg",
};

const DESTINATION_IMAGE_FALLBACK = TRAVEL_PLACE_FALLBACK_IMAGE;

const GOOGLE_PLACE_FILTER_OPTIONS = [
  { id: "all", zh: "全部", en: "All", types: [] },
  {
    id: "attractions",
    zh: "景点",
    en: "Attractions",
    types: ["tourist_attraction"],
  },
  {
    id: "museums",
    zh: "博物馆",
    en: "Museums",
    types: ["museum", "art_gallery"],
  },
  {
    id: "parks",
    zh: "公园",
    en: "Parks",
    types: ["park", "national_park", "garden"],
  },
  {
    id: "historical",
    zh: "历史",
    en: "Historical",
    types: ["historical_landmark", "historical_place", "monument"],
  },
  { id: "art", zh: "艺术", en: "Art", types: ["art_gallery", "museum"] },
  {
    id: "family",
    zh: "亲子",
    en: "Family",
    types: ["amusement_park", "zoo", "aquarium"],
  },
  {
    id: "viewpoints",
    zh: "观景",
    en: "Viewpoints",
    types: ["observation_deck", "tourist_attraction"],
  },
] as const satisfies ReadonlyArray<{
  id: string;
  zh: string;
  en: string;
  types: ReadonlyArray<SupportedGoogleAttractionType>;
}>;

type GooglePlaceFilterId = (typeof GOOGLE_PLACE_FILTER_OPTIONS)[number]["id"];

const HOTSPOTS_BY_CITY: Record<string, string[]> = {
  tokyo: ["涩谷十字路口", "浅草寺", "东京晴空塔", "筑地场外市场"],
  singapore: ["滨海湾金沙", "滨海湾花园", "牛车水", "圣淘沙"],
  sydney: ["悉尼歌剧院", "邦迪海滩", "岩石区", "达令港"],
  newyork: ["时代广场", "中央公园", "布鲁克林大桥", "苏豪区"],
  paris: ["埃菲尔铁塔", "卢浮宫", "蒙马特", "玛黑区"],
  london: ["科文特花园", "塔桥", "卡姆登", "博罗市场"],
  rome: ["斗兽场", "特莱维喷泉", "特拉斯提弗列", "梵蒂冈博物馆"],
  beijing: ["故宫", "天坛", "颐和园", "慕田峪长城"],
  changsha: ["岳麓山", "橘子洲", "湖南博物院", "太平老街"],
  长沙: ["岳麓山", "橘子洲", "湖南博物院", "太平老街"],
  sanfrancisco: ["金门大桥", "渔人码头", "九曲花街", "联合广场"],
  pisa: ["比萨斜塔", "奇迹广场", "比萨主教座堂", "阿诺河岸"],
  dubai: ["哈利法塔", "迪拜喷泉", "朱美拉海滩", "迪拜老城"],
  moscow: ["红场", "圣瓦西里大教堂", "克里姆林宫", "阿尔巴特街"],
  bali: ["乌鲁瓦图寺", "德格拉朗梯田", "库塔海滩", "乌布猴林"],
  istanbul: ["圣索菲亚大教堂", "蓝色清真寺", "大巴扎", "博斯普鲁斯海峡"],
  melbourne: ["联邦广场", "维多利亚女王市场", "大洋路", "霍西尔巷"],
  hawaii: ["威基基海滩", "钻石山", "珍珠港", "哈雷阿卡拉国家公园"],
};

const FEATURED_DESTINATION_CITIES = [
  "Tokyo",
  "Singapore",
  "Sydney",
  "London",
  "Paris",
  "New York",
  "Beijing",
  "San Francisco",
  "Dubai",
  "Bali",
] as const;

const FEATURED_CITY_COORDINATES: Record<string, [number, number]> = {
  tokyo: [35.6762, 139.6503],
  singapore: [1.3521, 103.8198],
  sydney: [-33.8688, 151.2093],
  london: [51.5074, -0.1278],
  paris: [48.8566, 2.3522],
  newyork: [40.7128, -74.006],
  beijing: [39.9042, 116.4074],
  sanfrancisco: [37.7749, -122.4194],
  dubai: [25.2048, 55.2708],
  bali: [-8.4095, 115.1889],
};

const LOCAL_NAME_BY_KEY: Record<string, string> = {
  japan: "日本",
  unitedarabemirates: "阿联酋",
  uae: "阿联酋",
  russia: "俄罗斯",
  turkey: "土耳其",
  china: "中国",
  changsha: "长沙",
  长沙: "长沙",
  singapore: "新加坡",
  australia: "澳大利亚",
  france: "法国",
  italy: "意大利",
  thailand: "泰国",
  indonesia: "印度尼西亚",
  southkorea: "韩国",
  unitedkingdom: "英国",
  unitedstates: "美国",
  malaysia: "马来西亚",
  vietnam: "越南",
  philippines: "菲律宾",
  india: "印度",
  germany: "德国",
  spain: "西班牙",
  switzerland: "瑞士",
  austria: "奥地利",
  greece: "希腊",
  portugal: "葡萄牙",
  europe: "欧洲",
  ...CURATED_CITY_ZH_LABELS_BY_KEY,
  tokyo: "东京",
  sydney: "悉尼",
  newyork: "纽约",
  nyc: "纽约",
  beijing: "北京",
  sanfrancisco: "旧金山",
  sf: "旧金山",
  pisa: "比萨",
  rome: "罗马",
  paris: "巴黎",
  london: "伦敦",
  dubai: "迪拜",
  moscow: "莫斯科",
  istanbul: "伊斯坦布尔",
  melbourne: "墨尔本",
  hawaii: "夏威夷",
  seoul: "首尔",
  osaka: "大阪",
  kyoto: "京都",
  phuket: "普吉",
  chiangmai: "清迈",
  pattaya: "芭提雅",
  krabi: "甲米",
  bali: "巴厘岛",
  bangkok: "曼谷",
  hongkong: "香港",
  marinabaysands: "滨海湾金沙",
  sydneyoperahouse: "悉尼歌剧院",
  shibuyacrossing: "涩谷十字路口",
  sensojitemple: "浅草寺",
  tokyoskytree: "东京晴空塔",
  tsukijioutermarket: "筑地场外市场",
  gardensbythebay: "滨海湾花园",
  chinatown: "牛车水",
  sentosa: "圣淘沙",
  bondibeach: "邦迪海滩",
  therocks: "岩石区",
  darlingharbour: "达令港",
  eiffeltower: "埃菲尔铁塔",
  louvremuseum: "卢浮宫",
  montmartre: "蒙马特",
  lemarais: "玛黑区",
  coventgarden: "科文特花园",
  towerbridge: "塔桥",
  camdentown: "卡姆登",
  boroughmarket: "博罗市场",
  colosseum: "斗兽场",
  trevifountain: "特莱维喷泉",
  trastevere: "特拉斯提弗列",
  vaticanmuseums: "梵蒂冈博物馆",
  bigben: "大本钟",
};

function normalizePlaceLookupKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

const CANONICAL_PLACE_KEY_ALIASES: Record<string, string> = {
  pattayacity: "pattaya",
  chiangmaicity: "chiangmai",
  phuketcity: "phuket",
  krungthepmahanakhon: "bangkok",
  bangkokmetropolis: "bangkok",
};

const CANONICAL_PLACE_KEY_BY_LOCAL_NAME = Object.entries(
  LOCAL_NAME_BY_KEY
).reduce<Record<string, string>>((lookup, [key, localName]) => {
  const localKey = normalizePlaceLookupKey(localName);
  lookup[localKey] ??= key;
  return lookup;
}, {});

const CURATED_PLACE_TEXT_REPLACEMENTS = Object.values(
  CURATED_CITIES_BY_COUNTRY
).flatMap((cities) =>
  cities.flatMap((city) => {
    const target = city.zh ?? city.en;
    return [city.en, ...(city.aliases ?? [])]
      .filter((source) => source && source !== target)
      .map((source) => [source, target] as const);
  })
);

const PLACE_TEXT_REPLACEMENTS = [
  ["South Korea", "韩国"],
  ["United Arab Emirates", "阿联酋"],
  ["United Kingdom", "英国"],
  ["United States", "美国"],
  ["New Zealand", "新西兰"],
  ["Russia", "俄罗斯"],
  ["Turkey", "土耳其"],
  ["China", "中国"],
  ["Changsha", "长沙"],
  ["Hunan", "湖南"],
  ["Japan", "日本"],
  ["Koto-ku", "东京江东区"],
  ["Koto ku", "东京江东区"],
  ["Singapore", "新加坡"],
  ["Australia", "澳大利亚"],
  ["France", "法国"],
  ["Italy", "意大利"],
  ["Thailand", "泰国"],
  ["Indonesia", "印度尼西亚"],
  ["Malaysia", "马来西亚"],
  ["Vietnam", "越南"],
  ["Philippines", "菲律宾"],
  ["India", "印度"],
  ["Germany", "德国"],
  ["Spain", "西班牙"],
  ["Switzerland", "瑞士"],
  ["Austria", "奥地利"],
  ["Greece", "希腊"],
  ["Portugal", "葡萄牙"],
  ...CURATED_PLACE_TEXT_REPLACEMENTS,
  ["Tokyo", "东京"],
  ["Seoul", "首尔"],
  ["Paris", "巴黎"],
  ["Phuket", "普吉"],
  ["Sydney", "悉尼"],
  ["Beijing", "北京"],
  ["Rome", "罗马"],
  ["London", "伦敦"],
  ["Osaka", "大阪"],
  ["Kyoto", "京都"],
  ["Bangkok", "曼谷"],
  ["Chiang Mai", "清迈"],
  ["Pattaya", "芭提雅"],
  ["Krabi", "甲米"],
  ["Bali", "巴厘岛"],
  ["Dubai", "迪拜"],
  ["Moscow", "莫斯科"],
  ["Istanbul", "伊斯坦布尔"],
  ["Melbourne", "墨尔本"],
  ["Hawaii", "夏威夷"],
] as const;

const ENGLISH_TEXT_REPLACEMENTS = [
  [INITIAL_ASSISTANT_TEXT, INITIAL_ASSISTANT_TEXT_EN],
  ["我不知道去哪", "I’m not sure where to go"],
  ["想去日本", "I want to visit Japan"],
  ["想去欧洲", "I want to visit Europe"],
  ["便宜一点", "Make it cheaper"],
  ["减少航班", "Reduce flights"],
  ["换4星酒店", "Use 4-star hotels"],
  ["加本地美食", "Add local food"],
  ["重排行程", "Reorder itinerary"],
  ["新的旅行对话", "New travel chat"],
  ["分享行程", "Shared itinerary"],
  ["从旧聊天记录自动迁移", "Migrated from an older chat"],
  ["精选路线", "Featured route"],
  ["精选目的地路线", "Featured destination route"],
  ["可查看地图", "Map ready"],
  ["热门景点", "Popular attractions"],
  ["位置待确认", "Location pending"],
  ["推荐", "Recommended"],
  ["详情", "Details"],
  ["加入行程", "Add to itinerary"],
  ["已加入", "Added"],
] as const;

const CITY_CONTEXT: Record<
  string,
  {
    countryEn: string;
    countryZh: string;
    days: string;
    intro: string;
  }
> = {
  tokyo: {
    countryEn: "Japan",
    countryZh: "日本",
    days: "3-5 days",
    intro: "东京融合了潮流街区、传统神社与深夜美食，非常适合第一次日本自由行。",
  },
  kyoto: {
    countryEn: "Japan",
    countryZh: "日本",
    days: "2-4 days",
    intro: "京都适合寺社巡礼、传统街区散步和慢节奏文化体验。",
  },
  osaka: {
    countryEn: "Japan",
    countryZh: "日本",
    days: "2-4 days",
    intro: "大阪美食密集、交通方便，适合把购物、夜景和关西短途串联起来。",
  },
  singapore: {
    countryEn: "Singapore",
    countryZh: "新加坡",
    days: "2-4 days",
    intro: "滨海湾夜景和多元美食非常集中，城市交通高效，适合轻松城市度假。",
  },
  bangkok: {
    countryEn: "Thailand",
    countryZh: "泰国",
    days: "3-5 days",
    intro: "曼谷寺庙、夜市和河岸体验密集，适合把美食、购物和文化景点串起来。",
  },
  phuket: {
    countryEn: "Thailand",
    countryZh: "泰国",
    days: "3-5 days",
    intro: "普吉适合海岛度假、出海和海滩夜生活，节奏可以比城市行程更放松。",
  },
  chiangmai: {
    countryEn: "Thailand",
    countryZh: "泰国",
    days: "2-4 days",
    intro: "清迈适合古城寺庙、咖啡小店和山地自然体验，整体节奏更慢。",
  },
  pattaya: {
    countryEn: "Thailand",
    countryZh: "泰国",
    days: "1-3 days",
    intro: "芭提雅适合海滨短停、夜市和周边岛屿体验，适合从曼谷顺路延伸。",
  },
  krabi: {
    countryEn: "Thailand",
    countryZh: "泰国",
    days: "2-4 days",
    intro: "甲米以石灰岩海岸和跳岛路线为主，适合喜欢自然景观和轻户外的行程。",
  },
  sydney: {
    countryEn: "Australia",
    countryZh: "澳大利亚",
    days: "3-6 days",
    intro: "从歌剧院到海岸线步道，城市与自然结合紧密，适合慢节奏旅行。",
  },
  paris: {
    countryEn: "France",
    countryZh: "法国",
    days: "3-5 days",
    intro: "艺术馆、历史街区与咖啡文化兼具，适合文化体验与城市漫游。",
  },
  london: {
    countryEn: "United Kingdom",
    countryZh: "英国",
    days: "3-5 days",
    intro: "博物馆、音乐剧和经典地标密集，公共交通完善，适合城市探索。",
  },
  rome: {
    countryEn: "Italy",
    countryZh: "意大利",
    days: "3-5 days",
    intro: "古罗马遗迹与美食并存，步行探索体验好，适合历史文化路线。",
  },
  beijing: {
    countryEn: "China",
    countryZh: "中国",
    days: "2-4 days",
    intro: "历史建筑与现代城市共存，景点密度高，适合短途深度游。",
  },
  changsha: {
    countryEn: "China",
    countryZh: "中国",
    days: "3-5 days",
    intro: "长沙适合把岳麓山、橘子洲、湖南博物院和湘菜夜市串成经典城市游。",
  },
  长沙: {
    countryEn: "China",
    countryZh: "中国",
    days: "3-5 days",
    intro: "长沙适合把岳麓山、橘子洲、湖南博物院和湘菜夜市串成经典城市游。",
  },
  newyork: {
    countryEn: "United States",
    countryZh: "美国",
    days: "3-5 days",
    intro: "纽约节奏鲜明，博物馆、城市街区和经典天际线密集，适合城市探索。",
  },
  sanfrancisco: {
    countryEn: "United States",
    countryZh: "美国",
    days: "2-4 days",
    intro: "旧金山海湾景观、坡道街区与文化社区集中，适合轻松步行和短途延伸。",
  },
  pisa: {
    countryEn: "Italy",
    countryZh: "意大利",
    days: "1-2 days",
    intro: "比萨适合安排轻量文化停留，经典地标集中，便于衔接托斯卡纳路线。",
  },
  dubai: {
    countryEn: "United Arab Emirates",
    countryZh: "阿联酋",
    days: "2-4 days",
    intro: "迪拜适合城市天际线、沙漠体验和海滨度假组合，节奏现代且选择丰富。",
  },
  moscow: {
    countryEn: "Russia",
    countryZh: "俄罗斯",
    days: "3-5 days",
    intro:
      "莫斯科适合红场、历史建筑和艺术街区路线，城市尺度大，建议按片区安排。",
  },
  bali: {
    countryEn: "Indonesia",
    countryZh: "印度尼西亚",
    days: "4-6 days",
    intro: "巴厘岛适合海滩、梯田、寺庙和度假村体验，适合把放松和轻户外结合。",
  },
  istanbul: {
    countryEn: "Turkey",
    countryZh: "土耳其",
    days: "3-5 days",
    intro:
      "伊斯坦布尔横跨欧亚，清真寺、集市与海峡风景密集，适合文化和美食路线。",
  },
  melbourne: {
    countryEn: "Australia",
    countryZh: "澳大利亚",
    days: "3-5 days",
    intro: "墨尔本适合咖啡街区、艺术巷弄和近郊公路旅行，城市氛围年轻好逛。",
  },
  hawaii: {
    countryEn: "United States",
    countryZh: "美国",
    days: "5-7 days",
    intro: "夏威夷适合海滩、火山、冲浪和自驾路线，适合慢节奏度假和自然景观。",
  },
};

function createMessageId(): string {
  return `travel-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createSessionId(): string {
  return `travel-session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createVersionId(): string {
  return `travel-version-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createInitialTravelMessages(
  locale: InterfaceLocale,
  featuredSeed?: string
): TravelChatMessage[] {
  const isZh = locale === "zh";
  return [
    {
      id: createMessageId(),
      role: "assistant",
      parts: [
        {
          type: "text",
          text: isZh ? INITIAL_ASSISTANT_TEXT : INITIAL_ASSISTANT_TEXT_EN,
        },
        {
          type: "destination_cards",
          cards: createFeaturedDestinationCards(locale, featuredSeed),
        },
        {
          type: "quick_replies",
          quick_replies: isZh
            ? INITIAL_QUICK_REPLIES
            : INITIAL_QUICK_REPLIES_EN,
        },
      ],
    },
  ];
}

function createTravelChatSession(
  locale: InterfaceLocale,
  featuredSeed?: string
): TravelChatSession {
  return {
    id: createSessionId(),
    title: locale === "zh" ? "新的旅行对话" : "New travel chat",
    messages: createInitialTravelMessages(locale, featuredSeed),
    versions: [],
    savedGooglePlaces: [],
    savedAttractions: [],
    stateSnapshot: createInitialTravelState(),
    stateVersion: 0,
    legacyDestinationReview: [],
    updatedAt: new Date().toISOString(),
  };
}

function readGlobalInterfaceLocale(fallback: InterfaceLocale): InterfaceLocale {
  if (typeof window === "undefined") return fallback;

  const cookieLocale = document.cookie
    .split(";")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${LOCALE_COOKIE}=`))
    ?.split("=")[1];

  // The next-intl cookie is the authoritative selector value. The provider
  // locale remains the fallback when the cookie has not been written yet;
  // the localStorage mirror must never override either source.
  if (cookieLocale) {
    try {
      return normalizeInterfaceLocale(decodeURIComponent(cookieLocale));
    } catch {
      return normalizeInterfaceLocale(cookieLocale);
    }
  }

  return fallback;
}

function getTravelChatArchiveKey(applicationId?: string | null): string {
  return `viza:travel-chat:${TRAVEL_CHAT_ARCHIVE_VERSION}:${
    applicationId ?? "standalone"
  }`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isTravelDestinationCard(
  value: unknown
): value is TravelDestinationCard {
  if (!isRecord(value)) return false;

  return (
    value.type === "destination" &&
    typeof value.title === "string" &&
    typeof value.subtitle === "string" &&
    typeof value.country === "string" &&
    isNullableString(value.city) &&
    isNullableString(value.image_key) &&
    isStringArray(value.highlights) &&
    isNullableString(value.suggested_days) &&
    typeof value.action_label === "string" &&
    isRecord(value.payload)
  );
}

function isTravelQuickReply(value: unknown): value is TravelQuickReply {
  return (
    isRecord(value) &&
    typeof value.label === "string" &&
    typeof value.value === "string"
  );
}

function isTravelToolItineraryDay(value: unknown): boolean {
  if (!isRecord(value)) return false;

  return (
    (value.day === undefined ||
      typeof value.day === "number" ||
      typeof value.day === "string") &&
    (value.city === undefined || typeof value.city === "string") &&
    (value.activities === undefined || isStringArray(value.activities)) &&
    (value.food === undefined || isStringArray(value.food)) &&
    (value.cost === undefined || typeof value.cost === "string")
  );
}

function normalizeItineraryDays(value: unknown): ItineraryDay[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      if (!isRecord(item)) return null;
      const city = typeof item.city === "string" ? item.city.trim() : "";
      if (!city) return null;

      return {
        day:
          typeof item.day === "number" || typeof item.day === "string"
            ? item.day
            : "-",
        city,
        activities: isStringArray(item.activities) ? item.activities : [],
        food: isStringArray(item.food) ? item.food : [],
        cost: typeof item.cost === "string" ? item.cost : "N/A",
      } satisfies ItineraryDay;
    })
    .filter((day): day is ItineraryDay => Boolean(day));
}

function isTravelStateLike(value: unknown): value is TravelState {
  if (!isRecord(value)) return false;

  return (
    Array.isArray(value.countries) &&
    Array.isArray(value.cities) &&
    isRecord(value.city_days) &&
    Array.isArray(value.travel_order) &&
    Array.isArray(value.selected_flights) &&
    Array.isArray(value.selected_hotels) &&
    Array.isArray(value.attached_files)
  );
}

function isTravelTripVersion(value: unknown): value is TravelTripVersion {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.versionNumber === "number" &&
    typeof value.title === "string" &&
    typeof value.createdAt === "string" &&
    isTravelStateLike(value.travelState) &&
    normalizeItineraryDays(value.itinerary).length > 0 &&
    Array.isArray(value.selectedFlights) &&
    Array.isArray(value.selectedHotels)
  );
}

function isTravelChatMessagePart(
  value: unknown
): value is TravelChatMessagePart {
  if (!isRecord(value) || typeof value.type !== "string") return false;

  if (value.type === "text") {
    return typeof value.text === "string";
  }

  if (value.type === "destination_cards") {
    return (
      Array.isArray(value.cards) &&
      value.cards.every((card) => isTravelDestinationCard(card))
    );
  }

  if (value.type === "quick_replies") {
    return (
      Array.isArray(value.quick_replies) &&
      value.quick_replies.every((reply) => isTravelQuickReply(reply))
    );
  }

  if (value.type === "tool-itinerary") {
    return (
      Array.isArray(value.output) &&
      value.output.every((item) => isTravelToolItineraryDay(item))
    );
  }

  return value.type === "planner_form";
}

function isTravelChatMessage(value: unknown): value is TravelChatMessage {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.role === "user" || value.role === "assistant") &&
    Array.isArray(value.parts) &&
    value.parts.every((part) => isTravelChatMessagePart(part))
  );
}

function normalizePendingActionPreview(
  value: unknown
): TravelPendingActionPreview | null {
  if (!isRecord(value)) return null;
  const validOps = new Set(["set", "add", "remove", "unset", "reset"]);
  if (
    typeof value.op !== "string" ||
    !validOps.has(value.op) ||
    typeof value.path !== "string"
  ) {
    return null;
  }
  return {
    op: value.op as TravelPendingActionPreview["op"],
    path: value.path as TravelPendingActionPreview["path"],
    valueText: typeof value.valueText === "string" ? value.valueText : null,
    valueNumber:
      typeof value.valueNumber === "number" &&
      Number.isFinite(value.valueNumber)
        ? value.valueNumber
        : null,
    valueBoolean:
      typeof value.valueBoolean === "boolean" ? value.valueBoolean : null,
  };
}

function normalizePendingActionPreviews(
  value: unknown
): TravelPendingActionPreview[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const action = normalizePendingActionPreview(item);
    return action ? [action] : [];
  });
}

function isTravelChatSession(value: unknown): value is TravelChatSession {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    (value.customTitle === undefined ||
      typeof value.customTitle === "boolean") &&
    (value.activeVersionId === undefined ||
      typeof value.activeVersionId === "string") &&
    (value.versions === undefined ||
      (Array.isArray(value.versions) &&
        value.versions.every((version) => isTravelTripVersion(version)))) &&
    (value.savedGooglePlaces === undefined ||
      (Array.isArray(value.savedGooglePlaces) &&
        value.savedGooglePlaces.every(isTravelGooglePlaceItineraryItem))) &&
    (value.savedAttractions === undefined ||
      (Array.isArray(value.savedAttractions) &&
        value.savedAttractions.every(isTravelSavedAttraction))) &&
    (value.stateSnapshot === undefined ||
      isTravelStateLike(value.stateSnapshot)) &&
    (value.stateVersion === undefined ||
      (typeof value.stateVersion === "number" &&
        Number.isInteger(value.stateVersion) &&
        value.stateVersion >= 0)) &&
    (value.pendingActions === undefined ||
      (Array.isArray(value.pendingActions) &&
        value.pendingActions.every((action) =>
          Boolean(normalizePendingActionPreview(action))
        ))) &&
    (value.legacyDestinationReview === undefined ||
      isStringArray(value.legacyDestinationReview)) &&
    typeof value.updatedAt === "string" &&
    Array.isArray(value.messages) &&
    value.messages.every((message) => isTravelChatMessage(message))
  );
}

function isTravelPlaceAttribution(
  value: unknown
): value is TravelPlaceAttribution {
  return (
    isRecord(value) &&
    (value.displayName === undefined ||
      typeof value.displayName === "string") &&
    (value.uri === undefined || typeof value.uri === "string") &&
    (value.photoUri === undefined || typeof value.photoUri === "string")
  );
}

function isTravelPlaceCard(value: unknown): value is TravelPlaceCard {
  if (!isRecord(value)) return false;
  const location = value.location;

  return (
    typeof value.id === "string" &&
    value.source === "google" &&
    typeof value.title === "string" &&
    (value.subtitle === undefined || typeof value.subtitle === "string") &&
    (value.address === undefined || typeof value.address === "string") &&
    (value.type === undefined || typeof value.type === "string") &&
    isStringArray(value.types) &&
    (value.rating === undefined ||
      value.rating === null ||
      typeof value.rating === "number") &&
    (value.reviewCount === undefined ||
      typeof value.reviewCount === "number") &&
    (location === undefined ||
      (isRecord(location) &&
        typeof location.lat === "number" &&
        Number.isFinite(location.lat) &&
        typeof location.lng === "number" &&
        Number.isFinite(location.lng))) &&
    typeof value.imageUrl === "string" &&
    (value.photoName === undefined || typeof value.photoName === "string") &&
    (value.googleMapsUri === undefined ||
      typeof value.googleMapsUri === "string") &&
    (value.attribution === undefined ||
      (Array.isArray(value.attribution) &&
        value.attribution.every(isTravelPlaceAttribution))) &&
    (value.businessStatus === undefined ||
      typeof value.businessStatus === "string")
  );
}

function isTravelPlaceDetails(value: unknown): value is TravelPlaceDetails {
  if (!isTravelPlaceCard(value) || !isRecord(value)) return false;
  const record = value as Record<string, unknown>;

  return (
    (record.openingHoursText === undefined ||
      isStringArray(record.openingHoursText)) &&
    (record.websiteUri === undefined ||
      typeof record.websiteUri === "string") &&
    (record.editorialSummary === undefined ||
      typeof record.editorialSummary === "string")
  );
}

function isTravelGooglePlaceItineraryItem(
  value: unknown
): value is TravelGooglePlaceItineraryItem {
  return (
    isRecord(value) &&
    value.source === "google" &&
    typeof value.placeId === "string" &&
    (value.city === undefined || typeof value.city === "string") &&
    (value.dayIndex === undefined || typeof value.dayIndex === "number") &&
    typeof value.order === "number" &&
    Number.isFinite(value.order) &&
    (value.userNote === undefined || typeof value.userNote === "string") &&
    (value.customTitle === undefined ||
      typeof value.customTitle === "string") &&
    typeof value.addedAt === "string"
  );
}

function normalizeSavedGooglePlaces(
  value: unknown
): TravelGooglePlaceItineraryItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isTravelGooglePlaceItineraryItem).map((item, index) => ({
    ...item,
    order: Number.isFinite(item.order) ? item.order : index,
  }));
}

function isTravelSavedAttraction(
  value: unknown
): value is TravelSavedAttraction {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.source === "google" || value.source === "curated") &&
    typeof value.pointId === "string" &&
    (value.placeId === undefined || typeof value.placeId === "string") &&
    typeof value.label === "string" &&
    (value.city === undefined || typeof value.city === "string") &&
    (value.subtitle === undefined || typeof value.subtitle === "string") &&
    (value.imageSrc === undefined || typeof value.imageSrc === "string") &&
    (value.lat === undefined || typeof value.lat === "number") &&
    (value.lng === undefined || typeof value.lng === "number") &&
    typeof value.order === "number" &&
    typeof value.addedAt === "string"
  );
}

function normalizeSavedAttractions(
  value: unknown,
  legacyGooglePlaces: TravelGooglePlaceItineraryItem[]
): TravelSavedAttraction[] {
  const byId = new Map<string, TravelSavedAttraction>();
  if (Array.isArray(value)) {
    value.filter(isTravelSavedAttraction).forEach((item, index) => {
      byId.set(item.id, {
        ...item,
        order: Number.isFinite(item.order) ? item.order : index,
      });
    });
  }
  legacyGooglePlaces.forEach((item) => {
    const id = `google:${item.placeId}`;
    if (byId.has(id)) return;
    byId.set(id, {
      id,
      source: "google",
      pointId: getGooglePlaceTargetId(item.placeId),
      placeId: item.placeId,
      label: item.customTitle || item.placeId,
      city: item.city,
      order: item.order,
      addedAt: item.addedAt,
    });
  });
  return Array.from(byId.values()).sort(
    (left, right) => left.order - right.order
  );
}

function createSessionTitle(
  messages: TravelChatMessage[],
  locale: InterfaceLocale
): string {
 const firstUserMessage = messages.find((message) => message.role === "user");
 const visibleText = firstUserMessage
    ? getSyntheticTravelUserText(
        getMessageText(firstUserMessage),
        locale
      )
        .replace(/\s+/g, " ")
        .trim()
   : "";

  if (!visibleText) return locale === "zh" ? "新的旅行对话" : "New travel chat";
  return visibleText.length > 22
    ? `${visibleText.slice(0, 22)}...`
    : visibleText;
}

function createTripVersionTitle(
  itinerary: ItineraryDay[],
  travelState: TravelState,
  locale: InterfaceLocale
): string {
  const cities =
    travelState.travel_order.length > 0
      ? travelState.travel_order
      : travelState.cities.length > 0
        ? travelState.cities
        : Array.from(new Set(itinerary.map((day) => day.city).filter(Boolean)));
  if (locale === "en") {
    const prefix = itinerary.length > 0 ? `${itinerary.length}-day` : "Travel";
    const cityTitle = cities
      .slice(0, 3)
      .map((city) => getDisplayPlaceName(city, locale))
      .join(", ");
    return `${prefix} ${cityTitle || "custom"} itinerary`;
  }
  const prefix = itinerary.length > 0 ? `${itinerary.length}天` : "旅行";
  const cityTitle = cities
    .slice(0, 3)
    .map((city) => getDisplayPlaceName(city, locale))
    .join("、");
  return `${prefix}${cityTitle || "定制"}行程`;
}

function createTravelTripVersion(options: {
  itinerary: ItineraryDay[];
  travelState: TravelState;
  versionNumber: number;
  parentVersionId?: string;
  sourceMessageId?: string;
  userPrompt?: string;
  editSummary?: string;
  modulePatch?: Record<string, unknown>;
  createdAt?: string;
  locale?: InterfaceLocale;
}): TravelTripVersion {
  return {
    id: createVersionId(),
    versionNumber: options.versionNumber,
    title: createTripVersionTitle(
      options.itinerary,
      options.travelState,
      options.locale ?? "zh"
    ),
    createdAt: options.createdAt ?? new Date().toISOString(),
    parentVersionId: options.parentVersionId,
    sourceMessageId: options.sourceMessageId,
    userPrompt: options.userPrompt,
    editSummary: options.editSummary,
    travelState: options.travelState,
    itinerary: options.itinerary,
    selectedFlights: options.travelState.selected_flights,
    selectedHotels: options.travelState.selected_hotels,
    modulePatch: options.modulePatch,
  };
}

function getLatestToolItineraryMessageId(
  messages: TravelChatMessage[]
): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message.role === "assistant" &&
      message.parts.some((part) => part.type === "tool-itinerary")
    ) {
      return message.id;
    }
  }

  return undefined;
}

function limitArchivedDestinationCards(
  messages: TravelChatMessage[],
  sessionId: string
): TravelChatMessage[] {
  return messages.map((message, messageIndex) => ({
    ...message,
    parts: message.parts.map((part, partIndex) => {
      if (part.type !== "destination_cards" || part.cards.length <= 2) {
        return part;
      }
      const start =
        hashString(`${sessionId}:${messageIndex}:${partIndex}`) %
        part.cards.length;
      return {
        ...part,
        cards: [
          part.cards[start],
          part.cards[
            (start + Math.max(1, Math.floor(part.cards.length / 2))) %
              part.cards.length
          ],
        ].filter((card): card is TravelDestinationCard => Boolean(card)),
      };
    }),
  }));
}

function normalizeTravelChatSession(
  session: TravelChatSession,
  locale: InterfaceLocale = "en"
): TravelChatSession {
  const manualTitle = session.customTitle ? session.title.trim() : "";
  const versions = (session.versions ?? [])
    .filter(isTravelTripVersion)
    .map((version) => ({
      ...version,
      itinerary: normalizeItineraryDays(version.itinerary),
      selectedFlights: version.travelState.selected_flights,
      selectedHotels: version.travelState.selected_hotels,
    }));
  const migratedVersions =
    versions.length > 0
      ? versions
      : (() => {
          const itinerary = getTravelItineraryFromMessages(session.messages);
          if (!itinerary.length) return [];
          const travelState = buildTravelStateFromMessages(
            toChatLikeMessages(session.messages)
          );
          return [
            createTravelTripVersion({
              itinerary,
              travelState,
              versionNumber: 1,
              sourceMessageId: getLatestToolItineraryMessageId(
                session.messages
              ),
              editSummary:
                locale === "zh"
                  ? "从旧聊天记录自动迁移"
                  : "Migrated from an older chat",
              createdAt: session.updatedAt || new Date().toISOString(),
              locale,
            }),
          ];
        })();
  const activeVersionId =
    migratedVersions.find((version) => version.id === session.activeVersionId)
      ?.id ?? migratedVersions[migratedVersions.length - 1]?.id;
  const legacyState =
    session.stateSnapshot ??
    buildTravelStateFromMessages(toChatLikeMessages(session.messages));
  const legacyDestinationReview = session.stateSnapshot
    ? (session.legacyDestinationReview ?? [])
    : Array.from(new Set([...legacyState.countries, ...legacyState.cities]));
  const stateSnapshot = session.stateSnapshot
    ? legacyState
    : {
        ...legacyState,
        country: null,
        countries: [],
        cities: [],
        seed_country: null,
        seed_city: null,
        city_days: {},
        destination_confirmed: false,
        travel_order: [],
        selected_flights: [],
        selected_hotels: [],
      };
  const savedGooglePlaces = normalizeSavedGooglePlaces(
    session.savedGooglePlaces
  );

  return {
    ...session,
    messages: limitArchivedDestinationCards(session.messages, session.id),
    title: manualTitle || createSessionTitle(session.messages, locale),
    customTitle: Boolean(manualTitle),
    activeVersionId,
    versions: migratedVersions,
    savedGooglePlaces,
    savedAttractions: normalizeSavedAttractions(
      session.savedAttractions,
      savedGooglePlaces
    ),
    stateSnapshot,
    stateVersion: session.stateVersion ?? 0,
    pendingActions: normalizePendingActionPreviews(session.pendingActions),
    legacyDestinationReview,
    updatedAt: session.updatedAt || new Date().toISOString(),
  };
}

function createTravelShareSession(
  payload: TravelItinerarySharePayload
): TravelChatSession {
  const locale = payload.locale === "zh" ? "zh" : "en";
  return normalizeTravelChatSession({
    id: createSessionId(),
    title: payload.title || (locale === "zh" ? "分享行程" : "Shared itinerary"),
    customTitle: Boolean(payload.title),
    messages: createTravelShareMessages(payload),
    updatedAt: new Date().toISOString(),
  }, locale);
}

function parseGoogleCoordinateRecord(
  value: unknown
): Record<string, GoogleGeocodeCoordinate> | undefined {
  if (!isRecord(value)) return undefined;

  const entries = Object.entries(value)
    .map(([key, coordinate]) => {
      if (!isRecord(coordinate)) return null;
      const lat = coordinate.lat;
      const lng = coordinate.lng;
      if (
        typeof lat !== "number" ||
        !Number.isFinite(lat) ||
        typeof lng !== "number" ||
        !Number.isFinite(lng)
      ) {
        return null;
      }

      const parsedCoordinate: GoogleGeocodeCoordinate = { lat, lng };
      if (typeof coordinate.formattedAddress === "string") {
        parsedCoordinate.formattedAddress = coordinate.formattedAddress;
      }
      if (typeof coordinate.placeId === "string") {
        parsedCoordinate.placeId = coordinate.placeId;
      }
      if (typeof coordinate.locationType === "string") {
        parsedCoordinate.locationType = coordinate.locationType;
      }

      return [key, parsedCoordinate] as const;
    })
    .filter(
      (entry): entry is readonly [string, GoogleGeocodeCoordinate] =>
        entry !== null
    );

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function parseTravelArchiveMapState(
  value: unknown
): TravelChatArchiveMapState | undefined {
  if (!isRecord(value)) return undefined;

  const mapState: TravelChatArchiveMapState = {};
  if (typeof value.activeMapTargetId === "string") {
    mapState.activeMapTargetId = value.activeMapTargetId;
  }

  if (Array.isArray(value.mapModeSessionIds)) {
    mapState.mapModeSessionIds = value.mapModeSessionIds.filter(
      (item): item is string => typeof item === "string"
    );
  }

  const googleCoordinates = parseGoogleCoordinateRecord(
    value.googleCityCoordinates
  );
  if (googleCoordinates) {
    mapState.googleCityCoordinates = googleCoordinates;
  }

  return Object.keys(mapState).length > 0 ? mapState : undefined;
}

function parseTravelChatArchivePayload(
  parsed: unknown,
  locale: InterfaceLocale
): TravelChatArchivePayload {
  if (!isRecord(parsed) || parsed.version !== TRAVEL_CHAT_ARCHIVE_VERSION) {
    return {
      version: TRAVEL_CHAT_ARCHIVE_VERSION,
      updatedAt: new Date().toISOString(),
      sessions: [createTravelChatSession(locale)],
    };
  }

  if (Array.isArray(parsed.sessions)) {
    const sessions = parsed.sessions
      .filter(isTravelChatSession)
      .map((session) => normalizeTravelChatSession(session, locale));
    return {
      version: TRAVEL_CHAT_ARCHIVE_VERSION,
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
      sessions:
        sessions.length > 0 ? sessions : [createTravelChatSession(locale)],
      mapState: parseTravelArchiveMapState(parsed.mapState),
    };
  }

  if (Array.isArray(parsed.messages)) {
    const messages = parsed.messages.filter(isTravelChatMessage);
    return {
      version: TRAVEL_CHAT_ARCHIVE_VERSION,
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
      sessions: [
        normalizeTravelChatSession(
          {
            id: createSessionId(),
            title: locale === "zh" ? "新的旅行对话" : "New travel chat",
            messages:
              messages.length > 0
                ? messages
                : createInitialTravelMessages(locale),
            updatedAt:
              typeof parsed.updatedAt === "string"
                ? parsed.updatedAt
                : new Date().toISOString(),
          },
          locale
        ),
      ],
      mapState: parseTravelArchiveMapState(parsed.mapState),
    };
  }

  return {
    version: TRAVEL_CHAT_ARCHIVE_VERSION,
    updatedAt: new Date().toISOString(),
    sessions: [createTravelChatSession(locale)],
  };
}

function readArchivedTravelArchive(
  storageKey: string,
  locale: InterfaceLocale
): TravelChatArchivePayload {
  if (typeof window === "undefined") {
    return {
      version: TRAVEL_CHAT_ARCHIVE_VERSION,
      updatedAt: new Date().toISOString(),
      sessions: [createTravelChatSession(locale)],
    };
  }

  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return {
        version: TRAVEL_CHAT_ARCHIVE_VERSION,
        updatedAt: new Date().toISOString(),
        sessions: [createTravelChatSession(locale)],
      };
    }

    return parseTravelChatArchivePayload(JSON.parse(raw) as unknown, locale);
  } catch {
    return {
      version: TRAVEL_CHAT_ARCHIVE_VERSION,
      updatedAt: new Date().toISOString(),
      sessions: [createTravelChatSession(locale)],
    };
  }
}

function createTravelChatArchivePayload(
  sessions: TravelChatSession[],
  mapState?: TravelChatArchiveMapState
): TravelChatArchivePayload {
  return {
    version: TRAVEL_CHAT_ARCHIVE_VERSION,
    updatedAt: new Date().toISOString(),
    sessions,
    mapState,
  };
}

function getTravelArchiveSessionUpdatedTime(
  archive: TravelChatArchivePayload
): number {
  const sessionTimes = archive.sessions
    .map((session) => Date.parse(session.updatedAt))
    .filter(Number.isFinite);

  if (sessionTimes.length > 0) {
    return Math.max(...sessionTimes);
  }

  const archiveTime = Date.parse(archive.updatedAt);
  return Number.isFinite(archiveTime) ? archiveTime : 0;
}

function writeArchivedTravelSessions(
  storageKey: string,
  sessions: TravelChatSession[],
  mapState?: TravelChatArchiveMapState
): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify(createTravelChatArchivePayload(sessions, mapState))
    );
  } catch {
    // Local persistence is a convenience layer; chat remains usable if storage is full.
  }
}

function getMessageText(message: TravelChatMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function stripTravelMarkdown(value: string): string {
  return value
    .replace(TRAVEL_JSON_CODE_BLOCK_PATTERN, "")
    .replace(TRAVEL_MARKDOWN_CODE_BLOCK_PATTERN, (_block, body: string) => {
      const trimmedBody = body.trim();
      return trimmedBody.startsWith("{") || trimmedBody.startsWith("[")
        ? ""
        : trimmedBody;
    })
    .replace(/\[([^]]+)]\(([^)]+)\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, "")
    .replace(/^\s*\|(.+)\|\s*$/gm, (_line, cells: string) =>
      cells
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join("，")
    )
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\s+\|\s+/g, "，")
    .replace(/\s+->\s+/g, " 到 ")
    .replace(/^\s*---+\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Removes the hidden form and itinerary payloads that ride along in messages. */
function stripHiddenTravelPayloads(text: string): string {
  return text
    .replace(/<!--__TRAVEL_FORM__:[\s\S]*?-->/g, "")
    .replace(/<!--__TRAVEL_ITINERY_ROWS__:[\s\S]*?-->/g, "");
}

function getVisibleMessageText(message: TravelChatMessage): string {
  const visibleText = stripHiddenTravelPayloads(getMessageText(message))
    .replace(TRAVEL_JSON_CODE_BLOCK_PATTERN, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return message.role === "assistant"
    ? stripTravelMarkdown(visibleText)
    : visibleText;
}

function toChatLikeMessages(messages: TravelChatMessage[]): ChatLikeMessage[] {
  return messages.map((message) => ({
    role: message.role,
    parts: message.parts
      .filter((part) => part.type === "text")
      .map((part) => ({
        type: part.type,
        text: part.text,
      })),
  }));
}

function parseItineraryFromResponse(raw: unknown): ItineraryDay[] {
  if (!raw || typeof raw !== "object") return [];
  const record = raw as Record<string, unknown>;

  const source = Array.isArray(record.itinerary)
    ? record.itinerary
    : Array.isArray(record.reply)
      ? record.reply
      : Array.isArray(record.result)
        ? record.result
        : null;

  if (!source) return [];

  return source
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const day = item as Record<string, unknown>;
      return {
        day: (day.day as number | string) ?? "-",
        city: typeof day.city === "string" ? day.city : "",
        activities: Array.isArray(day.activities)
          ? day.activities.map((activity) => String(activity))
          : [],
        food: Array.isArray(day.food)
          ? day.food.map((food) => String(food))
          : [],
        cost: typeof day.cost === "string" ? day.cost : "N/A",
      } satisfies ItineraryDay;
    })
    .filter((day): day is ItineraryDay => Boolean(day && day.city));
}

function extractItineraryApiMessage(
  payload: unknown,
  locale: InterfaceLocale
): string | null {
  if (!isRecord(payload)) return null;
  const error = payload.error;
  if (isRecord(error)) {
    const localized =
      locale === "zh" ? error.userMessageZh : error.userMessageEn;
    if (typeof localized === "string" && localized.trim()) {
      return localized.trim();
    }
  }
  return null;
}

function sanitizeTravelGenerationDetail(
  detail: string,
  locale: InterfaceLocale
): string {
  const trimmed = detail.trim();
  const normalized = trimmed.toLowerCase();
  if (!trimmed) {
    return locale === "zh"
      ? "请稍后重试；如果仍失败，请联系 VIZA 支持。"
      : "Please retry shortly; contact VIZA support if it keeps failing.";
  }

  if (
    trimmed.startsWith("{") ||
    normalized.includes("fetch failed") ||
    normalized.includes("internal server error")
  ) {
    return locale === "zh"
      ? "旅行服务暂时不可用，已尝试备用生成路径。请稍后重试。"
      : "The travel service is temporarily unavailable. Backup generation was attempted; please retry shortly.";
  }

  if (
    normalized.includes("unauthorized") ||
    normalized.includes("forbidden") ||
    normalized.includes("session_expired")
  ) {
    return locale === "zh"
      ? "登录状态已过期，请重新登录后继续。你的旅行计划没有发生变化。"
      : "Your session has expired. Sign in again to continue. Your trip was not changed.";
  }

  return trimmed;
}

function getTravelGenerationErrorMessage(
  error: unknown,
  locale: InterfaceLocale
): string {
  const detail = error instanceof Error ? error.message : "";
  return sanitizeTravelGenerationDetail(detail, locale);
}

function buildItinerarySuccessIntro(
  locale: InterfaceLocale,
  result: TravelItineraryApiResponse
): string {
  const fallbackUsed = Array.isArray(result.fallbackUsed)
    ? result.fallbackUsed
    : [];
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];

  if (locale === "zh") {
    if (fallbackUsed.includes("google_places")) {
      const photoNote = warnings.includes("photos_pending")
        ? " 暂时无法获取真实图片的位置会先使用占位图。"
        : "";
      return `行程已经生成，已使用备用目的地数据补全行程。${photoNote}之后可以直接在聊天里继续修改，我会保存成新版本。`;
    }
    if (fallbackUsed.includes("llm_text")) {
      return "行程已经生成。旅行服务暂时不可用，所以我使用文字备用生成路径完成了初版；之后可以继续在聊天里修改。";
    }
    return "行程已经生成，我已经把每天安排整理到行程卡片里。之后可以直接在聊天里继续修改，我会保存成新版本。";
  }

  if (fallbackUsed.includes("google_places")) {
    const photoNote = warnings.includes("photos_pending")
      ? " Places without verified real photos use placeholders for now."
      : "";
    return `Your itinerary is ready. I used backup destination data to complete it.${photoNote} You can keep editing it in chat; I’ll save changes as new versions.`;
  }
  if (fallbackUsed.includes("llm_text")) {
    return "Your itinerary is ready. The travel service was unavailable, so I used the text-only backup generator for this version.";
  }
  return "Your itinerary is ready. I organized each day into itinerary cards, and you can keep editing it in chat; I’ll save changes as new versions.";
}

function buildItineraryModulePatch(
  result: TravelItineraryApiResponse
): Record<string, unknown> | undefined {
  const patch: Record<string, unknown> = {};
  if (result.enrichment) {
    patch.destinationEnrichment = result.enrichment;
  }
  if (
    result.debugId ||
    result.fallbackUsed ||
    result.warnings ||
    result.diagnostics
  ) {
    patch.travelPipeline = {
      debugId: result.debugId,
      fallbackUsed: result.fallbackUsed ?? [],
      warnings: result.warnings ?? [],
      diagnostics: result.diagnostics ?? null,
    };
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

function parseTravelRevisionResponse(
  raw: unknown,
  fallbackItinerary: ItineraryDay[],
  locale: InterfaceLocale
): TravelRevisionResult {
  if (!isRecord(raw)) {
    throw new Error(
      locale === "zh"
        ? "行程修改返回格式无效。"
        : "The itinerary update response was invalid."
    );
  }

  const rawAction = typeof raw.action === "string" ? raw.action : "";
  const action: TravelRevisionAction =
    rawAction === "revise" || rawAction === "restart" || rawAction === "clarify"
      ? rawAction
      : "clarify";
  const itinerary = normalizeItineraryDays(raw.itinerary);

  if (action === "revise" && itinerary.length === 0) {
    throw new Error(
      locale === "zh"
        ? "后端返回的修改后行程为空或格式无效。"
        : "The updated itinerary was empty or invalid."
    );
  }

  const quickReplies = Array.isArray(raw.quick_replies)
    ? raw.quick_replies.filter(isTravelQuickReply)
    : locale === "zh"
      ? ITINERARY_REVISION_QUICK_REPLIES
      : ITINERARY_REVISION_QUICK_REPLIES_EN;

  return {
    action,
    reply:
      typeof raw.reply === "string" && raw.reply.trim()
        ? localizeTravelText(raw.reply.trim(), locale)
        : action === "restart"
          ? locale === "zh"
            ? "可以，我们保留旧版本，先回到地图重新规划。"
            : "Sure. I’ll keep the old version and restart from the map."
          : locale === "zh"
            ? "我已处理这次行程修改。"
            : "I’ve handled this itinerary change.",
    itinerary: itinerary.length > 0 ? itinerary : fallbackItinerary,
    statePatch: isRecord(raw.state_patch) ? raw.state_patch : {},
    modulePatch: isRecord(raw.module_patch) ? raw.module_patch : {},
    editSummary:
      typeof raw.edit_summary === "string" && raw.edit_summary.trim()
        ? localizeTravelText(raw.edit_summary.trim(), locale)
        : action === "revise"
          ? locale === "zh"
            ? "已更新行程"
            : "Itinerary updated"
          : "",
    quickReplies:
      quickReplies.length > 0
        ? quickReplies
        : locale === "zh"
          ? ITINERARY_REVISION_QUICK_REPLIES
          : ITINERARY_REVISION_QUICK_REPLIES_EN,
  };
}

function itineraryRevisionSignature(itinerary: ItineraryDay[]): string {
  return JSON.stringify(
    itinerary.map((day) => ({
      day: String(day.day ?? ""),
      city: day.city.trim(),
      activities: day.activities.map((activity) => activity.trim()),
      food: day.food.map((food) => food.trim()),
      cost: day.cost.trim(),
    }))
  );
}

function hasRevisionPatch(value: Record<string, unknown>): boolean {
  return Object.keys(value).length > 0;
}

function hasVisibleRevisionChange(
  currentItinerary: ItineraryDay[],
  revision: TravelRevisionResult
): boolean {
  if (
    itineraryRevisionSignature(currentItinerary) !==
    itineraryRevisionSignature(revision.itinerary)
  ) {
    return true;
  }

  return (
    hasRevisionPatch(revision.statePatch) ||
    hasRevisionPatch(revision.modulePatch)
  );
}

function parseIsoDate(value: string | null | undefined): Date | null {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function replaceDatePart(
  value: string | undefined,
  nextDate: string
): string | undefined {
  if (!value) return value;
  const timeMatch = value.match(/(?:T|\s)(\d{1,2}:\d{2}(?::\d{2})?)/);
  const time = timeMatch?.[1]?.padStart(5, "0");
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return `${nextDate}T${time ?? "00:00:00"}`;
  }
  if (/^\d{4}-\d{2}-\d{2}\s/.test(value)) {
    return `${nextDate} ${time ?? "00:00"}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return nextDate;
  }
  return value;
}

function shiftDateByOriginalOffset(
  originalDeparture: string | undefined,
  originalTarget: string | undefined,
  nextDepartureDate: string
): string {
  const originalStart = parseIsoDate(originalDeparture);
  const originalEnd = parseIsoDate(originalTarget);
  const nextStart = parseIsoDate(nextDepartureDate);
  if (!originalStart || !originalEnd || !nextStart) return nextDepartureDate;

  const offsetDays = Math.max(
    0,
    Math.round((originalEnd.getTime() - originalStart.getTime()) / 86_400_000)
  );
  return toIsoDate(addDays(nextStart, offsetDays));
}

function travelRouteKey(
  from: string | null | undefined,
  to: string | null | undefined
): string {
  return `${normalizeCityKey(from ?? "")}->${normalizeCityKey(to ?? "")}`;
}

function getRevisionCityOrder(itinerary: ItineraryDay[]): string[] {
  const seen = new Set<string>();
  const cities: string[] = [];

  itinerary.forEach((day) => {
    const city = day.city.trim();
    const key = normalizeCityKey(city);
    if (!key || seen.has(key)) return;
    seen.add(key);
    cities.push(city);
  });

  return cities;
}

function getRevisionCityDays(
  itinerary: ItineraryDay[]
): Record<string, number> {
  const cityByKey = new Map<string, string>();
  const cityDaysByKey = new Map<string, number>();

  itinerary.forEach((day) => {
    const city = day.city.trim();
    const key = normalizeCityKey(city);
    if (!key) return;
    cityByKey.set(key, cityByKey.get(key) ?? city);
    cityDaysByKey.set(key, (cityDaysByKey.get(key) ?? 0) + 1);
  });

  return Object.fromEntries(
    Array.from(cityDaysByKey.entries()).map(([key, days]) => [
      cityByKey.get(key) ?? key,
      days,
    ])
  );
}

function getCityDayCount(
  cityDays: Record<string, number>,
  city: string
): number {
  const direct = cityDays[city];
  if (direct) return direct;
  const key = normalizeCityKey(city);
  const match = Object.entries(cityDays).find(
    ([candidate]) => normalizeCityKey(candidate) === key
  );
  return match?.[1] ?? 1;
}

function buildRevisionFlightLegs(
  state: TravelState,
  cities: string[]
): FlightLegResult[] {
  const route = [
    state.origin_city?.trim(),
    ...cities,
    state.return_city?.trim(),
  ].filter((city): city is string => Boolean(city));

  if (route.length < 2) return [];

  const startDate = parseIsoDate(state.departure_date) ?? new Date();
  const totalTripDays =
    state.travel_days ??
    cities.reduce(
      (sum, city) => sum + getCityDayCount(state.city_days, city),
      0
    );

  return route
    .map((from, index): FlightLegResult | null => {
      const to = route[index + 1];
      if (!to || normalizeCityKey(from) === normalizeCityKey(to)) return null;

      const priorCities = index === 0 ? [] : cities.slice(0, index);
      const isFinalReturnLeg =
        index === route.length - 2 &&
        Boolean(state.return_city?.trim()) &&
        normalizeCityKey(to) === normalizeCityKey(state.return_city ?? "");
      const offsetDays = isFinalReturnLeg
        ? Math.max(0, totalTripDays - 1)
        : priorCities.reduce(
            (sum, city) => sum + getCityDayCount(state.city_days, city),
            0
          );

      return {
        from,
        to,
        departure_date: toIsoDate(addDays(startDate, offsetDays)),
        options: [],
      };
    })
    .filter((leg): leg is FlightLegResult => Boolean(leg));
}

function buildRevisionHotelStays(
  state: TravelState,
  cities: string[]
): HotelStayResult[] {
  const startDate = parseIsoDate(state.departure_date) ?? new Date();
  let elapsedDays = 0;

  return cities.map((city) => {
    const nights = Math.max(1, getCityDayCount(state.city_days, city));
    const stay: HotelStayResult = {
      city,
      check_in: toIsoDate(addDays(startDate, elapsedDays)),
      check_out: toIsoDate(addDays(startDate, elapsedDays + nights)),
      nights,
      adults: state.travelers ?? undefined,
      options: [],
    };
    elapsedDays += nights;
    return stay;
  });
}

function realignFlightOptionDate(
  option: SelectedFlightOption["option"],
  leg: FlightLegResult
): SelectedFlightOption["option"] {
  if (!option) return option;
  const arrivalDate = shiftDateByOriginalOffset(
    option.departure,
    option.arrival,
    leg.departure_date
  );
  return {
    ...option,
    from: option.from ?? leg.from,
    to: option.to ?? leg.to,
    departure: replaceDatePart(option.departure, leg.departure_date),
    arrival: replaceDatePart(option.arrival, arrivalDate),
  };
}

function realignHotelOptionDate(
  option: SelectedHotelOption["option"],
  stay: HotelStayResult
): SelectedHotelOption["option"] {
  return {
    ...option,
    city: option.city ?? stay.city,
    check_in: stay.check_in,
    check_out: stay.check_out,
  };
}

function reconcileRevisionFlights(
  selectedFlights: SelectedFlightOption[],
  legs: FlightLegResult[],
  shouldRemoveFlights: boolean
): SelectedFlightOption[] {
  if (shouldRemoveFlights) {
    return legs.map((leg, index) => ({
      leg_index: index + 1,
      from: leg.from,
      to: leg.to,
      departure_date: leg.departure_date,
      skip: true,
      option: null,
      option_index: undefined,
    }));
  }

  const byRoute = new Map<string, SelectedFlightOption>();
  selectedFlights.forEach((flight) => {
    byRoute.set(travelRouteKey(flight.from, flight.to), flight);
  });

  return legs
    .map((leg, index): SelectedFlightOption | null => {
      const legIndex = index + 1;
      const existing =
        byRoute.get(travelRouteKey(leg.from, leg.to)) ??
        selectedFlights.find((flight) => flight.leg_index === legIndex);
      if (!existing) return null;

      return {
        ...existing,
        leg_index: legIndex,
        from: leg.from,
        to: leg.to,
        departure_date: leg.departure_date,
        option: existing.skip
          ? null
          : realignFlightOptionDate(existing.option, leg),
      };
    })
    .filter((flight): flight is SelectedFlightOption => Boolean(flight));
}

function reconcileRevisionHotels(
  selectedHotels: SelectedHotelOption[],
  stays: HotelStayResult[]
): SelectedHotelOption[] {
  const byCity = new Map<string, SelectedHotelOption>();
  selectedHotels.forEach((hotel) => {
    byCity.set(normalizeCityKey(hotel.city), hotel);
  });

  return stays
    .map((stay, index): SelectedHotelOption | null => {
      const stayIndex = index + 1;
      const existing =
        byCity.get(normalizeCityKey(stay.city)) ??
        selectedHotels.find((hotel) => hotel.stay_index === stayIndex);
      if (!existing) return null;

      return {
        ...existing,
        stay_index: stayIndex,
        city: stay.city,
        check_in: stay.check_in,
        check_out: stay.check_out,
        nights: stay.nights,
        option: realignHotelOptionDate(existing.option, stay),
      };
    })
    .filter((hotel): hotel is SelectedHotelOption => Boolean(hotel));
}

function reconcileRevisionStateWithItinerary(
  state: TravelState,
  itinerary: ItineraryDay[],
  shouldRemoveFlights: boolean
): TravelState {
  if (!itinerary.length) return state;

  const travelOrder = getRevisionCityOrder(itinerary);
  const cityDays = getRevisionCityDays(itinerary);
  const baseState: TravelState = {
    ...state,
    cities: travelOrder,
    travel_order: travelOrder,
    city_days: cityDays,
    travel_days: itinerary.length,
  };
  const flightLegs = buildRevisionFlightLegs(baseState, travelOrder);
  const hotelStays = buildRevisionHotelStays(baseState, travelOrder);

  return {
    ...baseState,
    selected_flights: reconcileRevisionFlights(
      state.selected_flights,
      flightLegs,
      shouldRemoveFlights
    ),
    selected_hotels: reconcileRevisionHotels(state.selected_hotels, hotelStays),
  };
}

function hasArbitraryReductionPermission(text: string): boolean {
  return /随便|任意|你帮我|帮我选|自动|都可以|无所谓|any|whatever|whichever|you choose|up to you/i.test(
    text
  );
}

function hasSpecificReductionTarget(
  text: string,
  itinerary: ItineraryDay[],
  state: TravelState
): boolean {
  if (
    /第\s*\d+\s*天|day\s*\d+|最后一天|最后一日|第一天|第一日|last day|first day|\d{1,2}\s*月\s*\d{1,2}\s*日/i.test(
      text
    )
  ) {
    return true;
  }

  const cities = Array.from(
    new Set([
      ...itinerary.map((day) => day.city),
      ...state.cities,
      ...state.travel_order,
    ])
  );

  return cities.some((city) => {
    const labels = [
      city,
      getCuratedCityLabel(city, "zh"),
      getCuratedCityLabel(city, "en"),
    ]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim())
      .filter(Boolean);

    return labels.some((label) =>
      new RegExp(escapeRegExp(label), "i").test(text)
    );
  });
}

function isAmbiguousDayReductionPrompt(
  text: string,
  itinerary: ItineraryDay[],
  state: TravelState
): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const asksToReduceDays =
    /(减少|减掉|缩短|删掉|删除|去掉|砍掉|少).{0,8}(\d+\s*天|一天|一日|day|days)|\b(remove|delete|drop|shorten|reduce)\b.{0,20}\b(\d+\s*days?|one day|a day)\b/i.test(
      trimmed
    );
  if (!asksToReduceDays) return false;
  if (hasArbitraryReductionPermission(trimmed)) return false;
  return !hasSpecificReductionTarget(trimmed, itinerary, state);
}

function getDayReductionClarificationQuickReplies(
  itinerary: ItineraryDay[],
  state: TravelState,
  locale: InterfaceLocale
): TravelQuickReply[] {
  const lastDay = itinerary.length;
  const cities = getRevisionCityOrder(itinerary);
  const firstCity = cities[0] ?? state.travel_order[0] ?? state.cities[0];
  const firstCityLabel = firstCity
    ? getDisplayPlaceName(firstCity, locale)
    : "";

  if (locale === "en") {
    return [
      { label: `Delete day ${lastDay}`, value: `Delete day ${lastDay}` },
      ...(firstCity
        ? [
            {
              label: `Reduce ${firstCityLabel}`,
              value: `Reduce one day in ${firstCity}`,
            },
          ]
        : []),
      {
        label: "You choose",
        value: "You choose one day to remove.",
      },
    ].slice(0, 3);
  }

  return [
    { label: `删除第 ${lastDay} 天`, value: `删除第 ${lastDay} 天` },
    ...(firstCity
      ? [
          {
            label: `从${firstCityLabel}减少`,
            value: `从${firstCityLabel}减少一天`,
          },
        ]
      : []),
    {
      label: "你帮我选一天",
      value: "你帮我选一天，减少任意一天",
    },
  ].slice(0, 3);
}

function applyRevisionPatches(
  baseState: TravelState,
  statePatch: Record<string, unknown>,
  modulePatch: Record<string, unknown>,
  itinerary: ItineraryDay[]
): TravelState {
  const nextState: TravelState = {
    ...baseState,
    countries: [...baseState.countries],
    cities: [...baseState.cities],
    city_days: { ...baseState.city_days },
    travel_order: [...baseState.travel_order],
    selected_flights: baseState.selected_flights.map((flight) => ({
      ...flight,
    })),
    selected_hotels: baseState.selected_hotels.map((hotel) => ({ ...hotel })),
    attached_files: [...baseState.attached_files],
  };

  if (isStringArray(statePatch.countries)) {
    nextState.countries = statePatch.countries;
    nextState.country = statePatch.countries[0] ?? nextState.country;
  }

  if (isStringArray(statePatch.cities)) {
    nextState.cities = statePatch.cities;
  }

  if (isStringArray(statePatch.travel_order)) {
    nextState.travel_order = statePatch.travel_order;
  }

  if (isRecord(statePatch.city_days)) {
    const cityDays: Record<string, number> = {};
    Object.entries(statePatch.city_days).forEach(([city, value]) => {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0) {
        cityDays[city] = Math.round(parsed);
      }
    });
    if (Object.keys(cityDays).length > 0) {
      nextState.city_days = cityDays;
    }
  }

  if (typeof statePatch.final_note === "string") {
    nextState.final_note = statePatch.final_note;
  }

  if (
    typeof statePatch.travel_days === "number" &&
    statePatch.travel_days > 0
  ) {
    nextState.travel_days = Math.round(statePatch.travel_days);
  }

  if (typeof statePatch.budget === "number" && statePatch.budget > 0) {
    nextState.budget = Math.round(statePatch.budget);
  }

  const shouldRemoveFlights =
    modulePatch.remove_flights === true ||
    modulePatch.flight_policy === "skip_all";
  if (shouldRemoveFlights) {
    nextState.selected_flights = nextState.selected_flights.map((flight) => ({
      ...flight,
      skip: true,
      option: null,
      option_index: undefined,
    }));
  }

  return reconcileRevisionStateWithItinerary(
    nextState,
    itinerary,
    shouldRemoveFlights
  );
}

function revisionRemovesFlights(
  modulePatch?: Record<string, unknown>
): boolean {
  return (
    modulePatch?.remove_flights === true ||
    modulePatch?.flight_policy === "skip_all"
  );
}

function revisionPrefersFourStarHotels(
  modulePatch?: Record<string, unknown>
): boolean {
  return (
    typeof modulePatch?.hotel_note === "string" &&
    /4星|四星|four.?star|4.?star/i.test(modulePatch.hotel_note)
  );
}

function formatSelectedFlights(
  flights: SelectedFlightOption[],
  modulePatch?: Record<string, unknown>,
  locale: InterfaceLocale = "zh"
): string {
  const isZh = locale === "zh";
  if (revisionRemovesFlights(modulePatch)) {
    return isZh
      ? "已按你的要求减少或移除航班，行程表中不会再自动补默认航班。"
      : "I reduced or removed flights as requested, so the itinerary table will not auto-fill default flights.";
  }

  if (!flights.length) {
    return isZh
      ? "默认航班会在行程表格中生成，可直接编辑航司、时间、价格和航班号。"
      : "Default flight rows will be generated in the itinerary table, and you can edit airline, time, price, and flight number.";
  }

  return flights
    .map((flight) => {
      const from = getDisplayPlaceName(flight.from, locale);
      const to = getDisplayPlaceName(flight.to, locale);

      if (flight.skip) {
        return isZh
          ? `路线 ${flight.leg_index}：${from} 到 ${to}。`
          : `Leg ${flight.leg_index}: ${from} to ${to}.`;
      }

      const option = flight.option;
      const airline =
        option?.airline ?? (isZh ? "未命名航司" : "Unnamed airline");
      const price = option?.price
        ? `${option.price} ${option.currency ?? "CNY"}`
        : isZh
          ? "价格未知"
          : "price unknown";
      const flightNumber = option?.flight_number
        ? isZh
          ? `，航班号 ${option.flight_number}`
          : `, flight ${option.flight_number}`
        : "";

      return isZh
        ? `路线 ${flight.leg_index}：${from} 到 ${to}，${airline}，${price}${flightNumber}。`
        : `Leg ${flight.leg_index}: ${from} to ${to}, ${airline}, ${price}${flightNumber}.`;
    })
    .join("\n");
}

function formatSelectedHotels(
  hotels: SelectedHotelOption[],
  modulePatch?: Record<string, unknown>,
  locale: InterfaceLocale = "zh"
): string {
  const isZh = locale === "zh";
  const fourStarNote = revisionPrefersFourStarHotels(modulePatch)
    ? isZh
      ? "已应用 4 星酒店偏好；"
      : "Applied the 4-star hotel preference; "
    : "";

  if (!hotels.length) {
    return isZh
      ? `${fourStarNote}默认酒店会在行程表格中生成，可直接编辑酒店名、地址、价格和联系方式。`
      : `${fourStarNote}default hotel rows will be generated in the itinerary table, and you can edit hotel name, address, price, and contact details.`;
  }

  return hotels
    .map((hotel) => {
      const city = getDisplayPlaceName(hotel.city, locale);
      const option = hotel.option;
      const name = option?.name ?? (isZh ? "未命名酒店" : "Unnamed hotel");
      const price = option?.price_per_night
        ? `${option.price_per_night} ${option.currency ?? "CNY"}${isZh ? "/晚" : "/night"}`
        : isZh
          ? "价格未知"
          : "price unknown";
      const rating =
        option?.rating !== undefined && option?.rating !== null
          ? isZh
            ? `评分 ${option.rating}`
            : `rating ${option.rating}`
          : isZh
            ? "暂无评分"
            : "no rating yet";
      const address = option?.address
        ? isZh
          ? `，地址 ${option.address}`
          : `, address ${option.address}`
        : "";
      const contact = option?.contact_phone
        ? isZh
          ? `，电话 ${option.contact_phone}`
          : `, phone ${option.contact_phone}`
        : "";

      return isZh
        ? `城市 ${hotel.stay_index}：${city}，${hotel.check_in} 到 ${hotel.check_out}，${hotel.nights} 晚，${fourStarNote}${name}，${price}，${rating}${address}${contact}。`
        : `City ${hotel.stay_index}: ${city}, ${hotel.check_in} to ${hotel.check_out}, ${hotel.nights} nights, ${fourStarNote}${name}, ${price}, ${rating}${address}${contact}.`;
    })
    .join("\n");
}

function createItineraryAssistantMessage(options: {
  itinerary: ItineraryDay[];
  selectedFlights: SelectedFlightOption[];
  selectedHotels: SelectedHotelOption[];
  intro?: string;
  modulePatch?: Record<string, unknown>;
  quickReplies?: TravelQuickReply[];
  locale: InterfaceLocale;
}): TravelChatMessage {
  const intro =
    options.intro?.trim() ||
    (options.locale === "zh"
      ? "行程已经生成，我已经把每天安排整理到行程卡片里。"
      : "Your itinerary is ready. I organized each day into itinerary cards.");
  const isZh = options.locale === "zh";
  const hasTransportNote =
    options.selectedFlights.length > 0 ||
    options.selectedHotels.length > 0 ||
    revisionRemovesFlights(options.modulePatch) ||
    revisionPrefersFourStarHotels(options.modulePatch);
  // With nothing chosen yet, one pointer to where flights and hotels are
  // changed reads better than two headings over boilerplate.
  const content = hasTransportNote
    ? `${intro}\n\n` +
      `${isZh ? "航班" : "Flights"}：\n${formatSelectedFlights(
        options.selectedFlights,
        options.modulePatch,
        options.locale
      )}\n\n` +
      `${isZh ? "酒店" : "Hotels"}：\n${formatSelectedHotels(
        options.selectedHotels,
        options.modulePatch,
        options.locale
      )}`
    : `${intro}\n\n${
        isZh
          ? "默认航班和酒店已放进每天的行程卡片，点「查看可选航班」「查看可选酒店」即可更换。"
          : "Default flights and hotels are already in each day's card; use \"View flight options\" or \"View hotel options\" to change them."
      }`;

  return {
    id: createMessageId(),
    role: "assistant",
    parts: [
      { type: "text", text: content },
      { type: "tool-itinerary", output: options.itinerary },
      ...(options.quickReplies?.length
        ? [
            {
              type: "quick_replies" as const,
              quick_replies: options.quickReplies,
            },
          ]
        : []),
    ],
  };
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function isStructuredTravelFormText(text: string): boolean {
  return text.includes(FORM_PAYLOAD_PREFIX);
}

function appendHiddenTravelFormPayload(
  text: string,
  payload: Record<string, unknown>
): string {
  return `${text.trim()}\n\n<!--${FORM_PAYLOAD_PREFIX}${JSON.stringify(payload)}-->`;
}

function withLatestUserResetPayload(
  messages: TravelChatMessage[]
): TravelChatMessage[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;

    return messages.map((item, itemIndex) => {
      if (itemIndex !== index) return item;

      let resetAttached = false;
      return {
        ...item,
        parts: item.parts.map((part) => {
          if (part.type !== "text" || resetAttached) return part;
          resetAttached = true;
          return {
            ...part,
            text: appendHiddenTravelFormPayload(part.text, { reset: true }),
          };
        }),
      };
    });
  }

  return messages;
}

function toAgentChatMessages(messages: TravelChatMessage[]) {
  return messages
    .map((message) => ({
      role: message.role,
      content: getVisibleMessageText(message),
    }))
    .filter((message) => message.content);
}

function isRawPromptCardTitle(value: string): boolean {
  const normalized = value.trim();
  return (
    /^我想去.+/.test(normalized) ||
    /^想去.+/.test(normalized) ||
    /^我不知道去哪/.test(normalized) ||
    /^不知道去哪/.test(normalized) ||
    /^(?:请)?(?:给我|帮我)?推荐/.test(normalized) ||
    /^I want to (?:visit|go to|travel to) .+/i.test(normalized) ||
    /^I'?m not sure where to go/i.test(normalized) ||
    /^(?:please\s+)?recommend\b/i.test(normalized)
  );
}

function sanitizeDestinationCards(
  cards: TravelDestinationCard[] | undefined
): TravelDestinationCard[] {
  if (!cards?.length) return [];

  const byStableKey = new Map<string, TravelDestinationCard>();
  cards.forEach((card) => {
    if (isRawPromptCardTitle(card.title)) return;
    const stableKey =
      card.destination_id ??
      card.id ??
      `${card.country}|${card.city ?? ""}|${card.title}`;
    byStableKey.set(stableKey.toLowerCase(), {
      ...card,
      id: card.id ?? stableKey,
      destination_id: card.destination_id ?? card.id ?? stableKey,
    });
  });

  return Array.from(byStableKey.values());
}

function pendingActionFieldLabel(
  path: TravelPendingActionPreview["path"],
  locale: InterfaceLocale
): string {
  const isZh = locale === "zh";
  const labels: Partial<
    Record<TravelPendingActionPreview["path"], [string, string]>
  > = {
    countries: ["目的地国家", "destination country"],
    cities: ["目的地城市", "destination city"],
    travel_days: ["出行天数", "trip length"],
    travelers: ["出行人数", "travelers"],
    budget: ["预算", "budget"],
    origin_country: ["出发国家", "origin country"],
    origin_city: ["出发城市", "origin city"],
    return_country: ["返程国家", "return country"],
    return_city: ["返程城市", "return city"],
    departure_date: ["出发日期", "departure date"],
    date_flexibility: ["日期灵活度", "date flexibility"],
    travel_order: ["游玩顺序", "travel order"],
    final_note: ["补充备注", "final note"],
  };
  const label = labels[path];
  return label ? label[isZh ? 0 : 1] : isZh ? "旅行信息" : "trip detail";
}

function formatPendingActionValue(
  action: TravelPendingActionPreview,
  locale: InterfaceLocale
): string {
  if (typeof action.valueNumber === "number") {
    const formatted = action.valueNumber.toLocaleString(
      locale === "zh" ? "zh-CN" : "en-US"
    );
    if (action.path === "budget") {
      return locale === "zh" ? `${formatted} 元` : `RMB ${formatted}`;
    }
    if (action.path === "travel_days") {
      return locale === "zh" ? `${formatted} 天` : `${formatted} days`;
    }
    if (action.path === "travelers") {
      return locale === "zh" ? `${formatted} 人` : `${formatted} travelers`;
    }
    return formatted;
  }
  if (typeof action.valueBoolean === "boolean") {
    return action.valueBoolean
      ? locale === "zh"
        ? "是"
        : "yes"
      : locale === "zh"
        ? "否"
        : "no";
  }
  if (action.valueText === "") {
    return locale === "zh" ? "无" : "none";
  }
  return (
    action.valueText?.trim() || (locale === "zh" ? "当前值" : "current value")
  );
}

function formatPendingAction(
  action: TravelPendingActionPreview,
  locale: InterfaceLocale
): string {
  const field = pendingActionFieldLabel(action.path, locale);
  const value = formatPendingActionValue(action, locale);
  if (action.op === "remove" || action.op === "unset") {
    return locale === "zh"
      ? `移除${field}：${value}`
      : `Remove ${field}: ${value}`;
  }
  if (action.op === "reset") {
    return locale === "zh" ? `重置${field}` : `Reset ${field}`;
  }
  if (action.op === "add") {
    return locale === "zh"
      ? `添加${field}：${value}`
      : `Add ${field}: ${value}`;
  }
  return `${field}：${value}`;
}

function createAssistantMessageFromAgentResponse(
  response: TravelAgentChatResponse,
  locale: InterfaceLocale
): TravelChatMessage {
  const parts: TravelChatMessage["parts"] = [];
  const reply = response.reply?.trim();
  const cards = sanitizeDestinationCards(response.cards);

  if (reply) {
    parts.push({ type: "text", text: localizeTravelText(reply, locale) });
  }

  if (cards.length) {
    parts.push({ type: "destination_cards", cards });
  }

  if (response.quick_replies?.length) {
    parts.push({
      type: "quick_replies",
      quick_replies: response.quick_replies.map((reply) => ({
        ...reply,
        label: localizeTravelText(reply.label, locale),
        value: localizeTravelText(reply.value, locale),
      })),
    });
  }

  if (
    response.ui_action === "collect_field" &&
    response.next_missing_field &&
    typeof response.state_version === "number"
  ) {
    parts.push({
      type: "planner_form",
      field: response.next_missing_field,
      stateVersion: response.state_version,
    });
  }

 return {
   id: createMessageId(),
   role: "assistant",
   parts: parts.length
     ? parts
      : [
          {
            type: "text",
            text:
              locale === "zh"
                ? "我在，想从哪里开始规划？"
                : "I’m here. Where would you like to start planning?",
          },
        ],
 };
}

function normalizeCandidateString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

function normalizeCandidateStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const normalized = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  return normalized.length ? Array.from(new Set(normalized)) : undefined;
}

function normalizeCandidatePositiveInteger(value: unknown): number | undefined {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseInt(value, 10)
        : Number.NaN;
  if (!Number.isInteger(parsed) || parsed <= 0) return undefined;
  return parsed;
}

function normalizeCandidateCityDays(
  value: unknown
): Record<string, number> | undefined {
  if (!isRecord(value)) return undefined;

  const entries = Object.entries(value)
    .map(([city, days]) => {
      const normalizedCity = city.trim();
      const normalizedDays = normalizeCandidatePositiveInteger(days);
      if (!normalizedCity || !normalizedDays) return null;
      return [normalizedCity, normalizedDays] as const;
    })
    .filter((entry): entry is readonly [string, number] => Boolean(entry));

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function coerceTravelIpLocation(raw: unknown): TravelIpLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const country =
    typeof record.country === "string" ? record.country.trim() : "";
  const city = typeof record.city === "string" ? record.city.trim() : "";
  if (!country || !city) return null;

  return {
    country,
    city,
    countryCode:
      typeof record.countryCode === "string"
        ? record.countryCode.trim()
        : undefined,
    source:
      typeof record.source === "string" ? record.source.trim() : undefined,
  };
}

function coerceTravelFormCandidatePayload(
  payload: Record<string, unknown>
): TravelFormCandidatePayload {
  const result: TravelFormCandidatePayload = {};
  const seedCountry = normalizeCandidateString(payload.seed_country);
  const seedCity = normalizeCandidateString(payload.seed_city);
  const country = normalizeCandidateString(payload.country);
  const countries = normalizeCandidateStringArray(payload.countries);
  const cities = normalizeCandidateStringArray(payload.cities);
  const travelOrder = normalizeCandidateStringArray(payload.travel_order);
  const cityDays = normalizeCandidateCityDays(payload.city_days);
  const travelDays = normalizeCandidatePositiveInteger(payload.travel_days);
  const travelers = normalizeCandidatePositiveInteger(payload.travelers);
  const budget = normalizeCandidatePositiveInteger(payload.budget);
  const originCountry = normalizeCandidateString(payload.origin_country);
  const originCity = normalizeCandidateString(payload.origin_city);
  const returnCountry = normalizeCandidateString(payload.return_country);
  const returnCity = normalizeCandidateString(payload.return_city);
  const finalNote = normalizeCandidateString(payload.final_note);

  if (seedCountry) {
    result.seed_country = seedCountry;
    if (seedCity) {
      result.seed_city = seedCity;
    }
  }

  if (seedCity) result.seed_city = seedCity;
  if (country) result.country = country;

  const normalizedCountries =
    countries ?? (seedCountry ? [seedCountry] : undefined);
  if (normalizedCountries) {
    result.countries = normalizedCountries;
    if (!result.country) {
      result.country = normalizedCountries.join("、");
    }
  }

  const normalizedCities = cities ?? (seedCity ? [seedCity] : undefined);
  if (normalizedCities) {
    result.cities = normalizedCities;
    result.travel_order = travelOrder ?? normalizedCities;
  }

  if (cityDays) result.city_days = cityDays;
  if (travelDays) result.travel_days = travelDays;
  if (travelers) result.travelers = travelers;
  if (budget) result.budget = budget;
  if (originCountry) result.origin_country = originCountry;
  if (originCity) result.origin_city = originCity;
  if (returnCountry) result.return_country = returnCountry;
  if (returnCity) result.return_city = returnCity;
  if (typeof payload.destination_confirmed === "boolean") {
    result.destination_confirmed = payload.destination_confirmed;
  }
  if (finalNote) result.final_note = finalNote;

  return result;
}

function withLocalCandidateDisplay(
  payload: TravelFormCandidatePayload
): TravelFormCandidatePayload {
  const display: TravelFormCandidatePayload["display"] = {};

  if (payload.seed_country) {
    display.seed_country = getLocalDisplayName(payload.seed_country);
  }
  if (payload.seed_city) {
    display.seed_city = getLocalDisplayName(payload.seed_city);
  }
  if (payload.country) {
    display.country = getLocalDisplayName(payload.country);
  }
  if (payload.countries?.length) {
    display.countries = payload.countries.map(getLocalDisplayName);
  }
  if (payload.cities?.length) {
    display.cities = payload.cities.map(getLocalDisplayName);
    display.city_labels = Object.fromEntries(
      payload.cities.map((city) => [city, getLocalDisplayName(city)])
    );
  }
  if (payload.travel_order?.length) {
    display.travel_order = payload.travel_order.map(getLocalDisplayName);
  }
  if (payload.origin_country) {
    display.origin_country = getLocalDisplayName(payload.origin_country);
  }
  if (payload.origin_city) {
    display.origin_city = getLocalDisplayName(payload.origin_city);
  }
  if (payload.return_country) {
    display.return_country = getLocalDisplayName(payload.return_country);
  }
  if (payload.return_city) {
    display.return_city = getLocalDisplayName(payload.return_city);
  }

  return Object.keys(display).length > 0 ? { ...payload, display } : payload;
}

function candidatePayloadHasSpecificTripSlots(
  payload: Record<string, unknown>
): boolean {
  return (
    typeof payload.travel_days === "number" ||
    typeof payload.travelers === "number" ||
    typeof payload.budget === "number" ||
    typeof payload.origin_city === "string" ||
    typeof payload.origin_country === "string"
  );
}

function normalizeCityKey(city: string): string {
  const key = normalizePlaceLookupKey(city);
  return (
    CANONICAL_PLACE_KEY_BY_LOCAL_NAME[key] ??
    CANONICAL_PLACE_KEY_ALIASES[key] ??
    key
  );
}

function getLocalDisplayName(value: string): string {
  const key = normalizeCityKey(value);
  return getCuratedCityLabel(value, "zh") ?? LOCAL_NAME_BY_KEY[key] ?? value;
}

function getDisplayPlaceName(value: string, locale: InterfaceLocale): string {
  if (locale === "zh") return getLocalDisplayName(value);
  return englishizeTravelText(getCuratedCityLabel(value, "en") ?? value);
}

function getGooglePlaceTargetId(placeId: string): string {
  return `google-place-${placeId}`;
}

function getGooglePlacesLanguage(locale: InterfaceLocale): string {
  return locale === "zh" ? "zh-CN" : "en";
}

function getGooglePlaceFilterTypes(
  filterId: GooglePlaceFilterId
): readonly SupportedGoogleAttractionType[] {
  return (
    GOOGLE_PLACE_FILTER_OPTIONS.find((option) => option.id === filterId)
      ?.types ?? []
  );
}

function formatGooglePlaceType(
  type: string | undefined,
  isZh: boolean
): string {
  if (!type) return isZh ? "景点" : "Attraction";
  const normalized = type.replace(/_/g, " ");
  if (!isZh) {
    return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
  }

  const zhTypeMap: Record<string, string> = {
    tourist_attraction: "景点",
    museum: "博物馆",
    art_gallery: "美术馆",
    historical_landmark: "历史地标",
    historical_place: "历史景点",
    monument: "纪念地标",
    park: "公园",
    national_park: "国家公园",
    garden: "花园",
    observation_deck: "观景台",
    amusement_park: "游乐园",
    zoo: "动物园",
    aquarium: "水族馆",
    church: "教堂",
    temple: "寺庙",
    mosque: "清真寺",
    synagogue: "会堂",
    stadium: "体育场",
    cultural_landmark: "文化地标",
    performing_arts_theater: "剧院",
  };
  return zhTypeMap[type] ?? normalized;
}

function formatGoogleReviewCount(
  count: number | undefined,
  isZh: boolean
): string {
  const safeCount = Math.max(0, Math.round(count ?? 0));
  return isZh
    ? `${safeCount.toLocaleString("zh-CN")} 条评价`
    : `${safeCount.toLocaleString("en-US")} reviews`;
}

function formatGoogleAttribution(
  attribution: TravelPlaceAttribution[] | undefined,
  isZh: boolean
): string | null {
  const names = attribution
    ?.map((item) => item.displayName?.trim())
    .filter((name): name is string => Boolean(name));
  if (!names?.length) return null;
  return `${isZh ? "照片：" : "Photo: "}${names.slice(0, 2).join(", ")}`;
}

function extractTravelPlaceCards(
  payload: TravelPlacesSearchResponse
): TravelPlaceCard[] {
  return Array.isArray(payload.cards)
    ? payload.cards.filter(isTravelPlaceCard)
    : [];
}

function extractTravelPlaceDetails(
  payload: TravelPlaceDetailsResponse
): TravelPlaceDetails | null {
  return isTravelPlaceDetails(payload.details) ? payload.details : null;
}

function getTravelPlacesError(payload: unknown, fallback: string): string {
  if (isRecord(payload) && typeof payload.error === "string") {
    return payload.error;
  }
  return fallback;
}

function appendUniquePlaces(
  values: string[],
  additions: Array<string | undefined>
): string[] {
  const result = values.filter((value) => value.trim());
  const seen = new Set(result.map((value) => normalizeCityKey(value)));

  additions.forEach((addition) => {
    const value = addition?.trim();
    if (!value) return;

    const key = normalizeCityKey(value);
    if (seen.has(key)) return;

    seen.add(key);
    result.push(value);
  });

  return result;
}

function createDestinationAppendPayload(
  state: TravelState,
  destination: {
    country?: string;
    countries?: string[];
    city?: string;
    cities?: string[];
    includeCityDays?: boolean;
    defaultCityDays?: number;
    cityDays?: Record<string, number>;
    travelDays?: number;
    travelers?: number;
    budget?: number;
    finalNote?: string;
  }
): TravelFormCandidatePayload | null {
  const existingCountries =
    state.countries.length > 0
      ? state.countries
      : state.country
        ? [state.country]
        : state.seed_country
          ? [state.seed_country]
          : [];
  const existingCities =
    state.cities.length > 0
      ? state.cities
      : state.seed_city
        ? [state.seed_city]
        : [];
  const targetCountries = [
    ...(destination.countries ?? []),
    destination.country,
  ];
  const targetCities = [...(destination.cities ?? []), destination.city];
  const nextCountries = appendUniquePlaces(existingCountries, targetCountries);
  const nextCities = appendUniquePlaces(existingCities, targetCities);
  const countryChanged = nextCountries.length !== existingCountries.length;
  const cityChanged = nextCities.length !== existingCities.length;
  const hasTripHintPatch = Boolean(
    destination.travelDays ||
      destination.travelers ||
      destination.budget ||
      destination.finalNote ||
      Object.keys(destination.cityDays ?? {}).length > 0
  );

  if (!countryChanged && !cityChanged && !hasTripHintPatch) return null;

  const nextOrder = state.travel_order.length
    ? appendUniquePlaces(
        state.travel_order.filter((city) =>
          nextCities.some(
            (nextCity) => normalizeCityKey(nextCity) === normalizeCityKey(city)
          )
        ),
        targetCities
      )
    : [];
  const payload: TravelFormCandidatePayload = {
    country: nextCountries.length > 0 ? nextCountries.join("、") : undefined,
    countries: nextCountries,
    cities: nextCities,
    travel_order:
      nextOrder.length === nextCities.length ? nextOrder : undefined,
  };

  if (destination.includeCityDays) {
    const nextCityDays = { ...state.city_days };
    targetCities.forEach((city) => {
      const value = city?.trim();
      if (!value) return;
      nextCityDays[value] ??= destination.defaultCityDays ?? 2;
    });
    Object.entries(destination.cityDays ?? {}).forEach(([city, days]) => {
      if (
        !nextCities.some(
          (nextCity) => normalizeCityKey(nextCity) === normalizeCityKey(city)
        )
      ) {
        return;
      }
      nextCityDays[city] = days;
    });
    if (Object.keys(nextCityDays).length > 0) {
      payload.city_days = nextCityDays;
    }
  }

  if (destination.travelDays) payload.travel_days = destination.travelDays;
  if (destination.travelers) payload.travelers = destination.travelers;
  if (destination.budget) payload.budget = destination.budget;
  if (destination.finalNote) {
    payload.final_note = state.final_note
      ? `${state.final_note}\n${destination.finalNote}`
      : destination.finalNote;
  }

  return withLocalCandidateDisplay(payload);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function englishizeTravelText(value: string): string {
  const withKnownText = ENGLISH_TEXT_REPLACEMENTS.reduce(
    (text, [source, target]) => text.replaceAll(source, target),
    value
  );
  return PLACE_TEXT_REPLACEMENTS.reduce((text, [source, target]) => {
    const pattern = new RegExp(escapeRegExp(target), "g");
    return text.replace(pattern, source);
  }, withKnownText);
}

const CJK_TEXT = /[\u3400-\u9fff]/u;
const LATIN_WORD = /\b[A-Za-z]{3,}\b/u;

function localizeTravelText(value: string, locale: InterfaceLocale): string {
  // Phrase swaps translate whole known phrases. When text in the other
  // language only partly matches ("第3天晚餐再便宜一点"), keep it as written
  // rather than show a half-translated mix.
  if (locale === "en") {
    const englished = englishizeTravelText(value);
    return stripTravelMarkdown(CJK_TEXT.test(englished) ? value : englished);
  }

  const localized = ENGLISH_TEXT_REPLACEMENTS.reduce(
    (text, [source, target]) => text.replaceAll(target, source),
    PLACE_TEXT_REPLACEMENTS.reduce((text, [source, target]) => {
      const pattern = new RegExp(`\\b${escapeRegExp(source)}\\b`, "g");
      return text.replace(pattern, target);
    }, value)
  ).replace(/\b(\d+(?:-\d+)?)\s*days\b/gi, "$1 天");

  const wasEnglish = !CJK_TEXT.test(value);
  return stripTravelMarkdown(
    wasEnglish && CJK_TEXT.test(localized) && LATIN_WORD.test(localized) ? value : localized
  );
}

function getSyntheticPlaceName(value: string, locale: InterfaceLocale): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  return locale === "zh"
    ? getLocalDisplayName(trimmed)
    : englishizeTravelText(getDisplayPlaceName(trimmed, locale));
}

function getSyntheticPlaceList(value: string, locale: InterfaceLocale): string {
 const separator = locale === "zh" ? "、" : ", ";
 return value
   .split(/[、,，]/)
   .map((item) => getSyntheticPlaceName(item, locale))
   .filter(Boolean)
   .join(separator);
}

function getStructuredTravelFormPayload(
  value: string
): TravelFormCandidatePayload | null {
  const htmlCommentPrefix = `<!--${FORM_PAYLOAD_PREFIX}`;
  const candidates: string[] = [];
  const trimmed = value.trim();
  if (trimmed.startsWith(FORM_PAYLOAD_PREFIX)) {
    candidates.push(trimmed.slice(FORM_PAYLOAD_PREFIX.length).trim());
  }
  const startIndex = value.indexOf(htmlCommentPrefix);
  if (startIndex >= 0) {
    const contentStart = startIndex + htmlCommentPrefix.length;
    const endIndex = value.indexOf("-->", contentStart);
    if (endIndex > contentStart) {
      candidates.push(value.slice(contentStart, endIndex).trim());
    }
  }

  for (const jsonText of candidates) {
    if (!jsonText) continue;
    try {
      const parsed = JSON.parse(jsonText) as unknown;
      if (!isRecord(parsed)) continue;
      const payload = coerceTravelFormCandidatePayload(parsed);
      if (Object.keys(payload).length > 0) return payload;
    } catch {
      // Older/manual messages may contain text that resembles a marker.
    }
  }

  return null;
}

function getSyntheticTravelUserText(
  value: string,
  locale: InterfaceLocale
): string {
  const structuredPayload = getStructuredTravelFormPayload(value);
  if (structuredPayload) {
    return createTravelFormMessage(structuredPayload, locale);
  }
  return localizeSyntheticTravelUserText(stripHiddenTravelPayloads(value), locale);
}

/**
 * Form and map actions are persisted as ordinary user messages for backend
 * compatibility. Translate only the exact templates emitted by those UI
 * actions so a manually authored message keeps its original language.
 */
function localizeSyntheticTravelUserText(
  value: string,
  locale: InterfaceLocale
): string {
  const text = stripTravelMarkdown(value).trim();
  if (!text) return text;

  if (locale === "en") {
   let match = text.match(
      /^出发地设为\s*(.*?)\s*[|｜，,]\s*(.*?)；返程地设为\s*(.*?)\s*[|｜，,]\s*(.*?)。$/
   );
    if (match) {
      return `Departure: ${getSyntheticPlaceName(match[2], locale)}, ${getSyntheticPlaceName(match[1], locale)}; return: ${getSyntheticPlaceName(match[4], locale)}, ${getSyntheticPlaceName(match[3], locale)}.`;
    }
    match = text.match(/^我想从\s*(.*?)\s*的\s*(.*?)\s*开始规划旅行。$/);
    if (match) {
      return `I’d like to start planning from ${getSyntheticPlaceName(match[2], locale)}, ${getSyntheticPlaceName(match[1], locale)}.`;
    }
    match = text.match(/^我想把\s*(.*?)\s*加入旅行计划。$/);
    if (match) return `I’d like to add ${getSyntheticPlaceName(match[1], locale)} to the trip.`;
    match = text.match(/^我想先去\s*(.*?)\s*旅行。$/);
    if (match) return `I’d like to visit ${getSyntheticPlaceName(match[1], locale)} first.`;
    match = text.match(/^我更新了目的地：城市\s*(.*?)；国家\s*(.*?)。$/);
    if (match) {
      return `I updated the destinations: cities ${getSyntheticPlaceList(match[1], locale)}; countries ${getSyntheticPlaceList(match[2], locale)}.`;
    }
    match = text.match(/^我选择了国家：\s*(.*?)。$/);
    if (match) return `I selected these countries: ${getSyntheticPlaceList(match[1], locale)}.`;
    match = text.match(/^我选择了城市：\s*(.*?)。$/);
    if (match) return `I selected these cities: ${getSyntheticPlaceList(match[1], locale)}.`;
    match = text.match(/^出行日期先按灵活出行：\s*(.*?)（默认两个月后）。$/);
    if (match) return `I’ll keep the travel dates flexible, starting around ${match[1]}.`;
    match = text.match(/^出行日期是\s*(.*?)。$/);
    if (match) return `The travel date is ${match[1]}.`;
    match = text.match(/^出行天数是\s*(\d+)\s*天。$/);
    if (match) return `The trip will last ${match[1]} days.`;
    match = text.match(/^我设置了停留天数：\s*(.*?)。$/);
    if (match) {
      const stay = match[1].replace(/(\d+)天/g, "$1 days").replace(/，/g, ", ");
      return `I set the stay length: ${englishizeTravelText(stay)}.`;
    }
    match = text.match(/^出行人数是\s*(\d+)\s*人。$/);
    if (match) return `There will be ${match[1]} travellers.`;
    match = text.match(/^预算是\s*(.*?)\s*RMB。$/);
    if (match) return `The budget is RMB ${match[1]}.`;
    match = text.match(/^游玩顺序：\s*(.*?)。$/);
    if (match) {
      return `The travel order is ${getSyntheticPlaceList(match[1].replace(/→/g, ","), locale).replace(/, /g, " → ")}.`;
    }
    if (text === "目的地就这些，继续规划后面的行程信息。") {
      return "Those are all my destinations. Continue with the rest of the trip details.";
    }
    if (text === "我还想继续添加其他国家或城市。") {
      return "I’d like to add another country or city.";
    }
    if (text === "我已确认航班选择。") return "I confirmed the flight selections.";
    if (text === "我已确认酒店选择。") return "I confirmed the hotel selections.";
    match = text.match(/^备注：(.+?)（附\s*(\d+)\s*个文件）$/);
    if (match) return `Note: ${match[1]} (${match[2]} file${match[2] === "1" ? "" : "s"} attached)`;
    match = text.match(/^备注：(.+)$/);
    if (match) return `Note: ${match[1]}`;
    match = text.match(/^我附上了\s*(\d+)\s*个文件供参考。$/);
    if (match) return `I attached ${match[1]} file${match[1] === "1" ? "" : "s"} for reference.`;
    if (text === "我没有额外备注，直接生成行程。") {
      return "I have no additional notes. Please build the itinerary.";
    }
    if (text === "我更新了旅行信息。") return "I updated the travel details.";
    return text;
  }

  let match = text.match(
    /^Departure:\s*(.*?),\s*(.*?);\s*return:\s*(.*?),\s*(.*?)\.$/i
  );
  if (!match) {
    match = text.match(
      /^Departure:\s*(.*?)\s*\|\s*(.*?);\s*Return:\s*(.*?)\s*\|\s*(.*?)\.$/i
    );
    if (match) {
      return `出发地设为 ${getSyntheticPlaceName(match[1], locale)}｜${getSyntheticPlaceName(match[2], locale)}；返程地设为 ${getSyntheticPlaceName(match[3], locale)}｜${getSyntheticPlaceName(match[4], locale)}。`;
    }
  }
    if (match) {
   return `出发地设为 ${getSyntheticPlaceName(match[2], locale)}｜${getSyntheticPlaceName(match[1], locale)}；返程地设为 ${getSyntheticPlaceName(match[4], locale)}｜${getSyntheticPlaceName(match[3], locale)}。`;
 }
 match = text.match(/^I’d like to start planning from\s*(.*?),\s*(.*?)\.$/i);
  if (match) return `我想从 ${getSyntheticPlaceName(match[2], locale)} 的 ${getSyntheticPlaceName(match[1], locale)} 开始规划旅行。`;
  match = text.match(/^I’d like to add\s*(.*?)\s*to the trip\.$/i);
  if (match) return `我想把 ${getSyntheticPlaceName(match[1], locale)} 加入旅行计划。`;
  match = text.match(/^I’d like to visit\s*(.*?)\s*first\.$/i);
  if (match) return `我想先去 ${getSyntheticPlaceName(match[1], locale)} 旅行。`;
  match = text.match(/^I updated the destinations:\s*cities\s*(.*?);\s*countries\s*(.*?)\.$/i);
  if (match) {
    return `我更新了目的地：城市 ${getSyntheticPlaceList(match[1], locale)}；国家 ${getSyntheticPlaceList(match[2], locale)}。`;
  }
  match = text.match(/^I selected these countries:\s*(.*?)\.$/i);
  if (match) return `我选择了国家：${getSyntheticPlaceList(match[1], locale)}。`;
  match = text.match(/^I selected these cities:\s*(.*?)\.$/i);
  if (match) return `我选择了城市：${getSyntheticPlaceList(match[1], locale)}。`;
  match = text.match(/^The travel date is\s*(.*?)\.$/i);
  if (match) return `出行日期是 ${match[1]}。`;
 match = text.match(/^I’ll keep the travel dates flexible, starting around\s*(.*?)\.$/i);
 if (match) return `出行日期先按灵活出行：${match[1]}（默认两个月后）。`;
  match = text.match(/^The trip will last\s*(\d+)\s*days\.$/i);
 if (match) return `出行天数是 ${match[1]} 天。`;
  match = text.match(/^There will be\s*(\d+)\s*travellers\.$/i);
  if (match) return `出行人数是 ${match[1]} 人。`;
  match = text.match(/^The budget is\s*RMB\s*(.*?)\.$/i);
  if (match) return `预算是 ${match[1]} RMB。`;
  match = text.match(/^(?:Travel order:|The travel order is)\s*(.*?)\.$/i);
  if (match) return `游玩顺序：${getSyntheticPlaceList(match[1].replace(/→/g, ","), locale).replace(/, /g, " → ")}。`;
  if (text === "Those are all my destinations. Continue with the rest of the trip details.") {
    return "目的地就这些，继续规划后面的行程信息。";
  }
  if (text === "I’d like to add another country or city.") {
    return "我还想继续添加其他国家或城市。";
  }
  if (text === "I confirmed the flight selections.") return "我已确认航班选择。";
  if (text === "I confirmed the hotel selections.") return "我已确认酒店选择。";
  match = text.match(/^Note:\s*(.+?)\s*\((\d+)\s*files? attached\)\.?$/i);
  if (match) return `备注：${match[1]}（附 ${match[2]} 个文件）`;
  match = text.match(/^Note:\s*(.+)$/i);
  if (match) return `备注：${match[1]}`;
  match = text.match(/^I attached\s*(\d+)\s*files? for reference\.$/i);
  if (match) return `我附上了 ${match[1]} 个文件供参考。`;
  if (text === "I have no additional notes. Please build the itinerary.") {
    return "我没有额外备注，直接生成行程。";
  }
 if (text === "I have no extra notes. Generate the itinerary directly.") {
   return "我没有额外备注，直接生成行程。";
 }
  if (text === "I updated the travel details.") return "我更新了旅行信息。";
  return text;
}

function localizeSuggestedDays(
  value: string | null | undefined,
  locale: InterfaceLocale
): string {
  if (!value) return locale === "zh" ? "3-5 天" : "3-5 days";
  return localizeTravelText(value, locale);
}

function getCityContext(city: string) {
  const key = normalizeCityKey(city);
  return CITY_CONTEXT[key] ?? null;
}

function createSeededRandom(seed: string): () => number {
  let state = hashString(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pickRandomFeaturedCities(count: number, seed?: string): string[] {
  const pool = [...FEATURED_DESTINATION_CITIES];
  const random = seed ? createSeededRandom(seed) : Math.random;
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [pool[index], pool[swapIndex]] = [pool[swapIndex], pool[index]];
  }
  return pool.slice(0, Math.max(0, Math.min(count, pool.length)));
}

function createFeaturedDestinationCards(
  locale: InterfaceLocale = "en",
  seed?: string
): TravelDestinationCard[] {
  const isZh = locale === "zh";
  return pickRandomFeaturedCities(2, seed).map((city) => {
    const context = getCityContext(city);
    const cityLabel = isZh ? getLocalDisplayName(city) : city;
    const country = context?.countryEn ?? city;
    const coordinate = FEATURED_CITY_COORDINATES[normalizeCityKey(city)];
    return {
      type: "destination" as const,
      id: `featured-${normalizeCityKey(city)}`,
      destination_id: `featured-${normalizeCityKey(city)}`,
      title: city,
      subtitle: context
        ? `${isZh ? context.countryZh : context.countryEn} · ${isZh ? "精选城市路线" : "featured city route"}`
        : isZh
          ? "精选目的地路线"
          : "Featured destination route",
      country,
      city,
      image_key: normalizeCityKey(city),
      highlights: [
        isZh ? "精选路线" : "featured route",
        isZh ? (context?.countryZh ?? "旅行目的地") : "travel context",
        isZh ? "可查看地图" : "map-ready",
      ],
      suggested_days: context?.days ?? "3-5 days",
      map_marker: coordinate
        ? { lat: coordinate[0], lng: coordinate[1] }
        : undefined,
      action_label: isZh
        ? `加入计划：${cityLabel}`
        : `Add ${cityLabel} to plan`,
      payload: {
        seed_country: country,
        seed_city: city,
        country,
        countries: [country],
        cities: [city],
        travel_order: [city],
        city_days: { [city]: 3 },
      },
    };
  });
}

function buildMapIntro(
  kind: MapTarget["kind"],
  label: string,
  city?: string,
  locale: InterfaceLocale = "zh"
): string {
  const context = city ? getCityContext(city) : null;
  const isZh = locale === "zh";
  const cityName = city ? getDisplayPlaceName(city, locale) : isZh ? "目的地" : "the destination";
  if (kind === "hotel") {
    return isZh
      ? `酒店位置已加入路线。建议优先选择靠近交通枢纽或核心景区的住宿，便于压缩通勤时间。${cityName}可按预算分区筛选。`
      : `The hotel in ${cityName} has been added to the route. Choose a stay near transit or the main sights to keep transfers short, then filter by budget.`;
  }

 if (kind === "hotspot") {
   return isZh
     ? `${cityName}热门景点：${label}。建议错峰前往，优先安排在白天与傍晚两个黄金时段，拍照和步行体验更好。`
      : `Popular attraction in ${cityName}: ${getDisplayAttractionName(city ?? "", label, locale)}. Visit outside peak hours and allow time in the daytime or early evening for walking and photos.`;
 }

  if (kind === "city") {
    if (context && isZh) return context.intro;
    return isZh
      ? `${label}是这条路线中的关键停靠城市，可围绕地标、街区步行和本地美食构建 1-3 天节奏。`
      : `${getDisplayPlaceName(label, locale)} is a key stop on this route. Build a one-to-three-day plan around landmarks, walkable neighbourhoods, and local food.`;
  }

  return isZh
    ? `${label}路线总览。建议把同区域景点聚在同一天，减少折返，提高游玩效率。`
    : `${getDisplayPlaceName(label, locale)} route overview. Group nearby sights on the same day to reduce backtracking and keep the itinerary efficient.`;
}

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function isStableTravelImageSrc(
  imageSrc: string | null | undefined
): imageSrc is string {
  return Boolean(imageSrc && !/^https?:\/\//i.test(imageSrc));
}

function getCityImage(city: string): string {
  const curatedCityImage = getTravelCityImage(city);
  if (isStableTravelImageSrc(curatedCityImage)) return curatedCityImage;

  const key = normalizeCityKey(city);
  const direct = DESTINATION_IMAGE_BY_KEY[key];
  if (direct) return direct;

  return DESTINATION_IMAGE_FALLBACK;
}

function getDestinationCardImage(
  card: TravelDestinationCard,
  city: string
): string {
  if (
    card.cover_image_url &&
    isStableTravelImageSrc(card.cover_image_url) &&
    card.image_status !== "placeholder" &&
    card.source_status !== "llm_generated"
  ) {
    return card.cover_image_url;
  }

  return getCityImage(city);
}

function getAttractionImage(city: string, attraction: string): string {
 const attractionImage = findTravelAttraction(city, attraction)?.imageSrc;
 if (isStableTravelImageSrc(attractionImage)) return attractionImage;

 return DESTINATION_IMAGE_FALLBACK;
}

function getDisplayAttractionName(
  city: string,
  value: string,
  locale: InterfaceLocale
): string {
  const attraction = findTravelAttraction(city, value);
  if (locale === "en" && attraction) {
    const englishName = [
      ...(attraction.aliases ?? []),
      attraction.location,
      attraction.name,
    ].find(
      (candidate) =>
        Boolean(candidate?.trim()) &&
        /[A-Za-z]/.test(candidate) &&
        !/[\\u3400-\\u9fff]/.test(candidate)
    );
    if (englishName) return englishName.trim();
  }
  return locale === "zh" ? attraction?.name ?? value : getDisplayPlaceName(value, locale);
}

function getGoogleCityCoordinates(
  city: string,
  lookup: Record<string, GoogleGeocodeCoordinate>
): [number, number] | null {
  const key = normalizeCityKey(city);
  return (
    getGoogleCoordinateByKey(key, lookup) ??
    getCuratedTravelCityCoordinates(city)
  );
}

function getGoogleCoordinateByKey(
  key: string,
  lookup: Record<string, GoogleGeocodeCoordinate>
): [number, number] | null {
  const coordinate = lookup[key];
  if (!coordinate) return null;
  return [coordinate.lat, coordinate.lng];
}

function buildGoogleGeocodeItem(city: string): GoogleGeocodeRequestItem | null {
  const trimmedCity = city.trim();
  if (!trimmedCity) return null;

  const key = normalizeCityKey(trimmedCity);
  const localName = getLocalDisplayName(trimmedCity);
  const context = getCityContext(trimmedCity);
  const isChangsha = key === "changsha" || key === "长沙" || key === "长沙市";
  const query = isChangsha
    ? `${localName}, 湖南, 中国`
    : context
      ? `${localName}, ${context.countryZh}`
      : localName !== trimmedCity
        ? `${localName}, ${trimmedCity}`
        : trimmedCity;

  return { key, query };
}

function getHotspotGeocodeKey(city: string, hotspot: string): string {
  return `${normalizeCityKey(city)}:${normalizePlaceLookupKey(hotspot)}`;
}

function buildGoogleHotspotGeocodeItem(
  city: string,
  hotspot: string
): GoogleGeocodeRequestItem | null {
  const trimmedCity = city.trim();
  const trimmedHotspot = hotspot.trim();
  if (!trimmedCity || !trimmedHotspot) return null;

  const cityName = getLocalDisplayName(trimmedCity);
  const hotspotName = getLocalDisplayName(trimmedHotspot);
  const context = getCityContext(trimmedCity);
  const cityKey = normalizeCityKey(trimmedCity);
  const isChangsha =
    cityKey === "changsha" || cityKey === "长沙" || cityKey === "长沙市";
  const query = isChangsha
    ? `${hotspotName}, ${cityName}, 湖南, 中国`
    : context
      ? `${hotspotName}, ${cityName}, ${context.countryZh}`
      : `${hotspotName}, ${cityName}`;

  return {
    key: getHotspotGeocodeKey(trimmedCity, trimmedHotspot),
    query,
  };
}

function buildRouteCityNames(
  originCity: string | null,
  orderedCities: string[],
  returnCity: string | null
): string[] {
  if (orderedCities.length === 0) return [];

  const routeCities: string[] = [];
  const origin = originCity?.trim();
  const destination = returnCity?.trim();

  if (origin) routeCities.push(origin);
  routeCities.push(...orderedCities);
  if (destination && routeCities[routeCities.length - 1] !== destination) {
    routeCities.push(destination);
  }

  return routeCities;
}

function buildGoogleRouteCoordinates(
  routeCities: string[],
  lookup: Record<string, GoogleGeocodeCoordinate>
): Array<[number, number]> {
  const coordinates = routeCities
    .map((city) => getGoogleCityCoordinates(city, lookup))
    .filter((coordinate): coordinate is [number, number] =>
      Boolean(coordinate)
    );

  return coordinates.length === routeCities.length ? coordinates : [];
}

function withOffset(
  center: [number, number],
  seed: string,
  amplitude: number = 0.22
): [number, number] {
  const value = hashString(seed);
  const angle = (value % 360) * (Math.PI / 180);
  const radius = ((value % 100) / 100) * amplitude + 0.06;
  const lat = center[0] + Math.sin(angle) * radius;
  const lng = center[1] + Math.cos(angle) * radius;
  return [lat, lng];
}

function toCoordinate(value: string | number | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getHotspotsForCity(city: string): string[] {
  const curatedHotspots = getTravelAttractionNamesForCity(city);
  if (curatedHotspots.length) return curatedHotspots;

  const key = normalizeCityKey(city);
  const matched = HOTSPOTS_BY_CITY[key];
  if (matched && matched.length) return matched;
  return [];
}

export function TravelChatClient({
  applicationId,
  embedded = false,
}: TravelChatClientProps) {
  const locale = useLocale();
  const nextIntlInterfaceLocale = isChineseLocale(locale) ? "zh" : "en";
  const [interfaceLocale, setInterfaceLocale] = useState<InterfaceLocale>(
    () => nextIntlInterfaceLocale
  );
  const isZh = interfaceLocale === "zh";
  const travelAgentLocale = toTravelAgentLocale(interfaceLocale);
  const archiveKey = useMemo(
    () => getTravelChatArchiveKey(applicationId),
    [applicationId]
  );
  const [sessions, setSessions] = useState<TravelChatSession[]>(() => [
    createTravelChatSession(
      interfaceLocale,
      `initial:${applicationId ?? "no-application"}:${interfaceLocale}`
    ),
  ]);
  const sessionsRef = useRef<TravelChatSession[]>(sessions);
  const [activeSessionId, setActiveSessionId] = useState(() => sessions[0].id);
  const [archiveLoadedKey, setArchiveLoadedKey] = useState<string | null>(null);
  const [remoteArchiveHydratedKey, setRemoteArchiveHydratedKey] = useState<
    string | null
  >(null);
  const [
    remoteArchivePersistenceReadyKey,
    setRemoteArchivePersistenceReadyKey,
  ] = useState<string | null>(null);
  const [canonicalStateHydratedKey, setCanonicalStateHydratedKey] = useState<
    string | null
  >(null);
  const [status, setStatus] = useState<TravelChatStatus>("ready");
  // Until saved chats are restored, a message could land in a chat that is
  // about to be replaced, so nothing can be sent yet.
  const canSendMessages = status === "ready" && archiveLoadedKey === archiveKey;
  const [travelHealth, setTravelHealth] = useState<TravelHealthResponse | null>(
    null
  );
  const [travelHealthError, setTravelHealthError] = useState("");
  const [brokenDestinationImages, setBrokenDestinationImages] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [activeMapTargetId, setActiveMapTargetId] = useState<string>("");
  const [mapModeSessionIds, setMapModeSessionIds] = useState<string[]>([]);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [prefetchedIpLocation, setPrefetchedIpLocation] =
    useState<TravelIpLocation | null>(null);
  const [prefetchedIpLocationError, setPrefetchedIpLocationError] = useState<
    string | null
  >(null);
  const [isPrefetchingIpLocation, setIsPrefetchingIpLocation] = useState(false);
  const [googleCityCoordinates, setGoogleCityCoordinates] = useState<
    Record<string, GoogleGeocodeCoordinate>
  >({});
  const [googlePlaceFilterId, setGooglePlaceFilterId] =
    useState<GooglePlaceFilterId>("all");
  const [googlePlaceCards, setGooglePlaceCards] = useState<TravelPlaceCard[]>(
    []
  );
  const [googlePlacesStatus, setGooglePlacesStatus] =
    useState<TravelPlacesFetchStatus>("idle");
  const [googlePlacesError, setGooglePlacesError] = useState("");
  const [googlePlacesRetryNonce, setGooglePlacesRetryNonce] = useState(0);
  const [googlePlacesRequestedCity, setGooglePlacesRequestedCity] =
    useState("");
  const [selectedGooglePlaceId, setSelectedGooglePlaceId] = useState<
    string | null
  >(null);
  const [selectedGooglePlaceFallback, setSelectedGooglePlaceFallback] =
    useState<TravelPlaceCard | null>(null);
  const [googlePlaceDetails, setGooglePlaceDetails] =
    useState<TravelPlaceDetails | null>(null);
  const [googlePlaceDetailsStatus, setGooglePlaceDetailsStatus] =
    useState<TravelPlacesFetchStatus>("idle");
  const [googlePlaceDetailsError, setGooglePlaceDetailsError] = useState("");
  const messageScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRailRef = useRef<HTMLDivElement | null>(null);
  const scrollDragOffsetRef = useRef(0);
  const lastAutoScrolledMessageIdRef = useRef<string | null>(null);
  const selectedCityFocusKeyRef = useRef("");
  const failedGeocodeKeysRef = useRef<Set<string>>(new Set());
  const inFlightGeocodeKeysRef = useRef<Set<string>>(new Set());
  const [scrollThumb, setScrollThumb] = useState<ScrollThumbState>({
    top: 0,
    height: 0,
    visible: false,
  });

  useEffect(() => {
    setInterfaceLocale(readGlobalInterfaceLocale(nextIntlInterfaceLocale));
  }, [nextIntlInterfaceLocale]);

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch("/api/travel/health?probe=passive", {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          });
          const payload = (await response
            .json()
            .catch(() => null)) as TravelHealthResponse | null;
          if (!response.ok || !payload) {
            throw new Error("travel_health_unavailable");
          }
          setTravelHealth(payload);
          setTravelHealthError("");
        } catch (error) {
          if (controller.signal.aborted) return;
          setTravelHealth(null);
          setTravelHealthError(
            error instanceof Error ? error.message : "travel_health_unavailable"
          );
        }
      })();
    }, 1_500);

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const syncLocale = () => {
      setInterfaceLocale(readGlobalInterfaceLocale(nextIntlInterfaceLocale));
    };
    const handleLocaleChange = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === "string") {
        setInterfaceLocale(normalizeInterfaceLocale(event.detail));
        return;
      }
      syncLocale();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === LOCALE_COOKIE) {
        syncLocale();
      }
    };

    window.addEventListener("viza:locale-change", handleLocaleChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("viza:locale-change", handleLocaleChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [nextIntlInterfaceLocale]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  const activeSession = useMemo(
    () =>
      sessions.find((session) => session.id === activeSessionId) ?? sessions[0],
    [activeSessionId, sessions]
  );
  const messages = activeSession?.messages ?? EMPTY_TRAVEL_MESSAGES;
  const sessionHistoryItems = useMemo(
    () =>
      sessions.map((session) => ({
        id: session.id,
        title: session.title,
        updatedAt: session.updatedAt,
        searchText: session.messages.map(getVisibleMessageText).join("\n"),
      })),
    [sessions]
  );
  const savedGooglePlaceIds = useMemo(
    () =>
      new Set(
        (activeSession?.savedGooglePlaces ?? []).map((item) => item.placeId)
      ),
    [activeSession?.savedGooglePlaces]
  );

  const updateTravelSession = useCallback(
    (
      sessionId: string,
      updater: (session: TravelChatSession) => TravelChatSession
    ) => {
      setSessions((currentSessions) => {
        const nextSessions = currentSessions.map((session) => {
          if (session.id !== sessionId) return session;
          return normalizeTravelChatSession(updater(session), interfaceLocale);
        });
        sessionsRef.current = nextSessions;
        return nextSessions;
      });
   },
    [interfaceLocale]
  );

  const setSessionMessages = useCallback(
    (
      sessionId: string,
      next:
        | TravelChatMessage[]
        | ((current: TravelChatMessage[]) => TravelChatMessage[])
    ) => {
      updateTravelSession(sessionId, (session) => {
        const nextMessages =
          typeof next === "function" ? next(session.messages) : next;
        return {
          ...session,
          messages: nextMessages,
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [updateTravelSession]
  );

  const travelState = useMemo(
    () => activeSession?.stateSnapshot ?? createInitialTravelState(),
    [activeSession?.stateSnapshot]
  );
  const latestItinerary = useMemo(
    () => getTravelItineraryFromMessages(messages),
    [messages]
  );
  const sharedItineryRows = useMemo(
    () => getTravelItineryRowsFromMessages(messages),
    [messages]
  );
  const activeTravelVersion = useMemo(() => {
    const versions = activeSession?.versions ?? [];
    return (
      versions.find(
        (version) => version.id === activeSession?.activeVersionId
      ) ??
      versions[versions.length - 1] ??
      null
    );
  }, [activeSession?.activeVersionId, activeSession?.versions]);
  const latestTravelVersion =
    activeSession?.versions?.[activeSession.versions.length - 1] ?? null;
  const isViewingHistoricalVersion = Boolean(
    activeTravelVersion &&
      latestTravelVersion &&
      activeTravelVersion.id !== latestTravelVersion.id
  );
  const displayItinerary = activeTravelVersion?.itinerary ?? latestItinerary;
  const displayTravelState = useMemo(() => {
    const versionState = activeTravelVersion?.travelState;
    if (!versionState) return travelState;
    if (isViewingHistoricalVersion) return versionState;
    // Revisions update the version, not the chat's state: take the route
    // (cities, days per city, trip length) from the itinerary being shown.
    return {
      ...travelState,
      cities: versionState.cities,
      travel_order: versionState.travel_order,
      city_days: versionState.city_days,
      travel_days: versionState.travel_days,
    };
  }, [activeTravelVersion?.travelState, isViewingHistoricalVersion, travelState]);
  const missingField = useMemo(
    () => nextMissingField(travelState),
    [travelState]
  );
  const hasDestinationSelection = useMemo(() => {
    const hasCountry =
      travelState.countries.length > 0 || Boolean(travelState.country);
    const hasCities = travelState.cities.length > 0;

    return hasCountry && hasCities;
  }, [
    travelState.cities.length,
    travelState.countries.length,
    travelState.country,
  ]);
  const canAddDestinationFromMap = status === "ready";

  const orderedCities = useMemo(() => {
    const order = travelState.travel_order.filter((city) =>
      travelState.cities.includes(city)
    );
    return order.length === travelState.cities.length
      ? order
      : travelState.cities;
  }, [travelState.cities, travelState.travel_order]);
  const displayOrderedCities = useMemo(() => {
    const order = displayTravelState.travel_order.filter((city) =>
      displayTravelState.cities.includes(city)
    );
    return order.length === displayTravelState.cities.length
      ? order
      : displayTravelState.cities;
  }, [displayTravelState.cities, displayTravelState.travel_order]);
  const selectedCityFocusKey = useMemo(
    () => travelState.cities.map((city) => normalizeCityKey(city)).join("|"),
    [travelState.cities]
  );
  const routeCityNames = useMemo(
    () =>
      buildRouteCityNames(
        travelState.origin_city,
        orderedCities,
        travelState.return_city
      ),
    [orderedCities, travelState.origin_city, travelState.return_city]
  );
  const shouldShowCitySuggestions = useMemo(
    () =>
      !hasDestinationSelection &&
      messages.some((message) =>
        message.parts.some((part) => part.type === "destination_cards")
      ),
    [hasDestinationSelection, messages]
  );
  const displayItineraryRouteCityNames = useMemo(
    () =>
      buildRouteCityNames(
        displayTravelState.origin_city,
        displayOrderedCities,
        displayTravelState.return_city
      ),
    [
      displayOrderedCities,
      displayTravelState.origin_city,
      displayTravelState.return_city,
    ]
  );
  const googleGeocodeItems = useMemo(() => {
    const itemByKey = new Map<string, GoogleGeocodeRequestItem>();
    const addItem = (item: GoogleGeocodeRequestItem | null) => {
      if (!item) return;
      itemByKey.set(item.key, item);
    };
    const addCity = (city: string | null | undefined) => {
      const trimmedCity = city?.trim();
      if (!trimmedCity) return;
      if (getCuratedTravelCityCoordinates(trimmedCity)) return;
      addItem(buildGoogleGeocodeItem(trimmedCity));
    };
    const addHotspotsForCity = (city: string | null | undefined) => {
      const trimmedCity = city?.trim();
      if (!trimmedCity) return;
      getHotspotsForCity(trimmedCity).forEach((hotspot) => {
        const attraction = findTravelAttraction(trimmedCity, hotspot);
        if (
          attraction &&
          Number.isFinite(attraction.lat) &&
          Number.isFinite(attraction.lng)
        ) {
          return;
        }
        addItem(buildGoogleHotspotGeocodeItem(trimmedCity, hotspot));
      });
    };

    routeCityNames.forEach(addCity);
    displayItineraryRouteCityNames.forEach(addCity);
    orderedCities.forEach(addCity);
    displayOrderedCities.forEach(addCity);
    travelState.selected_hotels.forEach((hotel) => addCity(hotel.city));
    displayTravelState.selected_hotels.forEach((hotel) => addCity(hotel.city));
    orderedCities.forEach(addHotspotsForCity);
    displayOrderedCities.forEach(addHotspotsForCity);

    return Array.from(itemByKey.values());
  }, [
    displayItineraryRouteCityNames,
    displayOrderedCities,
    orderedCities,
    routeCityNames,
    travelState.selected_hotels,
    displayTravelState.selected_hotels,
  ]);

  useEffect(() => {
    const pendingItems = googleGeocodeItems.filter((item) => {
      if (googleCityCoordinates[item.key]) return false;
      return (
        !failedGeocodeKeysRef.current.has(item.key) &&
        !inFlightGeocodeKeysRef.current.has(item.key)
      );
    });

    if (pendingItems.length === 0) return;
    pendingItems.forEach((item) =>
      inFlightGeocodeKeysRef.current.add(item.key)
    );

    let disposed = false;

    void (async () => {
      try {
        const response = await fetch("/api/travel/geocode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: pendingItems }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          results?: GoogleGeocodeResult[];
          error?: string;
        };

        if (!response.ok) {
          pendingItems.forEach((item) =>
            failedGeocodeKeysRef.current.add(item.key)
          );
          return;
        }

        const nextCoordinates: Record<string, GoogleGeocodeCoordinate> = {};
        payload.results?.forEach((result) => {
          if (
            typeof result.lat === "number" &&
            Number.isFinite(result.lat) &&
            typeof result.lng === "number" &&
            Number.isFinite(result.lng)
          ) {
            nextCoordinates[result.key] = {
              lat: result.lat,
              lng: result.lng,
              formattedAddress: result.formattedAddress,
              placeId: result.placeId,
              locationType: result.locationType,
            };
            return;
          }

          failedGeocodeKeysRef.current.add(result.key);
        });

        if (!disposed && Object.keys(nextCoordinates).length > 0) {
          setGoogleCityCoordinates((current) => ({
            ...current,
            ...nextCoordinates,
          }));
        }
      } catch {
        pendingItems.forEach((item) =>
          failedGeocodeKeysRef.current.add(item.key)
        );
      } finally {
        pendingItems.forEach((item) =>
          inFlightGeocodeKeysRef.current.delete(item.key)
        );
      }
    })();

    return () => {
      disposed = true;
    };
  }, [googleGeocodeItems, googleCityCoordinates]);

  const routeCoordinates = useMemo(
    () => buildGoogleRouteCoordinates(routeCityNames, googleCityCoordinates),
    [googleCityCoordinates, routeCityNames]
  );

  const shouldShowRouteLine = useMemo(() => {
    if (orderedCities.length <= 1) return false;
    const confirmedOrder = travelState.travel_order.filter((city) =>
      orderedCities.includes(city)
    );
    return confirmedOrder.length === orderedCities.length;
  }, [orderedCities, travelState.travel_order]);

  const displayRouteCoordinates = useMemo<Array<[number, number]>>(
    () => (shouldShowRouteLine ? routeCoordinates : []),
    [routeCoordinates, shouldShowRouteLine]
  );
  const displayItineraryRouteCoordinates = useMemo(
    () =>
      buildGoogleRouteCoordinates(
        displayItineraryRouteCityNames,
        googleCityCoordinates
      ),
    [displayItineraryRouteCityNames, googleCityCoordinates]
  );

  const selectedCityKeys = useMemo(
    () => new Set(displayOrderedCities.map((city) => normalizeCityKey(city))),
    [displayOrderedCities]
  );

  const citySuggestionTargets = useMemo<MapTarget[]>(() => {
    if (!shouldShowCitySuggestions) return [];

    // The chat intentionally shows only two random cards, but those cards must
    // not define the initial map viewport. Keep the complete featured catalog
    // on the map so Google Maps fits a stable world view and users can still
    // browse every popular-city marker.
    return FEATURED_DESTINATION_CITIES.flatMap((city) => {
      const key = normalizeCityKey(city);
      const coordinate = FEATURED_CITY_COORDINATES[key];
      if (!coordinate || selectedCityKeys.has(key)) return [];

      const context = getCityContext(city);
      return [
        {
          id: `city-suggestion-${key}`,
          kind: "city" as const,
          label: getDisplayPlaceName(city, interfaceLocale),
          subtitle: isZh ? "热门目的地" : "Popular destination",
          localName: getDisplayPlaceName(city, interfaceLocale),
          intro: buildMapIntro("city", city, city, interfaceLocale),
          countryLabel: context
            ? isZh
              ? context.countryZh
              : context.countryEn
            : undefined,
          recommendedDays: localizeSuggestedDays(
            context?.days,
            interfaceLocale
          ),
          imageSrc: getCityImage(city),
          lat: coordinate[0],
          lng: coordinate[1],
          city,
        },
      ];
    });
  }, [interfaceLocale, isZh, selectedCityKeys, shouldShowCitySuggestions]);

  const baseMapTargets = useMemo(() => {
    const targets: MapTarget[] = [];
    const canonicalRouteCoordinates =
      displayItineraryRouteCoordinates.length > 0
        ? displayItineraryRouteCoordinates
        : displayRouteCoordinates;
    const canonicalCities = displayOrderedCities;
    const canonicalState = displayTravelState;

    if (canonicalRouteCoordinates.length >= 2) {
      const originLabel =
        canonicalState.origin_city?.trim() || canonicalCities[0] || "Origin";
      const returnLabel =
        canonicalState.return_city?.trim() ||
        canonicalCities[canonicalCities.length - 1] ||
        "Destination";
      const [routeStartLat, routeStartLng] = canonicalRouteCoordinates[0];
      const routeLabel = isZh ? "行程路线" : "Route Overview";
      targets.push({
        id: "route-overview",
        kind: "route",
        label: routeLabel,
        subtitle: `${getDisplayPlaceName(originLabel, interfaceLocale)} → ${getDisplayPlaceName(returnLabel, interfaceLocale)}`,
        localName: `${getDisplayPlaceName(originLabel, interfaceLocale)} → ${getDisplayPlaceName(returnLabel, interfaceLocale)}`,
        intro: buildMapIntro(
          "route",
          routeLabel,
          canonicalCities[0],
          interfaceLocale
        ),
        imageSrc: getCityImage(originLabel),
        lat: routeStartLat,
        lng: routeStartLng,
        city: canonicalCities[0],
      });
    }

    canonicalCities.forEach((city, index) => {
      const days = canonicalState.city_days[city];
      const coordinate = getGoogleCityCoordinates(city, googleCityCoordinates);
      if (!coordinate) return;
      const [lat, lng] = coordinate;
      const context = getCityContext(city);
      targets.push({
        id: `city-${normalizeCityKey(city)}-${index}`,
        kind: "city",
        label: getDisplayPlaceName(city, interfaceLocale),
        subtitle: isZh
          ? days
            ? `停留 ${days} 天`
            : "已选择目的地"
          : days
            ? `${days} days stay`
            : "Destination selected",
        localName: getDisplayPlaceName(city, interfaceLocale),
        intro: buildMapIntro("city", city, city, interfaceLocale),
        countryLabel: context
          ? isZh
            ? context.countryZh
            : context.countryEn
          : undefined,
        recommendedDays: context
          ? localizeSuggestedDays(context.days, interfaceLocale)
          : undefined,
        imageSrc: getCityImage(city),
        lat,
        lng,
        city,
      });
    });

    canonicalState.selected_hotels.forEach((hotel) => {
      const lat = toCoordinate(hotel.option.latitude);
      const lng = toCoordinate(hotel.option.longitude);
      const hotelName = hotel.option.name ?? `Hotel ${hotel.stay_index}`;
      const city = hotel.city;
      const cityCenter = getGoogleCityCoordinates(city, googleCityCoordinates);
      const fallbackCoordinate = cityCenter
        ? withOffset(cityCenter, `hotel-${hotel.stay_index}-${city}`, 0.12)
        : null;
      const finalLat = lat ?? fallbackCoordinate?.[0] ?? null;
      const finalLng = lng ?? fallbackCoordinate?.[1] ?? null;
      if (finalLat === null || finalLng === null) return;

      targets.push({
        id: `hotel-${hotel.stay_index}-${normalizeCityKey(city)}`,
        kind: "hotel",
        label: isZh ? hotelName : englishizeTravelText(hotelName),
        subtitle: isZh
          ? `${getDisplayPlaceName(city, interfaceLocale)}酒店`
          : `Hotel in ${getDisplayPlaceName(city, interfaceLocale)}`,
        localName: getDisplayPlaceName(city, interfaceLocale),
        intro: buildMapIntro("hotel", hotelName, city, interfaceLocale),
        countryLabel: (() => {
          const context = getCityContext(city);
          return context
            ? isZh
              ? context.countryZh
              : context.countryEn
            : undefined;
        })(),
        recommendedDays: (() => {
          const context = getCityContext(city);
          return context
            ? localizeSuggestedDays(context.days, interfaceLocale)
            : undefined;
        })(),
        imageSrc: getCityImage(city),
        lat: finalLat,
        lng: finalLng,
        city,
      });
    });

    return targets;
  }, [
    displayItineraryRouteCoordinates,
    displayOrderedCities,
    displayRouteCoordinates,
    displayTravelState,
    googleCityCoordinates,
    interfaceLocale,
    isZh,
  ]);

  const activeBaseTarget = useMemo(
    () =>
      baseMapTargets.find((target) => target.id === activeMapTargetId) ?? null,
    [activeMapTargetId, baseMapTargets]
  );

  const activeCityForHotspots = useMemo(() => {
    if (activeBaseTarget?.city) return activeBaseTarget.city;
    if (displayOrderedCities.length > 0) return displayOrderedCities[0];
    return displayTravelState.selected_hotels[0]?.city ?? null;
  }, [
    activeBaseTarget?.city,
    displayOrderedCities,
    displayTravelState.selected_hotels,
  ]);

  const googlePlacesCity = useMemo(() => {
    if (activeCityForHotspots?.trim()) return activeCityForHotspots.trim();
    const latestCity =
      travelState.cities[travelState.cities.length - 1]?.trim();
    if (latestCity) return latestCity;
    return displayOrderedCities[0]?.trim() ?? null;
  }, [activeCityForHotspots, displayOrderedCities, travelState.cities]);

  const googlePlacesCityCoordinate = useMemo(
    () =>
      googlePlacesCity
        ? getGoogleCityCoordinates(googlePlacesCity, googleCityCoordinates)
        : null,
    [googleCityCoordinates, googlePlacesCity]
  );

  const googlePlaceFilterTypes = useMemo(
    () => getGooglePlaceFilterTypes(googlePlaceFilterId),
    [googlePlaceFilterId]
  );
  const shouldLoadGooglePlaces =
    Boolean(googlePlacesCity) && googlePlacesRequestedCity === googlePlacesCity;

  useEffect(() => {
    if (
      !googlePlacesCity ||
      !hasDestinationSelection ||
      !shouldLoadGooglePlaces
    ) {
      setGooglePlaceCards([]);
      setGooglePlacesStatus("idle");
      setGooglePlacesError("");
      setSelectedGooglePlaceId(null);
      setSelectedGooglePlaceFallback(null);
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      city: googlePlacesCity,
      lang: getGooglePlacesLanguage(interfaceLocale),
      limit: "12",
    });
    if (googlePlaceFilterTypes.length > 0) {
      params.set("types", googlePlaceFilterTypes.join(","));
    }
    if (googlePlacesCityCoordinate) {
      params.set("lat", String(googlePlacesCityCoordinate[0]));
      params.set("lng", String(googlePlacesCityCoordinate[1]));
      params.set("radius", "10000");
    }

    setGooglePlacesStatus("loading");
    setGooglePlacesError("");

    void (async () => {
      try {
        const response = await fetch(
          `/api/places/search?${params.toString()}`,
          {
            method: "GET",
            signal: controller.signal,
          }
        );
        const payload = (await response.json().catch(() => ({}))) as
          | TravelPlacesSearchResponse
          | Record<string, unknown>;

        if (!response.ok) {
          throw new Error(
            getTravelPlacesError(
              payload,
              isZh ? "景点暂时加载失败。" : "Attractions are unavailable."
            )
          );
        }

        const cards = extractTravelPlaceCards(payload);
        setGooglePlaceCards(cards);
        setSelectedGooglePlaceId((currentId) =>
          currentId && cards.some((card) => card.id === currentId)
            ? currentId
            : null
        );
        setSelectedGooglePlaceFallback((currentCard) =>
          currentCard && cards.some((card) => card.id === currentCard.id)
            ? currentCard
            : null
        );
        setGooglePlacesStatus("success");
        setGooglePlacesError("");
      } catch (error) {
        if (controller.signal.aborted) return;
        setGooglePlaceCards([]);
        setGooglePlacesStatus("error");
        setGooglePlacesError(
          error instanceof Error
            ? error.message
            : isZh
              ? "景点暂时加载失败。"
              : "Attractions are unavailable."
        );
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    googlePlaceFilterTypes,
    googlePlacesCity,
    googlePlacesCityCoordinate,
    googlePlacesRequestedCity,
    googlePlacesRetryNonce,
    hasDestinationSelection,
    interfaceLocale,
    isZh,
    shouldLoadGooglePlaces,
  ]);

  const selectedGooglePlaceCard = useMemo(
    () =>
      googlePlaceCards.find((card) => card.id === selectedGooglePlaceId) ??
      selectedGooglePlaceFallback,
    [googlePlaceCards, selectedGooglePlaceFallback, selectedGooglePlaceId]
  );

  useEffect(() => {
    if (!selectedGooglePlaceId) {
      setGooglePlaceDetails(null);
      setGooglePlaceDetailsStatus("idle");
      setGooglePlaceDetailsError("");
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      placeId: selectedGooglePlaceId,
      lang: getGooglePlacesLanguage(interfaceLocale),
    });

    setGooglePlaceDetailsStatus("loading");
    setGooglePlaceDetailsError("");

    void (async () => {
      try {
        const response = await fetch(
          `/api/places/details?${params.toString()}`,
          {
            method: "GET",
            signal: controller.signal,
          }
        );
        const payload = (await response.json().catch(() => ({}))) as
          | TravelPlaceDetailsResponse
          | Record<string, unknown>;

        if (!response.ok) {
          throw new Error(
            getTravelPlacesError(
              payload,
              isZh ? "详情暂时加载失败。" : "Details are unavailable."
            )
          );
        }

        const details = extractTravelPlaceDetails(payload);
        if (!details) {
          throw new Error(
            isZh ? "详情数据不完整。" : "Details response was incomplete."
          );
        }

        setGooglePlaceDetails(details);
        setGooglePlaceDetailsStatus("success");
      } catch (error) {
        if (controller.signal.aborted) return;
        setGooglePlaceDetails(null);
        setGooglePlaceDetailsStatus("error");
        setGooglePlaceDetailsError(
          error instanceof Error
            ? error.message
            : isZh
              ? "详情暂时加载失败。"
              : "Details are unavailable."
        );
      }
    })();

    return () => {
      controller.abort();
    };
  }, [interfaceLocale, isZh, selectedGooglePlaceId]);

  const hotspotMapTargets = useMemo<MapTarget[]>(() => {
    if (!hasDestinationSelection || !activeCityForHotspots) return [];
    const activeCityKey = normalizeCityKey(activeCityForHotspots);
    if (!selectedCityKeys.has(activeCityKey)) return [];

    const cityCenter = getGoogleCityCoordinates(
      activeCityForHotspots,
      googleCityCoordinates
    );
    if (!cityCenter) return [];

    return getHotspotsForCity(activeCityForHotspots).map((spot, index) => {
      const attraction = findTravelAttraction(activeCityForHotspots, spot);
      const exactCoordinate =
        getGoogleCoordinateByKey(
          getHotspotGeocodeKey(activeCityForHotspots, spot),
          googleCityCoordinates
        ) ??
        (attraction
          ? ([attraction.lat, attraction.lng] as [number, number])
          : null);
      const [lat, lng] =
        exactCoordinate ??
        withOffset(
          cityCenter,
          `hotspot-${activeCityForHotspots}-${index}`,
          0.26
        );

      return {
       id: `hotspot-${activeCityForHotspots}-${index}`,
       kind: "hotspot" as const,
        label: getDisplayAttractionName(
          activeCityForHotspots,
          spot,
          interfaceLocale
        ),
       subtitle: isZh
          ? `${getDisplayPlaceName(activeCityForHotspots, interfaceLocale)}热门景点`
          : `Hotspot in ${getDisplayPlaceName(activeCityForHotspots, interfaceLocale)}`,
       localName: getDisplayPlaceName(activeCityForHotspots, interfaceLocale),
       intro: localizeTravelText(
          isZh && attraction?.description
            ? attraction.description
            : buildMapIntro(
                "hotspot",
                getDisplayAttractionName(
                  activeCityForHotspots,
                  spot,
                  interfaceLocale
                ),
                activeCityForHotspots,
                interfaceLocale
              ),
         interfaceLocale
       ),
        countryLabel: (() => {
          const context = getCityContext(activeCityForHotspots);
          return context
            ? isZh
              ? context.countryZh
              : context.countryEn
            : undefined;
        })(),
        recommendedDays: (() => {
          const context = getCityContext(activeCityForHotspots);
          return context
            ? localizeSuggestedDays(context.days, interfaceLocale)
            : undefined;
        })(),
        imageSrc: getAttractionImage(activeCityForHotspots, spot),
        lat,
        lng,
        city: activeCityForHotspots,
      };
    });
  }, [
    activeCityForHotspots,
    googleCityCoordinates,
    hasDestinationSelection,
    interfaceLocale,
    isZh,
    selectedCityKeys,
  ]);

  const googlePlaceMapTargets = useMemo<MapTarget[]>(
    () =>
      googlePlaceCards
        .filter((card) => card.location)
        .map((card) => ({
          id: getGooglePlaceTargetId(card.id),
          kind: "hotspot" as const,
          label: localizeTravelText(card.title, interfaceLocale),
          subtitle:
            localizeTravelText(
              card.address ??
                card.subtitle ??
              formatGooglePlaceType(card.type, isZh),
              interfaceLocale
            ),
          localName: googlePlacesCity
            ? getDisplayPlaceName(googlePlacesCity, interfaceLocale)
            : undefined,
          intro: localizeTravelText(
            card.address ??
              card.subtitle ??
              (isZh
                ? "来自 Google Places 的实时景点卡片。"
                : "Live attraction card from Google Places."),
            interfaceLocale
          ),
          countryLabel: googlePlacesCity
            ? getDisplayPlaceName(googlePlacesCity, interfaceLocale)
            : undefined,
          recommendedDays: isZh ? "1-2 小时" : "1-2 hours",
          imageSrc: card.imageUrl || TRAVEL_PLACE_FALLBACK_IMAGE,
          lat: card.location?.lat ?? 0,
          lng: card.location?.lng ?? 0,
          city: googlePlacesCity ?? undefined,
          source: "google" as const,
          placeCard: card,
          placeId: card.id,
          rating: card.rating,
          reviewCount: card.reviewCount,
          googleMapsUri: card.googleMapsUri,
          attribution: card.attribution,
        })),
    [googlePlaceCards, googlePlacesCity, interfaceLocale, isZh]
  );

  const allMapTargets = useMemo(
    () => [
      ...baseMapTargets,
      ...citySuggestionTargets,
      ...googlePlaceMapTargets,
      ...hotspotMapTargets,
    ],
    [
      baseMapTargets,
      citySuggestionTargets,
      googlePlaceMapTargets,
      hotspotMapTargets,
    ]
  );

  const activeMapTarget = useMemo(
    () =>
      allMapTargets.find((target) => target.id === activeMapTargetId) ?? null,
    [activeMapTargetId, allMapTargets]
  );

  const activePlannerFormMessageId = useMemo(() => {
    const latestAssistantMessage = [...messages]
      .reverse()
      .find((message) => message.role === "assistant");
    return latestAssistantMessage?.parts.some(
      (part) => part.type === "planner_form"
    )
      ? latestAssistantMessage.id
      : null;
  }, [messages]);

  const selectedCityTargets = useMemo(
    () => baseMapTargets.filter((target) => target.kind === "city"),
    [baseMapTargets]
  );

  const hasFinalItinerary = displayItinerary.length > 0;
  const showFinalItinerary =
    hasFinalItinerary && !mapModeSessionIds.includes(activeSessionId);
  const itineraryVersionOptions = useMemo(() => {
    const versions = activeSession?.versions ?? [];
    const latestVersionId = versions[versions.length - 1]?.id;
    return versions.map((version) => ({
      id: version.id,
      label:
        interfaceLocale === "zh"
          ? `版本 ${version.versionNumber}`
          : `Version ${version.versionNumber}`,
      createdAt: version.createdAt,
      editSummary: version.editSummary
        ? localizeTravelText(version.editSummary, interfaceLocale)
        : undefined,
      isLatest: version.id === latestVersionId,
    }));
  }, [activeSession?.versions, interfaceLocale]);

  const setSessionMapMode = useCallback(
    (sessionId: string, enabled: boolean) => {
      setMapModeSessionIds((currentSessionIds) => {
        const exists = currentSessionIds.includes(sessionId);
        if (enabled) {
          return exists ? currentSessionIds : [...currentSessionIds, sessionId];
        }

        return exists
          ? currentSessionIds.filter(
              (currentSessionId) => currentSessionId !== sessionId
            )
          : currentSessionIds;
      });
    },
    []
  );

  const markDestinationImageBroken = useCallback((imageSrc: string) => {
    if (!imageSrc || imageSrc === DESTINATION_IMAGE_FALLBACK) return;
    setBrokenDestinationImages((currentImages) => {
      if (currentImages.has(imageSrc)) return currentImages;
      const nextImages = new Set(currentImages);
      nextImages.add(imageSrc);
      return nextImages;
    });
  }, []);

  const resolveDestinationImageSrc = useCallback(
    (imageSrc: string) =>
      brokenDestinationImages.has(imageSrc)
        ? DESTINATION_IMAGE_FALLBACK
        : imageSrc,
    [brokenDestinationImages]
  );

  const setActiveTravelVersion = useCallback(
    (sessionId: string, versionId: string) => {
      updateTravelSession(sessionId, (session) => {
        if (!session.versions?.some((version) => version.id === versionId)) {
          return session;
        }

        return {
          ...session,
          activeVersionId: versionId,
          updatedAt: new Date().toISOString(),
        };
      });
      setSessionMapMode(sessionId, false);
    },
    [setSessionMapMode, updateTravelSession]
  );

  const handleItineraryStateChange = useCallback(
    (update: TravelItineraryStateUpdate) => {
      updateTravelSession(activeSessionId, (session) => {
        const versions = session.versions ?? [];
        const activeVersionId =
          session.activeVersionId ?? versions[versions.length - 1]?.id;
        if (!activeVersionId) return session;

        let changed = false;
        const nextVersions = versions.map((version) => {
          if (version.id !== activeVersionId) return version;
          changed = true;
          return {
            ...version,
            title: createTripVersionTitle(
              update.itinerary,
              update.travelState,
              interfaceLocale
            ),
            itinerary: normalizeItineraryDays(update.itinerary),
            travelState: update.travelState,
            selectedFlights: update.selectedFlights,
            selectedHotels: update.selectedHotels,
            editSummary:
              update.reason === "flight_selection"
                ? interfaceLocale === "zh"
                  ? "已同步航班选择"
                  : "Flight selection synced"
                : update.reason === "hotel_selection"
                  ? interfaceLocale === "zh"
                    ? "已同步酒店选择"
                    : "Hotel selection synced"
                  : interfaceLocale === "zh"
                    ? "已同步本地行程编辑"
                    : "Manual itinerary edits synced",
          };
        });

        if (!changed) return session;
        return {
          ...session,
          versions: nextVersions,
          activeVersionId,
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [activeSessionId, interfaceLocale, updateTravelSession]
  );

  const updateConversationScrollThumb = useCallback(() => {
    const scrollElement = messageScrollRef.current;
    const railElement = scrollRailRef.current;
    if (!scrollElement || !railElement) return;

    const maxScroll = scrollElement.scrollHeight - scrollElement.clientHeight;
    const railHeight = railElement.clientHeight;
    if (maxScroll <= 1 || railHeight <= 0) {
      setShowScrollToBottom(false);
      setScrollThumb((previous) =>
        previous.visible ? { top: 0, height: 0, visible: false } : previous
      );
      return;
    }

    const distanceFromBottom =
      scrollElement.scrollHeight -
      scrollElement.scrollTop -
      scrollElement.clientHeight;
    setShowScrollToBottom(distanceFromBottom > 220);

    const thumbHeight = clampNumber(
      (scrollElement.clientHeight / scrollElement.scrollHeight) * railHeight,
      34,
      railHeight
    );
    const maxThumbTop = Math.max(0, railHeight - thumbHeight);
    const thumbTop =
      maxScroll > 0 ? (scrollElement.scrollTop / maxScroll) * maxThumbTop : 0;

    setScrollThumb((previous) => {
      if (
        previous.visible &&
        Math.abs(previous.top - thumbTop) < 0.5 &&
        Math.abs(previous.height - thumbHeight) < 0.5
      ) {
        return previous;
      }

      return {
        top: thumbTop,
        height: thumbHeight,
        visible: true,
      };
    });
  }, []);

  const scrollConversationToThumbTop = useCallback(
    (rawTop: number) => {
      const scrollElement = messageScrollRef.current;
      const railElement = scrollRailRef.current;
      if (!scrollElement || !railElement || !scrollThumb.visible) return;

      const maxScroll = scrollElement.scrollHeight - scrollElement.clientHeight;
      const maxThumbTop = Math.max(
        0,
        railElement.clientHeight - scrollThumb.height
      );
      const nextTop = clampNumber(rawTop, 0, maxThumbTop);
      const ratio = maxThumbTop > 0 ? nextTop / maxThumbTop : 0;

      scrollElement.scrollTop = ratio * maxScroll;
    },
    [scrollThumb.height, scrollThumb.visible]
  );

  const startConversationScrollDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!scrollThumb.visible) return;
      event.preventDefault();

      const railElement = scrollRailRef.current;
      if (!railElement) return;

      const moveThumb = (clientY: number) => {
        const railRect = railElement.getBoundingClientRect();
        scrollConversationToThumbTop(
          clientY - railRect.top - scrollDragOffsetRef.current
        );
      };

      const handlePointerMove = (moveEvent: PointerEvent) => {
        moveThumb(moveEvent.clientY);
      };

      const handlePointerUp = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp, { once: true });
      moveThumb(event.clientY);
    },
    [scrollConversationToThumbTop, scrollThumb.visible]
  );

  const scrollConversationToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const scrollElement = messageScrollRef.current;
      if (!scrollElement) return;

      scrollElement.scrollTo({
        top: scrollElement.scrollHeight,
        behavior,
      });
    },
    []
  );

  const mapPoints = useMemo<TripMapPoint[]>(
    () =>
      allMapTargets
        .filter((target) => target.kind !== "route")
        .map((target) => ({
          id: target.id,
          kind: target.kind as "city" | "hotel" | "hotspot",
          label: target.label,
          subtitle: target.subtitle,
          localName: target.localName,
          intro: target.intro,
          countryLabel: target.countryLabel,
          recommendedDays: target.recommendedDays,
          imageSrc: target.imageSrc,
          lat: target.lat,
          lng: target.lng,
          city: target.city,
          source: target.source,
          placeId: target.placeId,
          rating: target.rating,
          reviewCount: target.reviewCount,
          googleMapsUri: target.googleMapsUri,
          attribution: target.attribution,
        })),
    [allMapTargets]
  );
  const selectedMapItems = useMemo<TripMapPoint[]>(() => {
    const selected = new Map<string, TripMapPoint>();
    const selectedCityIds = new Set(
      selectedCityTargets.map((point) => point.id)
    );
    mapPoints.forEach((point) => {
      if (point.kind === "city" && selectedCityIds.has(point.id)) {
        selected.set(point.id, point);
      }
    });

    const savedAttractions = normalizeSavedAttractions(
      activeSession?.savedAttractions,
      normalizeSavedGooglePlaces(activeSession?.savedGooglePlaces)
    );
    savedAttractions.forEach((item) => {
      const existing = mapPoints.find(
        (point) =>
          point.id === item.pointId ||
          (item.placeId && point.placeId === item.placeId)
      );
      if (existing) {
        selected.set(existing.id, existing);
        return;
      }
      if (typeof item.lat !== "number" || typeof item.lng !== "number") return;
      selected.set(item.pointId, {
        id: item.pointId,
        kind: "hotspot",
        label: item.label,
        subtitle: item.subtitle ?? item.city ?? "",
        imageSrc: item.imageSrc || TRAVEL_PLACE_FALLBACK_IMAGE,
        lat: item.lat,
        lng: item.lng,
        city: item.city,
        source: item.source === "google" ? "google" : undefined,
        placeId: item.placeId,
      });
    });
    return Array.from(selected.values());
  }, [
    activeSession?.savedAttractions,
    activeSession?.savedGooglePlaces,
    mapPoints,
    selectedCityTargets,
  ]);

  useEffect(() => {
    setRemoteArchiveHydratedKey(null);
    setRemoteArchivePersistenceReadyKey(null);
    setCanonicalStateHydratedKey(null);
    let localArchivePresent = false;
    if (typeof window !== "undefined") {
      try {
        localArchivePresent = window.localStorage.getItem(archiveKey) !== null;
      } catch {
        localArchivePresent = false;
      }
    }
    const localArchive = readArchivedTravelArchive(archiveKey, interfaceLocale);
    let nextSessions = localArchive.sessions;
    let nextActiveSessionId = localArchive.sessions[0].id;
    let shouldFetchRemoteArchive = true;

    const applyMapArchiveState = (
      mapState: TravelChatArchiveMapState | undefined
    ) => {
      if (!mapState) return;
      setActiveMapTargetId(mapState.activeMapTargetId ?? "");
      setMapModeSessionIds(mapState.mapModeSessionIds ?? []);
      if (mapState.googleCityCoordinates) {
        setGoogleCityCoordinates((current) => ({
          ...current,
          ...mapState.googleCityCoordinates,
        }));
      }
    };

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const sharePayload = decodeTravelItinerarySharePayload(
        url.searchParams.get(TRAVEL_ITINERARY_SHARE_PARAM)
      );

      if (sharePayload) {
        const sharedSession = createTravelShareSession(sharePayload);
        nextSessions = [sharedSession, ...localArchive.sessions];
        nextActiveSessionId = sharedSession.id;
        shouldFetchRemoteArchive = false;
        url.searchParams.delete(TRAVEL_ITINERARY_SHARE_PARAM);
        window.history.replaceState(null, "", url.toString());
      }
    }

    const hydrationBaselineSessions = nextSessions;
    sessionsRef.current = nextSessions;
    setSessions(nextSessions);
    setActiveSessionId(nextActiveSessionId);
    setActiveMapTargetId("");
    setArchiveLoadedKey(archiveKey);

    if (!shouldFetchRemoteArchive) {
      setRemoteArchiveHydratedKey(archiveKey);
      setRemoteArchivePersistenceReadyKey(archiveKey);
      return;
    }

    applyMapArchiveState(localArchive.mapState);

    let disposed = false;
    void (async () => {
      let remoteArchiveReadSucceeded = false;
      try {
        const params = new URLSearchParams();
        if (applicationId) params.set("applicationId", applicationId);
        const response = await fetch(
          `/api/travel/sessions${params.toString() ? `?${params.toString()}` : ""}`,
          { method: "GET" }
        );
        if (!response.ok) {
          throw new Error("travel_archive_unavailable");
        }

        const payload = (await response.json().catch(() => null)) as unknown;
        if (!isRecord(payload) || !("archive" in payload)) {
          throw new Error("travel_archive_invalid");
        }
        remoteArchiveReadSucceeded = true;
        if (!payload.archive) return;

        const remoteArchive = parseTravelChatArchivePayload(
          payload.archive,
          interfaceLocale
        );
        const remoteUpdatedAt =
          getTravelArchiveSessionUpdatedTime(remoteArchive);
        const localUpdatedAt = getTravelArchiveSessionUpdatedTime(localArchive);
        const localChangedDuringHydration =
          sessionsRef.current !== hydrationBaselineSessions;
        const shouldUseRemote = shouldHydrateRemoteTravelArchive({
          localArchivePresent,
          localChangedDuringHydration,
          localUpdatedAt,
          remoteUpdatedAt,
        });

        if (!disposed && shouldUseRemote) {
          sessionsRef.current = remoteArchive.sessions;
          setSessions(remoteArchive.sessions);
          setActiveSessionId(remoteArchive.sessions[0].id);
          applyMapArchiveState(remoteArchive.mapState);
        }
      } catch (error) {
        console.warn("[travel-chat] remote archive hydration skipped", error);
      } finally {
        if (!disposed) {
          setRemoteArchiveHydratedKey(archiveKey);
          if (remoteArchiveReadSucceeded) {
            setRemoteArchivePersistenceReadyKey(archiveKey);
          }
        }
      }
    })();

    return () => {
      disposed = true;
    };
  }, [applicationId, archiveKey, interfaceLocale]);

  useEffect(() => {
    if (remoteArchiveHydratedKey !== archiveKey) return;

    let disposed = false;
    const sessionId = activeSessionId;
    setCanonicalStateHydratedKey(null);
    void fetch(
      `/api/travel/chat?${new URLSearchParams({ sessionId }).toString()}`,
      { method: "GET" }
    )
      .then(async (response) => {
        if (!response.ok) return null;
        const payload = (await response.json().catch(() => null)) as unknown;
        if (
          !isRecord(payload) ||
          payload.exists !== true ||
          !isTravelStateLike(payload.state) ||
          typeof payload.state_version !== "number"
        ) {
          return null;
        }
        return {
          sessionId,
          state: payload.state,
          stateVersion: payload.state_version,
          pendingActions: normalizePendingActionPreviews(
            payload.pending_actions
          ),
        };
      })
      .then((canonical) => {
        if (disposed || !canonical) return;
        setSessions((currentSessions) => {
          const nextSessions = currentSessions.map((session) =>
            session.id === canonical.sessionId &&
            canonical.stateVersion >= (session.stateVersion ?? 0)
              ? {
                  ...session,
                  stateSnapshot: canonical.state,
                  stateVersion: canonical.stateVersion,
                  pendingActions: canonical.pendingActions,
                }
              : session
          );
          sessionsRef.current = nextSessions;
          return nextSessions;
        });
      })
      .catch((error) => {
        console.warn("[travel-chat] canonical state hydration skipped", error);
      })
      .finally(() => {
        if (!disposed) setCanonicalStateHydratedKey(archiveKey);
      });

    return () => {
      disposed = true;
    };
  }, [activeSessionId, archiveKey, remoteArchiveHydratedKey]);

  useEffect(() => {
    if (missingField !== "origin" || prefetchedIpLocation) {
      setIsPrefetchingIpLocation(false);
      return;
    }

    let disposed = false;
    setIsPrefetchingIpLocation(true);
    setPrefetchedIpLocationError(null);

    fetch("/api/travel/ip-location", { method: "GET" })
      .then(async (response) => {
        const text = await response.text();
        if (!response.ok) {
          throw new Error("无法根据 IP 推断城市。");
        }

        try {
          return JSON.parse(text) as unknown;
        } catch {
          return {} as unknown;
        }
      })
      .then((payload) => {
        if (disposed) return;
        const location = coerceTravelIpLocation(payload);
        if (!location) {
          throw new Error("无法根据 IP 推断城市。");
        }
        setPrefetchedIpLocation(location);
      })
      .catch((error) => {
        if (disposed) return;
        const message =
          error instanceof Error ? error.message : "无法根据 IP 推断城市。";
        setPrefetchedIpLocationError(message);
      })
      .finally(() => {
        if (disposed) return;
        setIsPrefetchingIpLocation(false);
      });

    return () => {
      disposed = true;
    };
  }, [missingField, prefetchedIpLocation]);

  useEffect(() => {
    if (archiveLoadedKey !== archiveKey) return;
    if (remoteArchiveHydratedKey !== archiveKey) return;
    if (remoteArchivePersistenceReadyKey !== archiveKey) return;
    if (canonicalStateHydratedKey !== archiveKey) return;

    const mapState: TravelChatArchiveMapState = {
      activeMapTargetId,
      mapModeSessionIds,
      googleCityCoordinates,
    };
    const archivePayload = createTravelChatArchivePayload(sessions, mapState);

    writeArchivedTravelSessions(archiveKey, sessions, mapState);

    const timeoutId = window.setTimeout(() => {
      void fetch("/api/travel/sessions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: applicationId ?? null,
          archive: archivePayload,
        }),
      }).catch(() => {
        // LocalStorage remains the immediate fallback when remote persistence is unavailable.
      });
    }, 900);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    activeMapTargetId,
    applicationId,
    archiveKey,
    archiveLoadedKey,
    canonicalStateHydratedKey,
    googleCityCoordinates,
    mapModeSessionIds,
    remoteArchiveHydratedKey,
    remoteArchivePersistenceReadyKey,
    sessions,
  ]);

  useEffect(() => {
    const latestMessage = messages[messages.length - 1];
    if (!latestMessage || latestMessage.role !== "assistant") return;
    if (lastAutoScrolledMessageIdRef.current === latestMessage.id) return;

    lastAutoScrolledMessageIdRef.current = latestMessage.id;

    let timeoutId: number | undefined;
    const frameId = window.requestAnimationFrame(() => {
      scrollConversationToBottom("smooth");
      timeoutId = window.setTimeout(() => {
        scrollConversationToBottom("smooth");
        updateConversationScrollThumb();
      }, 140);
    });

    return () => {
      window.cancelAnimationFrame(frameId);
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [messages, scrollConversationToBottom, updateConversationScrollThumb]);

  // Opening a conversation should land on its latest message. Cards and
  // images keep loading after the first scroll and push the end further down,
  // so stay pinned to the bottom until the user starts interacting with it.
  useEffect(() => {
    const scrollElement = messageScrollRef.current;
    if (!scrollElement || typeof ResizeObserver === "undefined") return;

    let pinned = true;
    const pinToBottom = () => {
      if (pinned) scrollElement.scrollTop = scrollElement.scrollHeight;
    };
    const release = () => {
      pinned = false;
    };
    const resizeObserver = new ResizeObserver(pinToBottom);
    for (const child of Array.from(scrollElement.children)) {
      resizeObserver.observe(child);
    }
    const frameId = window.requestAnimationFrame(pinToBottom);
    const timeoutId = window.setTimeout(release, 15_000);
    const interactions = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const type of interactions) {
      scrollElement.addEventListener(type, release, { passive: true });
    }

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timeoutId);
      resizeObserver.disconnect();
      for (const type of interactions) {
        scrollElement.removeEventListener(type, release);
      }
    };
  }, [activeSessionId, archiveLoadedKey]);

  useEffect(() => {
    const scrollElement = messageScrollRef.current;
    if (!scrollElement) return;

    const handleScroll = () => updateConversationScrollThumb();
    const timeoutId = window.setTimeout(handleScroll, 80);

    handleScroll();
    scrollElement.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(handleScroll);
    resizeObserver?.observe(scrollElement);

    return () => {
      window.clearTimeout(timeoutId);
      scrollElement.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
      resizeObserver?.disconnect();
    };
  }, [
    activeMapTarget?.id,
    messages,
    missingField,
    updateConversationScrollThumb,
  ]);

  useEffect(() => {
    if (!activeMapTargetId && baseMapTargets.length > 0) {
      setActiveMapTargetId(baseMapTargets[0].id);
      return;
    }

    if (!activeMapTargetId) {
      return;
    }

    if (!allMapTargets.some((target) => target.id === activeMapTargetId)) {
      setActiveMapTargetId("");
      return;
    }
  }, [activeMapTargetId, allMapTargets, baseMapTargets]);

  useEffect(() => {
    if (!selectedCityFocusKey) {
      selectedCityFocusKeyRef.current = "";
      return;
    }

    if (selectedCityFocusKeyRef.current === selectedCityFocusKey) {
      return;
    }

    selectedCityFocusKeyRef.current = selectedCityFocusKey;

    const latestCity = travelState.cities[travelState.cities.length - 1];
    const latestCityKey = latestCity ? normalizeCityKey(latestCity) : "";
    const nextCityTarget =
      baseMapTargets.find(
        (target) =>
          target.kind === "city" &&
          normalizeCityKey(target.city ?? target.label) === latestCityKey
      ) ?? baseMapTargets.find((target) => target.kind === "city");

    if (nextCityTarget) {
      setActiveMapTargetId(nextCityTarget.id);
    }
  }, [baseMapTargets, selectedCityFocusKey, travelState.cities]);

  const respondToConversation = useCallback(
    async (nextMessages: TravelChatMessage[], sessionId: string) => {
      setStatus("submitted");

      try {
        if (typeof window !== "undefined") {
          const latestUserMessage = [...nextMessages]
            .reverse()
            .find((message) => message.role === "user");
          const latestVisibleUserText = latestUserMessage
            ? getVisibleMessageText(latestUserMessage)
            : "";
          const sessionSnapshot =
            sessionsRef.current.find((session) => session.id === sessionId) ??
            activeSession;
          if (!latestUserMessage || !latestVisibleUserText) {
            throw new Error(
              interfaceLocale === "zh"
                ? "没有找到要发送的内容。"
                : "There is no message to send."
            );
          }

          const response = await fetch("/api/travel/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sessionId,
              messageId: latestUserMessage.id,
              text: latestVisibleUserText,
              locale: travelAgentLocale,
              expectedStateVersion: sessionSnapshot?.stateVersion ?? 0,
              applicationId: applicationId ?? null,
            }),
          });
          const result = (await response
            .json()
            .catch(() => ({}))) as TravelAgentChatResponse & {
            error?: string;
            code?: string;
            debug?: string;
          };
          if (!response.ok) {
            if (result.debug) {
              console.error(
                "[travel-chat] local coordinator diagnostic",
                result.debug
              );
            }
            if (
              response.status === 409 &&
              result.state &&
              typeof result.state_version === "number"
            ) {
              updateTravelSession(sessionId, (session) => ({
                ...session,
                stateSnapshot: result.state,
                stateVersion: result.state_version,
              }));
            }
            if (response.status === 401) {
              throw new Error(
                interfaceLocale === "zh"
                  ? "登录状态已过期，请重新登录后继续。你的旅行计划没有发生变化。"
                  : "Your session has expired. Sign in again to continue. Your trip was not changed."
              );
            }
            throw new Error(
              result.error ||
                (interfaceLocale === "zh"
                  ? "旅行顾问暂时无法回复。"
                  : "The Travel Advisor is temporarily unavailable.")
            );
          }
          if (!result.state || typeof result.state_version !== "number") {
            throw new Error(
              interfaceLocale === "zh"
                ? "旅行顾问返回了无效结果，你的计划没有变化。"
                : "The Travel Advisor returned an invalid result. Your trip was not changed."
            );
          }

          let assistantMessage = createAssistantMessageFromAgentResponse(
            result,
            interfaceLocale
          );
          let createdVersion: TravelTripVersion | null = null;
          const sessionVersions = sessionSnapshot?.versions ?? [];
          const currentVersion =
            sessionVersions.find(
              (version) => version.id === sessionSnapshot?.activeVersionId
            ) ??
            sessionVersions[sessionVersions.length - 1] ??
            null;
          const existingItinerary =
            currentVersion?.itinerary ??
            (sessionSnapshot
              ? getTravelItineraryFromMessages(sessionSnapshot.messages)
              : []);

          if (
            result.ui_action === "revise_itinerary" &&
            existingItinerary.length > 0
          ) {
            const revisionResponse = await fetch(
              "/api/travel/itinerary/revise",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  current_version_id: currentVersion?.id,
                  user_prompt: latestVisibleUserText,
                  conversation_history: toAgentChatMessages(nextMessages),
                  state: result.state,
                  current_itinerary:
                    currentVersion?.itinerary ?? existingItinerary,
                  active_modules: {
                    selected_flights: result.state.selected_flights,
                    selected_hotels: result.state.selected_hotels,
                  },
                  locale: travelAgentLocale,
                }),
              }
            );
            if (!revisionResponse.ok) {
              throw new Error(
                interfaceLocale === "zh"
                  ? "行程修改服务暂时不可用，你刚才确认的旅行信息仍已保存。"
                  : "Itinerary revision is temporarily unavailable. Your confirmed trip details are still saved."
              );
            }
            const revision = parseTravelRevisionResponse(
              (await revisionResponse.json()) as unknown,
              currentVersion?.itinerary ?? existingItinerary,
              interfaceLocale
            );
            if (revision.action === "revise") {
              const revisedState = applyRevisionPatches(
                result.state,
                revision.statePatch,
                revision.modulePatch,
                revision.itinerary
              );
              assistantMessage = createItineraryAssistantMessage({
                itinerary: revision.itinerary,
                selectedFlights: revisedState.selected_flights,
                selectedHotels: revisedState.selected_hotels,
                intro: revision.reply,
                modulePatch: revision.modulePatch,
                quickReplies: revision.quickReplies,
                locale: interfaceLocale,
              });
              createdVersion = createTravelTripVersion({
                itinerary: revision.itinerary,
                travelState: revisedState,
                versionNumber: sessionVersions.length + 1,
                parentVersionId:
                  sessionSnapshot?.activeVersionId ??
                  sessionVersions[sessionVersions.length - 1]?.id,
                sourceMessageId: assistantMessage.id,
                userPrompt: latestVisibleUserText,
                editSummary: revision.editSummary,
                modulePatch: revision.modulePatch,
                locale: interfaceLocale,
              });
            }
          } else {
            const itineraryPayload = toTravelPayload(result.state);
            if (result.ui_action === "generate_itinerary" && itineraryPayload) {
              const itineraryResponse = await fetch("/api/travel/itinerary", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  ...itineraryPayload,
                  locale: travelAgentLocale,
                  conversation_history: toAgentChatMessages(nextMessages),
                }),
              });
              const itineraryResult = (await itineraryResponse
                .json()
                .catch(() => ({}))) as
                | TravelItineraryApiResponse
                | Record<string, unknown>;
              if (!itineraryResponse.ok || itineraryResult.success === false) {
                throw new Error(
                  extractItineraryApiMessage(
                    itineraryResult,
                    interfaceLocale
                  ) ||
                    (interfaceLocale === "zh"
                      ? "行程生成服务暂时不可用，你刚才确认的旅行信息仍已保存。"
                      : "Itinerary generation is temporarily unavailable. Your confirmed trip details are still saved.")
                );
              }
              const itinerary = parseItineraryFromResponse(itineraryResult);
              if (!itinerary.length) {
                throw new Error(
                  interfaceLocale === "zh"
                    ? "这次没有生成有效行程，你刚才确认的旅行信息仍已保存。"
                    : "No valid itinerary was generated. Your confirmed trip details are still saved."
                );
              }
              const modulePatch = buildItineraryModulePatch(itineraryResult);
              assistantMessage = createItineraryAssistantMessage({
                itinerary,
                selectedFlights: itineraryPayload.selected_flights,
                selectedHotels: itineraryPayload.selected_hotels,
                intro: buildItinerarySuccessIntro(
                  interfaceLocale,
                  itineraryResult
                ),
                modulePatch,
                quickReplies:
                  interfaceLocale === "zh"
                    ? ITINERARY_REVISION_QUICK_REPLIES
                    : ITINERARY_REVISION_QUICK_REPLIES_EN,
                locale: interfaceLocale,
              });
              createdVersion = createTravelTripVersion({
                itinerary,
                travelState: result.state,
                versionNumber: sessionVersions.length + 1,
                parentVersionId: currentVersion?.id,
                sourceMessageId: assistantMessage.id,
                userPrompt: latestVisibleUserText,
                editSummary:
                  interfaceLocale === "zh"
                    ? "生成初始行程"
                    : "Generated the initial itinerary",
                modulePatch,
                locale: interfaceLocale,
              });
            }
          }
          updateTravelSession(sessionId, (session) => {
            const baseMessages = session.messages.some(
              (message) => message.id === latestUserMessage.id
            )
              ? session.messages
              : nextMessages;
            return {
              ...session,
              messages: [...baseMessages, assistantMessage],
              stateSnapshot: result.state,
              stateVersion: result.state_version,
              pendingActions: normalizePendingActionPreviews(
                result.pending_actions
              ),
              versions: createdVersion
                ? [...(session.versions ?? []), createdVersion]
                : session.versions,
              activeVersionId: createdVersion?.id ?? session.activeVersionId,
              updatedAt: new Date().toISOString(),
            };
          });
          if (createdVersion) {
            setSessionMapMode(sessionId, false);
          }
          return;
        }

        const state = buildTravelStateFromMessages(
          toChatLikeMessages(nextMessages)
        );
        const payload = toTravelPayload(state);
        const latestUserMessage = [...nextMessages]
          .reverse()
          .find((message) => message.role === "user");
        const latestUserText = latestUserMessage
          ? getMessageText(latestUserMessage)
          : "";
        const latestVisibleUserText = latestUserMessage
          ? getVisibleMessageText(latestUserMessage)
          : "";
        const latestSessions = sessionsRef.current;
        const sessionSnapshot =
          latestSessions.find((session) => session.id === sessionId) ??
          sessions.find((session) => session.id === sessionId) ??
          activeSession;
        const sessionVersions = sessionSnapshot?.versions ?? [];
        const currentVersion =
          sessionVersions.find(
            (version) => version.id === sessionSnapshot?.activeVersionId
          ) ??
          sessionVersions[sessionVersions.length - 1] ??
          null;
        const messageItinerary = getTravelItineraryFromMessages(nextMessages);
        const currentItinerary = currentVersion?.itinerary ?? messageItinerary;
        const revisionBaseState = currentVersion?.travelState ?? state;
        const isStructuredMessage = isStructuredTravelFormText(latestUserText);

        if (
          currentItinerary.length > 0 &&
          latestVisibleUserText &&
          !isStructuredMessage
        ) {
          if (
            isAmbiguousDayReductionPrompt(
              latestVisibleUserText,
              currentItinerary,
              revisionBaseState
            )
          ) {
            setSessionMessages(sessionId, (prev) => [
              ...prev,
              {
                id: createMessageId(),
                role: "assistant",
                parts: [
                  {
                    type: "text",
                    text:
                      interfaceLocale === "zh"
                        ? "你想减少哪一天？可以告诉我删除第几天、从哪个城市减少一天；如果都可以，也可以直接回复“你帮我选一天”。"
                        : "Which day should I remove? Tell me the day number or city to reduce, or say I can choose any day.",
                  },
                  {
                    type: "quick_replies",
                    quick_replies: getDayReductionClarificationQuickReplies(
                      currentItinerary,
                      revisionBaseState,
                      interfaceLocale
                    ),
                  },
                ],
              },
            ]);
            return;
          }

          const response = await fetch("/api/travel/itinerary/revise", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              current_version_id: currentVersion?.id,
              user_prompt: latestVisibleUserText,
              conversation_history: toAgentChatMessages(nextMessages),
              state: revisionBaseState,
              current_itinerary: currentItinerary,
              active_modules: {
                selected_flights: revisionBaseState.selected_flights,
                selected_hotels: revisionBaseState.selected_hotels,
              },
              locale: travelAgentLocale,
            }),
          });

          if (!response.ok) {
            const detail = await response.text();
            throw new Error(
              detail ||
                (interfaceLocale === "zh"
                  ? "无法修改行程。"
                  : "Unable to revise the itinerary.")
            );
          }

          const result = (await response.json()) as unknown;
          const revision = parseTravelRevisionResponse(
            result,
            currentItinerary,
            interfaceLocale
          );

          if (
            revision.action === "revise" &&
            !hasVisibleRevisionChange(currentItinerary, revision)
          ) {
            throw new Error(
              interfaceLocale === "zh"
                ? "我可以继续帮你改这份行程。你想改哪一天、加在哪个城市，还是让我按当前路线自动安排？"
                : "I can keep revising this itinerary. Which day should change, which city should I add it to, or should I place it automatically along the current route?"
            );
          }

          if (revision.action === "restart") {
            setSessionMapMode(sessionId, true);
            setActiveMapTargetId("");
            setSessionMessages(sessionId, [
              ...withLatestUserResetPayload(nextMessages),
              {
                id: createMessageId(),
                role: "assistant",
                parts: [
                  { type: "text", text: revision.reply },
                  {
                    type: "quick_replies",
                    quick_replies:
                      revision.quickReplies.length > 0
                        ? revision.quickReplies
                        : interfaceLocale === "zh"
                          ? INITIAL_QUICK_REPLIES
                          : INITIAL_QUICK_REPLIES_EN,
                  },
                ],
              },
            ]);
            return;
          }

          if (revision.action === "clarify") {
            setSessionMessages(sessionId, (prev) => [
              ...prev,
              {
                id: createMessageId(),
                role: "assistant",
                parts: [
                  { type: "text", text: revision.reply },
                  ...(revision.quickReplies.length > 0
                    ? [
                        {
                          type: "quick_replies" as const,
                          quick_replies: revision.quickReplies,
                        },
                      ]
                    : []),
                ],
              },
            ]);
            return;
          }

          const revisedState = applyRevisionPatches(
            revisionBaseState,
            revision.statePatch,
            revision.modulePatch,
            revision.itinerary
          );
          const editSummaryText = revision.editSummary
            ? interfaceLocale === "zh"
              ? `\n\n修改摘要：${revision.editSummary}`
              : `\n\nEdit summary: ${revision.editSummary}`
            : "";
          const assistantMessage = createItineraryAssistantMessage({
            itinerary: revision.itinerary,
            selectedFlights: revisedState.selected_flights,
            selectedHotels: revisedState.selected_hotels,
            intro: `${revision.reply}${editSummaryText}`,
            modulePatch: revision.modulePatch,
            quickReplies: revision.quickReplies,
            locale: interfaceLocale,
          });

          setSessionMapMode(sessionId, false);
          updateTravelSession(sessionId, (session) => {
            const versions = session.versions ?? [];
            const baseMessages = session.messages.some(
              (message) => message.id === latestUserMessage?.id
            )
              ? session.messages
              : nextMessages;
            const version = createTravelTripVersion({
              itinerary: revision.itinerary,
              travelState: revisedState,
              versionNumber: versions.length + 1,
              parentVersionId:
                session.activeVersionId ?? versions[versions.length - 1]?.id,
              sourceMessageId: assistantMessage.id,
              userPrompt: latestVisibleUserText,
              editSummary: revision.editSummary,
              modulePatch: revision.modulePatch,
              locale: interfaceLocale,
            });
            return {
              ...session,
              messages: [...baseMessages, assistantMessage],
              versions: [...versions, version],
              activeVersionId: version.id,
              updatedAt: new Date().toISOString(),
            };
          });
          return;
        }

        if (!payload) {
          if (isStructuredMessage) {
            const field = nextMissingField(state) ?? "country";
            const followUp = getFieldQuestionForState(state, field);
            setSessionMessages(sessionId, (prev) => [
              ...prev,
              {
                id: createMessageId(),
                role: "assistant",
                parts: [
                  { type: "text", text: followUp },
                  {
                    type: "planner_form",
                    field,
                    stateVersion: sessionSnapshot?.stateVersion ?? 0,
                  },
                ],
              },
            ]);
            return;
          }

          throw new Error(
            interfaceLocale === "zh"
              ? "旅行顾问只能在浏览器会话中使用。"
              : "The Travel Advisor requires a browser session."
          );
        }

        setSessionMapMode(sessionId, false);

        const response = await fetch("/api/travel/itinerary", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            ...payload,
            locale: travelAgentLocale,
            conversation_history: toAgentChatMessages(nextMessages),
          }),
        });

        const result = (await response.json().catch(() => ({}))) as
          | TravelItineraryApiResponse
          | Record<string, unknown>;

        if (!response.ok || result.success === false) {
          const detail =
            extractItineraryApiMessage(result, interfaceLocale) ||
            (interfaceLocale === "zh"
              ? "旅行服务暂时不可用，已尝试备用生成路径。请稍后重试。"
              : "The travel service is temporarily unavailable. Backup generation was attempted; please retry shortly.");
          if (isRecord(result.error)) {
            console.warn("[travel-itinerary] generation failed", {
              debugId: result.error.debugId,
              stage: result.error.stage,
              code: result.error.code,
              fallbackAttempted: result.error.fallbackAttempted,
              fallbackUsed: result.error.fallbackUsed,
            });
          }
          throw new Error(
            detail ||
              (interfaceLocale === "zh"
                ? "无法生成行程。"
                : "Unable to generate the itinerary.")
          );
        }

        const itinerary = parseItineraryFromResponse(result);
        if (itinerary.length === 0) {
          throw new Error(
            interfaceLocale === "zh"
              ? "后端返回的行程为空或格式无效。"
              : "The backend returned an empty or invalid itinerary."
          );
        }

        const itineraryModulePatch = buildItineraryModulePatch(result);
        const assistantMessage = createItineraryAssistantMessage({
          itinerary,
          selectedFlights: payload.selected_flights,
          selectedHotels: payload.selected_hotels,
          intro: buildItinerarySuccessIntro(interfaceLocale, result),
          modulePatch: itineraryModulePatch,
          quickReplies:
            interfaceLocale === "zh"
              ? ITINERARY_REVISION_QUICK_REPLIES
              : ITINERARY_REVISION_QUICK_REPLIES_EN,
          locale: interfaceLocale,
        });

        updateTravelSession(sessionId, (session) => {
          const versions = session.versions ?? [];
          const baseMessages = session.messages.some(
            (message) => message.id === latestUserMessage?.id
          )
            ? session.messages
            : nextMessages;
          const version = createTravelTripVersion({
            itinerary,
            travelState: state,
            versionNumber: versions.length + 1,
            parentVersionId:
              session.activeVersionId ?? versions[versions.length - 1]?.id,
            sourceMessageId: assistantMessage.id,
            editSummary:
              versions.length > 0
                ? interfaceLocale === "zh"
                  ? "重新生成了一版完整行程"
                  : "Regenerated a full itinerary"
                : interfaceLocale === "zh"
                  ? "生成初始行程"
                  : "Generated the initial itinerary",
            modulePatch: itineraryModulePatch,
            locale: interfaceLocale,
          });
          return {
            ...session,
            messages: [...baseMessages, assistantMessage],
            versions: [...versions, version],
            activeVersionId: version.id,
            updatedAt: new Date().toISOString(),
          };
        });
      } catch (error) {
        const detail = getTravelGenerationErrorMessage(error, interfaceLocale);
        setSessionMessages(sessionId, (prev) => [
          ...prev,
          {
            id: createMessageId(),
            role: "assistant",
            parts: [
              {
                type: "text",
                text:
                  (interfaceLocale === "zh"
                    ? "抱歉，这次没能顺利回复你。\n\n"
                    : "Sorry, I couldn’t complete that reply.\n\n") + detail,
              },
            ],
          },
        ]);
      } finally {
        setStatus("ready");
      }
    },
    [
      activeSession,
      applicationId,
      interfaceLocale,
      sessions,
      setSessionMapMode,
      setSessionMessages,
      travelAgentLocale,
      updateTravelSession,
    ]
  );

  const sendMessage = useCallback(
    (message: TravelChatInputMessage) => {
      if (status !== "ready") return;
      track(EVENT.chat_assistant_used, { assistant: "travel", source: currentRoute() });
      const sessionId = activeSessionId;
      const userMessage: TravelChatMessage = {
        id: createMessageId(),
        role: message.role,
        parts: message.parts,
      };

      const nextMessages = [...messages, userMessage];
      setSessionMessages(sessionId, nextMessages);
      window.requestAnimationFrame(() => {
        scrollConversationToBottom("smooth");
        window.setTimeout(() => {
          scrollConversationToBottom("smooth");
          updateConversationScrollThumb();
        }, 80);
      });
      void respondToConversation(nextMessages, sessionId);
    },
    [
      activeSessionId,
      messages,
      respondToConversation,
      scrollConversationToBottom,
      setSessionMessages,
      status,
      updateConversationScrollThumb,
    ]
  );

  const sendFreeTextMessage = useCallback(
    (text: string) => {
      const normalized = text.trim();
      if (!normalized) return;

      sendMessage({
        role: "user",
        parts: [{ type: "text", text: normalized }],
      });
    },
    [sendMessage]
  );

  const handleQuickReply = useCallback(
    (reply: TravelQuickReply) => {
      sendFreeTextMessage(reply.value || reply.label);
    },
    [sendFreeTextMessage]
  );

  const handleOpenGooglePlaceCard = useCallback((card: TravelPlaceCard) => {
    setSelectedGooglePlaceId(card.id);
    setSelectedGooglePlaceFallback(card);
    setActiveMapTargetId(getGooglePlaceTargetId(card.id));
  }, []);

  const handleAddGooglePlaceToItinerary = useCallback(
    (card: TravelPlaceCard) => {
      updateTravelSession(activeSessionId, (session) => {
        const existingPlaces = normalizeSavedGooglePlaces(
          session.savedGooglePlaces
        );
        const existingAttractions = normalizeSavedAttractions(
          session.savedAttractions,
          existingPlaces
        );
        const attractionId = `google:${card.id}`;
        const alreadySaved = existingAttractions.some(
          (item) => item.id === attractionId
        );

        return {
          ...session,
          savedGooglePlaces: existingPlaces.some(
            (item) => item.placeId === card.id
          )
            ? existingPlaces
            : [
                ...existingPlaces,
                {
                  source: "google" as const,
                  placeId: card.id,
                  city: googlePlacesCity ?? undefined,
                  order: existingPlaces.length,
                  addedAt: new Date().toISOString(),
                },
              ],
          savedAttractions: alreadySaved
            ? existingAttractions
            : [
                ...existingAttractions,
                {
                  id: attractionId,
                  source: "google" as const,
                  pointId: getGooglePlaceTargetId(card.id),
                  placeId: card.id,
                  label: card.title,
                  city: googlePlacesCity ?? undefined,
                  subtitle: card.subtitle,
                  imageSrc: card.imageUrl,
                  lat: card.location?.lat,
                  lng: card.location?.lng,
                  order: existingAttractions.length,
                  addedAt: new Date().toISOString(),
                },
              ],
          updatedAt: new Date().toISOString(),
        };
      });
    },
    [activeSessionId, googlePlacesCity, updateTravelSession]
  );

  const handleDestinationCardAction = useCallback(
    (card: TravelDestinationCard) => {
      const candidate = coerceTravelFormCandidatePayload(card.payload);
      const payload = createDestinationAppendPayload(travelState, {
        country: candidate.seed_country ?? candidate.country ?? card.country,
        countries: candidate.countries,
        city: candidate.seed_city ?? card.city ?? undefined,
        cities: candidate.cities,
        includeCityDays:
          missingField !== "country" && missingField !== "cities",
        cityDays: candidate.city_days,
        travelDays: candidate.travel_days,
        travelers: candidate.travelers,
        budget: candidate.budget,
        finalNote: candidate.final_note,
      });

      if (!payload) {
        sendFreeTextMessage(
          interfaceLocale === "zh"
            ? `我想了解 ${getLocalDisplayName(card.city ?? card.country)}`
            : `I’d like to learn more about ${getDisplayPlaceName(
                card.city ?? card.country,
                interfaceLocale
              )}`
        );
        return;
      }

      sendMessage({
        role: "user",
        parts: [
         {
           type: "text",
            text: getSyntheticTravelUserText(
              createTravelFormMessage(payload, interfaceLocale),
              interfaceLocale
            ),
         },
        ],
      });
    },
    [
      interfaceLocale,
      missingField,
      sendFreeTextMessage,
      sendMessage,
      travelState,
    ]
  );

  const handleAddDestinationFromMap = useCallback(
    (point: TripMapPoint) => {
      if (point.source === "google" && point.placeId) {
        const placeId = point.placeId;
        const card = googlePlaceCards.find((item) => item.id === point.placeId);
        if (card) {
          handleAddGooglePlaceToItinerary(card);
          return;
        }

        updateTravelSession(activeSessionId, (session) => {
          const existingPlaces = normalizeSavedGooglePlaces(
            session.savedGooglePlaces
          );
          const existingAttractions = normalizeSavedAttractions(
            session.savedAttractions,
            existingPlaces
          );
          const attractionId = `google:${placeId}`;

          return {
            ...session,
            savedGooglePlaces: existingPlaces.some(
              (item) => item.placeId === placeId
            )
              ? existingPlaces
              : [
                  ...existingPlaces,
                  {
                    source: "google" as const,
                    placeId,
                    city: point.city,
                    order: existingPlaces.length,
                    addedAt: new Date().toISOString(),
                  },
                ],
            savedAttractions: existingAttractions.some(
              (item) => item.id === attractionId
            )
              ? existingAttractions
              : [
                  ...existingAttractions,
                  {
                    id: attractionId,
                    source: "google" as const,
                    pointId: point.id,
                    placeId,
                    label: point.label,
                    city: point.city,
                    subtitle: point.subtitle,
                    imageSrc: point.imageSrc,
                    lat: point.lat,
                    lng: point.lng,
                    order: existingAttractions.length,
                    addedAt: new Date().toISOString(),
                  },
                ],
            updatedAt: new Date().toISOString(),
          };
        });
        return;
      }

      if (point.kind === "hotspot" || point.kind === "hotel") {
        updateTravelSession(activeSessionId, (session) => {
          const existingAttractions = normalizeSavedAttractions(
            session.savedAttractions,
            normalizeSavedGooglePlaces(session.savedGooglePlaces)
          );
          const attractionId = `curated:${point.id}`;
          if (existingAttractions.some((item) => item.id === attractionId)) {
            return session;
          }
          return {
            ...session,
            savedAttractions: [
              ...existingAttractions,
              {
                id: attractionId,
                source: "curated" as const,
                pointId: point.id,
                label: point.label,
                city: point.city,
                subtitle: point.subtitle,
                imageSrc: point.imageSrc,
                lat: point.lat,
                lng: point.lng,
                order: existingAttractions.length,
                addedAt: new Date().toISOString(),
              },
            ],
            updatedAt: new Date().toISOString(),
          };
        });
        return;
      }

      // Attraction saves are local, idempotent session updates and must not be
      // swallowed by a transient chat request/health status change while the
      // already-visible hover card is being clicked. Only city additions send
      // a new user message, so keep the readiness guard scoped to that path.
      if (!canAddDestinationFromMap) return;

      const targetCity = (point.city ?? point.label).trim();
      if (!targetCity) return;

      const cityContext = getCityContext(targetCity);
      const seedCountry =
        cityContext?.countryEn ?? cityContext?.countryZh ?? null;
      const shouldPrefillDays =
        missingField !== "country" && missingField !== "cities";
      const payload = createDestinationAppendPayload(travelState, {
        country: seedCountry ?? undefined,
        city: targetCity,
        includeCityDays: shouldPrefillDays,
        defaultCityDays: 2,
      });
      if (!payload) return;

      sendFreeTextMessage(
        interfaceLocale === "zh"
          ? `我想去${getLocalDisplayName(targetCity)}`
          : `I want to visit ${getDisplayPlaceName(targetCity, interfaceLocale)}`
      );
    },
    [
      activeSessionId,
      canAddDestinationFromMap,
      googlePlaceCards,
      handleAddGooglePlaceToItinerary,
      interfaceLocale,
      missingField,
      sendFreeTextMessage,
      travelState,
      updateTravelSession,
    ]
  );

  const handleMapPointSelect = useCallback(
    (id: string) => {
      setActiveMapTargetId(id);
      const target = allMapTargets.find((item) => item.id === id);
      if (target?.source === "google" && target.placeCard) {
        setSelectedGooglePlaceId(target.placeCard.id);
        setSelectedGooglePlaceFallback(target.placeCard);
      }
    },
    [allMapTargets]
  );

  const handleNewSession = useCallback(() => {
    if (status !== "ready") return;
    const nextSession = createTravelChatSession(interfaceLocale);
    setSessions((currentSessions) => [nextSession, ...currentSessions]);
    setActiveSessionId(nextSession.id);
    setActiveMapTargetId("");
  }, [interfaceLocale, status]);

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      if (status !== "ready" || sessionId === activeSessionId) return;
      setActiveSessionId(sessionId);
      setActiveMapTargetId("");
    },
    [activeSessionId, status]
  );

  const handleRenameSession = useCallback(
    (sessionId: string, nextTitle: string) => {
      if (status !== "ready") return;
      const title = nextTitle.trim().slice(0, 80);
      if (!title) return;
      updateTravelSession(sessionId, (session) => ({
        ...session,
        title,
        customTitle: true,
        updatedAt: new Date().toISOString(),
      }));
    },
    [status, updateTravelSession]
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      if (status !== "ready") return;

      setSessions((currentSessions) => {
        const targetIndex = currentSessions.findIndex(
          (session) => session.id === sessionId
        );
        if (targetIndex < 0) return currentSessions;

        const nextSessions = currentSessions.filter(
          (session) => session.id !== sessionId
        );
        if (nextSessions.length === 0) {
          const replacement = createTravelChatSession(interfaceLocale);
          setActiveSessionId(replacement.id);
          setActiveMapTargetId("");
          return [replacement];
        }

        if (activeSessionId === sessionId) {
          const nextActive =
            nextSessions[Math.min(targetIndex, nextSessions.length - 1)];
          setActiveSessionId(nextActive.id);
          setActiveMapTargetId("");
        }

        return nextSessions;
      });
    },
    [activeSessionId, interfaceLocale, status]
  );

  const selectedGooglePlaceDisplay =
    googlePlaceDetails ?? selectedGooglePlaceCard;
  const selectedGooglePlaceAttribution = selectedGooglePlaceDisplay
    ? formatGoogleAttribution(selectedGooglePlaceDisplay.attribution, isZh)
    : null;
  const travelHealthWarning = (() => {
    const useChineseCopy = interfaceLocale === "zh";
    if (travelHealthError) {
      return useChineseCopy
        ? "暂时无法读取旅行服务状态，但你的旅行计划没有发生变化。"
        : "Travel service status is unavailable, but your trip has not changed.";
    }
    if (travelHealth && !travelHealth.llmReachable) {
      return useChineseCopy
        ? "旅行顾问暂时无法回复。你的输入会保留，旅行计划不会被修改。"
        : "The Travel Advisor cannot reply right now. Your input is kept and your trip will not be changed.";
    }
    if (
      travelHealth?.services &&
      !travelHealth.services.sessionDatabase.reachable
    ) {
      return useChineseCopy
        ? "旅行会话数据库暂时不可用，当前计划无法安全保存。"
        : "The travel session database is unavailable, so this trip cannot be saved safely.";
    }
    return "";
  })();

  return (
    <div
      className={`relative mx-auto flex w-full max-w-[2300px] flex-col overflow-hidden px-2 pb-2 pt-1 sm:px-3 sm:pb-3 sm:pt-2 lg:px-5 ${
        embedded
          ? "h-full min-h-0"
          : "h-[calc(100dvh-8.75rem)] min-h-0 sm:h-[calc(100dvh-9rem)] lg:h-[calc(100dvh-9.5rem)]"
      }`}
    >
      {travelHealthWarning && (
        <div
          className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
          data-testid="travel-health-warning"
          role="status"
        >
          {travelHealthWarning}
        </div>
      )}

      <div
        className={`grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_clamp(150px,24dvh,260px)] gap-3 sm:gap-4 lg:grid-rows-none ${
          embedded
            ? "lg:grid-cols-[minmax(420px,0.82fr)_minmax(520px,1.18fr)] xl:grid-cols-[minmax(460px,0.78fr)_minmax(620px,1.22fr)] 2xl:grid-cols-[minmax(520px,0.72fr)_minmax(760px,1.28fr)]"
            : "lg:grid-cols-[minmax(540px,1.18fr)_minmax(340px,0.82fr)] xl:grid-cols-[minmax(620px,1.22fr)_minmax(400px,0.78fr)] 2xl:grid-cols-[minmax(760px,1.28fr)_minmax(440px,0.72fr)]"
        }`}
      >
        <div className="relative flex h-full min-h-0 min-w-0 flex-col" data-testid="travel-chat-pane">
          <TravelSessionHistory
            key={archiveKey}
            sessions={sessionHistoryItems}
            activeSessionId={activeSessionId}
            disabled={status !== "ready" || archiveLoadedKey !== archiveKey}
            loading={archiveLoadedKey !== archiveKey}
            onNewSession={handleNewSession}
            onSelectSession={handleSelectSession}
            onRenameSession={handleRenameSession}
            onDeleteSession={handleDeleteSession}
          />

          <Card className="min-h-0 flex-1 overflow-hidden rounded-none border-0 bg-transparent shadow-none">
            <CardContent className="h-full p-0">
              <div className="flex h-full min-h-0 flex-col bg-transparent">
                <div className="relative min-h-0 flex-1">
                  <div
                    ref={scrollRailRef}
                    className="absolute bottom-5 left-3 top-5 z-20 hidden w-5 sm:block"
                    data-testid="travel-scroll-rail"
                    onPointerDown={(event) => {
                      scrollDragOffsetRef.current = scrollThumb.height / 2;
                      startConversationScrollDrag(event);
                    }}
                  >
                    {scrollThumb.visible && (
                      <button
                        aria-label={
                          isZh
                            ? "拖动查看对话位置"
                            : "Drag to browse chat position"
                        }
                        className="absolute left-1/2 w-2.5 -translate-x-1/2 cursor-grab rounded-full bg-slate-400/80 transition-colors hover:bg-slate-500 active:cursor-grabbing"
                        data-testid="travel-scroll-thumb"
                        onPointerDown={(event) => {
                          event.stopPropagation();
                          const rect =
                            event.currentTarget.getBoundingClientRect();
                          scrollDragOffsetRef.current =
                            event.clientY - rect.top;
                          startConversationScrollDrag(event);
                        }}
                        style={{
                          height: scrollThumb.height,
                          top: scrollThumb.top,
                        }}
                        type="button"
                      />
                    )}
                  </div>
                  <div
                    ref={messageScrollRef}
                    className="h-full space-y-4 overflow-y-auto overscroll-y-contain px-3 py-4 [scrollbar-width:none] sm:pl-10 sm:pr-4 md:py-6 md:pl-12 md:pr-6 [&::-webkit-scrollbar]:hidden"
                    data-testid="travel-message-scroll"
                  >
                    <div className="space-y-6 sm:space-y-8">
                      {googlePlacesCity && hasDestinationSelection ? (
                        <section
                          className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"
                          data-testid="travel-google-places-section"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                <MapPin className="h-3 w-3 text-brand-500" />
                                {isZh ? "本地优先资料" : "Local-first data"}
                              </p>
                              <h3 className="mt-1 text-base font-semibold text-slate-950">
                                {isZh
                                  ? `${getDisplayPlaceName(googlePlacesCity, interfaceLocale)}景点资料`
                                  : `${getDisplayPlaceName(googlePlacesCity, interfaceLocale)} attraction data`}
                              </h3>
                              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                                {isZh
                                  ? "优先使用本地已验证资料；只有需要补全时才手动请求实时 Places。"
                                  : "Verified local data renders first; live Places loads only when enrichment is requested."}
                              </p>
                            </div>
                            <Button
                              aria-label={
                                isZh
                                  ? "请求实时补全"
                                  : "Request live enrichment"
                              }
                              className="h-9 w-9 shrink-0"
                              disabled={googlePlacesStatus === "loading"}
                              onClick={() => {
                                setGooglePlacesRequestedCity(
                                  googlePlacesCity ?? ""
                                );
                                setGooglePlacesRetryNonce((value) => value + 1);
                              }}
                              size="icon"
                              title={
                                isZh
                                  ? "请求实时补全"
                                  : "Request live enrichment"
                              }
                              type="button"
                              variant="outline"
                            >
                              <RefreshCw
                                className={`h-4 w-4 ${
                                  googlePlacesStatus === "loading"
                                    ? "animate-spin"
                                    : ""
                                }`}
                              />
                            </Button>
                          </div>

                          <div className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                            {GOOGLE_PLACE_FILTER_OPTIONS.map((option) => {
                              const active = option.id === googlePlaceFilterId;
                              return (
                                <button
                                  aria-pressed={active}
                                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                    active
                                      ? "border-brand-500 bg-brand-50 text-brand-700"
                                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                  }`}
                                  disabled={googlePlacesStatus === "loading"}
                                  key={option.id}
                                  onClick={() => {
                                    setGooglePlacesRequestedCity(
                                      googlePlacesCity ?? ""
                                    );
                                    setGooglePlaceFilterId(option.id);
                                  }}
                                  type="button"
                                >
                                  {isZh ? option.zh : option.en}
                                </button>
                              );
                            })}
                          </div>

                          {selectedGooglePlaceDisplay ? (
                            <div
                              className="mt-4 rounded-lg border border-brand-100 bg-brand-50/60 p-3"
                              data-testid="travel-google-place-detail"
                            >
                              <div className="flex gap-3">
                                <div className="relative h-24 w-28 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                                  <Image
                                    alt={selectedGooglePlaceDisplay.title}
                                    className="h-full w-full object-cover"
                                    height={120}
                                    onError={(event) => {
                                      event.currentTarget.src =
                                        TRAVEL_PLACE_FALLBACK_IMAGE;
                                    }}
                                    src={
                                      selectedGooglePlaceDisplay.imageUrl ||
                                      TRAVEL_PLACE_FALLBACK_IMAGE
                                    }
                                    unoptimized
                                    width={160}
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <h4 className="line-clamp-2 text-sm font-semibold text-slate-950">
                                        {selectedGooglePlaceDisplay.title}
                                      </h4>
                                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                                        {selectedGooglePlaceDisplay.rating ? (
                                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                                            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                                            {selectedGooglePlaceDisplay.rating.toFixed(
                                              1
                                            )}
                                          </span>
                                        ) : null}
                                        <span>
                                          {formatGoogleReviewCount(
                                            selectedGooglePlaceDisplay.reviewCount,
                                            isZh
                                          )}
                                        </span>
                                        <span>
                                          {formatGooglePlaceType(
                                            selectedGooglePlaceDisplay.type,
                                            isZh
                                          )}
                                        </span>
                                      </div>
                                    </div>
                                    <Button
                                      aria-label={
                                        isZh ? "关闭详情" : "Close details"
                                      }
                                      className="h-8 w-8 shrink-0"
                                      onClick={() => {
                                        setSelectedGooglePlaceId(null);
                                        setSelectedGooglePlaceFallback(null);
                                      }}
                                      size="icon"
                                      type="button"
                                      variant="ghost"
                                    >
                                      <X className="h-4 w-4" />
                                    </Button>
                                  </div>
                                  {selectedGooglePlaceDisplay.address ? (
                                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600">
                                      {selectedGooglePlaceDisplay.address}
                                    </p>
                                  ) : null}
                                  {googlePlaceDetailsStatus === "loading" ? (
                                    <p className="mt-3 inline-flex items-center gap-2 text-xs text-slate-500">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      {isZh ? "加载详情中" : "Loading details"}
                                    </p>
                                  ) : null}
                                  {googlePlaceDetails?.editorialSummary ? (
                                    <p className="mt-3 text-xs leading-relaxed text-slate-700">
                                      {googlePlaceDetails.editorialSummary}
                                    </p>
                                  ) : null}
                                  {googlePlaceDetails?.openingHoursText
                                    ?.length ? (
                                    <div className="mt-3 rounded-md bg-white/80 px-3 py-2 text-xs text-slate-600">
                                      {googlePlaceDetails.openingHoursText
                                        .slice(0, 4)
                                        .map((item) => (
                                          <p key={item}>{item}</p>
                                        ))}
                                    </div>
                                  ) : null}
                                  {googlePlaceDetailsStatus === "error" ? (
                                    <p className="mt-3 rounded-md bg-white/80 px-3 py-2 text-xs text-slate-600">
                                      {googlePlaceDetailsError ||
                                        (isZh
                                          ? "详情暂时不可用，已显示基础信息。"
                                          : "Details are unavailable, so basic card data is shown.")}
                                    </p>
                                  ) : null}
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    {googlePlaceDetails?.websiteUri ? (
                                      <Button
                                        asChild
                                        size="sm"
                                        variant="outline"
                                      >
                                        <a
                                          href={googlePlaceDetails.websiteUri}
                                          rel="noreferrer"
                                          target="_blank"
                                        >
                                          <ExternalLink className="mr-1 h-3.5 w-3.5" />
                                          {isZh ? "官网" : "Website"}
                                        </a>
                                      </Button>
                                    ) : null}
                                    {selectedGooglePlaceDisplay.googleMapsUri ? (
                                      <Button
                                        asChild
                                        size="sm"
                                        variant="outline"
                                      >
                                        <a
                                          href={
                                            selectedGooglePlaceDisplay.googleMapsUri
                                          }
                                          rel="noreferrer"
                                          target="_blank"
                                        >
                                          <ExternalLink className="mr-1 h-3.5 w-3.5" />
                                          {isZh ? "Google 地图" : "Google Maps"}
                                        </a>
                                      </Button>
                                    ) : null}
                                  </div>
                                  {selectedGooglePlaceAttribution ? (
                                    <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                                      {selectedGooglePlaceAttribution}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          ) : null}

                          <div className="mt-4">
                            {googlePlacesStatus === "loading" ? (
                              <div className="grid gap-3 sm:grid-cols-2">
                                {Array.from({ length: 4 }).map((_, index) => (
                                  <div
                                    className="rounded-lg border border-slate-200 bg-white p-3"
                                    key={`google-place-skeleton-${index}`}
                                  >
                                    <Skeleton className="h-28 w-full rounded-md" />
                                    <Skeleton className="mt-3 h-4 w-3/4" />
                                    <Skeleton className="mt-2 h-3 w-full" />
                                    <Skeleton className="mt-2 h-3 w-1/2" />
                                  </div>
                                ))}
                              </div>
                            ) : googlePlacesStatus === "error" ? (
                              <ClientErrorAlert
                                data-testid="travel-google-places-error"
                                message={
                                  googlePlacesError ||
                                  (isZh
                                    ? "景点暂时加载失败。"
                                    : "Attractions are unavailable.")
                                }
                                action={
                                  <Button
                                    onClick={() => {
                                      setGooglePlacesRequestedCity(
                                        googlePlacesCity ?? ""
                                      );
                                      setGooglePlacesRetryNonce(
                                        (value) => value + 1
                                      );
                                    }}
                                    size="sm"
                                    type="button"
                                    variant="outline"
                                  >
                                    <RefreshCw className="mr-1 h-3.5 w-3.5" />
                                    {isZh ? "重试" : "Retry"}
                                  </Button>
                                }
                              />
                            ) : googlePlaceCards.length === 0 ? (
                              <div
                                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-center text-sm text-slate-600"
                                data-testid="travel-google-places-empty"
                              >
                                <p>
                                  {googlePlacesRequestedCity ===
                                  googlePlacesCity
                                    ? isZh
                                      ? "暂时没有找到符合条件的景点。可以切换筛选或稍后重试。"
                                      : "No matching attractions found. Try another filter or reload."
                                    : isZh
                                      ? "本地资料已优先渲染；如需补全实时景点、评分或照片，可手动请求。"
                                      : "Local data has rendered first. Request live enrichment for extra places, ratings, or photos."}
                                </p>
                                {googlePlacesRequestedCity !==
                                googlePlacesCity ? (
                                  <Button
                                    className="mt-3"
                                    onClick={() => {
                                      setGooglePlacesRequestedCity(
                                        googlePlacesCity ?? ""
                                      );
                                      setGooglePlacesRetryNonce(
                                        (value) => value + 1
                                      );
                                    }}
                                    size="sm"
                                    type="button"
                                    variant="outline"
                                  >
                                    <RefreshCw className="mr-1 h-3.5 w-3.5" />
                                    {isZh
                                      ? "补全实时景点"
                                      : "Enrich live places"}
                                  </Button>
                                ) : null}
                              </div>
                            ) : (
                              <div className="grid gap-3 sm:grid-cols-2">
                                {googlePlaceCards.map((card) => {
                                  const targetId = getGooglePlaceTargetId(
                                    card.id
                                  );
                                  const active = activeMapTargetId === targetId;
                                  const saved = savedGooglePlaceIds.has(
                                    card.id
                                  );
                                  const cardAttribution =
                                    formatGoogleAttribution(
                                      card.attribution,
                                      isZh
                                    );
                                  return (
                                    <article
                                      className={`overflow-hidden rounded-lg border bg-white shadow-sm transition-all ${
                                        active
                                          ? "border-brand-300 ring-2 ring-brand-100"
                                          : "border-slate-200 hover:border-brand-200"
                                      }`}
                                      data-testid="travel-google-place-card"
                                      key={card.id}
                                    >
                                      <button
                                        className="block w-full text-left"
                                        onClick={() =>
                                          handleOpenGooglePlaceCard(card)
                                        }
                                        type="button"
                                      >
                                        <div className="relative h-32 bg-slate-100">
                                          <Image
                                            alt={card.title}
                                            className="h-full w-full object-cover"
                                            height={160}
                                            onError={(event) => {
                                              event.currentTarget.src =
                                                TRAVEL_PLACE_FALLBACK_IMAGE;
                                            }}
                                            src={
                                              card.imageUrl ||
                                              TRAVEL_PLACE_FALLBACK_IMAGE
                                            }
                                            unoptimized
                                            width={320}
                                          />
                                          {!card.photoName ? (
                                            <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-1 text-[11px] font-semibold text-slate-600">
                                              <ImageOff className="h-3 w-3" />
                                              {isZh ? "默认图" : "Fallback"}
                                            </span>
                                          ) : null}
                                        </div>
                                        <div className="space-y-2 p-3">
                                          <div>
                                            <h4 className="line-clamp-2 text-sm font-semibold leading-snug text-slate-950">
                                              {card.title}
                                            </h4>
                                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">
                                              {card.address ??
                                                card.subtitle ??
                                                (isZh
                                                  ? "地址暂未返回"
                                                  : "Address unavailable")}
                                            </p>
                                          </div>
                                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                                            {card.rating ? (
                                              <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                                                <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                                                {card.rating.toFixed(1)}
                                              </span>
                                            ) : null}
                                            <span>
                                              {formatGoogleReviewCount(
                                                card.reviewCount,
                                                isZh
                                              )}
                                            </span>
                                            <span className="rounded-full bg-slate-100 px-2 py-0.5">
                                              {formatGooglePlaceType(
                                                card.type,
                                                isZh
                                              )}
                                            </span>
                                          </div>
                                          {card.location ? (
                                            <p className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-700">
                                              <MapPin className="h-3 w-3" />
                                              {isZh
                                                ? "已加入地图标记"
                                                : "Map marker ready"}
                                            </p>
                                          ) : (
                                            <p className="text-[11px] text-slate-500">
                                              {isZh
                                                ? "暂无坐标，跳过地图标记"
                                                : "No coordinates; marker skipped"}
                                            </p>
                                          )}
                                          {cardAttribution ? (
                                            <p className="line-clamp-1 text-[11px] text-slate-500">
                                              {cardAttribution}
                                            </p>
                                          ) : null}
                                        </div>
                                      </button>
                                      <div className="flex items-center gap-2 border-t border-slate-100 px-3 py-2">
                                        <Button
                                          className="flex-1"
                                          onClick={() =>
                                            handleOpenGooglePlaceCard(card)
                                          }
                                          size="sm"
                                          type="button"
                                          variant="outline"
                                        >
                                          {isZh ? "详情" : "Details"}
                                        </Button>
                                        <Button
                                          className="flex-1"
                                          disabled={saved}
                                          onClick={() =>
                                            handleAddGooglePlaceToItinerary(
                                              card
                                            )
                                          }
                                          size="sm"
                                          type="button"
                                        >
                                          {saved
                                            ? isZh
                                              ? "已加入"
                                              : "Saved"
                                            : isZh
                                              ? "加入行程"
                                              : "Add"}
                                        </Button>
                                        {card.googleMapsUri ? (
                                          <Button
                                            asChild
                                            className="h-8 w-8 shrink-0"
                                            size="icon"
                                            variant="outline"
                                          >
                                            <a
                                              aria-label={
                                                isZh
                                                  ? "打开 Google 地图"
                                                  : "Open Google Maps"
                                              }
                                              href={card.googleMapsUri}
                                              rel="noreferrer"
                                              target="_blank"
                                            >
                                              <ExternalLink className="h-3.5 w-3.5" />
                                            </a>
                                          </Button>
                                        ) : null}
                                      </div>
                                    </article>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </section>
                      ) : null}
                     {messages.map((message) => {
                        const rawMessageText = getMessageText(message);
                       const visibleText = getVisibleMessageText(message);
                       const localizedVisibleText =
                         message.role === "assistant"
                           ? localizeTravelText(visibleText, interfaceLocale)
                            : getSyntheticTravelUserText(
                                rawMessageText,
                               interfaceLocale
                             );
                        const destinationCards = message.parts
                          .filter((part) => part.type === "destination_cards")
                          .flatMap((part) => part.cards);
                        const quickReplies = message.parts
                          .filter((part) => part.type === "quick_replies")
                          .flatMap((part) => part.quick_replies);
                        const plannerFormPart = message.parts.find(
                          (part) => part.type === "planner_form"
                        );
                        // A pending "confirm these changes" card is the one
                        // thing to answer; the wizard returns once it is settled.
                        const showPlannerForm =
                          message.id === activePlannerFormMessageId &&
                          Boolean(plannerFormPart) &&
                          Boolean(plannerFormPart?.field ?? missingField) &&
                          (activeSession?.pendingActions?.length ?? 0) === 0;
                        if (
                          !visibleText &&
                          destinationCards.length === 0 &&
                          quickReplies.length === 0 &&
                          !showPlannerForm
                        ) {
                          return null;
                        }

                        return (
                          <div className="w-full" key={message.id}>
                            {localizedVisibleText && (
                              <ChatMessage
                                content={localizedVisibleText}
                                role={
                                  message.role === "user" ? "user" : "agent"
                                }
                              />
                            )}

                            {(destinationCards.length > 0 ||
                              quickReplies.length > 0 ||
                              showPlannerForm) && (
                              <div
                                className={
                                  message.role === "user"
                                    ? "ml-auto mt-3 max-w-[85%]"
                                    : "mt-4 w-full"
                                }
                              >
                                {destinationCards.length > 0 && (
                                  <div
                                    className="grid gap-3 sm:grid-cols-2"
                                    data-testid="travel-destination-cards"
                                  >
                                    {destinationCards.map((card) => {
                                      const rawDisplayCity =
                                        card.city ?? card.country;
                                      const displayCity =
                                        card.localized_names?.[
                                          interfaceLocale
                                        ]?.trim() ||
                                        getDisplayPlaceName(
                                          rawDisplayCity,
                                          interfaceLocale
                                        );
                                      const suggestedDays =
                                        localizeSuggestedDays(
                                          card.suggested_days,
                                          interfaceLocale
                                        );
                                      const localizedSubtitle =
                                        localizeTravelText(
                                          card.subtitle,
                                          interfaceLocale
                                        );
                                      const actionLabel =
                                        card.action_label &&
                                        card.action_label !== "加入计划"
                                          ? localizeTravelText(
                                              card.action_label,
                                              interfaceLocale
                                            )
                                          : interfaceLocale === "zh"
                                            ? `加入计划：${displayCity}`
                                            : `Add to plan: ${displayCity}`;
                                      const rawImageSrc =
                                        getDestinationCardImage(
                                          card,
                                          rawDisplayCity
                                        );
                                      const imageSrc =
                                        resolveDestinationImageSrc(rawImageSrc);
                                      const isGeneratedCard =
                                        card.source_status ===
                                          "llm_generated" ||
                                        card.data_quality === "generated";
                                      const missingFields =
                                        card.missing_fields ?? [];
                                      const showCompletionStatus =
                                        isGeneratedCard ||
                                        card.image_status === "placeholder" ||
                                        missingFields.length > 0;
                                      const showDestinationAction =
                                        !candidatePayloadHasSpecificTripSlots(
                                          card.payload
                                        );
                                      return (
                                        <div
                                          className="group overflow-hidden rounded-xl border border-white/80 bg-white text-slate-900 shadow-[0_12px_30px_rgba(15,23,42,0.12)] transition-transform hover:-translate-y-0.5"
                                          data-testid="travel-destination-card"
                                          key={
                                            card.id ??
                                            card.destination_id ??
                                            `${card.country}-${displayCity}-${card.title}`
                                          }
                                        >
                                          {/* Neutral tone while the photo loads, not a blank white block. */}
                                          <div className="relative bg-slate-200">
                                            <Image
                                              alt={displayCity}
                                              className="h-28 w-full object-cover sm:h-36"
                                              height={144}
                                              onError={() =>
                                                markDestinationImageBroken(
                                                  rawImageSrc
                                                )
                                              }
                                              src={imageSrc}
                                              unoptimized={imageSrc.startsWith(
                                                "http"
                                              )}
                                              width={320}
                                            />
                                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-8 text-white">
                                              <p className="text-sm font-semibold leading-tight">
                                                {displayCity}
                                              </p>
                                              <p className="mt-1 flex items-center gap-1 text-[11px] text-white/85">
                                                <MapPin className="h-3 w-3" />
                                                {displayCity} · {suggestedDays}
                                              </p>
                                            </div>
                                          </div>
                                          <div className="space-y-2 p-3">
                                            <p className="line-clamp-3 text-xs leading-relaxed text-slate-600">
                                              {localizedSubtitle}
                                            </p>
                                            {card.highlights.length > 0 && (
                                              <div className="flex flex-wrap gap-1">
                                                {card.highlights
                                                  .slice(0, 3)
                                                  .map((highlight) => (
                                                    <span
                                                      className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800"
                                                      key={highlight}
                                                    >
                                                      {localizeTravelText(
                                                        highlight,
                                                        interfaceLocale
                                                      )}
                                                    </span>
                                                  ))}
                                              </div>
                                            )}
                                            {showCompletionStatus ? (
                                              <p className="rounded-md bg-slate-50 px-2 py-1 text-[11px] leading-relaxed text-slate-500">
                                                {isGeneratedCard
                                                  ? interfaceLocale === "zh"
                                                    ? "正在补充地点资料，图片和地点信息正在更新。"
                                                    : "Place information is being enriched; imagery and details are updating."
                                                  : interfaceLocale === "zh"
                                                    ? "正在补全图片和景点信息"
                                                    : "Completing images and attraction data"}
                                              </p>
                                            ) : null}
                                            {showDestinationAction ? (
                                              <Button
                                                className="w-full bg-[#03346E] text-white hover:bg-[#022b5d]"
                                                disabled={!canSendMessages}
                                                onClick={() =>
                                                  handleDestinationCardAction(
                                                    card
                                                  )
                                                }
                                                size="sm"
                                                type="button"
                                              >
                                                {actionLabel}
                                              </Button>
                                            ) : null}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {quickReplies.length > 0 &&
                                  message.role === "assistant" && (
                                    <div
                                      className="mt-3 flex flex-wrap gap-2"
                                      data-testid="travel-quick-replies"
                                    >
                                      {quickReplies.map((reply) => {
                                        const localizedReply = {
                                          ...reply,
                                          label: localizeTravelText(
                                            reply.label,
                                            interfaceLocale
                                          ),
                                          value: localizeTravelText(
                                            reply.value,
                                            interfaceLocale
                                          ),
                                        };
                                        return (
                                          <Button
                                            disabled={!canSendMessages}
                                            key={`${message.id}-${reply.label}`}
                                            onClick={() =>
                                              handleQuickReply(localizedReply)
                                            }
                                            size="sm"
                                            type="button"
                                            variant="outline"
                                          >
                                            {localizedReply.label}
                                          </Button>
                                        );
                                      })}
                                    </div>
                                  )}

                                {showPlannerForm && (
                                  <div
                                    className="mt-3"
                                    data-testid="travel-inline-planner-form"
                                  >
                                    <TravelPlannerForm
                                      isPrefetchingIpLocation={
                                        isPrefetchingIpLocation
                                      }
                                      missingField={
                                        plannerFormPart?.field ?? missingField
                                      }
                                      prefetchedIpLocation={
                                        prefetchedIpLocation
                                      }
                                      prefetchedIpLocationError={
                                        prefetchedIpLocationError
                                      }
                                      sendMessage={sendMessage}
                                      stateSnapshot={travelState}
                                      status={status}
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {(activeSession?.pendingActions?.length ?? 0) > 0 && (
                        <section
                          aria-live="polite"
                          className="rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-slate-800 shadow-sm"
                          data-testid="travel-pending-confirmation"
                        >
                          <p className="text-sm font-semibold">
                            {isZh ? "请确认以下更改" : "Confirm these changes"}
                          </p>
                          <ul className="mt-2 space-y-1 text-sm leading-relaxed">
                            {activeSession?.pendingActions?.map(
                              (action, index) => (
                                <li
                                  key={`${action.op}-${action.path}-${index}`}
                                >
                                  •{" "}
                                  {formatPendingAction(action, interfaceLocale)}
                                </li>
                              )
                            )}
                          </ul>
                          <p className="mt-2 text-xs text-slate-600">
                            {isZh
                              ? "只有确认后，这些内容才会写入旅行计划。"
                              : "These details will only be saved after you confirm."}
                          </p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <Button
                              disabled={!canSendMessages}
                              onClick={() =>
                                sendFreeTextMessage(
                                  isZh
                                    ? "确认这些更改"
                                    : "Confirm these changes"
                                )
                              }
                              size="sm"
                              type="button"
                            >
                              {isZh ? "确认更改" : "Confirm"}
                            </Button>
                            <Button
                              disabled={!canSendMessages}
                              onClick={() =>
                                sendFreeTextMessage(
                                  isZh ? "取消这些更改" : "Cancel these changes"
                                )
                              }
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              {isZh ? "取消" : "Cancel"}
                            </Button>
                          </div>
                        </section>
                      )}
                      {(status === "submitted" || status === "streaming") && (
                        <div
                          aria-live="polite"
                          className="flex justify-start"
                          data-testid="travel-thinking-indicator"
                        >
                          <ThinkingIndicator className="px-1 py-2" />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div
                  className="relative shrink-0 border-t border-slate-200/80 bg-transparent px-2 py-2 shadow-none sm:px-3"
                  data-testid="travel-free-chat-form"
                >
                  <ScrollToBottomFab
                    className="-top-20 right-2"
                    hasNewMessage={false}
                    label={isZh ? "回到底部" : "Scroll to bottom"}
                    newMessageLabel={isZh ? "有新消息" : "New message"}
                    onClick={() => scrollConversationToBottom("smooth")}
                    show={showScrollToBottom}
                  />
                  <ChatInput
                    buttonClassName="h-9 w-9"
                    className="mx-auto w-full max-w-[620px] gap-2 rounded-xl px-3 pb-2 pt-1 sm:rounded-2xl sm:px-4 sm:pb-3"
                    disabled={!canSendMessages}
                    isConnecting={
                      status === "submitted" || status === "streaming"
                    }
                    locale={isZh ? "zh" : "en"}
                    onSend={sendFreeTextMessage}
                    placeholder={
                      isZh ? "问问旅行计划..." : "Ask about your travel plan..."
                    }
                    textareaClassName="pb-1 pt-2 text-sm leading-6 sm:text-base"
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <aside
          className="h-full min-h-0 overflow-hidden rounded-xl border border-slate-200/90 bg-[#08213b] shadow-none sm:rounded-2xl"
          data-testid="travel-map-pane"
        >
          <div className="relative h-full min-h-0 overflow-hidden bg-slate-50">
            {showFinalItinerary ? (
              <TravelItineraryExperience
                activePointId={
                  activeMapTarget?.kind === "route" ? null : activeMapTarget?.id
                }
                activeVersionId={activeTravelVersion?.id}
                activeVersionSummary={activeTravelVersion?.editSummary}
                interfaceLocale={interfaceLocale}
                initialItineryRows={sharedItineryRows}
                itinerary={displayItinerary}
                mapPoints={mapPoints}
                modulePatch={activeTravelVersion?.modulePatch}
                onItineraryChange={handleItineraryStateChange}
                onPointSelect={handleMapPointSelect}
                onVersionSelect={(versionId) =>
                  setActiveTravelVersion(activeSessionId, versionId)
                }
                orderedCities={displayOrderedCities}
                routeCoordinates={displayItineraryRouteCoordinates}
                travelState={displayTravelState}
                versionOptions={itineraryVersionOptions}
              />
            ) : (
              <TripRouteMap
                activePointId={
                  activeMapTarget?.kind === "route" ? null : activeMapTarget?.id
                }
                className="h-full w-full"
                onAddDestination={
                  canAddDestinationFromMap
                    ? handleAddDestinationFromMap
                    : undefined
                }
                onPointSelect={handleMapPointSelect}
                points={mapPoints}
                routeCoordinates={displayRouteCoordinates}
                selectedPoints={selectedMapItems}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
