import { describe, expect, it } from "vitest";

import {
  buildApiUrl,
  cleanSnippet,
  normalizeSearch,
  normalizeText,
  officialLawUrl,
  publicLaw,
  transformApiResponse,
  validateSearch,
  type ApiKeywordItem,
  type ApiLaw,
} from "../src/domain/laws";

const law = (overrides: Partial<ApiLaw> = {}): ApiLaw => ({
  law_info: {
    law_type: "Act",
    law_id: "415AC0000000057",
    law_num: "平成十五年法律第五十七号",
    promulgation_date: "2003-05-30",
  },
  revision_info: {
    law_revision_id: "415AC0000000057_20250601_504AC0000000068",
    law_title: "個人情報の保護に関する法律",
    law_title_kana: "こじんじょうほうのほごにかんするほうりつ",
    abbrev: "個人情報保護法",
    updated: "2026-07-24T15:06:36+09:00",
    amendment_enforcement_date: "2026-07-17",
    current_revision_status: "CurrentEnforced",
    repeal_status: "None",
  },
  ...overrides,
});

describe("law search domain", () => {
  it("normalizes Japanese text, mode, and allowlisted law types", () => {
    expect(normalizeText("  個人情報　 保護法  ")).toBe("個人情報 保護法");
    expect(normalizeSearch({ mode: "text", q: " 育児休業 ", lawType: "Act" })).toEqual({
      mode: "text",
      q: "育児休業",
      lawType: "Act",
    });
    expect(normalizeSearch({ mode: "other", q: "民法", lawType: "Treaty" })).toEqual({
      mode: "title",
      q: "民法",
      lawType: "",
    });
  });

  it("requires a useful search phrase", () => {
    expect(validateSearch(normalizeSearch({ q: "法" }))).toBe("query_too_short");
    expect(validateSearch(normalizeSearch({ q: "民法" }))).toBe("");
  });

  it("builds bounded title and text requests to the official API", () => {
    const title = buildApiUrl(normalizeSearch({ mode: "title", q: "個人情報保護法" }));
    expect(title.origin).toBe("https://laws.e-gov.go.jp");
    expect(title.pathname).toBe("/api/2/laws");
    expect(title.searchParams.get("law_title")).toBe("個人情報保護法");
    expect(title.searchParams.get("limit")).toBe("20");

    const text = buildApiUrl(normalizeSearch({ mode: "text", q: "育児休業", lawType: "Act" }));
    expect(text.pathname).toBe("/api/2/keyword");
    expect(text.searchParams.get("keyword")).toBe("育児休業");
    expect(text.searchParams.get("law_type")).toBe("Act");
    expect(text.searchParams.get("response_format")).toBe("json");
  });

  it("removes API emphasis markup and bounds snippets", () => {
    expect(cleanSnippet("第三者へ<span>保有個人データ</span>&amp;記録を提供する")).toBe(
      "第三者へ保有個人データ&記録を提供する",
    );
    expect(cleanSnippet("条".repeat(500))).toHaveLength(360);
  });

  it("constructs only validated official law destinations", () => {
    expect(officialLawUrl("415AC0000000057")).toBe("https://laws.e-gov.go.jp/law/415AC0000000057");
    expect(officialLawUrl("../../example")).toBe("");
    expect(officialLawUrl("415ac0000000057")).toBe("");
  });

  it("publishes current metadata without the source object", () => {
    const result = publicLaw(law());
    expect(result).toMatchObject({
      id: "415AC0000000057",
      title: "個人情報の保護に関する法律",
      abbrev: "個人情報保護法",
      updatedDate: "2026-07-24",
      enforcementDate: "2026-07-17",
      current: true,
    });
    expect(result).not.toHaveProperty("law_info");
    expect(publicLaw(law({ law_info: { ...law().law_info, law_id: "bad/id" } }))).toBeNull();
  });

  it("transforms keyword hits into at most three short text matches", () => {
    const item: ApiKeywordItem = {
      ...law(),
      sentences: [
        { position: "mainprovision", text: "一つ目の<span>育児休業</span>" },
        { position: "mainprovision", text: "二つ目" },
        { position: "mainprovision", text: "三つ目" },
        { position: "mainprovision", text: "四つ目" },
      ],
    };
    const result = transformApiResponse(normalizeSearch({ mode: "text", q: "育児休業" }), {
      total_count: 42,
      sentence_count: 4,
      items: [item],
    });
    expect(result.total).toBe(42);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.matches).toHaveLength(3);
    expect(result.results[0]?.matches[0]?.text).toBe("一つ目の育児休業");
  });
});
