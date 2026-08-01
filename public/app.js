(() => {
  "use strict";

  const sessionKey = "hourei-hiki-session-v1";
  const savedKey = "hourei-hiki-saved-v1";
  const seenKey = "hourei-hiki-seen-v1";
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
  const isQa =
    new URLSearchParams(location.search).get("qa") === "1" ||
    location.hostname === "localhost" ||
    navigator.webdriver === true;

  const readJson = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
    } catch {
      return fallback;
    }
  };
  const oldSession = localStorage.getItem(sessionKey) ?? "";
  const session = uuidPattern.test(oldSession) ? oldSession : crypto.randomUUID();
  localStorage.setItem(sessionKey, session);
  const headers = () => ({
    "Content-Type": "application/json",
    "X-Hourei-QA": isQa ? "1" : "0",
    "X-Hourei-Session": session,
  });
  const emit = (name) => {
    fetch("/api/telemetry", {
      body: JSON.stringify({ name }),
      headers: headers(),
      keepalive: true,
      method: "POST",
    }).catch(() => undefined);
  };
  const previousVisit = Number(localStorage.getItem(seenKey) ?? 0);
  emit("visited");
  if (previousVisit && Date.now() - previousVisit > 8 * 60 * 60 * 1000) emit("returned");
  localStorage.setItem(seenKey, String(Date.now()));

  const typeLabels = {
    Constitution: "憲法",
    Act: "法律",
    CabinetOrder: "政令",
    ImperialOrder: "勅令",
    MinisterialOrdinance: "府省令",
    Rule: "規則",
    Misc: "その他",
  };

  const button = (label, className, action) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    if (className) element.className = className;
    element.addEventListener("click", action);
    return element;
  };

  const copy = async (value, target) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    const old = target.textContent;
    target.textContent = "コピーしました";
    target.classList.add("is-done");
    setTimeout(() => {
      target.textContent = old;
      target.classList.remove("is-done");
    }, 1400);
    emit("citation_copied");
  };

  const validSaved = () => {
    const items = readJson(savedKey, []);
    if (!Array.isArray(items)) return [];
    return items
      .filter(
        (item) =>
          item &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.officialUrl === "string" &&
          item.officialUrl.startsWith("https://laws.e-gov.go.jp/law/"),
      )
      .slice(0, 80);
  };
  let saved = validSaved();
  const persistSaved = () => localStorage.setItem(savedKey, JSON.stringify(saved.slice(0, 80)));
  const savedStack = document.querySelector("#saved-stack");
  const savedCount = document.querySelector("#saved-count");
  const clearSaved = document.querySelector("#clear-saved");

  const citation = (item) =>
    `${item.title}（${item.lawNum}）e-Gov法令検索 ${item.officialUrl}（${new Date().toLocaleDateString("ja-JP")}閲覧）`;

  const renderSaved = () => {
    if (!savedStack || !savedCount || !clearSaved) return;
    savedStack.replaceChildren();
    savedCount.textContent = String(saved.length);
    clearSaved.hidden = saved.length === 0;
    if (!saved.length) {
      const empty = document.createElement("p");
      empty.className = "empty-saved";
      empty.textContent = "残した法令は、ここに索引札として並びます。";
      savedStack.append(empty);
      return;
    }
    saved.forEach((item, index) => {
      const card = document.createElement("article");
      card.className = "saved-slip";
      const type = document.createElement("span");
      type.textContent = typeLabels[item.lawType] ?? "法令";
      const title = document.createElement("a");
      title.href = item.officialUrl;
      title.rel = "noopener noreferrer";
      title.target = "_blank";
      title.textContent = item.title;
      title.addEventListener("click", () => emit("official_opened"));
      const number = document.createElement("small");
      number.textContent = item.lawNum;
      const remove = button("外す", "remove-saved", () => {
        saved.splice(index, 1);
        persistSaved();
        renderSaved();
        updateSaveButtons();
      });
      card.append(type, title, number, remove);
      savedStack.append(card);
    });
  };

  const updateSaveButtons = () => {
    document.querySelectorAll("[data-save-law]").forEach((itemButton) => {
      const active = saved.some((item) => item.id === itemButton.dataset.saveLaw);
      itemButton.textContent = active ? "しおり済み" : "法令しおりへ";
      itemButton.classList.toggle("is-saved", active);
      itemButton.setAttribute("aria-pressed", String(active));
    });
  };

  const saveLaw = (item) => {
    const existing = saved.findIndex((savedItem) => savedItem.id === item.id);
    if (existing >= 0) saved.splice(existing, 1);
    else {
      saved.unshift(item);
      saved = saved.slice(0, 80);
      emit("saved");
    }
    persistSaved();
    renderSaved();
    updateSaveButtons();
  };

  clearSaved?.addEventListener("click", () => {
    saved = [];
    persistSaved();
    renderSaved();
    updateSaveButtons();
  });
  renderSaved();

  const form = document.querySelector("#search-form");
  const query = document.querySelector("#query");
  const lawType = document.querySelector("#law-type");
  const results = document.querySelector("#results");
  const status = document.querySelector("#search-status");
  const count = document.querySelector("#result-count");
  const modeInputs = [...document.querySelectorAll('input[name="mode"]')];
  const selectedMode = () => modeInputs.find((input) => input.checked)?.value ?? "title";

  const updatePlaceholder = () => {
    query.placeholder = selectedMode() === "text" ? "育児休業" : "個人情報保護法";
    status.textContent =
      selectedMode() === "text"
        ? "本文に含まれることばを探します"
        : "法令名は略称や読みでも探せます";
  };
  modeInputs.forEach((input) => input.addEventListener("change", updatePlaceholder));

  const resultCard = (item) => {
    const card = document.createElement("article");
    card.className = "law-card";
    const index = document.createElement("span");
    index.className = "law-index";
    index.textContent = typeLabels[item.lawType] ?? "法令";
    const head = document.createElement("div");
    head.className = "law-head";
    const state = document.createElement("span");
    state.className = item.current ? "law-state is-current" : "law-state";
    state.textContent = item.current ? "現行" : "要確認";
    const date = document.createElement("span");
    date.textContent = item.updatedDate
      ? `更新 ${item.updatedDate.replaceAll("-", ".")}`
      : "更新日未表示";
    head.append(state, date);
    const title = document.createElement("h3");
    title.textContent = item.title;
    const aliases = document.createElement("p");
    aliases.className = "law-aliases";
    aliases.textContent = [item.abbrev, item.kana].filter(Boolean).join("　");
    const number = document.createElement("p");
    number.className = "law-number";
    number.textContent = item.lawNum;
    const dates = document.createElement("dl");
    dates.className = "law-dates";
    if (item.promulgationDate) {
      const term = document.createElement("dt");
      term.textContent = "公布";
      const value = document.createElement("dd");
      value.textContent = item.promulgationDate;
      dates.append(term, value);
    }
    if (item.enforcementDate) {
      const term = document.createElement("dt");
      term.textContent = "現行版施行";
      const value = document.createElement("dd");
      value.textContent = item.enforcementDate;
      dates.append(term, value);
    }
    const matches = document.createElement("div");
    matches.className = "law-matches";
    item.matches.forEach((match) => {
      const quote = document.createElement("blockquote");
      quote.textContent = match.text;
      matches.append(quote);
    });
    const actions = document.createElement("div");
    actions.className = "law-actions";
    const official = document.createElement("a");
    official.href = item.officialUrl;
    official.rel = "noopener noreferrer";
    official.target = "_blank";
    official.textContent = "公式本文を読む";
    official.addEventListener("click", () => emit("official_opened"));
    const copyButton = button("引用情報をコピー", "", (event) =>
      copy(citation(item), event.currentTarget),
    );
    const saveButton = button("法令しおりへ", "", () => saveLaw(item));
    saveButton.dataset.saveLaw = item.id;
    actions.append(official, copyButton, saveButton);
    card.append(index, head, title);
    if (aliases.textContent) card.append(aliases);
    card.append(number, dates);
    if (item.matches.length) card.append(matches);
    card.append(actions);
    return card;
  };

  const renderResults = (payload) => {
    results.replaceChildren();
    if (!payload.results.length) {
      const empty = document.createElement("div");
      empty.className = "no-result";
      const seal = document.createElement("span");
      seal.textContent = "法";
      const box = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = "該当する法令を引けませんでした";
      const note = document.createElement("p");
      note.textContent = "略称にする、本文検索へ切り替える、法令種別を外す方法も試せます。";
      box.append(title, note);
      empty.append(seal, box);
      results.append(empty);
      count.textContent = "0件";
      return;
    }
    payload.results.forEach((item) => results.append(resultCard(item)));
    count.textContent = `${payload.total.toLocaleString("ja-JP")}件中 ${payload.results.length}件`;
    updateSaveButtons();
  };

  const search = async () => {
    if (query.value.trim().length < 2) {
      status.textContent = "2文字以上入れてください";
      query.focus();
      return;
    }
    status.textContent = "e-Govの法令索引を確認しています…";
    form.classList.add("is-loading");
    form.querySelector('button[type="submit"]').disabled = true;
    try {
      const response = await fetch("/api/search", {
        body: JSON.stringify({
          lawType: lawType.value,
          mode: selectedMode(),
          q: query.value,
        }),
        headers: headers(),
        method: "POST",
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        if (error.error === "query_too_short") {
          status.textContent = "2文字以上入れてください";
          return;
        }
        throw new Error("search_failed");
      }
      const payload = await response.json();
      renderResults(payload);
      status.textContent = payload.results.length
        ? `${payload.results.length}枚の法令札を表示しました`
        : "一致する法令はありませんでした";
      results.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch {
      status.textContent = "e-Gov法令APIへ接続できませんでした。少し待って、もう一度お試しください";
    } finally {
      form.classList.remove("is-loading");
      form.querySelector('button[type="submit"]').disabled = false;
    }
  };

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void search();
  });
  document.querySelectorAll("[data-example]").forEach((example) => {
    example.addEventListener("click", () => {
      const mode = example.dataset.mode ?? "title";
      const target = modeInputs.find((input) => input.value === mode);
      if (target) target.checked = true;
      query.value = example.dataset.example ?? "";
      updatePlaceholder();
      void search();
    });
  });
})();
