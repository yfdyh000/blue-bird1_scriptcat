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
    tableWrap.style.cssText = "flex:1;overflow:auto;min-height:0;";
    const table = document.createElement("table");
    table.style.cssText = "width:100%;border-collapse:collapse;font-size:.13rem;";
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
    steamLink.style.cssText = "margin-left:auto;font-size:.11rem;text-decoration:none;color:#1a9fff;";
    td.append(steamLink);
  }
}
