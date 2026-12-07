// ==UserScript==
// @name            SteamPy Plus
// @name:zh-CN      SteamPy Plus
// @name:en         SteamPy Plus
// @namespace       https://github.com/blue-bird1/scriptcat/steampy-lowest-listing-price
// @version         1.1.0.202612062048
// @description     增强购买Steampy密钥的体验：价格筛选、满减可用挂单查看、低价挂单扫描、游戏清单管理，支持鼠标中键打开Steam页面。
// @description:en  Enhance Steampy key purchasing: price filters, coupon-eligible listings, bargain listing scan, game list management, and middle-click to open Steam pages.
// @match           https://steampy.com/*
// @grant           GM_setValue
// @grant           GM_getValue
// @grant           GM_xmlhttpRequest
// @grant           GM_registerMenuCommand
// @grant           GM_notification
// @icon            https://steampy.com/logo.ico
// @require         https://scriptcat.org/lib/637/1.4.8/ajaxHooker.js#sha256=dTF50feumqJW36kBpbf6+LguSLAtLr7CEs3oPmyfbiM=
// @require         https://scriptcat.org/lib/513/2.1.0/ElementGetter.js#sha256=aQF7JFfhQ7Hi+weLrBlOsY24Z2ORjaxgZNoni7pAz5U=
// @require         https://scriptcat.org/lib/532/1.0.2/ajax.js#sha384-oDDglpYUiMPlZ/QOkx2727Nl9Pw5b5BEX7IZ/5sEgbiboYYMDfwqHbMAk7X7bo/k
// @require         https://cdnjs.cloudflare.com/ajax/libs/jquery/3.3.1/jquery.min.js
// @connect         steampy.com
// @connect         store.steampowered.com
// @connect         api.steampowered.com
// @run-at          document-start
// @license         MIT
// ==/UserScript==

/* global ajax, ajaxHooker, elmGetter, $, BigInt */

(() => {
  // src/lib/steampy/access-token.js
  var LOCAL_ACCESS_TOKEN_KEY = "accessToken";
  function readSteampyLocalToken() {
    return window.localStorage.getItem(LOCAL_ACCESS_TOKEN_KEY) || "";
  }

  // src/lib/steampy/steampy-plus-ajax-hooks.js
  function installSteamPyAjaxHooks({ ajaxHooker: ajaxHooker2, jQuery, onHotGames }) {
    ajaxHooker2.hook((request) => {
      if (request.url.includes("/xboot/steamGame/keyHot")) {
        request.response = (response) => {
          try {
            const data = JSON.parse(response.responseText);
            onHotGames(data);
            response.responseText = JSON.stringify(data);
          } catch (error) {
            console.error("keyHot接口数据处理失败：", error);
          }
        };
      } else if (request.url.includes("/xboot/steamGame/getOne")) {
        request.response = (response) => {
          try {
            const data = JSON.parse(response.responseText);
            if (data.code !== 200 || data.success !== true) {
              console.log("getOne接口数据处理失败：", data);
              return;
            }
            const target = jQuery(".market-content > .market-detail > div:nth-child(3)");
            if (!target.find("[data-steam-py-plus-sales]").length) {
              const historicalSales = data.result.keySales;
              const historicalSalesText = historicalSales === void 0 || historicalSales === null || historicalSales === "" ? "暂无" : String(historicalSales);
              target.append(`<div data-steam-py-plus-sales class="ht100 mt-50" style="flex-wrap: wrap;"><span class="f20-rem mt-20-rem ml-20-rem">在架数量 ${historicalSalesText}</span></div>`);
            }
          } catch (error) {
            console.error("getOne接口数据处理失败：", error);
          }
        };
      }
      return request;
    });
  }

  // src/lib/steampy/steampy-plus-advanced-filter.js
  var FILTER_ANCHOR_SELECTOR = ".tag.flex-row.align-items-center";
  var DLC_CONTROL_SELECTOR = "#steamPyPlusHideDlc";
  var ADVANCED_BUTTON_ID = "steamPyPlusAdvancedFilterButton";
  var ADVANCED_DIALOG_ID = "steamPyPlusAdvancedFilterDialog";
  var SORT_OPTIONS = Object.freeze([
    { value: "sp.keyDaily", label: "日销量" },
    { value: "sp.vsRank", label: "热销排名" },
    { value: "sp.rating", label: "评分" },
    { value: "sp.sortOrder", label: "默认排序" },
    { value: "week.cdkCount", label: "周在架销量" },
    { value: "sa.totalReviews", label: "总评价数" }
  ]);
  var DEFAULT_SORT = "sp.keyDaily";
  var DEFAULT_ORDER = "desc";
  var PRESETS = Object.freeze([
    {
      label: "5元以内精品",
      filters: { lowAmt: 1, highAmt: 5, lowRating: 0.8, lowReview: 100, cnKeySales: 5 },
      sort: "sp.vsRank"
    },
    {
      label: "5~20元精品",
      filters: { lowAmt: 5, highAmt: 20, lowRating: 0.8, lowReview: 100, cnKeySales: 5 },
      sort: "sp.vsRank"
    },
    {
      label: "20~50元精品",
      filters: { lowAmt: 20, highAmt: 50, lowRating: 0.8, lowReview: 100, cnKeySales: 5 },
      sort: "sp.vsRank"
    }
  ]);
  var SUPPORTED_FILTERS = Object.freeze([
    ["lowAmt", "highAmt", "decRange"],
    ["lowDis", "highDis", "decRange"],
    ["hisFlag", null, "str"],
    ["lowVs", "highVs", "decRange"],
    ["kd", null, "int"],
    ["genre", null, "str"],
    ["cnKeySales", null, "int"],
    ["releaseDay", null, "int"],
    ["reviewScoreDesc", null, "str"],
    ["lowRating", "highRating", "decRange"],
    ["lowReview", "highReview", "intRange"],
    ["lang", null, "str"],
    ["familySharing", null, "str"],
    ["deckVerified", null, "str"],
    ["cards", null, "str"],
    ["publisher", null, "str"]
  ]);
  var SUPPORTED_BY_CODE = new Map(SUPPORTED_FILTERS.map(([code, highCode, type]) => [code, { highCode, type }]));
  var OPTIONAL_FILTER_CODES = /* @__PURE__ */ new Set(["cnKeySales"]);
  function createAbortError() {
    const error = new Error("高级筛选请求已取消");
    error.name = "AbortError";
    return error;
  }
  function isAbortError(error) {
    return error?.name === "AbortError";
  }
  function isVisible(item) {
    return item?.showFlag === "1";
  }
  function compareSortOrder(first, second) {
    return Number(first?.sortOrder) - Number(second?.sortOrder);
  }
  function createEmptyState() {
    return /* @__PURE__ */ Object.create(null);
  }
  function copyState(state) {
    return Object.assign(createEmptyState(), state);
  }
  function validNumber(value) {
    return value !== "" && value !== null && value !== void 0 && Number.isFinite(Number(value));
  }
  function formatRequestValue(value, type) {
    if (!validNumber(value)) return "";
    return type === "decRange" ? Number(value).toFixed(2) : String(Math.trunc(Number(value)));
  }
  function formatValue(value) {
    return validNumber(value) ? new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(Number(value)) : "";
  }
  function formatOption(option, type) {
    if (option.label) return option.label;
    if (type === "str") return String(option.strValue ?? "");
    if (type === "int") return formatValue(option.lowValue);
    return `${formatValue(option.lowValue)} - ${formatValue(option.highValue)}`;
  }
  function normalizeMetadata(result) {
    if (!Array.isArray(result)) return [];
    return result.filter((group) => isVisible(group) && SUPPORTED_BY_CODE.has(group.code)).map((group) => {
      const supported = SUPPORTED_BY_CODE.get(group.code);
      if (group.type !== supported.type || supported.highCode && group.highCode !== supported.highCode) return null;
      return {
        ...group,
        options: Array.isArray(group.options) ? group.options.filter(isVisible).sort(compareSortOrder) : []
      };
    }).filter(Boolean).sort(compareSortOrder);
  }
  function hasCompleteMetadata(metadata) {
    const codes = new Set(metadata.map((group) => group.code));
    return SUPPORTED_FILTERS.every(([code]) => OPTIONAL_FILTER_CODES.has(code) || codes.has(code));
  }
  function mapSteamApp(item, markedItems, markedAppIds) {
    const mapped = { ...item };
    if (Object.hasOwn(item, "miniPrice")) mapped.keyPrice = item.miniPrice;
    if (validNumber(item.oriPrice) && Number(item.oriPrice) > 0 && validNumber(item.miniPrice)) {
      mapped.keyDiscount = Number(item.miniPrice) / Number(item.oriPrice);
    } else {
      delete mapped.keyDiscount;
    }
    markedItems.add(mapped);
    if (mapped.appId !== null && mapped.appId !== void 0) markedAppIds.add(String(mapped.appId));
    return mapped;
  }
  var STORAGE_KEY = "steamPyPlusAdvancedFilter";
  var PAGE_KEY = "steamPyPlusAdvancedFilterPage";
  function saveApplied(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
    }
  }
  function loadApplied() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || createEmptyState();
    } catch {
      return createEmptyState();
    }
  }
  function savePage(pageNumber) {
    try {
      localStorage.setItem(PAGE_KEY, String(pageNumber));
    } catch {
    }
  }
  function loadPage() {
    const n = Number(localStorage.getItem(PAGE_KEY));
    return Number.isInteger(n) && n > 0 ? n : 1;
  }
  function createSteamPyAdvancedFilterController({
    fetchFilterMetadata,
    fetchSteamAppList,
    fetchSteamGameByAppId,
    setHideDlcSuspended = () => {
    }
  }) {
    let vm = null;
    let originalMethods = null;
    let button = null;
    let dialog = null;
    let metadata = [];
    let draft = createEmptyState();
    let applied = loadApplied();
    let active = false;
    let currentPage = loadPage();
    let mountToken = 0;
    const requestGenerations = { detail: 0, list: 0, metadata: 0 };
    let pausedDlcControl = null;
    const requests = /* @__PURE__ */ new Set();
    const mappedItems = /* @__PURE__ */ new WeakSet();
    const mappedAppIds = /* @__PURE__ */ new Set();
    function showError(message) {
      if (vm?.$Message?.error) vm.$Message.error(message);
      else if (vm?.$message?.error) vm.$message.error(message);
      else console.error(`[SteamPy Plus] ${message}`);
    }
    function currentRequest(token, kind, generation) {
      return vm && token === mountToken && generation === requestGenerations[kind];
    }
    async function request(kind, callback, token) {
      const controller = new AbortController();
      const generation = ++requestGenerations[kind];
      requests.add(controller);
      try {
        const result = await callback(controller.signal);
        if (controller.signal.aborted || !currentRequest(token, kind, generation)) throw createAbortError();
        return result;
      } catch (error) {
        if (controller.signal.aborted || !currentRequest(token, kind, generation)) throw createAbortError();
        throw error;
      } finally {
        requests.delete(controller);
      }
    }
    function pauseDlcFilter() {
      if (pausedDlcControl) return;
      const control = document.querySelector(DLC_CONTROL_SELECTOR);
      pausedDlcControl = control ? {
        control,
        checked: control.checked,
        disabled: control.disabled,
        hadTitle: control.hasAttribute("title"),
        title: control.getAttribute("title")
      } : {};
      if (control) {
        control.disabled = true;
        control.title = "高级筛选接口不返回 DLC 类型";
      }
      setHideDlcSuspended(true);
    }
    function resumeDlcFilter() {
      if (!pausedDlcControl) return;
      setHideDlcSuspended(false);
      const { control, checked, disabled, hadTitle, title } = pausedDlcControl;
      if (control?.isConnected) {
        control.checked = checked;
        control.disabled = disabled;
        if (hadTitle) control.setAttribute("title", title);
        else control.removeAttribute("title");
      }
      pausedDlcControl = null;
    }
    function createParams(source) {
      const params = {
        pageNumber: source?.pageNumber,
        pageSize: source?.pageSize,
        sort: applied.sort || DEFAULT_SORT,
        order: DEFAULT_ORDER
      };
      SUPPORTED_FILTERS.forEach(([code, highCode]) => {
        params[code] = "";
        if (highCode) params[highCode] = "";
      });
      metadata.forEach((group) => {
        const optionIndex = applied[group.code];
        if (!Number.isInteger(optionIndex)) return;
        const option = group.options[optionIndex];
        if (!option) return;
        if (group.type === "decRange" || group.type === "intRange") {
          params[group.code] = formatRequestValue(option.lowValue, group.type);
          params[group.highCode] = formatRequestValue(option.highValue, group.type);
        } else if (group.type === "str") {
          params[group.code] = String(option.strValue ?? "");
        } else if (group.type === "int") {
          params[group.code] = formatRequestValue(option.lowValue, group.type);
        }
      });
      return params;
    }
    function refresh(pageNumber = 1) {
      if (!vm?.getGameList) return;
      if (vm.searchForm) vm.searchForm.pageNumber = pageNumber;
      savePage(pageNumber);
      vm.getGameList();
    }
    async function advancedCdkListApi(searchForm) {
      const token = mountToken;
      try {
        const result = await request(
          "list",
          () => fetchSteamAppList(createParams(searchForm)),
          token
        );
        if (!Array.isArray(result?.content)) throw new Error("高级筛选返回的数据格式无效");
        mappedAppIds.clear();
        if (searchForm?.pageNumber) savePage(searchForm.pageNumber);
        return {
          success: true,
          result: {
            ...result,
            content: result.content.map((item) => mapSteamApp(item, mappedItems, mappedAppIds))
          }
        };
      } catch (error) {
        if (!isAbortError(error)) showError(error.message || "加载高级筛选结果失败");
        throw error;
      }
    }
    async function advancedGoDetail(index) {
      const game = vm?.gameList?.[index];
      const hasAppId = game?.appId !== null && game?.appId !== void 0;
      const mapped = mappedItems.has(game) || hasAppId && mappedAppIds.has(String(game.appId));
      if (!mapped) return originalMethods.goDetail.call(vm, index);
      if (game && typeof game === "object") mappedItems.add(game);
      try {
        const token = mountToken;
        const result = await request("detail", () => fetchSteamGameByAppId(game.appId), token);
        const gameId = result?.content?.[0]?.id;
        if (!gameId) throw new Error("未找到对应的 SteamPy 商品");
        vm.$router.push({ name: "cdkDetail", query: { name: vm.areas, gameId } });
      } catch (error) {
        if (!isAbortError(error)) showError(error.message || "打开商品详情失败");
      }
    }
    function patchVm() {
      originalMethods = {
        cdkListApi: vm.cdkListApi,
        chooseTag: vm.chooseTag,
        goDetail: vm.goDetail,
        sort: vm.searchForm?.sort,
        order: vm.searchForm?.order
      };
      if (vm.searchForm) {
        vm.searchForm.sort = applied.sort || DEFAULT_SORT;
        vm.searchForm.order = DEFAULT_ORDER;
      }
      vm.cdkListApi = advancedCdkListApi;
      vm.chooseTag = function advancedChooseTag(...args) {
        const chooseTag = originalMethods?.chooseTag;
        disable({ refreshList: false });
        return chooseTag?.apply(this, args);
      };
      vm.goDetail = advancedGoDetail;
    }
    function restoreVm() {
      if (!vm || !originalMethods) return;
      vm.cdkListApi = originalMethods.cdkListApi;
      vm.chooseTag = originalMethods.chooseTag;
      vm.goDetail = originalMethods.goDetail;
      if (vm.searchForm) {
        vm.searchForm.sort = originalMethods.sort;
        vm.searchForm.order = originalMethods.order;
      }
      originalMethods = null;
    }
    function disable({ refreshList }) {
      if (!active) return;
      active = false;
      Object.keys(requestGenerations).forEach((key) => {
        requestGenerations[key] += 1;
      });
      requests.forEach((controller) => controller.abort());
      restoreVm();
      resumeDlcFilter();
      if (refreshList) refresh(1);
    }
    function closeDialog() {
      dialog?.remove();
      dialog = null;
    }
    function findOptionIndex(group, value) {
      if (!group?.options?.length || value === "" || value === null || value === void 0) return void 0;
      const type = group.type;
      if (type === "decRange" || type === "intRange") {
        const low = Number(value);
        return group.options.findIndex((o) => Number(o.lowValue) === low);
      }
      if (type === "int") return group.options.findIndex((o) => Number(o.lowValue) === Number(value));
      if (type === "str") return group.options.findIndex((o) => String(o.strValue ?? "") === String(value));
      return void 0;
    }
    function applyPreset(preset) {
      metadata.forEach((group) => {
        const code = group.code;
        const value = preset.filters[code];
        if (value !== void 0) {
          const index = findOptionIndex(group, value);
          if (index !== void 0) draft[code] = index;
          else delete draft[code];
        } else {
          delete draft[code];
        }
      });
      draft.sort = preset.sort;
      renderDialog();
    }
    function renderDialog() {
      if (!dialog) return;
      const body = dialog.querySelector("[data-steam-py-plus-advanced-body]");
      body.replaceChildren();
      const sortField = document.createElement("label");
      sortField.style.cssText = "display:flex;align-items:center;gap:.08rem;min-width:2.6rem;grid-column:1/-1;";
      const sortTitle = document.createElement("span");
      sortTitle.textContent = "排序";
      const sortSelect = document.createElement("select");
      sortSelect.style.cssText = "flex:1;height:.3rem;border:1px solid #dcdee2;border-radius:.04rem;background:#fff;";
      SORT_OPTIONS.forEach((opt) => {
        const item = document.createElement("option");
        item.value = opt.value;
        item.textContent = opt.label;
        sortSelect.append(item);
      });
      sortSelect.value = draft.sort || DEFAULT_SORT;
      sortSelect.addEventListener("change", () => {
        draft.sort = sortSelect.value;
      });
      sortField.append(sortTitle, sortSelect);
      body.append(sortField);
      const presetRow = document.createElement("div");
      presetRow.style.cssText = "display:flex;gap:.08rem;flex-wrap:wrap;grid-column:1/-1;margin-bottom:.08rem;";
      PRESETS.forEach((preset) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "ivu-btn ivu-btn-default ivu-btn-sm";
        btn.textContent = preset.label;
        btn.addEventListener("click", () => applyPreset(preset));
        presetRow.append(btn);
      });
      body.append(presetRow);
      metadata.forEach((group) => {
        const field = document.createElement("label");
        field.style.cssText = "display:flex;align-items:center;gap:.08rem;min-width:2.6rem;";
        const title = document.createElement("span");
        title.textContent = group.name;
        const select = document.createElement("select");
        select.dataset.steamPyPlusFilterCode = group.code;
        select.style.cssText = "flex:1;min-width:1.4rem;height:.3rem;border:1px solid #dcdee2;border-radius:.04rem;background:#fff;";
        const unlimited = document.createElement("option");
        unlimited.value = "";
        unlimited.textContent = "不限";
        select.append(unlimited);
        group.options.forEach((option, index) => {
          const item = document.createElement("option");
          item.value = String(index);
          item.textContent = formatOption(option, group.type);
          select.append(item);
        });
        const selected = draft[group.code];
        select.value = Number.isInteger(selected) ? String(selected) : "";
        select.addEventListener("change", () => {
          if (select.value === "") delete draft[group.code];
          else draft[group.code] = Number(select.value);
        });
        field.append(title, select);
        body.append(field);
      });
    }
    async function loadMetadata() {
      if (metadata.length) return true;
      try {
        const token = mountToken;
        const nextMetadata = normalizeMetadata(await request("metadata", () => fetchFilterMetadata(), token));
        if (!hasCompleteMetadata(nextMetadata)) throw new Error("高级筛选条件不完整，请稍后重试");
        metadata = nextMetadata;
        return true;
      } catch (error) {
        if (!isAbortError(error)) showError(error.message || "加载高级筛选条件失败");
        return false;
      }
    }
    async function openDialog() {
      if (dialog) return;
      const overlay = document.createElement("div");
      overlay.id = ADVANCED_DIALOG_ID;
      overlay.style.cssText = "position:fixed;z-index:10000;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.38);";
      const panel = document.createElement("section");
      panel.style.cssText = "width:min(7.4rem,92vw);max-height:82vh;overflow:auto;padding:.22rem;border-radius:.08rem;background:#fff;color:#17233d;box-sizing:border-box;";
      const title = document.createElement("h3");
      title.textContent = "高级筛选";
      title.style.cssText = "margin:0 0:.16rem;font-size:.18rem;";
      const body = document.createElement("div");
      body.dataset.steamPyPlusAdvancedBody = "true";
      body.style.cssText = "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.12rem;";
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;justify-content:flex-end;gap:.1rem;margin-top:.2rem;";
      const makeButton = (text, handler) => {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "ivu-btn ivu-btn-default";
        element.textContent = text;
        element.addEventListener("click", handler);
        return element;
      };
      const cancel = makeButton("取消", () => closeDialog());
      const reset = makeButton("重置", () => {
        draft = createEmptyState();
        renderDialog();
      });
      const exit = makeButton("关闭高级筛选", () => {
        disable({ refreshList: true });
        closeDialog();
      });
      const apply = makeButton("应用", () => {
        applied = copyState(draft);
        saveApplied(applied);
        if (!active) {
          active = true;
          pauseDlcFilter();
          patchVm();
        }
        refresh(1);
        closeDialog();
      });
      apply.className = "ivu-btn ivu-btn-primary";
      apply.disabled = true;
      actions.append(cancel, reset, exit, apply);
      panel.append(title, body, actions);
      overlay.append(panel);
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) closeDialog();
      });
      document.body.append(overlay);
      dialog = overlay;
      draft = copyState(applied);
      if (await loadMetadata()) {
        renderDialog();
        apply.disabled = false;
      }
    }
    function mount(nextVm) {
      if (!nextVm || typeof nextVm.getGameList !== "function") return false;
      if (vm && vm !== nextVm) cleanup();
      if (vm !== nextVm) mountToken += 1;
      vm = nextVm;
      const anchor = document.querySelector(FILTER_ANCHOR_SELECTOR);
      if (!anchor) return false;
      if (button?.isConnected) return true;
      document.getElementById(ADVANCED_BUTTON_ID)?.remove();
      button = document.createElement("button");
      button.id = ADVANCED_BUTTON_ID;
      button.type = "button";
      button.className = "ivu-btn ivu-btn-default ivu-btn-sm";
      button.textContent = "高级筛选";
      button.style.cssText = "margin-left:.08rem;";
      button.addEventListener("click", () => {
        openDialog();
      });
      anchor.append(button);
      if (Object.keys(applied).length > 0 && !active) {
        active = true;
        pauseDlcFilter();
        patchVm();
        currentPage = loadPage();
        if (vm.searchForm) vm.searchForm.pageNumber = currentPage;
        loadMetadata().then((ok) => {
          if (!ok) return;
          Promise.resolve(vm.getGameList()).finally(() => {
            if (vm.searchForm) vm.searchForm.pageNumber = currentPage;
            vm.$nextTick?.(() => {
              const items = document.querySelectorAll(".ivu-page-item");
              items.forEach((li) => {
                const num = li.getAttribute("title");
                li.classList.toggle("ivu-page-item-active", String(num) === String(currentPage));
              });
            });
          });
        });
      }
      return true;
    }
    function cleanup() {
      mountToken += 1;
      Object.keys(requestGenerations).forEach((key) => {
        requestGenerations[key] += 1;
      });
      requests.forEach((controller) => controller.abort());
      closeDialog();
      disable({ refreshList: false });
      button?.remove();
      button = null;
      vm = null;
      metadata = [];
      mappedAppIds.clear();
      draft = createEmptyState();
    }
    return { cleanup, mount };
  }

  // src/lib/steampy/steampy-plus-scan-panel.js
  var FILTER_ANCHOR_SELECTOR2 = ".tag.flex-row.align-items-center";
  var GAME_BLOCK_SELECTOR = ".gameblock";
  var GAME_FOOT_SELECTOR = ".gameFoot";
  var SUPPORTED_REGIONS = /* @__PURE__ */ new Set(["cn", "ru", "us", "tl"]);
  function formatPrice(value) {
    const number = Number(value);
    return Number.isFinite(number) ? `￥${number.toFixed(2)}` : "--";
  }
  function waitFor(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
  function gameIdOf(game) {
    return game?.id ?? game?.gameId ?? null;
  }
  function gameNameOf(game) {
    return game?.gameName || game?.name || `gameId ${gameIdOf(game) ?? "未知"}`;
  }
  function normalizeSteamPyRegion(value) {
    const region = String(value ?? "").trim().toLowerCase();
    return SUPPORTED_REGIONS.has(region) ? region : "cn";
  }
  function parseThreshold(value) {
    if (value === null || value === void 0 || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }
  function createScanPanel({
    title,
    panelId = "",
    columns = [],
    checkboxLabel = "",
    checkboxStorageKey = "",
    getValue = GM_getValue,
    setValue = GM_setValue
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
  function createSortController({ getPanel } = {}) {
    let activeSortColumn = null;
    let activeSortOrder = "asc";
    function updateSortArrows() {
      getPanel()?.getThead()?.querySelectorAll("[data-sort-arrow]").forEach((arrow) => {
        const key = arrow.dataset.sortArrow;
        arrow.textContent = activeSortColumn === key ? activeSortOrder === "asc" ? "▲" : "▼" : "";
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
    return { updateSortArrows, toggleSort, sortTableRows, get activeSortColumn() {
      return activeSortColumn;
    } };
  }
  function renderScanMarker({ block, markerAttr, text, color }) {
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
  var STEAM_LINK_CLASS = "steamPyPlusVisitedSteamLink";
  var STEAM_LINK_VISITED_STYLE_ID = "steamPyPlusSteamLinkVisitedStyle";
  function injectSteamLinkVisitedStyle() {
    document.getElementById(STEAM_LINK_VISITED_STYLE_ID)?.remove();
    const style = document.createElement("style");
    style.id = STEAM_LINK_VISITED_STYLE_ID;
    style.textContent = `.${STEAM_LINK_CLASS} { color: #1a9fff; } .${STEAM_LINK_CLASS}:visited { color: #9a9a9a; }`;
    document.head.appendChild(style);
  }
  function appendGameLinks(td, game, region, { displayName } = {}) {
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
  var TRACKER_MARK_LABELS = Object.freeze({ wanted: "想要", ignored: "忽略", owned: "已有" });
  function hasSteamReviews(game) {
    const desc = String(game?.steamApp?.reviewScoreDesc || "").trim();
    if (desc && desc !== "无用户评测" && !/^\d+\s*篇用户评测/.test(desc)) return true;
    return !desc && Number(game?.rating) > 0;
  }
  function steamRatingLabel(rating, reviewScoreDesc) {
    const desc = String(reviewScoreDesc || "").trim();
    if (desc) {
      const descColor = {
        "好评如潮": "#0a7d33",
        "特别好评": "#16a34a",
        "多半好评": "#2f86eb",
        "褒贬不一": "#e69f00",
        "多半差评": "#d55e00",
        "差评如潮": "#8c8c8c",
        "无用户评测": "#999"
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
  function appendTrackerActions(statusCell, game, gameTracker) {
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

  // src/lib/steampy/steampy-plus-bargain-scan.js
  var BARGAIN_SCAN_BUTTON_ID = "steamPyPlusBargainScanButton";
  var BARGAIN_SCAN_MIN_NORMAL_INPUT_ID = "steamPyPlusBargainMinNormalPrice";
  var BARGAIN_SCAN_ABS_LOW_INPUT_ID = "steamPyPlusBargainAbsLowPrice";
  var BARGAIN_SCAN_RATIO_INPUT_ID = "steamPyPlusBargainDiscountRatio";
  var BARGAIN_SCAN_AMOUNT_CAP_INPUT_ID = "steamPyPlusBargainAmountCap";
  var BARGAIN_SCAN_PAGE_COUNT_INPUT_ID = "steamPyPlusBargainPageCount";
  var BARGAIN_SCAN_START_PAGE_INPUT_ID = "steamPyPlusBargainStartPage";
  var BARGAIN_SCAN_PANEL_ID = "steamPyPlusBargainScanPanel";
  var BARGAIN_SCAN_MARKER_ATTR = "data-steam-py-plus-bargain";
  var BARGAIN_SCAN_HIT_ONLY_STORAGE_KEY = "steamPyPlusBargainHitOnly";
  var QUERY_CONCURRENCY = 2;
  var BARGAIN_SCAN_SPEED_KEY = "steamPyPlusBargainSpeed";
  var BARGAIN_SCAN_SPEED_INPUT_ID = "steamPyPlusBargainSpeedInput";
  var SPEED_PRESETS = Object.freeze({
    fast: { min: 200, max: 400, label: "快速" },
    normal: { min: 400, max: 800, label: "标准" },
    safe: { min: 800, max: 1600, label: "保守" }
  });
  var RATE_LIMIT_PATTERN = /频繁|限流|请求过快|too many|429/i;
  var BARGAIN_SCAN_USE_FILTER_KEY = "steamPyPlusBargainUseFilter";
  var BARGAIN_SCAN_ONLY_REVIEWED_STORAGE_KEY = "steamPyPlusBargainOnlyReviewed";
  var BARGAIN_SCAN_SORT_STORAGE_KEY = "steamPyPlusBargainSort";
  var BARGAIN_SCAN_SORT_INPUT_ID = "steamPyPlusBargainSort";
  var SORT_OPTIONS2 = [
    { value: "", label: "页面排序" },
    { value: "keyPrice:asc", label: "参考价 低→高" },
    { value: "keyTxAmt:asc", label: "成交价 低→高" },
    { value: "keyAveAmt:asc", label: "均价 低→高" },
    { value: "keySales:asc", label: "在架数量 少→多" },
    { value: "keySales:desc", label: "在架数量 多→少" },
    { value: "keyDiscount:desc", label: "折扣 大→小" },
    { value: "createTime:desc", label: "上架时间 新→旧" }
  ];
  var DEFAULT_MIN_NORMAL_PRICE = 0.6;
  var DEFAULT_ABS_LOW_PRICE = 0.1;
  var DEFAULT_DISCOUNT_RATIO = 20;
  function parseBargainConfig({
    minNormalPrice,
    absLowPrice,
    discountRatio,
    amountCap
  } = {}) {
    const minNormal = parseThreshold(minNormalPrice) ?? DEFAULT_MIN_NORMAL_PRICE;
    const absLow = parseThreshold(absLowPrice) ?? DEFAULT_ABS_LOW_PRICE;
    const ratio = parseThreshold(discountRatio) ?? DEFAULT_DISCOUNT_RATIO;
    const cap = parseThreshold(amountCap);
    return {
      minNormalPrice: Math.max(0, minNormal),
      absLowPrice: Math.max(0, absLow),
      discountRatio: Math.max(0, ratio) / 100,
      amountCap: cap === null ? null : Math.max(0, cap)
    };
  }
  function isBargain(game, config) {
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
  function formatPrice2(value) {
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
  function discountColor(ratio, price) {
    const priceNumber = Number(price);
    if (Number.isFinite(priceNumber) && priceNumber > 0) {
      if (Math.abs(priceNumber - 0.1) < 5e-3) return "#7d3c98";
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
  function createSteamPyBargainScanController({
    client,
    gameTracker = null,
    shouldShow = null,
    getValue = GM_getValue,
    setValue = GM_setValue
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
        text = `✓ 低价 ${formatPrice2(result.price)}${result.scarce ? "（少量）" : ""}`;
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
        { color, bold: done || rateLimited }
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
      row.dataset.sortStatus = result.hit ? result.scarce ? 0 : 1 : 2;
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
      average.textContent = formatPrice2(result.average ?? game?.keyAveAmt);
      const priceNumber = Number(result.price ?? game?.keyTxAmt ?? game?.keyPrice);
      const averageNumber = Number(result.average ?? game?.keyAveAmt);
      const ratioValue = averageNumber > 0 ? priceNumber / averageNumber : NaN;
      const price = document.createElement("td");
      price.style.cssText = `padding:.06rem .1rem;border:1px solid #e8eaec;font-weight:bold;color:${discountColor(ratioValue, priceNumber)};`;
      const priceText = formatPrice2(priceNumber);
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
      if (gameId === null || gameId === void 0 || gameId === "") {
        return { hit: false, reason: "缺少 gameId" };
      }
      activeRequestCount += 1;
      const detail = await client.fetchSteamGameDetail({ region, gameId, signal });
      const average = Number(detail?.keyAveAmt);
      const enriched = {
        ...game,
        keyAveAmt: Number.isFinite(average) ? average : null
      };
      if (!Number.isFinite(average) || average <= 0) {
        return { hit: false, reason: "无历史均价", game: enriched };
      }
      activeRequestCount += 1;
      const saleData = await client.fetchKeySaleList({ region, gameId, pageNumber: 1, pageSize: 20, signal });
      const listings = saleData?.content ?? saleData?.result?.content ?? [];
      const available = listings.filter((item) => Number(item?.stock ?? 1) > 0 && Number(item?.keyPrice) > 0).sort((first, second) => Number(first.keyPrice) - Number(second.keyPrice));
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
        scarce
      };
    }
    async function runQuery() {
      if (querying) return;
      const config = parseBargainConfig({
        minNormalPrice: minNormalInput?.value,
        absLowPrice: absLowInput?.value,
        discountRatio: ratioInput?.value,
        amountCap: amountCapInput?.value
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
      const seenGameIds = /* @__PURE__ */ new Set();
      const onlyReviewed = getValue?.(BARGAIN_SCAN_ONLY_REVIEWED_STORAGE_KEY, false) === true;
      const appendGame = (game, cardIndex) => {
        const gameId = gameIdOf(game);
        if (gameId !== null && gameId !== void 0 && gameId !== "") {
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
            const pageResponse = await client.fetchSteamGameKeyHot(useSort ? { ...searchForm, sort: sortField, order: sortOrder, pageNumber, pageSize } : { ...searchForm, pageNumber, pageSize }, { signal });
            activeLastCheckedPage = pageNumber;
            const pageGames = pageResponse?.content ?? pageResponse?.result?.content ?? [];
            if (!Array.isArray(pageGames) || pageGames.length === 0) break;
            const usableGames = useFilter && typeof shouldShow === "function" ? pageGames.filter((game) => shouldShow(game)) : pageGames;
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
                closePromise.then(() => ({ closed: true }))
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
            const delay = speedPreset.min + Math.random() * (speedPreset.max - speedPreset.min);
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
      SORT_OPTIONS2.forEach((opt) => {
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
        makeField("排序方式", sortSelect)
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
      const start2 = document.createElement("button");
      start2.type = "button";
      start2.className = "ivu-btn ivu-btn-primary ivu-btn-sm";
      start2.textContent = "开始扫描";
      start2.addEventListener("click", runScan);
      actions.append(reset, cancel, start2);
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
          { label: "状态", key: "status", title: "点击按状态排序（默认升序，再点切换；新增结果自动排序）" }
        ],
        checkboxLabel: "仅显示命中",
        checkboxStorageKey: BARGAIN_SCAN_HIT_ONLY_STORAGE_KEY,
        getValue,
        setValue
      });
      scanPanel.open();
      attachSortHandlers();
      runQuery();
    }
    function mountButton() {
      if (button?.isConnected) return true;
      const anchor = document.querySelector(FILTER_ANCHOR_SELECTOR2);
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

  // src/lib/steampy/steampy-plus-buyer.js
  function sameList(first, second) {
    return first.length === second.length && first.every((item, index) => item === second[index]);
  }
  var PRO_BUYER_PAGE_SIZE_STORAGE_KEY = "steamPyPlusProBuyerPageSize";
  var PRO_BUYER_PAGE_SIZE_CONTROL_ID = "steamPyPlusProBuyerPageSize";
  var DEFAULT_PRO_BUYER_PAGE_SIZE = 30;
  var PRO_BUYER_PAGE_SIZE_OPTIONS = Object.freeze([30, 50, 100]);
  function parseProBuyerPageSize(value) {
    const pageSize = Number(value);
    return Number.isInteger(pageSize) && PRO_BUYER_PAGE_SIZE_OPTIONS.includes(pageSize) ? pageSize : null;
  }
  function loadProBuyerPageSize(getValue) {
    return parseProBuyerPageSize(getValue(PRO_BUYER_PAGE_SIZE_STORAGE_KEY, DEFAULT_PRO_BUYER_PAGE_SIZE)) ?? DEFAULT_PRO_BUYER_PAGE_SIZE;
  }
  function removeProBuyerPageSizeControl() {
    document.querySelectorAll("[data-steam-py-plus-pro-page-size-control]").forEach((element) => element.remove());
  }
  function listSignature(list, vm) {
    const form = vm.searchForm || {};
    const formPart = [
      form.pageNumber,
      form.pageSize,
      form.sort,
      form.order,
      form.startDate,
      form.endDate,
      form.gameName || form.keywords || form.name || ""
    ].join("|");
    return `${formPart}::${list.map((game) => game?.id || game?.gameId || game?.appId || game?.gameName || "").join(",")}`;
  }
  function captureSourceList(vm) {
    if (!Array.isArray(vm?.gameList) || vm.__steamPyPlusApplyingFilter) return;
    if (vm.gameList === vm.__steamPyPlusLastFilteredList) return;
    const signature = listSignature(vm.gameList, vm);
    if (signature === vm.__steamPyPlusLastFilteredSignature) return;
    vm.__steamPyPlusOriginalGameList = vm.gameList.slice();
    vm.__steamPyPlusOriginalSignature = signature;
  }
  function applySavedFilter(vm, shouldShow) {
    if (!Array.isArray(vm?.gameList)) return false;
    captureSourceList(vm);
    const source = vm.__steamPyPlusOriginalGameList || vm.gameList.slice();
    const nextList = source.filter(shouldShow);
    if (sameList(nextList, vm.gameList)) return false;
    vm.__steamPyPlusApplyingFilter = true;
    vm.gameList = nextList;
    vm.__steamPyPlusLastFilteredList = nextList;
    vm.__steamPyPlusLastFilteredSignature = listSignature(nextList, vm);
    vm.$nextTick?.(() => {
      vm.__steamPyPlusApplyingFilter = false;
    });
    return true;
  }
  function addUpdatedHook(element, callback) {
    const options = element?.__vue__?.$options;
    if (!options) return false;
    if (!options.updated) options.updated = [];
    else if (!Array.isArray(options.updated)) options.updated = [options.updated];
    options.updated.push(function updatedHook(...args) {
      callback.apply(this, args);
    });
    return true;
  }
  function walkVue3Components(component, visitor, seen = /* @__PURE__ */ new Set()) {
    if (!component || seen.has(component)) return null;
    seen.add(component);
    const matched = visitor(component);
    return matched || walkVue3VNode(component.subTree, visitor, seen);
  }
  function walkVue3VNode(vnode, visitor, seen) {
    if (!vnode) return null;
    if (vnode.component) {
      const matched = walkVue3Components(vnode.component, visitor, seen);
      if (matched) return matched;
    }
    const children = vnode.children;
    if (Array.isArray(children)) {
      for (const child of children) {
        const matched = walkVue3VNode(child, visitor, seen);
        if (matched) return matched;
      }
    } else if (children && typeof children === "object") {
      for (const child of Object.values(children)) {
        const values = Array.isArray(child) ? child : [child];
        for (const value of values) {
          const matched = walkVue3VNode(value, visitor, seen);
          if (matched) return matched;
        }
      }
    }
    return null;
  }
  function hasGameBlock(component) {
    const element = component?.subTree?.el || component?.vnode?.el;
    return Boolean(element?.querySelector?.(".gameblock") || element?.matches?.(".gameblock"));
  }
  function findVue3BuyerVm({ silent = false } = {}) {
    const root = document.querySelector("#app")?._vnode?.component;
    if (!root) {
      if (!silent) console.warn("[SteamPy Plus] 未找到 Vue3 根组件");
      return null;
    }
    const match = walkVue3Components(root, (component) => {
      const proxy = component.proxy;
      if (!Array.isArray(proxy?.gameList) || typeof proxy.getGameList !== "function" || typeof proxy.goToChoose !== "function") return null;
      if (!hasGameBlock(component) && typeof proxy.total !== "number") return null;
      return proxy;
    });
    if (!match && !silent) console.warn("[SteamPy Plus] 未找到新版 CDKey 买家 Vue 实例");
    return match;
  }
  function createSteamPyBuyerController({
    advancedFilter,
    bargainScan = null,
    elmGetter: elmGetter2,
    gameTracker = null,
    jQuery,
    filter,
    rating,
    lowestListingPrice = null,
    getValue = GM_getValue,
    setValue = GM_setValue
  }) {
    let legacyVm = null;
    let proVm = null;
    let legacyStarted = false;
    let proStarted = false;
    let proStartGeneration = 0;
    let proPageSize = DEFAULT_PRO_BUYER_PAGE_SIZE;
    function processCards(vm) {
      rating.processCards(
        vm?.$el?.querySelectorAll(".gameblock") ?? [],
        vm?.gameList,
        vm?.__steamPyPlusOriginalGameList,
        vm?.areas
      );
      gameTracker?.processCards(
        vm?.$el?.querySelectorAll(".gameblock") ?? [],
        vm?.gameList
      );
    }
    function applyLegacy() {
      if (!legacyVm) legacyVm = jQuery(".game_layout .game_layout").get(0)?.__vue__ || null;
      if (!legacyVm) return;
      lowestListingPrice?.clearMarkers();
      bargainScan?.clearMarkers();
      applySavedFilter(legacyVm, filter.shouldShow);
      legacyVm.$nextTick?.(() => processCards(legacyVm));
    }
    function mountProPageSizeControl(vm) {
      const pagination = document.querySelector(".page.mt-50-rem > .ivu-page");
      if (!pagination) return;
      const existing = document.getElementById(PRO_BUYER_PAGE_SIZE_CONTROL_ID);
      if (existing && pagination.contains(existing)) {
        existing.value = String(proPageSize);
        return;
      }
      removeProBuyerPageSizeControl();
      const container = document.createElement("label");
      container.className = "ivu-page-total";
      container.dataset.steamPyPlusProPageSizeControl = "true";
      container.htmlFor = PRO_BUYER_PAGE_SIZE_CONTROL_ID;
      container.style.cssText = "display:inline-flex;align-items:center;gap:.06rem;margin-left:.12rem;font-size:.13rem;";
      container.append(document.createTextNode("每页"));
      const select = document.createElement("select");
      select.id = PRO_BUYER_PAGE_SIZE_CONTROL_ID;
      select.className = "ivu-select-selection";
      select.style.cssText = "height:.28rem;min-width:.62rem;padding:0 .08rem;border:1px solid #dcdee2;border-radius:.04rem;background:#fff;color:#515a6e;font-size:.13rem;cursor:pointer;";
      PRO_BUYER_PAGE_SIZE_OPTIONS.forEach((pageSize) => {
        const option = document.createElement("option");
        option.value = String(pageSize);
        option.textContent = String(pageSize);
        select.append(option);
      });
      select.value = String(proPageSize);
      select.addEventListener("change", (event) => {
        const pageSize = parseProBuyerPageSize(event.target.value);
        if (!pageSize) {
          event.target.value = String(proPageSize);
          return;
        }
        proPageSize = pageSize;
        setValue(PRO_BUYER_PAGE_SIZE_STORAGE_KEY, pageSize);
        if (!vm?.searchForm) return;
        vm.searchForm.pageSize = pageSize;
        vm.searchForm.pageNumber = 1;
        if (typeof vm.changePage === "function") vm.changePage(1);
        else vm.getGameList?.();
        scheduleProPageSizeMount(vm);
      });
      container.append(select);
      pagination.append(container);
    }
    function scheduleProPageSizeMount(vm) {
      vm.$nextTick?.(() => {
        if (proVm === vm) mountProPageSizeControl(vm);
      });
    }
    function initializeProPageSize(vm) {
      proPageSize = loadProBuyerPageSize(getValue);
      scheduleProPageSizeMount(vm);
      const currentPageSize = parseProBuyerPageSize(vm?.searchForm?.pageSize);
      if (proPageSize === DEFAULT_PRO_BUYER_PAGE_SIZE || currentPageSize === proPageSize || !vm?.searchForm) return;
      vm.searchForm.pageSize = proPageSize;
      vm.searchForm.pageNumber = 1;
      if (typeof vm.changePage === "function") vm.changePage(1);
      else vm.getGameList?.();
    }
    function applyPro() {
      if (!proVm) proVm = findVue3BuyerVm({ silent: true });
      if (!proVm) return;
      lowestListingPrice?.clearMarkers();
      bargainScan?.clearMarkers();
      applySavedFilter(proVm, filter.shouldShow);
      scheduleProPageSizeMount(proVm);
      proVm.$nextTick?.(() => processCards(proVm));
    }
    async function startLegacy() {
      if (legacyStarted) return;
      await elmGetter2.get("div.ivu-tabs-content div.flex-row.jc-space-flex-start.flex-wrap.w-auto");
      legacyVm = jQuery(".game_layout .game_layout").get(0)?.__vue__ || null;
      lowestListingPrice?.start(legacyVm);
      bargainScan?.start(legacyVm);
      const tabPane = jQuery(".ivu-tabs-tabpane").get(0);
      addUpdatedHook(tabPane, () => applyLegacy());
      setTimeout(() => applyLegacy(), 600);
      legacyStarted = true;
    }
    async function waitForProVm(isCurrent) {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if (!isCurrent()) return null;
        const vm = findVue3BuyerVm({ silent: true });
        if (vm) return vm;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return null;
    }
    function installProWatcher(vm) {
      if (vm.__steamPyPlusWatcherInstalled || typeof vm.$watch !== "function") return;
      vm.__steamPyPlusWatcherInstalled = true;
      vm.__steamPyPlusUnwatch = vm.$watch("gameList", () => {
        captureSourceList(vm);
        applyPro();
        vm.$nextTick?.(() => processCards(vm));
      }, { deep: false });
    }
    async function startPro() {
      if (proStarted) return;
      const startGeneration = ++proStartGeneration;
      const isCurrent = () => startGeneration === proStartGeneration;
      await elmGetter2.get(".tag.flex-row.align-items-center");
      if (!isCurrent()) return;
      await elmGetter2.get(".gameblock");
      if (!isCurrent()) return;
      const nextProVm = await waitForProVm(isCurrent);
      if (!isCurrent()) return;
      if (!nextProVm) {
        console.warn("[SteamPy Plus] 新版 CDKey 买家页初始化失败：未找到 Vue3 买家实例");
        return;
      }
      proVm = nextProVm;
      captureSourceList(proVm);
      installProWatcher(proVm);
      initializeProPageSize(proVm);
      advancedFilter?.mount(proVm);
      lowestListingPrice?.start(proVm);
      bargainScan?.start(proVm);
      applyPro();
      proStarted = true;
    }
    function applyCurrent(pathname) {
      if (pathname.startsWith("/pro/cdKey/cdKey")) applyPro();
      else if (pathname.startsWith("/cdKey/cdKey")) applyLegacy();
    }
    function cleanupLegacy() {
      lowestListingPrice?.cleanup();
      bargainScan?.cleanup();
      legacyVm = null;
      legacyStarted = false;
    }
    function cleanupPro() {
      proStartGeneration += 1;
      advancedFilter?.cleanup();
      lowestListingPrice?.cleanup();
      bargainScan?.cleanup();
      if (proVm?.__steampyPlusUnwatch) proVm.__steampyPlusUnwatch();
      if (proVm) proVm.__steampyPlusWatcherInstalled = false;
      removeProBuyerPageSizeControl();
      proVm = null;
      proStarted = false;
    }
    return { applyCurrent, cleanupLegacy, cleanupPro, startLegacy, startPro };
  }

  // src/lib/steampy/steampy-plus-lowest-listing-price.js
  var LOWEST_LISTING_BUTTON_ID = "steamPyPlusLowestListingPriceButton";
  var LOWEST_LISTING_THRESHOLD_INPUT_ID = "steamPyPlusLowestListingPriceThreshold";
  var LOWEST_LISTING_MAX_OUT_OF_POCKET_INPUT_ID = "steamPyPlusLowestListingPriceMaxOutOfPocket";
  var LOWEST_LISTING_PAGE_COUNT_INPUT_ID = "steamPyPlusLowestListingPageCount";
  var LOWEST_LISTING_START_PAGE_INPUT_ID = "steamPyPlusLowestListingStartPage";
  var LOWEST_LISTING_THRESHOLD_STORAGE_KEY = "steamPyPlusLowestListingThreshold";
  var LOWEST_LISTING_MAX_OUT_OF_POCKET_STORAGE_KEY = "steamPyPlusLowestListingMaxOutOfPocket";
  var LOWEST_LISTING_QUALIFY_ONLY_STORAGE_KEY = "steamPyPlusLowestListingQualifyOnly";
  var LOWEST_LISTING_PAGE_COUNT_STORAGE_KEY = "steamPyPlusLowestListingPageCount";
  var LOWEST_LISTING_START_PAGE_STORAGE_KEY = "steamPyPlusLowestListingStartPage";
  var LOWEST_LISTING_ONLY_REVIEWED_STORAGE_KEY = "steamPyPlusLowestListingOnlyReviewed";
  var LOWEST_LISTING_FILTER_EXTRA_PAGES_STORAGE_KEY = "steamPyPlusLowestListingFilterExtraPages";
  var LOWEST_LISTING_FILTER_EXTRA_PAGES_MENU_ID = "steam-py-plus-lowest-filter-extra-pages";
  var DEFAULT_FILTER_EXTRA_PAGES = true;
  var LOWEST_LISTING_SORT_STORAGE_KEY = "steamPyPlusLowestListingSort";
  var LOWEST_LISTING_SORT_INPUT_ID = "steamPyPlusLowestListingSort";
  var SORT_OPTIONS3 = [
    { value: "", label: "页面排序" },
    { value: "keyPrice:asc", label: "参考价 低→高" },
    { value: "keyTxAmt:asc", label: "成交价 低→高" },
    { value: "keyAveAmt:asc", label: "均价 低→高" },
    { value: "keySales:asc", label: "在架数量 少→多" },
    { value: "keySales:desc", label: "在架数量 多→少" },
    { value: "keyDiscount:desc", label: "折扣 大→小" },
    { value: "createTime:desc", label: "上架时间 新→旧" }
  ];
  var LOWEST_LISTING_PANEL_ID = "steamPyPlusLowestListingPricePanel";
  var LOWEST_LISTING_MARKER_ATTR = "data-steam-py-plus-lowest-price";
  var GAME_BLOCK_SELECTOR2 = ".gameblock";
  var QUERY_CONCURRENCY2 = 2;
  var QUERY_INTERVAL_MIN_MS = 300;
  var QUERY_INTERVAL_MAX_MS = 600;
  var EXTRA_PAGES = 3;
  var DEFAULT_THRESHOLD = "";
  var DEFAULT_MAX_OUT_OF_POCKET = "";
  var DEFAULT_PAGE_COUNT = "1";
  function isPriceInRange(price, threshold, maxPrice) {
    const number = Number(price);
    return Number.isFinite(number) && number >= Number(threshold) && number <= Number(maxPrice);
  }
  function parseInRangeListing(content, threshold, maxPrice) {
    if (!Array.isArray(content)) return null;
    const found = content.filter((item) => Number(item?.stock ?? 1) > 0).map((item) => ({ price: Number(item?.keyPrice), stock: Number(item?.stock ?? 1) })).filter((item) => Number.isFinite(item.price) && isPriceInRange(item.price, threshold, maxPrice)).sort((first, second) => first.price - second.price);
    return found[0] || null;
  }
  function parseLowestInStockListing(content) {
    if (!Array.isArray(content)) return null;
    const available = content.filter((item) => Number(item?.keyPrice) > 0 && Number(item?.stock ?? 1) > 0).sort((first, second) => Number(first.keyPrice) - Number(second.keyPrice));
    const lowest = available[0];
    if (!lowest) return null;
    return {
      lowestPrice: Number(lowest.keyPrice),
      stock: Number(lowest.stock ?? 1),
      sold: Number(lowest.sold ?? 0)
    };
  }
  function createSteamPyLowestListingPriceController({
    client,
    gameTracker = null,
    shouldShow = null,
    getValue = GM_getValue,
    setValue = GM_setValue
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
      return document.querySelectorAll(GAME_BLOCK_SELECTOR2);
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
        { id: LOWEST_LISTING_FILTER_EXTRA_PAGES_MENU_ID }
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
        { color: done ? "#16a34a" : "#2d8cf0", bold: done }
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
      row.dataset.sortPrice = result.ok ? Number(result.price) || 0 : Number(result.lowestPrice) || 0;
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
        const lowest = result.lowestPrice !== null && result.lowestPrice !== void 0 ? formatPrice(result.lowestPrice) : null;
        const qualifying = result.lowestQualifyingPrice !== null && result.lowestQualifyingPrice !== void 0 ? formatPrice(result.lowestQualifyingPrice) : null;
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
      if (gameId === null || gameId === void 0 || gameId === "") {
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
        lowestQualifyingPrice: qualifying?.price ?? null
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
      const seenGameIds = /* @__PURE__ */ new Set();
      const onlyReviewed = getValue?.(LOWEST_LISTING_ONLY_REVIEWED_STORAGE_KEY, false) === true;
      const appendGame = (game, cardIndex) => {
        const gameId = gameIdOf(game);
        if (gameId !== null && gameId !== void 0 && gameId !== "") {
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
            const pageResponse = await client.fetchSteamGameKeyHot(useSort ? { ...searchForm, sort: sortField, order: sortOrder, pageNumber, pageSize } : { ...searchForm, pageNumber, pageSize }, { signal });
            activeLastCheckedPage = pageNumber;
            const pageGames = pageResponse?.content ?? pageResponse?.result?.content ?? [];
            if (!Array.isArray(pageGames) || pageGames.length === 0) break;
            const usableGames = !activeFilterExtraPages || typeof shouldShow !== "function" ? pageGames : pageGames.filter((game) => shouldShow(game));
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
                closePromise.then(() => ({ closed: true }))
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
            const delay = QUERY_INTERVAL_MIN_MS + Math.random() * (QUERY_INTERVAL_MAX_MS - QUERY_INTERVAL_MIN_MS);
            await waitFor(delay);
          }
        }
      }
      await Promise.all(Array.from({ length: QUERY_CONCURRENCY2 }, () => worker()));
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
      SORT_OPTIONS3.forEach((opt) => {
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
        makeField("排序方式", sortSelect)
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
      const start2 = document.createElement("button");
      start2.type = "button";
      start2.className = "ivu-btn ivu-btn-primary ivu-btn-sm";
      start2.textContent = "开始查询";
      start2.addEventListener("click", runScan);
      actions.append(reset, cancel, start2);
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
          { label: "状态", key: "status", title: "点击按状态排序（默认升序，再点切换；新增结果自动排序）" }
        ],
        checkboxLabel: "仅显示可用",
        checkboxStorageKey: LOWEST_LISTING_QUALIFY_ONLY_STORAGE_KEY,
        getValue,
        setValue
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

  // src/lib/steampy/steampy-plus-filter.js
  var FILTER_STORAGE_KEY = "steamPriceFilterState";
  var DEFAULT_FILTER_STATE = {
    minPrice: 0,
    maxPrice: 9999,
    isActive: false,
    hideDlc: false
  };
  var INPUT_STYLE = "width:.7rem;height:.28rem;padding:0 .08rem;border:1px solid #ccc;border-radius:.04rem;box-sizing:border-box;font-size:.13rem;line-height:.12rem;";
  var PRESET_STYLE = "padding:.04rem .1rem;border-radius:.04rem;cursor:pointer;font-size:.13rem;border:1px solid #ddd;color:#666;background:transparent;transition:all .2s;box-sizing:border-box;height:.25rem;line-height:.17rem;";
  function loadFilterState() {
    const saved = GM_getValue(FILTER_STORAGE_KEY, null);
    if (!saved) return { ...DEFAULT_FILTER_STATE };
    try {
      return { ...DEFAULT_FILTER_STATE, ...JSON.parse(saved) };
    } catch (error) {
      console.warn("[SteamPy Plus] 价格筛选配置无效，已使用默认值", error);
      return { ...DEFAULT_FILTER_STATE };
    }
  }
  function createSteamPyPriceFilter({ libraryManager, onApply }) {
    const state = loadFilterState();
    let hideDlcSuspended = false;
    function save() {
      GM_setValue(FILTER_STORAGE_KEY, JSON.stringify(state));
    }
    function shouldShow(game) {
      const price = Number(game?.keyTxAmt ?? game?.keyPrice);
      const matchesPrice = !state.isActive || price >= state.minPrice && price <= state.maxPrice;
      return matchesPrice && (hideDlcSuspended || !state.hideDlc || game?.steamApp?.type !== "dlc") && !libraryManager.isGameOwned(game?.appId) && !libraryManager.isGameIgnored(game?.appId);
    }
    function setHideDlcSuspended(suspended) {
      hideDlcSuspended = Boolean(suspended);
    }
    function apply() {
      onApply();
    }
    function syncInputs() {
      const minInput = document.getElementById("priceFilterMin");
      const maxInput = document.getElementById("priceFilterMax");
      if (state.isActive && minInput) minInput.value = state.minPrice;
      if (state.isActive && maxInput) maxInput.value = state.maxPrice;
    }
    function updatePresets(highlight = true) {
      document.querySelectorAll(".tagBtn[data-steam-py-plus-min]").forEach((button) => {
        const matches = state.isActive && state.minPrice === Number(button.dataset.steamPyPlusMin) && state.maxPrice === Number(button.dataset.steamPyPlusMax);
        button.style.cssText = highlight && matches ? `${PRESET_STYLE}border:1px solid #409EFF;color:#fff;background:#409EFF;` : PRESET_STYLE;
      });
    }
    function createPreset(text, min, max) {
      const button = document.createElement("div");
      button.className = "tagBtn";
      button.dataset.steamPyPlusMin = min;
      button.dataset.steamPyPlusMax = max;
      button.textContent = text;
      button.onclick = () => {
        Object.assign(state, { minPrice: min, maxPrice: max, isActive: true });
        save();
        syncInputs();
        apply();
        updatePresets();
      };
      return button;
    }
    function mount() {
      if (document.getElementById("priceFilterContainer")) return;
      const target = document.querySelector(".tag.flex-row.align-items-center");
      if (!target) return;
      const container = document.createElement("div");
      container.id = "priceFilterContainer";
      container.className = "ml-5-rem flex-row align-items-center";
      container.style.cssText = "font-family:Arial,sans-serif;font-size:.13rem;gap:.08rem;padding:.08rem;border-radius:.04rem;height:.25rem;box-sizing:border-box;";
      const title = document.createElement("span");
      title.className = "tag-titleOne ml-3-rem";
      title.textContent = "筛选";
      title.style.fontWeight = "bold";
      const presets = document.createElement("div");
      presets.className = "flex-row jc-space-flex-start align-items-center pr5-rem";
      presets.style.gap = ".08rem";
      presets.append(createPreset("0-20元", 0, 20), createPreset("20元以上", 20, 9999));
      const inputs = document.createElement("div");
      inputs.className = "flex-row align-items-center";
      inputs.style.gap = ".08rem";
      const hideDlcInput = document.createElement("input");
      hideDlcInput.id = "steamPyPlusHideDlc";
      hideDlcInput.type = "checkbox";
      hideDlcInput.checked = state.hideDlc;
      hideDlcInput.addEventListener("change", (event) => {
        state.hideDlc = event.target.checked;
        save();
        apply();
      });
      const hideDlcLabel = document.createElement("label");
      hideDlcLabel.htmlFor = hideDlcInput.id;
      hideDlcLabel.textContent = "隐藏 DLC";
      const minInput = document.createElement("input");
      minInput.id = "priceFilterMin";
      minInput.type = "number";
      minInput.min = 0;
      minInput.placeholder = "最低价";
      minInput.style.cssText = INPUT_STYLE;
      minInput.addEventListener("input", (event) => {
        state.minPrice = Number.parseFloat(event.target.value) || 0;
        state.isActive = true;
        save();
      });
      const maxInput = document.createElement("input");
      maxInput.id = "priceFilterMax";
      maxInput.type = "number";
      maxInput.min = 0;
      maxInput.placeholder = "最高价";
      maxInput.style.cssText = INPUT_STYLE;
      maxInput.addEventListener("input", (event) => {
        state.maxPrice = Number.parseFloat(event.target.value) || 9999;
        state.isActive = true;
        save();
      });
      const button = document.createElement("button");
      button.className = "ivu-btn ivu-btn-default ivu-btn-sm";
      button.textContent = "筛选";
      button.style.cssText = "margin-left:.04rem;padding:.04rem .12rem;cursor:pointer;background:#409EFF;color:#fff;border:0;border-radius:.04rem;font-size:.13rem;height:.28rem;line-height:.2rem;box-sizing:border-box;";
      button.onclick = () => {
        apply();
        updatePresets(false);
      };
      inputs.append(hideDlcInput, hideDlcLabel, minInput, document.createTextNode("-"), maxInput, button);
      container.append(title, presets, inputs);
      target.appendChild(container);
      syncInputs();
      updatePresets();
    }
    return { apply, mount, setHideDlcSuspended, shouldShow };
  }

  // src/lib/steampy/steampy-plus-rating.js
  var RATING_CLASSES = [
    "overwhelmingly-positive",
    "very-positive",
    "positive",
    "mixed",
    "negative",
    "very-negative"
  ];
  var STEAM_OPEN_BUTTON_CLASS = "steamPyPlusSteamOpenButton";
  function normalizeAppId(appId) {
    const parsed = Number.parseInt(appId, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }
  function getGameAppId(gameSource) {
    return normalizeAppId(typeof gameSource === "object" ? gameSource?.appId : gameSource);
  }
  function getSteamAppId(gameBlock, gameSource) {
    const fallbackAppId = getGameAppId(gameSource);
    if (fallbackAppId) return fallbackAppId;
    const iconImage = gameBlock.querySelector(".cdkGameIcon");
    const imageUrl = iconImage?.dataset.src || iconImage?.src;
    const match = imageUrl?.match(/steam\/apps\/(\d+)/);
    return match ? normalizeAppId(match[1]) : null;
  }
  function getRatingStyle(rating) {
    const percent = Math.round(rating * 100);
    if (percent >= 90) return ["好评如潮", "overwhelmingly-positive"];
    if (percent >= 80) return ["特别好评", "very-positive"];
    if (percent >= 70) return ["多半好评", "positive"];
    if (percent >= 40) return ["褒贬不一", "mixed"];
    if (percent >= 20) return ["多半差评", "negative"];
    return ["特别差评", "very-negative"];
  }
  function createSteamPyRatingEnhancer({ libraryManager, fetchSteamGameByAppId }) {
    let hotGameData = { result: { content: [] } };
    const cardAppIds = /* @__PURE__ */ new WeakMap();
    function setHotGameData(data) {
      hotGameData = data || { result: { content: [] } };
    }
    function findRating(appId, gameSource, extraGames = []) {
      const sourceRating = typeof gameSource === "object" ? Number(gameSource?.rating) : 0;
      if (sourceRating > 0) return sourceRating;
      const appIdNumber = Number(appId);
      const games = [...hotGameData.result?.content || [], ...extraGames];
      return games.find((game) => Number(game.appId) === appIdNumber && Number(game.rating) > 0)?.rating || 0;
    }
    function updateCard(gameBlock, gameSource, extraGames) {
      if (!gameBlock) return;
      const gameName = gameBlock.querySelector(".gameName");
      const appId = getSteamAppId(gameBlock, gameSource);
      if (!appId) {
        gameName?.classList.remove("bg-blue");
        return;
      }
      gameName?.classList.toggle("bg-blue", libraryManager.getState().wish.includes(appId));
      const gameHead = gameBlock.querySelector(".gameHead");
      if (!gameHead) return;
      const ratingElement = gameHead.querySelector(".gameRating");
      const rating = findRating(appId, gameSource, extraGames);
      if (rating <= 0) {
        ratingElement?.remove();
        return;
      }
      const [text, className] = getRatingStyle(rating);
      if (ratingElement) {
        ratingElement.textContent = text;
        ratingElement.classList.remove(...RATING_CLASSES);
        ratingElement.classList.add(className);
        return;
      }
      const newRatingElement = document.createElement("div");
      newRatingElement.className = `gameRating ${className}`;
      newRatingElement.textContent = text;
      gameHead.appendChild(newRatingElement);
    }
    function getGameId(gameSource) {
      return typeof gameSource === "object" ? gameSource?.id ?? gameSource?.gameId ?? null : null;
    }
    function addSteamOpenButton(gameBlock, getUrl) {
      if (gameBlock.dataset.steamPyPlusButtonBound) return;
      gameBlock.dataset.steamPyPlusButtonBound = "true";
      const button = document.createElement("button");
      button.type = "button";
      button.className = STEAM_OPEN_BUTTON_CLASS;
      button.textContent = "Steam";
      button.title = "打开 Steam 商店页面";
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const url = getUrl();
        if (url) window.open(url, "_blank");
      });
      button.addEventListener("mousedown", (event) => {
        if (event.button === 1) event.preventDefault();
      });
      gameBlock.style.position = "relative";
      gameBlock.appendChild(button);
    }
    function processOpen(gameBlock, gameSource, region) {
      const appId = getSteamAppId(gameBlock, gameSource);
      const gameId = getGameId(gameSource);
      if (appId) {
        cardAppIds.set(gameBlock, appId);
      } else {
        cardAppIds.delete(gameBlock);
      }
      addSteamOpenButton(gameBlock, () => {
        const currentAppId = cardAppIds.get(gameBlock);
        return currentAppId ? `https://store.steampowered.com/app/${currentAppId}/` : null;
      });
      if (gameBlock.dataset.steamPyPlusOpenBound) return;
      gameBlock.dataset.steamPyPlusOpenBound = "true";
      gameBlock.addEventListener("mousedown", (event) => {
        if (event.button !== 1 || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        const openDetail = (gameId2) => {
          const base = location.pathname.startsWith("/pro/") ? "https://steampy.com/pro/cdKey/cdkDetail" : "https://steampy.com/cdKey/cdkDetail";
          window.open(`${base}?name=${region}&gameId=${gameId2}`, "_blank");
        };
        if (gameId) {
          openDetail(gameId);
          return;
        }
        const currentAppId = cardAppIds.get(gameBlock);
        if (!currentAppId || !fetchSteamGameByAppId) return;
        fetchSteamGameByAppId(currentAppId).then((result) => {
          const resolvedGameId = result?.content?.[0]?.id;
          if (resolvedGameId) openDetail(resolvedGameId);
        }).catch(() => {
          window.open(`https://store.steampowered.com/app/${currentAppId}/`, "_blank");
        });
      });
    }
    function processCards(gameBlocks, games, extraGames, region = "cn") {
      gameBlocks.forEach((gameBlock, index) => {
        const game = games?.[index];
        updateCard(gameBlock, game, extraGames);
        processOpen(gameBlock, game, region);
      });
    }
    function injectStyle() {
      document.getElementById("steamPyPlusRatingStyle")?.remove();
      const style = document.createElement("style");
      style.id = "steamPyPlusRatingStyle";
      style.textContent = `
      .gameHead .gameRating { padding: 0 8px !important; height: .3rem !important; position: absolute !important; top: 0 !important; left: 0 !important; color: #fff !important; text-align: center !important; line-height: .3rem !important; border-radius: .09rem 0 0 0 !important; font-size: .12rem !important; font-weight: bold !important; z-index: 10 !important; white-space: nowrap !important; }
      .gameRating.overwhelmingly-positive { background: #4CAF50 !important; }
      .gameRating.very-positive { background: #8BC34A !important; }
      .gameRating.positive { background: #CDDC39 !important; color: #333 !important; }
      .gameRating.mixed { background: #FFC107 !important; color: #333 !important; }
      .gameRating.negative { background: #FF9800 !important; }
      .gameRating.very-negative { background: #F44336 !important; }
      .gameblock { position: relative !important; }
      .gameblock .${STEAM_OPEN_BUTTON_CLASS} { position: absolute !important; right: .04rem !important; top: .34rem !important; z-index: 20 !important; padding: 0 .05rem !important; height: .18rem !important; line-height: .18rem !important; font-size: .1rem !important; border: none !important; border-radius: .04rem !important; background: rgba(26, 159, 255, .85) !important; color: #fff !important; cursor: pointer !important; box-shadow: 0 1px 2px rgba(0,0,0,.3) !important; }
      .gameblock .${STEAM_OPEN_BUTTON_CLASS}:hover { background: #0e86e8 !important; }
    `;
      document.head.appendChild(style);
    }
    return { getSteamAppId, injectStyle, processCards, setHotGameData };
  }

  // src/lib/steampy/steampy-plus-sale-start-time.js
  var PRO_DETAIL_PATH = "/pro/cdKey/cdkDetail";
  var SALE_AVATAR_COLUMN_KEY = "steamAva";
  var SALE_START_TIME_COLUMN_KEY = "steamPyPlusSaleStartedAt";
  var STEAMPY_SNOWFLAKE_EPOCH_MS = 1524291141000n;
  var CHINA_TIME_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone: "Asia/Shanghai",
    year: "numeric"
  });
  var SALE_START_TIME_FALLBACK = "暂无";
  function decodeSteamPySaleStartedAt(saleId) {
    const value = String(saleId ?? "");
    let payload;
    if (/^K900\d+$/.test(value)) payload = value.slice(4);
    else if (/^900\d+$/.test(value)) payload = value.slice(3);
    else return null;
    const milliseconds = (BigInt(payload) >> 22n) + STEAMPY_SNOWFLAKE_EPOCH_MS;
    if (milliseconds < 0n || milliseconds > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const timestamp = Number(milliseconds);
    return Number.isNaN(new Date(timestamp).getTime()) ? null : timestamp;
  }
  function formatSteamPySaleStartedAt(saleId) {
    const milliseconds = decodeSteamPySaleStartedAt(saleId);
    if (milliseconds === null) return SALE_START_TIME_FALLBACK;
    const parts = Object.fromEntries(
      CHINA_TIME_FORMATTER.formatToParts(new Date(milliseconds)).filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value])
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  }
  function walkVue3Component(component, visitor, seen = /* @__PURE__ */ new Set()) {
    if (!component || seen.has(component)) return null;
    seen.add(component);
    return visitor(component) || walkVue3VNode2(component.subTree, visitor, seen);
  }
  function walkVue3VNode2(vnode, visitor, seen) {
    if (!vnode) return null;
    if (vnode.component) {
      const matched = walkVue3Component(vnode.component, visitor, seen);
      if (matched) return matched;
    }
    const children = vnode.children;
    if (Array.isArray(children)) {
      for (const child of children) {
        const matched = walkVue3VNode2(child, visitor, seen);
        if (matched) return matched;
      }
    } else if (children && typeof children === "object") {
      for (const child of Object.values(children)) {
        const values = Array.isArray(child) ? child : [child];
        for (const value of values) {
          const matched = walkVue3VNode2(value, visitor, seen);
          if (matched) return matched;
        }
      }
    }
    return null;
  }
  function findDetailVm() {
    const root = document.querySelector("#app")?._vnode?.component;
    if (!root) return null;
    return walkVue3Component(root, (component) => {
      const proxy = component.proxy;
      if (proxy?.$options?.name !== "cdkDetail") return null;
      if (!Array.isArray(proxy.columns) || !Array.isArray(proxy.data)) return null;
      if (typeof proxy.getDataList !== "function" || typeof proxy.handleRowClick !== "function") return null;
      return proxy;
    });
  }
  function installAvatarRenderer(vm) {
    const index = vm.columns.findIndex((column2) => column2?.key === SALE_AVATAR_COLUMN_KEY);
    if (index < 0) return null;
    const column = vm.columns[index];
    const originalRender = column.render;
    const patchedRender = (createElement3, { row }) => {
      const src = String(row?.steamAva ?? "").trim();
      if (!src) {
        return createElement3("span", {
          class: "ivu-avatar ivu-avatar-circle",
          style: { height: "32px", width: "32px" }
        });
      }
      return createElement3("img", {
        alt: "",
        class: "ivu-avatar ivu-avatar-circle",
        src,
        style: {
          height: "32px",
          objectFit: "cover",
          width: "32px"
        }
      });
    };
    column.render = patchedRender;
    vm.columns.splice(index, 1, column);
    return { originalRender, patchedRender };
  }
  function restoreAvatarRenderer(vm, patch) {
    if (!vm || !patch) return;
    const index = vm.columns.findIndex((column2) => column2?.key === SALE_AVATAR_COLUMN_KEY);
    if (index < 0 || vm.columns[index].render !== patch.patchedRender) return;
    const column = vm.columns[index];
    column.render = patch.originalRender;
    vm.columns.splice(index, 1, column);
  }
  function installColumn(vm) {
    if (vm.columns.some((column) => column?.key === SALE_START_TIME_COLUMN_KEY)) return;
    const inventoryIndex = vm.columns.findIndex((column) => column?.title === "库存");
    const insertIndex = inventoryIndex < 0 ? vm.columns.length : inventoryIndex + 1;
    vm.columns.splice(insertIndex, 0, {
      align: "center",
      key: SALE_START_TIME_COLUMN_KEY,
      minWidth: 170,
      sortable: false,
      title: "开始销售时间",
      render: (createElement3, { row }) => createElement3("span", formatSteamPySaleStartedAt(row?.saleId))
    });
  }
  function removeColumn(vm) {
    const index = vm?.columns?.findIndex((column) => column?.key === SALE_START_TIME_COLUMN_KEY) ?? -1;
    if (index >= 0) vm.columns.splice(index, 1);
  }
  function createSteamPySaleStartTimeController({
    pollIntervalMs = 250,
    maxAttempts = 60
  } = {}) {
    let active = false;
    let generation = 0;
    let detailVm = null;
    let avatarPatch = null;
    async function start() {
      if (active) return;
      active = true;
      const currentGeneration = ++generation;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (!active || currentGeneration !== generation || location.pathname !== PRO_DETAIL_PATH) return;
        detailVm = findDetailVm();
        if (detailVm) {
          avatarPatch = installAvatarRenderer(detailVm);
          installColumn(detailVm);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      }
      console.warn("[SteamPy Plus] 新版 CDKey 详情页初始化失败：未找到销售列表 Vue 实例");
    }
    function cleanup() {
      active = false;
      generation += 1;
      removeColumn(detailVm);
      restoreAvatarRenderer(detailVm, avatarPatch);
      avatarPatch = null;
      detailVm = null;
    }
    return { cleanup, start };
  }

  // src/lib/steampy/steampy-plus-want-key-list.js
  var WANT_KEY_BUTTON_ID = "steamPyPlusWantKeyListButton";
  var PRICE_FILTER_KEY = "steamPyPlusWantKeyListPriceFilter";
  var COLUMN_LABELS = { gameName: "游戏", txPrice: "求购价", tx: "数量", oriPrice: "参考价", gameOri: "Steam原价", rating: "好评率", createTime: "时间" };
  var TRACKER_MARK_LABELS2 = { wanted: "想要", ignored: "忽略", owned: "已有" };
  function loadPriceFilter() {
    try {
      const raw = localStorage.getItem(PRICE_FILTER_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
    }
    return { low: null, high: null };
  }
  function savePriceFilter(state) {
    try {
      localStorage.setItem(PRICE_FILTER_KEY, JSON.stringify(state));
    } catch {
    }
  }
  var SORT_OPTIONS4 = [
    { value: "txPrice:asc", label: "求购价 低→高" },
    { value: "txPrice:desc", label: "求购价 高→低" },
    { value: "createTime:desc", label: "最新" },
    { value: "createTime:asc", label: "最早" }
  ];
  function createWantKeyListController({ client, gameTracker }) {
    let overlay = null;
    let tbody = null;
    let progressElement = null;
    let allItems = [];
    let activeSort = "txPrice:asc";
    let priceFilter = loadPriceFilter();
    let currentPage = 1;
    let columnSort = { key: null, dir: "asc" };
    function toggleColumnSort(key, th) {
      if (columnSort.key === key) {
        columnSort.dir = columnSort.dir === "asc" ? "desc" : "asc";
      } else {
        columnSort.key = key;
        columnSort.dir = "asc";
      }
      overlay?.querySelectorAll("thead th[data-sort-key]").forEach((el) => {
        const label = COLUMN_LABELS[el.dataset.sortKey] || "";
        el.textContent = columnSort.key === el.dataset.sortKey ? `${label} ${columnSort.dir === "asc" ? "▲" : "▼"}` : label;
      });
      render();
    }
    function open() {
      if (overlay) return overlay;
      overlay = document.createElement("div");
      overlay.id = "steamPyPlusWantKeyList";
      overlay.style.cssText = "position:fixed;z-index:10000;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.38);";
      const dialog = document.createElement("section");
      dialog.style.cssText = "width:min(9rem,94vw);height:min(85vh,9rem);display:flex;flex-direction:column;gap:.1rem;padding:.2rem;border-radius:.08rem;background:#fff;color:#17233d;box-sizing:border-box;";
      const header = document.createElement("div");
      header.style.cssText = "display:flex;align-items:center;justify-content:space-between;";
      const heading = document.createElement("h3");
      heading.style.cssText = "margin:0;font-size:.18rem;";
      heading.textContent = "求购列表";
      const close = document.createElement("button");
      close.type = "button";
      close.className = "ivu-btn ivu-btn-default ivu-btn-sm";
      close.textContent = "×";
      close.style.cssText = "min-width:.3rem;padding:0;font-size:.2rem;line-height:.3rem;cursor:pointer;";
      close.addEventListener("click", closePanel);
      header.append(heading, close);
      const controls = document.createElement("div");
      controls.style.cssText = "display:flex;gap:.08rem;flex-wrap:wrap;align-items:center;";
      const sortSelect = document.createElement("select");
      sortSelect.style.cssText = "height:.28rem;border:1px solid #dcdee2;border-radius:.04rem;background:#fff;font-size:.13rem;";
      SORT_OPTIONS4.forEach((opt) => {
        const item = document.createElement("option");
        item.value = opt.value;
        item.textContent = opt.label;
        sortSelect.append(item);
      });
      sortSelect.value = activeSort;
      sortSelect.addEventListener("change", () => {
        activeSort = sortSelect.value;
        load();
      });
      controls.append(sortSelect);
      const lowInput = document.createElement("input");
      lowInput.type = "number";
      lowInput.placeholder = "最低价";
      lowInput.style.cssText = "width:3.2rem;height:.28rem;border:1px solid #dcdee2;border-radius:.04rem;font-size:.13rem;";
      controls.append(lowInput);
      const highInput = document.createElement("input");
      highInput.type = "number";
      highInput.placeholder = "最高价";
      highInput.style.cssText = "width:3.2rem;height:.28rem;border:1px solid #dcdee2;border-radius:.04rem;font-size:.13rem;";
      controls.append(highInput);
      const filterBtn = document.createElement("button");
      filterBtn.type = "button";
      filterBtn.className = "ivu-btn ivu-btn-default ivu-btn-sm";
      filterBtn.textContent = "筛选";
      filterBtn.addEventListener("click", () => {
        priceFilter.low = parseFloat(lowInput.value) || null;
        priceFilter.high = parseFloat(highInput.value) || null;
        savePriceFilter(priceFilter);
        render();
      });
      controls.append(filterBtn);
      const autoLoadCheckbox = document.createElement("input");
      autoLoadCheckbox.type = "checkbox";
      autoLoadCheckbox.checked = true;
      autoLoadCheckbox.style.cssText = "cursor:pointer;";
      const autoLoadLabel = document.createElement("label");
      autoLoadLabel.style.cssText = "display:flex;align-items:center;gap:.04rem;font-size:.13rem;cursor:pointer;";
      autoLoadLabel.append(autoLoadCheckbox, document.createTextNode("自动加载"));
      controls.append(autoLoadLabel);
      const refreshBtn = document.createElement("button");
      refreshBtn.type = "button";
      refreshBtn.className = "ivu-btn ivu-btn-primary ivu-btn-sm";
      refreshBtn.textContent = "加载";
      refreshBtn.addEventListener("click", () => load());
      controls.append(refreshBtn);
      const pageInput = document.createElement("input");
      pageInput.type = "number";
      pageInput.value = "1";
      pageInput.style.cssText = "width:2.4rem;height:.28rem;border:1px solid #dcdee2;border-radius:.04rem;font-size:.13rem;";
      controls.append(pageInput);
      const pageBtn = document.createElement("button");
      pageBtn.type = "button";
      pageBtn.className = "ivu-btn ivu-btn-default ivu-btn-sm";
      pageBtn.textContent = "跳转";
      pageBtn.addEventListener("click", () => {
        const n = parseInt(pageInput.value, 10);
        if (n > 0) {
          currentPage = n;
          load();
        }
      });
      controls.append(pageBtn);
      if (priceFilter.low !== null) lowInput.value = priceFilter.low;
      if (priceFilter.high !== null) highInput.value = priceFilter.high;
      progressElement = document.createElement("div");
      progressElement.style.cssText = "font-size:.13rem;color:#666;";
      const tableWrap = document.createElement("div");
      tableWrap.style.cssText = "flex:1;overflow:auto;min-height:0;";
      const table = document.createElement("table");
      table.style.cssText = "width:100%;border-collapse:collapse;font-size:.13rem;";
      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      headRow.style.cssText = "background:#f5f7fa;position:sticky;top:0;";
      Object.entries(COLUMN_LABELS).forEach(([key, label]) => {
        const th = document.createElement("th");
        th.style.cssText = "padding:.08rem .1rem;border:1px solid #e8eaec;text-align:left;cursor:pointer;user-select:none;";
        th.textContent = label;
        th.dataset.sortKey = key;
        th.addEventListener("click", () => toggleColumnSort(key, th));
        headRow.append(th);
      });
      thead.append(headRow);
      tbody = document.createElement("tbody");
      table.append(thead, tbody);
      tableWrap.append(table);
      dialog.append(header, controls, progressElement, tableWrap);
      overlay.append(dialog);
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) closePanel();
      });
      document.body.append(overlay);
      if (autoLoadCheckbox.checked) load();
      return overlay;
    }
    function closePanel() {
      overlay?.remove();
      overlay = null;
      tbody = null;
      progressElement = null;
      allItems = [];
    }
    async function load() {
      if (!overlay) return;
      const [sortField, sortOrder] = activeSort.split(":");
      const url = new URL("https://steampy.com/xboot/wantKeyOrder/showAll");
      url.searchParams.set("pageNumber", String(currentPage));
      url.searchParams.set("pageSize", "100");
      url.searchParams.set("sort", sortField);
      url.searchParams.set("order", sortOrder);
      progressElement.textContent = "加载中…";
      progressElement.style.color = "#666";
      try {
        const result = await client.requestJson(url);
        allItems = result?.content || [];
        render();
      } catch (error) {
        progressElement.textContent = `加载失败：${error.message}`;
        progressElement.style.color = "#ed4014";
      }
    }
    function render() {
      if (!tbody) return;
      let items = [...allItems];
      if (priceFilter.low !== null) items = items.filter((i) => Number(i.txPrice) >= priceFilter.low);
      if (priceFilter.high !== null) items = items.filter((i) => Number(i.txPrice) <= priceFilter.high);
      if (columnSort.key) {
        const key = columnSort.key;
        const dir = columnSort.dir === "asc" ? 1 : -1;
        items.sort((a, b) => {
          const va = a[key];
          const vb = b[key];
          if (key === "gameName") return dir * String(va ?? "").localeCompare(String(vb ?? ""));
          const na = Number(va);
          const nb = Number(vb);
          if (Number.isFinite(na) && Number.isFinite(nb)) return dir * (na - nb);
          return 0;
        });
      }
      tbody.replaceChildren();
      items.forEach((item) => {
        const tr = document.createElement("tr");
        Object.entries(COLUMN_LABELS).forEach(([key]) => {
          const td = document.createElement("td");
          td.style.cssText = "padding:.06rem .1rem;border:1px solid #e8eaec;";
          if (key === "gameName") {
            const gameId = item.gameId;
            if (gameId) {
              const link = document.createElement("a");
              link.textContent = item.gameName || `--`;
              const base = location.pathname.startsWith("/pro/") ? "https://steampy.com/pro/cdKey/cdkDetail" : "https://steampy.com/cdKey/cdkDetail";
              link.href = `${base}?name=cn&gameId=${gameId}`;
              link.target = "_blank";
              link.style.cssText = "color:#2d8cf0;text-decoration:none;";
              td.append(link);
            } else {
              td.textContent = item.gameName || "--";
            }
          } else if (key === "rating") {
            const r = Number(item[key]);
            td.textContent = r > 0 ? `${Math.round(r * 100)}%` : "--";
            td.style.color = r >= 0.8 ? "#0a7d33" : r >= 0.7 ? "#2f86eb" : r >= 0.4 ? "#e69f00" : r > 0 ? "#d55e00" : "#999";
          } else if (key === "createTime") {
            td.textContent = item.createTime || "--";
          } else {
            td.textContent = formatPrice(item[key]);
          }
          tr.append(td);
        });
        if (gameTracker) {
          const gameInfo = { appId: item.appId, gameId: item.gameId, name: item.gameName };
          const status = gameTracker.getStatus(gameInfo);
          const actionRow = document.createElement("div");
          actionRow.style.cssText = "margin-top:2px;display:flex;gap:2px;flex-wrap:wrap;";
          ["wanted", "ignored", "owned"].forEach((candidate) => {
            const active = candidate === status;
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = TRACKER_MARK_LABELS2[candidate];
            button.title = active ? `取消"${TRACKER_MARK_LABELS2[candidate]}"标记` : `标记为${TRACKER_MARK_LABELS2[candidate]}`;
            button.style.cssText = `font-size:10px;height:16px;line-height:16px;padding:0 3px;border:1px solid ${active ? "#2d8cf0" : "#c9cdd4"};border-radius:3px;background:${active ? "#2d8cf0" : "#fff"};color:${active ? "#fff" : "#666"};cursor:pointer;`;
            button.addEventListener("click", (event) => {
              event.stopPropagation();
              gameTracker.markGame(gameInfo, active ? null : candidate, { silent: true });
              render();
            });
            actionRow.append(button);
          });
          tr.lastElementChild.append(actionRow);
        }
        tbody.append(tr);
      });
      const filtered = priceFilter.low !== null || priceFilter.high !== null ? items.length : allItems.length;
      progressElement.textContent = `第 ${currentPage} 页，${filtered}/${allItems.length} 条`;
      progressElement.style.color = "#666";
    }
    function mount() {
      if (document.getElementById(WANT_KEY_BUTTON_ID)) return;
      const anchor = document.querySelector(".tag.flex-row.align-items-center");
      if (!anchor) return;
      const button = document.createElement("button");
      button.id = WANT_KEY_BUTTON_ID;
      button.type = "button";
      button.className = "ivu-btn ivu-btn-default ivu-btn-sm";
      button.textContent = "求购列表";
      button.style.cssText = "margin-left:.08rem;";
      button.addEventListener("click", () => open());
      anchor.append(button);
    }
    function registerMenu() {
      if (typeof GM_registerMenuCommand === "function") {
        GM_registerMenuCommand("打开求购列表", () => open());
      }
    }
    return { open, close: closePanel, mount, registerMenu };
  }

  // src/lib/steampy/steampy-plus-seller-batch.js
  var STEAM_APP_URL = "https://store.steampowered.com/app/";
  var KEY_SALE_REQUEST_INTERVAL_MS = 10500;
  function waitFor2(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
  function errorRecord(row, message, column = null, code = "invalid") {
    return {
      code,
      column,
      lineNumber: row?.lineNumber ?? null,
      rawLine: row?.rawLine ?? "",
      message
    };
  }
  function parseCsvLine(line, lineNumber) {
    const fields = [];
    let field = "";
    let quoted = false;
    let afterQuote = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (quoted) {
        if (character === '"') {
          if (line[index + 1] === '"') {
            field += '"';
            index += 1;
          } else {
            quoted = false;
            afterQuote = true;
          }
        } else {
          field += character;
        }
        continue;
      }
      if (afterQuote) {
        if (character === ",") {
          fields.push(field.trim());
          field = "";
          afterQuote = false;
        } else if (/\s/.test(character)) {
          continue;
        } else {
          return { error: `第 ${lineNumber} 行：引号后只能出现逗号或行尾`, column: fields.length + 1 };
        }
        continue;
      }
      if (character === ",") {
        fields.push(field.trim());
        field = "";
      } else if (character === '"' && field.trim() === "") {
        field = "";
        quoted = true;
      } else {
        field += character;
      }
    }
    if (quoted) return { error: `第 ${lineNumber} 行：引号未闭合（不支持跨行字段）`, column: fields.length + 1 };
    fields.push(field.trim());
    return { fields };
  }
  function parseBatchCsv(input) {
    const text = String(input ?? "").replace(/^\uFEFF/, "");
    const rows = [];
    const errors = [];
    const seenKeys = /* @__PURE__ */ new Map();
    const lines = text.split(/\r?\n/);
    lines.forEach((rawLine, lineIndex) => {
      const lineNumber = lineIndex + 1;
      if (rawLine.trim() === "") return;
      const parsed = parseCsvLine(rawLine, lineNumber);
      if (parsed.error) {
        errors.push({ code: "csv", column: parsed.column, lineNumber, rawLine, message: parsed.error });
        return;
      }
      const fields = parsed.fields;
      if (fields.length < 2 || fields.length > 4) {
        errors.push({ code: "field-count", column: null, lineNumber, rawLine, message: `第 ${lineNumber} 行：CSV 必须有 2 至 4 列` });
        return;
      }
      const [gameName = "", key = "", appId = "", gameId = ""] = fields;
      const row = { lineNumber, rawLine, gameName, key, appId, gameId };
      if (!key) errors.push(errorRecord(row, "key 不能为空", 2, "required-key"));
      if (!gameName && !appId && !gameId) errors.push(errorRecord(row, "至少提供 gameName、appId 或 gameId", null, "missing-locator"));
      if (appId && !/^[1-9][0-9]*$/.test(appId)) errors.push(errorRecord(row, "appId 必须是正整数文本", 3, "invalid-app-id"));
      if (gameId && !/^[1-9][0-9]*$/.test(gameId)) errors.push(errorRecord(row, "gameId 必须是正整数文本", 4, "invalid-game-id"));
      if (key) {
        const previous = seenKeys.get(key);
        if (previous) errors.push(errorRecord(row, `key 与第 ${previous} 行重复`, 2, "duplicate-key"));
        else seenKeys.set(key, lineNumber);
      }
      rows.push(row);
    });
    return { rows, errors };
  }
  function contentOf(response) {
    return response?.result?.content ?? response?.content ?? response?.result ?? response;
  }
  function uniqueGame(response) {
    const content = contentOf(response);
    const list = Array.isArray(content) ? content : [];
    if (list.length !== 1) return null;
    const item = list[0];
    const id = item?.id ?? item?.gameId;
    if (id === void 0 || id === null) return null;
    return {
      appId: item?.appId === void 0 || item?.appId === null ? "" : String(item.appId),
      gameId: String(id),
      gameName: String(item?.gameName ?? item?.name ?? "")
    };
  }
  async function preflightBatch(rows, {
    client,
    region = "cn",
    fetchKeySaleList = client?.fetchKeySaleList
  } = {}) {
    if (!client?.fetchSaleKeyByUrl || !client?.fetchSaleKeyByName || !fetchKeySaleList) {
      throw new TypeError("preflightBatch 需要 fetchSaleKeyByUrl、fetchSaleKeyByName 和 fetchKeySaleList");
    }
    const errors = [];
    const resolved = [];
    for (const row of rows) {
      try {
        let gameId = row.gameId || "";
        let matchedGame = null;
        if (row.appId) {
          matchedGame = uniqueGame(await client.fetchSaleKeyByUrl(`${STEAM_APP_URL}${row.appId}/`, region));
          if (!matchedGame) throw new Error("appId 未唯一解析到 SteamPy 商品");
          if (gameId && gameId !== matchedGame.gameId) {
            throw new Error(`appId 解析到 gameId=${matchedGame.gameId}，与显式 gameId=${gameId} 冲突`);
          }
          gameId ||= matchedGame.gameId;
        }
        if (!gameId) {
          matchedGame = uniqueGame(await client.fetchSaleKeyByName(row.gameName, region));
          if (!matchedGame) throw new Error("gameName 未唯一解析到 SteamPy 商品");
          gameId = matchedGame.gameId;
        }
        resolved.push({
          ...row,
          appId: row.appId || matchedGame?.appId || "",
          gameId,
          resolvedGameName: matchedGame?.gameName || row.gameName
        });
      } catch (error) {
        errors.push(errorRecord(row, error?.message || String(error), null, "resolve"));
      }
    }
    const groups = /* @__PURE__ */ new Map();
    for (const row of resolved) {
      if (!groups.has(row.gameId)) {
        groups.set(row.gameId, {
          appId: row.appId,
          gameId: row.gameId,
          gameName: row.resolvedGameName || row.gameName,
          rows: [],
          keys: []
        });
      }
      const group = groups.get(row.gameId);
      group.rows.push(row);
      group.keys.push(row.key);
    }
    for (const group of groups.values()) {
      try {
        const response = await fetchKeySaleList({ gameId: group.gameId, region });
        const content = contentOf(response);
        const list = Array.isArray(content) ? content : [];
        if (!list.length) throw new Error("SteamPy 商品没有可用挂单价格");
        group.keyPrice = list[0]?.keyPrice;
        if (group.keyPrice === void 0 || group.keyPrice === null || group.keyPrice === "") throw new Error("SteamPy 商品最低挂单缺少 keyPrice");
      } catch (error) {
        for (const row of group.rows) errors.push(errorRecord(row, error?.message || String(error), null, "price"));
      }
    }
    return { rows: resolved, groups: [...groups.values()].filter((group) => group.keyPrice !== void 0), errors };
  }
  async function submitBatch(groups, {
    client,
    minimumIntervalMs = KEY_SALE_REQUEST_INTERVAL_MS,
    now = () => Date.now(),
    onSubmitting,
    onWaiting,
    region = "cn",
    shouldContinue = () => true,
    wait = waitFor2
  } = {}) {
    if (!client?.startKeySale) throw new TypeError("submitBatch 需要 startKeySale");
    const results = [];
    let stopped = false;
    let pendingGroups = [];
    let lastRequestCompletedAt = null;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index];
      if (!shouldContinue() || client.isTokenInvalid?.()) {
        stopped = true;
        pendingGroups = groups.slice(index);
        break;
      }
      if (lastRequestCompletedAt !== null) {
        const waitMs = Math.max(0, lastRequestCompletedAt + minimumIntervalMs - now());
        if (waitMs > 0) {
          onWaiting?.({ group, index, total: groups.length, waitMs });
          await wait(waitMs);
        }
        if (!shouldContinue() || client.isTokenInvalid?.()) {
          stopped = true;
          pendingGroups = groups.slice(index);
          break;
        }
      }
      onSubmitting?.({ group, index, total: groups.length });
      try {
        const result = await client.startKeySale({
          region,
          gameId: group.gameId,
          keys: group.keys.join("\n"),
          sellPrice: group.keyPrice
        });
        results.push({ ok: true, gameId: group.gameId, rows: group.rows, rawLines: group.rows.map((row) => row.rawLine), result });
      } catch (error) {
        results.push({ ok: false, gameId: group.gameId, rows: group.rows, rawLines: group.rows.map((row) => row.rawLine), error, message: error?.message || String(error) });
        if (client.isTokenInvalid?.()) {
          stopped = true;
          pendingGroups = groups.slice(index + 1);
          break;
        }
      } finally {
        lastRequestCompletedAt = now();
      }
    }
    return { results, stopped, pendingGroups };
  }

  // src/lib/steampy/steampy-plus-seller.js
  var SELLER_PATH = "/pro/seller/sellerCDKey";
  var BATCH_BUTTON_ATTRIBUTE = "data-steampy-plus-batch-add";
  var BATCH_MODAL_ATTRIBUTE = "data-steampy-plus-batch-modal";
  var BATCH_STYLE_ATTRIBUTE = "data-steampy-plus-batch-style";
  var REGION_BY_LABEL = {
    国区: "cn",
    俄罗斯区: "ru",
    全球区: "us",
    土区: "tl"
  };
  function isSellerPage() {
    return location.pathname.replace(/\/+$/, "") === SELLER_PATH;
  }
  function createElement(tagName, options = {}) {
    const element = document.createElement(tagName);
    if (options.className) element.className = options.className;
    if (options.text !== void 0) element.textContent = options.text;
    if (options.type) element.type = options.type;
    if (options.disabled !== void 0) element.disabled = options.disabled;
    if (options.attributes) {
      Object.entries(options.attributes).forEach(([name, value]) => {
        element.setAttribute(name, value);
      });
    }
    return element;
  }
  function errorMessage(error) {
    return error?.message || String(error);
  }
  function rowLabel(row) {
    const locator = row.gameName || (row.appId ? `AppID ${row.appId}` : `gameId ${row.gameId}`);
    return `第 ${row.lineNumber} 行 · ${locator}`;
  }
  function collectFailedRows(results, groups, stoppedAt) {
    const rows = [];
    results.forEach((result) => {
      if (!result?.ok) rows.push(...result?.rows || []);
    });
    if (stoppedAt !== null) {
      groups.slice(stoppedAt).forEach((group) => rows.push(...group.rows));
    }
    return rows;
  }
  function createSteamPySellerController({
    client,
    parseBatchCsv: parseBatchCsv2,
    preflightBatch: preflightBatch2,
    submitBatch: submitBatch2
  } = {}) {
    let started = false;
    let observer = null;
    let injectionScheduled = false;
    let modal = null;
    let removeModalKeydown = null;
    let lifecycleGeneration = 0;
    let preservedDraft = "";
    let submissionActive = false;
    function currentRegionSnapshot() {
      const activeRegion = document.querySelector(".area-wap > .qu-li-a");
      const label = activeRegion?.textContent.trim() || "";
      const region = REGION_BY_LABEL[label];
      if (!region) throw new Error("无法识别当前出售区域，请刷新页面后重试");
      return { label, region };
    }
    function assertRegionSnapshot(snapshot) {
      const current = currentRegionSnapshot();
      if (current.region !== snapshot.region || current.label !== snapshot.label) {
        throw new Error(`出售区域已从“${snapshot.label}”切换为“${current.label}”，请重新预检`);
      }
    }
    function ensureStyle() {
      if (document.querySelector(`[${BATCH_STYLE_ATTRIBUTE}]`)) return;
      const style = createElement("style", {
        attributes: { [BATCH_STYLE_ATTRIBUTE]: "true" }
      });
      style.textContent = `
      [${BATCH_MODAL_ATTRIBUTE}] {
        position: fixed;
        inset: 0;
        z-index: 2147483000;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        background: rgba(0, 0, 0, 0.55);
        box-sizing: border-box;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-dialog {
        width: min(920px, 100%);
        max-height: min(840px, calc(100vh - 48px));
        display: flex;
        flex-direction: column;
        gap: 14px;
        padding: 22px;
        overflow: auto;
        border-radius: 10px;
        background: #fff;
        color: #1f2329;
        box-shadow: 0 16px 48px rgba(0, 0, 0, 0.3);
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-header,
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-actions,
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-confirm {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-header {
        justify-content: space-between;
      }
      [${BATCH_MODAL_ATTRIBUTE}] h2,
      [${BATCH_MODAL_ATTRIBUTE}] p {
        margin: 0;
      }
      [${BATCH_MODAL_ATTRIBUTE}] textarea {
        min-height: 210px;
        padding: 10px;
        resize: vertical;
        border: 1px solid #c9cdd4;
        border-radius: 6px;
        font: 13px/1.6 ui-monospace, SFMono-Regular, Consolas, monospace;
      }
      [${BATCH_MODAL_ATTRIBUTE}] button {
        min-height: 34px;
        padding: 0 16px;
        border: 1px solid #c9cdd4;
        border-radius: 5px;
        background: #fff;
        cursor: pointer;
      }
      [${BATCH_MODAL_ATTRIBUTE}] button.sp-batch-primary {
        border-color: #165dff;
        background: #165dff;
        color: #fff;
      }
      [${BATCH_MODAL_ATTRIBUTE}] button:disabled,
      [${BATCH_MODAL_ATTRIBUTE}] textarea:disabled {
        cursor: not-allowed;
        opacity: 0.6;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-close {
        min-width: 34px;
        padding: 0;
        font-size: 22px;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-panel {
        display: none;
        padding: 12px;
        border-radius: 6px;
        background: #f2f3f5;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-panel[data-visible="true"] {
        display: block;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-list {
        display: grid;
        gap: 8px;
        margin: 10px 0 0;
        padding: 0;
        list-style: none;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-error {
        color: #cb2634;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-success {
        color: #168344;
      }
      [${BATCH_MODAL_ATTRIBUTE}] .sp-batch-progress {
        font-weight: 600;
      }
    `;
      document.head.append(style);
    }
    function closeModal() {
      if (!modal || modal.running) return;
      removeModalKeydown?.();
      removeModalKeydown = null;
      modal.root.remove();
      modal = null;
    }
    function setSubmissionActive(active) {
      submissionActive = active;
      const batchButton = document.querySelector(`[${BATCH_BUTTON_ATTRIBUTE}]`);
      if (batchButton) {
        batchButton.disabled = active;
        batchButton.textContent = active ? "批量上架处理中" : "批量添加CDKey";
      }
    }
    function openModal() {
      if (modal || submissionActive || !isSellerPage()) return;
      ensureStyle();
      const root = createElement("div", {
        attributes: {
          [BATCH_MODAL_ATTRIBUTE]: "true",
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": "steampy-plus-batch-title"
        }
      });
      const dialog = createElement("section", { className: "sp-batch-dialog" });
      const header = createElement("div", { className: "sp-batch-header" });
      const title = createElement("h2", {
        text: "批量添加 CDKey",
        attributes: { id: "steampy-plus-batch-title" }
      });
      const closeButton = createElement("button", {
        className: "sp-batch-close",
        text: "×",
        type: "button",
        attributes: { "aria-label": "关闭批量添加窗口" }
      });
      header.append(title, closeButton);
      const format = createElement("p", {
        text: "固定无表头 CSV：gameName,key,appId,gameId。每行 2–4 列；至少填写 gameName、appId、gameId 之一，ID 始终按文本处理。"
      });
      const textarea = createElement("textarea", {
        attributes: {
          placeholder: '示例：\n"Chillquarium","AAAAA-BBBBB-CCCCC","2276930",',
          "aria-label": "批量 CDKey CSV"
        }
      });
      const status = createElement("p", {
        text: "请先预检；预检不会提交 CDKey。",
        attributes: { "aria-live": "polite" }
      });
      const errorPanel = createElement("section", {
        className: "sp-batch-panel sp-batch-error",
        attributes: { "data-visible": "false" }
      });
      const previewPanel = createElement("section", {
        className: "sp-batch-panel",
        attributes: { "data-visible": "false" }
      });
      const progressPanel = createElement("section", {
        className: "sp-batch-panel",
        attributes: { "data-visible": "false", "aria-live": "polite" }
      });
      const confirmLabel = createElement("label", { className: "sp-batch-confirm" });
      const confirmCheckbox = createElement("input", { type: "checkbox", disabled: true });
      const confirmText = createElement("span", { text: "我已核对预览内容和出售区域，并确认开始真实上架。" });
      confirmLabel.append(confirmCheckbox, confirmText);
      const actions = createElement("div", { className: "sp-batch-actions" });
      const preflightButton = createElement("button", {
        className: "sp-batch-primary",
        text: "预检",
        type: "button"
      });
      const submitButton = createElement("button", {
        className: "sp-batch-primary",
        text: "确认并串行上架",
        type: "button",
        disabled: true
      });
      const refreshButton = createElement("button", {
        text: "刷新页面",
        type: "button",
        disabled: true
      });
      const cancelButton = createElement("button", { text: "关闭", type: "button" });
      actions.append(preflightButton, submitButton, refreshButton, cancelButton);
      dialog.append(
        header,
        format,
        textarea,
        status,
        errorPanel,
        previewPanel,
        progressPanel,
        confirmLabel,
        actions
      );
      root.append(dialog);
      document.body.append(root);
      const state = {
        confirmCheckbox,
        preflightResult: null,
        regionSnapshot: null,
        root,
        running: false,
        textarea
      };
      modal = state;
      if (preservedDraft) {
        textarea.value = preservedDraft;
        status.textContent = "已恢复上次离开页面时尚未完成的输入，请重新预检。";
        preservedDraft = "";
      }
      function clearPanel(panel) {
        panel.replaceChildren();
        panel.dataset.visible = "false";
      }
      function renderErrors(errors) {
        clearPanel(errorPanel);
        if (!errors.length) return;
        errorPanel.dataset.visible = "true";
        errorPanel.append(createElement("strong", { text: `发现 ${errors.length} 个问题` }));
        const list = createElement("ul", { className: "sp-batch-list" });
        errors.forEach((error) => {
          const prefix = error.lineNumber ? `第 ${error.lineNumber} 行：` : "";
          list.append(createElement("li", { text: `${prefix}${error.message || errorMessage(error)}` }));
        });
        errorPanel.append(list);
      }
      function renderPreview(result, snapshot) {
        clearPanel(previewPanel);
        previewPanel.dataset.visible = "true";
        previewPanel.append(
          createElement("strong", {
            text: `出售区域：${snapshot.label}；共 ${result.rows.length} 行、${result.groups.length} 个商品`
          })
        );
        const list = createElement("ul", { className: "sp-batch-list" });
        result.groups.forEach((group) => {
          const name = group.gameName || (group.appId ? `AppID ${group.appId}` : "未命名商品");
          const appIdText = group.appId ? ` · AppID ${group.appId}` : "";
          list.append(
            createElement("li", {
              text: `${name}${appIdText} · gameId ${group.gameId} · ${group.rows.length} 个 Key · 挂单价 ${group.keyPrice}`
            })
          );
        });
        previewPanel.append(list);
      }
      function resetPreflight() {
        state.preflightResult = null;
        state.regionSnapshot = null;
        confirmCheckbox.checked = false;
        confirmCheckbox.disabled = true;
        submitButton.disabled = true;
        refreshButton.disabled = true;
        clearPanel(errorPanel);
        clearPanel(previewPanel);
        clearPanel(progressPanel);
        status.className = "";
        status.textContent = "内容已改变，请重新预检。";
      }
      function setRunning(running) {
        state.running = running;
        textarea.disabled = running;
        preflightButton.disabled = running;
        confirmCheckbox.disabled = running || !state.preflightResult;
        submitButton.disabled = running || !confirmCheckbox.checked || !state.preflightResult;
        closeButton.disabled = running;
        cancelButton.disabled = running;
      }
      async function runPreflight() {
        if (typeof parseBatchCsv2 !== "function" || typeof preflightBatch2 !== "function" || !client) {
          renderErrors([{ message: "批量功能依赖未完成接线，请刷新脚本后重试" }]);
          return;
        }
        let snapshot;
        let parsed;
        try {
          snapshot = currentRegionSnapshot();
          parsed = parseBatchCsv2(textarea.value);
        } catch (error) {
          renderErrors([{ message: errorMessage(error) }]);
          status.textContent = "输入或区域读取失败，不会提交任何 CDKey。";
          return;
        }
        renderErrors(parsed.errors || []);
        if (!parsed.rows?.length || parsed.errors?.length) {
          status.textContent = parsed.rows?.length ? "请修正输入问题后重新预检。" : "没有可预检的有效行。";
          return;
        }
        setRunning(true);
        status.textContent = `正在预检 ${parsed.rows.length} 行，当前区域：${snapshot.label}…`;
        try {
          const result = await preflightBatch2(parsed.rows, { client, region: snapshot.region });
          assertRegionSnapshot(snapshot);
          renderErrors(result.errors || []);
          renderPreview(result, snapshot);
          if (result.errors?.length || !result.groups?.length) {
            status.textContent = "预检未通过，不会启用提交。";
            return;
          }
          state.preflightResult = result;
          state.regionSnapshot = snapshot;
          confirmCheckbox.disabled = false;
          status.className = "sp-batch-success";
          status.textContent = "预检通过。请核对区域、商品、Key 数量和挂单价后勾选确认。";
        } catch (error) {
          renderErrors([{ message: errorMessage(error) }]);
          status.textContent = "预检失败，不会提交任何 CDKey。";
        } finally {
          setRunning(false);
        }
      }
      async function runSubmission() {
        if (!state.preflightResult || typeof submitBatch2 !== "function") return;
        try {
          assertRegionSnapshot(state.regionSnapshot);
        } catch (error) {
          resetPreflight();
          renderErrors([{ message: errorMessage(error) }]);
          return;
        }
        const submissionGeneration = lifecycleGeneration;
        const { groups } = state.preflightResult;
        let allResults = [];
        let stoppedAt = null;
        setSubmissionActive(true);
        setRunning(true);
        progressPanel.dataset.visible = "true";
        status.className = "";
        status.textContent = `开始在“${state.regionSnapshot.label}”串行上架，运行期间不可编辑或关闭。`;
        let batchResult;
        try {
          batchResult = await submitBatch2(groups, {
            client,
            region: state.regionSnapshot.region,
            shouldContinue: () => submissionGeneration === lifecycleGeneration && started && isSellerPage(),
            onWaiting: ({ index, total, waitMs }) => {
              progressPanel.replaceChildren(
                createElement("p", {
                  className: "sp-batch-progress",
                  text: `已处理 ${index}/${total} 组，等待 ${Math.ceil(waitMs / 1e3)} 秒后提交下一组`
                })
              );
            },
            onSubmitting: ({ group, index, total }) => {
              progressPanel.replaceChildren(
                createElement("p", {
                  className: "sp-batch-progress",
                  text: `正在提交 ${index + 1}/${total}：gameId ${group.gameId}，${group.rows.length} 个 Key`
                })
              );
            }
          });
        } catch (error) {
          batchResult = {
            results: [],
            stopped: true,
            pendingGroups: groups
          };
          console.error("[SteamPy Plus] 批量上架队列异常", error);
        }
        allResults = batchResult.results || [];
        if (batchResult.stopped) {
          stoppedAt = groups.length - (batchResult.pendingGroups?.length || 0);
        }
        const failedRows = collectFailedRows(allResults, groups, stoppedAt);
        const failedInput = failedRows.map((row) => row.rawLine).filter(Boolean).join("\n");
        if (submissionGeneration !== lifecycleGeneration || !started || !isSellerPage()) {
          preservedDraft = failedInput;
          state.running = false;
          setSubmissionActive(false);
          return;
        }
        const succeeded = allResults.filter((result) => result.ok).length;
        const failed = allResults.filter((result) => !result.ok).length + (stoppedAt === null ? 0 : groups.length - stoppedAt);
        textarea.value = failedInput;
        progressPanel.replaceChildren(
          createElement("p", {
            className: failedRows.length ? "sp-batch-error" : "sp-batch-success",
            text: `完成：成功 ${succeeded} 组，失败或未执行 ${failed} 组${stoppedAt === null ? "" : "，队列已提前停止"}。`
          })
        );
        if (failedRows.length) {
          const list = createElement("ul", { className: "sp-batch-list sp-batch-error" });
          allResults.filter((result) => !result.ok).forEach((result) => {
            const affected = (result.rows || []).map(rowLabel).join("、");
            list.append(createElement("li", { text: `${affected}：${result.message || errorMessage(result.error)}` }));
          });
          progressPanel.append(list);
          status.textContent = "失败和未执行的原始行已保留在输入框，可刷新数据后重新预检。";
        } else {
          status.className = "sp-batch-success";
          status.textContent = "全部提交完成。请刷新页面查看最新挂单列表。";
        }
        state.preflightResult = null;
        state.regionSnapshot = null;
        confirmCheckbox.checked = false;
        submitButton.disabled = true;
        refreshButton.disabled = false;
        setRunning(false);
        setSubmissionActive(false);
      }
      textarea.addEventListener("input", resetPreflight);
      preflightButton.addEventListener("click", runPreflight);
      confirmCheckbox.addEventListener("change", () => {
        submitButton.disabled = !confirmCheckbox.checked || !state.preflightResult;
      });
      submitButton.addEventListener("click", runSubmission);
      refreshButton.addEventListener("click", () => location.reload());
      closeButton.addEventListener("click", closeModal);
      cancelButton.addEventListener("click", closeModal);
      root.addEventListener("click", (event) => {
        if (event.target === root) closeModal();
      });
      const onKeydown = (event) => {
        if (event.key === "Escape") closeModal();
      };
      document.addEventListener("keydown", onKeydown);
      removeModalKeydown = () => document.removeEventListener("keydown", onKeydown);
      textarea.focus();
    }
    function injectButton() {
      injectionScheduled = false;
      if (!started || !isSellerPage()) return;
      const actionBar = document.querySelector(".cdkTrade-layout > .w100.tc");
      if (!actionBar || actionBar.querySelector(`[${BATCH_BUTTON_ATTRIBUTE}]`)) return;
      const addButton = [...actionBar.querySelectorAll(":scope > button")].find((button) => button.textContent.trim() === "添加CDKey");
      if (!addButton) return;
      const batchButton = createElement("button", {
        className: addButton.className,
        text: submissionActive ? "批量上架处理中" : "批量添加CDKey",
        type: "button",
        disabled: submissionActive,
        attributes: { [BATCH_BUTTON_ATTRIBUTE]: "true" }
      });
      batchButton.addEventListener("click", openModal);
      addButton.insertAdjacentElement("afterend", batchButton);
    }
    function scheduleInjection() {
      if (injectionScheduled) return;
      injectionScheduled = true;
      queueMicrotask(injectButton);
    }
    function start() {
      if (started) return;
      started = true;
      observer = new MutationObserver(scheduleInjection);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      scheduleInjection();
    }
    function cleanup() {
      started = false;
      lifecycleGeneration += 1;
      injectionScheduled = false;
      observer?.disconnect();
      observer = null;
      document.querySelectorAll(`[${BATCH_BUTTON_ATTRIBUTE}]`).forEach((button) => button.remove());
      if (modal) {
        preservedDraft = modal.textarea.value;
        modal.running = false;
        closeModal();
      }
      document.querySelector(`[${BATCH_STYLE_ATTRIBUTE}]`)?.remove();
    }
    return { cleanup, start };
  }

  // src/lib/steampy/steam-library.js
  var STEAM_GAME_LIST_KEY = "steamGameList";
  var FAMILY_LIBRARY_ENABLED_KEY = "steampyFamilyLibraryEnabled";
  var IGNORED_GAMES_ENABLED_KEY = "steampyIgnoredGamesEnabled";
  var STEAM_DYNAMIC_STORE_URL = "https://store.steampowered.com/dynamicstore/userdata/";
  var STEAM_POINTS_CONFIG_URL = "https://store.steampowered.com/pointssummary/ajaxgetasyncconfig";
  var STEAM_SHARED_LIBRARY_URL = "https://api.steampowered.com/IFamilyGroupsService/GetSharedLibraryApps/v1/";
  var NOTIFICATION_TITLE = "SteamPy Plus";
  var FAMILY_LIBRARY_MENU_ID = "steam-py-plus-family-library";
  var IGNORED_GAMES_MENU_ID = "steam-py-plus-ignored-games";
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function normalizeAppId2(value, label) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${label} 包含无效 AppID`);
    }
    return value;
  }
  function normalizeAppIds(value, label) {
    if (!Array.isArray(value)) {
      throw new Error(`${label} 格式不正确`);
    }
    return [...new Set(value.map((appId) => normalizeAppId2(appId, label)))];
  }
  function normalizeCachedAppIds(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    return [...new Set(value.filter((appId) => Number.isSafeInteger(appId) && appId > 0))];
  }
  function normalizeDynamicStoreAppId(value, label) {
    if (typeof value === "number") {
      return normalizeAppId2(value, label);
    }
    if (typeof value === "string" && /^\d+$/.test(value)) {
      return normalizeAppId2(Number(value), label);
    }
    throw new Error(`${label} 包含无效 AppID`);
  }
  function normalizeIgnoredAppIds(value) {
    let appIds;
    if (Array.isArray(value)) {
      appIds = value;
    } else if (isRecord(value)) {
      appIds = Object.keys(value);
    } else {
      throw new Error("Steam 已忽略游戏格式不正确");
    }
    return [...new Set(appIds.map((appId) => normalizeDynamicStoreAppId(appId, "Steam 已忽略游戏")))];
  }
  function normalizeOpaqueList(value) {
    return Array.isArray(value) ? value.slice() : [];
  }
  function normalizePackageIds(value) {
    if (!Array.isArray(value)) {
      throw new Error("Steam 已拥有礼包格式不正确");
    }
    return value.slice();
  }
  function normalizeCachedState(value) {
    if (!isRecord(value)) {
      return { own: [], wish: [], sub: [], family: [], ignored: [] };
    }
    return {
      own: normalizeCachedAppIds(value.own),
      wish: normalizeCachedAppIds(value.wish),
      sub: normalizeOpaqueList(value.sub),
      family: normalizeCachedAppIds(value.family),
      ignored: normalizeCachedAppIds(value.ignored)
    };
  }
  function loadState() {
    const raw = GM_getValue(STEAM_GAME_LIST_KEY, "");
    if (!raw) {
      return { own: [], wish: [], sub: [], family: [], ignored: [] };
    }
    try {
      return normalizeCachedState(JSON.parse(raw));
    } catch (error) {
      console.warn("[SteamPy Plus] Steam 数据缓存格式不正确，已忽略", error);
      return { own: [], wish: [], sub: [], family: [], ignored: [] };
    }
  }
  function saveState(state) {
    GM_setValue(STEAM_GAME_LIST_KEY, JSON.stringify(state));
  }
  function readFamilyEnabled() {
    return GM_getValue(FAMILY_LIBRARY_ENABLED_KEY, false) === true;
  }
  function readIgnoredGamesEnabled() {
    return GM_getValue(IGNORED_GAMES_ENABLED_KEY, false) === true;
  }
  function notify(text) {
    try {
      GM_notification({
        title: NOTIFICATION_TITLE,
        text,
        timeout: 3e3
      });
    } catch (error) {
      console.log(`${NOTIFICATION_TITLE}: ${text}`, error);
    }
  }
  function errorMessage2(error) {
    return error instanceof Error ? error.message : String(error);
  }
  function parseDynamicStoreData(data) {
    if (!isRecord(data)) {
      throw new Error("Steam 自有库响应格式不正确");
    }
    return {
      own: normalizeAppIds(data.rgOwnedApps, "Steam 自有库"),
      wish: normalizeAppIds(data.rgWishlist, "Steam 愿望单"),
      sub: normalizePackageIds(data.rgOwnedPackages),
      ignored: normalizeIgnoredAppIds(data.rgIgnoredApps)
    };
  }
  function normalizeSteamId(value, label) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`${label} 格式不正确`);
    }
    const steamId = String(value).trim();
    if (!/^\d+$/.test(steamId)) {
      throw new Error(`${label} 格式不正确`);
    }
    return steamId;
  }
  function parseFamilyLibraryData(data) {
    if (!isRecord(data) || !isRecord(data.response)) {
      throw new Error("Steam 家庭库响应格式不正确");
    }
    const { response } = data;
    if (!Array.isArray(response.apps)) {
      throw new Error("Steam 家庭库游戏列表格式不正确");
    }
    const ownerSteamId = normalizeSteamId(response.owner_steamid, "Steam 家庭库所有者");
    const familyAppIds = response.apps.map((app, index) => {
      if (!isRecord(app) || !Array.isArray(app.owner_steamids) || typeof app.exclude_reason !== "number") {
        throw new Error(`Steam 家庭库游戏 #${index + 1} 格式不正确`);
      }
      const appId = normalizeAppId2(app.appid, "Steam 家庭库");
      const ownerSteamIds = app.owner_steamids.map(
        (steamId) => normalizeSteamId(steamId, `Steam 家庭库游戏 #${index + 1} 的所有者`)
      );
      return app.exclude_reason === 0 && !ownerSteamIds.includes(ownerSteamId) ? appId : null;
    });
    return [...new Set(familyAppIds.filter((appId) => appId !== null))];
  }
  async function requestDynamicStoreData() {
    const data = await ajax(STEAM_DYNAMIC_STORE_URL, {
      method: "GET",
      responseType: "json",
      _nocatch: true
    });
    return parseDynamicStoreData(data);
  }
  async function requestFamilyLibraryData() {
    const config = await ajax(STEAM_POINTS_CONFIG_URL, {
      method: "GET",
      responseType: "json",
      _nocatch: true
    });
    const token = config?.success && isRecord(config.data) ? config.data.webapi_token : null;
    if (typeof token !== "string" || !token.trim()) {
      throw new Error("无法取得 Steam 家庭库访问令牌");
    }
    const data = await ajax(STEAM_SHARED_LIBRARY_URL, {
      method: "GET",
      data: {
        access_token: token,
        family_groupid: 0,
        include_excluded: true,
        include_free: true,
        include_non_games: true,
        include_own: true
      },
      responseType: "json",
      _nocatch: true
    });
    return parseFamilyLibraryData(data);
  }
  function createSteamLibraryManager({ onChange } = {}) {
    let state = loadState();
    let menusRegistered = false;
    function isFamilyEnabled() {
      return readFamilyEnabled();
    }
    function isIgnoredGamesEnabled() {
      return readIgnoredGamesEnabled();
    }
    function emitChange() {
      if (typeof onChange === "function") {
        onChange();
      }
    }
    async function sync() {
      try {
        const dynamicStoreData = await requestDynamicStoreData();
        let family = state.family;
        if (isFamilyEnabled()) {
          const familyData = await requestFamilyLibraryData();
          family = familyData;
        }
        const nextState = {
          ...dynamicStoreData,
          family
        };
        saveState(nextState);
        state = nextState;
        notify("同步Steam数据成功");
        emitChange();
        return state;
      } catch (error) {
        console.error("[SteamPy Plus] 同步Steam数据失败", error);
        notify(`同步Steam数据失败：${errorMessage2(error)}`);
        return null;
      }
    }
    async function toggleFamilyLibrary() {
      const enabled = !isFamilyEnabled();
      GM_setValue(FAMILY_LIBRARY_ENABLED_KEY, enabled);
      registerFamilyMenu();
      if (enabled) {
        notify("已开启：将家庭库游戏视为已拥有，正在同步Steam数据");
        const syncedState = await sync();
        if (!syncedState) {
          notify("家庭库功能仍已开启；同步失败，已保留旧数据");
          emitChange();
        }
        return;
      }
      notify("已关闭：将家庭库游戏视为已拥有");
      emitChange();
    }
    async function toggleIgnoredGames() {
      const enabled = !isIgnoredGamesEnabled();
      GM_setValue(IGNORED_GAMES_ENABLED_KEY, enabled);
      registerIgnoredGamesMenu();
      if (enabled) {
        notify("已开启：隐藏 Steam 已忽略游戏，正在同步Steam数据");
        const syncedState = await sync();
        if (!syncedState) {
          notify("已忽略游戏隐藏功能仍已开启；同步失败，已保留旧数据");
          emitChange();
        }
        return;
      }
      notify("已关闭：隐藏 Steam 已忽略游戏");
      emitChange();
    }
    function registerFamilyMenu() {
      const stateLabel = isFamilyEnabled() ? "已开启（点击关闭）" : "已关闭（点击开启）";
      GM_registerMenuCommand(
        `家庭库游戏视为已拥有：${stateLabel}`,
        toggleFamilyLibrary,
        { id: FAMILY_LIBRARY_MENU_ID }
      );
    }
    function registerIgnoredGamesMenu() {
      const stateLabel = isIgnoredGamesEnabled() ? "已开启（点击关闭）" : "已关闭（点击开启）";
      GM_registerMenuCommand(
        `隐藏 Steam 已忽略游戏：${stateLabel}`,
        toggleIgnoredGames,
        { id: IGNORED_GAMES_MENU_ID }
      );
    }
    function registerMenus() {
      if (menusRegistered) {
        return;
      }
      menusRegistered = true;
      GM_registerMenuCommand("同步Steam数据", sync);
      registerFamilyMenu();
      registerIgnoredGamesMenu();
    }
    function isGameOwned(appId) {
      const parsedAppId = Number(appId);
      if (!Number.isSafeInteger(parsedAppId) || parsedAppId <= 0) {
        return false;
      }
      return state.own.includes(parsedAppId) || isFamilyEnabled() && state.family.includes(parsedAppId);
    }
    function isGameIgnored(appId) {
      const parsedAppId = Number(appId);
      return isIgnoredGamesEnabled() && Number.isSafeInteger(parsedAppId) && parsedAppId > 0 && state.ignored.includes(parsedAppId);
    }
    function getState() {
      return state;
    }
    return {
      registerMenus,
      sync,
      isGameOwned,
      isGameIgnored,
      isFamilyEnabled,
      isIgnoredGamesEnabled,
      getState
    };
  }

  // src/lib/steampy/game-tracker.js
  var TRACKER_STORAGE_KEY = "steampyGameTracker";
  var TRACKER_PANEL_ID = "steampyGameTrackerPanel";
  var TRACKER_STYLE_ID = "steampyGameTrackerStyle";
  var TRACKER_WRAP_CLASS = "steamPyPlusTrackerWrap";
  var TRACKER_TOGGLE_CLASS = "steamPyPlusTrackerToggle";
  var TRACKER_MENU_CLASS = "steamPyPlusTrackerMenu";
  var TRACKER_ITEM_CLASS = "steamPyPlusTrackerMenuItem";
  var NAME_RESOLVE_INTERVAL_MS = 300;
  var STATUS_ORDER = ["wanted", "ignored", "owned"];
  var STATUS_LABELS = Object.freeze({
    wanted: "想买",
    ignored: "忽略",
    owned: "已有"
  });
  var SOURCE_LABELS = Object.freeze({
    "steam-wishlist": "Steam愿望单",
    "steam-owned": "Steam已拥有",
    "steam-ignored": "Steam已忽略",
    manual: "手动"
  });
  var STATUS_STYLES = Object.freeze({
    wanted: { background: "#2d8cf0", color: "#fff" },
    ignored: { background: "#808695", color: "#fff" },
    owned: { background: "#19be6b", color: "#fff" }
  });
  function isRecord2(value) {
    return Boolean(
      value && typeof value === "object" && !Array.isArray(value) && (value.status === "wanted" || value.status === "ignored" || value.status === "owned") && (value.appId !== void 0 || value.gameId !== void 0)
    );
  }
  function normalizeRecords(value) {
    return Array.isArray(value) ? value.filter(isRecord2) : [];
  }
  function loadRecords() {
    const raw = GM_getValue(TRACKER_STORAGE_KEY, "");
    if (!raw) return [];
    try {
      return normalizeRecords(JSON.parse(raw));
    } catch (error) {
      console.warn("[SteamPy Plus] 游戏清单数据格式不正确，已忽略", error);
      return [];
    }
  }
  function saveRecords(records) {
    GM_setValue(TRACKER_STORAGE_KEY, JSON.stringify(records));
  }
  function numericAppId(value) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  function stringGameId(value) {
    return value === void 0 || value === null ? "" : String(value);
  }
  function findRecord(records, { appId, gameId }) {
    const targetAppId = numericAppId(appId);
    const targetGameId = stringGameId(gameId);
    return records.find((record) => {
      if (targetAppId && numericAppId(record.appId) === targetAppId) return true;
      return Boolean(targetGameId) && stringGameId(record.gameId) === targetGameId;
    }) || null;
  }
  function statusOf(records, { appId, gameId }) {
    return findRecord(records, { appId, gameId })?.status || null;
  }
  function setRecordStatus(records, { appId, gameId, name }, status) {
    const existing = findRecord(records, { appId, gameId });
    const now = Date.now();
    if (!status) {
      if (!existing) return records;
      return records.filter((record) => record !== existing);
    }
    const normalizedAppId = numericAppId(appId);
    const normalizedGameId = stringGameId(gameId);
    if (existing) {
      return records.map((record) => record === existing ? {
        ...record,
        appId: normalizedAppId ?? record.appId,
        gameId: normalizedGameId || record.gameId,
        name: name || record.name || "",
        status,
        source: "manual",
        updatedAt: now
      } : record);
    }
    return [
      ...records,
      {
        appId: normalizedAppId,
        gameId: normalizedGameId || void 0,
        name: name || "",
        status,
        source: "manual",
        note: "",
        addedAt: now,
        updatedAt: now
      }
    ];
  }
  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }
  function csvEscape(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }
  function exportCsv(records) {
    const header = ["status", "name", "appId", "gameId", "source", "note", "addedAt", "updatedAt"];
    const lines = [header.join(",")];
    records.forEach((record) => {
      lines.push([
        record.status,
        csvEscape(record.name),
        record.appId ?? "",
        record.gameId ?? "",
        record.source || "manual",
        csvEscape(record.note || ""),
        record.addedAt ?? "",
        record.updatedAt ?? ""
      ].join(","));
    });
    const timestamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    downloadFile(`steampy-game-list-${timestamp}.csv`, `\uFEFF${lines.join("\r\n")}`, "text/csv;charset=utf-8");
  }
  function exportJson(records) {
    const timestamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    downloadFile(`steampy-game-list-${timestamp}.json`, JSON.stringify(records, null, 2), "application/json;charset=utf-8");
  }
  function waitFor3(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
  function createElement2(tagName, options = {}) {
    const element = document.createElement(tagName);
    if (options.className) element.className = options.className;
    if (options.text !== void 0) element.textContent = options.text;
    if (options.type) element.type = options.type;
    if (options.title) element.title = options.title;
    if (options.style) element.style.cssText = options.style;
    if (options.attributes) {
      Object.entries(options.attributes).forEach(([name, value]) => element.setAttribute(name, value));
    }
    return element;
  }
  function createSteamPyGameTrackerController({
    client = null,
    libraryManager = null,
    onStatusChange = null
  } = {}) {
    let panel = null;
    let panelQuery = "";
    let panelStatusFilter = "all";
    let menusRegistered = false;
    function notify2(text) {
      try {
        GM_notification({ title: "SteamPy Plus · 游戏清单", text, timeout: 3e3 });
      } catch (error) {
        console.log(`[SteamPy Plus] 游戏清单：${text}`, error);
      }
    }
    function getRecords() {
      return loadRecords();
    }
    function saveStatus(gameInfo, status) {
      const records = setRecordStatus(loadRecords(), gameInfo, status);
      saveRecords(records);
      if (typeof onStatusChange === "function") onStatusChange();
      return statusOf(records, gameInfo);
    }
    function getStatus(gameInfo) {
      return statusOf(getRecords(), gameInfo);
    }
    function markGame(gameInfo, status, options = {}) {
      const records = setRecordStatus(loadRecords(), gameInfo, status);
      saveRecords(records);
      if (!options.silent && typeof onStatusChange === "function") onStatusChange();
      return statusOf(records, gameInfo);
    }
    function mountDetailPage() {
      const gameNameEl = document.querySelector(".gameName.fw-b.ml-50");
      if (!gameNameEl || gameNameEl.dataset.steamPyPlusTrackerDetailBound) return;
      gameNameEl.dataset.steamPyPlusTrackerDetailBound = "true";
      const gameName = gameNameEl.textContent.trim();
      const params = new URLSearchParams(location.search);
      const gameId = params.get("gameId");
      const steamLink = document.querySelector('a[href*="store.steampowered.com/app/"]');
      let appIdMatch = steamLink?.href?.match(/\/app\/(\d+)\//);
      if (!appIdMatch) {
        const textMatch = document.body?.innerText?.match(/store\.steampowered\.com\/app\/(\d+)/);
        appIdMatch = textMatch || null;
      }
      const appId = appIdMatch ? Number(appIdMatch[1]) : null;
      ensureStyle();
      const bar = createElement2("span", {
        style: "margin-left:6px;font-size:0;white-space:nowrap;"
      });
      const gameInfo = { appId, gameId, name: gameName };
      const renderButtons = () => {
        bar.replaceChildren();
        const status = getStatus(gameInfo);
        ["ignored", "owned"].forEach((candidate) => {
          const active = candidate === status;
          const button = createElement2("button", {
            type: "button",
            text: STATUS_LABELS[candidate],
            title: active ? `取消“${STATUS_LABELS[candidate]}”标记` : `标记为${STATUS_LABELS[candidate]}`
          });
          button.style.cssText = `font-size:10px;height:16px;line-height:16px;padding:0 3px;margin-left:3px;border:1px solid ${active ? STATUS_STYLES[candidate].background : "#c9cdd4"};border-radius:3px;background:${active ? STATUS_STYLES[candidate].background : "#fff"};color:${active ? "#fff" : "#666"};cursor:pointer;vertical-align:middle;`;
          button.addEventListener("click", (event) => {
            event.stopPropagation();
            markGame(gameInfo, active ? null : candidate);
            renderButtons();
          });
          bar.append(button);
        });
      };
      renderButtons();
      gameNameEl.append(bar);
    }
    function importSteamRecordsSilently(records, state) {
      let added = 0;
      const addMissing = (appIds, status, source) => {
        appIds.forEach((appId) => {
          const normalized = numericAppId(appId);
          if (!normalized) return;
          const existing = findRecord(records, { appId: normalized, gameId: "" });
          if (existing) return;
          records.push({
            appId: normalized,
            name: "",
            status,
            source,
            note: "",
            addedAt: Date.now(),
            updatedAt: Date.now()
          });
          added += 1;
        });
      };
      addMissing(state.wish || [], "wanted", "steam-wishlist");
      addMissing(state.own || [], "owned", "steam-owned");
      addMissing(state.ignored || [], "ignored", "steam-ignored");
      return added;
    }
    function autoImportFromSteamLibrary() {
      if (!libraryManager) return 0;
      const records = loadRecords();
      const added = importSteamRecordsSilently(records, libraryManager.getState());
      if (added > 0) saveRecords(records);
      return added;
    }
    async function importFromSteamLibrary() {
      if (!libraryManager) return 0;
      let state = libraryManager.getState();
      if (typeof libraryManager.sync === "function") {
        const synced = await libraryManager.sync();
        if (synced) state = synced;
      }
      const records = loadRecords();
      const added = importSteamRecordsSilently(records, state);
      if (added > 0) {
        saveRecords(records);
        notify2(`已从 Steam 导入 ${added} 个游戏`);
      } else {
        notify2("没有新增的游戏记录");
      }
      return added;
    }
    async function resolveMissingNames(records, { limit = 100 } = {}) {
      if (!client?.fetchSteamGameByAppId) return records;
      const next = records.slice();
      let changed = false;
      let resolved = 0;
      for (let index = 0; index < next.length; index += 1) {
        const record = next[index];
        if (record.name || !record.appId) continue;
        if (resolved >= limit) break;
        resolved += 1;
        try {
          const result = await client.fetchSteamGameByAppId(record.appId);
          const item = result?.content?.[0];
          if (item) {
            next[index] = {
              ...record,
              name: item.gameName || item.name || record.name,
              gameId: stringGameId(item.id) || record.gameId
            };
            changed = true;
          }
        } catch (error) {
          console.warn("[SteamPy Plus] 解析游戏名称失败", record?.appId, error);
        }
        await waitFor3(NAME_RESOLVE_INTERVAL_MS);
      }
      if (changed) saveRecords(next);
      return next;
    }
    function filteredRecords(records) {
      const query = panelQuery.trim().toLowerCase();
      return records.filter((record) => panelStatusFilter === "all" || record.status === panelStatusFilter).filter((record) => {
        if (!query) return true;
        return String(record.name || "").toLowerCase().includes(query) || String(record.appId ?? "").includes(query) || String(record.gameId ?? "").includes(query);
      }).sort((first, second) => (second.addedAt || 0) - (first.addedAt || 0));
    }
    function ensureStyle() {
      if (document.getElementById(TRACKER_STYLE_ID)) return;
      const style = document.createElement("style");
      style.id = TRACKER_STYLE_ID;
      style.textContent = `
      .${TRACKER_WRAP_CLASS} {
        position: absolute;
        right: .04rem;
        top: .52rem;
        z-index: 15;
        font-size: 0;
      }
      .${TRACKER_TOGGLE_CLASS} {
        min-width: .24rem;
        height: .16rem;
        padding: 0 .04rem;
        line-height: .16rem;
        border: none;
        border-radius: .03rem;
        font-size: .1rem;
        background: rgba(0, 0, 0, .45);
        color: #fff;
        cursor: pointer;
        box-shadow: 0 1px 2px rgba(0, 0, 0, .25);
      }
      .${TRACKER_TOGGLE_CLASS}:hover { background: rgba(0, 0, 0, .65); }
      .${TRACKER_MENU_CLASS} {
        position: absolute;
        top: calc(100% + 2px);
        right: 0;
        display: flex;
        flex-direction: column;
        padding: 2px;
        border-radius: 4px;
        background: #fff;
        color: #1f2329;
        box-shadow: 0 4px 12px rgba(0, 0, 0, .2);
        z-index: 20;
      }
      .${TRACKER_MENU_CLASS}[data-open="false"] { display: none; }
      .${TRACKER_ITEM_CLASS} {
        min-width: .6rem;
        padding: 3px 8px;
        border: none;
        border-radius: 3px;
        background: transparent;
        font-size: 12px;
        line-height: 20px;
        text-align: left;
        cursor: pointer;
        white-space: nowrap;
      }
      .${TRACKER_ITEM_CLASS}:hover { background: #f2f3f5; }
      .${TRACKER_ITEM_CLASS}[data-active="true"] { color: #165dff; font-weight: bold; }
      .${TRACKER_ITEM_CLASS}[data-clear="true"] { color: #cb2634; }
    `;
      document.head.append(style);
    }
    function trackerWrapFor(block) {
      return block.querySelector(`.${TRACKER_WRAP_CLASS}`);
    }
    function closeTrackerMenu(block) {
      block.querySelector(`.${TRACKER_MENU_CLASS}`)?.setAttribute("data-open", "false");
    }
    function updateTrackerBar(block, gameInfo, status) {
      const wrap = trackerWrapFor(block);
      if (!wrap) return;
      const toggle = wrap.querySelector(`.${TRACKER_TOGGLE_CLASS}`);
      if (!toggle) return;
      toggle.textContent = status ? STATUS_LABELS[status] : "标";
      toggle.title = status ? `已标记为${STATUS_LABELS[status]}，点击修改` : "标记游戏（想买/忽略/已有）";
      toggle.style.background = status ? STATUS_STYLES[status].background : "rgba(0,0,0,.45)";
      wrap.querySelectorAll(`.${TRACKER_ITEM_CLASS}`).forEach((item) => {
        const itemStatus = item.dataset.status;
        item.dataset.active = itemStatus === status ? "true" : "false";
      });
    }
    function renderTrackerBar(block, gameInfo) {
      if (!block || block.dataset.steamPyPlusTrackerBound) return;
      block.dataset.steamPyPlusTrackerBound = "true";
      ensureStyle();
      const wrap = createElement2("div", { className: TRACKER_WRAP_CLASS });
      const toggle = createElement2("button", {
        className: TRACKER_TOGGLE_CLASS,
        type: "button",
        text: "标",
        title: "标记游戏（想买/忽略/已有）"
      });
      const menu = createElement2("div", {
        className: TRACKER_MENU_CLASS,
        attributes: { "data-open": "false" }
      });
      const status = statusOf(getRecords(), gameInfo);
      toggle.addEventListener("click", (event) => {
        event.stopPropagation();
        const open = menu.getAttribute("data-open") !== "true";
        document.querySelectorAll(`.${TRACKER_MENU_CLASS}[data-open="true"]`).forEach((other) => {
          if (other !== menu) other.setAttribute("data-open", "false");
        });
        menu.setAttribute("data-open", open ? "true" : "false");
      });
      const setAndClose = (nextStatus) => {
        const current = saveStatus(gameInfo, nextStatus);
        menu.setAttribute("data-open", "false");
        updateTrackerBar(block, gameInfo, current);
      };
      STATUS_ORDER.forEach((candidate) => {
        const item = createElement2("button", {
          className: TRACKER_ITEM_CLASS,
          type: "button",
          text: STATUS_LABELS[candidate],
          attributes: { "data-status": candidate, "data-active": candidate === status ? "true" : "false" }
        });
        item.addEventListener("click", (event) => {
          event.stopPropagation();
          const active = candidate === statusOf(getRecords(), gameInfo);
          setAndClose(active ? null : candidate);
        });
        menu.append(item);
      });
      const clearItem = createElement2("button", {
        className: TRACKER_ITEM_CLASS,
        type: "button",
        text: "取消标记",
        attributes: { "data-clear": "true", "data-status": "" }
      });
      clearItem.addEventListener("click", (event) => {
        event.stopPropagation();
        setAndClose(null);
      });
      menu.append(clearItem);
      wrap.append(toggle, menu);
      block.append(wrap);
      updateTrackerBar(block, gameInfo, status);
      document.addEventListener("click", (event) => {
        if (!wrap.contains(event.target)) closeTrackerMenu(block);
      });
    }
    function processCards(gameBlocks, games) {
      gameBlocks.forEach((block, index) => {
        const game = games?.[index];
        const appId = numericAppId(game?.appId);
        const gameId = game?.id ?? game?.gameId;
        if (!appId && !gameId) return;
        renderTrackerBar(block, {
          appId,
          gameId: stringGameId(gameId),
          name: game?.gameName || game?.name || ""
        });
      });
    }
    function statusButton(label, status, active, onClick) {
      const button = createElement2("button", {
        type: "button",
        text: label,
        title: active ? `取消“${label}”标记` : `标记为${label}`,
        attributes: { "data-active": active ? "true" : "false" }
      });
      button.style.cssText = "min-height:.26rem;padding:0 .1rem;border:1px solid #c9cdd4;border-radius:.04rem;background:#fff;cursor:pointer;font-size:.12rem;";
      if (active) button.style.cssText += "border-color:#165dff;color:#165dff;font-weight:bold;";
      button.addEventListener("click", onClick);
      return button;
    }
    function renderPanelBody() {
      if (!panel) return;
      const body = panel.querySelector("[data-steam-py-plus-tracker-body]");
      body.replaceChildren();
      const records = filteredRecords(getRecords());
      const tableWrap = createElement2("div", {
        style: "flex:1;overflow:auto;min-height:0;"
      });
      const table = createElement2("table", {
        style: "width:100%;border-collapse:collapse;font-size:.13rem;"
      });
      const thead = createElement2("thead");
      const headRow = createElement2("tr", { style: "background:#f5f7fa;" });
      [["状态", ""], ["游戏", ""], ["AppID", ""], ["来源", ""], ["添加时间", ""], ["操作", ""]].forEach(([text]) => {
        const th = createElement2("th", { text, style: "padding:.08rem .1rem;border:1px solid #e8eaec;text-align:left;white-space:nowrap;" });
        headRow.append(th);
      });
      thead.append(headRow);
      const tbody = createElement2("tbody");
      records.forEach((record) => {
        const row = createElement2("tr");
        const statusCell = createElement2("td", {
          text: STATUS_LABELS[record.status] || record.status,
          style: `padding:.06rem .1rem;border:1px solid #e8eaec;color:${STATUS_STYLES[record.status]?.background || "#333"};font-weight:bold;white-space:nowrap;`
        });
        const nameCell = createElement2("td", {
          style: "padding:.06rem .1rem;border:1px solid #e8eaec;"
        });
        const nameText = record.name || (record.appId ? `AppID ${record.appId}` : `gameId ${record.gameId || "未知"}`);
        if (record.appId) {
          const link = createElement2("a", {
            text: nameText,
            title: "打开 Steam 商店页"
          });
          link.href = `https://store.steampowered.com/app/${record.appId}/`;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.style.cssText = "color:#2d8cf0;text-decoration:none;";
          nameCell.append(link);
        } else {
          nameCell.textContent = nameText;
        }
        const appIdCell = createElement2("td", {
          text: record.appId ? String(record.appId) : "--",
          style: "padding:.06rem .1rem;border:1px solid #e8eaec;"
        });
        const sourceCell = createElement2("td", {
          text: SOURCE_LABELS[record.source] || record.source || "--",
          style: "padding:.06rem .1rem;border:1px solid #e8eaec;white-space:nowrap;"
        });
        const timeCell = createElement2("td", {
          text: record.addedAt ? new Date(record.addedAt).toLocaleString() : "--",
          style: "padding:.06rem .1rem;border:1px solid #e8eaec;white-space:nowrap;"
        });
        const actionCell = createElement2("td", {
          style: "padding:.06rem .1rem;border:1px solid #e8eaec;white-space:nowrap;"
        });
        const gameInfo = { appId: record.appId, gameId: record.gameId, name: record.name };
        STATUS_ORDER.forEach((candidate) => {
          const active = record.status === candidate;
          actionCell.append(statusButton(STATUS_LABELS[candidate], candidate, active, () => {
            const next = active ? null : candidate;
            saveStatus(gameInfo, next);
            renderPanelBody();
          }));
        });
        const removeButton = createElement2("button", {
          type: "button",
          text: "删除",
          title: "从清单删除该记录"
        });
        removeButton.style.cssText = "min-height:.26rem;padding:0 .1rem;border:1px solid #c9cdd4;border-radius:.04rem;background:#fff;cursor:pointer;font-size:.12rem;color:#cb2634;margin-left:.04rem;";
        removeButton.addEventListener("click", () => {
          saveStatus(gameInfo, null);
          renderPanelBody();
        });
        actionCell.append(removeButton);
        row.append(statusCell, nameCell, appIdCell, sourceCell, timeCell, actionCell);
        tbody.append(row);
      });
      if (!records.length) {
        const emptyRow = createElement2("tr");
        const emptyCell = createElement2("td", {
          text: "没有匹配的游戏记录。可在游戏卡片上点击“想买/忽略/已有”标记，或先同步 Steam 数据。",
          style: "padding:.2rem .1rem;border:1px solid #e8eaec;text-align:center;color:#999;"
        });
        emptyCell.colSpan = 6;
        emptyRow.append(emptyCell);
        tbody.append(emptyRow);
      }
      table.append(thead, tbody);
      tableWrap.append(table);
      body.append(tableWrap);
    }
    function closePanel() {
      panel?.remove();
      panel = null;
    }
    async function openPanel() {
      if (panel) return;
      ensureStyle();
      const overlay = createElement2("div", {
        attributes: { [TRACKER_PANEL_ID]: "true", role: "dialog", "aria-modal": "true" }
      });
      overlay.id = TRACKER_PANEL_ID;
      overlay.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.55);box-sizing:border-box;";
      const dialog = createElement2("section", {
        style: "width:min(960px,100%);max-height:min(840px,calc(100vh - 48px));display:flex;flex-direction:column;gap:12px;padding:20px;overflow:hidden;border-radius:10px;background:#fff;color:#1f2329;box-sizing:border-box;"
      });
      const header = createElement2("div", {
        style: "display:flex;align-items:center;gap:12px;flex-wrap:wrap;"
      });
      const title = createElement2("h2", { text: "游戏清单", style: "margin:0;font-size:18px;" });
      const searchInput = createElement2("input", {
        type: "search",
        title: "按名称或 AppID 搜索",
        attributes: { placeholder: "搜索名称 / AppID", "aria-label": "搜索游戏" }
      });
      searchInput.style.cssText = "flex:1;min-width:160px;height:32px;padding:0 10px;border:1px solid #c9cdd4;border-radius:5px;font-size:13px;box-sizing:border-box;";
      searchInput.addEventListener("input", () => {
        panelQuery = searchInput.value;
        renderPanelBody();
      });
      const statusSelect = createElement2("select", { title: "按状态筛选" });
      statusSelect.style.cssText = "height:32px;padding:0 8px;border:1px solid #c9cdd4;border-radius:5px;font-size:13px;background:#fff;";
      [["all", "全部"], ["wanted", "想买"], ["ignored", "忽略"], ["owned", "已有"]].forEach(([value, label]) => {
        const option = createElement2("option", { text: label });
        option.value = value;
        statusSelect.append(option);
      });
      statusSelect.addEventListener("change", () => {
        panelStatusFilter = statusSelect.value;
        renderPanelBody();
      });
      const closeButton = createElement2("button", {
        type: "button",
        text: "×",
        title: "关闭",
        style: "min-width:34px;height:32px;padding:0;border:1px solid #c9cdd4;border-radius:5px;background:#fff;font-size:20px;cursor:pointer;"
      });
      closeButton.addEventListener("click", closePanel);
      header.append(title, searchInput, statusSelect, closeButton);
      const actions = createElement2("div", {
        style: "display:flex;align-items:center;gap:8px;"
      });
      const syncButton = createElement2("button", {
        type: "button",
        text: "同步 Steam",
        title: "从 Steam 愿望单/已拥有/已忽略导入到游戏清单",
        style: "min-height:32px;padding:0 14px;border:1px solid #c9cdd4;border-radius:5px;background:#fff;cursor:pointer;font-size:13px;"
      });
      syncButton.addEventListener("click", async () => {
        syncButton.disabled = true;
        try {
          await importFromSteamLibrary();
        } finally {
          syncButton.disabled = false;
        }
        renderPanelBody();
      });
      const csvButton = createElement2("button", {
        type: "button",
        text: "导出 CSV",
        style: "min-height:32px;padding:0 14px;border:1px solid #c9cdd4;border-radius:5px;background:#fff;cursor:pointer;font-size:13px;"
      });
      csvButton.addEventListener("click", () => exportCsv(getRecords()));
      const jsonButton = createElement2("button", {
        type: "button",
        text: "导出 JSON",
        style: "min-height:32px;padding:0 14px;border:1px solid #c9cdd4;border-radius:5px;background:#fff;cursor:pointer;font-size:13px;"
      });
      jsonButton.addEventListener("click", () => exportJson(getRecords()));
      const note = createElement2("p", {
        text: "“同步 Steam”会把 Steam 愿望单/已拥有/已忽略导入为清单记录（想买/已有/忽略），不覆盖手动标记；Steam 数据同步后清单会自动导入。"
      });
      note.style.cssText = "margin:0;font-size:12px;color:#86909c;";
      actions.append(syncButton, csvButton, jsonButton);
      const body = createElement2("div", {
        attributes: { "data-steam-py-plus-tracker-body": "true" },
        style: "flex:1;display:flex;flex-direction:column;min-height:0;"
      });
      dialog.append(header, actions, note, body);
      overlay.append(dialog);
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) closePanel();
      });
      document.addEventListener("keydown", function onKeydown(event) {
        if (event.key === "Escape") {
          closePanel();
          document.removeEventListener("keydown", onKeydown);
        }
      });
      document.body.append(overlay);
      panel = overlay;
      searchInput.focus();
      renderPanelBody();
      void resolveMissingNames(getRecords(), { limit: 100 }).then(() => {
        if (panel) renderPanelBody();
      });
    }
    function registerMenus() {
      if (menusRegistered || typeof GM_registerMenuCommand !== "function") return;
      menusRegistered = true;
      GM_registerMenuCommand("打开游戏清单（查看/搜索/标记/导出）", openPanel);
      GM_registerMenuCommand("游戏清单：导出 CSV", () => exportCsv(getRecords()));
      GM_registerMenuCommand("游戏清单：导出 JSON", () => exportJson(getRecords()));
    }
    function cleanup() {
      closePanel();
    }
    return {
      autoImportFromSteamLibrary,
      cleanup,
      getStatus,
      importFromSteamLibrary,
      markGame,
      mountDetailPage,
      openPanel,
      processCards,
      registerMenus
    };
  }

  // src/lib/userscript/gm-xhr.js
  function createGmXhrError(message, response) {
    const error = new Error(message);
    error.response = response;
    return error;
  }
  function gmXhr(options, sendRequest = GM_xmlhttpRequest) {
    return new Promise((resolve, reject) => {
      const { signal } = options;
      if (signal?.aborted) {
        reject(createGmXhrError("请求已中止"));
        return;
      }
      let handle = null;
      let settled = false;
      const cleanup = () => {
        if (signal) signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        handle?.abort?.();
        reject(createGmXhrError("请求已中止"));
      };
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      handle = sendRequest({
        timeout: 2e4,
        ...options,
        signal: void 0,
        onload: (response) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(response);
        },
        onerror: (response) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(createGmXhrError("网络请求失败", response));
        },
        ontimeout: (response) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(createGmXhrError("网络请求超时", response));
        }
      });
    });
  }

  // src/lib/steampy/xboot-client.js
  var STEAMPY_ORIGIN = "https://steampy.com";
  var NEED_LOGIN_PATH = "/xboot/common/needLogin";
  var STEAMPY_XBOOT_LOG_PREFIX = "[SteamPy Plus][XBoot]";
  var KEY_SALE_ENDPOINTS = {
    cn: {
      game: "/xboot/steamGame",
      keySale: "/xboot/steamKeySale"
    },
    ru: {
      game: "/xboot/ruSteamGame",
      keySale: "/xboot/ruKeySale"
    },
    us: {
      game: "/xboot/usSteamGame",
      keySale: "/xboot/usKeySale"
    },
    tl: {
      game: "/xboot/tlSteamGame",
      keySale: "/xboot/tlKeySale"
    }
  };
  function buildSteampyXbootHeaders(accessToken, referer = `${STEAMPY_ORIGIN}/pro/seller/sellerCDKey`) {
    return {
      accept: "application/json, text/plain, */*",
      "accept-language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7",
      accesstoken: accessToken || "",
      app_token: "",
      "sec-ch-ua": '"Chromium";v="140", "Not=A?Brand";v="24", "Google Chrome";v="140"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-origin",
      "sec-gpc": "1",
      referrer: referer
    };
  }
  function buildStartKeySalePayload({
    gameId,
    keys,
    sellPrice,
    keyWord = "",
    syncUs = "0",
    osflag
  }) {
    const data = {
      gameId: String(gameId),
      keys: String(keys),
      keyWord: String(keyWord ?? ""),
      sellPrice: String(sellPrice),
      syncUs: String(syncUs ?? "0")
    };
    if (osflag !== void 0) {
      data.osflag = osflag;
    }
    return data;
  }
  function encodeSteampyFormPayload(data) {
    return Object.keys(data).map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(data[key]))}`).join("&");
  }
  function createSteampyXbootClient(options = {}) {
    const getAccessToken = options.getAccessToken || (() => "");
    const logger = options.logger || console;
    const sendRequest = options.sendRequest || gmXhr;
    let tokenInvalid = false;
    const XBOOT_CACHE_TTL_MS = 60 * 60 * 1e3;
    const XBOOT_CACHE_PREFIX = "steamPyPlusXbootCache";
    const cacheGetValue = options.getValue || (typeof GM_getValue === "function" ? GM_getValue : null);
    const cacheSetValue = options.setValue || (typeof GM_setValue === "function" ? GM_setValue : null);
    function cacheGet(key) {
      if (!cacheGetValue || !cacheSetValue) return null;
      try {
        const raw = cacheGetValue(key, null);
        if (!raw) return null;
        const entry = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!entry || typeof entry.t !== "number" || Date.now() - entry.t > XBOOT_CACHE_TTL_MS) {
          cacheSetValue(key, null);
          return null;
        }
        return entry.v;
      } catch {
        return null;
      }
    }
    function cacheSet(key, value) {
      if (!cacheGetValue || !cacheSetValue) return;
      try {
        cacheSetValue(key, JSON.stringify({ t: Date.now(), v: value }));
      } catch {
        return;
      }
    }
    function cacheKeyOf(type, ...parts) {
      return parts.some((part) => part === null || part === void 0 || part === "") ? null : `${XBOOT_CACHE_PREFIX}:${type}:${parts.join(":")}`;
    }
    function markTokenInvalid(reason) {
      tokenInvalid = true;
      if (typeof options.onTokenInvalid === "function") {
        options.onTokenInvalid(reason);
      }
    }
    function isTokenInvalid() {
      return tokenInvalid;
    }
    async function requestJson(url, requestOptions = {}) {
      if (tokenInvalid) {
        throw new Error("AccessToken 已失效，已停止后续请求。请重新登录 steampy.com 后刷新页面。");
      }
      const xhrOverrides = requestOptions.xhrOverrides || {};
      const request = {
        method: requestOptions.method || "GET",
        url: url.toString(),
        withCredentials: true,
        anonymous: false,
        responseType: requestOptions.responseType || "json",
        data: requestOptions.data,
        signal: requestOptions.signal,
        ...xhrOverrides,
        headers: {
          ...buildSteampyXbootHeaders(getAccessToken(), requestOptions.referer),
          ...requestOptions.headers,
          ...xhrOverrides.headers
        }
      };
      const logRequest = requestOptions.logRequest === true;
      if (logRequest) {
        logger.log(`${STEAMPY_XBOOT_LOG_PREFIX} request`, request);
      }
      let response;
      try {
        response = await sendRequest(request);
      } catch (error) {
        if (logRequest) {
          logger.error(`${STEAMPY_XBOOT_LOG_PREFIX} transport error`, { request, error });
        }
        throw error;
      }
      if (logRequest) {
        logger.log(`${STEAMPY_XBOOT_LOG_PREFIX} response`, { request, response });
      }
      const finalPathname = response.finalUrl ? new URL(response.finalUrl, STEAMPY_ORIGIN).pathname : "";
      const redirectedToNeedLogin = response.status === 302 && finalPathname === NEED_LOGIN_PATH;
      if (redirectedToNeedLogin) {
        markTokenInvalid("AccessToken 已过期（接口返回 302 跳转至 /xboot/common/needLogin）");
        throw new Error("AccessToken 已过期（接口返回 302 跳转至 /xboot/common/needLogin）");
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HTTP请求失败，状态码：${response.status}`);
      }
      const resultData = response.response;
      if (!resultData || !resultData.success || resultData.code !== 200) {
        const errMsg = `业务请求失败：${resultData?.message || "未知错误"}`;
        if (resultData?.message?.includes("token") || resultData?.code === 401) {
          markTokenInvalid(errMsg);
        }
        throw new Error(errMsg);
      }
      return resultData.result;
    }
    function buildSearchUrl(path, params) {
      const requestUrl = new URL(`${STEAMPY_ORIGIN}${path}`);
      Object.entries(params).forEach(([key, value]) => {
        requestUrl.searchParams.set(key, String(value));
      });
      return requestUrl;
    }
    function getKeySaleEndpoints(region) {
      if (!Object.hasOwn(KEY_SALE_ENDPOINTS, region)) {
        throw new Error(`不支持的上架地区：${region}`);
      }
      return KEY_SALE_ENDPOINTS[region];
    }
    async function fetchSaleKeyByUrl(gameUrl, region = "cn") {
      const endpoints = getKeySaleEndpoints(region);
      const requestUrl = buildSearchUrl(`${endpoints.game}/saleKeyByUrl`, {
        pageNumber: 1,
        pageSize: 10,
        sort: "id",
        order: "asc",
        gameUrl,
        gameName: ""
      });
      const result = await requestJson(requestUrl);
      return { success: true, result };
    }
    async function fetchSaleKeyByName(gameName, region = "cn") {
      const endpoints = getKeySaleEndpoints(region);
      const requestUrl = buildSearchUrl(`${endpoints.game}/saleKeyByName`, {
        pageNumber: 1,
        pageSize: 10,
        sort: "id",
        order: "asc",
        gameUrl: "",
        gameName
      });
      const result = await requestJson(requestUrl);
      return { success: true, result };
    }
    async function fetchFilterMetadata() {
      return requestJson(buildSearchUrl("/xboot/pyFilter/list", {}));
    }
    async function fetchSteamAppList(params) {
      return requestJson(buildSearchUrl("/xboot/steamApp/list", params));
    }
    async function fetchSteamGameKeyHot(params, { signal } = {}) {
      return requestJson(buildSearchUrl("/xboot/steamGame/keyHot", params), { signal });
    }
    async function fetchSteamGameByAppId(appId) {
      return requestJson(buildSearchUrl("/xboot/steamGame/searchByAppId", { appId }));
    }
    async function fetchSteamGameDetail({ region = "cn", gameId, signal }) {
      const cacheKey = cacheKeyOf("detail", region, gameId);
      if (cacheKey) {
        const cached = cacheGet(cacheKey);
        if (cached) return cached;
      }
      const endpoints = getKeySaleEndpoints(region);
      const result = await requestJson(buildSearchUrl(`${endpoints.game}/getOne`, { gameId }), { signal });
      if (cacheKey) cacheSet(cacheKey, result);
      return result;
    }
    async function fetchKeySaleList({ region = "cn", gameId, pageNumber = 1, pageSize = 20, signal }) {
      const cacheKey = cacheKeyOf("sale", region, gameId, pageNumber, pageSize);
      if (cacheKey) {
        const cached = cacheGet(cacheKey);
        if (cached) return cached;
      }
      const endpoints = getKeySaleEndpoints(region);
      const result = await requestJson(buildSearchUrl(`${endpoints.keySale}/listSale`, {
        pageNumber,
        pageSize,
        sort: "keyPrice",
        order: "asc",
        startDate: "",
        endDate: "",
        gameId
      }), { signal });
      if (cacheKey) cacheSet(cacheKey, result);
      return result;
    }
    async function startKeySale({
      region = "cn",
      gameId,
      keys,
      sellPrice,
      keyWord = "",
      syncUs = "0",
      osflag
    }) {
      const endpoints = getKeySaleEndpoints(region);
      const data = buildStartKeySalePayload({
        gameId,
        keys,
        keyWord,
        sellPrice,
        syncUs,
        osflag
      });
      return requestJson(`${STEAMPY_ORIGIN}${endpoints.keySale}/startSell`, {
        method: "POST",
        data: encodeSteampyFormPayload(data),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        logRequest: true
      });
    }
    return {
      fetchFilterMetadata,
      isTokenInvalid,
      fetchSaleKeyByUrl,
      fetchSaleKeyByName,
      fetchKeySaleList,
      fetchSteamAppList,
      fetchSteamGameKeyHot,
      fetchSteamGameByAppId,
      fetchSteamGameDetail,
      startKeySale,
      requestJson
    };
  }

  // src/lib/steampy/steampy-plus.js
  var LEGACY_BUYER_PATH = "/cdKey/cdKey";
  var PRO_BUYER_PATH = "/pro/cdKey/cdKey";
  var SELLER_PATH2 = "/pro/seller/sellerCDKey";
  var PRO_DETAIL_PATH2 = "/pro/cdKey/cdkDetail";
  function startSteamPyPlus({ ajaxHooker: ajaxHooker2, elmGetter: elmGetter2, jQuery }) {
    let buyer;
    const libraryManager = createSteamLibraryManager({
      onChange() {
        buyer?.applyCurrent(location.pathname);
        gameTracker?.autoImportFromSteamLibrary();
      }
    });
    const xbootClient = createSteampyXbootClient({ getAccessToken: readSteampyLocalToken });
    const rating = createSteamPyRatingEnhancer({ libraryManager, fetchSteamGameByAppId: xbootClient.fetchSteamGameByAppId });
    const filter = createSteamPyPriceFilter({
      libraryManager,
      onApply() {
        buyer.applyCurrent(location.pathname);
      }
    });
    const advancedFilter = createSteamPyAdvancedFilterController({
      fetchFilterMetadata: xbootClient.fetchFilterMetadata,
      fetchSteamAppList: xbootClient.fetchSteamAppList,
      fetchSteamGameByAppId: xbootClient.fetchSteamGameByAppId,
      setHideDlcSuspended: filter.setHideDlcSuspended
    });
    const gameTracker = createSteamPyGameTrackerController({
      client: xbootClient,
      libraryManager,
      onStatusChange() {
        buyer?.applyCurrent(location.pathname);
      }
    });
    const lowestListingPrice = createSteamPyLowestListingPriceController({
      client: xbootClient,
      gameTracker,
      shouldShow: filter.shouldShow
    });
    lowestListingPrice.registerMenu();
    const bargainScan = createSteamPyBargainScanController({
      client: xbootClient,
      gameTracker,
      shouldShow: filter.shouldShow
    });
    buyer = createSteamPyBuyerController({
      advancedFilter,
      bargainScan,
      elmGetter: elmGetter2,
      gameTracker,
      jQuery,
      filter,
      rating,
      lowestListingPrice
    });
    const seller = createSteamPySellerController({
      client: xbootClient,
      parseBatchCsv,
      preflightBatch,
      submitBatch
    });
    const saleStartTime = createSteamPySaleStartTimeController();
    const wantKeyList = createWantKeyListController({ client: xbootClient, gameTracker });
    installSteamPyAjaxHooks({ ajaxHooker: ajaxHooker2, jQuery, onHotGames: rating.setHotGameData });
    libraryManager.registerMenus();
    gameTracker.registerMenus();
    wantKeyList.registerMenu();
    gameTracker.autoImportFromSteamLibrary();
    elmGetter2.selector(jQuery);
    let legacyActive = false;
    let proActive = false;
    let sellerActive = false;
    let saleStartTimeActive = false;
    function startBuyer(pathname) {
      if (pathname.startsWith(LEGACY_BUYER_PATH) && !legacyActive) {
        rating.injectStyle();
        buyer.startLegacy().then(() => {
          filter.mount();
          wantKeyList.mount();
          buyer.applyCurrent(pathname);
        });
        legacyActive = true;
      } else if (!pathname.startsWith(LEGACY_BUYER_PATH) && legacyActive) {
        buyer.cleanupLegacy();
        legacyActive = false;
      }
      if (pathname.startsWith(PRO_BUYER_PATH) && !proActive) {
        rating.injectStyle();
        buyer.startPro().then(() => {
          filter.mount();
          wantKeyList.mount();
          buyer.applyCurrent(pathname);
        });
        proActive = true;
      } else if (!pathname.startsWith(PRO_BUYER_PATH) && proActive) {
        buyer.cleanupPro();
        proActive = false;
      }
    }
    function handlePathChange() {
      const pathname = location.pathname;
      startBuyer(pathname);
      gameTracker.mountDetailPage();
      if (pathname.startsWith(SELLER_PATH2) && !sellerActive) {
        seller.start();
        sellerActive = true;
      } else if (!pathname.startsWith(SELLER_PATH2) && sellerActive) {
        seller.cleanup();
        sellerActive = false;
      }
      if (pathname === PRO_DETAIL_PATH2 && !saleStartTimeActive) {
        saleStartTime.start();
        saleStartTimeActive = true;
      } else if (pathname !== PRO_DETAIL_PATH2 && saleStartTimeActive) {
        saleStartTime.cleanup();
        saleStartTimeActive = false;
      }
    }
    let lastPath = location.pathname + location.search;
    const { pushState, replaceState } = history;
    history.pushState = function steamPyPlusPushState(...args) {
      pushState.apply(this, args);
      const nextPath = location.pathname + location.search;
      if (nextPath !== lastPath) {
        lastPath = nextPath;
        handlePathChange();
      }
    };
    history.replaceState = function steamPyPlusReplaceState(...args) {
      replaceState.apply(this, args);
      const nextPath = location.pathname + location.search;
      if (nextPath !== lastPath) {
        lastPath = nextPath;
        handlePathChange();
      }
    };
    window.addEventListener("popstate", handlePathChange);
    window.addEventListener("hashchange", handlePathChange);
    handlePathChange();
  }

  // src/userscripts/steampy.user.js
  startSteamPyPlus({ ajaxHooker, elmGetter, jQuery: $ });
})();
