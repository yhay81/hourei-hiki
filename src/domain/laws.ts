export const LAW_TYPES = [
  "",
  "Constitution",
  "Act",
  "CabinetOrder",
  "ImperialOrder",
  "MinisterialOrdinance",
  "Rule",
  "Misc",
] as const;
export type LawType = (typeof LAW_TYPES)[number];
export type SearchMode = "title" | "text";

export type LawSearch = {
  mode: SearchMode;
  q: string;
  lawType: LawType;
};

type LawInfo = {
  law_type: string;
  law_id: string;
  law_num: string;
  promulgation_date: string;
};

type RevisionInfo = {
  law_revision_id: string;
  law_title: string;
  law_title_kana?: string | null;
  abbrev?: string | null;
  updated?: string | null;
  amendment_enforcement_date?: string | null;
  current_revision_status?: string | null;
  repeal_status?: string | null;
};

export type ApiLaw = {
  law_info: LawInfo;
  revision_info: RevisionInfo;
  current_revision_info?: RevisionInfo | null;
};

export type ApiSentence = { position?: string | null; text?: string | null };
export type ApiKeywordItem = ApiLaw & { sentences?: ApiSentence[] };
export type LawsApiResponse = {
  total_count?: number;
  count?: number;
  laws?: ApiLaw[];
};
export type KeywordApiResponse = {
  total_count?: number;
  sentence_count?: number;
  items?: ApiKeywordItem[];
};

export type PublicLaw = {
  id: string;
  lawType: string;
  lawNum: string;
  title: string;
  kana: string;
  abbrev: string;
  promulgationDate: string;
  updatedDate: string;
  enforcementDate: string;
  current: boolean;
  officialUrl: string;
  matches: { position: string; text: string }[];
};

export const normalizeText = (value: string, maximum = 80) =>
  value
    .normalize("NFKC")
    .trim()
    .replace(/[\s　]+/gu, " ")
    .slice(0, maximum);

export const normalizeSearch = (input: Record<string, unknown>): LawSearch => {
  const mode: SearchMode = input.mode === "text" ? "text" : "title";
  const q = typeof input.q === "string" ? normalizeText(input.q) : "";
  const requestedType = typeof input.lawType === "string" ? input.lawType : "";
  const lawType = LAW_TYPES.includes(requestedType as LawType) ? (requestedType as LawType) : "";
  return { mode, q, lawType };
};

export const validateSearch = (search: LawSearch) => (search.q.length < 2 ? "query_too_short" : "");

export const buildApiUrl = (search: LawSearch) => {
  const endpoint = search.mode === "text" ? "keyword" : "laws";
  const url = new URL(`https://laws.e-gov.go.jp/api/2/${endpoint}`);
  url.searchParams.set(search.mode === "text" ? "keyword" : "law_title", search.q);
  if (search.lawType) url.searchParams.set("law_type", search.lawType);
  url.searchParams.set("limit", "20");
  url.searchParams.set("response_format", "json");
  return url;
};

const decodeEntities = (value: string) =>
  value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");

export const cleanSnippet = (value: string, maximum = 360) => {
  const cleaned = normalizeText(
    decodeEntities(value.replace(/<\/?span(?:\s[^>]*)?>/giu, "")),
    maximum,
  );
  return cleaned;
};

const dateOnly = (value: string | null | undefined) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}/u.test(value) ? value.slice(0, 10) : "";

export const officialLawUrl = (lawId: string) =>
  /^[0-9A-Z]{8,32}$/u.test(lawId) ? `https://laws.e-gov.go.jp/law/${lawId}` : "";

export const publicLaw = (item: ApiLaw | ApiKeywordItem): PublicLaw | null => {
  const revision = item.current_revision_info ?? item.revision_info;
  const id = item.law_info?.law_id ?? "";
  const officialUrl = officialLawUrl(id);
  if (!officialUrl || !revision?.law_title || !item.law_info?.law_num) return null;
  const sentences = "sentences" in item && Array.isArray(item.sentences) ? item.sentences : [];
  return {
    id,
    lawType: item.law_info.law_type,
    lawNum: item.law_info.law_num,
    title: normalizeText(revision.law_title, 180),
    kana: normalizeText(revision.law_title_kana ?? "", 220),
    abbrev: normalizeText(revision.abbrev ?? "", 100),
    promulgationDate: dateOnly(item.law_info.promulgation_date),
    updatedDate: dateOnly(revision.updated),
    enforcementDate: dateOnly(revision.amendment_enforcement_date),
    current:
      revision.current_revision_status === "CurrentEnforced" &&
      !["Repeal", "Expire", "LossOfEffectiveness"].includes(revision.repeal_status ?? ""),
    officialUrl,
    matches: sentences
      .map((sentence) => ({
        position: normalizeText(sentence.position ?? "", 100),
        text: cleanSnippet(sentence.text ?? ""),
      }))
      .filter((sentence) => sentence.text)
      .slice(0, 3),
  };
};

export const transformApiResponse = (
  search: LawSearch,
  payload: LawsApiResponse | KeywordApiResponse,
) => {
  const items =
    search.mode === "text"
      ? (payload as KeywordApiResponse).items
      : (payload as LawsApiResponse).laws;
  const results = (items ?? [])
    .map((item) => publicLaw(item))
    .filter((item): item is PublicLaw => item !== null);
  return { total: Number(payload.total_count) || 0, results };
};
