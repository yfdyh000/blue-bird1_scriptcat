import {
  appendGameLinks,
  appendTrackerActions,
  createScanPanel,
  createSortController,
  formatPrice,
  gameIdOf,
  gameNameOf,
  hasSteamReviews,
  injectSteamLinkVisitedStyle,
  normalizeSteamPyRegion,
  parseThreshold,
  renderScanMarker,
  steamRatingLabel,
  waitFor,
} from "./steampy-plus-scan-panel.js";

export { normalizeSteamPyRegion, parseThreshold };

const LOWEST_LISTING_BUTTON_ID = "steamPyPlusLowestListingPriceButton";
const LOWEST_LISTING_THRESHOLD_INPUT_ID = "steamPyPlusLowestListingPriceThreshold";
const LOWEST_LISTING_MAX_OUT_OF_POCKET_INPUT_ID = "steamPyPlusLowestListingPriceMaxOutOfPocket";
const LOWEST_LISTING_PAGE_COUNT_INPUT_ID = "steamPyPlusLowestListingPageCount";
const LOWEST_LISTING_START_PAGE_INPUT_ID = "steamPyPlusLowestListingStartPage";
const LOWEST_LISTING_THRESHOLD_STORAGE_KEY = "steamPyPlusLowestListingThreshold";
const LOWEST_LISTING_MAX_OUT_OF_POCKET_STORAGE_KEY = "steamPyPlusLowestListingMaxOutOfPocket";
const LOWEST_LISTING_QUALIFY_ONLY_STORAGE_KEY = "steamPyPlusLowestListingQualifyOnly";
const LOWEST_LISTING_PAGE_COUNT_STORAGE_KEY = "steamPyPlusLowestListingPageCount";
const LOWEST_LISTING_START_PAGE_STORAGE_KEY = "steamPyPlusLowestListingStartPage";
const LOWEST_LISTING_ONLY_REVIEWED_STORAGE_KEY = "steamPyPlusLowestListingOnlyReviewed";
const LOWEST_LISTING_FILTER_EXTRA_PAGES_STORAGE_KEY = "steamPyPlusLowestListingFilterExtraPages";
const LOWEST_LISTING_FILTER_EXTRA_PAGES_MENU_ID = "steam-py-plus-lowest-filter-extra-pages";
const DEFAULT_FILTER_EXTRA_PAGES = true;
const LOWEST_LISTING_SORT_STORAGE_KEY = "steamPyPlusLowestListingSort";
const LOWEST_LISTING_SORT_INPUT_ID = "steamPyPlusLowestListingSort";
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
const STEAM_LINK_CLASS = "steamPyPlusVisitedSteamLink";
const LOWEST_LISTING_PANEL_ID = "steamPyPlusLowestListingPricePanel";
const LOWEST_LISTING_MARKER_ATTR = "data-steam-py-plus-lowest-price";
const GAME_BLOCK_SELECTOR = ".gameblock";
const QUERY_CONCURRENCY = 2;
const QUERY_INTERVAL_MIN_MS = 300;
const QUERY_INTERVAL_MAX_MS = 600;
const EXTRA_PAGES = 3;
const DEFAULT_THRESHOLD = "";
const DEFAULT_MAX_OUT_OF_POCKET = "";
const DEFAULT_PAGE_COUNT = "1";

export function isAllBelowThreshold(games, threshold) {
  if (threshold === null || threshold === undefined) return false;
  if (!Array.isArray(games) || games.length === 0) return false;
  return games.every((game) => Number(game?.keyPrice) < Number(threshold));
}

export function isPriceInRange(price, threshold, maxPrice) {
  const number = Number(price);
  return (
    Number.isFinite(number)
    && number >= Number(threshold)
    && number <= Number(maxPrice)
  );
}

export function parseInRangeListing(content, threshold, maxPrice) {
  if (!Array.isArray(content)) return null;
  const found = content
    .filter((item) => Number(item?.stock ?? 1) > 0)
    .map((item) => ({ price: Number(item?.keyPrice), stock: Number(item?.stock ?? 1) }))
    .filter((item) => Number.isFinite(item.price) && isPriceInRange(item.price, threshold, maxPrice))
    .sort((first, second) => first.price - second.price);
  return found[0] || null;
}

export function parseLowestInStockListing(content) {
  if (!Array.isArray(content)) return null;
  const available = content
    .filter((item) => Number(item?.keyPrice) > 0 && Number(item?.stock ?? 1) > 0)
    .sort((first, second) => Number(first.keyPrice) - Number(second.keyPrice));
  const lowest = available[0];
  if (!lowest) return null;
  return {
    lowestPrice: Number(lowest.keyPrice),
    stock: Number(lowest.stock ?? 1),
    sold: Number(lowest.sold ?? 0),
  };
}

export function createSteamPyLowestListingPriceController({
  client,
  gameTracker = null,
  shouldShow = null,
  getValue = GM_getValue,
  setValue = GM_setValue,
} = {}) {
  let vm = null;
  let button = null;
  let thresholdInput = null;
  let maxOutOfPocketInput = null;
  let pageCountInput = null;
  let startPageInput = null;
  let onlyReviewedCheckbox = null;
  let sortSelect = null;
  let configPanel = null;
  let scanPanel = null;
  let querying = false;
  let queryGeneration = 0;
  let activePageCount = 1;
  let activeFilterExtraPages = true;
  let activeLastCheckedPage = 1;
  let activeBasePageNumber = 1;
  let activeRequestCount = 0;
  let activeTotalRequests = 0;
  let queryAbortController = null;
  let closeWaiters = [];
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

  function isFilterExtraPagesEnabled() {
    return Boolean(getValue?.(LOWEST_LISTING_FILTER_EXTRA_PAGES_STORAGE_KEY, DEFAULT_FILTER_EXTRA_PAGES));
  }

  function registerMenu() {
    if (typeof GM_registerMenuCommand !== "function") return;
    const enabled = isFilterExtraPagesEnabled();
    GM_registerMenuCommand(
      `跨页套用价格筛选：${enabled ? "已开启（点击关闭）" : "已关闭（点击开启）"}`,
      () => {
        const next = !isFilterExtraPagesEnabled();
        setValue?.(LOWEST_LISTING_FILTER_EXTRA_PAGES_STORAGE_KEY, next);
        if (typeof GM_notification === "function") {
          GM_notification(`跨页套用价格筛选已${next ? "开启" : "关闭"}`);
        }
      },
      { id: LOWEST_LISTING_FILTER_EXTRA_PAGES_MENU_ID },
    );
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
    document.querySelectorAll(`[${LOWEST_LISTING_MARKER_ATTR}]`).forEach((marker) => marker.remove());
  }

  function renderMarker(index, result) {
    const block = gameBlocks()[index];
    if (!block) return;
    let text;
    let color;
    if (result.ok) {
      text = `✓ 可用 ${formatPrice(result.price)}`;
      color = "#16a34a";
    } else if (result.skip) {
      text = "页面价过高";
      color = "#999";
    } else {
      text = result.error || "查询失败";
      color = "#f59e0b";
    }
    renderScanMarker({ block, markerAttr: LOWEST_LISTING_MARKER_ATTR, text, color });
  }

  function renderProgress(completed, total) {
    const tbody = scanPanel?.getTbody();
    const qualifyCount = tbody ? [...tbody.querySelectorAll("tr[data-qualify='1']")].length : 0;
    const currentPage = Math.max(1, activeLastCheckedPage - activeBasePageNumber + 1);
    const filterLabel = activeFilterExtraPages ? "开" : "关";
    const done = completed >= total;
    scanPanel?.renderProgress(
      `${done ? "✅" : "⏳"} 已处理 ${completed}/${total} · 可用 ${qualifyCount} · 第 ${currentPage}/${activePageCount} 页 · 筛选 ${filterLabel} · 请求 ${activeRequestCount}/${activeTotalRequests}`,
      { color: done ? "#16a34a" : "#2d8cf0", bold: done },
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
    const qualify = result.ok;
    row.dataset.qualify = qualify ? "1" : "0";
    row.dataset.sortName = gameNameOf(game);
    row.dataset.sortRating = Number(game?.rating) || 0;
    row.dataset.sortPrice = result.ok ? Number(result.price) || 0 : (Number(result.lowestPrice) || 0);
    row.dataset.sortStatus = qualify ? 0 : 1;
    const wantedStatus = gameTracker?.getStatus({ appId: game?.appId, gameId: gameIdOf(game) }) === "wanted";
    row.dataset.sortWanted = wantedStatus ? 1 : 0;
    const name = document.createElement("td");
    name.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;vertical-align:top;";
    const nameInner = document.createElement("div");
    nameInner.style.cssText = "display:flex;align-items:flex-start;height:100%;";
    name.append(nameInner);
    appendGameLinks(nameInner, game, region);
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
    const price = document.createElement("td");
    price.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;font-weight:bold;";
    const status = document.createElement("td");
    status.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;";
    if (result.ok) {
      price.textContent = formatPrice(result.price);
      status.textContent = "✓ 可用";
      status.style.color = "#16a34a";
    } else if (result.skip) {
      price.textContent = "--";
      status.textContent = "页面价过高";
      status.style.color = "#999";
    } else {
      const lowest = result.lowestPrice !== null && result.lowestPrice !== undefined
        ? formatPrice(result.lowestPrice)
        : null;
      const qualifying = result.lowestQualifyingPrice !== null && result.lowestQualifyingPrice !== undefined
        ? formatPrice(result.lowestQualifyingPrice)
        : null;
      if (lowest && qualifying) {
        price.textContent = `最低 ${lowest} · 达门槛最低价 ${qualifying}`;
      } else if (lowest) {
        price.textContent = `最低 ${lowest}`;
      } else {
        price.textContent = "--";
      }
      status.textContent = result.error || "查询失败";
      status.style.color = "#f59e0b";
    }
    appendTrackerActions(status, game, gameTracker);
    row.append(name, rating, wanted, price, status);
    row.style.display = "";
    scanPanel?.applyFilter();
    if (sortController.activeSortColumn) sortController.sortTableRows();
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

  async function queryGame(game, region, threshold, maxPrice, signal) {
    const gameId = gameIdOf(game);
    if (gameId === null || gameId === undefined || gameId === "") {
      return { ok: false, error: "缺少 gameId" };
    }
    activeRequestCount += 1;
    const firstResponse = await client.fetchKeySaleList({ region, gameId, signal });
    const firstContent = firstResponse?.content ?? firstResponse?.result?.content ?? firstResponse?.result ?? firstResponse;
    const firstListings = Array.isArray(firstContent) ? firstContent : [];
    const foundInFirst = parseInRangeListing(firstListings, threshold, maxPrice);
    if (foundInFirst) {
      return { ok: true, price: foundInFirst.price, stock: foundInFirst.stock, source: "listSale" };
    }
    const listings = [...firstListings];
    const hasQualifyingPrice = firstListings.some((item) => Number(item?.keyPrice) >= threshold);
    if (hasQualifyingPrice) {
      for (let pageNumber = 2; pageNumber <= EXTRA_PAGES; pageNumber += 1) {
        try {
          activeRequestCount += 1;
          const pageResponse = await client.fetchKeySaleList({ region, gameId, pageNumber, signal });
          const pageContent = pageResponse?.content ?? pageResponse?.result?.content ?? pageResponse?.result ?? pageResponse;
          const pageListings = Array.isArray(pageContent) ? pageContent : [];
          if (!pageListings.length) break;
          listings.push(...pageListings);
          const found = parseInRangeListing(pageListings, threshold, maxPrice);
          if (found) {
            return { ok: true, price: found.price, stock: found.stock, source: "listSale" };
          }
        } catch {
          break;
        }
        await waitFor(QUERY_INTERVAL_MIN_MS);
      }
    }
    const lowest = parseLowestInStockListing(listings);
    const qualifying = parseInRangeListing(listings, threshold, Infinity);
    return {
      ok: false,
      error: "无达标挂单",
      lowestPrice: lowest?.lowestPrice ?? null,
      lowestQualifyingPrice: qualifying?.price ?? null,
    };
  }

  async function runQuery() {
    if (querying) return;
    const threshold = parseThreshold(thresholdInput?.value);
    const maxOutOfPocket = parseThreshold(maxOutOfPocketInput?.value);
    const maxPrice = maxOutOfPocket === null ? Infinity : (threshold ?? 0) + maxOutOfPocket;
    const region = resolveRegion();
    const generation = ++queryGeneration;
    queryAbortController?.abort();
    queryAbortController = new AbortController();
    const signal = queryAbortController.signal;
    if (threshold === null) {
      scanPanel?.renderProgress("请先输入满减门槛金额", { color: "#cb2634", bold: true });
      return;
    }
    const pageCount = Math.max(1, Math.floor(parseThreshold(pageCountInput?.value) ?? 1));
    activePageCount = pageCount;
    activeFilterExtraPages = isFilterExtraPagesEnabled();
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
    renderProgress(0, 0);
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
    const games = [];
    const seenGameIds = new Set();
    const onlyReviewed = getValue?.(LOWEST_LISTING_ONLY_REVIEWED_STORAGE_KEY, false) === true;
    const appendGame = (game, cardIndex) => {
      const gameId = gameIdOf(game);
      if (gameId !== null && gameId !== undefined && gameId !== "") {
        if (seenGameIds.has(gameId)) return;
        seenGameIds.add(gameId);
      }
      if (onlyReviewed && !hasSteamReviews(game)) return;
      games.push({ game, cardIndex });
    };
    firstPageGames.forEach((game, index) => appendGame(game, index));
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
          const usableGames = !activeFilterExtraPages || typeof shouldShow !== "function"
            ? pageGames
            : pageGames.filter((game) => shouldShow(game));
          if (usableGames.length > 0) usableGames.forEach((game) => appendGame(game));
        } catch {
          break;
        }
        await waitFor(QUERY_INTERVAL_MIN_MS);
      }
    }
    const total = games.length;
    activeTotalRequests = total * EXTRA_PAGES + (pageCount > 1 ? pageCount - 1 : 0) + (useSort ? 1 : 0);
    renderProgress(0, total);
    if (!total) return;
    querying = true;
    closeWaiters = [];
    let completed = 0;
    let nextIndex = 0;

    async function worker() {
      while (querying && generation === queryGeneration) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= total) return;
        const entry = games[index];
        const game = entry.game;
        let result;
        if (client?.isTokenInvalid?.()) {
          result = { ok: false, error: "AccessToken 已失效" };
          querying = false;
        } else {
          const closePromise = new Promise((resolve) => closeWaiters.push(resolve));
          try {
            const outcome = await Promise.race([
              queryGame(game, region, threshold, maxPrice, signal).then((value) => ({ closed: false, value })),
              closePromise.then(() => ({ closed: true })),
            ]);
            if (outcome.closed) return;
            result = outcome.value;
          } catch (error) {
            result = { ok: false, error: error?.message || String(error) };
          }
        }
        if (generation !== queryGeneration) return;
        completed += 1;
        renderProgress(completed, total);
        renderRow(index, game, result, region);
        if (entry.cardIndex >= 0) renderMarker(entry.cardIndex, result);
        if (client?.isTokenInvalid?.()) querying = false;
        if (querying) {
          const delay = QUERY_INTERVAL_MIN_MS
            + Math.random() * (QUERY_INTERVAL_MAX_MS - QUERY_INTERVAL_MIN_MS);
          await waitFor(delay);
        }
      }
    }

    await Promise.all(Array.from({ length: QUERY_CONCURRENCY }, () => worker()));
    querying = false;
    if (generation !== queryGeneration) return;
    activeTotalRequests = activeRequestCount;
    renderProgress(total, total);
    scanPanel?.applyFilter();
    if (client?.isTokenInvalid?.()) {
      scanPanel?.renderProgress("已停止：AccessToken 已失效，请重新登录后刷新页面", { color: "#cb2634", bold: true });
    }
  }

  function persistInputs() {
    setValue?.(LOWEST_LISTING_THRESHOLD_STORAGE_KEY, thresholdInput?.value ?? "");
    setValue?.(LOWEST_LISTING_MAX_OUT_OF_POCKET_STORAGE_KEY, maxOutOfPocketInput?.value ?? "");
    setValue?.(LOWEST_LISTING_PAGE_COUNT_STORAGE_KEY, pageCountInput?.value ?? "");
    setValue?.(LOWEST_LISTING_START_PAGE_STORAGE_KEY, startPageInput?.value ?? "");
    setValue?.(LOWEST_LISTING_SORT_STORAGE_KEY, sortSelect?.value ?? "");
  }

  function restoreInputs() {
    const threshold = getValue?.(LOWEST_LISTING_THRESHOLD_STORAGE_KEY, "");
    const maxOutOfPocket = getValue?.(LOWEST_LISTING_MAX_OUT_OF_POCKET_STORAGE_KEY, "");
    const pageCount = getValue?.(LOWEST_LISTING_PAGE_COUNT_STORAGE_KEY, "");
    const startPage = getValue?.(LOWEST_LISTING_START_PAGE_STORAGE_KEY, "");
    const sort = getValue?.(LOWEST_LISTING_SORT_STORAGE_KEY, "");
    if (thresholdInput) thresholdInput.value = String(threshold ?? "");
    if (maxOutOfPocketInput) maxOutOfPocketInput.value = String(maxOutOfPocket ?? "");
    if (pageCountInput) pageCountInput.value = String(pageCount ?? "");
    if (startPageInput) startPageInput.value = String(startPage ?? "");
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
    title.textContent = "满减可用挂单参数";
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
    thresholdInput = createConfigInput(LOWEST_LISTING_THRESHOLD_INPUT_ID, "number", "如 20", "挂单价格需达到该金额才能使用满减券", inputStyle);
    maxOutOfPocketInput = createConfigInput(LOWEST_LISTING_MAX_OUT_OF_POCKET_INPUT_ID, "number", "可留空", "用券后自付金额上限（挂单价上限 = 满减门槛 + 自付上限），留空表示不设上限", inputStyle);
    pageCountInput = createConfigInput(LOWEST_LISTING_PAGE_COUNT_INPUT_ID, "number", "1", "查询的游戏页数，留空为 1（仅当前页）；大于 1 时会自动继续查后续页游戏", inputStyle);
    startPageInput = createConfigInput(LOWEST_LISTING_START_PAGE_INPUT_ID, "number", "1", "起始页号，留空为 1；选择非“页面排序”时从该页开始请求", inputStyle);
    sortSelect = document.createElement("select");
    sortSelect.id = LOWEST_LISTING_SORT_INPUT_ID;
    sortSelect.title = "按该字段重新请求游戏列表（选择非“页面排序”时从起始页号开始请求）";
    sortSelect.style.cssText = inputStyle;
    SORT_OPTIONS.forEach((opt) => {
      const option = document.createElement("option");
      option.value = opt.value;
      option.textContent = opt.label;
      sortSelect.append(option);
    });
    fields.append(
      makeField("满减门槛（元）", thresholdInput),
      makeField("自付上限（元，可空）", maxOutOfPocketInput),
      makeField("起始页号", startPageInput),
      makeField("查询页数", pageCountInput),
      makeField("排序方式", sortSelect),
    );
    const hint = document.createElement("p");
    hint.style.cssText = "margin:.1rem 0 0;font-size:.12rem;color:#999;";
    hint.textContent = "查找挂单价达到“满减门槛”、用券后自付不超“门槛+自付上限”的有库存挂单。结果标注在卡片上并以面板列出。";
    onlyReviewedCheckbox = document.createElement("input");
    onlyReviewedCheckbox.type = "checkbox";
    onlyReviewedCheckbox.title = "跳过没有 Steam 评价的游戏，减少请求数";
    onlyReviewedCheckbox.style.cssText = "margin:0;cursor:pointer;";
    onlyReviewedCheckbox.checked = getValue?.(LOWEST_LISTING_ONLY_REVIEWED_STORAGE_KEY, false) === true;
    onlyReviewedCheckbox.addEventListener("change", () => {
      setValue?.(LOWEST_LISTING_ONLY_REVIEWED_STORAGE_KEY, onlyReviewedCheckbox.checked);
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
    reset.title = "将参数恢复为默认：满减门槛留空、自付上限留空、页数 1";
    reset.style.cssText = "margin-right:auto;";
    reset.addEventListener("click", () => {
      if (thresholdInput) thresholdInput.value = DEFAULT_THRESHOLD;
      if (maxOutOfPocketInput) maxOutOfPocketInput.value = DEFAULT_MAX_OUT_OF_POCKET;
      if (pageCountInput) pageCountInput.value = DEFAULT_PAGE_COUNT;
      if (startPageInput) startPageInput.value = "";
      if (onlyReviewedCheckbox) onlyReviewedCheckbox.checked = false;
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
    start.textContent = "开始查询";
    start.addEventListener("click", runScan);
    actions.append(reset, cancel, start);
    dialog.append(title, fields, hint, onlyReviewedOption, actions);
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
    injectSteamLinkVisitedStyle();
    scanPanel = createScanPanel({
      title: "满减可用挂单",
      panelId: LOWEST_LISTING_PANEL_ID,
      columns: [
        { label: "游戏", key: "name", title: "点击按游戏排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "评价", key: "rating", title: "点击按评价排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "想要", key: "wanted", title: "点击按想要排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "可用挂单价", key: "price", title: "点击按可用挂单价排序（默认升序，再点切换；新增结果自动排序）" },
        { label: "状态", key: "status", title: "点击按状态排序（默认升序，再点切换；新增结果自动排序）" },
      ],
      checkboxLabel: "仅显示可用",
      checkboxStorageKey: LOWEST_LISTING_QUALIFY_ONLY_STORAGE_KEY,
      getValue,
      setValue,
    });
    scanPanel.open();
    attachSortHandlers();
    runQuery();
  }

  function mountButton() {
    if (button?.isConnected) return true;
    const anchor = document.querySelector(".tag.flex-row.align-items-center");
    if (!anchor) return false;
    document.getElementById(LOWEST_LISTING_BUTTON_ID)?.remove();
    button = document.createElement("button");
    button.id = LOWEST_LISTING_BUTTON_ID;
    button.type = "button";
    button.className = "ivu-btn ivu-btn-default ivu-btn-sm";
    button.textContent = "满减挂单";
    button.title = "查找挂单价达到“满减门槛”、用券后自付不超“门槛+自付上限”的有库存挂单（自付可留空表示不设上限）。结果标注在卡片上并以面板列出。";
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
    thresholdInput = null;
    maxOutOfPocketInput = null;
    pageCountInput = null;
    startPageInput = null;
    onlyReviewedCheckbox = null;
    sortSelect = null;
    vm = null;
  }

  return { cleanup, clearMarkers, registerMenu, start };
}
