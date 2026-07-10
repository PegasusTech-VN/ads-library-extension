(function () {
  const SOURCE = "ads-library-exporter-inject";

  function post(type, payload) {
    window.postMessage({ source: SOURCE, type, payload }, "*");
  }

  function parseGraphqlPayloads(body) {
    if (!body || typeof body !== "string") return [];
    const trimmed = body.trim();
    if (!trimmed) return [];

    try {
      return [JSON.parse(trimmed)];
    } catch {
      const results = [];
      for (const line of trimmed.split("\n")) {
        const part = line.trim();
        if (!part) continue;
        try {
          results.push(JSON.parse(part));
        } catch {
          // skip invalid chunks
        }
      }
      return results;
    }
  }

  function extractAdsFromJson(json) {
    const connection =
      json?.data?.ad_library_main?.search_results_connection;
    if (!connection) return null;

    const ads = [];
    for (const edge of connection.edges || []) {
      for (const result of edge?.node?.collated_results || []) {
        ads.push(result);
      }
    }

    const pageInfo = connection.page_info || {};
    return {
      ads,
      pageInfo: {
        hasNextPage: Boolean(pageInfo.has_next_page),
        endCursor: pageInfo.end_cursor || null,
      },
    };
  }

  function handleGraphqlResponse(text) {
    const payloads = parseGraphqlPayloads(text);
    for (const json of payloads) {
      const extracted = extractAdsFromJson(json);
      if (!extracted || extracted.ads.length === 0) continue;
      post("ADS_BATCH", extracted);
    }
  }

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await originalFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0]?.url;
      if (url && String(url).includes("/api/graphql")) {
        response
          .clone()
          .text()
          .then(handleGraphqlResponse)
          .catch(() => {});
      }
    } catch {
      // ignore hook errors
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__aleUrl = url;
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", function () {
      try {
        if (this.__aleUrl && String(this.__aleUrl).includes("/api/graphql")) {
          handleGraphqlResponse(this.responseText);
        }
      } catch {
        // ignore
      }
    });
    return originalSend.apply(this, args);
  };

  post("READY", { href: location.href });
  window.__aleInjectReady = true;
})();
