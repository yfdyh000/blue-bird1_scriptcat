const FILTER_ANCHOR_SELECTOR = ".tag.flex-row.align-items-center";
const GAME_BLOCK_SELECTOR = ".gameblock";
const GAME_FOOT_SELECTOR = ".gameFoot";

export { FILTER_ANCHOR_SELECTOR, GAME_BLOCK_SELECTOR };

const SUPPORTED_REGIONS = new Set(["cn", "ru", "us", "tl"]);

export function formatPrice(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `￥${number.toFixed(2)}` : "--";
}

export function waitFor(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function gameIdOf(game) {
  return game?.id ?? game?.gameId ?? null;
}

export function gameNameOf(game) {
  return game?.gameName || game?.name || `gameId ${gameIdOf(game) ?? "未知"}`;
}

export function normalizeSteamPyRegion(value) {
  const region = String(value ?? "").trim().toLowerCase();
  return SUPPORTED_REGIONS.has(region) ? region : "cn";
}

export function parseThreshold(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function createScanPanel({
  title,
  panelId = "",
  columns = [],
  checkboxLabel = "",
  checkboxStorageKey = "",
  getValue = GM_getValue,
  setValue = GM_setValue,
} = {}) {
  let overlay = null;
  let checkbox = null;
  let progressElement = null;

  function open() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    if (panelId) overlay.id = panelId;
    overlay.style.cssText = "position:fixed;z-index:10000;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.38);";
    const dialog = document.createElement("section");
    dialog.style.cssText = "width:min(8rem,94vw);height:min(80vh,8.5rem);display:flex;flex-direction:column;gap:.12rem;padding:.2rem;border-radius:.08rem;background:#fff;color:#17233d;box-sizing:border-box;";
    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;";
    const heading = document.createElement("h3");
    heading.style.cssText = "margin:0;font-size:.18rem;";
    heading.textContent = title;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "ivu-btn ivu-btn-default ivu-btn-sm";
    close.textContent = "×";
    close.style.cssText = "min-width:.3rem;padding:0;font-size:.2rem;line-height:.3rem;cursor:pointer;";
    close.addEventListener("click", closePanel);
    header.append(heading, close);

    const progressRow = document.createElement("div");
    progressRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;";
    progressElement = document.createElement("div");
    progressElement.style.cssText = "font-size:.13rem;color:#666;";
    if (checkboxLabel) {
      checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = getValue?.(checkboxStorageKey, true) !== false;
      checkbox.style.cssText = "margin:0;cursor:pointer;";
      checkbox.addEventListener("change", () => {
        setValue?.(checkboxStorageKey, checkbox.checked);
        applyFilter();
      });
      const label = document.createElement("label");
      label.style.cssText = "display:flex;align-items:center;gap:.05rem;font-size:.13rem;color:#17233d;cursor:pointer;";
      label.append(checkbox, document.createTextNode(checkboxLabel));
      progressRow.append(progressElement, label);
    } else {
      progressRow.append(progressElement);
    }

    const tableWrap = document.createElement("div");
    tableWrap.style.cssText = "flex:1;overflow:auto;min-height:0;display:flex;flex-direction:column;";
    const table = document.createElement("table");
    table.style.cssText = "width:100%;border-collapse:collapse;font-size:.13rem;margin:auto 0;";
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    headRow.style.cssText = "background:#f5f7fa;";
    columns.forEach((column) => {
      const th = document.createElement("th");
      th.dataset.sortKey = column.key || "";
      th.title = column.title || `点击按“${column.label}”排序（默认升序，再点切换）`;
      th.style.cssText = "padding:.08rem .1rem;border:1px solid #e8eaec;text-align:left;cursor:pointer;user-select:none;";
      th.textContent = column.label;
      headRow.append(th);
    });
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);

    dialog.append(header, progressRow, tableWrap);
    overlay.append(dialog);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closePanel();
    });
    document.body.append(overlay);
    return overlay;
  }

  function closePanel() {
    overlay?.remove();
    overlay = null;
    checkbox = null;
    progressElement = null;
  }

  function getTbody() {
    return overlay?.querySelector("tbody");
  }

  function getThead() {
    return overlay?.querySelector("thead");
  }

  function renderProgress(text, { color = "#666", bold = false } = {}) {
    if (!progressElement) return;
    progressElement.textContent = text;
    progressElement.style.color = color;
    progressElement.style.fontWeight = bold ? "bold" : "normal";
  }

  function applyFilter() {
    if (!overlay || !checkbox) return;
    const only = checkbox.checked;
    overlay.querySelectorAll("tbody tr").forEach((row) => {
      const match = row.dataset.qualify === "1" || row.dataset.hit === "1";
      row.style.display = only && !match ? "none" : "";
    });
  }

  return { open, close: closePanel, getTbody, getThead, renderProgress, applyFilter };
}

export function createSortController({ getPanel } = {}) {
  let activeSortColumn = null;
  let activeSortOrder = "asc";

  function updateSortArrows() {
    getPanel()?.getThead()?.querySelectorAll("[data-sort-arrow]").forEach((arrow) => {
      const key = arrow.dataset.sortArrow;
      arrow.textContent = activeSortColumn === key ? (activeSortOrder === "asc" ? "▲" : "▼") : "";
    });
  }

  function toggleSort(key) {
    if (activeSortColumn === key) {
      activeSortOrder = activeSortOrder === "asc" ? "desc" : "asc";
    } else {
      activeSortColumn = key;
      activeSortOrder = "asc";
    }
    updateSortArrows();
    sortTableRows();
  }

  function sortTableRows() {
    const tbody = getPanel()?.getTbody();
    if (!tbody || !activeSortColumn) return;
    const rows = [...tbody.children];
    const key = activeSortColumn;
    const dataKey = `sort${key.charAt(0).toUpperCase()}${key.slice(1)}`;
    rows.sort((first, second) => {
      const firstValue = Number(first.dataset[dataKey]);
      const secondValue = Number(second.dataset[dataKey]);
      let comparison;
      if (Number.isFinite(firstValue) && Number.isFinite(secondValue)) {
        comparison = firstValue - secondValue;
      } else {
        comparison = String(first.dataset[dataKey] ?? "").localeCompare(String(second.dataset[dataKey] ?? ""));
      }
      return activeSortOrder === "asc" ? comparison : -comparison;
    });
    rows.forEach((row) => tbody.append(row));
  }

  return { updateSortArrows, toggleSort, sortTableRows, get activeSortColumn() { return activeSortColumn; } };
}

export function renderScanMarker({ block, markerAttr, text, color }) {
  if (!block) return;
  const existing = block.querySelector(`[${markerAttr}]`);
  existing?.remove();
  const marker = document.createElement("div");
  marker.setAttribute(markerAttr, "true");
  marker.textContent = text;
  marker.style.cssText = `font-size:.12rem;line-height:.16rem;color:${color};padding:0 .04rem;`;
  const priceContainer = block.querySelector(GAME_FOOT_SELECTOR);
  (priceContainer || block).append(marker);
}

const STEAM_LINK_CLASS = "steamPyPlusVisitedSteamLink";
const STEAM_LINK_VISITED_STYLE_ID = "steamPyPlusSteamLinkVisitedStyle";

export function injectSteamLinkVisitedStyle() {
  document.getElementById(STEAM_LINK_VISITED_STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = STEAM_LINK_VISITED_STYLE_ID;
  style.textContent = `.${STEAM_LINK_CLASS} { color: #1a9fff; } .${STEAM_LINK_CLASS}:visited { color: #9a9a9a; }`;
  document.head.appendChild(style);
}

export function appendGameLinks(td, game, region, { displayName } = {}) {
  const gameId = gameIdOf(game);
  const appId = game?.appId;
  const nameText = displayName ?? gameNameOf(game);
  if (gameId) {
    const detailLink = document.createElement("a");
    detailLink.textContent = nameText;
    detailLink.href = `https://steampy.com/cdkDetail?name=${region}&gameId=${gameId}`;
    detailLink.target = "_blank";
    detailLink.rel = "noopener noreferrer";
    detailLink.title = "打开 SteamPy 详情页";
    detailLink.style.cssText = "color:#2d8cf0;text-decoration:none;";
    td.append(detailLink);
  } else {
    td.textContent = nameText;
  }
  if (appId) {
    const steamLink = document.createElement("a");
    steamLink.textContent = "Steam";
    steamLink.href = `https://store.steampowered.com/app/${appId}/`;
    steamLink.target = "_blank";
    steamLink.rel = "noopener noreferrer";
    steamLink.title = "打开 Steam 商店页";
    steamLink.className = STEAM_LINK_CLASS;
    steamLink.style.cssText = "margin-left:auto;font-size:.11rem;text-decoration:none;color:#1a9fff;";
    td.append(steamLink);
  }
}

export const TRACKER_MARK_LABELS = Object.freeze({ wanted: "想要", ignored: "忽略", owned: "已有" });

export function hasSteamReviews(game) {
  const desc = String(game?.steamApp?.reviewScoreDesc || "").trim();
  if (desc && desc !== "无用户评测" && !/^\d+\s*篇用户评测/.test(desc)) return true;
  return !desc && Number(game?.rating) > 0;
}

export function steamRatingLabel(rating, reviewScoreDesc) {
  const desc = String(reviewScoreDesc || "").trim();
  if (desc) {
    const descColor = {
      "好评如潮": "#0a7d33",
      "特别好评": "#16a34a",
      "多半好评": "#2f86eb",
      "褒贬不一": "#e69f00",
      "多半差评": "#d55e00",
      "差评如潮": "#8c8c8c",
      "无用户评测": "#999",
    };
    return { label: desc, color: descColor[desc] || "#999" };
  }
  const value = Number(rating);
  if (!Number.isFinite(value) || value <= 0) return { label: "--", color: "#999" };
  if (value >= 0.95) return { label: "好评如潮", color: "#0a7d33" };
  if (value >= 0.8) return { label: "特别好评", color: "#16a34a" };
  if (value >= 0.7) return { label: "多半好评", color: "#2f86eb" };
  if (value >= 0.4) return { label: "褒贬不一", color: "#e69f00" };
  if (value >= 0.2) return { label: "多半差评", color: "#d55e00" };
  return { label: "差评如潮", color: "#8c8c8c" };
}

export function appendTrackerActions(statusCell, game, gameTracker) {
  if (!gameTracker) return;
  const gameInfo = { appId: game?.appId, gameId: gameIdOf(game), name: gameNameOf(game) };
  const actionRow = document.createElement("div");
  actionRow.style.cssText = "margin-top:2px;display:flex;gap:2px;flex-wrap:wrap;";
  const renderActions = () => {
    actionRow.replaceChildren();
    const current = gameTracker.getStatus(gameInfo);
    ["wanted", "ignored", "owned"].forEach((candidate) => {
      const active = candidate === current;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = TRACKER_MARK_LABELS[candidate];
      button.title = active ? `取消“${TRACKER_MARK_LABELS[candidate]}”标记` : `标记为${TRACKER_MARK_LABELS[candidate]}`;
      button.style.cssText = `font-size:10px;height:16px;line-height:16px;padding:0 3px;border:1px solid ${active ? "#2d8cf0" : "#c9cdd4"};border-radius:3px;background:${active ? "#2d8cf0" : "#fff"};color:${active ? "#fff" : "#666"};cursor:pointer;`;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        gameTracker.markGame(gameInfo, active ? null : candidate, { silent: true });
        renderActions();
      });
      actionRow.append(button);
    });
  };
  renderActions();
  statusCell.append(actionRow);
}
