import { Hono } from "hono";
import type { Context } from "hono";
import { requestId } from "hono/request-id";

import {
  buildApiUrl,
  normalizeSearch,
  transformApiResponse,
  validateSearch,
  type KeywordApiResponse,
  type LawsApiResponse,
  type PublicLaw,
} from "./domain/laws";

export type Bindings = {
  ASSETS: Fetcher;
  DB: D1Database;
  EGOV_GATE: DurableObjectNamespace;
};
type Variables = { requestId: string };
type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
type SearchResult = { total: number; results: PublicLaw[] };

class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 403 | 413 | 415 | 502 | 503,
  ) {
    super(code);
  }
}

const canonicalOrigin = "https://hourei-hiki.yhay81.com";
const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const telemetryNames = new Set([
  "visited",
  "searched",
  "no_result",
  "official_opened",
  "citation_copied",
  "saved",
  "returned",
]);
const nowSeconds = () => Math.floor(Date.now() / 1000);
const lawTypeLabels = {
  Constitution: "憲法",
  Act: "法律",
  CabinetOrder: "政令",
  ImperialOrder: "勅令",
  MinisterialOrdinance: "府省令",
  Rule: "規則",
  Misc: "その他",
} as const;

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const enforceSameOrigin = (c: AppContext) => {
  const fetchSite = c.req.header("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") throw new ApiError("cross_site_request", 403);
  const origin = c.req.header("origin");
  if (origin && origin !== new URL(c.req.url).origin) throw new ApiError("cross_site_request", 403);
};

const parseJson = async (c: AppContext, maximumBytes = 1024) => {
  if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    throw new ApiError("unsupported_media_type", 415);
  }
  const raw = await c.req.text();
  if (new TextEncoder().encode(raw).byteLength > maximumBytes)
    throw new ApiError("payload_too_large", 413);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ApiError("invalid_json", 400);
  }
};

const objectPayload = (payload: unknown) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ApiError("invalid_request", 400);
  }
  return payload as Record<string, unknown>;
};

const recordEvent = async (c: AppContext, name: string) => {
  const session = (c.req.header("x-hourei-session") ?? "").toLowerCase();
  if (!sessionPattern.test(session)) return;
  await c.env.DB.prepare(
    "INSERT INTO product_events (session_hash,event_name,is_qa,created_at) VALUES (?,?,?,?)",
  )
    .bind(await sha256(session), name, c.req.header("x-hourei-qa") === "1" ? 1 : 0, nowSeconds())
    .run();
};

const Layout = ({
  canonical,
  children,
  description,
  noindex = false,
  title,
}: {
  canonical: string;
  children: unknown;
  description: string;
  noindex?: boolean;
  title: string;
}) => (
  <html lang="ja">
    <head>
      <meta charset="utf-8" />
      <meta content="width=device-width,initial-scale=1" name="viewport" />
      <title>{title}</title>
      <meta content={description} name="description" />
      {noindex ? <meta content="noindex,nofollow" name="robots" /> : null}
      <link href={canonical} rel="canonical" />
      <meta content="website" property="og:type" />
      <meta content="法令引き" property="og:site_name" />
      <meta content={title} property="og:title" />
      <meta content={description} property="og:description" />
      <meta content={canonical} property="og:url" />
      <meta content={`${canonicalOrigin}/og.svg`} property="og:image" />
      <meta content="summary_large_image" name="twitter:card" />
      <meta content="#243d36" name="theme-color" />
      <link href="/favicon.svg" rel="icon" type="image/svg+xml" />
      <link href="/manifest.webmanifest" rel="manifest" />
      <link href="/styles.css" rel="stylesheet" />
      <script defer src="/app.js" />
    </head>
    <body>
      <a class="skip-link" href="#main">
        本文へ
      </a>
      <header class="site-header">
        <a aria-label="法令引き ホーム" class="wordmark" href="/">
          <span aria-hidden="true" class="mini-books">
            <i />
            <i />
            <i />
          </span>
          <span>法令引き</span>
        </a>
        <nav aria-label="案内">
          <a href="/guide">使い方</a>
          <a href="/source">出典</a>
          <a href="/privacy">保存</a>
        </nav>
      </header>
      {children}
      <footer class="site-footer">
        <span>出典：e-Gov法令検索（デジタル庁）</span>
        <a href="https://laws.e-gov.go.jp/" rel="noopener noreferrer">
          公式法令検索
        </a>
      </footer>
    </body>
  </html>
);

const LawLibrary = () => (
  <div aria-hidden="true" class="law-library">
    <div class="book-row back-row">
      <span class="law-book book-a">
        <i>憲</i>
      </span>
      <span class="law-book book-b">
        <i>法</i>
      </span>
      <span class="law-book book-c">
        <i>令</i>
      </span>
      <span class="law-book book-d">
        <i>規</i>
      </span>
      <span class="law-book book-e">
        <i>則</i>
      </span>
    </div>
    <div class="reading-desk">
      <span class="desk-page left-page" />
      <span class="desk-page right-page" />
      <span class="page-line line-one" />
      <span class="page-line line-two" />
      <span class="page-tab">現行</span>
    </div>
  </div>
);

const SearchForm = () => (
  <form class="search-form" id="search-form" novalidate>
    <fieldset class="mode-tabs">
      <legend>探す場所</legend>
      <label>
        <input checked name="mode" type="radio" value="title" />
        <span>法令名・略称</span>
      </label>
      <label>
        <input name="mode" type="radio" value="text" />
        <span>本文のことば</span>
      </label>
    </fieldset>
    <div class="query-line">
      <label for="query">探したい法令名やことば</label>
      <div class="query-slot">
        <span aria-hidden="true" class="search-mark">
          条
        </span>
        <input
          autocomplete="off"
          id="query"
          maxlength={80}
          name="q"
          placeholder="個人情報保護法"
          required
          type="search"
        />
        <button type="submit">法令を引く</button>
      </div>
    </div>
    <div class="filter-line">
      <label for="law-type">法令種別</label>
      <select id="law-type" name="lawType">
        <option value="">すべて</option>
        {Object.entries(lawTypeLabels).map(([type, label]) => (
          <option value={type}>{label}</option>
        ))}
      </select>
      <div class="examples" aria-label="検索例">
        <button data-example="個人情報保護法" data-mode="title" type="button">
          個人情報保護法
        </button>
        <button data-example="育児休業" data-mode="text" type="button">
          育児休業
        </button>
        <button data-example="安全配慮義務" data-mode="text" type="button">
          安全配慮義務
        </button>
      </div>
    </div>
    <p class="search-status" id="search-status" role="status">
      法令名は略称や読みでも探せます
    </p>
  </form>
);

const SavedDrawer = () => (
  <aside class="saved-drawer" aria-labelledby="saved-heading">
    <div class="drawer-handle" />
    <header>
      <div>
        <p>この端末だけ</p>
        <h2 id="saved-heading">法令しおり</h2>
      </div>
      <strong id="saved-count">0</strong>
    </header>
    <div class="saved-stack" id="saved-stack">
      <p class="empty-saved">残した法令は、ここに索引札として並びます。</p>
    </div>
    <button class="clear-button" hidden id="clear-saved" type="button">
      しおりを空にする
    </button>
  </aside>
);

const HomePage = () => (
  <Layout
    canonical={`${canonicalOrigin}/`}
    description="e-Govの現行法令を法令名・略称・読み・本文のことばから探し、公式原文と引用情報へ進めます。登録不要。"
    title="法令引き | 現行法令をことばから引く"
  >
    <main class="home" id="main">
      <section class="search-library" aria-labelledby="product-title">
        <div class="product-heading">
          <p class="eyebrow">e-Gov 現行法令</p>
          <h1 id="product-title">法令を、名前とことばから。</h1>
          <p>略称でも本文の一節でも、該当箇所から公式原文へ。</p>
        </div>
        <LawLibrary />
        <SearchForm />
      </section>
      <div class="source-ribbon">
        <span>現行法令</span>
        <span>公式API</span>
        <span>登録なし</span>
        <a href="/source">収録と出典</a>
      </div>
      <div class="work-area">
        <section class="results" aria-labelledby="results-heading">
          <div class="section-heading">
            <div>
              <p>検索結果</p>
              <h2 id="results-heading">法令札</h2>
            </div>
            <span id="result-count">未検索</span>
          </div>
          <div class="result-list" id="results">
            <div class="empty-result">
              <span class="empty-seal">法</span>
              <div>
                <h3>検索すると、法令札が並びます</h3>
                <p>名称・番号・更新日・短い該当箇所を見て、公式本文へ進めます。</p>
              </div>
            </div>
          </div>
        </section>
        <SavedDrawer />
      </div>
      <p class="official-note">
        法的な判断や要約は行いません。現在の内容と適用は、必ず公式本文で確認してください。
      </p>
    </main>
  </Layout>
);

const GuidePage = () => (
  <Layout
    canonical={`${canonicalOrigin}/guide`}
    description="法令引きで法令名と本文のことばから現行法令を探す方法。"
    title="使い方 | 法令引き"
  >
    <main class="content-page" id="main">
      <header class="content-heading">
        <span class="page-index">引</span>
        <div>
          <p>使い方</p>
          <h1>一枚の法令札から公式本文へ</h1>
        </div>
      </header>
      <div class="instruction-grid">
        <section>
          <b>一</b>
          <h2>探す場所を選ぶ</h2>
          <p>法令名・略称・読み、または本文に含まれることばを選びます。</p>
        </section>
        <section>
          <b>二</b>
          <h2>法令札を読む</h2>
          <p>法令番号、公布日、更新日、施行日と短い該当箇所を確認します。</p>
        </section>
        <section>
          <b>三</b>
          <h2>公式本文で確かめる</h2>
          <p>適用時点、附則、改正履歴を含む正確な内容はe-Govの原文で確認します。</p>
        </section>
      </div>
      <a class="page-cta" href="/">
        法令を引く
      </a>
    </main>
  </Layout>
);

const SourcePage = () => (
  <Layout
    canonical={`${canonicalOrigin}/source`}
    description="法令引きが利用するe-Gov法令API、表示範囲、出典と加工の説明。"
    title="出典と収録 | 法令引き"
  >
    <main class="content-page" id="main">
      <header class="content-heading">
        <span class="page-index">典</span>
        <div>
          <p>出典と収録</p>
          <h1>公式データを短い索引札に</h1>
        </div>
      </header>
      <div class="source-grid">
        <section class="source-ledger">
          <h2>出典</h2>
          <p>
            出典：
            <a href="https://laws.e-gov.go.jp/" rel="noopener noreferrer">
              e-Gov法令検索
            </a>
            （デジタル庁）
          </p>
          <p>
            <a href="https://laws.e-gov.go.jp/api/2/swagger-ui" rel="noopener noreferrer">
              法令API Version 2
            </a>
            の法令一覧取得APIとキーワード検索APIを利用します。
          </p>
        </section>
        <section class="source-ledger">
          <h2>表示の加工</h2>
          <p>
            APIの法令名、番号、日付、本文検索の該当箇所を選択・整形し、最大20件の索引として当サービスが表示します。政府が作成した画面ではありません。
          </p>
          <p>
            コンテンツ利用は
            <a href="https://www.e-gov.go.jp/terms" rel="noopener noreferrer">
              e-Gov利用規約
            </a>
            と公共データ利用規約に従います。
          </p>
        </section>
        <section class="source-ledger">
          <h2>更新と確認</h2>
          <p>
            検索時点のAPI応答を表示し、永続的な法令本文データベースは作りません。同条件は負荷を抑えるため実行中メモリで10分だけ再利用します。
          </p>
          <p>施行予定、経過措置、廃止、時点指定は公式本文と改正履歴で確認してください。</p>
        </section>
      </div>
    </main>
  </Layout>
);

const PrivacyPage = () => (
  <Layout
    canonical={`${canonicalOrigin}/privacy`}
    description="法令引きの検索条件、法令しおり、匿名利用計測の保存範囲。"
    title="保存とプライバシー | 法令引き"
  >
    <main class="content-page" id="main">
      <header class="content-heading">
        <span class="page-index">守</span>
        <div>
          <p>保存</p>
          <h1>検索条件は残さない</h1>
        </div>
      </header>
      <div class="privacy-grid">
        <section>
          <h2>検索</h2>
          <p>
            法令名、本文のことば、種別は当サービスのURL、D1、利用計測へ保存しません。検索のためe-Gov法令APIへ送られます。
          </p>
        </section>
        <section>
          <h2>法令しおり</h2>
          <p>
            保存した法令札は、このブラウザのlocalStorageだけに最大80件残ります。アカウントやCookieは使いません。
          </p>
        </section>
        <section>
          <h2>利用計測</h2>
          <p>
            ランダム端末IDのハッシュ、許可済み操作名、QA判定、時刻だけを35日保持します。検索語、法令ID、保存内容の列はありません。
          </p>
        </section>
      </div>
    </main>
  </Layout>
);

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
app.use("*", requestId());
app.use("*", async (c, next) => {
  await next();
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; base-uri 'none'; connect-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self'",
  );
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  c.header("Cross-Origin-Resource-Policy", "same-origin");
  c.header("Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("X-Request-Id", c.get("requestId"));
});

app.get("/", (c) => {
  c.header("Cache-Control", "public,max-age=60,s-maxage=300");
  return c.html(<HomePage />);
});
app.get("/guide", (c) => c.html(<GuidePage />));
app.get("/source", (c) => c.html(<SourcePage />));
app.get("/privacy", (c) => c.html(<PrivacyPage />));

app.post("/api/search", async (c) => {
  enforceSameOrigin(c);
  const search = normalizeSearch(objectPayload(await parseJson(c)));
  const validationError = validateSearch(search);
  if (validationError) throw new ApiError(validationError, 400);
  const id = c.env.EGOV_GATE.idFromName("official-api");
  const response = await c.env.EGOV_GATE.get(id).fetch("https://gate.internal/search", {
    body: JSON.stringify(search),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  if (!response.ok)
    throw new ApiError("official_api_unavailable", response.status === 503 ? 503 : 502);
  const result = await response.json<SearchResult>();
  await recordEvent(c, result.results.length ? "searched" : "no_result");
  c.header("Cache-Control", "no-store");
  return c.json(result);
});

app.post("/api/telemetry", async (c) => {
  enforceSameOrigin(c);
  const payload = objectPayload(await parseJson(c, 256));
  const name = typeof payload.name === "string" ? payload.name : "";
  if (!telemetryNames.has(name)) throw new ApiError("invalid_event", 400);
  await recordEvent(c, name);
  return c.body(null, 202);
});

app.get("/health", async (c) => {
  const database = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
  return c.json({
    api: "https://laws.e-gov.go.jp/api/2/",
    ok: database?.ok === 1,
    service: "hourei-hiki",
  });
});

app.get("/sitemap.xml", (c) => {
  const paths = ["/", "/guide", "/source", "/privacy"];
  const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${canonicalOrigin}${path}</loc></url>`).join("")}</urlset>`;
  c.header("Cache-Control", "public,max-age=3600,s-maxage=86400");
  c.header("Content-Type", "application/xml; charset=utf-8");
  return c.body(xml);
});

app.notFound((c) => {
  c.status(404);
  return c.html(
    <Layout
      canonical={`${canonicalOrigin}/404`}
      description="指定されたページは見つかりません。"
      noindex
      title="ページが見つかりません | 法令引き"
    >
      <main class="not-found" id="main">
        <span>404</span>
        <h1>索引にないページです</h1>
        <p>検索席へ戻って、法令名やことばから探してください。</p>
        <a href="/">法令を引く</a>
      </main>
    </Layout>,
  );
});

app.onError((error, c) => {
  if (error instanceof ApiError)
    return c.json({ error: error.code, requestId: c.get("requestId") }, error.status);
  console.error(
    "request_failed",
    c.get("requestId"),
    error instanceof Error ? error.message : "unknown",
  );
  return c.json({ error: "internal_error", requestId: c.get("requestId") }, 500);
});

export const scheduled = async (_event: ScheduledEvent, env: Bindings, _ctx: ExecutionContext) => {
  await env.DB.prepare("DELETE FROM product_events WHERE created_at < ?")
    .bind(nowSeconds() - 35 * 86400)
    .run();
};

type MemoryEntry = { expiresAt: number; result: SearchResult };

export class EgovGate {
  private readonly cache = new Map<string, MemoryEntry>();
  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request) {
    if (request.method !== "POST") return new Response("method_not_allowed", { status: 405 });
    return this.state.blockConcurrencyWhile(async () => {
      const payload = (await request.json()) as Record<string, unknown>;
      const search = normalizeSearch(payload);
      if (validateSearch(search))
        return Response.json({ error: "invalid_search" }, { status: 400 });
      const key = await sha256(JSON.stringify(search));
      const cached = this.cache.get(key);
      if (cached && cached.expiresAt > Date.now()) return Response.json(cached.result);
      if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value ?? "");

      const lastFinishedAt =
        (await this.state.storage.get<number>("last_upstream_finished_at")) ?? 0;
      const waitMilliseconds = Math.max(0, 1000 - (Date.now() - lastFinishedAt));
      if (waitMilliseconds) await new Promise((resolve) => setTimeout(resolve, waitMilliseconds));

      let data: LawsApiResponse | KeywordApiResponse;
      try {
        const upstream = await fetch(buildApiUrl(search), {
          headers: {
            Accept: "application/json",
            "User-Agent": "HoureiHiki/1.0 (+https://github.com/yhay81/hourei-hiki)",
          },
        });
        if (!upstream.ok) return Response.json({ error: "upstream_failed" }, { status: 503 });
        data = (await upstream.json()) as LawsApiResponse | KeywordApiResponse;
      } catch {
        return Response.json({ error: "upstream_failed" }, { status: 503 });
      } finally {
        await this.state.storage.put("last_upstream_finished_at", Date.now());
      }

      const result = transformApiResponse(search, data);
      this.cache.set(key, { expiresAt: Date.now() + 10 * 60 * 1000, result });
      return Response.json(result);
    });
  }
}

export { app };
export default { fetch: app.fetch, scheduled };
