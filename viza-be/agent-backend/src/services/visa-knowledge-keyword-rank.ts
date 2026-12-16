/**
 * Keyword ranking for knowledge retrieval when no query embedding is
 * available. Knowledge chunks mix Chinese and English, so a question is
 * matched by English words, Chinese character pairs, and a short list of
 * Chinese visa terms mapped to their English wording. Terms that appear in
 * few candidate chunks weigh more than terms that appear in most of them.
 */

const ENGLISH_STOPWORDS = new Set([
  "the", "and", "for", "are", "you", "your", "with", "what", "how", "does", "can",
  "this", "that", "have", "need", "visa", "from", "will", "not", "any", "all",
  "into", "about", "which", "when", "there", "they", "their", "should", "would",
]);

// Chinese visa terms and the English words knowledge chunks use for them.
const CHINESE_TERM_EXPANSIONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["材料", ["documents", "document", "supporting"]],
  ["文件", ["documents", "document"]],
  ["费用", ["fee", "fees", "cost"]],
  ["多少钱", ["fee", "fees", "cost"]],
  ["多久", ["processing", "time", "days"]],
  ["时间", ["processing", "time"]],
  ["面签", ["interview"]],
  ["面试", ["interview"]],
  ["照片", ["photo", "photograph"]],
  ["护照", ["passport"]],
  ["有效期", ["validity", "valid", "expiry"]],
  ["停留", ["stay", "duration"]],
  ["入境", ["entry", "arrival"]],
  ["免签", ["exemption", "visa-free", "waiver"]],
  ["电子签", ["evisa", "e-visa", "electronic"]],
  ["预约", ["appointment"]],
  ["领馆", ["consulate", "embassy"]],
  ["使馆", ["embassy", "consulate"]],
  ["保险", ["insurance"]],
  ["行程", ["itinerary"]],
  ["住宿", ["accommodation", "hotel"]],
  ["酒店", ["hotel", "accommodation"]],
  ["银行", ["bank", "financial"]],
  ["资金", ["funds", "financial"]],
  ["工作", ["employment", "occupation", "work"]],
  ["学生", ["student"]],
  ["拒签", ["refusal", "refused", "denied"]],
  ["续签", ["renewal", "extension"]],
  ["延期", ["extension"]],
  ["表格", ["form"]],
];


export function keywordTerms(text: string): string[] {
  const lower = text.toLocaleLowerCase();
  const terms = new Set<string>();
  for (const word of lower.match(/[a-z0-9][a-z0-9-]{2,}/g) ?? []) {
    if (!ENGLISH_STOPWORDS.has(word)) terms.add(word);
  }
  for (const run of lower.match(/[㐀-鿿]+/gu) ?? []) {
    const chars = [...run];
    for (let index = 0; index + 1 < chars.length; index += 1) {
      terms.add(chars[index] + chars[index + 1]);
    }
  }
  return [...terms];
}

function queryTerms(query: string): string[] {
  const terms = new Set(keywordTerms(query));
  for (const [chinese, english] of CHINESE_TERM_EXPANSIONS) {
    if (query.includes(chinese)) english.forEach((word) => terms.add(word));
  }
  return [...terms];
}

export interface KeywordRankable {
  content: string;
  title: string | null;
}

/**
 * Returns up to `limit` chunks ordered by keyword relevance to `query`.
 * Chunks with no matching term keep their original order after the matches,
 * so a question with no usable terms behaves like the plain filtered list.
 */
export function rankChunksByKeywords<T extends KeywordRankable>(
  query: string,
  chunks: readonly T[],
  limit: number,
): T[] {
  // The knowledge base holds some chunks more than once; one copy is enough.
  const seen = new Set<string>();
  const unique = chunks.filter((chunk) => {
    const key = chunk.content.trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const terms = queryTerms(query);
  if (terms.length === 0 || unique.length <= 1) return unique.slice(0, limit);

  const texts = unique.map((chunk) => `${chunk.title ?? ""}\n${chunk.content}`.toLocaleLowerCase());
  // The document title and the chunk's own heading say what the chunk is about.
  const headings = unique.map((chunk) => (
    `${chunk.title ?? ""}\n${chunk.content.trimStart().split("\n", 1)[0]}`
  ).toLocaleLowerCase());
  const weights = new Map<string, number>();
  for (const term of terms) {
    const containing = texts.filter((text) => text.includes(term)).length;
    if (containing === 0) continue;
    weights.set(term, Math.log((unique.length + 1) / containing));
  }
  if (weights.size === 0) return unique.slice(0, limit);

  const scored = unique.map((chunk, index) => {
    let score = 0;
    for (const [term, weight] of weights) {
      if (!texts[index].includes(term)) continue;
      score += headings[index].includes(term) ? weight * 2 : weight;
    }
    // Chinese pairs match more easily than English words; keep long chunks
    // from winning only by being long.
    const lengthPenalty = 1 + Math.log10(1 + texts[index].length / 2000);
    return { chunk, index, score: score / lengthPenalty };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.chunk);
}
