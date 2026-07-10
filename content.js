(function () {
  const INJECT_SOURCE = "ads-library-exporter-inject";
  const PANEL_ID = "ale-panel-root";
  const QUEUE_STORAGE_KEY = "ale_queue";
  const BATCH_CONFIG_KEY = "ale_batch_config";

  const state = {
    ads: new Map(),
    hasNextPage: true,
    isScrolling: false,
    scrollTimer: null,
    lastCount: 0,
    idleRounds: 0,
    titleFetchTimer: null,
    titlesFetching: false,
    queue: null,
    queueActive: false,
  };

  function injectHook() {
    // inject.js runs via manifest world: MAIN
  }

  function unixToDate(ts) {
    if (!ts) return "";
    const n = Number(ts);
    if (!Number.isFinite(n)) return "";
    return new Date(n * 1000).toISOString().slice(0, 10);
  }

  function extractLinkUrl(snap) {
    if (snap.link_url) return snap.link_url;
    for (const card of snap.cards || []) {
      if (card.link_url) return card.link_url;
    }
    return "";
  }

  function normalizeAd(raw, sourceMeta) {
    const snap = raw.snapshot || {};
    const body = snap.body?.text || "";
    const images = (snap.images || [])
      .map((i) => i.original_image_url || i.resized_image_url)
      .filter(Boolean);
    const videos = (snap.videos || [])
      .flatMap((v) => [v.video_hd_url, v.video_sd_url, v.video_preview_image_url])
      .filter(Boolean);
    const linkUrl = extractLinkUrl(snap);

    return {
      ad_archive_id: raw.ad_archive_id || "",
      page_id: raw.page_id || snap.page_id || "",
      page_name: raw.page_name || snap.page_name || "",
      page_profile_uri: snap.page_profile_uri || "",
      page_like_count: snap.page_like_count ?? "",
      page_categories: (snap.page_categories || []).join("; "),
      is_active: raw.is_active ?? "",
      collation_count: raw.collation_count ?? 1,
      start_date: unixToDate(raw.start_date),
      end_date: unixToDate(raw.end_date),
      publisher_platforms: (raw.publisher_platform || []).join("; "),
      display_format: snap.display_format || "",
      cta_text: snap.cta_text || "",
      cta_type: snap.cta_type || "",
      title: snap.title || "",
      body_text: body,
      link_url: linkUrl,
      destination_title: "",
      destination_title_status: linkUrl ? "pending" : "no_url",
      image_urls: images.join(" | "),
      video_urls: [...new Set(videos)].join(" | "),
      ad_snapshot_url: raw.ad_archive_id
        ? `https://www.facebook.com/ads/library/?id=${raw.ad_archive_id}`
        : "",
      search_source: sourceMeta?.search_source || "",
      search_source_type: sourceMeta?.search_source_type || "",
      search_source_key: sourceMeta?.search_source_key || "",
      search_limit: sourceMeta?.search_limit ?? "",
      captured_at: new Date().toISOString(),
    };
  }

  function getTargetKey(queue, index) {
    const target = queue.targets[index];
    if (!target) return "";
    return `${queue.mode}:${index}:${target.value}`;
  }

  function getCurrentTargetKey() {
    if (!state.queue?.running) return null;
    return getTargetKey(state.queue, state.queue.currentIndex);
  }

  function getCurrentTarget() {
    if (!state.queue?.running) return null;
    return state.queue.targets[state.queue.currentIndex] || null;
  }

  function getCurrentTargetLimit() {
    const target = getCurrentTarget();
    if (!target) return 0;
    return Number(target.limit) || 0;
  }

  function countForCurrentTarget() {
    const key = getCurrentTargetKey();
    if (!key) return 0;
    let count = 0;
    for (const ad of state.ads.values()) {
      if (ad.search_source_key === key) count += 1;
    }
    return count;
  }

  function countTitlesDone() {
    let withLink = 0;
    let resolved = 0;
    for (const ad of state.ads.values()) {
      if (!ad.link_url) continue;
      withLink += 1;
      if (ad.destination_title_status === "ok" || ad.destination_title_status === "empty") {
        resolved += 1;
      }
    }
    return { withLink, resolved };
  }

  function scheduleTitleFetch() {
    if (state.titleFetchTimer) clearTimeout(state.titleFetchTimer);
    state.titleFetchTimer = setTimeout(fetchDestinationTitles, 1200);
  }

  function fetchDestinationTitles() {
    const items = [];
    for (const ad of state.ads.values()) {
      if (!ad.link_url) continue;
      if (ad.destination_title_status === "ok") continue;
      if (ad.destination_title_status === "fetching") continue;
      items.push({ adId: ad.ad_archive_id, url: ad.link_url });
    }
    if (!items.length) {
      const { withLink, resolved } = countTitlesDone();
      setStatus(`Tiêu đề link: ${resolved}/${withLink} hoàn tất`);
      state.titlesFetching = false;
      updatePanel();
      return;
    }

    state.titlesFetching = true;
    for (const item of items) {
      const ad = state.ads.get(item.adId);
      if (ad) ad.destination_title_status = "fetching";
    }
    setStatus(`Đang lấy tiêu đề ${items.length} link đích...`);
    updatePanel();

    chrome.runtime.sendMessage(
      { type: "FETCH_DESTINATION_TITLES", items },
      (response) => {
        if (chrome.runtime.lastError) {
          setStatus("Lỗi lấy tiêu đề: " + chrome.runtime.lastError.message);
          state.titlesFetching = false;
          updatePanel();
        } else if (response) {
          setStatus(`Đã xếp hàng ${response.queued || 0} link để lấy tiêu đề`);
        }
      }
    );
  }

  function getSourceMetaForIngest() {
    if (!state.queueActive || !state.queue?.running) return null;
    const target = getCurrentTarget();
    if (!target) return null;
    return {
      search_source: target.value,
      search_source_type: state.queue.mode === "keyword" ? "keyword" : "fanpage",
      search_source_key: getCurrentTargetKey(),
      search_limit: target.limit,
    };
  }

  function ingestBatch(batch) {
    const sourceMeta = getSourceMetaForIngest();
    let added = 0;
    for (const raw of batch.ads || []) {
      const id = raw.ad_archive_id;
      if (!id || state.ads.has(id)) continue;
      state.ads.set(id, normalizeAd(raw, sourceMeta));
      added += 1;
    }
    if (batch.pageInfo) {
      state.hasNextPage = batch.pageInfo.hasNextPage;
    }
    updatePanel();
    if (added > 0) {
      scheduleTitleFetch();
      if (state.queueActive) {
        updateQueueStatus();
        checkQueueTargetComplete();
      } else {
        setStatus(`+${added} quảng cáo mới (tổng ${state.ads.size})`);
      }
    }
    return added;
  }

  function getRows() {
    return Array.from(state.ads.values());
  }

  function downloadBlob(filename, mime, content) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function csvEscape(value) {
    const s = String(value ?? "");
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function exportBaseName() {
    if (state.queue?.running || state.ads.size > 0) {
      const first = getRows().find((r) => r.search_source);
      if (first?.search_source) {
        return `ads-library-batch-${state.ads.size}`;
      }
    }
    const keyword = new URLSearchParams(location.search).get("q") || "ads";
    const country = new URLSearchParams(location.search).get("country") || "all";
    return `ads-library-${country}-${keyword}-${state.ads.size}`;
  }

  function exportCsv() {
    const rows = getRows();
    if (!rows.length) {
      alert("Chưa có dữ liệu. Hãy tìm kiếm quảng cáo và cuộn trang trước.");
      return;
    }
    const headers = Object.keys(rows[0]);
    const lines = [
      headers.join(","),
      ...rows.map((row) => headers.map((h) => csvEscape(row[h])).join(",")),
    ];
    downloadBlob(
      `${exportBaseName()}.csv`,
      "text/csv;charset=utf-8",
      "\uFEFF" + lines.join("\n")
    );
  }

  function exportJson() {
    const rows = getRows();
    if (!rows.length) {
      alert("Chưa có dữ liệu. Hãy tìm kiếm quảng cáo và cuộn trang trước.");
      return;
    }
    downloadBlob(
      `${exportBaseName()}.json`,
      "application/json;charset=utf-8",
      JSON.stringify(
        {
          exported_at: new Date().toISOString(),
          search_url: location.href,
          batch_queue: state.queue || null,
          total: rows.length,
          ads: rows,
        },
        null,
        2
      )
    );
  }

  function clearData() {
    state.ads.clear();
    state.hasNextPage = true;
    state.idleRounds = 0;
    state.lastCount = 0;
    updatePanel();
  }

  function stopAutoScroll() {
    state.isScrolling = false;
    if (state.scrollTimer) {
      clearTimeout(state.scrollTimer);
      state.scrollTimer = null;
    }
    updatePanel();
  }

  function isTargetLimitReached() {
    const limit = getCurrentTargetLimit();
    if (limit <= 0) return false;
    return countForCurrentTarget() >= limit;
  }

  function autoScrollStep() {
    if (!state.isScrolling) return;

    if (state.queueActive && isTargetLimitReached()) {
      stopAutoScroll();
      advanceToNextTarget();
      return;
    }

    window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });

    state.scrollTimer = setTimeout(() => {
      if (!state.isScrolling) return;

      const after = state.queueActive ? countForCurrentTarget() : state.ads.size;
      if (after === state.lastCount) {
        state.idleRounds += 1;
      } else {
        state.idleRounds = 0;
      }
      state.lastCount = after;

      if (state.queueActive && isTargetLimitReached()) {
        stopAutoScroll();
        advanceToNextTarget();
        return;
      }

      const maxIdle = 4;
      if (state.idleRounds >= maxIdle || !state.hasNextPage) {
        stopAutoScroll();
        if (state.queueActive) {
          advanceToNextTarget();
        } else {
          setStatus(
            `Hoàn tất: ${state.ads.size} quảng cáo` +
              (state.hasNextPage ? " (có thể còn trang, thử cuộn thêm)" : "")
          );
        }
        return;
      }

      autoScrollStep();
    }, 2200);
  }

  function startAutoScroll() {
    if (state.isScrolling) return;
    state.isScrolling = true;
    state.idleRounds = 0;
    state.lastCount = state.queueActive ? countForCurrentTarget() : state.ads.size;
    if (state.queueActive) {
      updateQueueStatus("Đang cuộn & thu thập...");
    } else {
      setStatus("Đang tự cuộn để tải thêm quảng cáo...");
    }
    updatePanel();
    autoScrollStep();
  }

  function setStatus(text) {
    const el = document.getElementById("ale-status");
    if (el) el.textContent = text;
  }

  function updateQueueStatus(prefix) {
    const target = getCurrentTarget();
    if (!target || !state.queue) return;
    const count = countForCurrentTarget();
    const limit = getCurrentTargetLimit();
    const limitLabel = limit > 0 ? limit : "∞";
    const line = `[${state.queue.currentIndex + 1}/${state.queue.targets.length}] ${target.value}: ${count}/${limitLabel}`;
    setStatus(prefix ? `${prefix} ${line}` : line);
  }

  function updatePanel() {
    const countEl = document.getElementById("ale-count");
    const nextEl = document.getElementById("ale-next");
    const titleEl = document.getElementById("ale-titles");
    const queueEl = document.getElementById("ale-queue");
    const scrollBtn = document.getElementById("ale-scroll-btn");
    const titleBtn = document.getElementById("ale-titles-btn");
    const batchBtn = document.getElementById("ale-batch-btn");
    const batchStopBtn = document.getElementById("ale-batch-stop-btn");

    if (countEl) countEl.textContent = String(state.ads.size);
    if (nextEl) {
      nextEl.textContent = state.hasNextPage ? "Còn trang" : "Hết trang";
    }
    if (titleEl) {
      const { withLink, resolved } = countTitlesDone();
      titleEl.textContent = withLink ? `${resolved}/${withLink}` : "—";
    }
    if (queueEl) {
      if (state.queueActive && state.queue?.running) {
        const target = getCurrentTarget();
        const count = countForCurrentTarget();
        const limit = getCurrentTargetLimit();
        queueEl.textContent = target
          ? `${state.queue.currentIndex + 1}/${state.queue.targets.length} · ${target.value} (${count}/${limit > 0 ? limit : "∞"})`
          : "—";
      } else {
        queueEl.textContent = "—";
      }
    }
    if (scrollBtn) {
      scrollBtn.textContent = state.isScrolling ? "Dừng cuộn" : "Tự cuộn & thu thập";
      scrollBtn.classList.toggle("ale-active", state.isScrolling);
      scrollBtn.disabled = Boolean(state.queueActive && state.queue?.running);
    }
    if (titleBtn) {
      titleBtn.textContent = state.titlesFetching
        ? "Đang lấy tiêu đề..."
        : "Lấy tiêu đề link đích";
      titleBtn.disabled = state.titlesFetching;
    }
    if (batchBtn) {
      batchBtn.disabled = Boolean(state.queueActive && state.queue?.running);
    }
    if (batchStopBtn) {
      batchStopBtn.disabled = !state.queueActive || !state.queue?.running;
    }
    chrome.storage.local.set({ ale_last_count: state.ads.size });
  }

  function parseLimitFromLine(line, defaultLimit) {
    const colon = line.match(/^(.+?):(\d+)\s*$/);
    if (colon) {
      return { value: colon[1].trim(), limit: parseInt(colon[2], 10) };
    }
    const pipe = line.match(/^(.+?)\|(\d+)\s*$/);
    if (pipe) {
      return { value: pipe[1].trim(), limit: parseInt(pipe[2], 10) };
    }
    return { value: line.trim(), limit: defaultLimit };
  }

  function parseFanpageLine(rawValue) {
    const line = rawValue.trim();
    if (/^\d+$/.test(line)) {
      return { value: line, pageType: "id" };
    }
    const viewAll = line.match(/view_all_page_id=(\d+)/i);
    if (viewAll) {
      return { value: viewAll[1], pageType: "id" };
    }
    const numericPath = line.match(/facebook\.com\/(\d{5,})(?:[/?#]|$)/i);
    if (numericPath) {
      return { value: numericPath[1], pageType: "id" };
    }
    const slug = line.match(/facebook\.com\/([^/?#]+)/i);
    if (slug && !["ads", "watch", "groups", "share"].includes(slug[1].toLowerCase())) {
      return { value: decodeURIComponent(slug[1]), pageType: "name" };
    }
    return { value: line, pageType: "name" };
  }

  function parseTargetLines(text, mode, defaultLimit) {
    const targets = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const { value, limit } = parseLimitFromLine(line, defaultLimit);
      if (!value) continue;

      if (mode === "fanpage") {
        const parsed = parseFanpageLine(value);
        const resolvedLimit =
          Number.isFinite(limit) && limit >= 0 ? limit : defaultLimit;
        targets.push({
          value: parsed.value,
          pageType: parsed.pageType,
          limit: resolvedLimit,
        });
      } else {
        const resolvedLimit =
          Number.isFinite(limit) && limit >= 0 ? limit : defaultLimit;
        targets.push({
          value,
          pageType: "keyword",
          limit: resolvedLimit,
        });
      }
    }
    return targets;
  }

  function buildKeywordUrl(keyword, country) {
    const params = new URLSearchParams({
      active_status: "active",
      ad_type: "all",
      country: country || "VN",
      is_targeted_country: "false",
      media_type: "all",
      q: keyword,
      search_type: "keyword_unordered",
    });
    return `https://www.facebook.com/ads/library/?${params}`;
  }

  function buildFanpageUrl(target, country) {
    if (target.pageType === "id") {
      const params = new URLSearchParams({
        active_status: "active",
        ad_type: "all",
        country: country || "ALL",
        is_targeted_country: "false",
        media_type: "all",
        view_all_page_id: target.value,
      });
      return `https://www.facebook.com/ads/library/?${params}`;
    }
    const params = new URLSearchParams({
      active_status: "active",
      ad_type: "all",
      country: country || "VN",
      is_targeted_country: "false",
      media_type: "all",
      q: target.value,
      search_type: "page",
    });
    return `https://www.facebook.com/ads/library/?${params}`;
  }

  function buildTargetUrl(queue, target) {
    if (queue.mode === "keyword") {
      return buildKeywordUrl(target.value, queue.country);
    }
    return buildFanpageUrl(target, queue.country);
  }

  function urlMatchesTarget(href, queue, target) {
    try {
      const params = new URL(href).searchParams;
      if (queue.mode === "keyword") {
        return (
          params.get("q") === target.value &&
          (params.get("search_type") || "keyword_unordered") === "keyword_unordered"
        );
      }
      if (target.pageType === "id") {
        return params.get("view_all_page_id") === target.value;
      }
      return params.get("q") === target.value && params.get("search_type") === "page";
    } catch {
      return false;
    }
  }

  function readBatchConfigFromPanel() {
    const modeEl = document.getElementById("ale-batch-mode");
    const countryEl = document.getElementById("ale-batch-country");
    const limitEl = document.getElementById("ale-batch-limit");
    const listEl = document.getElementById("ale-batch-list");
    const clearEl = document.getElementById("ale-batch-clear");

    const mode = modeEl?.value === "fanpage" ? "fanpage" : "keyword";
    const country = (countryEl?.value || "VN").trim().toUpperCase() || "VN";
    const defaultLimit = Math.max(0, parseInt(limitEl?.value || "50", 10) || 0);
    const listText = listEl?.value || "";
    const clearBeforeRun = Boolean(clearEl?.checked);

    return { mode, country, defaultLimit, listText, clearBeforeRun };
  }

  function saveBatchConfigToStorage(config) {
    chrome.storage.local.set({
      [BATCH_CONFIG_KEY]: {
        mode: config.mode,
        country: config.country,
        defaultLimit: config.defaultLimit,
        listText: config.listText,
        clearBeforeRun: config.clearBeforeRun,
      },
    });
  }

  function loadBatchConfigToPanel() {
    return new Promise((resolve) => {
      chrome.storage.local.get([BATCH_CONFIG_KEY], (result) => {
        const config = result[BATCH_CONFIG_KEY];
        if (!config) {
          resolve();
          return;
        }
        const modeEl = document.getElementById("ale-batch-mode");
        const countryEl = document.getElementById("ale-batch-country");
        const limitEl = document.getElementById("ale-batch-limit");
        const listEl = document.getElementById("ale-batch-list");
        const clearEl = document.getElementById("ale-batch-clear");
        if (modeEl && config.mode) modeEl.value = config.mode;
        if (countryEl && config.country) countryEl.value = config.country;
        if (limitEl && config.defaultLimit != null) limitEl.value = String(config.defaultLimit);
        if (listEl && config.listText != null) listEl.value = config.listText;
        if (clearEl && config.clearBeforeRun != null) clearEl.checked = config.clearBeforeRun;
        resolve();
      });
    });
  }

  function persistQueue(queue) {
    state.queue = queue;
    chrome.storage.local.set({ [QUEUE_STORAGE_KEY]: queue });
  }

  async function finishQueue(message) {
    stopAutoScroll();
    const total = state.ads.size;
    const queue = state.queue;
    if (queue) {
      queue.running = false;
      persistQueue(queue);
    }
    state.queueActive = false;
    updatePanel();
    setStatus(message || `Hoàn tất hàng loạt: ${total} quảng cáo từ ${queue?.targets?.length || 0} mục tiêu`);
  }

  async function stopBatchQueue() {
    if (!state.queue?.running) return;
    await finishQueue(`Đã dừng hàng loạt. Tổng ${state.ads.size} quảng cáo.`);
  }

  function checkQueueTargetComplete() {
    if (!state.queueActive || !state.queue?.running) return;
    if (isTargetLimitReached()) {
      stopAutoScroll();
      setTimeout(() => advanceToNextTarget(), 400);
    }
  }

  async function advanceToNextTarget() {
    if (!state.queue?.running) return;

    const queue = state.queue;
    queue.currentIndex += 1;

    if (queue.currentIndex >= queue.targets.length) {
      await finishQueue();
      return;
    }

    persistQueue(queue);
    state.hasNextPage = true;
    state.idleRounds = 0;
    state.lastCount = 0;

    const next = queue.targets[queue.currentIndex];
    const url = buildTargetUrl(queue, next);
    updateQueueStatus("Chuyển sang");
    updatePanel();
    location.href = url;
  }

  function onQueuePageReady() {
    if (!state.queueActive || !state.queue?.running) return;

    const target = getCurrentTarget();
    if (!target) {
      finishQueue();
      return;
    }

    if (isTargetLimitReached()) {
      advanceToNextTarget();
      return;
    }

    updateQueueStatus();
    setTimeout(() => {
      if (state.queueActive && state.queue?.running && !state.isScrolling) {
        startAutoScroll();
      }
    }, 1800);
  }

  async function resumeQueue(queue) {
    if (!queue?.running || !queue.targets?.length) {
      if (queue) {
        queue.running = false;
        persistQueue(queue);
      }
      return;
    }

    if (queue.currentIndex >= queue.targets.length) {
      await finishQueue();
      return;
    }

    state.queue = queue;
    state.queueActive = true;
    state.hasNextPage = true;
    updatePanel();

    const target = queue.targets[queue.currentIndex];
    const expectedUrl = buildTargetUrl(queue, target);

    if (!urlMatchesTarget(location.href, queue, target)) {
      setStatus(`Điều hướng tới ${target.value}...`);
      location.href = expectedUrl;
      return;
    }

    onQueuePageReady();
  }

  async function startBatchQueue() {
    if (state.queue?.running) {
      alert("Đang chạy hàng loạt. Hãy dừng trước khi bắt đầu lượt mới.");
      return;
    }

    const config = readBatchConfigFromPanel();
    saveBatchConfigToStorage(config);

    const targets = parseTargetLines(config.listText, config.mode, config.defaultLimit);
    if (!targets.length) {
      alert(
        config.mode === "fanpage"
          ? "Nhập ít nhất một fanpage (mỗi dòng một mục: ID, URL hoặc tên page)."
          : "Nhập ít nhất một từ khóa (mỗi dòng một từ khóa)."
      );
      return;
    }

    if (config.clearBeforeRun) {
      clearData();
    }

    const queue = {
      running: true,
      mode: config.mode,
      country: config.country,
      targets,
      currentIndex: 0,
      startedAt: new Date().toISOString(),
    };

    persistQueue(queue);
    state.queueActive = true;
    state.hasNextPage = true;
    state.idleRounds = 0;
    state.lastCount = 0;
    updatePanel();

    const first = targets[0];
    const url = buildTargetUrl(queue, first);
    setStatus(`Bắt đầu hàng loạt: ${first.value}...`);

    if (!urlMatchesTarget(location.href, queue, first)) {
      location.href = url;
      return;
    }

    onQueuePageReady();
  }

  function createPanel() {
    if (document.getElementById(PANEL_ID)) return;

    const root = document.createElement("div");
    root.id = PANEL_ID;
    root.innerHTML = `
      <div class="ale-panel">
        <div class="ale-header">
          <strong>Ads Library Exporter</strong>
          <button id="ale-minimize" title="Thu gọn">−</button>
        </div>
        <div class="ale-body">
          <div class="ale-stat"><span>Đã thu thập:</span> <b id="ale-count">0</b></div>
          <div class="ale-stat"><span>Hàng loạt:</span> <b id="ale-queue">—</b></div>
          <div class="ale-stat"><span>Phân trang:</span> <b id="ale-next">—</b></div>
          <div class="ale-stat"><span>Tiêu đề link:</span> <b id="ale-titles">—</b></div>
          <p id="ale-status" class="ale-status">Sẵn sàng. Tìm kiếm quảng cáo trên trang này.</p>

          <details class="ale-batch" open>
            <summary>Thu thập hàng loạt</summary>
            <div class="ale-batch-body">
              <label class="ale-field">
                <span>Chế độ</span>
                <select id="ale-batch-mode">
                  <option value="keyword">Nhiều từ khóa</option>
                  <option value="fanpage">Danh sách fanpage</option>
                </select>
              </label>
              <label class="ale-field ale-field-inline">
                <span>Quốc gia</span>
                <input id="ale-batch-country" type="text" value="VN" maxlength="8" />
              </label>
              <label class="ale-field ale-field-inline">
                <span>Giới hạn/mục</span>
                <input id="ale-batch-limit" type="number" min="0" value="50" />
              </label>
              <label class="ale-field">
                <span id="ale-batch-list-label">Danh sách (mỗi dòng một từ khóa)</span>
                <textarea id="ale-batch-list" rows="5" placeholder="spa&#10;massage quận 1&#10;duong sinh:30"></textarea>
              </label>
              <p class="ale-hint">Ghi đè giới hạn từng dòng: <code>spa:100</code> hoặc <code>spa|100</code>. Để 0 = không giới hạn.</p>
              <label class="ale-check">
                <input id="ale-batch-clear" type="checkbox" />
                Xóa dữ liệu cũ trước khi chạy
              </label>
              <div class="ale-batch-actions">
                <button id="ale-batch-btn" class="ale-primary">Chạy hàng loạt</button>
                <button id="ale-batch-stop-btn" class="ale-muted" disabled>Dừng hàng loạt</button>
              </div>
            </div>
          </details>

          <div class="ale-actions">
            <button id="ale-scroll-btn" class="ale-primary">Tự cuộn & thu thập</button>
            <button id="ale-titles-btn">Lấy tiêu đề link đích</button>
            <button id="ale-csv-btn">Xuất CSV</button>
            <button id="ale-json-btn">Xuất JSON</button>
            <button id="ale-clear-btn" class="ale-muted">Xóa dữ liệu</button>
          </div>
          <p class="ale-note">Fanpage: nhập Page ID, URL facebook.com/... hoặc tên page. Dùng session Facebook đang đăng nhập.</p>
        </div>
      </div>
    `;

    document.documentElement.appendChild(root);

    const modeEl = root.querySelector("#ale-batch-mode");
    const listLabel = root.querySelector("#ale-batch-list-label");
    const listEl = root.querySelector("#ale-batch-list");

    function syncBatchModeUi() {
      const isFanpage = modeEl.value === "fanpage";
      listLabel.textContent = isFanpage
        ? "Danh sách fanpage (mỗi dòng một page)"
        : "Danh sách (mỗi dòng một từ khóa)";
      listEl.placeholder = isFanpage
        ? "104129165866492\nhttps://www.facebook.com/PageName/\nBliss Beauty Spa Quận 6:80"
        : "spa\nmassage\nskincare:100";
    }

    modeEl.addEventListener("change", syncBatchModeUi);
    syncBatchModeUi();

    root.querySelector("#ale-minimize").addEventListener("click", () => {
      root.classList.toggle("ale-collapsed");
    });
    root.querySelector("#ale-scroll-btn").addEventListener("click", () => {
      if (state.isScrolling) stopAutoScroll();
      else startAutoScroll();
    });
    root.querySelector("#ale-titles-btn").addEventListener("click", fetchDestinationTitles);
    root.querySelector("#ale-csv-btn").addEventListener("click", exportCsv);
    root.querySelector("#ale-json-btn").addEventListener("click", exportJson);
    root.querySelector("#ale-clear-btn").addEventListener("click", clearData);
    root.querySelector("#ale-batch-btn").addEventListener("click", startBatchQueue);
    root.querySelector("#ale-batch-stop-btn").addEventListener("click", stopBatchQueue);

    updatePanel();
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "DESTINATION_TITLE") return;
    const ad = state.ads.get(message.adId);
    if (!ad) return;
    ad.destination_title = message.title || "";
    ad.destination_title_status = message.status || "error";
    const { withLink, resolved } = countTitlesDone();
    if (resolved >= withLink && withLink > 0) {
      state.titlesFetching = false;
      setStatus(`Tiêu đề link: ${resolved}/${withLink} hoàn tất`);
    }
    updatePanel();
  });

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== INJECT_SOURCE) return;

    if (data.type === "ADS_BATCH") {
      ingestBatch(data.payload);
    }
  });

  async function bootstrap() {
    injectHook();
    createPanel();
    await loadBatchConfigToPanel();

    chrome.storage.local.get([QUEUE_STORAGE_KEY], (result) => {
      const queue = result[QUEUE_STORAGE_KEY];
      if (queue?.running) {
        resumeQueue(queue);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})();
