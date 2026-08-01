import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("product surface", () => {
  const worker = read("src/worker.tsx");
  const domain = read("src/domain/laws.ts");
  const client = read("public/app.js");
  const css = read("public/styles.css");
  const migration = read("migrations/0001_telemetry.sql");
  const source = read("SOURCE.md");

  it("communicates through a law-library visual system without oversized type", () => {
    expect(worker).toContain('class="law-library"');
    expect(worker).toContain('class="reading-desk"');
    expect(worker).toContain('class="saved-drawer"');
    expect(client).toContain('card.className = "law-card"');
    expect(css.toLowerCase()).not.toContain("gradient");
    expect(css).not.toMatch(/h1\s*\{[^}]*font-size:\s*(?:[4-9]\d|[1-9]\d{2})px/su);
  });

  it("keeps search conditions and law identifiers out of telemetry and product URLs", () => {
    expect(worker).toContain('app.post("/api/search"');
    expect(worker).toContain('c.header("Cache-Control", "no-store")');
    expect(worker).not.toContain("search_query");
    expect(migration).not.toMatch(/query|law_id|law_type|email|phone|advertising/iu);
    expect(migration).toContain("CHECK(event_name IN");
    expect(client).not.toMatch(/history\.(?:pushState|replaceState)|location\.search\s*=/u);
  });

  it("serializes official API calls and waits from response completion", () => {
    expect(worker).toContain("blockConcurrencyWhile");
    expect(worker).toContain('storage.get<number>("last_upstream_finished_at")');
    expect(worker).toContain('storage.put("last_upstream_finished_at", Date.now())');
    expect(worker).toContain("1000 - (Date.now() - lastFinishedAt)");
    expect(worker).not.toContain("last_upstream_at");
  });

  it("returns only bounded text excerpts and validated official destinations", () => {
    expect(domain).toContain('url.searchParams.set("limit", "20")');
    expect(domain).toContain("cleanSnippet");
    expect(domain).toContain("https://laws.e-gov.go.jp/law/");
    expect(client).not.toContain("innerHTML");
    expect(worker).not.toContain("dangerouslySetInnerHTML");
  });

  it("states the official source and transformation terms", () => {
    expect(source).toContain("e-Gov法令検索");
    expect(source).toContain("公共データ利用規約");
    expect(source).toContain("加工内容");
    expect(worker).toContain("政府が作成した画面ではありません");
  });

  it("marks automated QA and uses local-only bookmarks without authentication", () => {
    expect(client).toContain("navigator.webdriver === true");
    expect(client).toContain("localStorage");
    expect(client).toContain("saved.slice(0, 80)");
    expect(`${worker}\n${client}`).not.toMatch(/better-auth|betterAuth/iu);
  });
});
