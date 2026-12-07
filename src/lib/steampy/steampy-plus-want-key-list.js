import { formatPrice } from "./steampy-plus-scan-panel.js";

const WANT_KEY_BUTTON_ID = "steamPyPlusWantKeyListButton";
const PRICE_FILTER_KEY = "steamPyPlusWantKeyListPriceFilter";
const COLUMN_LABELS = { gameName: "游戏", txPrice: "求购价", tx: "数量", oriPrice: "参考价", gameOri: "Steam原价", rating: "好评率", createTime: "时间" };
const TRACKER_MARK_LABELS = { wanted: "想要", ignored: "忽略", owned: "已有" };

function loadPriceFilter() {
  try {
    const raw = localStorage.getItem(PRICE_FILTER_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { low: null, high: null };
}

function savePriceFilter(state) {
  try { localStorage.setItem(PRICE_FILTER_KEY, JSON.stringify(state)); } catch {}
}

const SORT_OPTIONS = [
  { value: "txPrice:asc", label: "求购价 低→高" },
  { value: "txPrice:desc", label: "求购价 高→低" },
  { value: "createTime:desc", label: "最新" },
  { value: "createTime:asc", label: "最早" },
];

export function createWantKeyListController({ client, gameTracker }) {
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
    SORT_OPTIONS.forEach((opt) => {
      const item = document.createElement("option");
      item.value = opt.value;
      item.textContent = opt.label;
      sortSelect.append(item);
    });
    sortSelect.value = activeSort;
    sortSelect.addEventListener("change", () => { activeSort = sortSelect.value; load(); });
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
      if (n > 0) { currentPage = n; load(); }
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
    overlay.addEventListener("click", (event) => { if (event.target === overlay) closePanel(); });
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
          button.textContent = TRACKER_MARK_LABELS[candidate];
          button.title = active ? `取消"${TRACKER_MARK_LABELS[candidate]}"标记` : `标记为${TRACKER_MARK_LABELS[candidate]}`;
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
