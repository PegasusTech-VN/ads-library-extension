const titleCache = new Map();
const queue = [];
let active = 0;
const MAX_CONCURRENT = 3;
const DELAY_MS = 400;

function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function parseTitleFromHtml(html) {
  const og = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
  );
  if (og?.[1]) return decodeHtmlEntities(og[1].trim());

  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title?.[1]) return decodeHtmlEntities(title[1].replace(/\s+/g, " ").trim());
  return "";
}

async function fetchDestinationTitle(url) {
  if (!url) return { title: "", status: "no_url" };
  if (titleCache.has(url)) return titleCache.get(url);

  const pending = { title: "", status: "pending" };
  titleCache.set(url, pending);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(timeout);

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml")) {
      const result = { title: "", status: "not_html" };
      titleCache.set(url, result);
      return result;
    }

    const html = await response.text();
    const title = parseTitleFromHtml(html.slice(0, 200000));
    const result = { title, status: title ? "ok" : "empty" };
    titleCache.set(url, result);
    return result;
  } catch (error) {
    const result = {
      title: "",
      status: error?.name === "AbortError" ? "timeout" : "error",
    };
    titleCache.set(url, result);
    return result;
  }
}

function pumpQueue() {
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const job = queue.shift();
    active += 1;
    fetchDestinationTitle(job.url)
      .then((result) => {
        chrome.tabs.sendMessage(job.tabId, {
          type: "DESTINATION_TITLE",
          adId: job.adId,
          url: job.url,
          ...result,
        }).catch(() => {});
      })
      .finally(() => {
        active -= 1;
        setTimeout(pumpQueue, DELAY_MS);
      });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "FETCH_DESTINATION_TITLES") {
    const tabId = sender.tab?.id;
    if (!tabId) {
      sendResponse({ queued: 0 });
      return false;
    }

    let queued = 0;
    for (const item of message.items || []) {
      const url = item.url;
      if (!url) continue;
      const cached = titleCache.get(url);
      if (cached && cached.status !== "pending") {
        chrome.tabs.sendMessage(tabId, {
          type: "DESTINATION_TITLE",
          adId: item.adId,
          url,
          ...cached,
        }).catch(() => {});
        continue;
      }
      queue.push({ tabId, adId: item.adId, url });
      queued += 1;
    }
    pumpQueue();
    sendResponse({ queued });
    return true;
  }

  if (message?.type === "GET_CACHED_TITLE") {
    const cached = titleCache.get(message.url);
    sendResponse(cached || { title: "", status: "missing" });
    return true;
  }

  return false;
});
