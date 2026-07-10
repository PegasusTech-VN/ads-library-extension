chrome.storage.local.get(["ale_last_count"], (result) => {
  const el = document.getElementById("count");
  if (el) el.textContent = String(result.ale_last_count || 0);
});
