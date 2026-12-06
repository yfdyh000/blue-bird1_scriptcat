import {
  appendGameLinks,
  appendTrackerActions,
  createScanPanel,
  createSortController,
  FILTER_ANCHOR_SELECTOR,
  GAME_BLOCK_SELECTOR,
  gameIdOf,
  gameNameOf,
  hasSteamReviews,
  normalizeSteamPyRegion,
  parseThreshold,
  renderScanMarker,
  steamRatingLabel,
  waitFor,
} from "./steampy-plus-scan-panel.js";

const BARGAIN_SCAN_BUTTON_ID = "steamPyPlusBargainScanButton";
const BARGAIN_SCAN_MIN_NORMAL_INPUT_ID = "steamPyPlusBargainMinNormalPrice";
const BARGAIN_SCAN_ABS_LOW_INPUT_ID = "steamPyPlusBargainAbsLowPrice";
const BARGAIN_SCAN_RATIO_INPUT_ID = "steamPyPlusBargainDiscountRatio";
const BARGAIN_SCAN_AMOUNT_CAP_INPUT_ID = "steamPyPlusBargainAmountCap";
const BARGAIN_SCAN_PAGE_COUNT_INPUT_ID = "steamPyPlusBargainPageCount";
const BARGAIN_SCAN_START_PAGE_INPUT_ID = "steamPyPlusBargainStartPage";
const BARGAIN_SCAN_PANEL_ID = "steamPyPlusBargainScanPanel";
const BARGAIN_SCAN_MARKER_ATTR = "data-steam-py-plus-bargain";
const BARGAIN_SCAN_HIT_ONLY_STORAGE_KEY = "steamPyPlusBargainHitOnly";
const QUERY_CONCURRENCY = 2;
const BARGAIN_SCAN_SPEED_KEY = "steamPyPlusBargainSpeed";
const BARGAIN_SCAN_SPEED_INPUT_ID = "steamPyPlusBargainSpeedInput";
const SPEED_PRESETS = Object.freeze({
  fast: { min: 200, max: 400, label: "快速" },
  normal: { min: 400, max: 800, label: "标准" },
  safe: { min: 800, max: 1600, label: "保守" },
});
const RATE_LIMIT_PATTERN = /频繁|限流|请求过快|too many|429/i;
const BARGAIN_SCAN_USE_FILTER_KEY = "steamPyPlusBargainUseFilter";
const BARGAIN_SCAN_ONLY_REVIEWED_STORAGE_KEY = "steamPyPlusBargainOnlyReviewed";
const BARGAIN_SCAN_SORT_STORAGE_KEY = "steamPyPlusBargainSort";
const BARGAIN_SCAN_SORT_INPUT_ID = "steamPyPlusBargainSort";
const BARGAIN_SCAN_START_PAGE_STORAGE_KEY = "steamPyPlusBargainStartPage";
const SORT_OPTIONS = [
  { value: "", label: "页面排序" },
  { value: "keyPrice:asc", label: "参考价 低→高" },
  { value: "keyTxAmt:asc", label: "成交价 低→高" },
  { value: "keyAveAmt:asc", label: "均价 低→高" },
  { value: "keySales:asc", label: "在架数量 少→多" },
  { value: "keySales:desc", label: "在架数量 多→少" },
  { value: "keyDiscount:desc", label: "折扣 大→小" },
  { value: "createTime:desc", label: "上架时间 新→旧" },
];
const DEFAULT_MIN_NORMAL_PRICE = 0.6;
const DEFAULT_ABS_LOW_PRICE = 0.1;
const DEFAULT_DISCOUNT_RATIO = 20;

function isFiniteNumber(value) {
  return Number.isFinite(Number(value));
}

export function parseBargainConfig({
  minNormalPrice,
  absLowPrice,
  discountRatio,
  amountCap,
} = {}) {
  const minNormal = parseThreshold(minNormalPrice) ?? DEFAULT_MIN_NORMAL_PRICE;
  const absLow = parseThreshold(absLowPrice) ?? DEFAULT_ABS_LOW_PRICE;
  const ratio = parseThreshold(discountRatio) ?? DEFAULT_DISCOUNT_RATIO;
  const cap = parseThreshold(amountCap);
  return {
    minNormalPrice: Math.max(0, minNormal),
    absLowPrice: Math.max(0, absLow),
    discountRatio: Math.max(0, ratio) / 100,
    amountCap: cap === null ? null : Math.max(0, cap),
  };
}

export function isBargain(game, config) {
  const average = Number(game?.keyAveAmt);
  const price = Number(game?.keyTxAmt ?? game?.keyPrice);
  if (!Number.isFinite(average) || average <= 0) return false;
  if (!Number.isFinite(price) || price <= 0) return false;
  if (average < config.minNormalPrice) return false;
  if (price >= average) return false;
  if (config.absLowPrice > 0 && price <= config.absLowPrice) return true;
  if (config.discountRatio > 0 && price <= average * config.discountRatio) return true;
  if (config.amountCap !== null && price <= config.amountCap) return true;
  return false;
}

function formatPrice(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "--";
  if (number > 0 && number < 0.01) return `￥${number.toFixed(4)}`;
  return `￥${number.toFixed(2)}`;
}

function formatRatio(price, average) {
  const priceNumber = Number(price);
  const averageNumber = Number(average);
  if (!Number.isFinite(priceNumber) || !Number.isFinite(averageNumber) || averageNumber <= 0) return "--";
  return `${(priceNumber / averageNumber * 100).toFixed(1)}%`;
}

export function discountColor(ratio, price) {
  const priceNumber = Number(price);
  if (Number.isFinite(priceNumber) && priceNumber > 0) {
    if (Math.abs(priceNumber - 0.1) < 0.005) return "#7d3c98";
    if (priceNumber > 0.1 && priceNumber < 0.2) return "#008b8b";
  }
  if (!Number.isFinite(ratio) || ratio <= 0) return "#999";
  if (ratio > 1) return "#8c8c8c";
  if (ratio < 0.1) return "#00429d";
  if (ratio < 0.2) return "#0072b2";
  if (ratio < 0.3) return "#009e73";
  if (ratio < 0.5) return "#e69f00";
  if (ratio < 0.8) return "#d55e00";
  return "#595959";
}

function isRateLimitError(error) {
  const status = Number(error?.response?.status);
  if (status === 429) return true;
  return RATE_LIMIT_PATTERN.test(error?.message || "");
}

export function createSteamPyBargainScanController({
  client,
  gameTracker = null,
  shouldShow = null,
  getValue = GM_getValue,
  setValue = GM_setValue,
} = {}) {
  let vm = null;
  let button = null;
  let minNormalInput = null;
  let absLowInput = null;
  let ratioInput = null;
  let amountCapInput = null;
  let pageCountInput = null;
  let startPageInput = null;
  let onlyReviewedCheckbox = null;
  let useFilterCheckbox = null;
  let sortSelect = null;
  let speedSelect = null;
  let scanPanel = null;
  let querying = false;
  let rateLimited = false;
  let queryGeneration = 0;
  let activePageCount = 1;
  let activeLastCheckedPage = 1;
  let activeBasePageNumber = 1;
  let activeRequestCount = 0;
  let closeWaiters = [];
  let queryAbortController = null;
  const sortController = createSortController({ getPanel: () => scanPanel });

  function gameList() {
    return Array.isArray(vm?.gameList) ? vm.gameList : [];
  }

  function gameBlocks() {
    return document.querySelectorAll(GAME_BLOCK_SELECTOR);
  }

  function resolveRegion() {
    return normalizeSteamPyRegion(vm?.areas);
  }

  function closePanel() {
    queryGeneration += 1;
    querying = false;
    queryAbortController?.abort();
    queryAbortController = null;
    const waiters = closeWaiters;
    closeWaiters = [];
    waiters.forEach((resolve) => resolve());
    scanPanel?.close();
    scanPanel = null;
  }

  function clearMarkers() {
    closePanel();
    document.querySelectorAll(`[${BARGAIN_SCAN_MARKER_ATTR}]`).forEach((marker) => marker.remove());
  }

  function renderMarker(index, result) {
    const block = gameBlocks()[index];
    if (!block) return;
    let text;
    let color;
    if (result.hit) {
      text = `✓ 低价 ${formatPrice(result.price)}${result.scarce ? "（少量）" : ""}`;
      color = discountColor(result.price / result.average, result.price);
    } else {
      text = result.reason || "未命中";
      color = "#999";
    }
    renderScanMarker({ block, markerAttr: BARGAIN_SCAN_MARKER_ATTR, text, color });
  }

  function attachSortHandlers() {
    const thead = scanPanel?.getThead();
    if (!thead) return;
    thead.querySelectorAll("th[data-sort-key]").forEach((th) => {
      const key = th.dataset.sortKey;
      const arrow = document.createElement("span");
      arrow.dataset.sortArrow = key;
      arrow.style.cssText = "margin-left:.04rem;font-size:.1rem;color:#2d8cf0;";
      th.append(arrow);
      th.addEventListener("click", () => sortController.toggleSort(key));
    });
    sortController.updateSortArrows();
  }

  function renderProgress(completed, total) {
    const tbody = scanPanel?.getTbody();
    const hitCount = tbody ? [...tbody.querySelectorAll("tr[data-hit='1']")].length : 0;
    const currentPage = Math.max(1, activeLastCheckedPage - activeBasePageNumber + 1);
    const done = completed >= total && !rateLimited;
    const prefix = rateLimited ? "⛔" : done ? "✅" : "⏳";
    const color = rateLimited ? "#cb2634" : done ? "#16a34a" : "#2d8cf0";
    scanPanel?.renderProgress(
      `${prefix} 已处理 ${completed}/${total} · 命中 ${hitCount} · 第 ${currentPage}/${activePageCount} 页 · 请求 ${activeRequestCount}`,
      { color, bold: done || rateLimited },
    );
  }

  function renderRow(index, game, result, region) {
    const tbody = scanPanel?.getTbody();
    if (!tbody) return;
    let row = tbody.querySelector(`tr[data-game-index="${index}"]`);
    if (!row) {
      row = document.createElement("tr");
      row.dataset.gameIndex = String(index);
      tbody.append(row);
    }
    row.replaceChildren();
    row.dataset.hit = result.hit ? "1" : "0";
    row.dataset.sortName = gameNameOf(game);
    row.dataset.sortRating = Number(game?.rating) || 0;
    row.dataset.sortAverage = Number(result.average ?? game?.keyAveAmt) || 0;
    row.dataset.sortPrice = Number(result.price ?? game?.keyTxAmt ?? game?.keyPrice) || 0;
    const averageForSort = Number(result.average ?? game?.keyAveAmt);
    const priceForSort = Number(result.price ?? game?.keyTxAmt ?? game?.keyPrice);
    row.dataset.sortRatio = averageForSort > 0 ? priceForSort / averageForSort : 999;
    row.dataset.sortStatus = result.hit ? (result.scarce ? 0 : 1) : 2;
    const wantedStatus = gameTracker?.getStatus({ appId: game?.appId, gameId: gameIdOf(game) }) === "wanted";
    row.dataset.sortWanted = wantedStatus ? 1 : 0;
    row.style.display = "none";
    const name = document.createElement("td");
    name.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;vertical-align:top;";
    const nameInner = document.createElement("div");
    nameInner.style.cssText = "display:flex;align-items:flex-start;height:100%;";
    name.append(nameInner);
    const isDlc = game?.steamApp?.type === "dlc";
    const displayName = isDlc ? `${gameNameOf(game)}（DLC）` : gameNameOf(game);
    appendGameLinks(nameInner, game, region, { displayName });
    const totalReviews = Number(game?.steamApp?.totalReviews);
    const ratingInfo = steamRatingLabel(game?.rating, game?.steamApp?.reviewScoreDesc);
    const rating = document.createElement("td");
    rating.style.cssText = `padding:.06rem .1rem;border:1px solid #e8eaec;color:${ratingInfo.color};font-size:.12rem;white-space:nowrap;font-weight:bold;`;
    rating.textContent = ratingInfo.label;
    if (Number.isFinite(totalReviews) && totalReviews > 0) {
      rating.title = `${totalReviews} 篇评测`;
    }
    const wanted = document.createElement("td");
    wanted.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;text-align:center;";
    wanted.textContent = wantedStatus ? "✓" : "";
    wanted.style.color = wantedStatus ? "#2d8cf0" : "#ccc";
    wanted.style.fontWeight = "bold";
    const average = document.createElement("td");
    average.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;";
    average.textContent = formatPrice(result.average ?? game?.keyAveAmt);
    const priceNumber = Number(result.price ?? game?.keyTxAmt ?? game?.keyPrice);
    const averageNumber = Number(result.average ?? game?.keyAveAmt);
    const ratioValue = averageNumber > 0 ? priceNumber / averageNumber : NaN;
    const price = document.createElement("td");
    price.style.cssText = `padding:.06rem .1rem;border:1px solid #e8eaec;font-weight:bold;color:${discountColor(ratioValue, priceNumber)};`;
    const priceText = formatPrice(priceNumber);
    price.textContent = result.stock ? `${priceText}（${result.stock}）` : priceText;
    const ratio = document.createElement("td");
    ratio.style.cssText = `padding:.06rem .1rem;border:1px solid #e8eaec;color:${discountColor(ratioValue, priceNumber)};font-weight:bold;`;
    ratio.textContent = formatRatio(priceNumber, averageNumber);
    const status = document.createElement("td");
    status.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;";
    const statusText = document.createElement("div");
    if (result.hit) {
      statusText.textContent = result.scarce ? "✓ 低价·少量" : "✓ 低价";
      statusText.style.color = discountColor(ratioValue, priceNumber);
      if (result.scarce) statusText.style.fontWeight = "bold";
    } else {
      statusText.textContent = result.reason || "未命中";
      statusText.style.color = "#999";
    }
    status.append(statusText);
    appendTrackerActions(status, game, gameTracker);
    row.append(name, rating, wanted, average, price, ratio, status);
    row.style.display = "";
    if (sortController.activeSortColumn) sortController.sortTableRows();
  }

  async function queryGame(game, region, config, signal) {
    const gameId = gameIdOf(game);
    if (gameId === null || gameId === undefined || gameId === "") {
      return { hit: false, reason: "缺少 gameId" };
    }
    activeRequestCount += 1;
    const detail = await client.fetchSteamGameDetail({ region, gameId, signal });
    const average = Number(detail?.keyAveAmt);
    const enriched = {
      ...game,
      keyAveAmt: Number.isFinite(average) ? average : null,
    };
    if (!Number.isFinite(average) || average <= 0) {
      return { hit: false, reason: "无历史均价", game: enriched };
    }
    activeRequestCount += 1;
    const saleData = await client.fetchKeySaleList({ region, gameId, pageNumber: 1, pageSize: 20, signal });
    const listings = saleData?.content ?? saleData?.result?.content ?? [];
    const available = listings
      .filter((item) => Number(item?.stock ?? 1) > 0 && Number(item?.keyPrice) > 0)
      .sort((first, second) => Number(first.keyPrice) - Number(second.keyPrice));
    const lowest = available[0];
    if (!lowest) {
      return { hit: false, reason: "无在售挂单", game: enriched };
    }
    const lowestPrice = Number(lowest.keyPrice);
    const lowestPriceListings = available.filter((item) => Number(item.keyPrice) === lowestPrice);
    const lowestStock = lowestPriceListings.reduce((sum, item) => sum + Number(item.stock ?? 1), 0);
    const higherListings = available.filter((item) => Number(item.keyPrice) > lowestPrice);
    const secondPrice = higherListings.length > 0 ? Number(higherListings[0].keyPrice) : null;
    const scarce = secondPrice !== null && secondPrice > lowestPrice && lowestStock <= 3;
    const withSale = { ...enriched, keyTxAmt: lowestPrice };
    const hit = isBargain(withSale, config);
    return {
      hit,
      reason: hit ? "低价" : "未达低价",
      game: withSale,
      price: lowestPrice,
      average,
      stock: lowestStock,
      secondPrice,
      scarce,
    };
  }

  async function runQuery() {
    if (querying) return;
    const config = parseBargainConfig({
      minNormalPrice: minNormalInput?.value,
      absLowPrice: absLowInput?.value,
      discountRatio: ratioInput?.value,
      amountCap: amountCapInput?.value,
    });
    const region = resolveRegion();
    const generation = ++queryGeneration;
    queryAbortController?.abort();
    queryAbortController = new AbortController();
    const signal = queryAbortController.signal;
    rateLimited = false;
    const pageCount = Math.max(1, Math.floor(parseThreshold(pageCountInput?.value) ?? 1));
    activePageCount = pageCount;
    const currentPageNumber = Number(vm?.searchForm?.pageNumber) || 1;
    const startPage = Math.max(1, Math.floor(parseThreshold(startPageInput?.value) ?? 1));
    const selectedSort = sortSelect?.value || "";
    const sortParts = selectedSort ? selectedSort.split(":") : [];
    const sortField = sortParts[0] || "";
    const sortOrder = sortParts[1] || "asc";
    const useSort = Boolean(sortField);
    const basePage = useSort ? startPage : currentPageNumber;
    activeBasePageNumber = basePage;
    activeLastCheckedPage = basePage;
    activeRequestCount = 0;
    const searchForm = vm?.searchForm || {};
    const pageSize = Number(searchForm.pageSize) || 30;
    let firstPageGames;
    if (useSort) {
      activeRequestCount += 1;
      const response = await client.fetchSteamGameKeyHot({ ...searchForm, sort: sortField, order: sortOrder, pageNumber: basePage, pageSize }, { signal });
      firstPageGames = response?.content ?? response?.result?.content ?? [];
    } else {
      firstPageGames = gameList();
    }
    const firstPageCount = firstPageGames.length;
    renderProgress(0, firstPageCount);
    const useFilter = useFilterCheckbox?.checked !== false;
    const activeSpeed = speedSelect?.value || getValue?.(BARGAIN_SCAN_SPEED_KEY, "normal") || "normal";
    const speedPreset = SPEED_PRESETS[activeSpeed] || SPEED_PRESETS.normal;
    const games = [];
    const seenGameIds = new Set();
    const onlyReviewed = getValue?.(BARGAIN_SCAN_ONLY_REVIEWED_STORAGE_KEY, false) === true;
    const appendGame = (game, cardIndex) => {
      const gameId = gameIdOf(game);
      if (gameId !== null && gameId !== undefined && gameId !== "") {
        if (seenGameIds.has(gameId)) return;
        seenGameIds.add(gameId);
      }
      if (onlyReviewed && !hasSteamReviews(game)) return;
      games.push({ game, cardIndex });
    };
    if (useFilter && typeof shouldShow === "function") {
      firstPageGames.forEach((game, index) => {
        if (shouldShow(game)) appendGame(game, index);
      });
    } else {
      firstPageGames.forEach((game, index) => appendGame(game, index));
    }
    if (pageCount > 1 && client?.fetchSteamGameKeyHot) {
      for (let pageNumber = basePage + 1; pageNumber <= basePage + pageCount - 1; pageNumber += 1) {
        try {
          activeRequestCount += 1;
          const pageResponse = await client.fetchSteamGameKeyHot(useSort
            ? { ...searchForm, sort: sortField, order: sortOrder, pageNumber, pageSize }
            : { ...searchForm, pageNumber, pageSize }, { signal });
          activeLastCheckedPage = pageNumber;
          const pageGames = pageResponse?.content ?? pageResponse?.result?.content ?? [];
          if (!Array.isArray(pageGames) || pageGames.length === 0) break;
          const usableGames = useFilter && typeof shouldShow === "function"
            ? pageGames.filter((game) => shouldShow(game))
            : pageGames;
          if (usableGames.length > 0) usableGames.forEach((game) => appendGame(game, -1));
        } catch {
          break;
        }
        await waitFor(speedPreset.min);
      }
    }
    const total = games.length;
    renderProgress(0, total);
    if (!total) return;
    querying = true;
    closeWaiters = [];
    let completed = 0;
    let nextIndex = 0;

    async function worker() {
      while (querying && generation === queryGeneration && !rateLimited) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= total) return;
        const entry = games[index];
        const game = entry.game;
        let result;
        if (client?.isTokenInvalid?.()) {
          result = { hit: false, reason: "AccessToken 已失效" };
          querying = false;
        } else {
          const closePromise = new Promise((resolve) => closeWaiters.push(resolve));
          try {
            const outcome = await Promise.race([
              queryGame(game, region, config, signal).then((value) => ({ closed: false, value })),
              closePromise.then(() => ({ closed: true })),
            ]);
            if (outcome.closed) return;
            result = outcome.value;
          } catch (error) {
            if (isRateLimitError(error)) {
              rateLimited = true;
              querying = false;
              result = { hit: false, reason: "疑似被限流" };
            } else {
              result = { hit: false, reason: error?.message || String(error) };
            }
          }
        }
        if (generation !== queryGeneration) return;
        completed += 1;
        renderProgress(completed, total);
        renderRow(index, game, result, region);
        if (entry.cardIndex >= 0) renderMarker(entry.cardIndex, result);
        if (client?.isTokenInvalid?.()) querying = false;
        if (querying && !rateLimited) {
          const delay = speedPreset.min
            + Math.random() * (speedPreset.max - speedPreset.min);
          await waitFor(delay);
        }
      }
    }

    await Promise.all(Array.from({ length: QUERY_CONCURRENCY }, () => worker()));
    querying = false;
    if (generation !== queryGeneration) return;
    renderProgress(total, total);
    scanPanel?.applyFilter();
    if (client?.isTokenInvalid?.()) {
      scanPanel?.renderProgress("已停止：AccessToken 已失效，请重新登录后刷新页面", { color: "#cb2634", bold: true });
    }
    if (rateLimited) {
      scanPanel?.renderProgress("已停止：疑似被限流，请降低页数或稍后再试", { color: "#cb2634", bold: true });
    }
  }

  let configPanel = null;

  function persistInputs() {
    setValue?.("steamPyPlusBargainMinNormalPrice", minNormalInput?.value ?? "");
    setValue?.("steamPyPlusBargainAbsLowPrice", absLowInput?.value ?? "");
    setValue?.("steamPyPlusBargainDiscountRatio", ratioInput?.value ?? "");
    setValue?.("steamPyPlusBargainAmountCap", amountCapInput?.value ?? "");
    setValue?.("steamPyPlusBargainPageCount", pageCountInput?.value ?? "");
    setValue?.("steamPyPlusBargainStartPage", startPageInput?.value ?? "");
    setValue?.(BARGAIN_SCAN_USE_FILTER_KEY, useFilterCheckbox?.checked ? "1" : "0");
    setValue?.(BARGAIN_SCAN_SPEED_KEY, speedSelect?.value || "normal");
    setValue?.(BARGAIN_SCAN_SORT_STORAGE_KEY, sortSelect?.value ?? "");
  }

  function restoreInputs() {
    const minNormal = getValue?.("steamPyPlusBargainMinNormalPrice", String(DEFAULT_MIN_NORMAL_PRICE));
    const absLow = getValue?.("steamPyPlusBargainAbsLowPrice", String(DEFAULT_ABS_LOW_PRICE));
    const ratio = getValue?.("steamPyPlusBargainDiscountRatio", String(DEFAULT_DISCOUNT_RATIO));
    const amountCap = getValue?.("steamPyPlusBargainAmountCap", "");
    const pageCount = getValue?.("steamPyPlusBargainPageCount", "1");
    const startPage = getValue?.("steamPyPlusBargainStartPage", "");
    const sort = getValue?.(BARGAIN_SCAN_SORT_STORAGE_KEY, "");
    if (minNormalInput) minNormalInput.value = String(minNormal ?? "");
    if (absLowInput) absLowInput.value = String(absLow ?? "");
    if (ratioInput) ratioInput.value = String(ratio ?? "");
    if (amountCapInput) amountCapInput.value = String(amountCap ?? "");
    if (pageCountInput) pageCountInput.value = String(pageCount ?? "");
    if (startPageInput) startPageInput.value = String(startPage ?? "");
    if (useFilterCheckbox) useFilterCheckbox.checked = getValue?.(BARGAIN_SCAN_USE_FILTER_KEY, "1") !== "0";
    if (speedSelect) speedSelect.value = getValue?.(BARGAIN_SCAN_SPEED_KEY, "normal") || "normal";
    if (sortSelect) sortSelect.value = sort || "";
  }

  function createConfigInput(id, type, placeholder, title, style) {
    const input = document.createElement("input");
    input.id = id;
    input.type = type;
    input.placeholder = placeholder;
    input.title = title;
    input.style.cssText = style;
    return input;
  }

  function openConfigPanel() {
    if (configPanel) return;
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;z-index:10000;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.38);";
    const dialog = document.createElement("section");
    dialog.style.cssText = "width:min(5.2rem,92vw);padding:.2rem;border-radius:.08rem;background:#fff;color:#17233d;box-sizing:border-box;";
    const title = document.createElement("h3");
    title.style.cssText = "margin:0 0 .16rem;font-size:.18rem;";
    title.textContent = "捡漏扫描参数";
    const fieldStyle = "display:flex;align-items:center;justify-content:space-between;gap:.1rem;margin-bottom:.1rem;font-size:.13rem;";
    const inputStyle = "width:2.4rem;height:.3rem;padding:0 .08rem;border:1px solid #dcdee2;border-radius:.04rem;font-size:.13rem;color:#17233d;box-sizing:border-box;";
    const fields = document.createElement("div");
    const makeField = (labelText, input) => {
      const label = document.createElement("label");
      label.style.cssText = fieldStyle;
      const span = document.createElement("span");
      span.textContent = labelText;
      label.append(span, input);
      return label;
    };
    minNormalInput = createConfigInput(BARGAIN_SCAN_MIN_NORMAL_INPUT_ID, "number", "0.6", "平时价 = SteamPy 历史平均成交价（keyAveAmt），需达到该金额才扫描（默认 0.6）", inputStyle);
    absLowInput = createConfigInput(BARGAIN_SCAN_ABS_LOW_INPUT_ID, "number", "0.1", "当前最低挂单价（keyTxAmt）低于该金额即命中（默认 0.1）", inputStyle);
    ratioInput = createConfigInput(BARGAIN_SCAN_RATIO_INPUT_ID, "number", "20", "当前最低挂单价不高于历史均价的该百分比即命中（默认 20%）", inputStyle);
    amountCapInput = createConfigInput(BARGAIN_SCAN_AMOUNT_CAP_INPUT_ID, "number", "留空", "当前最低挂单价不高于该金额即命中（可留空）", inputStyle);
    pageCountInput = createConfigInput(BARGAIN_SCAN_PAGE_COUNT_INPUT_ID, "number", "1", "扫描的游戏页数，留空为 1（仅当前页）", inputStyle);
    startPageInput = createConfigInput(BARGAIN_SCAN_START_PAGE_INPUT_ID, "number", "1", "起始页号，留空为 1；选择非“页面排序”时从该页开始请求", inputStyle);
    speedSelect = document.createElement("select");
    speedSelect.id = BARGAIN_SCAN_SPEED_INPUT_ID;
    speedSelect.title = "请求间隔档位：快速较快但有风控风险，标准兼顾速度与安全，保守最安全";
    speedSelect.style.cssText = inputStyle;
    Object.entries(SPEED_PRESETS).forEach(([value, preset]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = `${preset.label}（${preset.min}-${preset.max}ms）`;
      speedSelect.append(option);
    });
    sortSelect = document.createElement("select");
    sortSelect.id = BARGAIN_SCAN_SORT_INPUT_ID;
    sortSelect.title = "按该字段重新请求游戏列表（选择非“页面排序”时从起始页号开始请求）";
    sortSelect.style.cssText = inputStyle;
    SORT_OPTIONS.forEach((opt) => {
      const option = document.createElement("option");
      option.value = opt.value;
      option.textContent = opt.label;
      sortSelect.append(option);
    });
    fields.append(
      makeField("平时价下限（元）", minNormalInput),
      makeField("绝对低价（元）", absLowInput),
      makeField("折扣比率（%）", ratioInput),
      makeField("额度上限（元，可空）", amountCapInput),
      makeField("起始页号", startPageInput),
      makeField("扫描页数", pageCountInput),
      makeField("请求速度", speedSelect),
      makeField("排序方式", sortSelect),
    );
    const hint = document.createElement("p");
    hint.style.cssText = "margin:.1rem 0 0;font-size:.12rem;color:#999;";
    hint.textContent = "“平时价”指 SteamPy 历史平均成交价（keyAveAmt），来自游戏详情，不是 Steam 原价；“当前价”指 SteamPy 当前最低挂单价（keyTxAmt）。命中条件：keyAveAmt ≥ 平时价下限，且当前价 ≤ 绝对低价，或 ≤ keyAveAmt × 折扣比率，或 ≤ 额度上限（三者满足任一）。";
    const filterOption = document.createElement("label");
    filterOption.style.cssText = "display:flex;align-items:center;gap:.05rem;margin:.08rem 0 0;font-size:.12rem;color:#17233d;cursor:pointer;";
    useFilterCheckbox = document.createElement("input");
    useFilterCheckbox.type = "checkbox";
    useFilterCheckbox.title = "跨页扫描时遵循当前 DLC/价格/已拥有过滤，减少无效请求（默认开启）";
    useFilterCheckbox.style.cssText = "margin:0;cursor:pointer;";
    filterOption.append(useFilterCheckbox, document.createTextNode("遵循当前 DLC/价格筛选（减少请求）"));
    onlyReviewedCheckbox = document.createElement("input");
    onlyReviewedCheckbox.type = "checkbox";
    onlyReviewedCheckbox.title = "跳过没有 Steam 评价的游戏，减少请求数";
    onlyReviewedCheckbox.style.cssText = "margin:0;cursor:pointer;";
    onlyReviewedCheckbox.checked = getValue?.(BARGAIN_SCAN_ONLY_REVIEWED_STORAGE_KEY, false) === true;
    onlyReviewedCheckbox.addEventListener("change", () => {
      setValue?.(BARGAIN_SCAN_ONLY_REVIEWED_STORAGE_KEY, onlyReviewedCheckbox.checked);
    });
    const onlyReviewedOption = document.createElement("label");
    onlyReviewedOption.style.cssText = "display:flex;align-items:center;gap:.05rem;margin:.08rem 0 0;font-size:.12rem;color:#17233d;cursor:pointer;";
    onlyReviewedOption.append(onlyReviewedCheckbox, document.createTextNode("只扫描有 Steam 评价的游戏（减少请求）"));
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;align-items:center;gap:.1rem;margin-top:.16rem;";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "ivu-btn ivu-btn-default ivu-btn-sm";
    reset.textContent = "重置默认值";
    reset.title = "将参数恢复为默认：平时价下限 0.6、绝对低价 0.1、折扣比率 20%、额度上限留空、页数 1、请求速度标准";
    reset.style.cssText = "margin-right:auto;";
    reset.addEventListener("click", () => {
      if (minNormalInput) minNormalInput.value = String(DEFAULT_MIN_NORMAL_PRICE);
      if (absLowInput) absLowInput.value = String(DEFAULT_ABS_LOW_PRICE);
      if (ratioInput) ratioInput.value = String(DEFAULT_DISCOUNT_RATIO);
      if (amountCapInput) amountCapInput.value = "";
      if (pageCountInput) pageCountInput.value = "1";
      if (startPageInput) startPageInput.value = "";
      if (useFilterCheckbox) useFilterCheckbox.checked = true;
      if (onlyReviewedCheckbox) onlyReviewedCheckbox.checked = false;
      if (speedSelect) speedSelect.value = "normal";
      if (sortSelect) sortSelect.value = "";
      persistInputs();
    });
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "ivu-btn ivu-btn-default ivu-btn-sm";
    cancel.textContent = "取消";
    cancel.addEventListener("click", closeConfigPanel);
    const start = document.createElement("button");
    start.type = "button";
    start.className = "ivu-btn ivu-btn-primary ivu-btn-sm";
    start.textContent = "开始扫描";
    start.addEventListener("click", runScan);
    actions.append(reset, cancel, start);
    dialog.append(title, fields, hint, filterOption, onlyReviewedOption, actions);
    overlay.append(dialog);
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        runScan();
      }
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeConfigPanel();
    });
    document.body.append(overlay);
    configPanel = overlay;
    restoreInputs();
  }

  function closeConfigPanel() {
    configPanel?.remove();
    configPanel = null;
  }

  function runScan() {
    if (querying) return;
    persistInputs();
    closeConfigPanel();
    clearMarkers();
    scanPanel = createScanPanel({
      title: "捡漏扫描",
      panelId: BARGAIN_SCAN_PANEL_ID,
      columns: [
        { label: "游戏", key: "name", title: "点击按游戏排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "评价", key: "rating", title: "点击按评价排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "想要", key: "wanted", title: "点击按想要排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "平时价", key: "average", title: "点击按平时价排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "当前价", key: "price", title: "点击按当前价排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "折扣", key: "ratio", title: "点击排序：默认升序（折扣百分比最低在前），再点切换；新增结果自动排序" },
        { label: "状态", key: "status", title: "点击按状态排序（默认升序，再点切换；新增结果自动排序）" },
      ],
      checkboxLabel: "仅显示命中",
      checkboxStorageKey: BARGAIN_SCAN_HIT_ONLY_STORAGE_KEY,
      getValue,
      setValue,
    });
    scanPanel.open();
    attachSortHandlers();
    runQuery();
  }

  function mountButton() {
    if (button?.isConnected) return true;
    const anchor = document.querySelector(FILTER_ANCHOR_SELECTOR);
    if (!anchor) return false;
    document.getElementById(BARGAIN_SCAN_BUTTON_ID)?.remove();
    button = document.createElement("button");
    button.id = BARGAIN_SCAN_BUTTON_ID;
    button.type = "button";
    button.className = "ivu-btn ivu-btn-default ivu-btn-sm";
    button.textContent = "捡漏扫描";
    button.title = "找出平时价格不低、但现在出现明显低价挂单的游戏：历史均价需不低于“平时价”，且当前最低挂单价低于绝对价、比率或额度门限之一。";
    button.style.cssText = "margin-left:.08rem;";
    button.addEventListener("click", openConfigPanel);
    anchor.append(button);
    return true;
  }

  function start(nextVm) {
    if (vm && vm !== nextVm) cleanup();
    vm = nextVm;
    if (!vm) return;
    mountButton();
  }

  function cleanup() {
    queryGeneration += 1;
    querying = false;
    queryAbortController?.abort();
    queryAbortController = null;
    clearMarkers();
    closeConfigPanel();
    scanPanel?.close();
    scanPanel = null;
    button?.remove();
    button = null;
    minNormalInput = null;
    absLowInput = null;
    ratioInput = null;
    amountCapInput = null;
    pageCountInput = null;
    startPageInput = null;
    onlyReviewedCheckbox = null;
    vm = null;
  }

  return { cleanup, clearMarkers, start };
}