import { describe, expect, it } from "vitest";
import { keywordTerms, rankChunksByKeywords } from "./visa-knowledge-keyword-rank.js";

const chunk = (title: string, content: string) => ({ title, content });

describe("rankChunksByKeywords", () => {
  const chunks = [
    chunk("DS-160 glossary", "MRV fee, SEVIS and 221(g) explained."),
    chunk("Visa appointment", "Book an interview appointment at the consulate after paying the fee."),
    chunk("Photo requirements", "The photo must be 5x5 cm with a white background."),
    chunk("中国护照美国短期旅游签证建议", "准备护照、照片、在职证明和资金证明等材料。"),
  ];

  it("puts the chunk about the asked topic first for an English question", () => {
    expect(rankChunksByKeywords("What size should my photo be?", chunks, 2)[0].title)
      .toBe("Photo requirements");
  });

  it("matches a Chinese question to English content through mapped terms", () => {
    expect(rankChunksByKeywords("面签要怎么预约？", chunks, 1)[0].title).toBe("Visa appointment");
  });

  it("matches a Chinese question to Chinese content by character pairs", () => {
    expect(rankChunksByKeywords("需要准备哪些在职证明", chunks, 1)[0].title)
      .toBe("中国护照美国短期旅游签证建议");
  });

  it("keeps the original order when nothing in the question matches", () => {
    expect(rankChunksByKeywords("hello", chunks, 2)).toEqual(chunks.slice(0, 2));
  });

  it("never returns more than the limit", () => {
    expect(rankChunksByKeywords("fee photo interview", chunks, 3)).toHaveLength(3);
  });
});

describe("keywordTerms", () => {
  it("drops short and common English words and splits Chinese into pairs", () => {
    expect(keywordTerms("How do I pay the fee? 签证费用")).toEqual(["pay", "fee", "签证", "证费", "费用"]);
  });
});

describe("rankChunksByKeywords duplicates", () => {
  it("returns one copy of a chunk stored twice", () => {
    const repeated = { title: "Fees", content: "The MRV fee is 185 USD." };
    const other = { title: "Photo", content: "Photo rules." };
    expect(rankChunksByKeywords("fee", [repeated, { ...repeated }, other], 3)).toEqual([repeated, other]);
  });
});
