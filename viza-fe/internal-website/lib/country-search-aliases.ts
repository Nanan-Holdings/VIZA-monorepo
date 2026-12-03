/**
 * Extra search terms for country pickers, keyed by ISO 3166-1 alpha-2 code.
 *
 * The pickers already match the English name, the display-locale name and the
 * full Chinese name from Intl.DisplayNames. These cover the short or everyday
 * names people actually type that those full names do not contain, for
 * example 阿联酋 for 阿拉伯联合酋长国.
 */
const COUNTRY_SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  AE: ["阿联酋", "UAE"],
  AU: ["澳洲"],
  BA: ["波黑"],
  CD: ["刚果金", "刚果民主共和国", "DRC"],
  CG: ["刚果布", "刚果共和国"],
  CI: ["象牙海岸", "Ivory Coast"],
  GB: ["UK", "Britain", "大不列颠", "英格兰", "苏格兰", "威尔士"],
  GE: ["乔治亚"],
  KR: ["南韩", "South Korea"],
  MY: ["大马"],
  NZ: ["纽西兰"],
  PG: ["巴新"],
  SZ: ["埃斯瓦蒂尼", "Eswatini"],
  US: ["USA", "America", "美利坚"],
};

export function getCountrySearchAliases(alpha2: string): readonly string[] {
  return COUNTRY_SEARCH_ALIASES[alpha2.toUpperCase()] ?? [];
}
