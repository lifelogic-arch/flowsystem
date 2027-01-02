/* FlowSystem Sticky Widget, 73-Formula Library & ETF Encyclopedia Engine (v7.3) */
(function() {
    'use strict';
    if (window.FlowTodoSticky) return;

    const STORAGE_KEY = 'FLOWSYSTEM_TODO_STICKY_V1';
    const GCAL_CFG_KEY = 'FLOWSYSTEM_GCAL_CFG_V1';
    const GCAL_CACHE_KEY = 'FLOWSYSTEM_GCAL_CACHE_V1';
    const SYS04_KEY = 'cashflow_system_v4_2_catstats';
    const SYS07_KEY = 'ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2';
    const FM_DIV_CACHE_KEY = 'etf_rank_div_cal_fm_cache_v1';
    const WEATHER_CACHE_KEY = 'FLOWSYSTEM_WEATHER_CACHE_V1';
    const SYNC_CHANNEL = 'LIFESTYLE_SYNC_CHANNEL_V1';

    const WEEKDAYS = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
    function fmtStickyDivAmt(v, withDollar = true) {
        const n = Number(v);
        if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '--';
        const abs = Math.abs(n);
        const s4 = abs.toFixed(4);
        const formatted = s4.endsWith('0') ? abs.toFixed(3) : s4;
        const sign = n < 0 ? '-' : '';
        return (withDollar ? `${sign}$` : sign) + formatted;
    }
    const HL_COLORS = ['none', 'pink', 'yellow', 'green', 'blue', 'purple'];
    const TL_HEX = {
        none: '#648b78',
        pink: '#f28ca8',
        yellow: '#e6b83a',
        green: '#5eb984',
        blue: '#5da6f0',
        purple: '#a682f2'
    };
    const CAL_PALETTE = [
        { bg: 'rgba(93, 166, 240, 0.24)', fg: '#1d4ed8', dot: '#3b82f6' },
        { bg: 'rgba(16, 185, 129, 0.22)', fg: '#047857', dot: '#10b981' },
        { bg: 'rgba(245, 158, 11, 0.24)', fg: '#b45309', dot: '#f59e0b' },
        { bg: 'rgba(168, 85, 247, 0.22)', fg: '#6d28d9', dot: '#8b5cf6' },
        { bg: 'rgba(244, 63, 94, 0.22)',  fg: '#be123c', dot: '#f43f5e' },
        { bg: 'rgba(20, 184, 166, 0.22)', fg: '#0f766e', dot: '#14b8a6' }
    ];

    const SYS04_CATEGORIES = [
        { id: "inc_main", name: "薪資主動收入", isExpense: false },
        { id: "inc_interest", name: "儲蓄利息/回饋", isExpense: false },
        { id: "inc_custom1", name: "自訂收入1", isExpense: false },
        { id: "exp_fixed_monthly", name: "固定月費", isExpense: true },
        { id: "exp_fixed_insurance", name: "固定保險", isExpense: true },
        { id: "exp_fixed_loan", name: "固定借貸", isExpense: true },
        { id: "exp_cc", name: "信用卡日常", isExpense: true },
        { id: "exp_cash", name: "提款轉帳現金", isExpense: true },
        { id: "exp_other", name: "其他支出", isExpense: true },
        { id: "exp_backup1", name: "預扣支出", isExpense: true },
        { id: "exp_backup2", name: "備用欄2", isExpense: true },
        { id: "ple_interest", name: "質押利息", isExpense: true },
        { id: "ple_borrow", name: "質押借出", isExpense: false },
        { id: "ple_repay", name: "質押還款", isExpense: true },
        { id: "inv_stock", name: "投資股票", isExpense: true },
        { id: "inv_other", name: "其他投資", isExpense: true },
        { id: "inc_div", name: "股利賣股", isExpense: false },
        { id: "inc_other", name: "其他收入", isExpense: false },
        { id: "adj_diff", name: "帳差調整", isExpense: false, allowNegative: true }
    ];

    const TW_CITIES = [
        { id: 'kaohsiung', name: '高雄', lat: 22.6273, lon: 120.3014 },
        { id: 'taipei',    name: '臺北', lat: 25.0330, lon: 121.5654 },
        { id: 'newtaipei', name: '新北', lat: 25.0120, lon: 121.4657 },
        { id: 'taoyuan',   name: '桃園', lat: 24.9936, lon: 121.3010 },
        { id: 'hsinchu',   name: '新竹', lat: 24.8138, lon: 120.9675 },
        { id: 'taichung',  name: '臺中', lat: 24.1477, lon: 120.6736 },
        { id: 'tainan',    name: '臺南', lat: 22.9999, lon: 120.2269 },
        { id: 'keelung',   name: '基隆', lat: 25.1276, lon: 121.7392 },
        { id: 'chiayi',    name: '嘉義', lat: 23.4801, lon: 120.4491 },
        { id: 'yilan',     name: '宜蘭', lat: 24.7570, lon: 121.7530 },
        { id: 'hualien',   name: '花蓮', lat: 23.9872, lon: 121.6016 },
        { id: 'taitung',   name: '臺東', lat: 22.7583, lon: 121.1444 }
    ];

    const state = {
        open: false,
        pillX: null, pillY: null,
        pillAnchor: null, // { ax:'left'|'right'|'ratio', ay:'top'|'bottom'|'ratio', rx, ry, offL, offR, offT, offB }
        cardX: null, cardY: null,
        cardAnchor: null,
        calW: 540,
        dockH: 580,
        bgColor: '#fffcf4',
        borderColor: '#648b78',
        alpha: 88,
        ink: 'auto',
        tab: 'all',           // 'all' | 'todo' | 'cal' | 'cashflow' | 'dividend'
        limit: 5,
        wingOpen: false,
        wingMode: 'schedule', // 'schedule' | 'cashflow' | 'dividend'
        calYm: '',            // 'YYYY-MM'
        selectedDate: '',     // 'YYYY-MM-DD'
        cfShowFullMonth: false,
        cfTypeFilter: 'all',  // 'all' | 'expense' | 'income'
        cfLedgerScope: '__sys04__', // '__sys04__' | '__all__' | ledgerId
        divScope: 'held',     // 'held' | 'all'
        divShowFullMonth: false,
        weatherCity: 'kaohsiung',
        weatherCustom: null,  // { name, lat, lon }
        todos: []
    };

    let editingId = null;
    let editingGcal = null;
    let formHl = 'none';
    let sys04CacheRaw = null;
    let sys04AsyncCache = null;
    let sys04AsyncLoading = false;
    let sys04Parsed = null;
    let gcalMonthCache = {};   // { 'YYYY-MM': [events] }
    let gcalMonthLoading = {}; // { 'YYYY-MM': true }
    let divStaticData = null;
    let divStaticLoading = false;
    let weatherData = null;
    let weatherFetching = false;

    function pad2(n) { return String(n).padStart(2, '0'); }
    function todayStr() {
        const d = new Date();
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }
    function ymOfDate(ds) { return String(ds || todayStr()).slice(0, 7); }
    function escHtml(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function hexToRgba(hex, alphaPct) {
        const h = String(hex || '#fffcf4').replace('#', '');
        const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
        const r = parseInt(full.slice(0, 2), 16) || 255;
        const g = parseInt(full.slice(2, 4), 16) || 252;
        const b = parseInt(full.slice(4, 6), 16) || 244;
        const a = Math.max(0.15, Math.min(1, (Number(alphaPct) || 88) / 100));
        return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
    }
    function isDarkHex(hex) {
        const h = String(hex || '#fffcf4').replace('#', '');
        const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
        const r = parseInt(full.slice(0, 2), 16) || 0;
        const g = parseInt(full.slice(2, 4), 16) || 0;
        const b = parseInt(full.slice(4, 6), 16) || 0;
        return (0.299 * r + 0.587 * g + 0.114 * b) < 138;
    }
    function getCalColor(name) {
        const s = String(name || 'Google 行事曆');
        let h = 0;
        for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
        return CAL_PALETTE[Math.abs(h) % CAL_PALETTE.length];
    }
    function isMaskedMoney() {
        return !!(typeof themeSettings === 'object' && themeSettings && themeSettings.heroTickerPrivacyMask);
    }
    function fmtMoney(n) {
        if (isMaskedMoney()) return '***';
        return Math.round(Number(n) || 0).toLocaleString('zh-TW');
    }
    function fmtCompactMoney(n) {
        if (isMaskedMoney()) return '***';
        const v = Math.abs(Math.round(Number(n) || 0));
        if (v >= 1000000) return (v / 10000).toFixed(0) + '萬';
        if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + '萬';
        if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
        return String(v);
    }
    function addHoursToHHMM(hhmm, addH) {
        if (!/^\d{2}:\d{2}$/.test(hhmm)) return '';
        const p = hhmm.split(':').map(Number);
        const tot = Math.min(23 * 60 + 55, p[0] * 60 + p[1] + Math.round(addH * 60));
        return `${pad2(Math.floor(tot / 60))}:${pad2(tot % 60)}`;
    }
    function hhmmToMin(hhmm) {
        if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
        const p = hhmm.split(':').map(Number);
        return p[0] * 60 + p[1];
    }
    function isItemActiveNow(it) {
        if (!it || it.done || it.allDay) return false;
        const tStr = todayStr();
        if (it.date !== tStr) return false;
        const sMin = hhmmToMin(it.time);
        if (sMin === null) return false;
        let eMin = hhmmToMin(it.endTime);
        if (eMin === null || eMin <= sMin) eMin = sMin + 60;
        const now = new Date();
        const curMin = now.getHours() * 60 + now.getMinutes();
        return curMin >= sMin && curMin < eMin;
    }

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                if (p && typeof p === 'object') {
                    Object.assign(state, p);
                    if (!Array.isArray(state.todos)) state.todos = [];
                }
            }
        } catch (_) {}
        if (!state.selectedDate || !/^\d{4}-\d{2}-\d{2}$/.test(state.selectedDate)) state.selectedDate = todayStr();
        if (!state.calYm || !/^\d{4}-\d{2}$/.test(state.calYm)) state.calYm = ymOfDate(state.selectedDate);
        state.calW = Math.max(280, Math.min(1080, Number(state.calW) || 360));
        state.dockH = Math.max(420, Math.min(840, Number(state.dockH) || 520));
    }
    function saveState() {
        try {
            const raw = JSON.stringify(state);
            localStorage.setItem(STORAGE_KEY, raw);
            if (window.AppStorage && typeof window.AppStorage.setItem === 'function') {
                Promise.resolve(window.AppStorage.setItem(STORAGE_KEY, raw)).catch(() => {});
            }
        } catch (_) {}
    }
    if (!window.__FS_STICKY_UNLOAD_BOUND__) {
        window.__FS_STICKY_UNLOAD_BOUND__ = true;
        window.addEventListener('pagehide', () => { try { saveState(); } catch (_) {} });
        window.addEventListener('beforeunload', () => { try { saveState(); } catch (_) {} });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') { try { saveState(); } catch (_) {} }
        });
    }
    function loadGcalCfg() {
        try {
            const raw = localStorage.getItem(GCAL_CFG_KEY);
            if (raw) return JSON.parse(raw) || {};
        } catch (_) {}
        return {};
    }

    /* ================= 1. Google Calendar 跨月快取與讀取 ================= */
    function readGcalEventsMerged() {
        const merged = [];
        const seen = new Set();
        const pushEv = (ev) => {
            if (!ev || !ev.start) return;
            const sDt = new Date(ev.start);
            if (isNaN(sDt.getTime())) return;
            const dStr = `${sDt.getFullYear()}-${pad2(sDt.getMonth() + 1)}-${pad2(sDt.getDate())}`;
            const key = `${ev.id || ev.title}|${dStr}|${ev.start}`;
            if (seen.has(key)) return;
            seen.add(key);
            const allDay = !!ev.allDay;
            const sHHMM = allDay ? '' : `${pad2(sDt.getHours())}:${pad2(sDt.getMinutes())}`;
            let eHHMM = '';
            if (!allDay && ev.end) {
                const eDt = new Date(ev.end);
                if (!isNaN(eDt.getTime())) eHHMM = `${pad2(eDt.getHours())}:${pad2(eDt.getMinutes())}`;
            }
            merged.push({
                id: 'gcal_' + (ev.id || key),
                gcalId: ev.id || '',
                source: 'gcal',
                title: ev.title || '(無標題行程)',
                date: dStr,
                time: sHHMM,
                endTime: eHHMM,
                allDay,
                calendarName: ev.calendarName || 'Google 行事曆',
                location: ev.location || '',
                hl: 'blue',
                done: false
            });
        };
        try {
            const raw = localStorage.getItem(GCAL_CACHE_KEY);
            const p = raw ? JSON.parse(raw) : null;
            if (p && Array.isArray(p.events)) p.events.forEach(pushEv);
        } catch (_) {}
        Object.keys(gcalMonthCache).forEach(ym => {
            (gcalMonthCache[ym] || []).forEach(pushEv);
        });
        return merged;
    }

    async function fetchGcalMonthIfNeeded(ym, force = false) {
        if (!/^\d{4}-\d{2}$/.test(ym)) return;
        const cfg = loadGcalCfg();
        const url = String(cfg.gasUrl || '').trim();
        if (!url) return;
        if (!force && (gcalMonthCache[ym] || gcalMonthLoading[ym])) return;
        gcalMonthLoading[ym] = true;
        const syncEl = document.getElementById('fsTodoSyncText');
        if (syncEl) syncEl.textContent = `同步 ${ym} 中…`;
        try {
            const sep = url.indexOf('?') === -1 ? '?' : '&';
            const keyParam = cfg.secretKey ? `&key=${encodeURIComponent(cfg.secretKey)}` : '';
            const res = await fetch(`${url}${sep}action=gcal_events&ym=${encodeURIComponent(ym)}${keyParam}&_t=${Date.now()}`, { cache: 'no-store' });
            const data = await res.json();
            if (data && data.ok && Array.isArray(data.events)) {
                gcalMonthCache[ym] = data.events;
                if (syncEl) syncEl.textContent = `已同步 ${ym} ✓`;
            } else {
                if (syncEl) syncEl.textContent = (data && data.error) ? data.error : '跨月同步失敗';
            }
        } catch (_) {
            if (syncEl) syncEl.textContent = '連線失敗';
        } finally {
            delete gcalMonthLoading[ym];
            renderAll();
        }
    }

    /* ================= 2. SYS_04 消費日曆（100% 對齊 getDailyCalendarData） ================= */
    function readSys04Parsed() {
        let raw = '';
        try { raw = localStorage.getItem(SYS04_KEY) || ''; } catch (_) {}
        if (raw) {
            if (raw === sys04CacheRaw && sys04Parsed) return sys04Parsed;
            sys04CacheRaw = raw;
            try { sys04Parsed = JSON.parse(raw); } catch (_) { sys04Parsed = null; }
            if (sys04Parsed) return sys04Parsed;
        }
        if (sys04AsyncCache) return sys04AsyncCache;
        if (!sys04AsyncLoading && window.AppStorage && typeof AppStorage.getItem === 'function') {
            sys04AsyncLoading = true;
            const keysToTry = (typeof SYS04_ALIASES !== 'undefined' && Array.isArray(SYS04_ALIASES) && SYS04_ALIASES.length)
                ? SYS04_ALIASES
                : [SYS04_KEY];
            (async () => {
                for (const k of keysToTry) {
                    try {
                        const v = await AppStorage.getItem(k);
                        if (v) {
                            const p = (typeof v === 'string') ? JSON.parse(v) : v;
                            if (p && typeof p === 'object') {
                                sys04AsyncCache = p;
                                break;
                            }
                        }
                    } catch (_) {}
                }
                sys04AsyncLoading = false;
                if (sys04AsyncCache && state.open) renderAll();
            })();
        }
        return null;
    }

    function getSys04LedgerMetaList(parsed) {
        if (!parsed || !parsed.multiLedger || !Array.isArray(parsed.multiLedger.ledgers)) return [];
        return parsed.multiLedger.ledgers;
    }

    function getSys04EffectiveLedgerIds(parsed) {
        if (!parsed || !parsed.multiLedger || !parsed.multiLedger.stores) return ['__root__'];
        const ml = parsed.multiLedger;
        const stores = ml.stores || {};
        const allIds = Object.keys(stores);
        if (!allIds.length) return ['__root__'];
        const activeId = (ml.activeLedgerId && stores[ml.activeLedgerId]) ? ml.activeLedgerId : allIds[0];

        if (state.cfLedgerScope === '__all__') return allIds;
        if (state.cfLedgerScope && state.cfLedgerScope !== '__sys04__' && stores[state.cfLedgerScope]) {
            return [state.cfLedgerScope];
        }
        // '__sys04__'：嚴格跟隨 SYS_04 原本的 getEffectiveReportLedgerIds()
        const mode = ml.reportScopeMode || 'active';
        if (mode === 'active') return [activeId];
        if (mode === 'all') return allIds;
        const sel = Array.isArray(ml.reportSelectedLedgerIds) ? ml.reportSelectedLedgerIds.filter(id => stores[id]) : [];
        return sel.length ? sel : [activeId];
    }

    function isAutoWithholdForBucket(bucket, baseStartYear, ty, tm) {
        const yr = baseStartYear + (ty - 1);
        const ymKey = `${yr}-${pad2(tm + 1)}`;
        const ov = (bucket && bucket.monthWithholdOverrides) ? bucket.monthWithholdOverrides : {};
        if (ov && Object.prototype.hasOwnProperty.call(ov, ymKey)) return !!ov[ymKey];
        return !!(bucket && bucket.autoWithhold);
    }

    function buildSys04MonthData(ym) {
        const parsed = readSys04Parsed();
        const empty = { byDate: {}, monthExpense: 0, monthIncome: 0, allItems: [], ledgers: [], activeLedgerLabel: '' };
        if (!parsed) return empty;
        const mMatch = String(ym || '').match(/^(\d{4})-(\d{2})$/);
        if (!mMatch) return empty;
        const curYear = parseInt(mMatch[1], 10);
        const curMonthIdx = parseInt(mMatch[2], 10) - 1;
        const curBillingYm = `${curYear}-${pad2(curMonthIdx + 1)}`;
        const baseStartYear = parseInt(parsed.startYear, 10) || 2026;
        const ledgers = getSys04LedgerMetaList(parsed);
        const ledgerNameMap = {};
        ledgers.forEach(l => { ledgerNameMap[l.id] = `${l.icon ? l.icon + ' ' : ''}${l.name || l.id}`; });

        const scopeIds = getSys04EffectiveLedgerIds(parsed);
        const showLedgerTag = scopeIds.length > 1;
        const byDate = {};
        let monthExpense = 0;
        let monthIncome = 0;
        const allItems = [];

        const ensureDay = (dStr) => {
            if (!byDate[dStr]) byDate[dStr] = { totalExpense: 0, totalIncome: 0, items: [] };
            return byDate[dStr];
        };

        scopeIds.forEach(lid => {
            const bucket = (lid === '__root__')
                ? parsed
                : ((parsed.multiLedger && parsed.multiLedger.stores && parsed.multiLedger.stores[lid]) || null);
            if (!bucket || !bucket.detailsData) return;
            const dd = bucket.detailsData;
            const bStartYear = parseInt(bucket.startYear, 10) || baseStartYear;
            const lLabel = ledgerNameMap[lid] || '';

            Object.keys(dd).forEach(cellKey => {
                const km = cellKey.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                if (!km) return;
                const ty = parseInt(km[1], 10);
                const tm = parseInt(km[2], 10);
                const catIdx = parseInt(km[3], 10);
                const catObj = SYS04_CATEGORIES[catIdx];
                if (!catObj || catObj.allowNegative) return;
                if (catIdx === 9 && isAutoWithholdForBucket(bucket, bStartYear, ty, tm)) return;

                const tCalYear = bStartYear + (ty - 1);
                const defaultBillingYm = `${tCalYear}-${pad2(tm + 1)}`;
                const list = Array.isArray(dd[cellKey]) ? dd[cellKey] : [];

                list.forEach(it => {
                    if (!it) return;
                    const amt = Math.abs(Math.round(Number(it.amount) || 0));
                    if (amt === 0) return;
                    const dStr = String(it.date || '').slice(0, 10);
                    if (!dStr.startsWith(curBillingYm + '-')) return;
                    const itemBillingYm = it.billingMonth || defaultBillingYm;
                    const isCrossBilling = (itemBillingYm !== curBillingYm);
                    let billingLabel = '';
                    if (isCrossBilling) {
                        const bp = itemBillingYm.split('-').map(Number);
                        billingLabel = (bp[0] !== curYear) ? `${bp[0]}/${bp[1]}月帳` : `${bp[1]}月帳`;
                    }
                    const entry = {
                        date: dStr,
                        category: it.category || catObj.name,
                        sysCatName: catObj.name,
                        item: it.item || it.category || catObj.name,
                        amount: amt,
                        isExpense: !!catObj.isExpense,
                        isCrossBilling,
                        billingLabel,
                        payment: it.cardName || it.paymentLabel || it.bankName || '',
                        ledgerName: showLedgerTag ? lLabel : ''
                    };
                    const dayObj = ensureDay(dStr);
                    dayObj.items.push(entry);
                    allItems.push(entry);
                    if (!isCrossBilling) {
                        if (entry.isExpense) {
                            dayObj.totalExpense += amt;
                            monthExpense += amt;
                        } else {
                            dayObj.totalIncome += amt;
                            monthIncome += amt;
                        }
                    }
                });
            });
        });

        allItems.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
        Object.keys(byDate).forEach(d => byDate[d].items.sort((a, b) => b.amount - a.amount));

        const activeLabel = scopeIds.length === 1
            ? (ledgerNameMap[scopeIds[0]] || '目前帳本')
            : `合併 ${scopeIds.length} 帳本`;

        return { byDate, monthExpense, monthIncome, allItems, ledgers, activeLedgerLabel: activeLabel };
    }

    /* ================= 3. SYS_07 + etf_div_calendar.json 配息日曆 ================= */
    function ensureDivJsonLoaded() {
        if (divStaticData) return;
        if (typeof _etfDivCalStaticCache !== 'undefined' && _etfDivCalStaticCache) {
            divStaticData = _etfDivCalStaticCache;
            return;
        }
        if (divStaticLoading) return;
        divStaticLoading = true;
        const loader = (typeof ensureEtfDivCalJsonLoaded === 'function')
            ? ensureEtfDivCalJsonLoaded().then(() => (typeof _etfDivCalStaticCache !== 'undefined' ? _etfDivCalStaticCache : null))
            : fetch('./etf_div_calendar.json?_t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
        loader.then(val => {
            divStaticData = val || {};
            divStaticLoading = false;
            if (state.open && (state.wingMode === 'dividend' || state.tab === 'dividend')) renderAll();
        }).catch(() => {
            divStaticData = {};
            divStaticLoading = false;
        });
    }

    let sys07AsyncCache = null;
    let sys07AsyncLoading = false;
    function readSys07Holdings() {
        const heldMap = {};
        let data = null;
        try {
            if (typeof _lastSys07ForDivCal !== 'undefined' && _lastSys07ForDivCal && typeof _lastSys07ForDivCal === 'object') {
                data = _lastSys07ForDivCal;
            }
        } catch (_) {}
        if (!data && sys07AsyncCache) data = sys07AsyncCache;
        if (!data) {
            try {
                const raw = localStorage.getItem(SYS07_KEY);
                if (raw) data = JSON.parse(raw);
            } catch (_) {}
        }
        if (!data && !sys07AsyncLoading && window.AppStorage && typeof AppStorage.getItem === 'function') {
            sys07AsyncLoading = true;
            AppStorage.getItem(SYS07_KEY).then(raw => {
                sys07AsyncLoading = false;
                if (raw) {
                    sys07AsyncCache = (typeof raw === 'string') ? JSON.parse(raw) : raw;
                    if (state.open) renderAll();
                }
            }).catch(() => { sys07AsyncLoading = false; });
        }
        if (!data || typeof data !== 'object') return heldMap;
        try {
            let accs = [];
            if (data.accounts && typeof data.accounts === 'object') {
                accs = Array.isArray(data.accounts) ? data.accounts : Object.values(data.accounts);
            } else if (data.symbols && typeof data.symbols === 'object') {
                accs = [data];
            }
            accs.forEach(acc => {
                const syms = (acc && acc.symbols && typeof acc.symbols === 'object') ? acc.symbols : {};
                Object.keys(syms).forEach(rawCode => {
                    const sym = syms[rawCode];
                    if (!sym || typeof sym !== 'object') return;
                    const code = String(sym.code || rawCode).trim().toUpperCase();
                    if (!code) return;
                    const trades = [...(Array.isArray(sym.trades) ? sym.trades : [])].sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
                    let shares = 0;
                    trades.forEach(t => {
                        const s = parseFloat(t.shares) || 0;
                        if (t.type === 'BUY') shares += s;
                        else shares = Math.max(0, shares - s);
                    });
                    if (!heldMap[code]) {
                        heldMap[code] = { code, name: sym.name || '', shares: 0, actualDivs: [] };
                    }
                    heldMap[code].shares += shares;
                    if ((!heldMap[code].name || heldMap[code].name.toUpperCase() === code) && sym.name) heldMap[code].name = sym.name;
                    (Array.isArray(sym.dividends) ? sym.dividends : []).forEach(d => {
                        if (d && (d.exDate || d.payDate)) {
                            heldMap[code].actualDivs.push(d);
                        }
                    });
                });
            });
        } catch (_) {}
        return heldMap;
    }

    function buildDividendMonthData(ym) {
        ensureDivJsonLoaded();
        const heldMap = readSys07Holdings();
        const staticItems = (divStaticData && divStaticData.items && typeof divStaticData.items === 'object')
            ? divStaticData.items : (divStaticData || {});
        let fmCache = {};
        try {
            const rawFm = localStorage.getItem(FM_DIV_CACHE_KEY);
            if (rawFm) fmCache = JSON.parse(rawFm) || {};
        } catch (_) {}

        const allCodes = new Set([...Object.keys(heldMap), ...Object.keys(staticItems), ...Object.keys(fmCache)]);
        const byDate = {};
        const allItems = [];
        let monthExCount = 0;
        let monthPayTotal = 0;

        const addEvent = (dateStr, evObj) => {
            if (!dateStr || !dateStr.startsWith(ym + '-')) return;
            if (!byDate[dateStr]) byDate[dateStr] = [];
            // Deduplicate same code + type on same day
            const exist = byDate[dateStr].find(x => x.code === evObj.code && x.type === evObj.type);
            if (exist) {
                if (evObj.isActual && !exist.isActual) Object.assign(exist, evObj);
                return;
            }
            byDate[dateStr].push(evObj);
            allItems.push(evObj);
        };

        allCodes.forEach(rawCode => {
            const code = String(rawCode || '').trim().toUpperCase();
            if (!/^[0-9A-Z]{4,8}$/.test(code)) return;
            const held = heldMap[code];
            const shares = held ? Math.round(held.shares) : 0;
            const isHeld = shares > 0;
            if (state.divScope === 'held' && !isHeld) return;

            const stEntry = staticItems[code] || {};
            const fmEntry = fmCache[code] || {};
            const etfName = (stEntry.name || (held && held.name) || '').trim();

            const mergedByEx = new Map();
            (Array.isArray(stEntry.events) ? stEntry.events : []).forEach(e => {
                if (e && e.ex) mergedByEx.set(String(e.ex).slice(0, 10), { ex: String(e.ex).slice(0, 10), pay: String(e.pay || '').slice(0, 10), div: Number(e.div) || 0, isActual: false });
            });
            (Array.isArray(fmEntry.events) ? fmEntry.events : []).forEach(e => {
                if (!e || !e.ex) return;
                const exKey = String(e.ex).slice(0, 10);
                const prev = mergedByEx.get(exKey) || { ex: exKey, pay: '', div: 0, isActual: false };
                mergedByEx.set(exKey, {
                    ex: exKey,
                    pay: String(e.pay || prev.pay || '').slice(0, 10),
                    div: (Number(e.div) > 0 ? Number(e.div) : prev.div),
                    isActual: false
                });
            });
            // SYS_07 實領紀錄最高優先覆寫
            if (held && held.actualDivs.length) {
                held.actualDivs.forEach(d => {
                    const exKey = String(d.exDate || '').slice(0, 10);
                    const payKey = String(d.payDate || '').slice(0, 10);
                    const perDiv = Number(d.amountPerShare ?? d.divPerShare ?? d.div ?? 0) || 0;
                    const recShares = Number(d.shares) || shares;
                    const recTotal = Number(d.netAmount ?? d.totalAmount ?? 0) || Math.round(perDiv * recShares);
                    const key = exKey || ('pay_' + payKey);
                    const prev = mergedByEx.get(key) || { ex: exKey, pay: payKey, div: 0 };
                    mergedByEx.set(key, {
                        ex: exKey || prev.ex,
                        pay: payKey || prev.pay,
                        div: perDiv > 0 ? perDiv : prev.div,
                        actualTotal: recTotal,
                        actualShares: recShares,
                        isActual: true
                    });
                });
            }

            mergedByEx.forEach(ev => {
                const effShares = ev.actualShares || shares;
                const estTotal = ev.actualTotal || (isHeld && ev.div > 0 ? Math.round(ev.div * effShares) : 0);
                if (ev.ex && ev.ex.startsWith(ym + '-')) {
                    addEvent(ev.ex, {
                        date: ev.ex,
                        type: 'ex',
                        code,
                        name: etfName,
                        div: ev.div,
                        shares: effShares,
                        total: estTotal,
                        isHeld,
                        isActual: !!ev.isActual,
                        otherDate: ev.pay || ''
                    });
                }
                if (ev.pay && ev.pay.startsWith(ym + '-')) {
                    addEvent(ev.pay, {
                        date: ev.pay,
                        type: 'pay',
                        code,
                        name: etfName,
                        div: ev.div,
                        shares: effShares,
                        total: estTotal,
                        isHeld,
                        isActual: !!ev.isActual,
                        otherDate: ev.ex || ''
                    });
                }
            });
        });

        allItems.forEach(it => {
            if (it.type === 'ex') monthExCount++;
            if (it.type === 'pay' && it.total > 0) monthPayTotal += it.total;
        });
        allItems.sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'ex' ? -1 : 1) || (b.isHeld ? 1 : 0) - (a.isHeld ? 1 : 0));
        Object.keys(byDate).forEach(d => {
            byDate[d].sort((a, b) => (b.isHeld ? 1 : 0) - (a.isHeld ? 1 : 0) || (a.type === 'ex' ? -1 : 1));
        });

        return { byDate, allItems, monthExCount, monthPayTotal, loading: divStaticLoading };
    }

    /* ================= 4. Open-Meteo 7 天連動天氣卡 ================= */
    function wmoToInfo(code) {
        const c = Number(code);
        if (c === 0) return { ico: '☀️', txt: '晴朗' };
        if (c === 1 || c === 2) return { ico: '⛅', txt: '多雲時晴' };
        if (c === 3) return { ico: '☁️', txt: '陰天' };
        if (c === 45 || c === 48) return { ico: '🌫️', txt: '有霧' };
        if (c >= 51 && c <= 57) return { ico: '🌦️', txt: '毛毛雨' };
        if (c >= 61 && c <= 67) return { ico: '🌧️', txt: '降雨' };
        if (c >= 71 && c <= 77) return { ico: '❄️', txt: '降雪' };
        if (c >= 80 && c <= 82) return { ico: '🌦️', txt: '陣雨' };
        if (c >= 95) return { ico: '⛈️', txt: '雷陣雨' };
        return { ico: '⛅', txt: '多雲' };
    }

    function getActiveWeatherLoc() {
        if (state.weatherCity === '__geo__' && state.weatherCustom) return state.weatherCustom;
        return TW_CITIES.find(c => c.id === state.weatherCity) || TW_CITIES[0];
    }

    async function ensureWeatherLoaded(force = false) {
        if (weatherFetching) return;
        const loc = getActiveWeatherLoc();
        const cacheKeyId = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;
        if (!force) {
            try {
                const raw = localStorage.getItem(WEATHER_CACHE_KEY);
                if (raw) {
                    const p = JSON.parse(raw);
                    if (p && p.locKey === cacheKeyId && (Date.now() - (p.fetchedAt || 0)) < 30 * 60 * 1000) {
                        weatherData = p.data;
                        renderWeatherWidget();
                        return;
                    }
                }
            } catch (_) {}
        }
        weatherFetching = true;
        try {
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FTaipei&forecast_days=7`;
            const res = await fetch(url, { cache: 'no-store' });
            const data = await res.json();
            if (data && data.daily) {
                weatherData = data;
                try {
                    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ locKey: cacheKeyId, fetchedAt: Date.now(), data }));
                } catch (_) {}
            }
        } catch (_) {}
        weatherFetching = false;
        renderWeatherWidget();
    }

    const SHORT_DOW = ['日', '一', '二', '三', '四', '五', '六'];
    function renderWeatherWidget() {
        const gridEl = document.getElementById('fsWeatherDaysGrid');
        const nowEl = document.getElementById('fsWeatherNowTxt');
        if (!gridEl) return;

        if (!weatherData || !weatherData.daily || !Array.isArray(weatherData.daily.time)) {
            if (nowEl) nowEl.textContent = weatherFetching ? '載入中…' : '離線';
            gridEl.innerHTML = `<div style="grid-column:1/-1;font-size:10.5px;color:var(--fst-sub);text-align:center;">${weatherFetching ? '正在取得 7 天天氣預報…' : '暫無天氣資料'}</div>`;
            return;
        }

        const curT = weatherData.current ? Math.round(weatherData.current.temperature_2m) : null;
        if (nowEl) nowEl.textContent = (curT !== null ? `現 ${curT}°` : '7天預報');

        const tStr = todayStr();
        const sel = state.selectedDate || tStr;
        const dates = weatherData.daily.time.slice(0, 7);
        const codes = weatherData.daily.weather_code || [];
        const highs = weatherData.daily.temperature_2m_max || [];
        const lows = weatherData.daily.temperature_2m_min || [];
        const pops = weatherData.daily.precipitation_probability_max || [];

        gridEl.innerHTML = dates.map((dStr, i) => {
            const p = dStr.split('-').map(Number);
            const dt = new Date(p[0], p[1] - 1, p[2]);
            const isT = (dStr === tStr);
            const isSel = (dStr === sel);
            const lbl = isT ? '今' : SHORT_DOW[dt.getDay()];
            const info = wmoToInfo(codes[i]);
            const hi = highs[i] !== undefined ? Math.round(highs[i]) : '--';
            const lo = lows[i] !== undefined ? Math.round(lows[i]) : '--';
            const pop = pops[i] !== undefined ? Math.round(pops[i] || 0) : 0;
            const tip = `${dStr}（週${SHORT_DOW[dt.getDay()]}）${info.txt} ${lo}°–${hi}° · 降雨機率 ${pop}%`;
            return `<button type="button" class="fst-wday-btn${isT ? ' is-today' : ''}${isSel ? ' is-selected' : ''}" data-wdate="${dStr}" title="${escHtml(tip)}">
                <span class="fst-wday-lbl">${lbl}</span>
                <span class="fst-wday-ico">${info.ico}</span>
                <span class="fst-wday-tmp">${lo}–${hi}°</span>
            </button>`;
        }).join('');

        gridEl.querySelectorAll('.fst-wday-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const ds = btn.dataset.wdate;
                if (!ds) return;
                state.selectedDate = ds;
                const nextYm = ymOfDate(ds);
                if (nextYm !== state.calYm) {
                    state.calYm = nextYm;
                    if (state.wingOpen && state.wingMode === 'schedule') fetchGcalMonthIfNeeded(nextYm, false);
                }
                state.cfShowFullMonth = false;
                state.divShowFullMonth = false;
                saveState();
                renderAll();
            });
        });
    }

    function populateWeatherCities() {
        const sel = document.getElementById('fsWeatherCitySel');
        if (!sel) return;
        let opts = TW_CITIES.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
        if (state.weatherCustom) {
            opts = `<option value="__geo__">${escHtml(state.weatherCustom.name || '目前位置')}</option>` + opts;
        }
        sel.innerHTML = opts;
        sel.value = (state.weatherCity === '__geo__' && state.weatherCustom) ? '__geo__' : (TW_CITIES.some(c => c.id === state.weatherCity) ? state.weatherCity : 'kaohsiung');
    }

    /* ================= 5. 外觀、尺寸與三段自適應密度 ================= */
    function computeDensity(w, h) {
        if (window.innerWidth <= 720) return 'compact';
        if (w < 380 || h < 460) return 'compact';
        if (w <= 620 || h < 515) return 'normal';
        return 'rich';
    }

    function applyThemeAndSize() {
        const root = document.getElementById('fsTodoStickyRoot');
        const dock = document.getElementById('fsTodoDock');
        const wing = document.getElementById('fsTodoCalWing');
        if (!root || !dock) return;

        const rgba = hexToRgba(state.bgColor, state.alpha);
        const borderRgba = hexToRgba(state.borderColor, Math.min(100, (Number(state.alpha) || 88) + 12));
        root.style.setProperty('--fst-bg', rgba);
        root.style.setProperty('--fst-border', borderRgba);

        const useLight = state.ink === 'light' || (state.ink === 'auto' && isDarkHex(state.bgColor));
        dock.classList.toggle('is-light-ink', useLight);
        dock.classList.toggle('is-dark-ink', !useLight);

        const maxCardW = Math.max(380, Math.min(780, window.innerWidth - 28));
        const effCardW = Math.max(380, Math.min(maxCardW, Number(state.cardW) || 448));
        root.style.setProperty('--fst-card-w', effCardW + 'px');
        const maxCalW = Math.max(280, Math.min(1080, window.innerWidth - effCardW - 36));
        const maxDockH = Math.max(420, Math.min(840, window.innerHeight - 28));
        const effW = Math.max(280, Math.min(maxCalW, Number(state.calW) || 360));
        const effH = Math.max(420, Math.min(maxDockH, Number(state.dockH) || 520));
        dock.style.setProperty('--fst-cal-w', effW + 'px');
        dock.style.setProperty('--fst-dock-h', effH + 'px');

        if (wing) {
            const dens = computeDensity(effW, effH);
            const prevDens = wing.getAttribute('data-density');
            wing.setAttribute('data-density', dens);
            if (prevDens !== dens && state.open && state.wingOpen) {
                renderCalWing();
            }
            document.querySelectorAll('#fsTodoCalWing .fst-size-btn').forEach(btn => {
                btn.classList.toggle('is-active', btn.dataset.preset === dens);
            });
        }

        const alphaVal = document.getElementById('fsTodoAlphaVal');
        const alphaRange = document.getElementById('fsTodoAlphaRange');
        const bgInput = document.getElementById('fsTodoBgColor');
        const bdInput = document.getElementById('fsTodoBorderColor');
        if (alphaVal) alphaVal.textContent = `${state.alpha}%`;
        if (alphaRange) alphaRange.value = String(state.alpha);
        if (bgInput) bgInput.value = state.bgColor;
        if (bdInput) bdInput.value = state.borderColor;
        document.querySelectorAll('#fsTodoSettings [data-ink]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.ink === state.ink);
        });
    }

    function getViewportSize() {
        const vv = window.visualViewport;
        const vw = Math.round((vv && vv.width) ? vv.width : window.innerWidth) || 375;
        const vh = Math.round((vv && vv.height) ? vv.height : window.innerHeight) || 667;
        return { vw, vh };
    }

    function captureAnchor(x, y, elW, elH, vw, vh) {
        const maxX = Math.max(1, vw - elW);
        const maxY = Math.max(1, vh - elH);
        const cx = Math.max(8, Math.min(Math.max(8, vw - elW - 8), Number(x) || 0));
        const cy = Math.max(8, Math.min(Math.max(8, vh - elH - 8), Number(y) || 0));
        const offL = cx;
        const offR = Math.max(8, (vw - elW) - cx);
        const offT = cy;
        const offB = Math.max(8, (vh - elH) - cy);
        const rx = Math.max(0, Math.min(1, cx / maxX));
        const ry = Math.max(0, Math.min(1, cy / maxY));
        // 若靠近左右／上下邊緣則以邊距錨定；否則以比例錨定（例如底部置中旋轉後依然保持底部置中）
        const ax = offL <= 36 ? 'left' : (offR <= 36 ? 'right' : 'ratio');
        const ay = offT <= 40 ? 'top' : (offB <= 56 ? 'bottom' : 'ratio');
        return { ax, ay, rx, ry, offL, offR, offT, offB };
    }

    function resolveFromAnchor(anchor, elW, elH, vw, vh) {
        const maxX = Math.max(8, vw - elW - 8);
        const maxY = Math.max(8, vh - elH - 8);
        let x, y;
        if (anchor.ax === 'left') x = anchor.offL;
        else if (anchor.ax === 'right') x = (vw - elW) - anchor.offR;
        else x = (anchor.rx ?? 0.5) * Math.max(0, vw - elW);

        if (anchor.ay === 'top') y = anchor.offT;
        else if (anchor.ay === 'bottom') y = (vh - elH) - anchor.offB;
        else y = (anchor.ry ?? 0.92) * Math.max(0, vh - elH);

        return {
            x: Math.max(8, Math.min(maxX, x)),
            y: Math.max(8, Math.min(maxY, y))
        };
    }

    function syncAnchorsFromCurrent() {
        const pill = document.getElementById('fsTodoPill');
        const dock = document.getElementById('fsTodoDock');
        const { vw, vh } = getViewportSize();
        if (pill && state.pillX !== null && state.pillY !== null) {
            const pW = pill.offsetWidth || 120;
            const pH = pill.offsetHeight || 38;
            state.pillAnchor = captureAnchor(state.pillX, state.pillY, pW, pH, vw, vh);
        }
        if (dock && state.cardX !== null && state.cardY !== null) {
            const dW = dock.offsetWidth || (state.wingOpen && vw > 720 ? (state.calW + 456) : 448);
            const dH = dock.offsetHeight || state.dockH;
            state.cardAnchor = captureAnchor(state.cardX, state.cardY, dW, dH, vw, vh);
        }
    }

    function applyPositions(fromViewportChange) {
        const pill = document.getElementById('fsTodoPill');
        const dock = document.getElementById('fsTodoDock');
        if (!pill || !dock) return;
        const { vw, vh } = getViewportSize();

        const pW = pill.offsetWidth || 120;
        const pH = pill.offsetHeight || 38;
        if (state.pillX === null || state.pillY === null) {
            state.pillX = Math.max(12, vw - pW - 20);
            state.pillY = Math.max(12, vh - pH - 22);
            state.pillAnchor = captureAnchor(state.pillX, state.pillY, pW, pH, vw, vh);
        } else if (!state.pillAnchor) {
            // 舊版僅存絕對像素時，初次自動推算錨點，避免直橫向旋轉跑位
            state.pillAnchor = captureAnchor(state.pillX, state.pillY, pW, pH, vw, vh);
        } else if (fromViewportChange) {
            const rp = resolveFromAnchor(state.pillAnchor, pW, pH, vw, vh);
            state.pillX = rp.x;
            state.pillY = rp.y;
        }
        state.pillX = Math.max(8, Math.min(Math.max(8, vw - pW - 8), state.pillX));
        state.pillY = Math.max(8, Math.min(Math.max(8, vh - pH - 8), state.pillY));
        pill.style.transform = `translate3d(${Math.round(state.pillX)}px, ${Math.round(state.pillY)}px, 0)`;

        const dW = dock.offsetWidth || (state.wingOpen && vw > 720 ? (state.calW + 456) : 448);
        const dH = dock.offsetHeight || state.dockH;
        if (state.cardX === null || state.cardY === null) {
            state.cardX = Math.max(12, vw - dW - 20);
            state.cardY = Math.max(12, vh - dH - 22);
            state.cardAnchor = captureAnchor(state.cardX, state.cardY, dW, dH, vw, vh);
        } else if (!state.cardAnchor) {
            state.cardAnchor = captureAnchor(state.cardX, state.cardY, dW, dH, vw, vh);
        } else if (fromViewportChange) {
            const rc = resolveFromAnchor(state.cardAnchor, dW, dH, vw, vh);
            state.cardX = rc.x;
            state.cardY = rc.y;
        }
        state.cardX = Math.max(8, Math.min(Math.max(8, vw - dW - 8), state.cardX));
        state.cardY = Math.max(8, Math.min(Math.max(8, vh - dH - 8), state.cardY));
        const isMobileFull = (vw <= 720) && state.open && state.wingOpen && (state.wingMode === 'edu' || state.wingMode === 'etf');
        dock.classList.toggle('is-mobile-full-wing', isMobileFull);
        if (isMobileFull) {
            dock.style.transform = 'none';
        } else {
            dock.style.transform = `translate3d(${Math.round(state.cardX)}px, ${Math.round(state.cardY)}px, 0)`;
        }

        // 決定側翼在左還是在右（靠近螢幕左緣且原本向右展不開時翻到右側）
        if (vw > 720) {
            const wantRight = state.cardX < 40 && (state.cardX + dW < vw - 16);
            dock.classList.toggle('is-wing-right', wantRight && !state.wingOpen);
        }
    }

    function setOpen(nextOpen) {
        state.open = !!nextOpen;
        const pill = document.getElementById('fsTodoPill');
        const dock = document.getElementById('fsTodoDock');
        if (pill) pill.classList.toggle('is-hidden', state.open);
        if (dock) dock.classList.toggle('is-hidden', !state.open);
        saveState();
        if (state.open) {
            applyThemeAndSize();
            renderAll();
            requestAnimationFrame(applyPositions);
            ensureWeatherLoaded(false);
            if (state.wingOpen && state.wingMode === 'schedule') {
                fetchGcalMonthIfNeeded(state.calYm, false);
            }
        } else {
            updatePillBadge();
            requestAnimationFrame(applyPositions);
        }
    }

    function setWingOpen(nextOpen, targetMode) {
        const prevOpen = state.wingOpen;
        state.wingOpen = !!nextOpen;
        if (targetMode) state.wingMode = targetMode;
        const wing = document.getElementById('fsTodoCalWing');
        const btn = document.getElementById('fsTodoBtnToggleWing');
        if (wing) wing.classList.toggle('is-hidden', !state.wingOpen);
        if (btn) btn.classList.toggle('is-active', state.wingOpen);
        // 展開左側翼時把 dock 往左移讓便利貼原地不動（桌機版）
        if (window.innerWidth > 720 && prevOpen !== state.wingOpen && state.cardX !== null) {
            const delta = (state.calW || 360) + 8;
            if (state.wingOpen) {
                state.cardX = Math.max(8, state.cardX - delta);
            } else {
                state.cardX = Math.min(window.innerWidth - 456, state.cardX + delta);
            }
        }
        syncAnchorsFromCurrent();
        saveState();
        applyThemeAndSize();
        renderAll();
        updateLeftToolHighlights();
        requestAnimationFrame(() => applyPositions(false));
        if (state.wingOpen && state.wingMode === 'schedule') {
            fetchGcalMonthIfNeeded(state.calYm, false);
        }
    }

    /* ================= 6. 徽章與 24H 時間軸 ================= */
    function getCombinedScheduleItems() {
        const gcalItems = readGcalEventsMerged();
        const localTodos = (state.todos || []).map(t => ({ ...t, source: 'todo' }));
        return [...localTodos, ...gcalItems].sort((a, b) => {
            if ((a.date || '') !== (b.date || '')) return (a.date || '').localeCompare(b.date || '');
            if (a.allDay && !b.allDay) return -1;
            if (!a.allDay && b.allDay) return 1;
            return (a.time || '').localeCompare(b.time || '');
        });
    }

    function updatePillBadge() {
        const tStr = todayStr();
        const all = getCombinedScheduleItems();
        const seen = new Set();
        let cnt = 0;
        all.forEach(it => {
            if (it.done || it.date !== tStr) return;
            const k = `${it.title}|${it.time || ''}`;
            if (seen.has(k)) return;
            seen.add(k);
            cnt++;
        });
        const badge = document.getElementById('fsTodoPillCount');
        if (badge) {
            badge.textContent = String(cnt);
            badge.classList.toggle('is-zero', cnt === 0);
        }
    }

    function renderTimeline(itemsForDay) {
        const wrap = document.getElementById('fsTodoTimelineWrap');
        const track = document.getElementById('fsTodoTlTrack');
        const lbl = document.getElementById('fsTodoTlLabel');
        const meta = document.getElementById('fsTodoTlMeta');
        if (!wrap || !track) return;

        const showTl = (state.tab === 'all' || state.tab === 'todo' || state.tab === 'cal');
        wrap.style.display = showTl ? '' : 'none';
        if (!showTl) return;

        const tStr = todayStr();
        const sel = state.selectedDate || tStr;
        const timed = itemsForDay.filter(it => !it.done && !it.allDay && hhmmToMin(it.time) !== null);
        if (lbl) lbl.textContent = (sel === tStr) ? '今日 24H 時間軸' : `${sel.slice(5).replace('-', '/')} 24H 時間軸`;
        if (meta) meta.textContent = timed.length ? `${timed.length} 個時段` : '無指定時段';

        let html = '';
        timed.forEach(it => {
            const sMin = hhmmToMin(it.time);
            let eMin = hhmmToMin(it.endTime);
            if (eMin === null || eMin <= sMin) eMin = Math.min(1440, sMin + 60);
            const leftPct = (sMin / 1440) * 100;
            const widthPct = Math.max(1.8, ((eMin - sMin) / 1440) * 100);
            const col = it.source === 'gcal' ? getCalColor(it.calendarName).dot : (TL_HEX[it.hl] || TL_HEX.none);
            const nowCls = isItemActiveNow(it) ? ' is-now-seg' : '';
            html += `<div class="fst-tl-seg${nowCls}" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%;background:${col};" title="${escHtml(it.time + (it.endTime ? '–' + it.endTime : '') + ' ' + it.title)}"></div>`;
        });
        if (sel === tStr) {
            const now = new Date();
            const nowPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
            html += `<div class="fst-tl-now" style="left:${nowPct.toFixed(2)}%;" title="現在時間"></div>`;
        }
        track.innerHTML = html;
    }

    /* ================= 7. 渲染左側月曆側翼（三模式 × 三段密度） ================= */
    function populateYmSelect() {
        const sel = document.getElementById('fsWingYmSelect');
        if (!sel) return;
        const curY = new Date().getFullYear();
        const selY = parseInt(state.calYm.slice(0, 4), 10) || curY;
        const minY = Math.min(curY - 2, selY - 1);
        const maxY = Math.max(curY + 2, selY + 1);
        let opts = '';
        for (let y = minY; y <= maxY; y++) {
            for (let m = 1; m <= 12; m++) {
                const v = `${y}-${pad2(m)}`;
                opts += `<option value="${v}">${y}年${m}月</option>`;
            }
        }
        sel.innerHTML = opts;
        sel.value = state.calYm;
    }

    function renderCalWing() {
        const wing = document.getElementById('fsTodoCalWing');
        const grid = document.getElementById('fsWingGrid');
        const sumEl = document.getElementById('fsWingSummary');
        const ctxEl = document.getElementById('fsWingCtxControls');
        const footHint = document.getElementById('fsWingFootHint');
        if (!wing || !grid || !state.wingOpen) return;

        document.querySelectorAll('#fsTodoCalWing [data-wmode]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.wmode === state.wingMode);
        });
        const isEduMode = state.wingMode === 'edu';
        const isEtfMode = state.wingMode === 'etf';
        wing.classList.toggle('is-edu-mode', isEduMode);
        wing.classList.toggle('is-etf-mode', isEtfMode);
        const _dockEl = document.getElementById('fsTodoDock');
        if (_dockEl) {
            const _mFull = (window.innerWidth <= 720) && state.open && state.wingOpen && (state.wingMode === 'edu' || state.wingMode === 'etf');
            _dockEl.classList.toggle('is-mobile-full-wing', _mFull);
            if (_mFull) _dockEl.style.transform = 'none';
            else requestAnimationFrame(() => applyPositions(false));
        }
        updateLeftToolHighlights();
        if (isEduMode) {
            renderEduBody();
            return;
        }
        if (isEtfMode) {
            ensureEtfMarketSummaryLoaded();
            renderEtfEncyclopedia();
            return;
        }
        populateYmSelect();

        const ym = state.calYm;
        const y = parseInt(ym.slice(0, 4), 10);
        const m = parseInt(ym.slice(5, 7), 10);
        const firstDow = new Date(y, m - 1, 1).getDay();
        const daysInMonth = new Date(y, m, 0).getDate();
        const totalCells = (firstDow + daysInMonth) > 35 ? 42 : 35;
        const rowCount = totalCells / 7;
        grid.style.setProperty('--fst-cal-rows', String(rowCount));

        const dens = wing.getAttribute('data-density') || 'compact';
        const tStr = todayStr();

        // 依模式準備資料與上方摘要列／控制項
        let schedByDate = {};
        let cfData = null;
        let divData = null;

        if (state.wingMode === 'schedule') {
            const allSched = getCombinedScheduleItems();
            let monthEvCnt = 0;
            allSched.forEach(it => {
                if (!it.date) return;
                if (!schedByDate[it.date]) schedByDate[it.date] = [];
                schedByDate[it.date].push(it);
                if (it.date.startsWith(ym + '-')) monthEvCnt++;
            });
            const loadingTxt = gcalMonthLoading[ym] ? ' · 同步中…' : '';
            if (sumEl) {
                sumEl.innerHTML = `<span>本月行程與待辦：<strong>${monthEvCnt}</strong> 筆${loadingTxt}</span><span>${dens === 'rich' ? '全景細節' : (dens === 'normal' ? '標準' : '精簡')}</span>`;
            }
            if (ctxEl) {
                const cfg = loadGcalCfg();
                ctxEl.innerHTML = cfg.gasUrl
                    ? `<button type="button" class="fst-mini-chip" id="fsWingSyncMonthBtn" title="重新向 Google 日曆抓本月行程">↻ 抓本月</button>`
                    : `<span style="font-size:10px;color:var(--fst-sub);">僅本地待辦</span>`;
            }
            if (footHint) footHint.textContent = '拖曳左上角 ↖ 或上／左邊框可自由放大縮小';
        } else if (state.wingMode === 'cashflow') {
            cfData = buildSys04MonthData(ym);
            if (sumEl) {
                sumEl.innerHTML = `<span>支出 <strong class="fst-sum-exp">-$${fmtMoney(cfData.monthExpense)}</strong></span><span>收入 <strong class="fst-sum-inc">+$${fmtMoney(cfData.monthIncome)}</strong></span>`;
            }
            if (ctxEl) {
                const ledgers = cfData.ledgers || [];
                if (ledgers.length > 1) {
                    let opts = `<option value="__sys04__">跟著 SYS_04</option>`;
                    ledgers.forEach(l => {
                        opts += `<option value="${escHtml(l.id)}">${escHtml((l.icon ? l.icon + ' ' : '') + (l.name || l.id))}</option>`;
                    });
                    opts += `<option value="__all__">全部帳本</option>`;
                    ctxEl.innerHTML = `<select id="fsWingLedgerSel" class="fst-wing-ctx-select" title="切換消費日曆帳本">${opts}</select>`;
                    const lSel = document.getElementById('fsWingLedgerSel');
                    if (lSel) {
                        lSel.value = state.cfLedgerScope || '__sys04__';
                        lSel.addEventListener('change', () => {
                            state.cfLedgerScope = lSel.value;
                            saveState();
                            renderAll();
                        });
                    }
                } else {
                    ctxEl.innerHTML = `<span style="font-size:10px;color:var(--fst-sub);">${escHtml(cfData.activeLedgerLabel || 'SYS_04 帳本')}</span>`;
                }
            }
            if (footHint) footHint.textContent = '100% 對齊 SYS_04 消費日曆（跨期帳單不重複計入）';
        } else if (state.wingMode === 'dividend') {
            divData = buildDividendMonthData(ym);
            if (sumEl) {
                const payTxt = divData.monthPayTotal > 0 ? ` · 入帳 <strong class="fst-sum-pay">+$${fmtMoney(divData.monthPayTotal)}</strong>` : '';
                sumEl.innerHTML = `<span>除息 <strong class="fst-sum-ex">${divData.monthExCount}</strong> 檔${payTxt}</span><span>${divData.loading ? '載入中…' : (state.divScope === 'held' ? '僅持股' : '全市場')}</span>`;
            }
            if (ctxEl) {
                ctxEl.innerHTML = `
                    <button type="button" class="fst-mini-chip ${state.divScope === 'held' ? 'is-active' : ''}" data-divscope="held">持股</button>
                    <button type="button" class="fst-mini-chip ${state.divScope === 'all' ? 'is-active' : ''}" data-divscope="all">全部ETF</button>
                `;
                ctxEl.querySelectorAll('[data-divscope]').forEach(b => {
                    b.addEventListener('click', () => {
                        state.divScope = b.dataset.divscope;
                        saveState();
                        renderAll();
                    });
                });
            }
            if (footHint) footHint.textContent = '紅＝除息日 · 綠＝發放日（資料源自 SYS_07 與配息庫）';
        }

        const syncBtn = document.getElementById('fsWingSyncMonthBtn');
        if (syncBtn) {
            syncBtn.addEventListener('click', () => fetchGcalMonthIfNeeded(ym, true));
        }

        // 渲染月曆日期格
        let cellsHtml = '';
        const prevMonthDays = new Date(y, m - 1, 0).getDate();
        for (let i = 0; i < totalCells; i++) {
            let cy = y, cm = m, cd = 0, isOther = false;
            if (i < firstDow) {
                isOther = true;
                cd = prevMonthDays - firstDow + i + 1;
                cm = m - 1;
                if (cm < 1) { cm = 12; cy = y - 1; }
            } else if (i >= firstDow + daysInMonth) {
                isOther = true;
                cd = i - (firstDow + daysInMonth) + 1;
                cm = m + 1;
                if (cm > 12) { cm = 1; cy = y + 1; }
            } else {
                cd = i - firstDow + 1;
            }
            const dStr = `${cy}-${pad2(cm)}-${pad2(cd)}`;
            const isToday = (dStr === tStr);
            const isSel = (dStr === state.selectedDate);

            let topRightHtml = '';
            let bodyHtml = '';
            let titleLines = [`${dStr}`];

            if (state.wingMode === 'schedule') {
                const list = schedByDate[dStr] || [];
                list.forEach(ev => titleLines.push(`${ev.allDay ? '全天' : (ev.time || '')} ${ev.title}`));
                if (list.length) {
                    if (dens === 'compact') {
                        const dots = list.slice(0, 4).map(ev => {
                            const col = ev.source === 'gcal' ? getCalColor(ev.calendarName).dot : (TL_HEX[ev.hl] || TL_HEX.none);
                            return `<span class="fst-cal-dot" style="background:${col};"></span>`;
                        }).join('');
                        bodyHtml = `<div class="fst-cal-dots">${dots}</div>`;
                    } else {
                        const maxChips = dens === 'rich' ? 3 : 2;
                        bodyHtml = list.slice(0, maxChips).map(ev => {
                            const col = ev.source === 'gcal' ? getCalColor(ev.calendarName) : { bg: 'rgba(100,139,120,0.22)', fg: 'var(--fst-ink)' };
                            const prefix = (dens === 'rich' && !ev.allDay && ev.time) ? `${ev.time} ` : '';
                            return `<div class="fst-cal-chip" style="background:${col.bg};color:var(--fst-ink);"><span class="fst-cal-chip-txt">${escHtml(prefix + ev.title)}</span></div>`;
                        }).join('');
                        if (list.length > maxChips) {
                            bodyHtml += `<div class="fst-cal-more">+${list.length - maxChips} 筆</div>`;
                        }
                    }
                }
            } else if (state.wingMode === 'cashflow' && cfData) {
                const dayObj = cfData.byDate[dStr];
                if (dayObj && dayObj.items.length) {
                    dayObj.items.forEach(it => titleLines.push(`${it.isExpense ? '-' : '+'}$${fmtMoney(it.amount)} ${it.item}${it.isCrossBilling ? ' (' + it.billingLabel + ')' : ''}`));
                    if (dens === 'compact') {
                        if (dayObj.totalExpense > 0) {
                            bodyHtml = `<div class="fst-cal-top-amt is-exp">-${fmtCompactMoney(dayObj.totalExpense)}</div>`;
                        } else if (dayObj.totalIncome > 0) {
                            bodyHtml = `<div class="fst-cal-top-amt is-inc">+${fmtCompactMoney(dayObj.totalIncome)}</div>`;
                        } else {
                            bodyHtml = `<div class="fst-cal-more">跨期</div>`;
                        }
                    } else if (dens === 'normal') {
                        if (dayObj.totalExpense > 0) bodyHtml += `<div class="fst-cal-chip" style="background:rgba(201,59,55,0.13);color:#c93b37;"><span class="fst-cal-chip-txt">支</span><span class="fst-cal-chip-val">-${fmtCompactMoney(dayObj.totalExpense)}</span></div>`;
                        if (dayObj.totalIncome > 0) bodyHtml += `<div class="fst-cal-chip" style="background:rgba(30,122,70,0.14);color:#1e7a46;"><span class="fst-cal-chip-txt">收</span><span class="fst-cal-chip-val">+${fmtCompactMoney(dayObj.totalIncome)}</span></div>`;
                        if (!bodyHtml) bodyHtml = `<div class="fst-cal-more">💳 跨期 ${dayObj.items.length}筆</div>`;
                    } else {
                        // rich 全景：右上顯示當日總額，格內列出前 2-3 筆品項
                        if (dayObj.totalExpense > 0) topRightHtml = `<span class="fst-cal-top-amt is-exp">-${fmtCompactMoney(dayObj.totalExpense)}</span>`;
                        else if (dayObj.totalIncome > 0) topRightHtml = `<span class="fst-cal-top-amt is-inc">+${fmtCompactMoney(dayObj.totalIncome)}</span>`;
                        const maxRows = 3;
                        bodyHtml = dayObj.items.slice(0, maxRows).map(it => {
                            const bg = it.isExpense ? 'rgba(201,59,55,0.11)' : 'rgba(30,122,70,0.12)';
                            const sign = it.isExpense ? '-' : '+';
                            return `<div class="fst-cal-chip" style="background:${bg};color:var(--fst-ink);"><span class="fst-cal-chip-txt">${escHtml(it.item)}</span><span class="fst-cal-chip-val">${sign}${fmtCompactMoney(it.amount)}</span></div>`;
                        }).join('');
                        if (dayObj.items.length > maxRows) {
                            bodyHtml += `<div class="fst-cal-more">+${dayObj.items.length - maxRows} 筆</div>`;
                        }
                    }
                }
            } else if (state.wingMode === 'dividend' && divData) {
                const list = divData.byDate[dStr] || [];
                if (list.length) {
                    list.forEach(ev => {
                        const tag = ev.type === 'ex' ? '除息' : '發放';
                        const extra = ev.total > 0 ? ` $${fmtMoney(ev.total)}` : (ev.div > 0 ? ` 息${fmtStickyDivAmt(ev.div)}` : '');
                        titleLines.push(`[${tag}] ${ev.code} ${ev.name}${extra}`);
                    });
                    if (dens === 'compact') {
                        const hasEx = list.some(x => x.type === 'ex');
                        const hasPay = list.some(x => x.type === 'pay');
                        bodyHtml = `<div class="fst-cal-dots">${hasEx ? '<span class="fst-cal-dot" style="background:#b8334a;" title="除息日"></span>' : ''}${hasPay ? '<span class="fst-cal-dot" style="background:#21613e;" title="發放日"></span>' : ''}</div>`;
                    } else {
                        const maxChips = dens === 'rich' ? 3 : 2;
                        bodyHtml = list.slice(0, maxChips).map(ev => {
                            const isEx = ev.type === 'ex';
                            const bg = isEx ? 'rgba(184,51,74,0.16)' : 'rgba(33,97,62,0.16)';
                            const fg = isEx ? '#b8334a' : '#21613e';
                            const lbl = isEx ? `除 ${ev.code}` : `領 ${ev.code}`;
                            const val = dens === 'rich'
                                ? (ev.total > 0 ? `+$${fmtCompactMoney(ev.total)}` : (ev.div > 0 ? `${fmtStickyDivAmt(ev.div)}` : ''))
                                : '';
                            return `<div class="fst-cal-chip" style="background:${bg};color:${fg};"><span class="fst-cal-chip-txt">${escHtml(lbl)}</span>${val ? `<span class="fst-cal-chip-val">${escHtml(val)}</span>` : ''}</div>`;
                        }).join('');
                        if (list.length > maxChips) {
                            bodyHtml += `<div class="fst-cal-more">+${list.length - maxChips} 檔</div>`;
                        }
                    }
                }
            }

            cellsHtml += `<button type="button" class="fst-cal-cell${isOther ? ' is-other' : ''}${isToday ? ' is-today' : ''}${isSel ? ' is-selected' : ''}" data-date="${dStr}" title="${escHtml(titleLines.join('\n'))}">
                <div class="fst-cal-cell-top"><span class="fst-cal-num">${cd}</span>${topRightHtml}</div>
                <div class="fst-cal-body">${bodyHtml}</div>
            </button>`;
        }

        grid.innerHTML = cellsHtml;
        grid.querySelectorAll('.fst-cal-cell').forEach(cell => {
            cell.addEventListener('click', () => {
                const ds = cell.dataset.date;
                if (!ds) return;
                state.selectedDate = ds;
                const nextYm = ymOfDate(ds);
                if (nextYm !== state.calYm) {
                    state.calYm = nextYm;
                    if (state.wingMode === 'schedule') fetchGcalMonthIfNeeded(nextYm, false);
                }
                state.cfShowFullMonth = false;
                state.divShowFullMonth = false;
                // 依目前月曆模式自動同步右側分頁
                if (state.wingMode === 'cashflow') state.tab = 'cashflow';
                else if (state.wingMode === 'dividend') state.tab = 'dividend';
                else if (state.tab === 'cashflow' || state.tab === 'dividend') state.tab = 'all';
                saveState();
                renderAll();
            });
        });
    }

    /* ================= 8. 渲染右側便利貼主列表 ================= */
    function renderLeftSidebar() {
        const sel = state.selectedDate || todayStr();
        const tStr = todayStr();
        const p = sel.split('-').map(Number);
        const dt = new Date(p[0], p[1] - 1, p[2]);
        const lblEl = document.getElementById('fsTodoLeftLabel');
        const dayEl = document.getElementById('fsTodoLeftDay');
        const subEl = document.getElementById('fsTodoLeftSub');
        const calTxt = document.getElementById('fsTodoLeftCalText');

        if (lblEl) {
            if (state.tab === 'cashflow') lblEl.textContent = state.cfShowFullMonth ? `${p[1]}月消費` : '當日消費';
            else if (state.tab === 'dividend') lblEl.textContent = state.divShowFullMonth ? `${p[1]}月配息` : '當日配息';
            else lblEl.textContent = (sel === tStr) ? '今日行程' : `${p[0]}年`;
        }
        if (dayEl) dayEl.textContent = String(p[2]);
        if (subEl) subEl.textContent = `${WEEKDAYS[dt.getDay()]} · ${p[1]}月`;
        if (calTxt) calTxt.textContent = `${pad2(p[1])}/${pad2(p[2])}`;

        renderWeatherWidget();
    }

    function renderList() {
        const listEl = document.getElementById('fsTodoList');
        const subbar = document.getElementById('fsTodoSubbar');
        const footLink = document.getElementById('fsTodoFootLink');
        const limitSel = document.getElementById('fsTodoLimitSelect');
        if (!listEl) return;

        document.querySelectorAll('#fsTodoCard [data-tab]').forEach(btn => {
            btn.classList.toggle('is-active', btn.dataset.tab === state.tab);
        });
        if (limitSel) {
            limitSel.value = String(state.limit);
            limitSel.style.display = (state.tab === 'cashflow' || state.tab === 'dividend') ? 'none' : '';
        }

        const sel = state.selectedDate || todayStr();
        const ym = state.calYm || ymOfDate(sel);

        // --- 分頁 A：💳 消費（SYS_04 100% 對齊） ---
        if (state.tab === 'cashflow') {
            renderTimeline([]);
            const cfData = buildSys04MonthData(ym);
            let rows = state.cfShowFullMonth ? cfData.allItems : ((cfData.byDate[sel] && cfData.byDate[sel].items) || []);
            if (state.cfTypeFilter === 'expense') rows = rows.filter(r => r.isExpense);
            else if (state.cfTypeFilter === 'income') rows = rows.filter(r => !r.isExpense);

            const sumExp = rows.filter(r => r.isExpense && !r.isCrossBilling).reduce((s, r) => s + r.amount, 0);
            const sumInc = rows.filter(r => !r.isExpense && !r.isCrossBilling).reduce((s, r) => s + r.amount, 0);

            if (subbar) {
                subbar.style.display = 'flex';
                subbar.innerHTML = `
                    <div class="fst-subbar-meta">
                        <span>${state.cfShowFullMonth ? ym + ' 整月' : sel.slice(5).replace('-', '/')}</span>
                        <span style="color:#c93b37;">-$${fmtMoney(sumExp)}</span>
                        ${sumInc > 0 ? `<span style="color:#1e7a46;">+$${fmtMoney(sumInc)}</span>` : ''}
                    </div>
                    <div class="fst-subbar-actions">
                        <button type="button" class="fst-mini-chip ${state.cfTypeFilter === 'all' ? 'is-active' : ''}" data-cff="all">全</button>
                        <button type="button" class="fst-mini-chip ${state.cfTypeFilter === 'expense' ? 'is-active' : ''}" data-cff="expense">支</button>
                        <button type="button" class="fst-mini-chip ${state.cfTypeFilter === 'income' ? 'is-active' : ''}" data-cff="income">收</button>
                        <button type="button" class="fst-mini-chip ${state.cfShowFullMonth ? 'is-active' : ''}" id="fsBtnCfFullM">看整月</button>
                    </div>
                `;
                subbar.querySelectorAll('[data-cff]').forEach(b => {
                    b.addEventListener('click', () => { state.cfTypeFilter = b.dataset.cff; renderList(); });
                });
                const fmBtn = document.getElementById('fsBtnCfFullM');
                if (fmBtn) fmBtn.addEventListener('click', () => { state.cfShowFullMonth = !state.cfShowFullMonth; renderLeftSidebar(); renderList(); });
            }

            if (!rows.length) {
                listEl.innerHTML = `<div class="fst-empty">${state.cfShowFullMonth ? `${ym} 本帳本尚無消費紀錄` : `${sel.slice(5).replace('-', '/')} 無收支紀錄`}<br>可點左側月曆其他日期或切換「看整月」</div>`;
            } else {
                listEl.innerHTML = rows.slice(0, 120).map(r => {
                    const sign = r.isExpense ? '-' : '+';
                    const cls = r.isExpense ? 'is-exp' : 'is-inc';
                    const crossBadge = r.isCrossBilling ? `<span class="fst-badge-pill fst-badge-cross">💳 ${escHtml(r.billingLabel)}</span>` : '';
                    const payBadge = r.payment ? `<span>${escHtml(r.payment)}</span>` : '';
                    const ledgerBadge = r.ledgerName ? `<span>[${escHtml(r.ledgerName)}]</span>` : '';
                    const dateTxt = state.cfShowFullMonth ? `<span>${r.date.slice(5).replace('-', '/')}</span>` : '';
                    return `<div class="fst-item">
                        <div class="fst-item-main">
                            <div class="fst-item-title-row">
                                <span class="fst-item-title">${escHtml(r.item)}</span>
                                <span class="fst-item-amt ${cls}">${sign}$${fmtMoney(r.amount)}</span>
                            </div>
                            <div class="fst-item-meta">${dateTxt}<span>${escHtml(r.category)}</span>${payBadge}${ledgerBadge}${crossBadge}</div>
                        </div>
                    </div>`;
                }).join('');
            }

            if (footLink) {
                footLink.style.display = 'flex';
                footLink.innerHTML = `<span>${escHtml(cfData.activeLedgerLabel || 'SYS_04 帳本')} · 共 ${rows.length} 筆</span><button type="button" id="fsGoSys04Btn">↗ 前往 SYS_04 編輯</button>`;
                const goBtn = document.getElementById('fsGoSys04Btn');
                if (goBtn) goBtn.addEventListener('click', () => {
                    if (typeof openHubModuleWorkspace === 'function') openHubModuleWorkspace('sys04');
                    else if (typeof launchModule === 'function') launchModule('sys04');
                });
            }
            return;
        }

        // --- 分頁 B：💎 配息（SYS_07 ＋ 全市場配息資料庫） ---
        if (state.tab === 'dividend') {
            renderTimeline([]);
            const divData = buildDividendMonthData(ym);
            const rows = state.divShowFullMonth ? divData.allItems : (divData.byDate[sel] || []);

            if (subbar) {
                subbar.style.display = 'flex';
                subbar.innerHTML = `
                    <div class="fst-subbar-meta">
                        <span>${state.divShowFullMonth ? ym + ' 整月' : sel.slice(5).replace('-', '/')}</span>
                        <span>${rows.length} 筆</span>
                    </div>
                    <div class="fst-subbar-actions">
                        <button type="button" class="fst-mini-chip ${state.divScope === 'held' ? 'is-active' : ''}" data-ds="held">持股</button>
                        <button type="button" class="fst-mini-chip ${state.divScope === 'all' ? 'is-active' : ''}" data-ds="all">全部ETF</button>
                        <button type="button" class="fst-mini-chip ${state.divShowFullMonth ? 'is-active' : ''}" id="fsBtnDivFullM">看整月</button>
                    </div>
                `;
                subbar.querySelectorAll('[data-ds]').forEach(b => {
                    b.addEventListener('click', () => { state.divScope = b.dataset.ds; saveState(); renderAll(); });
                });
                const fmBtn = document.getElementById('fsBtnDivFullM');
                if (fmBtn) fmBtn.addEventListener('click', () => { state.divShowFullMonth = !state.divShowFullMonth; renderLeftSidebar(); renderList(); });
            }

            if (!rows.length) {
                listEl.innerHTML = `<div class="fst-empty">${divData.loading ? '正在載入配息資料庫…' : (state.divShowFullMonth ? `${ym} 暫無配息紀錄` : `${sel.slice(5).replace('-', '/')} 無除息／發放事件`)}<br>可點「看整月」或切換「全部ETF」查看全市場資料庫</div>`;
            } else {
                listEl.innerHTML = rows.slice(0, 120).map(ev => {
                    const isEx = ev.type === 'ex';
                    const typeBadge = isEx
                        ? `<span class="fst-badge-pill fst-badge-ex">除息日</span>`
                        : `<span class="fst-badge-pill fst-badge-pay">發放日</span>`;
                    const heldBadge = (state.divScope === 'all' && ev.isHeld) ? `<span class="fst-badge-pill fst-badge-held">持股</span>` : '';
                    const amtHtml = ev.total > 0
                        ? `<span class="fst-item-amt is-inc">+$${fmtMoney(ev.total)}</span>`
                        : (ev.div > 0 ? `<span class="fst-item-amt" style="color:var(--fst-sub);">${fmtStickyDivAmt(ev.div)}/股</span>` : '');
                    const metaParts = [];
                    if (state.divShowFullMonth) metaParts.push(`<span>${ev.date.slice(5).replace('-', '/')}</span>`);
                    if (ev.div > 0) metaParts.push(`<span>每股 ${fmtStickyDivAmt(ev.div)}</span>`);
                    if (ev.shares > 0) metaParts.push(`<span>${ev.shares.toLocaleString()} 股${ev.isActual ? ' (實領)' : ' (預估)'}</span>`);
                    if (ev.otherDate) metaParts.push(`<span>${isEx ? '發放 ' : '除息 '}${ev.otherDate.slice(5).replace('-', '/')}</span>`);
                    return `<div class="fst-item">
                        <div class="fst-item-main">
                            <div class="fst-item-title-row">
                                <span class="fst-item-title">${typeBadge} ${escHtml(ev.code)} ${escHtml(ev.name)} ${heldBadge}</span>
                                ${amtHtml}
                            </div>
                            <div class="fst-item-meta">${metaParts.join('')}</div>
                        </div>
                    </div>`;
                }).join('');
            }

            if (footLink) {
                footLink.style.display = 'flex';
                footLink.innerHTML = `<span>${state.divScope === 'held' ? '目前持股配息' : '全市場配息資料庫'}</span><button type="button" id="fsGoSys07Btn">↗ 前往 SYS_07</button>`;
                const goBtn = document.getElementById('fsGoSys07Btn');
                if (goBtn) goBtn.addEventListener('click', () => {
                    if (typeof openHubModuleWorkspace === 'function') openHubModuleWorkspace('sys07');
                    else if (typeof launchModule === 'function') launchModule('sys07');
                });
            }
            return;
        }

        // --- 分頁 C：全部 / 待辦 / 日曆 ---
        if (subbar) subbar.style.display = 'none';
        if (footLink) footLink.style.display = 'none';

        const allItems = getCombinedScheduleItems();
        const dayItems = allItems.filter(it => it.date === sel);
        renderTimeline(dayItems);

        let filtered = allItems;
        if (state.tab === 'todo') filtered = filtered.filter(it => it.source === 'todo');
        else if (state.tab === 'cal') filtered = filtered.filter(it => it.source === 'gcal');

        // 若已展開月曆並選了某天，優先聚焦該天；若該天沒項目且選的是今天，則顯示今天及未來近期行程
        const tStr = todayStr();
        if (state.wingOpen || sel !== tStr) {
            filtered = filtered.filter(it => it.date === sel);
        } else {
            filtered = filtered.filter(it => !it.date || it.date >= tStr || !it.done);
        }

        const totalMatched = filtered.length;
        const limit = Number(state.limit) || 0;
        const visible = limit > 0 ? filtered.slice(0, limit) : filtered;

        if (!visible.length) {
            listEl.innerHTML = `<div class="fst-empty">${sel.slice(5).replace('-', '/')} 尚無待辦或日曆行程<br>點左下角「＋」可快速新增</div>`;
            return;
        }

        listEl.innerHTML = visible.map(it => {
            const hlCls = (it.hl && it.hl !== 'none') ? ` fst-hl-${it.hl}` : '';
            const activeNow = isItemActiveNow(it);
            const timeLabel = (() => {
                const dPrefix = (it.date === tStr) ? '今天' : (it.date ? it.date.slice(5).replace('-', '/') : '');
                if (it.allDay || !it.time) return dPrefix ? `${dPrefix} 全天` : '全天';
                return `${dPrefix} ${it.time}${it.endTime ? '–' + it.endTime : ''}`.trim();
            })();
            const leftIcon = it.source === 'gcal'
                ? `<span class="fst-cal-icon" title="${escHtml(it.calendarName)}">📅</span>`
                : `<button type="button" class="fst-check${it.done ? ' is-checked' : ''}" data-act="toggle" data-id="${escHtml(it.id)}">${it.done ? '✓' : ''}</button>`;
            const nowBadge = activeNow ? `<span class="fst-now-pill">● 進行中</span>` : '';
            const subTxt = it.source === 'gcal'
                ? `${nowBadge}<span>${escHtml(it.calendarName || 'Google 行事曆')}</span>${it.location ? `<span>· ${escHtml(it.location)}</span>` : ''}`
                : `${nowBadge}`;
            const delBtn = `<button type="button" class="fst-item-del" data-act="del" data-id="${escHtml(it.id)}" data-src="${it.source}" title="刪除">✕</button>`;
            return `<div class="fst-item${it.done ? ' is-done' : ''}${activeNow ? ' is-now-active' : ''}" data-item-id="${escHtml(it.id)}">
                ${leftIcon}
                <div class="fst-item-main" data-act="edit" data-id="${escHtml(it.id)}" data-src="${it.source}">
                    <div class="fst-item-title-row">
                        <span class="fst-item-title${hlCls}">${escHtml(it.title)}</span>
                        <span class="fst-item-time">${escHtml(timeLabel)}</span>
                    </div>
                    ${subTxt ? `<div class="fst-item-meta">${subTxt}</div>` : ''}
                </div>
                ${delBtn}
            </div>`;
        }).join('') + (limit > 0 && totalMatched > limit ? `<div class="fst-empty" style="padding:6px;">還有 ${totalMatched - limit} 筆，可在右上切換「顯示全部」</div>` : '');

        listEl.querySelectorAll('[data-act="toggle"]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const t = state.todos.find(x => x.id === btn.dataset.id);
                if (t) { t.done = !t.done; saveState(); renderAll(); }
            });
        });
        listEl.querySelectorAll('[data-act="edit"]').forEach(el => {
            el.addEventListener('click', () => {
                const it = visible.find(x => x.id === el.dataset.id);
                if (it) openForm(it);
            });
        });
        listEl.querySelectorAll('[data-act="del"]').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const it = visible.find(x => x.id === btn.dataset.id);
                if (!it) return;
                if (it.source === 'todo') {
                    state.todos = state.todos.filter(x => x.id !== it.id);
                    saveState();
                    renderAll();
                } else {
                    await deleteGcalEvent(it);
                }
            });
        });
    }

    function renderAll() {
        updatePillBadge();
        if (!state.open) return;
        renderLeftSidebar();
        renderList();
        if (state.wingOpen) renderCalWing();
    }

    /* ================= 9. 新增 / 編輯 / 刪除與 GAS 同步 ================= */
    function setFormHl(hl) {
        formHl = HL_COLORS.includes(hl) ? hl : 'none';
        document.querySelectorAll('#fsTodoHlPicker .fst-hl-dot').forEach(b => {
            b.classList.toggle('is-active', b.dataset.hl === formHl);
        });
    }

    function openForm(item) {
        const form = document.getElementById('fsTodoForm');
        const titleEl = document.getElementById('fsTodoInpTitle');
        const dateEl = document.getElementById('fsTodoInpDate');
        const timeEl = document.getElementById('fsTodoInpTime');
        const endEl = document.getElementById('fsTodoInpEndTime');
        const syncChk = document.getElementById('fsTodoInpSyncGcal');
        const syncWrap = document.getElementById('fsTodoSyncGcalWrap');
        const delBtn = document.getElementById('fsTodoBtnFormDel');
        if (!form) return;

        const cfg = loadGcalCfg();
        const hasGas = !!(cfg && cfg.gasUrl);

        if (!item) {
            editingId = null;
            editingGcal = null;
            titleEl.value = '';
            dateEl.value = state.selectedDate || todayStr();
            timeEl.value = '';
            endEl.value = '';
            setFormHl('none');
            if (syncWrap) syncWrap.style.display = hasGas ? 'inline-flex' : 'none';
            if (syncChk) { syncChk.checked = false; syncChk.disabled = false; }
            if (delBtn) delBtn.style.display = 'none';
        } else if (item.source === 'gcal') {
            editingId = null;
            editingGcal = item;
            titleEl.value = item.title || '';
            dateEl.value = item.date || todayStr();
            timeEl.value = item.allDay ? '' : (item.time || '');
            endEl.value = item.allDay ? '' : (item.endTime || '');
            setFormHl('blue');
            if (syncWrap) syncWrap.style.display = 'inline-flex';
            if (syncChk) { syncChk.checked = true; syncChk.disabled = true; }
            if (delBtn) { delBtn.style.display = hasGas ? 'inline-flex' : 'none'; delBtn.textContent = '刪除並同步'; }
        } else {
            editingId = item.id;
            editingGcal = null;
            titleEl.value = item.title || '';
            dateEl.value = item.date || todayStr();
            timeEl.value = item.allDay ? '' : (item.time || '');
            endEl.value = item.allDay ? '' : (item.endTime || '');
            setFormHl(item.hl || 'none');
            if (syncWrap) syncWrap.style.display = hasGas ? 'inline-flex' : 'none';
            if (syncChk) { syncChk.checked = false; syncChk.disabled = false; }
            if (delBtn) { delBtn.style.display = 'inline-flex'; delBtn.textContent = '刪除'; }
        }

        form.classList.add('is-open');
        setTimeout(() => titleEl.focus(), 30);
    }

    function closeForm() {
        const form = document.getElementById('fsTodoForm');
        if (form) form.classList.remove('is-open');
        editingId = null;
        editingGcal = null;
    }

    async function syncUpsertGcal(payload) {
        const cfg = loadGcalCfg();
        const url = String(cfg.gasUrl || '').trim();
        if (!url) return { ok: false, error: '尚未設定個人行事曆 GAS' };
        const sep = url.indexOf('?') === -1 ? '?' : '&';
        const qs = new URLSearchParams({
            action: 'gcal_upsert',
            title: payload.title,
            date: payload.date,
            origDate: payload.origDate || payload.date,
            time: payload.time || '',
            duration: String(payload.duration || 60),
            calName: payload.calName || 'To Do List',
            eventId: payload.eventId || ''
        });
        if (cfg.secretKey) qs.set('key', cfg.secretKey);
        const res = await fetch(`${url}${sep}${qs.toString()}&_t=${Date.now()}`, { cache: 'no-store' });
        return await res.json();
    }

    async function deleteGcalEvent(item) {
        const cfg = loadGcalCfg();
        const url = String(cfg.gasUrl || '').trim();
        if (!url) { alert('尚未在「行事曆連結」設定個人 GAS 網址，無法同步刪除。'); return; }
        if (!confirm(`確定要從 Google 日曆刪除「${item.title}」嗎？`)) return;
        const syncEl = document.getElementById('fsTodoSyncText');
        if (syncEl) syncEl.textContent = '刪除同步中…';
        try {
            const sep = url.indexOf('?') === -1 ? '?' : '&';
            const qs = new URLSearchParams({
                action: 'gcal_delete',
                eventId: item.gcalId || '',
                calName: item.calendarName || '',
                date: item.date || '',
                title: item.title || ''
            });
            if (cfg.secretKey) qs.set('key', cfg.secretKey);
            const res = await fetch(`${url}${sep}${qs.toString()}&_t=${Date.now()}`, { cache: 'no-store' });
            const data = await res.json();
            if (data && data.ok && data.deleted) {
                if (syncEl) syncEl.textContent = '已刪除 ✓';
                delete gcalMonthCache[ymOfDate(item.date)];
                if (window.HeroTickerEngine && typeof window.HeroTickerEngine.syncGoogleCalendar === 'function') {
                    await window.HeroTickerEngine.syncGoogleCalendar(false);
                }
                if (state.wingOpen) await fetchGcalMonthIfNeeded(state.calYm, true);
                closeForm();
                renderAll();
            } else {
                if (syncEl) syncEl.textContent = (data && data.error) ? data.error : '未找到對應行程';
                alert((data && data.error) ? data.error : 'GAS 未在 Google 日曆找到此行程（可能為唯讀或已刪除）。');
            }
        } catch (_) {
            if (syncEl) syncEl.textContent = '刪除失敗';
        }
    }

    async function saveForm() {
        const title = document.getElementById('fsTodoInpTitle').value.trim();
        const date = document.getElementById('fsTodoInpDate').value || todayStr();
        const time = document.getElementById('fsTodoInpTime').value || '';
        const endTime = document.getElementById('fsTodoInpEndTime').value || '';
        const syncGcal = !!document.getElementById('fsTodoInpSyncGcal').checked;
        if (!title) { document.getElementById('fsTodoInpTitle').focus(); return; }

        let dur = 60;
        if (time && endTime) {
            const sM = hhmmToMin(time), eM = hhmmToMin(endTime);
            if (sM !== null && eM !== null && eM > sM) dur = Math.min(720, Math.max(15, eM - sM));
        }

        const syncEl = document.getElementById('fsTodoSyncText');
        if (editingGcal || syncGcal) {
            if (syncEl) syncEl.textContent = '寫入 Google 日曆…';
            try {
                const res = await syncUpsertGcal({
                    title,
                    date,
                    origDate: editingGcal ? editingGcal.date : date,
                    time,
                    duration: dur,
                    calName: editingGcal ? editingGcal.calendarName : 'To Do List',
                    eventId: editingGcal ? editingGcal.gcalId : ''
                });
                if (res && res.ok) {
                    if (syncEl) syncEl.textContent = '已同步 ✓';
                    delete gcalMonthCache[ymOfDate(date)];
                    if (editingGcal) delete gcalMonthCache[ymOfDate(editingGcal.date)];
                    if (window.HeroTickerEngine && typeof window.HeroTickerEngine.syncGoogleCalendar === 'function') {
                        await window.HeroTickerEngine.syncGoogleCalendar(false);
                    }
                    if (state.wingOpen) await fetchGcalMonthIfNeeded(state.calYm, true);
                } else {
                    alert((res && res.error) ? res.error : '同步 Google 日曆失敗');
                }
            } catch (_) {
                alert('連線 GAS 失敗，請確認網路與設定。');
            }
            closeForm();
            renderAll();
            return;
        }

        if (editingId) {
            const t = state.todos.find(x => x.id === editingId);
            if (t) {
                t.title = title; t.date = date; t.time = time; t.endTime = endTime;
                t.allDay = !time; t.hl = formHl;
            }
        } else {
            state.todos.push({
                id: 'td_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                title, date, time, endTime, allDay: !time, hl: formHl, done: false
            });
        }
        saveState();
        closeForm();
        renderAll();
    }

    /* ================= 10. 拖曳移動與自由縮放（60fps rAF + iframe 保護） ================= */
    function setIframesPointerEvents(val) {
        document.querySelectorAll('iframe').forEach(f => { f.style.pointerEvents = val; });
    }

    function bindDrag(handleEl, mode) {
        if (!handleEl) return;
        let dragging = false, moved = false, startX = 0, startY = 0, baseX = 0, baseY = 0, rafId = 0, nextX = 0, nextY = 0;

        handleEl.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            if (mode !== 'pill' && e.target.closest('button, input, select')) return;
            dragging = true;
            moved = false;
            startX = e.clientX;
            startY = e.clientY;
            baseX = (mode === 'pill') ? (state.pillX || 0) : (state.cardX || 0);
            baseY = (mode === 'pill') ? (state.pillY || 0) : (state.cardY || 0);
            handleEl.setPointerCapture(e.pointerId);
            setIframesPointerEvents('none');
        });

        handleEl.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
            if (!moved) return;
            nextX = baseX + dx;
            nextY = baseY + dy;
            if (!rafId) {
                rafId = requestAnimationFrame(() => {
                    rafId = 0;
                    if (mode === 'pill') { state.pillX = nextX; state.pillY = nextY; }
                    else { state.cardX = nextX; state.cardY = nextY; }
                    applyPositions();
                });
            }
        });

        const endDrag = (e) => {
            if (!dragging) return;
            dragging = false;
            setIframesPointerEvents('');
            try { handleEl.releasePointerCapture(e.pointerId); } catch (_) {}
            if (moved) {
                syncAnchorsFromCurrent();
                saveState();
            } else if (mode === 'pill') {
                setOpen(true);
            }
        };
        handleEl.addEventListener('pointerup', endDrag);
        handleEl.addEventListener('pointercancel', endDrag);
    }

    function bindResizeHandle(el, axes) {
        if (!el) return;
        let resizing = false, startX = 0, startY = 0, baseW = 360, baseH = 520, baseCardX = 0, baseCardY = 0, rafId = 0;

        el.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            e.preventDefault();
            e.stopPropagation();
            resizing = true;
            startX = e.clientX;
            startY = e.clientY;
            baseW = (axes === 'card_tl') ? (state.cardW || 448) : (state.calW || 360);
            baseH = state.dockH || 520;
            baseCardX = state.cardX || 0;
            baseCardY = state.cardY || 0;
            el.setPointerCapture(e.pointerId);
            setIframesPointerEvents('none');
        });

        el.addEventListener('pointermove', (e) => {
            if (!resizing) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!rafId) {
                rafId = requestAnimationFrame(() => {
                    rafId = 0;
                    const maxDockH = Math.max(420, Math.min(840, window.innerHeight - 28));
                    if (axes === 'card_tl') {
                        const wingOpen = !document.getElementById('fsTodoCalWing')?.classList.contains('is-hidden');
                        const wingOffset = wingOpen ? ((state.calW || 360) + 10) : 0;
                        const maxCardW = Math.max(380, Math.min(780, window.innerWidth - wingOffset - 28));
                        const newCW = Math.max(380, Math.min(maxCardW, baseW - dx));
                        const actualDeltaCW = newCW - baseW;
                        state.cardW = Math.round(newCW);
                        state.cardX = Math.max(8, Math.round(baseCardX - actualDeltaCW));
                        const newH = Math.max(420, Math.min(maxDockH, baseH - dy));
                        const actualDeltaH = newH - baseH;
                        state.dockH = Math.round(newH);
                        state.cardY = Math.max(8, Math.round(baseCardY - actualDeltaH));
                    } else {
                        const effCardW = Number(state.cardW) || 448;
                        const maxCalW = Math.max(280, Math.min(1080, window.innerWidth - effCardW - 32));
                        const isWingRight = document.getElementById('fsTodoDock')?.classList.contains('is-wing-right');
                        if (axes.includes('l') && !isWingRight) {
                            const newW = Math.max(280, Math.min(maxCalW, baseW - dx));
                            const actualDeltaW = newW - baseW;
                            state.calW = Math.round(newW);
                            state.cardX = Math.max(8, Math.round(baseCardX - actualDeltaW));
                        } else if (axes.includes('r') || (axes.includes('l') && isWingRight)) {
                            state.calW = Math.round(Math.max(280, Math.min(maxCalW, baseW + dx)));
                        }
                        if (axes.includes('t')) {
                            const newH = Math.max(420, Math.min(maxDockH, baseH - dy));
                            const actualDeltaH = newH - baseH;
                            state.dockH = Math.round(newH);
                            state.cardY = Math.max(8, Math.round(baseCardY - actualDeltaH));
                        }
                    }
                    applyThemeAndSize();
                    applyPositions();
                });
            }
        });

        const endResize = (e) => {
            if (!resizing) return;
            resizing = false;
            setIframesPointerEvents('');
            try { el.releasePointerCapture(e.pointerId); } catch (_) {}
            saveState();
            renderCalWing();
        };
        el.addEventListener('pointerup', endResize);
        el.addEventListener('pointercancel', endResize);
    }

    function applySizePreset(preset) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const maxCalW = Math.max(280, Math.min(1080, vw - 448 - 32));
        const maxDockH = Math.max(420, Math.min(840, vh - 28));
        const prevW = state.calW || 360;
        const prevH = state.dockH || 520;
        let targetW = 340, targetH = 490;
        if (preset === 'normal') { targetW = Math.min(540, maxCalW); targetH = Math.min(580, maxDockH); }
        else if (preset === 'rich') { targetW = Math.min(880, maxCalW); targetH = Math.min(720, maxDockH); }
        else { targetW = Math.min(340, maxCalW); targetH = Math.min(480, maxDockH); }

        state.calW = Math.round(targetW);
        state.dockH = Math.round(targetH);
        if (state.cardX !== null) {
            state.cardX = Math.max(8, Math.round(state.cardX - (state.calW - prevW)));
        }
        if (state.cardY !== null) {
            state.cardY = Math.max(8, Math.round(state.cardY - (state.dockH - prevH)));
        }
        saveState();
        applyThemeAndSize();
        applyPositions();
        renderCalWing();
    }

    /* ================= 10.5 八大迷你工具箱引擎 ================= */
    const FX_CACHE_KEY = 'FLOWSYSTEM_FX_CACHE_V1';
    const FX_ALERTS_KEY = 'FLOWSYSTEM_FX_ALERTS_V1';
    const FX_CURRENCIES = [
        { code: 'USD', name: '美元', flag: '🇺🇸', dec: 2 },
        { code: 'JPY', name: '日圓', flag: '🇯🇵', dec: 4 },
        { code: 'EUR', name: '歐元', flag: '🇪🇺', dec: 2 },
        { code: 'HKD', name: '港幣', flag: '🇭🇰', dec: 3 },
        { code: 'KRW', name: '韓元', flag: '🇰🇷', dec: 4 },
        { code: 'AUD', name: '澳幣', flag: '🇦🇺', dec: 2 }
    ];
    const ALL_TOOLS = [
        { id: 'pnl',      label: '📊 損益' },
        { id: 'yield',    label: '📈 殖利率' },
        { id: 'fx',       label: '💱 匯率' },
        { id: 'compound', label: '🏦 複利' },
        { id: 'calc',     label: '🧮 計算機' },
        { id: 'timer',    label: '⏱️ 專注' },
        { id: 'be',       label: '🎯 兩平階梯' },
        { id: 'goal',     label: '🎯 目標' }
    ];

    let activeTool = null; // 右側主卡 8 項隨手工具：null | 'pnl' | 'yield' | 'fx' | 'compound' | 'calc' | 'timer' | 'be' | 'goal'
    let toolDrawerOpen = false;
    const EDU_PINS_KEY = 'FLOWSYSTEM_EDU_PINS_V1';
    let activeEdu = 'edu_pledge';
    let activeEduCat = 'invest'; // 'all' | 'fav' | 'invest' | 'quant' | 'retire' | 'life'
    let eduViewMode = 'lesson'; // 'library' | 'lesson'
    let eduSearchQuery = '';
    let eduPins = ['edu_pledge', 'edu_divest', 'edu_etf', 'edu_mc', 'edu_tax'];
    try {
        const savedPins = JSON.parse(localStorage.getItem(EDU_PINS_KEY) || 'null');
        if (Array.isArray(savedPins) && savedPins.length) eduPins = savedPins;
    } catch (_) {}
    function saveEduPins() {
        try {
            const raw = JSON.stringify(eduPins);
            localStorage.setItem(EDU_PINS_KEY, raw);
            if (window.AppStorage && typeof window.AppStorage.setItem === 'function') {
                Promise.resolve(window.AppStorage.setItem(EDU_PINS_KEY, raw)).catch(() => {});
            }
        } catch (_) {}
    }

    let activeEduLvl = 'all'; // 'all' | 'basic' | 'mid' | 'adv' | 'master'
    let eduDrawerExpanded = true;
    const EDU_LVL_META = {
        basic:  { cls: 'fst-lvl-basic',  text: '基礎算式', short: '基礎' },
        mid:    { cls: 'fst-lvl-mid',    text: '進階算式', short: '進階' },
        adv:    { cls: 'fst-lvl-adv',    text: '高階算式', short: '高階' },
        master: { cls: 'fst-lvl-master', text: '大師算式', short: '大師' }
    };

    const EDU_CATALOG = [
        // 🟢 基礎算式 (21)：日常收支、薪資帳務、保險房貸與投資入門
        { id: 'edu_health',    lvl: 'basic',  cat: 'life',   label: '⚖️ 財務體檢與72法則', sys: 'SYS_04/06', title: '⚖️ 財務體檢與 72 法則（SYS_04／06／10）', desc: '儲蓄率、緊急預備金、負債比健檢與 72 法則翻倍年數', kw: '體檢 儲蓄率 預備金 負債比 72法則 翻倍' },
        { id: 'edu_salary',    lvl: 'basic',  cat: 'life',   label: '💼 薪資結構', sys: '職場收入',   title: '💼 薪資結構（實領／時薪／年終）', desc: '實領月薪與真實時薪拆解、年終超過 88,501 預扣 5%', kw: '薪資 月薪 時薪 年終 扣繳 88501' },
        { id: 'edu_nhi',       lvl: 'basic',  cat: 'life',   label: '🧾 勞健保自付額', sys: 'SYS_02/04', title: '🧾 勞健保自付額分攤速算（SYS_02／04）', desc: '依投保薪資與眷屬數，拆解薪資單勞保 20% 與健保 30% 扣款', kw: '勞保 健保 自付額 投保薪資 眷屬 薪資單 sys02 sys04' },
        { id: 'edu_debt',      lvl: 'basic',  cat: 'life',   label: '💳 債務陷阱', sys: '生活消費',   title: '💳 債務陷阱（分期／循環／APR）', desc: '0 利率分期 vs 現金折價、15% 循環息、開辦費真實 APR', kw: '債務 分期 0利率 循環息 apr 信貸 開辦費' },
        { id: 'edu_bill',      lvl: 'basic',  cat: 'life',   label: '📅 跨期帳單日', sys: 'SYS_04',    title: '📅 跨期帳單日（SYS_04）', desc: '結帳日 vs 繳款日，為何月底刷卡會算進下個月帳單', kw: '跨期 帳單日 結帳日 繳款日 信用卡 流水帳 sys04' },
        { id: 'edu_cccap',     lvl: 'basic',  cat: 'life',   label: '💳 回饋上限盲區', sys: 'SYS_04',    title: '💳 信用卡回饋上限與溢刷盲區（SYS_04）', desc: '算出高回饋神卡每月天花板刷卡額與刷爆後的實質平均回饋率', kw: '信用卡 回饋 上限 溢刷 天花板 刷卡 神卡 sys04' },
        { id: 'edu_nospend',   lvl: 'basic',  cat: 'life',   label: '🚫 無消費節奏', sys: 'SYS_04',    title: '🚫 無消費天數與預算節奏（SYS_04）', desc: '比對本月已過天數與預算使用率，推算還需幾天無消費穩住結餘', kw: '無消費 nospend 預算 節奏 燃燒速度 記帳 sys04' },
        { id: 'edu_cdsplit',   lvl: 'basic',  cat: 'life',   label: '🏦 定存拆單技巧', sys: '理財基礎',   title: '🏦 定存拆單技巧與解約利息打折', desc: '對比單筆大定存 vs 多筆拆單定存，急用解約利息打 8 折差距', kw: '定存 拆單 解約 8折 緊急預備金 利息 單利 複利' },
        { id: 'edu_time',      lvl: 'basic',  cat: 'life',   label: '⏰ 時間成本', sys: '複利思維',   title: '⏰ 時間成本（早開始／拿鐵因子）', desc: '早 10 年 vs 晚 10 年複利差距、每日小花費滾雪球', kw: '時間 複利 早開始 拿鐵 咖啡' },
        { id: 'edu_realpv',    lvl: 'basic',  cat: 'retire', label: '💸 實質購買力', sys: 'SYS_01/10', title: '💸 未來資產實質購買力折現（SYS_01／10／16）', desc: '名目終值扣除通膨折現，看清 20 年後相當於今天多少錢', kw: '購買力 折現 名目 實質 通膨 終值 sys01 sys10 sys16' },
        { id: 'edu_pension',   lvl: 'basic',  cat: 'retire', label: '👴 勞保勞退入門', sys: 'SYS_02/03', title: '👴 勞保勞退入門（SYS_02／03）', desc: '勞保 A/B 式與提前延後回本年齡、勞退 6% 自提省稅', kw: '勞保 勞退 退休金 年金 自提 6% 展延' },
        { id: 'edu_stditem',   lvl: 'basic',  cat: 'retire', label: '⚖️ 標準vs列舉', sys: 'SYS_05',    title: '⚖️ 綜所稅標準 vs 列舉扣除門檻（SYS_05）', desc: '房貸息＋捐贈＋醫藥費一秒判定該選標準還是列舉扣除', kw: '標準扣除 列舉扣除 房貸利息 醫藥費 排富 1.5倍 扶養 sys05' },
        { id: 'edu_estate',    lvl: 'basic',  cat: 'retire', label: '📜 遺產贈與門檻', sys: '傳承基礎',   title: '📜 遺產贈與（傳承門檻）', desc: '每年 244 萬免稅贈與與遺產稅基本免稅扣除門檻', kw: '遺產 贈與 244 1333 傳承 免稅' },
        { id: 'edu_housing',   lvl: 'basic',  cat: 'life',   label: '🏠 買房租房', sys: 'SYS_14',    title: '🏠 買房租房（SYS_14）', desc: '房貸寬限期月付跳增、租金投報比、買房隱藏現金成本', kw: '買房 租房 房貸 寬限期 租金 投報 頭期款' },
        { id: 'edu_amort',     lvl: 'basic',  cat: 'life',   label: '🏠 本息vs本金', sys: 'SYS_14/16', title: '🏠 房貸本息平均 vs 本金平均攤還（SYS_14／16）', desc: '每月固定月付 vs 遞減月付，直接算出總利息省多少', kw: '房貸 本息平均 本金平均 攤還 利息 月付 sys14 sys16' },
        { id: 'edu_insrate',   lvl: 'basic',  cat: 'life',   label: '🏥 定期vs終身險', sys: 'SYS_15',    title: '🏥 定期險 vs 終身險費率（SYS_15）', desc: '定期自然費率 vs 終身平準費率 30 年總繳與資金效率', kw: '定期險 終身險 保費 自然費率 平準費率 保險 sys15' },
        { id: 'edu_etf',       lvl: 'basic',  cat: 'invest', label: '🔍 ETF挑選入門', sys: 'SYS_07/08', title: '🔍 ETF 挑選（SYS_07／08）', desc: '內扣費用 20 年吃掉多少、市價折溢價風險', kw: 'etf 內扣 費用 經理費 折價 溢價 淨值' },
        { id: 'edu_pepb',      lvl: 'basic',  cat: 'invest', label: '🏷️ PE/PB估值', sys: 'SYS_07',    title: '🏷️ 本益比 PE 與股價淨值比 PB（SYS_07）', desc: '股價÷EPS 算幾年回本、股價÷淨值看買在帳面價幾倍', kw: 'pe pb 本益比 股價淨值比 eps 淨值 估值 便宜 昂貴 sys07' },
        { id: 'pnl',           lvl: 'basic',  cat: 'invest', label: '📊 損益與攤平', sys: '交易基礎',   title: '📊 買賣損益與加碼攤平（台股／ETF）', desc: '精算手續費折數與證交稅淨損益，及低檔加碼攤平新均價', kw: '損益 買賣 手續費 證交稅 攤平 加碼 均價 成本' },
        { id: 'yield',         lvl: 'basic',  cat: 'invest', label: '📈 現金殖利率', sys: 'SYS_07/08', title: '📈 現金殖利率速算（SYS_07／08）', desc: '依單次配息、配息頻率與張數，秒算年化殖利率與月均領息', kw: '殖利率 配息 月均 股息 現金流 季配 月配' },
        { id: 'compound',      lvl: 'basic',  cat: 'invest', label: '🏦 定期複利試算', sys: 'SYS_06/12', title: '🏦 定期定額複利終值試算（SYS_06／12）', desc: '起始本金加上每月固定投入，對比投入成本與複利雪球獲利', kw: '複利 終值 定期定額 本金 滾雪球 投資' },

        // 🔵 進階算式 (23)：實戰現金流、存股策略、基礎報稅與質押／房貸實務
        { id: 'edu_levrun',    lvl: 'mid',    cat: 'life',   label: '🛡️ 槓桿與存活', sys: 'SYS_04',    title: '🛡️ 淨值槓桿率與資產存活年數（SYS_04）', desc: 'SYS_04 風控標準：總負債÷淨資產與純資產能撐幾年', kw: '槓桿率 淨值 負債 存活年數 風控 六大指標 sys04' },
        { id: 'edu_life5',     lvl: 'mid',    cat: 'life',   label: '🧭 生活失衡指數', sys: 'SYS_01',    title: '🧭 生活型態軌跡與失衡指數（SYS_01）', desc: '工作/健康/財務/關係/成長五維評分，算出生活均衡度標準差', kw: '生活型態 軌跡 失衡指數 雷達圖 均衡 標準差 sys01' },
        { id: 'edu_ltv',       lvl: 'mid',    cat: 'life',   label: '🏠 房貸LTV與收支比', sys: 'SYS_14',  title: '🏠 房貸成數 LTV 與負債收支比警戒線（SYS_14）', desc: '檢驗房貸成數 LTV、月付佔收入比（33% 安全線）與淨權益緩衝', kw: 'ltv 貸款成數 收支比 房貸 負擔比 33% 警戒線 不動產 sys14' },
        { id: 'edu_ins6',      lvl: 'mid',    cat: 'life',   label: '🛡️ 保險金字塔與缺口', sys: 'SYS_15', title: '🛡️ 保險金字塔與六大保障缺口（單項封頂）（SYS_15）', desc: '先保大風險再保小風險，拆解六大保障缺口與單項封頂 100% 算法', kw: '保險 金字塔 保障缺口 六大保障 覆蓋率 封頂 壽險 實支實付 癌症 失能 長照 sys15' },
        { id: 'edu_e2ee',      lvl: 'mid',    cat: 'life',   label: '🔐 E2EE雲端零信任', sys: '雲端同步', title: '🔐 E2EE 端對端加密與 drive.file 零信任（雲端同步）', desc: '拆解 AES-GCM-256 密碼強度與為何開發者完全看不到雲端備份', kw: 'e2ee 加密 aes gcm pbkdf2 google drive 雲端 同步 零信任 隱私' },
        { id: 'edu_ratehk',    lvl: 'mid',    cat: 'life',   label: '📈 央行升息測試', sys: 'SYS_14',    title: '📈 央行升息房貸壓力測試（SYS_14）', desc: '每升半碼 (+0.125%) 房貸月付跳增與 30 年多繳總息', kw: '升息 半碼 一碼 房貸 壓力測試 央行 利率 sys14' },
        { id: 'edu_snowball',  lvl: 'mid',    cat: 'life',   label: '❄️ 雪球vs雪崩', sys: 'SYS_06/17',  title: '❄️ 還債策略：雪球法 vs 雪崩法（SYS_06／17）', desc: '對比先還最小筆（心理成就）vs 先還最高利率（省最多利息）', kw: '還債 雪球法 雪崩法 信貸 債務 利息 減債 sys06 sys17' },
        { id: 'edu_housetax',  lvl: 'mid',    cat: 'life',   label: '🏛️ 房地合一稅', sys: 'SYS_14',     title: '🏛️ 房地合一稅 2.0 與重購退稅（SYS_14）', desc: '對照 45%/35%/20%/15% 持有年限階梯與自住 6 年 400 萬免稅', kw: '房地合一 賣房 稅率 重購退稅 400萬 自住 6年 sys14' },
        { id: 'edu_etfpay',    lvl: 'mid',    cat: 'invest', label: '🏠 還房貸vs存ETF', sys: 'SYS_14/07', title: '🏠 閒置資金決策：提前還房貸 vs 投入 ETF（SYS_14／07）', desc: '對比房貸確定省息（無風險稅後）與 ETF 長期複利的真實利差淨值', kw: '還房貸 提前還款 存etf 利差 機會成本 房貸利率 sys14 sys07' },
        { id: 'edu_drip',      lvl: 'mid',    cat: 'invest', label: '🔄 含息/DRIP', sys: 'SYS_07/08',   title: '🔄 含息總報酬與 DRIP（SYS_07／08）', desc: '只看股價 vs 含息報酬 vs 配息再投入 20 年差距', kw: '含息 drip 再投入 複利 貼息 填息 股息' },
        { id: 'edu_tax',       lvl: 'mid',    cat: 'retire', label: '🧾 稅務股利', sys: 'SYS_05/08',    title: '🧾 稅務股利（SYS_05／07／08）', desc: '股利 8.5% 抵減 vs 28% 分開、累進切蛋糕與二代健保門檻', kw: '稅 股利 8.5 28 綜所稅 累進 二代健保' },
        { id: 'edu_pledge',    lvl: 'mid',    cat: 'invest', label: '🛡️ 股票質押基礎', sys: 'SYS_09',   title: '🛡️ 股票質押基礎（SYS_09）', desc: '單筆維持率、130% 追繳價與補繳救命金精算', kw: '質押 維持率 斷頭 追繳 130 166 槓桿' },
        { id: 'edu_alloc',     lvl: 'mid',    cat: 'invest', label: '📊 跌深回本與CAGR', sys: 'SYS_12/07', title: '📊 跌深回本不對稱與真實年化 CAGR（SYS_12／07）', desc: '為何跌 50% 要漲 100% 才回本？拆解算術平均 vs 真實年化 CAGR', kw: '配置 跌深 回本 cagr 年化 算術平均 幾何平均' },
        { id: 'edu_retire',    lvl: 'mid',    cat: 'retire', label: '⏳ 退休提領4%', sys: 'SYS_17/01',  title: '⏳ 退休提領與 4% 法則（SYS_17／01／06）', desc: '退休金撐幾年、4% 法則、自由度覆蓋率、通膨換算', kw: '退休 提領 4% 自由度 通膨 壽命' },
        { id: 'edu_yoc',       lvl: 'mid',    cat: 'invest', label: '🌱 成本殖利率YOC', sys: 'SYS_07',  title: '🌱 成本殖利率 YOC（SYS_07）', desc: '目前年配息 ÷ 當年買進成本，抱越久殖利率越高', kw: 'yoc 成本殖利率 殖利率 均價 存股 回本 sys07' },
        { id: 'edu_div3',      lvl: 'mid',    cat: 'invest', label: '🍰 配息三分法', sys: 'SYS_06',     title: '🍰 配息三分法現金流配置（SYS_06）', desc: '股息切三份（再投入／還貸款／生活費）長期消長試算', kw: '配息三分法 三分法 股息 再投入 還款 生活費 sys06' },
        { id: 'edu_fill',      lvl: 'mid',    cat: 'invest', label: '🎯 填息速度/率', sys: 'SYS_07',    title: '🎯 填息進度與貼息盲區（SYS_07）', desc: '沒填息時的含息真實損益，看穿左手換右手高息陷阱', kw: '填息 貼息 除息 參考價 填息率 sys07' },
        { id: 'edu_smile',     lvl: 'mid',    cat: 'invest', label: '😊 定期定額微笑', sys: 'SYS_06/07', title: '😊 定期定額微笑曲線（SYS_06／07）', desc: '先跌後漲 4 個價位，還沒漲回起點就已經開始獲利', kw: '定期定額 微笑曲線 攤平 均價 扣款 sys06 sys07' },
        { id: 'edu_zerocost',  lvl: 'mid',    cat: 'invest', label: '💰 零成本存股', sys: 'SYS_07/08',  title: '💰 零成本存股進度（扣息真實成本）（SYS_07／08）', desc: '買進均價減去累計領息，推估還需領幾年息能降到零成本', kw: '零成本 存股 扣息 持有成本 領息 回本 sys07 sys08' },
        { id: 'edu_etfchip',   lvl: 'mid',    cat: 'invest', label: '📊 ETF規模籌碼', sys: 'SYS_07',    title: '📊 ETF 規模門檻、流動性與籌碼安定（SYS_07）', desc: '看懂 2 億清算門檻、低量滑價風險與受益人數成長訊號', kw: '規模 2億 清算 流動性 成交量 滑價 受益人數 籌碼 sys07' },
        { id: 'edu_coresat',   lvl: 'mid',    cat: 'invest', label: '🏗️ 核心＋衛星', sys: 'SYS_07/12', title: '🏗️ 市值型 vs 高股息「核心＋衛星」配置（SYS_07／12）', desc: '對比成長＋領息混搭與全壓高股息在 15 年後的資產與息收差', kw: '核心 衛星 市值型 高股息 資產配置 成長 領息 sys07 sys12' },
        { id: 'be',            lvl: 'mid',    cat: 'invest', label: '🎯 兩平與停利階梯', sys: '交易紀律', title: '🎯 損益兩平與停利停損階梯', desc: '扣除雙邊稅費算出真實兩平價，自動展開停利與停損掛單價位', kw: '兩平 損益兩平 停利 停損 階梯 掛單 交易紀律' },
        { id: 'goal',          lvl: 'mid',    cat: 'retire', label: '🎯 FIRE與存錢目標', sys: 'SYS_01/13', title: '🎯 FIRE 財務自由與存錢目標反推（SYS_01／13）', desc: '反推月領被動收入所需母金，及達標目標金額每月應存金額', kw: 'fire 財務自由 目標 存錢 母金 反推 sys01 sys13' },

        // 🟣 高階算式 (22)：深度稅務邊際、多筆質押操盤、債券與投組風險指標
        { id: 'edu_divest',    lvl: 'adv',    cat: 'invest', label: '💎 8/31配息預估', sys: 'SYS_08',   title: '💎 配息預估模型（SYS_08）', desc: '8/31 收益平準金 54C＋資本損益 76＋現實打折防呆', kw: '配息 預估 54c 76 平準金 00922 半年配 季配 月配 8/31' },
        { id: 'edu_eqfund',    lvl: 'adv',    cat: 'invest', label: '💧 平準金防稀釋', sys: 'SYS_08',   title: '💧 收益平準金防稀釋原理（SYS_08）', desc: '示範 ETF 規模暴增時為何需平準金防配息稀釋，及免稅優勢', kw: '平準金 收益平準金 稀釋 54c 免稅 二代健保 高股息 sys08' },
        { id: 'edu_poolplg',   lvl: 'adv',    cat: 'invest', label: '🏦 整戶質押維持', sys: 'SYS_09',   title: '🏦 整戶質押合併維持率（SYS_09）', desc: '多筆質押合併算總維持率，高維持率如何拉救低維持率', kw: '整戶 質押 維持率 合併 多筆 追繳 緩衝 sys09' },
        { id: 'edu_plgeff',    lvl: 'adv',    cat: 'invest', label: '⚡ 還債vs補股', sys: 'SYS_09',     title: '⚡ 質押救火：還款降債 vs 補股票效率差（SYS_09）', desc: '同筆救命錢拿去還本金 vs 買股補擔保，實測誰拉維持率更快', kw: '質押 救火 還款 降債 補擔保 維持率 效率差 sys09' },
        { id: 'edu_plg360',    lvl: 'adv',    cat: 'invest', label: '📅 質押計息制', sys: 'SYS_09',     title: '📅 質押 360／365 天計息與含息維持率（SYS_09）', desc: '拆解 360 vs 365 天日息差距與計入未繳息的實質維持率', kw: '質押 計息 360 365 日息 含息維持率 換約 sys09' },
        { id: 'edu_plg3l',     lvl: 'adv',    cat: 'invest', label: '📉 質押斷頭時間軸', sys: 'SYS_09', title: '📉 質押三道防線與斷頭時間軸（SYS_09）', desc: '圖解 T 日破 130% 追繳 → T+2 補繳 → T+3 強制斷頭實務流程', kw: '質押 三道防線 斷頭 追繳 t+2 t+3 130 166 強制處分 sys09' },
        { id: 'edu_plgloop',   lvl: 'adv',    cat: 'quant',  label: '🔁 質押再投入乘數', sys: 'SYS_09', title: '🔁 股票質押借低買高乘數與雙殺臨界（SYS_09）', desc: '精算質押再投入後的實質槓桿報酬、正利差效應與跌破 130% 跌幅門檻', kw: '質押 再投入 槓桿 乘數 利差 套利 雙殺 130% 追繳 sys09' },
        { id: 'edu_taxcpl',    lvl: 'adv',    cat: 'retire', label: '🧾 夫妻報稅差', sys: 'SYS_05',     title: '🧾 夫妻報稅合併 vs 分開計稅省稅差（SYS_05）', desc: '雙薪夫妻全合併 vs 分開計稅級距落差與實省綜所稅', kw: '夫妻 報稅 合併 分開計稅 10軌 綜所稅 省稅 sys05' },
        { id: 'edu_overseas',  lvl: 'adv',    cat: 'retire', label: '🌍 海外所得750萬', sys: 'SYS_05/07', title: '🌍 海外所得 750 萬最低稅負（美股／債券 ETF）（SYS_05／07）', desc: '檢驗 100 萬申報門檻與 750 萬免稅額度，釐清美股與美債稅負', kw: '海外所得 750萬 100萬 最低稅負 基本稅額 美股 複委託 債券etf sys05' },
        { id: 'edu_taxbuf',    lvl: 'adv',    cat: 'retire', label: '🎯 稅率級距與排富', sys: 'SYS_05', title: '🎯 綜所稅級距緩衝空間與 20% 排富懸崖（SYS_05）', desc: '算出距下一稅率級距緩衝額，避開跨入 20% 喪失長照／房租 18 萬特扣', kw: '稅率 級距 緩衝 排富 長照 18萬 房租 20% 綜所稅 115年 sys05' },
        { id: 'edu_basiclife', lvl: 'adv',    cat: 'retire', label: '👨‍👩‍👧 基本生活費差額', sys: 'SYS_05', title: '👨‍👩‍👧 全戶基本生活費差額省稅精算（SYS_05）', desc: '人數×基本生活費扣除免稅與特扣後，檢驗能否多扣一筆額外免稅額', kw: '基本生活費 差額 扶養 綜所稅 免稅額 省稅 sys05' },
        { id: 'edu_ret3ann',   lvl: 'adv',    cat: 'retire', label: '🏛️ 勞退月領年金', sys: 'SYS_03',   title: '🏛️ 勞退新制月領年金與平均餘命精算（SYS_03）', desc: '依官方預定利率 1.1473% 與請領平均餘命，精算月領額與回本年數', kw: '勞退 新制 月領 年金 預定利率 1.1473 平均餘命 一次領 sys03' },
        { id: 'edu_labbr',     lvl: 'adv',    cat: 'retire', label: '⏳ 勞保打平報酬', sys: 'SYS_02',   title: '⏳ 勞保提前領投資打平年化報酬率（SYS_02）', desc: '反推 60 歲提前領出來投資需賺幾 % 才能打平 65 歲領且不耗盡', kw: '勞保 提前領 延後領 打平 年化報酬 雙軌 沙盤 sys02' },
        { id: 'edu_dur',       lvl: 'adv',    cat: 'invest', label: '🪙 債券存續期間', sys: 'SYS_07/12', title: '🪙 債券存續期間與升降息漲跌（SYS_07／12）', desc: '輸入存續期間 Duration 與聯準會升降息幅度，秒算債價理論漲跌', kw: '債券 存續期間 duration 美債 降息 升息 利率敏感度 sys07 sys12' },
        { id: 'edu_sharpe',    lvl: 'adv',    cat: 'quant',  label: '⚡ 夏普/Beta', sys: 'SYS_07',      title: '⚡ 夏普比率與 Beta（SYS_07）', desc: '投資 CP 值（夏普）與大盤漲跌放大鏡（Beta）', kw: '夏普 sharpe beta 波動 風險 cp值 大盤' },
        { id: 'edu_vol',       lvl: 'adv',    cat: 'quant',  label: '🌊 波動/回撤', sys: 'SYS_07',      title: '🌊 波動度與最大回撤 MDD（SYS_07）', desc: '標準差正常晃動區間與歷史最痛蒸發金額測試', kw: '波動 標準差 mdd 最大回撤 虧損 心臟' },
        { id: 'edu_xirr',      lvl: 'adv',    cat: 'quant',  label: '📅 XIRR報酬', sys: 'SYS_07',       title: '📅 XIRR 真實年化報酬（SYS_07）', desc: '分批買進加碼時，為何不能只用總報酬除以年數', kw: 'xirr irr 內部報酬率 分批 加碼 年化' },
        { id: 'edu_corr',      lvl: 'adv',    cat: 'quant',  label: '🔗 相關係數', sys: 'SYS_07',       title: '🔗 資產相關係數分散效應（SYS_07）', desc: '-1 到 +1 試算，檢驗買多檔標的到底有沒有真分散', kw: '相關係數 correlation 分散 避險 股債 波動 sys07' },
        { id: 'edu_hhi',       lvl: 'adv',    cat: 'quant',  label: '🥧 投組集中度', sys: 'SYS_07',     title: '🥧 投組集中度 HHI 指數（SYS_07）', desc: '前幾大持股佔比 HHI，檢驗是不是把雞蛋全壓同一籃', kw: 'hhi 集中度 權重 持股 單一風險 分散 sys07' },
        { id: 'edu_rebal',     lvl: 'adv',    cat: 'quant',  label: '⚖️ 動態再平衡門檻', sys: 'SYS_12', title: '⚖️ 股債動態再平衡 ±5% 漂移門檻（SYS_12）', desc: '檢驗資產偏離目標權重是否觸發再平衡，算出賣高買低或免賣股補買額', kw: '再平衡 rebalance 漂移 門檻 5% 股債 配置 紀律 sys12' },
        { id: 'edu_fxreal',    lvl: 'adv',    cat: 'quant',  label: '🔄 海外換台幣報酬', sys: 'SYS_07/12', title: '🔄 海外投資換回台幣實質報酬（SYS_07／12）', desc: '用乘法公式精算「賺股價卻遇美元貶值」換回台幣後的真實損益', kw: '海外 匯率 匯損 台幣 實質報酬 美元 美股 避險 sys07 sys12' },
        { id: 'edu_gantt',     lvl: 'adv',    cat: 'life',   label: '🎯 目標甘特逆推', sys: 'SYS_11/13', title: '🎯 年度目標甘特圖進度逆推（SYS_11／13）', desc: '依目標金額、現況進度與剩餘月數，算出追趕加速度與燈號', kw: '甘特圖 年度目標 達成率 里程碑 進度 逆推 sys11 sys13' },

        // 🟡 大師算式 (16)：機構級量化歸因、極端尾部風險與宏觀雙殺壓測
        { id: 'edu_mc',          lvl: 'master', cat: 'quant', label: '🎲 蒙地卡羅模擬', sys: 'SYS_07/17', title: '🎲 蒙地卡羅機率模擬（SYS_07／17）', desc: '300 種平行宇宙看懂 P10 / P50 / P90 未來區間', kw: '蒙地卡羅 monte carlo 模擬 p10 p50 p90 機率 時光機' },
        { id: 'edu_sorr',        lvl: 'master', cat: 'quant', label: '🎲 報酬順序SORR', sys: 'SYS_07/17', title: '🎲 報酬順序風險 SORR（SYS_07／17）', desc: '同樣平均報酬 7%，退休初期先跌 vs 先漲的資產壽命巨差', kw: 'sorr 報酬順序 風險 退休 股災 提領 時光機 sys07 sys17' },
        { id: 'edu_stagflation', lvl: 'master', cat: 'quant', label: '🔥 停滯性通膨壓測', sys: 'SYS_17',  title: '🔥 停滯性通膨／升息連動現金流壓測（SYS_17）', desc: '模擬 SYS_17 高通膨＋升息雙殺：房貸質押利息暴增與生活費膨脹缺口', kw: '停滯性通膨 stagflation 升息 壓力測試 通膨 雙殺 時光機 sys17' },
        { id: 'edu_varcvar',     lvl: 'master', cat: 'quant', label: '📉 VaR與尾部虧損', sys: 'SYS_07',  title: '📉 風險值 VaR 與極端尾部虧損 CVaR（SYS_07）', desc: '估算 95% 常態最慘跌幅與 5% 黑天鵝極端情境的平均蒸發金額', kw: 'var cvar 風險值 尾部風險 黑天鵝 極端虧損 壓力測試 sys07' },
        { id: 'edu_xtwrr',       lvl: 'master', cat: 'quant', label: '🧭 XIRR vs TWRR', sys: 'SYS_07/16', title: '🧭 個人報酬 XIRR vs 策略報酬 TWRR（SYS_07／16）', desc: '對照兩者差距，診斷虧錢是挑錯標的還是追高殺低', kw: 'xirr twrr 時間加權 資金加權 進場時機 追高殺低 sys07 sys16' },
        { id: 'edu_nwattr',      lvl: 'master', cat: 'quant', label: '📈 淨資產成長歸因', sys: 'SYS_10/04', title: '📈 淨資產成長歸因：主動儲蓄 vs 複利雪球（SYS_10）', desc: '拆解年度淨資產增量來自存錢還是投資，檢驗是否跨過財富交叉點', kw: '淨資產 歸因 主動儲蓄 投資複利 交叉點 雪球 sys10 sys04' },
        { id: 'edu_sortino',     lvl: 'master', cat: 'quant', label: '🛡️ 索提諾比率', sys: 'SYS_07',    title: '🛡️ 索提諾比率 Sortino（SYS_07）', desc: '夏普升級版：只懲罰往下跌的壞波動，不管往上噴', kw: '索提諾 sortino 下檔波動 夏普 cp值 sys07' },
        { id: 'edu_calmar',      lvl: 'master', cat: 'quant', label: '🏔️ 卡瑪比率', sys: 'SYS_07',     title: '🏔️ 卡瑪比率 Calmar（SYS_07）', desc: '年化報酬 ÷ 最大回撤 MDD，每忍 1% 痛換多少報酬', kw: '卡瑪 calmar mdd 回撤 年化報酬 抗震 sys07' },
        { id: 'edu_alpha',       lvl: 'master', cat: 'quant', label: '🏆 阿爾法Alpha', sys: 'SYS_07',   title: '🏆 阿爾法 Alpha 超額報酬（SYS_07）', desc: '扣除大盤漲跌與 Beta 後，真正靠選股多贏大盤幾 %', kw: 'alpha 阿爾法 超額報酬 capm beta 選股 sys07' },
        { id: 'edu_downcap',     lvl: 'master', cat: 'quant', label: '🛡️ 下檔抗跌係數', sys: 'SYS_07',  title: '🛡️ 下檔抗跌與上檔捕捉率（SYS_07）', desc: '大盤跌時只跌幾成、漲時跟幾成，揪出跟跌不跟漲標的', kw: '下檔 抗跌 捕捉率 downside upside capture 攻守 sys07' },
        { id: 'edu_ir',          lvl: 'master', cat: 'quant', label: '📐 資訊比率IR', sys: 'SYS_07',    title: '📐 資訊比率（IR）與選股穩定度（SYS_07）', desc: '超額報酬 ÷ 追蹤誤差，分辨打敗大盤是靠運氣爆擊還是穩定實力', kw: '資訊比率 ir information ratio 超額報酬 追蹤誤差 主動選股 sys07' },
        { id: 'edu_treynor',     lvl: 'master', cat: 'quant', label: '⚖️ 特雷諾比率', sys: 'SYS_07',    title: '⚖️ 特雷諾比率（Treynor Ratio）（SYS_07）', desc: '(報酬−定存) ÷ Beta，衡量分散投組每單位系統風險的報酬效率', kw: '特雷諾 treynor beta 系統風險 夏普 分散投組 sys07' },
        { id: 'edu_harmpe',      lvl: 'master', cat: 'quant', label: '🧮 調和平均PE', sys: 'SYS_07',    title: '🧮 ETF 調和平均 PE／PB 穿透算法（SYS_07）', desc: '為何整檔 ETF 本益比不能用算術平均，要用調和平均才不失真', kw: '調和平均 加權 pe pb 穿透 成分股 妖股 失真 sys07' },
        { id: 'edu_winrr',       lvl: 'master', cat: 'quant', label: '🎯 勝率與盈虧比', sys: 'SYS_07',  title: '🎯 勝率與盈虧比期望值（SYS_07）', desc: '搭配月勝率驗證：為何勝率不到 50% 靠賠小賺大仍能大賺', kw: '勝率 月勝率 盈虧比 期望值 凱利 停損 停利 sys07' },
        { id: 'edu_trackerr',    lvl: 'master', cat: 'quant', label: '🌊 追蹤誤差套利', sys: 'SYS_07',  title: '🌊 ETF 追蹤誤差與折溢價套利機制（SYS_07）', desc: '為何追蹤同指數績效不同，及溢價＞1% 追高被造市商壓回風險', kw: '追蹤誤差 tracking error 折溢價 套利 造市商 現金拖累 sys07' },
        { id: 'edu_etf5d',       lvl: 'master', cat: 'quant', label: '🏅 ETF五維評分', sys: 'SYS_14/07', title: '🏅 全市場 ETF 五維客觀雷達評分（SYS_14／07）', desc: '拆解收益、夏普、抗跌、流動性、低內扣五維 PR 加權與分賽道評比', kw: 'etf 評分 排行榜 雷達 五維 pr 賽道 主動式 債券 槓反 sys14 sys07' }
    ];
    const EDU_MAP = Object.fromEntries(EDU_CATALOG.map(x => [x.id, x]));
    const EDU_CAT_LABELS = { all: '🔍 全部', fav: '⭐ 常用', invest: '📈 投資實戰', quant: '🧪 進階量化', retire: '🧾 稅務退休', life: '🏠 房產生活' };
    let fxRates = null;
    let fxUpdatedAt = 0;
    let fxFetching = false;
    let fxAlerts = {};
    try { fxAlerts = JSON.parse(localStorage.getItem(FX_ALERTS_KEY) || '{}') || {}; } catch (_) { fxAlerts = {}; }

    const toolState = {
        pnlMode: 'trade', pnlType: 'etf', pnlBuy: '23.5', pnlSell: '25.0', pnlLots: '10', pnlDisc: '2.8',
        avgOldPx: '24.2', avgOldLots: '10', avgAddPx: '22.0', avgAddLots: '5',
        yPx: '23.5', yDiv: '0.72', yFreq: '4', yLots: '25',
        fxCur: 'JPY', fxForeign: '10000', fxTwd: '',
        cmpMode: 'loan', loanAmt: '100000', loanRate: '3.0', loanMonths: '24',
        sipInit: '100000', sipMonthly: '10000', sipRate: '7', sipYears: '10',
        calcVal: '0', calcExpr: '', calcHistory: [],
        beType: 'etf', beBuy: '23.5', beLots: '10', beDisc: '2.8',
        eduEtfTab: 'fee', efAmt: '1000000', efLowFee: '0.03', efHighFee: '0.80', efYrs: '20', efRet: '7',
        efNav: '25.00', efMkt: '25.50', efLots: '10',
        deIncome: '1.20', deCap: '2.50', deCapPct: '20', deFreq: '4', deLots: '10', deHistAvg: '', deHistByFreq: {}, deHaircut: '80',
        eduEstateTab: 'gift', esTarget: '1000', esParents: '2', esMarry: 'no',
        esEstate: '2000', esSpouse: 'yes', esKids: '2',
        eduHousingTab: 'house', hsPrice: '1500', hsRent: '30000', hsMgmt: '3000', hsTax: '15000',
        hsFeePct: '2', hsDeco: '80',
        eduDebtTab: 'zero', dbPrice: '36000', dbMonths: '12', dbCashDisc: '1500', dbAltRate: '5',
        dbRevBal: '50000', dbRevRate: '15', dbRevMo: '3000',
        dbAprAmt: '300000', dbAprFee: '9000', dbAprRate: '2.5', dbAprYrs: '5',
        eduTimeTab: 'early', tmMonthly: '10000', tmRate: '7', tmEarlyAge: '25', tmLateAge: '35', tmRetAge: '60',
        tmCoffee: '100', tmLatteYrs: '20', tmLatteRate: '6',
        eduSalaryTab: 'net', slGross: '50000', slLiFee: '1100', slHiFee: '750', slVolPct: '0', slHours: '160',
        slBonus: '120000',
        // v6.1 新增 5 顆 SYS_07 / SYS_17 進階白話算式狀態
        mcInit: '1000000', mcMonthly: '10000', mcRet: '7', mcVol: '15', mcYrs: '15', mcSeed: 1,
        eduSharpeTab: 'sharpe', shRet: '9', shRf: '1.7', shVol: '14',
        shBeta: '1.15', shMktChg: '-10', shCap: '1000000',
        eduVolTab: 'vol', vlRet: '8', vlVol: '15', vlCap: '1000000', vlMdd: '30',
        xiAmt1: '100000', xiMo1: '0', xiAmt2: '200000', xiMo2: '6', xiEnd: '345000', xiEndMo: '18',
        drInit: '1000000', drPriceRet: '3', drDivYld: '6', drYrs: '15',
        // 6 大初學者白話公式小教室狀態
        eduPledgeTab: 'maint', epVal: '1000000', epLoan: '500000', epDivRate: '6', epLoanRate: '2.5',
        epHouseLoan: '1000', epHouseRate: '2.2', epHouseYrs: '30', epIncome: '80000',
        eduPensionTab: 'li', liSalary: '45800', liYears: '30', liAdjYrs: '0',
        lpSalary: '50000', lpYears: '25', lpRate: '5', lpTaxPct: '12',
        eduTaxTab: 'div', txDiv: '100000', txBracket: '12', txIncome: '1200000', txExPrice: '25', txExDiv: '0.72',
        eduHealthTab: 'check', hlInc: '60000', hlExp: '40000', hlCash: '240000', hlDebt: '200000', hlAsset: '1500000',
        hlYearInc: '800000', hlRuleRate: '6',
        eduAllocTab: 'loss', alDrop: '30', alCurStock: '800000', alCurBond: '200000', alTgtStock: '70',
        alStart: '100000', alEnd: '150000', alYears: '5',
        eduRetireTab: 'life', rtAssets: '10000000', rtMoExp: '40000', rtRetRate: '5',
        rtPassive: '25000', rtNeedExp: '50000', rtNowExp: '50000', rtInfl: '2.5', rtInflYrs: '20',
        goalMode: 'fire', fireMonthly: '50000', fireYield: '6',
        saveTarget: '1000000', saveYears: '5', saveRate: '5',
        timerMode: 'pomo', timerRemainSec: 25 * 60, timerRunning: false, timerInterval: null,
        alarmTime: '', alarmLabel: '提醒時間到！', alarmEnabled: false, alarmLastFired: '',
        // v6.2 新增 14 項算式預設參數
        billClose: '15', billDue: '3', billSpend: '18', billAmt: '12000',
        insAge: '30', insWhole: '32000', insTerm: '8500', insStep: '22', insYrs: '30',
        ppV1: '2000000', ppL1: '800000', ppV2: '1500000', ppL2: '900000',
        yocBuy: '18.5', yocNow: '26.0', yocDiv: '1.80', yocLots: '20',
        rhLoan: '10000000', rhRate: '2.185', rhYrs: '30', rhHike: '2',
        d3Total: '240000', d3Reinv: '50', d3Debt: '30', d3Rate: '6',
        flPre: '25.0', flDiv: '0.55', flNow: '24.75', flDays: '12',
        smP1: '25', smP2: '20', smP3: '16', smP4: '21', smAmt: '10000',
        soRet: '10.5', soRf: '1.7', soDown: '8.0', soTot: '14.0',
        cmCagr: '11.2', cmMdd: '18.5',
        apPort: '14.0', apMkt: '10.0', apRf: '1.7', apBeta: '1.1',
        crVolA: '18', crVolB: '10', crWa: '60', crRho: '-0.2',
        hhW1: '40', hhW2: '30', hhW3: '20', hhW4: '10',
        dcMktD: '15', dcPortD: '10.5', dcMktU: '15', dcPortU: '13.5',
        // v6.3 新增 12 項算式預設參數
        pbPrice: '150', pbEps: '10', pbNav: '60',
        rpvFv: '10000000', rpvInf: '2.2', rpvYrs: '20',
        amLoan: '10000000', amRate: '2.2', amYrs: '30',
        lvDebt: '3000000', lvNet: '6000000', lvAnnExp: '600000',
        peVal: '2000000', peLoan: '1400000', peCash: '200000',
        p360Val: '2500000', p360Loan: '1000000', p360Rate: '2.65', p360Days: '180',
        tcIncA: '1400000', tcIncB: '900000', tcDed: '900000',
        zcBuy: '22.5', zcGotDiv: '6.8', zcAnnDiv: '1.8', zcLots: '20',
        srAssets: '10000000', srDraw: '500000', srCrash: '-25', srNorm: '9',
        xtTwrr: '10.5', xtXirr: '6.2', xtCap: '2000000', xtYrs: '5',
        hmW1: '60', hmPe1: '15', hmW2: '40', hmPe2: '100',
        wrWin: '45', wrGain: '20000', wrLoss: '10000',
        // v6.4 新增 12 項「算式＋觀念」預設參數
        lfWork: '8', lfHealth: '5', lfFin: '7', lfRel: '6', lfGrow: '7',
        nsDay: '20', nsBudget: '40000', nsSpent: '32000', nsZeroDays: '8',
        siMarried: '0', siMortInt: '120000', siMed: '45000', siDon: '20000',
        igMort: '6000000', igFamExp: '50000', igYrs: '10', igHasIns: '3000000',
        sbAmt1: '150000', sbRate1: '3.0', sbAmt2: '600000', sbRate2: '8.5', sbPay: '25000',
        htGain: '2500000', htYrs: '4', htSelf: '0',
        ecAum: '15', ecVol: '3000', ecFee: '0.35',
        csInit: '2000000', csCorePct: '70', csYrs: '15',
        teFee: '0.35', teCash: '2.0', teMkt: '10.0', tePrem: '1.8',
        lbFull: '24000', lbEarlyPct: '20', lbLifeAge: '85',
        vcCap: '5000000', vcRet: '8', vcVol: '16',
        gtGoal: '1000000', gtDone: '420000', gtLeftMo: '5',
        // v7.0 新增 10 項大範圍提煉預設參數
        ccHighR: '5', ccCap: '300', ccBaseR: '1', ccSpend: '12000',
        nhSal: '45800', nhDep: '0',
        cdTot: '600000', cdParts: '6', cdNeed: '100000', cdRate: '1.7',
        p3Loan: '1000000', p3Val: '1250000',
        ovDom: '1500000', ovFor: '2500000',
        eqOldU: '10', eqDivPool: '100', eqNewU: '10',
        duDur: '16.5', duRateChg: '-1.0', duAmt: '1000000',
        irAlpha: '3.5', irTe: '5.0',
        trRet: '11.0', trRf: '1.7', trBeta: '0.85',
        fxAsset: '12', fxChg: '-5',
        e2eeLen: '14', e2eeMix: '4',
        ltvVal: '1500', ltvLoan: '1050', ltvRate: '2.2', ltvYrs: '30', ltvInc: '12',
        ins6L: '500', ins6LT: '500', ins6M: '20', ins6MT: '30', ins6C: '100', ins6CT: '150', ins6D: '3', ins6DT: '5',
        r3Bal: '260', r3Yrs: '18', r3Rate: '1.1473',
        tbNet: '118', tbDed: '18',
        blCnt: '3', blPer: '21', blSum: '52', blRate: '12',
        epCash: '100', epLoanR: '2.2', epEtfR: '7.0', epYrs: '15',
        sfDebt: '1000', sfRate: '2.2', sfHike: '1.5', sfExp: '80', sfInf: '3.0', sfPass: '65',
        e5Ret: '82', e5Shp: '78', e5LowV: '70', e5Liq: '90', e5Fee: '85',
        rbTgt: '70', rbEq: '780', rbBd: '220', rbBand: '5',
        nwStart: '800', nwEnd: '1020', nwSave: '85',
        plCap: '200', plLtv: '50', plRet: '7.5', plDebtR: '2.5'
    };
    const DEFAULT_TOOL_STATE = JSON.parse(JSON.stringify(toolState));

    function playGentleChime() {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            [523.25, 659.25, 783.99].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.value = freq;
                const t0 = ctx.currentTime + idx * 0.16;
                gain.gain.setValueAtTime(0.001, t0);
                gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.03);
                gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.45);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(t0);
                osc.stop(t0 + 0.46);
            });
        } catch (_) {}
    }

    function updatePillTimerLabel() {
        const lbl = document.getElementById('fsTodoPillLabel');
        if (lbl) {
            if (toolState.timerRunning && toolState.timerRemainSec > 0) {
                const mm = pad2(Math.floor(toolState.timerRemainSec / 60));
                const ss = pad2(toolState.timerRemainSec % 60);
                lbl.textContent = `📝 今日 · ⏱${mm}:${ss}`;
            } else {
                lbl.textContent = '📝 今日';
            }
        }
        updateToolHandleMeta();
    }

    function checkFxAlertHit() {
        if (!fxRates) return false;
        return Object.keys(fxAlerts).some(c => {
            const t = Number(fxAlerts[c]);
            return t > 0 && fxRates[c] && (1 / fxRates[c]) <= t;
        });
    }

    function updateToolHandleMeta() {
        const drawer = document.getElementById('fsTodoToolDrawer');
        const txt = document.getElementById('fsTodoToolHandleText');
        const badge = document.getElementById('fsTodoToolHandleBadge');
        if (drawer) drawer.classList.toggle('is-expanded', !!toolDrawerOpen);
        if (txt) {
            if (!toolDrawerOpen) txt.textContent = '實用工具';
            else txt.textContent = activeTool ? '收合工具' : '收合';
        }
        if (badge) {
            const fxHit = checkFxAlertHit();
            if (toolState.timerRunning && toolState.timerRemainSec > 0) {
                const mm = pad2(Math.floor(toolState.timerRemainSec / 60));
                const ss = pad2(toolState.timerRemainSec % 60);
                badge.textContent = `⏱ ${mm}:${ss}`;
                badge.style.display = 'inline-flex';
            } else if (fxHit) {
                badge.textContent = '🎯 匯率到價';
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }
    }

    /* ================= v7.2 🏛️ ETF 核心百科與台灣即時市場看板 ================= */
    const ETF_MKT_SNAP_KEY = 'FLOWSYSTEM_ETF_MARKET_SNAP_V1';
    let etfSubTab = 'origin';   // 'origin' | 'types' | 'nav' | 'div' | 'market'
    let etfNavSample = '00919'; // '00919' | '0050' | '00922'
    let etfMktQuery = '';
    let etfMktType = 'all';     // 'all' | 'new' | 'stock' | 'bond' | 'active'
    let etfMarketSummary = null;
    let etfMarketLoading = false;

    const ETF_NAV_SAMPLES = {
        '00919': {
            name: '00919 群益台灣精選高息（高股息代表）',
            nav: 23.80, face: 15.00, eq: 1.85, cap: 6.95,
            note: '發行面額 15 元，帳上累積豐厚收益平準金（1.85）與資本損益平準金（6.95），配息底氣足。'
        },
        '0050': {
            name: '0050 元大台灣50（市值型代表）',
            nav: 196.50, face: 36.98, eq: 3.12, cap: 156.40,
            note: '成立超過 20 年，絕大部分淨值來自台灣前 50 大企業長期成長累積的資本損益（156.40 元）。'
        },
        '00922': {
            name: '00922 國泰台灣領袖50（半年配市值代表）',
            nav: 21.40, face: 15.00, eq: 1.25, cap: 5.15,
            note: '結合市值成長與半年配息，8/31 除權息旺季後收益平準金水桶最飽滿。'
        }
    };

    const ETF_FALLBACK_ITEMS = [
        { code: '0050',   name: '元大台灣50',       type: 'stock',  isNew: false, price: 196.5, aumYi: 4320, freq: '半年配', lastDiv: 1.00, lastEx: '2026-07' },
        { code: '0056',   name: '元大高股息',       type: 'stock',  isNew: false, price: 37.8,  aumYi: 3500, freq: '季配',   lastDiv: 1.07, lastEx: '2026-10' },
        { code: '006208', name: '富邦台50',         type: 'stock',  isNew: false, price: 112.4, aumYi: 1860, freq: '半年配', lastDiv: 0.78, lastEx: '2026-07' },
        { code: '00878',  name: '國泰永續高股息',   type: 'stock',  isNew: false, price: 22.6,  aumYi: 3680, freq: '季配',   lastDiv: 0.55, lastEx: '2026-11' },
        { code: '00919',  name: '群益台灣精選高息', type: 'stock',  isNew: false, price: 23.8,  aumYi: 3120, freq: '季配',   lastDiv: 0.72, lastEx: '2026-12' },
        { code: '00922',  name: '國泰台灣領袖50',   type: 'stock',  isNew: false, price: 21.4,  aumYi: 245,  freq: '半年配', lastDiv: 1.00, lastEx: '2026-10' },
        { code: '00929',  name: '復華台灣科技優息', type: 'stock',  isNew: false, price: 18.2,  aumYi: 2100, freq: '月配',   lastDiv: 0.11, lastEx: '2026-12' },
        { code: '00679B', name: '元大美債20年',     type: 'bond',   isNew: false, price: 29.5,  aumYi: 2950, freq: '季配',   lastDiv: 0.34, lastEx: '2026-11' },
        { code: '00937B', name: '群益ESG投等債20+', type: 'bond',   isNew: false, price: 15.8,  aumYi: 2480, freq: '月配',   lastDiv: 0.08, lastEx: '2026-12' },
        { code: '00631L', name: '元大台灣50正2',    type: 'active', isNew: false, price: 228.0, aumYi: 320,  freq: '不配息', lastDiv: 0,    lastEx: '' }
    ];

    function classifyTwEtfType(code, name, rawCat) {
        const c = String(code || '').toUpperCase().trim();
        const n = String(name || '');
        const cat = String(rawCat || '');
        if (/B$/.test(c) || /債/.test(n) || /債|bond/i.test(cat)) return 'bond';
        if (/[ALRUK]$/.test(c) || /主動|正2|反1|期|槓|反|黃金|石油|原油|銅|黃豆/.test(n) || /主動|期貨|槓桿|反向|active|leveraged|futures/i.test(cat)) return 'active';
        return 'stock';
    }

    function formatEtfAumYi(val) {
        const num = Number(val);
        if (!Number.isFinite(num) || num <= 0) return '—';
        const yi = num >= 1e7 ? (num / 1e8) : num;
        if (yi >= 10000) return (yi / 10000).toFixed(2) + ' 兆';
        if (yi >= 100) return Math.round(yi).toLocaleString('zh-TW') + ' 億';
        if (yi >= 1) return yi.toFixed(1) + ' 億';
        return '< 1 億';
    }

    function formatEtfDivSummary(freq, lastDiv, lastEx) {
        const divNum = Number(lastDiv);
        const hasDiv = Number.isFinite(divNum) && divNum > 0;
        const divStr = hasDiv ? fmtStickyDivAmt(divNum) : '';
        if (freq && freq !== '—' && hasDiv) return `${freq}・${divStr}`;
        if (hasDiv) return `最近 ${divStr}`;
        if (freq && freq !== '—') return freq;
        return '不配息／尚無紀錄';
    }

    function inferEtfFreqLabel(cat, dv, events) {
        const distText = String(
            (cat && (cat.distLabel || cat.dist || cat.freq || cat.divFreq))
            || (dv && (dv.distLabel || dv.freq || dv.frequency))
            || ''
        ).trim();
        if (/不配|無配|none/i.test(distText)) return '不配息';
        if (/月配|monthly/i.test(distText)) return '月配';
        if (/雙月/i.test(distText)) return '雙月配';
        if (/季配|quarter/i.test(distText)) return '季配';
        if (/半年|semi/i.test(distText)) return '半年配';
        if (/年配|annual/i.test(distText)) return '年配';

        if (Array.isArray(events) && events.length > 0) {
            const recent12 = events.slice(0, 12);
            const uniqM = new Set(recent12.map(e => Number(String(e.ex || '').slice(5, 7))).filter(m => m >= 1 && m <= 12));
            if (uniqM.size >= 9) return '月配';
            if (uniqM.size >= 5) return '雙月配';
            if (uniqM.size >= 3) return '季配';
            if (uniqM.size === 2) return '半年配';
            if (uniqM.size === 1) return '年配';
        }
        return '';
    }

    function readClosePriceCacheSafe() {
        try {
            const raw = localStorage.getItem('etf_rank_close_prices_v1');
            if (!raw) return {};
            const p = JSON.parse(raw);
            return (p && p.prices && typeof p.prices === 'object') ? p.prices : (p || {});
        } catch (_) {
            return {};
        }
    }

    function buildEtfMarketSummaryFromSources(scaleDb, divDb, holdingsDb) {
        const now = new Date();
        const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const curYmLabel = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`;

        const scaleCatalog = (scaleDb && scaleDb.catalog && typeof scaleDb.catalog === 'object') ? scaleDb.catalog : {};
        const scaleMonths = (scaleDb && scaleDb.months && typeof scaleDb.months === 'object') ? scaleDb.months : {};
        const sortedYms = Object.keys(scaleMonths).filter(k => /^\d{4}-\d{2}$/.test(k)).sort();
        const latestScaleYm = sortedYms.length > 0 ? sortedYms[sortedYms.length - 1] : '';
        const prevScaleYm = sortedYms.length > 1 ? sortedYms[sortedYms.length - 2] : '';
        const latestScaleItems = (latestScaleYm && scaleMonths[latestScaleYm] && scaleMonths[latestScaleYm].items) ? scaleMonths[latestScaleYm].items : {};
        const prevScaleItems = (prevScaleYm && scaleMonths[prevScaleYm] && scaleMonths[prevScaleYm].items) ? scaleMonths[prevScaleYm].items : {};

        const divItems = (divDb && divDb.items && typeof divDb.items === 'object') ? divDb.items : (divDb && typeof divDb === 'object' ? divDb : {});
        const holdItems = (holdingsDb && holdingsDb.etfs && typeof holdingsDb.etfs === 'object')
            ? holdingsDb.etfs
            : ((holdingsDb && holdingsDb.items && typeof holdingsDb.items === 'object') ? holdingsDb.items : (holdingsDb && typeof holdingsDb === 'object' ? holdingsDb : {}));
        const closeCache = readClosePriceCacheSafe();
        const heldMap = (typeof readSys07Holdings === 'function') ? (readSys07Holdings() || {}) : {};

        const codeSet = new Set();
        const isValidTwEtfCode = (k) => /^00\d{2,4}[A-Z]?$/i.test(String(k || '').trim());
        [scaleCatalog, latestScaleItems, divItems, holdItems].forEach(obj => {
            if (!obj || typeof obj !== 'object') return;
            Object.keys(obj).forEach(k => {
                const c = String(k).toUpperCase().trim();
                if (isValidTwEtfCode(c)) codeSet.add(c);
            });
        });

        if (codeSet.size === 0) {
            return {
                isFallback: true,
                curYm,
                curYmLabel,
                updatedLabel: '離線範例',
                total: ETF_FALLBACK_ITEMS.length,
                stockCount: ETF_FALLBACK_ITEMS.filter(x => x.type === 'stock').length,
                bondCount: ETF_FALLBACK_ITEMS.filter(x => x.type === 'bond').length,
                otherCount: ETF_FALLBACK_ITEMS.filter(x => x.type === 'active').length,
                newModeLabel: '離線代表清單',
                newItems: ETF_FALLBACK_ITEMS.slice(0, 3),
                items: ETF_FALLBACK_ITEMS
            };
        }

        let snapNewSet = new Set();
        try {
            const rawSnap = localStorage.getItem(ETF_MKT_SNAP_KEY);
            const allSortedCodes = Array.from(codeSet).sort();
            if (rawSnap) {
                const snap = JSON.parse(rawSnap);
                if (snap && Array.isArray(snap.codes) && snap.codes.length > 0) {
                    const prevSet = new Set(snap.codes);
                    if (snap.ym === curYm) {
                        if (Array.isArray(snap.addedCodes)) snap.addedCodes.forEach(c => snapNewSet.add(c));
                        allSortedCodes.forEach(c => { if (!prevSet.has(c)) snapNewSet.add(c); });
                    } else {
                        allSortedCodes.forEach(c => { if (!prevSet.has(c)) snapNewSet.add(c); });
                        localStorage.setItem(ETF_MKT_SNAP_KEY, JSON.stringify({
                            ym: curYm,
                            codes: allSortedCodes,
                            addedCodes: Array.from(snapNewSet)
                        }));
                    }
                }
            } else {
                localStorage.setItem(ETF_MKT_SNAP_KEY, JSON.stringify({ ym: curYm, codes: allSortedCodes, addedCodes: [] }));
            }
        } catch (_) {}

        const monthDiffSet = new Set();
        if (latestScaleYm && prevScaleYm) {
            Object.keys(latestScaleItems).forEach(k => {
                const c = String(k).toUpperCase().trim();
                if (isValidTwEtfCode(c) && !prevScaleItems[k] && !prevScaleItems[c]) {
                    monthDiffSet.add(c);
                }
            });
        }

        const items = [];
        let stockCount = 0, bondCount = 0, otherCount = 0;

        Array.from(codeSet).forEach(code => {
            const cat = scaleCatalog[code] || {};
            const sc = latestScaleItems[code] || {};
            const dv = divItems[code] || {};
            const hd = holdItems[code] || {};
            const cl = closeCache[code] || {};
            const held = heldMap[code] || {};

            // 多來源解析中文名稱，若仍無簡稱則保持空字串，絕不回傳代碼本身造成重複顯示
            const nameCands = [cat.name, sc.name, dv.name, dv.etfName, hd.name, cl.name, held.name];
            let cleanName = '';
            for (const cand of nameCands) {
                const s = String(cand || '').replace(new RegExp('^' + code + '\\s*', 'i'), '').trim();
                if (s && s.toUpperCase() !== code) {
                    cleanName = s;
                    break;
                }
            }

            const rawCat = cat.category || cat.type || hd.category || hd.type || '';
            const type = classifyTwEtfType(code, cleanName, rawCat);
            if (type === 'bond') bondCount++;
            else if (type === 'active') otherCount++;
            else stockCount++;

            // 計算參考價／淨值
            const itemScale = Number(sc.scale ?? sc.aum ?? 0) || 0;
            const itemShares = Number(sc.shares ?? sc.units ?? 0) || 0;
            const scaleRawNav = (itemScale > 0 && itemShares > 0) ? (itemScale / itemShares) : 0;
            const priceVal = Number(cl.price || sc.price || sc.nav || hd.nav || scaleRawNav || held.currentPrice || 0);

            // 規模（統一轉為億元數值供排序）
            const rawAum = Number(sc.scaleYi ?? sc.aumYi ?? sc.scale ?? sc.aum ?? cat.aumYi ?? cat.aum ?? hd.aumYi ?? hd.aum ?? 0);
            const aumYi = Number.isFinite(rawAum) && rawAum > 0 ? (rawAum >= 1e7 ? rawAum / 1e8 : rawAum) : 0;

            // 解析配息頻率與最近一期配息
            const events = Array.isArray(dv.events)
                ? dv.events.filter(e => e && e.ex).slice().sort((a, b) => String(b.ex).localeCompare(String(a.ex)))
                : [];
            const latestEv = events.find(e => Number(e.div) > 0) || events[0] || null;
            const lastDiv = latestEv ? (Number(latestEv.div) || 0) : 0;
            const lastEx = latestEv && latestEv.ex ? String(latestEv.ex).slice(0, 7) : '';
            const freq = inferEtfFreqLabel(cat, dv, events);

            const rawDate = String(cat.inceptionDate || cat.listDate || hd.inceptionDate || hd.listDate || '').trim();
            const isoDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : '';
            const isNewByDate = !!(isoDate && (isoDate.startsWith(curYm) || (latestScaleYm && isoDate.startsWith(latestScaleYm))));
            const isNewByDiff = monthDiffSet.has(code) || snapNewSet.has(code);
            const isNew = isNewByDate || isNewByDiff;

            items.push({
                code,
                name: cleanName,
                type,
                isNew,
                price: Number.isFinite(priceVal) && priceVal > 0 ? priceVal : 0,
                aumYi,
                freq,
                lastDiv,
                lastEx
            });
        });

        items.sort((a, b) => {
            if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
            if (b.aumYi !== a.aumYi) return b.aumYi - a.aumYi;
            return a.code.localeCompare(b.code);
        });

        let newItems = items.filter(x => x.isNew);
        let newModeLabel = `🆕 本月新增掛牌 ETF（${latestScaleYm ? latestScaleYm.replace('-', ' 年 ') + ' 月' : curYmLabel}）`;
        if (newItems.length === 0) {
            const byRecent = items.slice().sort((a, b) => b.code.localeCompare(a.code));
            newItems = byRecent.slice(0, 5);
            newItems.forEach(x => { x.isRecentFallback = true; });
            newModeLabel = `🆕 近期新掛牌 ETF（${curYmLabel} 尚無新增）`;
        }

        const updRaw = (scaleDb && (scaleDb.updatedAt || scaleDb.generatedAt))
            || (holdingsDb && (holdingsDb.updatedAt || holdingsDb.generatedAt))
            || latestScaleYm || curYm;
        const updatedLabel = String(updRaw).slice(0, 10).replace(/-/g, '/') + ' 更新';

        return {
            isFallback: false,
            curYm,
            curYmLabel,
            updatedLabel,
            total: items.length,
            stockCount,
            bondCount,
            otherCount,
            newModeLabel,
            newItems,
            items
        };
    }

    function ensureEtfMarketSummaryLoaded(force = false) {
        if (etfMarketSummary && !force && !etfMarketSummary.isFallback) return Promise.resolve(etfMarketSummary);
        if (etfMarketLoading) return Promise.resolve(etfMarketSummary);
        etfMarketLoading = true;

        const basePromise = (typeof ensureEtfDivCalJsonLoaded === 'function')
            ? ensureEtfDivCalJsonLoaded()
            : Promise.resolve();

        return basePromise.then(() => Promise.allSettled([
            (typeof _etfScaleDbStaticCache !== 'undefined' && _etfScaleDbStaticCache && Object.keys(_etfScaleDbStaticCache).length > 0)
                ? Promise.resolve(_etfScaleDbStaticCache)
                : fetch('./etf_scale_db.json?_t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
            (typeof _etfDivCalStaticCache !== 'undefined' && _etfDivCalStaticCache && Object.keys(_etfDivCalStaticCache).length > 0)
                ? Promise.resolve(_etfDivCalStaticCache)
                : fetch('./etf_div_calendar.json?_t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
            fetch('./etf_holdings_db.json?_t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null)
        ])).then(([scaleRes, divRes, holdRes]) => {
            const scaleDb = (scaleRes.status === 'fulfilled' && scaleRes.value) ? scaleRes.value : {};
            const divDb = (divRes.status === 'fulfilled' && divRes.value) ? divRes.value : {};
            const holdDb = (holdRes.status === 'fulfilled' && holdRes.value) ? holdRes.value : {};
            etfMarketSummary = buildEtfMarketSummaryFromSources(scaleDb, divDb, holdDb);
            etfMarketLoading = false;
            if (state.open && state.wingOpen && state.wingMode === 'etf') {
                renderEtfEncyclopedia();
            }
            return etfMarketSummary;
        }).catch(() => {
            etfMarketLoading = false;
            if (!etfMarketSummary) {
                etfMarketSummary = buildEtfMarketSummaryFromSources({}, {}, {});
            }
            if (state.open && state.wingOpen && state.wingMode === 'etf') {
                renderEtfEncyclopedia();
            }
            return etfMarketSummary;
        });
    }

    function openEtfBoard(subTab, filterQuery) {
        if (subTab) etfSubTab = subTab;
        if (typeof filterQuery === 'string') {
            etfMktQuery = filterQuery;
            etfMktType = 'all';
        }
        state.wingOpen = true;
        state.wingMode = 'etf';
        saveState();
        renderAll();
        ensureEtfMarketSummaryLoaded();
    }

    function renderEtfEncyclopedia() {
        const wrap = document.getElementById('fsWingEtfWrap');
        if (!wrap) return;

        const sum = etfMarketSummary;
        const isLoading = !sum && etfMarketLoading;
        const totalTxt = sum ? `${sum.total.toLocaleString('zh-TW')} 檔` : (isLoading ? '同步中…' : '—');
        const stockCnt = sum ? sum.stockCount : 0;
        const bondCnt = sum ? sum.bondCount : 0;
        const otherCnt = sum ? sum.otherCount : 0;
        const updTxt = sum ? sum.updatedLabel : '自動同步中';

        const newArr = sum ? sum.newItems : [];
        const hasTrueNew = newArr.some(x => x.isNew);
        const newCountBadge = sum
            ? (hasTrueNew ? `本月 +${newArr.length} 檔` : `近期 ${newArr.length} 檔`)
            : '載入中…';
        const newHeadTitle = sum ? sum.newModeLabel : '🆕 本月新增掛牌 ETF';

        const newChipsHtml = newArr.length > 0
            ? newArr.slice(0, 8).map(x => {
                const chipLabel = x.name ? `${x.code} ${x.name}` : x.code;
                return `<button type="button" class="fst-etf-new-btn" data-etf-jump="${escHtml(x.code)}" title="點擊前往全市場速查查看 ${escHtml(chipLabel)}">${escHtml(chipLabel)}</button>`;
            }).join('')
            : `<span style="font-size:10.5px;color:var(--fst-sub);">尚無新增掛牌資料</span>`;

        const subtabs = [
            { id: 'origin', label: '🏛️ 定義與由來' },
            { id: 'types',  label: '🗂️ 台灣 ETF 種類' },
            { id: 'nav',    label: '🧩 淨值與成分組成' },
            { id: 'div',    label: '💎 配息來源與發放' },
            { id: 'market', label: '🆕 新增與全市場速查' }
        ];

        let bodyHtml = '';

        if (etfSubTab === 'origin') {
            bodyHtml = `
                <div class="fst-etf-intro">
                    <strong>理解：</strong><strong>ETF ＝ Exchange Traded Fund（指數股票型基金）</strong>。簡單說就是把「一籃子數十家公司的股票或債券」打包成一檔基金，放到股票交易所裡，讓你用買一張股票的方式，一次買下整個市場！
                </div>

                <div class="fst-etf-sec">🔤 英文全名三字拆解</div>
                <div class="fst-etf-g3">
                    <div class="fst-etf-card is-g">
                        <h4><span>Exchange</span><span class="fst-etf-pill-g">交易所</span></h4>
                        <div>在證交所／櫃買中心掛牌，價格公開透明、受主管機關監管。</div>
                    </div>
                    <div class="fst-etf-card is-b">
                        <h4><span>Traded</span><span class="fst-etf-pill-b">隨時買賣</span></h4>
                        <div>盤中每秒都有報價，像買台積電一樣隨時可下單，不用等收盤結算。</div>
                    </div>
                    <div class="fst-etf-card is-y">
                        <h4><span>Fund</span><span class="fst-etf-pill-y">共同基金</span></h4>
                        <div>本質是一籃子分散持股，由投信依規則自動汰弱留強，單一公司倒閉不怕歸零。</div>
                    </div>
                </div>

                <div class="fst-etf-sec">⏳ 誕生由來與為什麼需要 ETF？</div>
                <div class="fst-etf-g3">
                    <div class="fst-etf-card">
                        <h4>1976｜指數基金誕生</h4>
                        <div>約翰・柏格（Vanguard）發現多數高收費主動基金長期跑輸大盤，推出低成本追蹤大盤的指數基金。</div>
                    </div>
                    <div class="fst-etf-card">
                        <h4>1993｜首檔 ETF（SPY）</h4>
                        <div>美國推出第一檔可在交易所盤中買賣的 S&amp;P 500 ETF，徹底解決傳統基金一天只能交易一次的痛點。</div>
                    </div>
                    <div class="fst-etf-card">
                        <h4>2003｜台灣 0050 掛牌</h4>
                        <div>元大台灣50開啟台灣 ETF 時代；2025 年更進一步開放「主動式 ETF」，成為台灣最主流的理財工具。</div>
                    </div>
                </div>

                <div class="fst-etf-sec">⚙️ 核心運作原理（為什麼市價不會亂飄？）</div>
                <div class="fst-etf-g2">
                    <div class="fst-etf-card is-g">
                        <h4><span>二級市場（一般投資人）</span><span class="fst-etf-pill-g">買賣市價</span></h4>
                        <div>我們在券商 App 下單，其實是跟其他投資人互買互賣，成交價叫做「<strong>市價</strong>」。</div>
                    </div>
                    <div class="fst-etf-card is-b">
                        <h4><span>一級市場（造市商 ↔ 投信）</span><span class="fst-etf-pill-b">實物申贖淨值</span></h4>
                        <div>當市價比真實「<strong>淨值</strong>」貴（溢價）時，造市商會向投信申購新單位到市場賣出套利，自動把市價壓回淨值！</div>
                    </div>
                </div>`;
        } else if (etfSubTab === 'types') {
            bodyHtml = `
                <div class="fst-etf-intro">
                    <strong>理解：</strong>台灣掛牌 ETF 涵蓋股票、債券與期貨等超過兩百檔，但核心可歸納為 <strong>6 大類型</strong>。先分清楚你買的是「衝成長」、「領現金流」還是「避險債券」，才不會拿高股息去比爆發力、或拿槓桿 ETF 當長期存股！
                </div>
                <div class="fst-etf-g3">
                    <div class="fst-etf-card is-g">
                        <h4><span>📈 市值型（大盤成長）</span><span class="fst-etf-pill-g">核心首選</span></h4>
                        <div>按公司市值挑最大龍頭，長期跟著國家經濟成長。</div>
                        <div style="color:var(--fst-sub);">代表：<strong>0050、006208、00922</strong></div>
                    </div>
                    <div class="fst-etf-card is-y">
                        <h4><span>💎 高股息型（現金流）</span><span class="fst-etf-pill-y">領息防禦</span></h4>
                        <div>篩選高殖利率與穩定配息企業，適合退休或現金流需求。</div>
                        <div style="color:var(--fst-sub);">代表：<strong>0056、00878、00919</strong></div>
                    </div>
                    <div class="fst-etf-card is-b">
                        <h4><span>🚀 產業／主題型</span><span class="fst-etf-pill-b">衛星衝刺</span></h4>
                        <div>聚焦半導體、AI、高含積量或金融單一產業，漲跌彈性大。</div>
                        <div style="color:var(--fst-sub);">代表：<strong>0052、00891、00881</strong></div>
                    </div>
                    <div class="fst-etf-card is-b">
                        <h4><span>🪙 債券型 ETF</span><span class="fst-etf-pill-b">降波避險</span></h4>
                        <div>美債與投資級公司債，享<strong>免二代健保＋海外 750 萬免稅</strong>空間。</div>
                        <div style="color:var(--fst-sub);">代表：<strong>00679B、00937B</strong></div>
                    </div>
                    <div class="fst-etf-card is-g">
                        <h4><span>🌍 海外／跨國型</span><span class="fst-etf-pill-g">分散全球</span></h4>
                        <div>用台幣直接買進美國 S&amp;P 500、那斯達克或日本龍頭企業。</div>
                        <div style="color:var(--fst-sub);">代表：<strong>00646、00662、00757</strong></div>
                    </div>
                    <div class="fst-etf-card is-r">
                        <h4><span>⚡ 主動／槓反／期貨</span><span class="fst-etf-pill-r">進階留意</span></h4>
                        <div>主動選股（代碼尾碼 A）、正 2／反 1 與黃金原油期貨，<strong>反 1 與期貨有耗損不宜長抱</strong>。</div>
                        <div style="color:var(--fst-sub);">代表：<strong>00631L、主動式 A 尾碼</strong></div>
                    </div>
                </div>`;
        } else if (etfSubTab === 'nav') {
            const s = ETF_NAV_SAMPLES[etfNavSample] || ETF_NAV_SAMPLES['00919'];
            const pFace = (s.face / s.nav) * 100;
            const pEq = (s.eq / s.nav) * 100;
            const pCap = (s.cap / s.nav) * 100;
            bodyHtml = `
                <div class="fst-etf-intro">
                    <strong>理解：</strong>台灣投信每天收盤後都會公告 ETF 的<strong>淨值（NAV）三大組成</strong>：<strong>「基本面額 ＋ 收益平準金 ＋ 資本損益平準金」</strong>。這也是系統 <code>SYS_08</code> 用 8/31 兩個水桶推估未來一年配息的核心依據！
                </div>

                <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                    <span style="font-size:11px;font-weight:800;color:var(--fst-sub);">切換範例透視：</span>
                    <button type="button" class="fst-mini-chip ${etfNavSample==='00919'?'is-active':''}" data-nav-sample="00919">00919 高股息</button>
                    <button type="button" class="fst-mini-chip ${etfNavSample==='0050'?'is-active':''}" data-nav-sample="0050">0050 市值型</button>
                    <button type="button" class="fst-mini-chip ${etfNavSample==='00922'?'is-active':''}" data-nav-sample="00922">00922 半年配</button>
                </div>

                <div class="fst-etf-card">
                    <h4><span>${escHtml(s.name)}</span><strong style="color:var(--etf-g-tx);">淨值 $${s.nav.toFixed(2)}</strong></h4>
                    <div class="fst-etf-nav-bar">
                        <div class="fst-etf-nav-seg" style="width:${Math.max(14, pFace)}%;background:rgba(35,48,41,0.12);color:var(--fst-ink);">面額 $${s.face.toFixed(2)}</div>
                        <div class="fst-etf-nav-seg" style="width:${Math.max(14, pEq)}%;background:rgba(94,148,118,0.30);color:var(--etf-g-tx);">收益 $${s.eq.toFixed(2)}</div>
                        <div class="fst-etf-nav-seg" style="width:${Math.max(18, pCap)}%;background:rgba(196,148,66,0.30);color:var(--etf-y-tx);">資本損益 $${s.cap.toFixed(2)}</div>
                    </div>
                    <div style="font-size:10.5px;color:var(--fst-sub);margin-top:2px;">💡 ${escHtml(s.note)}</div>
                </div>

                <div class="fst-etf-g3">
                    <div class="fst-etf-card">
                        <h4>① 基本面額（發行價）</h4>
                        <div>ETF 募集時的起始定價（常見 10 / 15 / 20 元），屬於原始本金，<strong>不能拿來配息</strong>。</div>
                    </div>
                    <div class="fst-etf-card is-g">
                        <h4>② 收益平準金（桶 A）</h4>
                        <div>包含成分股發的現金股利（54C）與新資金防稀釋提撥，是<strong>最穩定的第一層配息水桶</strong>。</div>
                    </div>
                    <div class="fst-etf-card is-y">
                        <h4>③ 資本損益平準金（桶 B）</h4>
                        <div>成分股上漲帶來的價差（76）；<strong>只有大於 0 且淨值高於面額時</strong>，才有機會提撥部分配息！</div>
                    </div>
                </div>

                <div class="fst-etf-sec">⚖️ 成分股權重與定期換股</div>
                <div class="fst-etf-g2">
                    <div class="fst-etf-card">
                        <h4>加權方式決定個性</h4>
                        <div><strong>市值加權</strong>（強者恆強、如台積電權重高）vs <strong>殖利率加權</strong>（高息股佔比高）vs <strong>單一持股上限（如 30% 條款）</strong>防止過度集中。</div>
                    </div>
                    <div class="fst-etf-card">
                        <h4>自動汰弱留強機制</h4>
                        <div>每年依指數規則定期審核 1～4 次，獲利衰退或不符合條件的公司會被自動踢除，換進新強者。</div>
                    </div>
                </div>`;
        } else if (etfSubTab === 'div') {
            bodyHtml = `
                <div class="fst-etf-intro">
                    <strong>理解：</strong>領到 ETF 配息通知書時，會發現金額被拆成好幾項！不同來源的<strong>課稅與二代健保規則完全不同</strong>，看懂下表就能避開冤枉稅，並掌握除息到入帳的 5 個關鍵日子。
                </div>

                <div class="fst-etf-sec">🧾 台灣 ETF 四大配息來源與稅費對照</div>
                <div class="fst-etf-tbl-wrap" style="max-height:none;">
                    <table class="fst-etf-tbl">
                        <thead>
                            <tr><th>配息來源項目</th><th>所得稅（綜所稅）</th><th>二代健保（2.11%）</th><th>核心重點</th></tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td><strong>54C 國內股利所得</strong></td>
                                <td><span class="fst-etf-pill-y">需計入（8.5% 抵減）</span></td>
                                <td><span class="fst-etf-pill-r">單筆 ≧ 2 萬扣 2.11%</span></td>
                                <td>成分股真正發的股利，小資族報稅反而可退稅</td>
                            </tr>
                            <tr>
                                <td><strong>收益平準金</strong></td>
                                <td><span class="fst-etf-pill-g">免稅</span></td>
                                <td><span class="fst-etf-pill-g">免扣</span></td>
                                <td>防新資金稀釋配息用，高稅率族群最愛</td>
                            </tr>
                            <tr>
                                <td><strong>國內資本利得（76）</strong></td>
                                <td><span class="fst-etf-pill-g">免稅</span></td>
                                <td><span class="fst-etf-pill-g">免扣</span></td>
                                <td>成分股換股賺的價差，台灣目前停徵證所稅</td>
                            </tr>
                            <tr>
                                <td><strong>海外所得／美債息</strong></td>
                                <td><span class="fst-etf-pill-b">海外 750 萬免稅額</span></td>
                                <td><span class="fst-etf-pill-g">免扣</span></td>
                                <td>美債 ETF 領再多都不扣二代健保，節稅神隊友</td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div class="fst-etf-sec">📅 配息發放 5 步驟時間軸</div>
                <div class="fst-etf-steps">
                    <div class="fst-etf-step"><div class="fst-etf-step-num">① 評價日</div>月底（如 8/31）結算帳上水桶能配多少。</div>
                    <div class="fst-etf-step"><div class="fst-etf-step-num">② 公告日</div>月初公告預估每單位配息金額。</div>
                    <div class="fst-etf-step"><div class="fst-etf-step-num">③ 最後買進日</div><strong>除息前 1 天收盤前買進</strong>才領得到！</div>
                    <div class="fst-etf-step"><div class="fst-etf-step-num">④ 除息交易日</div>開盤先扣掉配息金額變成除息參考價。</div>
                    <div class="fst-etf-step"><div class="fst-etf-step-num">⑤ 股息發放日</div>約 3～4 週入帳；改同保管銀行省 $10 匯費！</div>
                </div>`;
        } else {
            // Sub-tab 5: 本月新增與全市場速查（完整呈現全部檔數，不截斷）
            const allItems = sum ? sum.items : [];
            const q = etfMktQuery.trim().toLowerCase();
            const filtered = allItems.filter(x => {
                if (etfMktType === 'new' && !x.isNew && !x.isRecentFallback) return false;
                if (etfMktType !== 'all' && etfMktType !== 'new' && x.type !== etfMktType) return false;
                if (q) {
                    const hay = `${x.code} ${x.name} ${x.freq}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            });
            const typePill = (t) => t === 'bond'
                ? '<span class="fst-etf-pill-b">債券型</span>'
                : (t === 'active' ? '<span class="fst-etf-pill-y">主動/期貨</span>' : '<span class="fst-etf-pill-g">股票型</span>');

            bodyHtml = `
                <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                    <input type="text" class="fst-etf-search" id="fsEtfMktSearch" placeholder="🔍 搜尋代碼或名稱（例：00919、0050、債、月配）" value="${escHtml(etfMktQuery)}">
                    <button type="button" class="fst-mini-chip ${etfMktType==='all'?'is-active':''}" data-mkt-type="all">全部 (${allItems.length})</button>
                    <button type="button" class="fst-mini-chip ${etfMktType==='new'?'is-active':''}" data-mkt-type="new">🆕 ${hasTrueNew ? '本月新增' : '近期掛牌'} (${newArr.length})</button>
                    <button type="button" class="fst-mini-chip ${etfMktType==='stock'?'is-active':''}" data-mkt-type="stock">股票 (${stockCnt})</button>
                    <button type="button" class="fst-mini-chip ${etfMktType==='bond'?'is-active':''}" data-mkt-type="bond">債券 (${bondCnt})</button>
                    <button type="button" class="fst-mini-chip ${etfMktType==='active'?'is-active':''}" data-mkt-type="active">主動/期貨 (${otherCnt})</button>
                </div>

                <div class="fst-etf-tbl-wrap">
                    <table class="fst-etf-tbl">
                        <thead>
                            <tr><th>代碼／名稱</th><th>分類</th><th>參考價</th><th>配息資訊</th><th>基金規模</th></tr>
                        </thead>
                        <tbody>
                            ${filtered.length > 0 ? filtered.map(x => {
                                const displayName = x.name ? escHtml(x.name) : '<span style="color:var(--fst-sub);">新掛牌 ETF（待補簡稱）</span>';
                                const pxStr = x.price > 0 ? `$${x.price.toFixed(2)}` : '—';
                                const divStr = formatEtfDivSummary(x.freq, x.lastDiv, x.lastEx);
                                return `
                                <tr>
                                    <td><strong>${escHtml(x.code)}</strong>${x.isNew ? ' <span class="fst-etf-pill-b">NEW</span>' : ''} <span style="margin-left:4px;">${displayName}</span></td>
                                    <td>${typePill(x.type)}</td>
                                    <td style="white-space:nowrap;font-weight:700;">${escHtml(pxStr)}</td>
                                    <td style="white-space:nowrap;">${escHtml(divStr)}</td>
                                    <td style="white-space:nowrap;">${escHtml(formatEtfAumYi(x.aumYi))}</td>
                                </tr>`;
                            }).join('') : `<tr><td colspan="5" style="text-align:center;color:var(--fst-sub);padding:14px;">查無符合「${escHtml(etfMktQuery)}」的 ETF</td></tr>`}
                        </tbody>
                    </table>
                </div>
                <div style="font-size:10.5px;color:var(--fst-sub);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
                    <span>共顯示 <strong>${filtered.length}</strong> 檔（表頭已固定，可直接上下捲動瀏覽全市場）</span>
                </div>

                <div class="fst-etf-actions">
                    <button type="button" class="fst-edu-go-btn" id="fsEtfGoSys07">↗ 前往 SYS_07 ETF 投資組合與估值</button>
                    <button type="button" class="fst-edu-go-btn" id="fsEtfGoSys08">↗ 前往 SYS_08 未來配息與水桶試算</button>
                </div>`;
        }

        wrap.innerHTML = `
            <div class="fst-etf-kpi-bar">
                <div class="fst-etf-kpi-box">
                    <div class="fst-etf-kpi-head">
                        <span>🇹🇼 目前台灣 ETF 總檔數（自動同步）</span>
                        <span>${escHtml(updTxt)}</span>
                    </div>
                    <div class="fst-etf-kpi-numrow">
                        <span class="fst-etf-kpi-big">${escHtml(totalTxt)}</span>
                        <span class="fst-etf-pill-g">股票 ${stockCnt}</span>
                        <span class="fst-etf-pill-b">債券 ${bondCnt}</span>
                        <span class="fst-etf-pill-y">主動/期貨 ${otherCnt}</span>
                    </div>
                </div>
                <div class="fst-etf-kpi-box">
                    <div class="fst-etf-kpi-head">
                        <span>${escHtml(newHeadTitle)}</span>
                        <strong style="color:var(--etf-b-tx);">${escHtml(newCountBadge)}</strong>
                    </div>
                    <div class="fst-etf-new-chips">${newChipsHtml}</div>
                </div>
            </div>

            <div class="fst-etf-subtabs">
                ${subtabs.map(t => `<button type="button" class="fst-etf-subtab ${etfSubTab===t.id?'is-active':''}" data-etf-sub="${t.id}">${t.label}</button>`).join('')}
            </div>

            <div class="fst-etf-body">${bodyHtml}</div>`;

        wrap.querySelectorAll('[data-etf-sub]').forEach(btn => {
            btn.addEventListener('click', () => {
                etfSubTab = btn.dataset.etfSub;
                renderEtfEncyclopedia();
            });
        });

        wrap.querySelectorAll('[data-etf-jump]').forEach(btn => {
            btn.addEventListener('click', () => {
                etfSubTab = 'market';
                etfMktType = 'all';
                etfMktQuery = btn.dataset.etfJump || '';
                renderEtfEncyclopedia();
            });
        });

        wrap.querySelectorAll('[data-nav-sample]').forEach(btn => {
            btn.addEventListener('click', () => {
                etfNavSample = btn.dataset.navSample;
                renderEtfEncyclopedia();
            });
        });

        const searchInp = document.getElementById('fsEtfMktSearch');
        if (searchInp) {
            searchInp.addEventListener('input', (e) => {
                const pos = e.target.selectionStart;
                etfMktQuery = e.target.value || '';
                renderEtfEncyclopedia();
                const nextInp = document.getElementById('fsEtfMktSearch');
                if (nextInp) {
                    nextInp.focus();
                    try { nextInp.setSelectionRange(pos, pos); } catch (_) {}
                }
            });
        }
        wrap.querySelectorAll('[data-mkt-type]').forEach(btn => {
            btn.addEventListener('click', () => {
                etfMktType = btn.dataset.mktType;
                renderEtfEncyclopedia();
            });
        });

        document.getElementById('fsEtfGoSys07')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
        document.getElementById('fsEtfGoSys08')?.addEventListener('click', () => openSys('8.ETF 未來配息與收益試算系統.html', 'WIN_SYS_08'));
    }

    function updateLeftToolHighlights() {
        const fxHit = checkFxAlertHit();
        document.querySelectorAll('#fsTodoToolGrid .fst-tool-grid-btn').forEach(btn => {
            const t = btn.dataset.swtool;
            const isAct = (activeTool === t);
            btn.classList.toggle('is-active', isAct);
            btn.classList.toggle('is-alert', t === 'fx' && fxHit && !isAct);
        });
        document.querySelectorAll('#fsTodoLearnDock .fst-learn-btn[data-educat]').forEach(btn => {
            const cat = btn.dataset.educat;
            const isCatAct = !!(state.wingOpen && state.wingMode === 'edu' && activeEduCat === cat);
            btn.classList.toggle('is-active', isCatAct);
        });
        const etfRailBtn = document.getElementById('fsTodoOpenEtfBtn');
        if (etfRailBtn) {
            etfRailBtn.classList.toggle('is-active', !!(state.wingOpen && state.wingMode === 'etf'));
        }
        updateToolHandleMeta();
    }

    async function ensureFxLoaded(force = false) {
        if (fxFetching) return;
        if (!force) {
            try {
                const raw = localStorage.getItem(FX_CACHE_KEY);
                if (raw) {
                    const p = JSON.parse(raw);
                    if (p && p.rates && (Date.now() - (p.fetchedAt || 0)) < 60 * 60 * 1000) {
                        fxRates = p.rates;
                        fxUpdatedAt = p.fetchedAt;
                        updateLeftToolHighlights();
                        if (activeTool === 'fx') renderToolBody(); if (state.wingOpen && state.wingMode === 'edu' && eduViewMode === 'lesson' && activeEdu === 'fx') renderEduBody();
                        return;
                    }
                }
            } catch (_) {}
        }
        fxFetching = true;
        try {
            const res = await fetch('https://open.er-api.com/v6/latest/TWD', { cache: 'no-store' });
            const data = await res.json();
            if (data && data.rates && data.rates.USD) {
                fxRates = data.rates;
                fxUpdatedAt = Date.now();
                try {
                    localStorage.setItem(FX_CACHE_KEY, JSON.stringify({ fetchedAt: fxUpdatedAt, rates: fxRates }));
                } catch (_) {}
                if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') {
                    window.HeroTickerEngine.refresh();
                }
            }
        } catch (_) {}
        fxFetching = false;
        updateLeftToolHighlights();
        if (activeTool === 'fx') renderToolBody(); if (state.wingOpen && state.wingMode === 'edu' && eduViewMode === 'lesson' && activeEdu === 'fx') renderEduBody();
    }

    function getFilteredEduList(cat, query, lvl) {
        const q = String(query || '').trim().toLowerCase();
        const lv = lvl || 'all';
        return EDU_CATALOG.filter(item => {
            if (lv !== 'all' && item.lvl !== lv) return false;
            if (q) {
                const lm = EDU_LVL_META[item.lvl];
                const hay = (item.label + ' ' + item.title + ' ' + item.desc + ' ' + item.sys + ' ' + item.kw + ' ' + (lm ? lm.text : '')).toLowerCase();
                return hay.includes(q);
            }
            if (cat === 'all') return true;
            if (cat === 'fav') return eduPins.includes(item.id);
            return item.cat === cat;
        });
    }

    function openEduCategory(cat) {
        const targetCat = cat || 'all';
        if (state.wingOpen && state.wingMode === 'edu' && activeEduCat === targetCat && (targetCat === 'all' ? eduViewMode === 'library' : true)) {
            setWingOpen(false);
            updateLeftToolHighlights();
            return;
        }
        activeEduCat = targetCat;
        activeEduLvl = 'all';
        eduSearchQuery = '';
        const inp = document.getElementById('fsWingEduSearch');
        if (inp) inp.value = '';
        if (targetCat === 'all') {
            eduViewMode = 'library';
        } else {
            eduViewMode = 'lesson';
            const list = getFilteredEduList(targetCat, '', 'all');
            if (list.length && !list.some(x => x.id === activeEdu)) {
                activeEdu = list[0].id;
            }
        }
        if (!state.wingOpen) {
            setWingOpen(true, 'edu');
        } else {
            state.wingMode = 'edu';
            saveState();
            renderCalWing();
        }
        updateLeftToolHighlights();
    }

    function openEduInWing(eduId) {
        const target = eduId || activeEdu || 'edu_pledge';
        const item = EDU_MAP[target];
        activeEdu = target;
        eduViewMode = 'lesson';
        if (item && activeEduCat !== 'fav' && activeEduCat !== 'all') activeEduCat = item.cat;
        if (!state.wingOpen) {
            setWingOpen(true, 'edu');
        } else {
            state.wingMode = 'edu';
            saveState();
            renderCalWing();
        }
        updateLeftToolHighlights();
    }

    function openToolPanel(toolId) {
        const target = (toolId === 'toolbox' || !toolId) ? (activeTool || 'calc') : toolId;
        if (target.startsWith('edu_') || EDU_MAP[target]) {
            openEduInWing(target);
            return;
        }
        toolDrawerOpen = true;
        if (activeTool === target) {
            closeToolPanel(false);
            return;
        }
        activeTool = target;
        const panel = document.getElementById('fsTodoToolPanel');
        const listEl = document.getElementById('fsTodoList');
        const foot = document.getElementById('fsTodoFootLink');
        if (panel) panel.classList.add('is-open');
        if (listEl) listEl.style.display = 'none';
        if (foot) foot.style.display = 'none';
        renderToolSwitcher();
        updateLeftToolHighlights();
        renderToolBody();
        if (activeTool === 'fx') ensureFxLoaded(false);
    }

    function closeToolPanel(collapseDrawer = true) {
        const hadTool = !!activeTool;
        activeTool = null;
        if (collapseDrawer) toolDrawerOpen = false;
        const panel = document.getElementById('fsTodoToolPanel');
        const listEl = document.getElementById('fsTodoList');
        if (panel) panel.classList.remove('is-open');
        if (listEl) listEl.style.display = '';
        updateLeftToolHighlights();
        if (hadTool) renderList();
    }

    function toggleToolDrawer() {
        if (toolDrawerOpen) {
            closeToolPanel(true);
        } else {
            toolDrawerOpen = true;
            renderToolSwitcher();
            updateLeftToolHighlights();
        }
    }

    function renderToolSwitcher() {
        const grid = document.getElementById('fsTodoToolGrid');
        if (!grid) return;
        const fxHit = checkFxAlertHit();
        grid.innerHTML = ALL_TOOLS.map(t => {
            const isAct = activeTool === t.id;
            const isAlert = (t.id === 'fx' && fxHit && !isAct);
            return `<button type="button" class="fst-tool-grid-btn ${isAct ? 'is-active' : ''} ${isAlert ? 'is-alert' : ''}" data-swtool="${t.id}">${t.label}</button>`;
        }).join('');
        grid.querySelectorAll('[data-swtool]').forEach(b => {
            b.addEventListener('click', () => {
                openToolPanel(b.dataset.swtool);
            });
        });
    }

    function evalCalcSafe(expr) {
        const clean = String(expr || '').replace(/[^0-9+\-*/().\s]/g, '');
        if (!clean.trim()) return null;
        try {
            const val = Function('"use strict"; return (' + clean + ')')();
            return (typeof val === 'number' && isFinite(val)) ? val : null;
        } catch (_) { return null; }
    }

    function handleCalcInput(k) {
        if (k === 'C') { toolState.calcVal = '0'; toolState.calcExpr = ''; }
        else if (k === 'BS') {
            toolState.calcVal = toolState.calcVal.length > 1 ? toolState.calcVal.slice(0, -1) : '0';
        } else if (k === '%') {
            const v = evalCalcSafe(toolState.calcVal);
            if (v !== null) toolState.calcVal = String(Number((v / 100).toFixed(6)));
        } else if (k === '/12' || k === '*12' || k === '*1.05') {
            const v = evalCalcSafe(toolState.calcVal);
            if (v !== null) {
                const res = k === '/12' ? v / 12 : (k === '*12' ? v * 12 : v * 1.05);
                toolState.calcExpr = `${v} ${k}`;
                toolState.calcVal = String(Number(res.toFixed(2)));
            }
        } else if (k === '=') {
            const v = evalCalcSafe(toolState.calcVal);
            if (v !== null) {
                const resStr = String(Number(v.toFixed(4)));
                toolState.calcHistory.unshift(`${toolState.calcVal} = ${resStr}`);
                if (toolState.calcHistory.length > 3) toolState.calcHistory.pop();
                toolState.calcExpr = toolState.calcVal + ' =';
                toolState.calcVal = resStr;
            }
        } else if (k === 'COPY') {
            try { navigator.clipboard.writeText(toolState.calcVal); } catch (_) {}
            return;
        } else {
            if (toolState.calcVal === '0' && /^[0-9]$/.test(k)) toolState.calcVal = k;
            else toolState.calcVal += k;
        }
        if (activeTool === 'calc') renderToolBody();
    }

        function fmtCommaNum(val) {
        if (val === '' || val === null || val === undefined) return '';
        const clean = String(val).replace(/,/g, '');
        if (!/^-?\d*\.?\d*$/.test(clean) || clean === '-' || clean === '.') return clean;
        const neg = clean.startsWith('-');
        const unsigned = neg ? clean.slice(1) : clean;
        const parts = unsigned.split('.');
        parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        return (neg ? '-' : '') + parts.join('.');
    }

    function applyCommaFormattingIn(container) {
        if (!container) return;
        container.querySelectorAll('input[data-comma="1"]').forEach(inp => {
            if (document.activeElement === inp) return;
            const raw = String(inp.value || '').replace(/,/g, '');
            if (raw !== '') inp.value = fmtCommaNum(raw);
        });
    }

    function bindCommaBehavior(inp) {
        if (!inp || inp.dataset.commaBound) return;
        inp.dataset.commaBound = '1';
        inp.addEventListener('blur', () => {
            const raw = String(inp.value || '').replace(/,/g, '').replace(/[^0-9.\-]/g, '');
            inp.value = raw !== '' ? fmtCommaNum(raw) : '';
        });
    }

    function arrangeEduTwoColumn(container) {
        if (!container) return;
        const kids = Array.from(container.children);
        const topNodes = [], inNodes = [], outNodes = [], footNodes = [];
        kids.forEach(el => {
            if (el.classList.contains('fst-t-subtabs') || el.classList.contains('fst-edu-intro')) {
                topNodes.push(el);
            } else if (el.classList.contains('fst-edu-go-row')) {
                footNodes.push(el);
            } else if (el.classList.contains('fst-t-grid2') || el.classList.contains('fst-t-field')) {
                inNodes.push(el);
            } else {
                outNodes.push(el);
            }
        });
        if (!inNodes.length || !outNodes.length) return;
        const cols = document.createElement('div');
        cols.className = 'fst-edu-cols';
        const colIn = document.createElement('div');
        colIn.className = 'fst-edu-col-in';
        inNodes.forEach(n => colIn.appendChild(n));
        const colOut = document.createElement('div');
        colOut.className = 'fst-edu-col-out';
        outNodes.forEach(n => colOut.appendChild(n));
        cols.appendChild(colIn);
        cols.appendChild(colOut);
        if (typeof container.replaceChildren === 'function') {
            container.replaceChildren(...topNodes, cols, ...footNodes);
        } else {
            while (container.firstChild) container.removeChild(container.firstChild);
            topNodes.forEach(n => container.appendChild(n));
            container.appendChild(cols);
            footNodes.forEach(n => container.appendChild(n));
        }
    }

    let _isLiveTypingPatch = false;
    let _renderTargetMode = 'tool'; // 'tool' (#fsTodoToolBody) | 'edu' (#fsWingEduBody)

    function renderToolBodyLive() {
        const activeEl = document.activeElement;
        const eduEl = document.getElementById('fsWingEduBody');
        const toolEl = document.getElementById('fsTodoToolBody');
        const isInEdu = !!(activeEl && eduEl && eduEl.contains(activeEl));
        const body = isInEdu ? eduEl : toolEl;
        const curKey = isInEdu ? activeEdu : activeTool;
        if (!body || !curKey) return;
        const activeId = (activeEl && body.contains(activeEl)) ? activeEl.id : null;
        if (!activeId) {
            if (isInEdu) renderEduBody();
            else renderToolBody();
            return;
        }
        const prevScroll = body.scrollTop;
        const tmp = document.createElement('div');
        _isLiveTypingPatch = true;
        _renderTargetMode = isInEdu ? 'edu' : 'tool';
        window.__fstTmpToolBody = tmp;
        try {
            _renderToolBodyInner();
            if (isInEdu) arrangeEduTwoColumn(tmp);
        } finally {
            _isLiveTypingPatch = false;
            _renderTargetMode = 'tool';
            window.__fstTmpToolBody = null;
        }
        // Patch ONLY result/display blocks that do NOT contain the active input
        const liveCards = body.querySelectorAll('.fst-t-card, .fst-edu-formula, .fst-edu-intro, .fst-edu-status, .fst-pct-bar');
        const nextCards = tmp.querySelectorAll('.fst-t-card, .fst-edu-formula, .fst-edu-intro, .fst-edu-status, .fst-pct-bar');
        if (liveCards.length === nextCards.length && liveCards.length > 0) {
            for (let i = 0; i < liveCards.length; i++) {
                if (liveCards[i].contains(activeEl)) continue;
                liveCards[i].className = nextCards[i].className;
                liveCards[i].innerHTML = nextCards[i].innerHTML;
            }
        }
        // Also update non-input readouts inside .fst-t-grid2 (like '買進總成本（含費）')
        const liveFields = body.querySelectorAll('.fst-t-field > div:not(:has(input)):not(:has(select))');
        const nextFields = tmp.querySelectorAll('.fst-t-field > div:not(:has(input)):not(:has(select))');
        if (liveFields.length === nextFields.length) {
            for (let i = 0; i < liveFields.length; i++) {
                liveFields[i].innerHTML = nextFields[i].innerHTML;
            }
        }
        // Sync any twin input (e.g., hidden/other field sharing state) that isn't focused
        const liveInputs = body.querySelectorAll('input[id]');
        const nextInputsMap = {};
        tmp.querySelectorAll('input[id]').forEach(ni => { nextInputsMap[ni.id] = ni.value; });
        liveInputs.forEach(li => {
            if (li === activeEl) return;
            if (Object.prototype.hasOwnProperty.call(nextInputsMap, li.id)) {
                const nv = nextInputsMap[li.id];
                if (li.dataset.comma === '1') li.value = fmtCommaNum(nv);
                else li.value = nv;
            }
        });
        body.scrollTop = prevScroll;
    }

    function normalizeToolInputVal(el) {
        if (!el) return '';
        if (el.dataset.comma === '1') {
            const pos = el.selectionStart || 0;
            const before = el.value.slice(0, pos);
            const digitsBefore = before.replace(/,/g, '').length;
            const raw = el.value.replace(/,/g, '').replace(/[^0-9.\-]/g, '');
            const formatted = fmtCommaNum(raw);
            if (el.value !== formatted) {
                el.value = formatted;
                // Restore caret right after the same count of non-comma chars
                let newPos = 0, seen = 0;
                while (newPos < formatted.length && seen < digitsBefore) {
                    if (formatted[newPos] !== ',') seen++;
                    newPos++;
                }
                try { el.setSelectionRange(newPos, newPos); } catch (_) {}
            }
            return raw;
        }
        return el.value;
    }

    function _renderToolBodyInner() {
        const isEduPass = (_renderTargetMode === 'edu');
        const curToolKey = isEduPass ? activeEdu : activeTool;
        const body = _isLiveTypingPatch
            ? window.__fstTmpToolBody
            : document.getElementById(isEduPass ? 'fsWingEduBody' : 'fsTodoToolBody');
        const _gEl = (id) => _isLiveTypingPatch ? null : (body ? body.querySelector('#' + id) : document.getElementById(id));
        if (!body || !curToolKey) return;

        // 1. 📊 股票／ETF 買賣損益＋攤平
        if (curToolKey === 'pnl') {
            const isTrade = toolState.pnlMode === 'trade';
            let inner = `<div class="fst-edu-intro"><strong>理解：</strong>台股買賣除了價差，還要扣手續費（0.1425% × 券商折數）與賣出證交稅（ETF 0.1%／個股 0.3%）；切換「加碼攤平」可秒算補倉後的新平均成本！</div><div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${isTrade ? 'is-active' : ''}" data-pm="trade">買賣損益</button>
                <button type="button" class="fst-mini-chip ${!isTrade ? 'is-active' : ''}" data-pm="avg">加碼攤平</button>
            </div>`;
            if (isTrade) {
                const buy = parseFloat(toolState.pnlBuy) || 0;
                const sell = parseFloat(toolState.pnlSell) || 0;
                const lots = parseFloat(toolState.pnlLots) || 0;
                const disc = (parseFloat(toolState.pnlDisc) || 2.8) / 10;
                const taxRate = toolState.pnlType === 'etf' ? 0.001 : 0.003;
                const shares = lots * 1000;
                const buyAmt = buy * shares;
                const sellAmt = sell * shares;
                const buyFee = buyAmt > 0 ? Math.max(20, Math.floor(buyAmt * 0.001425 * disc)) : 0;
                const sellFee = sellAmt > 0 ? Math.max(20, Math.floor(sellAmt * 0.001425 * disc)) : 0;
                const tax = sellAmt > 0 ? Math.floor(sellAmt * taxRate) : 0;
                const totalCost = buyAmt + buyFee;
                const netSell = sellAmt - sellFee - tax;
                const netPnl = netSell - totalCost;
                const roi = totalCost > 0 ? (netPnl / totalCost) * 100 : 0;
                const bePx = buy > 0 ? buy * (1 + 0.001425 * disc) / (1 - 0.001425 * disc - taxRate) : 0;
                const cls = netPnl >= 0 ? 'fst-t-pos' : 'fst-t-neg';
                inner += `<div class="fst-t-grid2">
                    <div class="fst-t-field"><label>標的類型</label><select id="tPnlType"><option value="etf"${toolState.pnlType==='etf'?' selected':''}>ETF (稅 0.1%)</option><option value="stock"${toolState.pnlType==='stock'?' selected':''}>個股 (稅 0.3%)</option></select></div>
                    <div class="fst-t-field"><label>手續費折數 (如 2.8)</label><input id="tPnlDisc" type="number" step="0.1" value="${escHtml(toolState.pnlDisc)}"></div>
                    <div class="fst-t-field"><label>買進價格</label><input id="tPnlBuy" type="number" step="0.01" value="${escHtml(toolState.pnlBuy)}"></div>
                    <div class="fst-t-field"><label>賣出價格</label><input id="tPnlSell" type="number" step="0.01" value="${escHtml(toolState.pnlSell)}"></div>
                    <div class="fst-t-field"><label>張數 (1張=1000股)</label><input id="tPnlLots" type="number" step="0.1" value="${escHtml(toolState.pnlLots)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>預估淨損益</span><span class="fst-t-big ${cls}">${netPnl >= 0 ? '+' : '-'}$${Math.abs(Math.round(netPnl)).toLocaleString()} (${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%)</span></div>
                    <div class="fst-t-row"><span>買進總成本（含費）</span><strong>$${Math.round(totalCost).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>手續費＋證交稅</span><strong>$${Math.round(buyFee + sellFee + tax).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>損益兩平賣價</span><strong>$${bePx.toFixed(2)}</strong></div>
                </div>`;
            } else {
                const oPx = parseFloat(toolState.avgOldPx) || 0;
                const oL = parseFloat(toolState.avgOldLots) || 0;
                const aPx = parseFloat(toolState.avgAddPx) || 0;
                const aL = parseFloat(toolState.avgAddLots) || 0;
                const totL = oL + aL;
                const newAvg = totL > 0 ? ((oPx * oL + aPx * aL) / totL) : 0;
                const diffPct = (aPx > 0 && newAvg > 0) ? ((aPx - newAvg) / newAvg) * 100 : 0;
                inner += `<div class="fst-t-grid2">
                    <div class="fst-t-field"><label>目前均價</label><input id="tAvgOldPx" type="number" step="0.01" value="${escHtml(toolState.avgOldPx)}"></div>
                    <div class="fst-t-field"><label>目前張數</label><input id="tAvgOldLots" type="number" step="0.1" value="${escHtml(toolState.avgOldLots)}"></div>
                    <div class="fst-t-field"><label>打算加碼價格</label><input id="tAvgAddPx" type="number" step="0.01" value="${escHtml(toolState.avgAddPx)}"></div>
                    <div class="fst-t-field"><label>打算加碼張數</label><input id="tAvgAddLots" type="number" step="0.1" value="${escHtml(toolState.avgAddLots)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>攤平後新均價</span><span class="fst-t-big fst-t-pos">$${newAvg.toFixed(2)}</span></div>
                    <div class="fst-t-row"><span>加碼所需資金</span><strong>$${Math.round(aPx * aL * 1000).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>合計張數／總成本</span><strong>${totL.toFixed(1).replace(/\.0$/,'')} 張 · $${Math.round(newAvg * totL * 1000).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>加碼價距新均價</span><strong>${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(2)}%</strong></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-pm]').forEach(b => b.addEventListener('click', () => { toolState.pnlMode = b.dataset.pm; (isEduPass ? renderEduBody() : renderToolBody()); }));
            const bind = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) { bindCommaBehavior(el); el.addEventListener('input', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); } };
            const bindCh = (id, key) => { const el = _gEl(id); if (el) el.addEventListener('change', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); };
            bindCh('tPnlType', 'pnlType'); bind('tPnlDisc', 'pnlDisc'); bind('tPnlBuy', 'pnlBuy'); bind('tPnlSell', 'pnlSell'); bind('tPnlLots', 'pnlLots');
            bind('tAvgOldPx', 'avgOldPx'); bind('tAvgOldLots', 'avgOldLots'); bind('tAvgAddPx', 'avgAddPx'); bind('tAvgAddLots', 'avgAddLots');
            return;
        }

        // 2. 📈 配息／殖利率速算
        if (curToolKey === 'yield') {
            const px = parseFloat(toolState.yPx) || 0;
            const div = parseFloat(toolState.yDiv) || 0;
            const freq = parseInt(toolState.yFreq, 10) || 4;
            const lots = parseFloat(toolState.yLots) || 0;
            const annYield = px > 0 ? (div * freq / px) * 100 : 0;
            const singlePay = Math.round(div * lots * 1000);
            const annualPay = singlePay * freq;
            const overNhi = singlePay >= 20000;
            const nhiFee = overNhi ? Math.round(singlePay * 0.0211) : 0;
            const safeLots = div > 0 ? Math.floor(19999 / (div * 1000)) : 0;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>現金殖利率 ＝ 全年配息 ÷ 目前股價。輸入單次配息、配息頻率與張數，直接換算年化殖利率與平均每個月能加菜多少被動現金流！</div><div class="fst-t-grid2">
                <div class="fst-t-field"><label>目前股價</label><input id="tYPx" type="number" step="0.01" value="${escHtml(toolState.yPx)}"></div>
                <div class="fst-t-field"><label>單次每股配息</label><input id="tYDiv" type="number" step="0.01" value="${escHtml(toolState.yDiv)}"></div>
                <div class="fst-t-field"><label>配息頻率</label><select id="tYFreq">
                    <option value="12"${freq===12?' selected':''}>月配 (×12)</option>
                    <option value="4"${freq===4?' selected':''}>季配 (×4)</option>
                    <option value="2"${freq===2?' selected':''}>半年配 (×2)</option>
                    <option value="1"${freq===1?' selected':''}>年配 (×1)</option>
                </select></div>
                <div class="fst-t-field"><label>持有張數</label><input id="tYLots" type="number" step="0.1" value="${escHtml(toolState.yLots)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>預估年化殖利率</span><span class="fst-t-big fst-t-pos">${annYield.toFixed(2)}%</span></div>
                <div class="fst-t-row"><span>單次領息／年領總息</span><strong>$${singlePay.toLocaleString()} / $${annualPay.toLocaleString()}</strong></div>
                <div class="fst-t-row"><span>二代健保 (單筆 ≥ $20,000)</span><strong class="${overNhi ? 'fst-t-neg' : 'fst-t-pos'}">${overNhi ? `需扣約 $${nhiFee.toLocaleString()}` : '免扣補充保費 ✓'}</strong></div>
                <div class="fst-t-row"><span>免扣安全張數上限</span><strong>${safeLots} 張以內（投入約 $${Math.round(safeLots * px * 1000).toLocaleString()}）</strong></div>
            </div>`;
            const bind = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) { bindCommaBehavior(el); el.addEventListener('input', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); } };
            const bindCh = (id, key) => { const el = _gEl(id); if (el) el.addEventListener('change', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); };
            bind('tYPx', 'yPx'); bind('tYDiv', 'yDiv'); bindCh('tYFreq', 'yFreq'); bind('tYLots', 'yLots');
            return;
        }

        // 3. 💱 即時匯率（含目標到價提醒）
        if (curToolKey === 'fx') {
            const curObj = FX_CURRENCIES.find(c => c.code === toolState.fxCur) || FX_CURRENCIES[1];
            const rateToTwd = (fxRates && fxRates[curObj.code]) ? (1 / fxRates[curObj.code]) : 0;
            const fVal = parseFloat(toolState.fxForeign) || 0;
            const twdCalc = rateToTwd > 0 ? Math.round(fVal * rateToTwd) : 0;
            const tgtVal = fxAlerts[curObj.code] || '';
            const isHit = tgtVal && rateToTwd > 0 && rateToTwd <= Number(tgtVal);
            const updTxt = fxUpdatedAt ? new Date(fxUpdatedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : (fxFetching ? '更新中…' : '尚未載入');

            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>出國旅遊或投資美股／日股前，除了看即時匯率，善用下方「到價提醒」能在匯率跌到目標甜甜價時主動通知，分批換匯不買在最高點！</div><div class="fst-t-grid2">
                <div class="fst-t-field"><label>選擇外幣</label><select id="tFxCur">${FX_CURRENCIES.map(c => `<option value="${c.code}"${c.code===curObj.code?' selected':''}>${c.flag} ${c.code} ${c.name}</option>`).join('')}</select></div>
                <div class="fst-t-field"><label>輸入 ${curObj.code} 金額</label><input id="tFxAmt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.fxForeign)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>折合台幣 (TWD)</span><span class="fst-t-big fst-t-pos">NT$ ${twdCalc.toLocaleString()}</span></div>
                <div class="fst-t-row"><span>即期參考匯率 (1 ${curObj.code})</span><strong>${rateToTwd ? rateToTwd.toFixed(curObj.dec) + ' TWD' : '載入中…'}</strong></div>
                <div class="fst-t-row" style="margin-top:2px;">
                    <span>🎯 到價提醒 (${curObj.code} ≤)</span>
                    <div style="display:flex;gap:4px;align-items:center;">
                        <input id="tFxAlertInp" type="number" step="0.001" placeholder="例 0.210" value="${escHtml(tgtVal)}" style="width:78px;padding:3px 5px;border-radius:6px;border:1px solid var(--fst-line);background:var(--fst-input-bg);color:var(--fst-ink);font-size:11px;font-weight:700;">
                        ${isHit ? '<span class="fst-badge-pill fst-badge-pay">已到價!</span>' : ''}
                    </div>
                </div>
            </div>
            <div class="fst-t-card" style="gap:3px;">
                <div class="fst-t-row" style="font-size:10.5px;color:var(--fst-sub);"><span>常用外幣即時牌價（${updTxt}）</span><button type="button" class="fst-mini-chip" id="tFxRefreshBtn">↻ 更新</button></div>
                ${FX_CURRENCIES.map(c => {
                    const rv = (fxRates && fxRates[c.code]) ? (1 / fxRates[c.code]).toFixed(c.dec) : '--';
                    const hit = fxAlerts[c.code] && fxRates && fxRates[c.code] && (1 / fxRates[c.code]) <= Number(fxAlerts[c.code]);
                    return `<div class="fst-t-row"><span>${c.flag} ${c.code} ${c.name} ${hit ? '<span class="fst-badge-pill fst-badge-pay">到價</span>' : ''}</span><strong>${rv}</strong></div>`;
                }).join('')}
            </div>`;
            _gEl('tFxCur')?.addEventListener('change', (e) => { toolState.fxCur = normalizeToolInputVal(e.target); renderToolBodyLive(); });
            const _fxAmtEl = _gEl('tFxAmt'); if (_fxAmtEl) { bindCommaBehavior(_fxAmtEl); _fxAmtEl.addEventListener('input', () => { toolState.fxForeign = normalizeToolInputVal(_fxAmtEl); renderToolBodyLive(); }); }
            _gEl('tFxAlertInp')?.addEventListener('change', (e) => {
                const v = parseFloat(e.target.value);
                if (v > 0) fxAlerts[curObj.code] = v;
                else delete fxAlerts[curObj.code];
                try { localStorage.setItem(FX_ALERTS_KEY, JSON.stringify(fxAlerts)); } catch (_) {}
                updateLeftToolHighlights();
                if (window.HeroTickerEngine && typeof window.HeroTickerEngine.refresh === 'function') window.HeroTickerEngine.refresh();
                (isEduPass ? renderEduBody() : renderToolBody());
            });
            _gEl('tFxRefreshBtn')?.addEventListener('click', () => ensureFxLoaded(true));
            return;
        }

        // 4. 🏦 分期／複利快算
        if (curToolKey === 'compound') {
            const isLoan = toolState.cmpMode === 'loan';
            let inner = `<div class="fst-edu-intro"><strong>理解：</strong>複利的威力在於「本金生息、利息再生息」。同時輸入起始本金與每月定期投入金額，對比總投入成本與複利滾出的純獲利！</div><div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${isLoan ? 'is-active' : ''}" data-cm="loan">分期／貸款</button>
                <button type="button" class="fst-mini-chip ${!isLoan ? 'is-active' : ''}" data-cm="sip">定期定額複利</button>
            </div>`;
            if (isLoan) {
                const P = parseFloat(toolState.loanAmt) || 0;
                const r = (parseFloat(toolState.loanRate) || 0) / 100 / 12;
                const n = Math.max(1, parseInt(toolState.loanMonths, 10) || 12);
                const pmt = r > 0 ? (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1) : (P / n);
                const totalPay = pmt * n;
                const totalInt = Math.max(0, totalPay - P);
                inner += `<div class="fst-t-grid2">
                    <div class="fst-t-field"><label>總金額</label><input id="tLoanAmt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.loanAmt)}"></div>
                    <div class="fst-t-field"><label>年利率 (%)</label><input id="tLoanRate" type="number" step="0.1" value="${escHtml(toolState.loanRate)}"></div>
                    <div class="fst-t-field"><label>期數 (月)</label><input id="tLoanMonths" type="number" value="${escHtml(toolState.loanMonths)}"></div>
                    <div class="fst-t-field"><label>常用期數</label><div style="display:flex;gap:3px;flex-wrap:wrap;">${[12,24,36,84].map(m => `<button type="button" class="fst-mini-chip" data-lm="${m}">${m}期</button>`).join('')}</div></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>每月還款額</span><span class="fst-t-big fst-t-neg">$${Math.round(pmt).toLocaleString()}</span></div>
                    <div class="fst-t-row"><span>總利息支出</span><strong>$${Math.round(totalInt).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>本利總還款</span><strong>$${Math.round(totalPay).toLocaleString()}</strong></div>
                </div>`;
            } else {
                const init = parseFloat(toolState.sipInit) || 0;
                const mo = parseFloat(toolState.sipMonthly) || 0;
                const r = (parseFloat(toolState.sipRate) || 0) / 100 / 12;
                const yrs = Math.max(1, parseFloat(toolState.sipYears) || 10);
                const n = Math.round(yrs * 12);
                const fvInit = init * Math.pow(1 + r, n);
                const fvMo = r > 0 ? mo * ((Math.pow(1 + r, n) - 1) / r) : (mo * n);
                const totalFv = fvInit + fvMo;
                const totalIn = init + mo * n;
                const gain = totalFv - totalIn;
                inner += `<div class="fst-t-grid2">
                    <div class="fst-t-field"><label>單筆起始本金</label><input id="tSipInit" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.sipInit)}"></div>
                    <div class="fst-t-field"><label>每月定期投入</label><input id="tSipMo" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.sipMonthly)}"></div>
                    <div class="fst-t-field"><label>預期年化 (%)</label><input id="tSipRate" type="number" step="0.5" value="${escHtml(toolState.sipRate)}"></div>
                    <div class="fst-t-field"><label>投資年數</label><input id="tSipYrs" type="number" value="${escHtml(toolState.sipYears)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>期末總資產</span><span class="fst-t-big fst-t-pos">$${Math.round(totalFv).toLocaleString()}</span></div>
                    <div class="fst-t-row"><span>總投入本金</span><strong>$${Math.round(totalIn).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>複利總獲利</span><strong class="fst-t-pos">+$${Math.round(gain).toLocaleString()} (${totalIn > 0 ? (totalFv / totalIn).toFixed(2) : '0'}x)</strong></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-cm]').forEach(b => b.addEventListener('click', () => { toolState.cmpMode = b.dataset.cm; (isEduPass ? renderEduBody() : renderToolBody()); }));
            body.querySelectorAll('[data-lm]').forEach(b => b.addEventListener('click', () => { toolState.loanMonths = b.dataset.lm; (isEduPass ? renderEduBody() : renderToolBody()); }));
            const bind = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) { bindCommaBehavior(el); el.addEventListener('input', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); } };
            bind('tLoanAmt', 'loanAmt'); bind('tLoanRate', 'loanRate'); bind('tLoanMonths', 'loanMonths');
            bind('tSipInit', 'sipInit'); bind('tSipMo', 'sipMonthly'); bind('tSipRate', 'sipRate'); bind('tSipYrs', 'sipYears');
            return;
        }

        // 5. 🧮 小計算機（支援鍵盤）
        if (curToolKey === 'calc') {
            const keys = [
                { l: 'C', k: 'C', c: 'is-op' }, { l: '⌫', k: 'BS', c: 'is-op' }, { l: '%', k: '%', c: 'is-op' }, { l: '÷', k: '/', c: 'is-op' },
                { l: '7', k: '7' }, { l: '8', k: '8' }, { l: '9', k: '9' }, { l: '×', k: '*', c: 'is-op' },
                { l: '4', k: '4' }, { l: '5', k: '5' }, { l: '6', k: '6' }, { l: '−', k: '-', c: 'is-op' },
                { l: '1', k: '1' }, { l: '2', k: '2' }, { l: '3', k: '3' }, { l: '+', k: '+', c: 'is-op' },
                { l: '0', k: '0' }, { l: '.', k: '.' }, { l: '📋', k: 'COPY', c: 'is-op' }, { l: '=', k: '=', c: 'is-eq' }
            ];
            body.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                    <span style="font-size:11.5px;font-weight:900;color:var(--fst-ink);">🧮 快速計算機</span>
                    <button type="button" class="fst-mini-chip" id="tCalcCloseBtn">✕ 返回清單</button>
                </div>
                <div class="fst-calc-disp">
                    <div class="fst-calc-expr">${escHtml(toolState.calcExpr || '可直接用鍵盤輸入數字與四則運算')}</div>
                    <div class="fst-calc-val">${escHtml(toolState.calcVal)}</div>
                </div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                    <button type="button" class="fst-mini-chip" data-ck="/12">÷12 月費</button>
                    <button type="button" class="fst-mini-chip" data-ck="*12">×12 年費</button>
                    <button type="button" class="fst-mini-chip" data-ck="*1.05">×1.05 含稅</button>
                </div>
                <div class="fst-calc-pad">${keys.map(x => `<button type="button" class="fst-calc-key ${x.c || ''}" data-ck="${x.k}">${x.l}</button>`).join('')}</div>
                ${toolState.calcHistory.length ? `<div class="fst-t-card" style="font-size:10.5px;color:var(--fst-sub);">${toolState.calcHistory.map(h => `<div>${escHtml(h)}</div>`).join('')}</div>` : ''}`;
            _gEl('tCalcCloseBtn')?.addEventListener('click', () => closeToolPanel(true));
            body.querySelectorAll('[data-ck]').forEach(b => b.addEventListener('click', () => handleCalcInput(b.dataset.ck)));
            return;
        }

        // 6. ⏱️ 番茄鐘＋鬧鐘
        if (curToolKey === 'timer') {
            const mm = pad2(Math.floor(toolState.timerRemainSec / 60));
            const ss = pad2(toolState.timerRemainSec % 60);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>專注力跟財富一樣需要複利！用 25 分鐘番茄鐘隔絕干擾處理帳務或研究標的，或設定特定時間鬧鐘提醒開盤、繳款與重要行程。</div><div class="fst-t-card" style="align-items:center;gap:8px;padding:12px;">
                <div style="font-size:11px;font-weight:700;color:var(--fst-sub);">專注番茄倒數（縮成膠囊亦同步顯示）</div>
                <div style="font-size:34px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:0.03em;" id="tTimerReadout">${mm}:${ss}</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:center;">
                    <button type="button" class="fst-mini-chip" data-tp="25">25分</button>
                    <button type="button" class="fst-mini-chip" data-tp="15">15分</button>
                    <button type="button" class="fst-mini-chip" data-tp="5">5分</button>
                    <button type="button" class="fst-mini-chip" data-tp="1">1分測試</button>
                </div>
                <div style="display:flex;gap:6px;">
                    <button type="button" class="fst-btn is-primary" id="tTimerToggle">${toolState.timerRunning ? '暫停' : '開始倒數'}</button>
                    <button type="button" class="fst-btn" id="tTimerReset">重設</button>
                </div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>⏰ 指定時間小鬧鐘</span><label style="display:inline-flex;align-items:center;gap:4px;font-size:11px;cursor:pointer;"><input type="checkbox" id="tAlarmOn" ${toolState.alarmEnabled ? 'checked' : ''}> 啟用</label></div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>響鈴時間</label><input id="tAlarmTime" type="time" value="${escHtml(toolState.alarmTime)}"></div>
                    <div class="fst-t-field"><label>提醒文字</label><input id="tAlarmLabel" type="text" value="${escHtml(toolState.alarmLabel)}"></div>
                </div>
            </div>`;
            body.querySelectorAll('[data-tp]').forEach(b => b.addEventListener('click', () => {
                toolState.timerRunning = false;
                if (toolState.timerInterval) { clearInterval(toolState.timerInterval); toolState.timerInterval = null; }
                toolState.timerRemainSec = parseInt(b.dataset.tp, 10) * 60;
                updatePillTimerLabel();
                (isEduPass ? renderEduBody() : renderToolBody());
            }));
            _gEl('tTimerToggle')?.addEventListener('click', () => {
                if (toolState.timerRunning) {
                    toolState.timerRunning = false;
                    if (toolState.timerInterval) { clearInterval(toolState.timerInterval); toolState.timerInterval = null; }
                } else {
                    if (toolState.timerRemainSec <= 0) toolState.timerRemainSec = 25 * 60;
                    toolState.timerRunning = true;
                    toolState.timerInterval = setInterval(() => {
                        toolState.timerRemainSec = Math.max(0, toolState.timerRemainSec - 1);
                        updatePillTimerLabel();
                        const ro = _gEl('tTimerReadout');
                        if (ro) ro.textContent = `${pad2(Math.floor(toolState.timerRemainSec / 60))}:${pad2(toolState.timerRemainSec % 60)}`;
                        if (toolState.timerRemainSec <= 0) {
                            toolState.timerRunning = false;
                            clearInterval(toolState.timerInterval);
                            toolState.timerInterval = null;
                            updatePillTimerLabel();
                            playGentleChime();
                            alert('⏱️ 專注計時完成！起來伸展喝口水吧。');
                            if (curToolKey === 'timer') (isEduPass ? renderEduBody() : renderToolBody());
                        }
                    }, 1000);
                }
                updatePillTimerLabel();
                (isEduPass ? renderEduBody() : renderToolBody());
            });
            _gEl('tTimerReset')?.addEventListener('click', () => {
                toolState.timerRunning = false;
                if (toolState.timerInterval) { clearInterval(toolState.timerInterval); toolState.timerInterval = null; }
                toolState.timerRemainSec = 25 * 60;
                updatePillTimerLabel();
                (isEduPass ? renderEduBody() : renderToolBody());
            });
            _gEl('tAlarmOn')?.addEventListener('change', (e) => { toolState.alarmEnabled = e.target.checked; });
            _gEl('tAlarmTime')?.addEventListener('change', (e) => { toolState.alarmTime = e.target.value; toolState.alarmLastFired = ''; });
            _gEl('tAlarmLabel')?.addEventListener('input', (e) => { toolState.alarmLabel = e.target.value; });
            return;
        }

        // 7. 🎯 兩平階梯（最低回本價 ＋ 停利／停損價位表）
        if (curToolKey === 'be') {
            const isEtf = toolState.beType !== 'stock';
            const buy = Math.max(0.01, parseFloat(toolState.beBuy) || 23.5);
            const lots = Math.max(1, parseFloat(toolState.beLots) || 1);
            const disc = Math.max(0, Math.min(10, parseFloat(toolState.beDisc) || 2.8)) / 10;
            const feeRate = 0.001425 * disc;
            const taxRate = isEtf ? 0.001 : 0.003;
            const shares = lots * 1000;
            const buyCost = buy * shares * (1 + feeRate);
            const buyFee = Math.round(buy * shares * feeRate);
            const netFactor = 1 - feeRate - taxRate;
            const bePx = netFactor > 0 ? (buy * (1 + feeRate)) / netFactor : buy;
            const bePct = ((bePx - buy) / buy) * 100;
            const calcNetAt = (px) => {
                const sellGross = px * shares;
                return sellGross - sellGross * feeRate - sellGross * taxRate - buyCost;
            };
            const tpLevels = [5, 10, 15, 20, 30].map(p => {
                const px = buy * (1 + p / 100);
                const net = calcNetAt(px);
                return `<div class="fst-t-row"><span>+${p}% 停利 → <strong>${px.toFixed(2)}</strong></span><strong class="fst-t-pos">+$${Math.round(net).toLocaleString()}</strong></div>`;
            }).join('');
            const slLevels = [-5, -10, -15].map(p => {
                const px = buy * (1 + p / 100);
                const net = calcNetAt(px);
                return `<div class="fst-t-row"><span>${p}% 停損 → <strong>${px.toFixed(2)}</strong></span><strong class="fst-t-neg">${Math.round(net).toLocaleString()}</strong></div>`;
            }).join('');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買進股票後不是漲回買價就回本，必須先跨過手續費與證交稅的「損益兩平價」；下方同步展開停利（+5%～+30%）與停損（-5%～-20%）階梯價位方便掛單！</div><div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${isEtf?'is-active':''}" data-bt="etf">ETF（稅 0.1%）</button>
                <button type="button" class="fst-mini-chip ${!isEtf?'is-active':''}" data-bt="stock">個股（稅 0.3%）</button>
            </div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>買進價格（元）</label><input id="tBeBuy" type="number" step="0.05" value="${escHtml(toolState.beBuy)}"></div>
                <div class="fst-t-field"><label>買進張數</label><input id="tBeLots" type="number" step="1" min="1" value="${escHtml(toolState.beLots)}"></div>
                <div class="fst-t-field"><label>券商手續費折數</label><input id="tBeDisc" type="number" step="0.1" min="0" max="10" value="${escHtml(toolState.beDisc)}"></div>
                <div class="fst-t-field"><label>買進總成本（含費）</label><div style="padding:5px 7px;font-weight:800;font-size:12px;">$${Math.round(buyCost).toLocaleString()}</div></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>最低回本賣價（不虧錢）</span><span class="fst-t-big fst-t-pos">${bePx.toFixed(2)} 元</span></div>
                <div class="fst-t-row"><span>需上漲幅度 / 買進手續費</span><strong>+${bePct.toFixed(2)}% / $${buyFee.toLocaleString()}</strong></div>
            </div>
            <div class="fst-t-card">
                <div style="font-size:10.5px;font-weight:800;color:var(--fst-sub);margin-bottom:2px;">停利目標階梯（已扣來回費＋稅）</div>
                ${tpLevels}
            </div>
            <div class="fst-t-card">
                <div style="font-size:10.5px;font-weight:800;color:var(--fst-sub);margin-bottom:2px;">停損警戒階梯（已扣來回費＋稅）</div>
                ${slLevels}
            </div>`;
            body.querySelectorAll('[data-bt]').forEach(b => b.addEventListener('click', () => { toolState.beType = b.dataset.bt; (isEduPass ? renderEduBody() : renderToolBody()); }));
            const bindBe = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) { bindCommaBehavior(el); el.addEventListener('input', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); } };
            bindBe('tBeBuy', 'beBuy'); bindBe('tBeLots', 'beLots'); bindBe('tBeDisc', 'beDisc');
            return;
        }

        // 8. 🎯 存錢／被動收入反推器
        if (curToolKey === 'goal') {
            const isFire = toolState.goalMode === 'fire';
            let inner = `<div class="fst-edu-intro"><strong>理解：</strong>把抽象的財務夢想變成具體數字！切換「FIRE 目標」反推月領理想現金流需要多少母金，或用「存錢目標」算出未來幾年每個月要存下多少錢。</div><div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${isFire ? 'is-active' : ''}" data-gm="fire">被動收入反推</button>
                <button type="button" class="fst-mini-chip ${!isFire ? 'is-active' : ''}" data-gm="save">存錢目標反推</button>
            </div>`;
            if (isFire) {
                const mo = parseFloat(toolState.fireMonthly) || 0;
                const yld = Math.max(0.1, parseFloat(toolState.fireYield) || 6) / 100;
                const annual = mo * 12;
                const needCap = annual / yld;
                inner += `<div class="fst-t-grid2">
                    <div class="fst-t-field"><label>目標月領被動收入</label><input id="tFireMo" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.fireMonthly)}"></div>
                    <div class="fst-t-field"><label>預期年化殖利率 (%)</label><input id="tFireYld" type="number" step="0.5" value="${escHtml(toolState.fireYield)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>所需投資本金</span><span class="fst-t-big fst-t-pos">$${Math.round(needCap).toLocaleString()}</span></div>
                    <div class="fst-t-row"><span>對應年領總息</span><strong>$${Math.round(annual).toLocaleString()} / 年</strong></div>
                    <div class="fst-t-row"><span>相當於（萬）</span><strong>${(needCap / 10000).toFixed(1)} 萬元</strong></div>
                </div>`;
            } else {
                const tgt = parseFloat(toolState.saveTarget) || 0;
                const yrs = Math.max(0.5, parseFloat(toolState.saveYears) || 5);
                const r = (parseFloat(toolState.saveRate) || 0) / 100 / 12;
                const n = Math.round(yrs * 12);
                const moNeed = r > 0 ? tgt * r / (Math.pow(1 + r, n) - 1) : (tgt / n);
                const moZero = tgt / n;
                inner += `<div class="fst-t-grid2">
                    <div class="fst-t-field"><label>目標存款金額</label><input id="tSaveTgt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.saveTarget)}"></div>
                    <div class="fst-t-field"><label>預計年數</label><input id="tSaveYrs" type="number" step="1" value="${escHtml(toolState.saveYears)}"></div>
                    <div class="fst-t-field"><label>預期年化報酬 (%)</label><input id="tSaveRate" type="number" step="0.5" value="${escHtml(toolState.saveRate)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>每月應投入（含複利）</span><span class="fst-t-big fst-t-pos">$${Math.round(moNeed).toLocaleString()}</span></div>
                    <div class="fst-t-row"><span>若純活存 0% 每月需存</span><strong>$${Math.round(moZero).toLocaleString()}</strong></div>
                    <div class="fst-t-row"><span>靠複利少存總本金</span><strong class="fst-t-pos">省 $${Math.max(0, Math.round((moZero - moNeed) * n)).toLocaleString()}</strong></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-gm]').forEach(b => b.addEventListener('click', () => { toolState.goalMode = b.dataset.gm; (isEduPass ? renderEduBody() : renderToolBody()); }));
            const bind = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) { bindCommaBehavior(el); el.addEventListener('input', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); } };
            bind('tFireMo', 'fireMonthly'); bind('tFireYld', 'fireYield');
            bind('tSaveTgt', 'saveTarget'); bind('tSaveYrs', 'saveYears'); bind('tSaveRate', 'saveRate');
            return;
        }

        // ================= 初學者白話財務公式小教室（6 大主題） =================
        const openSys = (url, winName) => { try { window.open(url, winName); } catch (_) {} };
        const bindIn = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) { bindCommaBehavior(el); el.addEventListener('input', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); } };
        const bindSel = (id, key) => { if (_isLiveTypingPatch) return; const el = _gEl(id); if (el) el.addEventListener('change', () => { toolState[key] = normalizeToolInputVal(el); renderToolBodyLive(); }); };
        const fmtN = (n) => Math.round(n || 0).toLocaleString();
        const fmtW = (n) => `${((n || 0) / 10000).toFixed(1)} 萬`;

        // E1. 🛡️ 股票質押（SYS_09）
        if (curToolKey === 'edu_pledge') {
            const tab = toolState.eduPledgeTab === 'spread' ? 'spread' : 'maint';
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='maint'?'is-active':''}" data-et="maint">質押維持率</button>
                <button type="button" class="fst-mini-chip ${tab==='spread'?'is-active':''}" data-et="spread">借低買高利差</button>
            </div>`;
            if (tab === 'maint') {
                const val = parseFloat(toolState.epVal) || 0;
                const loan = Math.max(1, parseFloat(toolState.epLoan) || 1);
                const ratio = (val / loan) * 100;
                const dropTo166 = val > 0 ? Math.max(0, (1 - (loan * 1.66) / val) * 100) : 0;
                const dropTo130 = val > 0 ? Math.max(0, (1 - (loan * 1.30) / val) * 100) : 0;
                const stCls = ratio >= 166 ? 'is-green' : (ratio >= 130 ? 'is-yellow' : 'is-red');
                const stTxt = ratio >= 166 ? '🟢 安全（高於 166%）' : (ratio >= 130 ? '🟡 留意（靠近 130% 追繳線）' : '🔴 危險！會收到追繳補錢通知');
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>維持率就是券商評估「你押著的股票市值，還夠不夠抵你的借款」。正常起點約 166%（借 6 成），<strong>一旦跌破 130% 就會收到追繳通知</strong>，2 天內沒補錢或補股就會被強制賣股斷頭！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>質押股票現在總值</label><input id="eEpVal" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.epVal)}"></div>
                    <div class="fst-t-field"><label>你跟券商借多少錢</label><input id="eEpLoan" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.epLoan)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">算式：股票現在總值 ÷ 借款金額 × 100%</span>
                    ${fmtN(val)} ÷ ${fmtN(loan)} × 100% ＝ <strong style="font-size:14px;">${ratio.toFixed(1)}%</strong>
                </div>
                <div class="fst-t-card">
                    <span class="fst-edu-status ${stCls}">${stTxt}</span>
                    <div class="fst-t-row"><span>股票再跌多少會跌破 166%</span><strong>約 ${dropTo166.toFixed(1)}%</strong></div>
                    <div class="fst-t-row"><span>股票再跌多少會觸發 130% 追繳</span><strong class="fst-t-neg">約 ${dropTo130.toFixed(1)}%</strong></div>
                    <div class="fst-t-row"><span>若跌到 140%，要補還多少錢回 166%</span><strong>約 $${fmtN(loan * (1 - 1.40 / 1.66))}</strong></div>
                    <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：券商最多借 6 成，新手建議只借 3～4 成留足緩衝。</span></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09">↗ 前往 SYS_09 管理質押</button></div>`;
            } else {
                const loan = parseFloat(toolState.epLoan) || 0;
                const dRate = parseFloat(toolState.epDivRate) || 0;
                const lRate = parseFloat(toolState.epLoanRate) || 0;
                const spread = dRate - lRate;
                const netYr = loan * (spread / 100);
                const stCls = spread >= 2 ? 'is-green' : (spread > 0 ? 'is-yellow' : 'is-red');
                const stTxt = spread >= 2 ? '🟢 利差健康，但仍要留意股價下跌風險' : (spread > 0 ? '🟡 賺的利差偏薄，配息降一點就會打平' : '🔴 借錢利息比領息還貴，划不來');
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>質押買股賺的是「領到的配息率 − 付給券商的借款利息」。這叫<strong>淨利差</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>借款金額</label><input id="eEpLoan2" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.epLoan)}"></div>
                    <div class="fst-t-field"><label>買進標的配息率 (%)</label><input id="eEpDivR" type="number" step="0.1" value="${escHtml(toolState.epDivRate)}"></div>
                    <div class="fst-t-field"><label>質押借款利率 (%)</label><input id="eEpLoanR" type="number" step="0.1" value="${escHtml(toolState.epLoanRate)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">算式：(配息率 − 借款利率) × 借款金額</span>
                    (${dRate}% − ${lRate}%) × ${fmtN(loan)} ＝ <strong style="font-size:14px;">每年 ${netYr >= 0 ? '淨賺' : '倒貼'} $${fmtN(Math.abs(netYr))}</strong>
                </div>
                <div class="fst-t-card">
                    <span class="fst-edu-status ${stCls}">${stTxt}</span>
                    <div class="fst-t-row"><span>每年領息 / 每年付息</span><strong>$${fmtN(loan * dRate / 100)} / $${fmtN(loan * lRate / 100)}</strong></div>
                    <div class="fst-t-row"><span>平均每月多出（淨值）</span><strong>${netYr >= 0 ? '+' : '-'}$${fmtN(Math.abs(netYr) / 12)}</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09">↗ 前往 SYS_09 管理質押</button></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduPledgeTab = b.dataset.et; renderEduBody(); }));
            bindIn('eEpVal', 'epVal'); bindIn('eEpLoan', 'epLoan'); bindIn('eEpLoan2', 'epLoan');
            bindIn('eEpDivR', 'epDivRate'); bindIn('eEpLoanR', 'epLoanRate');
            _gEl('eGoSys09')?.addEventListener('click', () => openSys('9.股票質押試算與動態管理系統.html', 'WIN_SYS_09'));
            return;
        }

        // E2. 👴 勞保與勞退（SYS_02 / SYS_03）
        if (curToolKey === 'edu_pension') {
            const tab = toolState.eduPensionTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='li'?'is-active':''}" data-et="li">勞保年金 A/B 式</button>
                <button type="button" class="fst-mini-chip ${tab==='lp'?'is-active':''}" data-et="lp">勞退 6% & 自提省稅</button>
            </div>`;
            if (tab === 'li') {
                const sal = Math.min(45800, parseFloat(toolState.liSalary) || 0);
                const yrs = parseFloat(toolState.liYears) || 0;
                const adj = Math.max(-5, Math.min(5, parseInt(toolState.liAdjYrs, 10) || 0));
                const planA = sal * yrs * 0.00775 + 3000;
                const planB = sal * yrs * 0.0155;
                const best = Math.max(planA, planB);
                const bestName = planA >= planB ? 'A 式' : 'B 式';
                const factor = 1 + adj * 0.04;
                const finalMo = best * factor;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>勞保會自動幫你算 A、B 兩種公式，<strong>哪個高就領哪個</strong>；提前領 1 年少 4%，延後領 1 年多 4%（最多加減 5 年）。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>平均投保薪資（上限 45,800）</label><input id="eLiSal" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.liSalary)}"></div>
                    <div class="fst-t-field"><label>投保年資（年）</label><input id="eLiYrs" type="number" step="1" value="${escHtml(toolState.liYears)}"></div>
                    <div class="fst-t-field"><label>提前(-)／延後(+) 年數</label><input id="eLiAdj" type="number" min="-5" max="5" step="1" value="${escHtml(toolState.liAdjYrs)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">A 式：${fmtN(sal)} × ${yrs} × 0.775% + 3,000 ＝ $${fmtN(planA)}</span>
                    <span class="fst-edu-fstep">B 式：${fmtN(sal)} × ${yrs} × 1.55% ＝ $${fmtN(planB)}</span>
                    自動選較高的 <strong>${bestName}</strong>${adj !== 0 ? `，調整 ${adj > 0 ? '+' : ''}${adj * 4}% 後` : ''} ＝ <strong style="font-size:14px;">$${fmtN(finalMo)} / 月</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>一年可領總額</span><strong class="fst-t-pos">$${fmtN(finalMo * 12)} / 年</strong></div>
                    <div class="fst-t-row"><span>提前 vs 準時（65歲）黃金交叉</span><strong>約 81～85 歲</strong></div>
                    <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：60 歲提前領（-20%）比 65 歲早領 5 年，通常要活過 85 歲準時領才會反超。</span></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys02">↗ 前往 SYS_02 勞保試算</button></div>`;
            } else {
                const sal = parseFloat(toolState.lpSalary) || 0;
                const yrs = Math.max(1, parseFloat(toolState.lpYears) || 25);
                const r = (parseFloat(toolState.lpRate) || 0) / 100 / 12;
                const taxPct = parseFloat(toolState.lpTaxPct) || 0;
                const mo6 = sal * 0.06;
                const n = yrs * 12;
                const fv6 = r > 0 ? mo6 * ((Math.pow(1 + r, n) - 1) / r) : mo6 * n;
                const taxSaveYr = mo6 * 12 * (taxPct / 100);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>勞退是「你自己的退休存錢筒」，老闆每月固定存 6%；你自己再<strong>多提 6%</strong>，這筆錢不用繳所得稅！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>月薪（勞退提繳工資）</label><input id="eLpSal" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.lpSalary)}"></div>
                    <div class="fst-t-field"><label>預計再工作年數</label><input id="eLpYrs" type="number" step="1" value="${escHtml(toolState.lpYears)}"></div>
                    <div class="fst-t-field"><label>勞退年化報酬 (%)</label><input id="eLpRate" type="number" step="0.5" value="${escHtml(toolState.lpRate)}"></div>
                    <div class="fst-t-field"><label>你的所得稅級距</label><select id="eLpTax">
                        <option value="5" ${taxPct==5?'selected':''}>5%</option>
                        <option value="12" ${taxPct==12?'selected':''}>12%</option>
                        <option value="20" ${taxPct==20?'selected':''}>20%</option>
                        <option value="30" ${taxPct==30?'selected':''}>30%</option>
                        <option value="40" ${taxPct==40?'selected':''}>40%</option>
                    </select></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">每月老闆幫存 6%：${fmtN(sal)} × 6% ＝ $${fmtN(mo6)} / 月</span>
                    自提 6% 每年立刻省稅：($${fmtN(mo6)} × 12) × ${taxPct}% ＝ <strong style="font-size:14px;">省 $${fmtN(taxSaveYr)} / 年</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>只靠老闆 6% 滾 ${yrs} 年</span><strong>約 ${fmtW(fv6)}</strong></div>
                    <div class="fst-t-row"><span>加上自提 6%（共 12%）</span><strong class="fst-t-pos">約 ${fmtW(fv6 * 2)}</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys03">↗ 前往 SYS_03 勞退專戶</button></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduPensionTab = b.dataset.et; renderEduBody(); }));
            bindIn('eLiSal', 'liSalary'); bindIn('eLiYrs', 'liYears'); bindIn('eLiAdj', 'liAdjYrs');
            bindIn('eLpSal', 'lpSalary'); bindIn('eLpYrs', 'lpYears'); bindIn('eLpRate', 'lpRate'); bindSel('eLpTax', 'lpTaxPct');
            _gEl('eGoSys02')?.addEventListener('click', () => openSys('2.勞保老年給付試算表.html', 'WIN_SYS_02'));
            _gEl('eGoSys03')?.addEventListener('click', () => openSys('3.勞工退休金個人專戶金額試算與紀錄表.html', 'WIN_SYS_03'));
            return;
        }

        // E3. 🧾 稅務與股利（SYS_05 / SYS_07 / SYS_08）
        if (curToolKey === 'edu_tax') {
            const tab = toolState.eduTaxTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='div'?'is-active':''}" data-et="div">股利報稅比較</button>
                <button type="button" class="fst-mini-chip ${tab==='tier'?'is-active':''}" data-et="tier">累進稅率切蛋糕</button>
                <button type="button" class="fst-mini-chip ${tab==='ex'?'is-active':''}" data-et="ex">除息與填息</button>
            </div>`;
            if (tab === 'div') {
                const div = parseFloat(toolState.txDiv) || 0;
                const br = parseFloat(toolState.txBracket) || 0;
                const credit = Math.min(80000, div * 0.085);
                const optMerge = div * (br / 100) - credit; // negative = refund
                const optSep = div * 0.28;
                const winMerge = optMerge <= optSep;
                const saveDiff = Math.abs(optSep - optMerge);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>領到的股利有兩種報稅方式。一般上班族（稅率 5%～20%）選 <strong>8.5% 合併抵減</strong>通常最省，有時還能退稅！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>今年領到總股利</label><input id="eTxDiv" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.txDiv)}"></div>
                    <div class="fst-t-field"><label>你的所得稅級距</label><select id="eTxBr">
                        <option value="5" ${br==5?'selected':''}>5%</option>
                        <option value="12" ${br==12?'selected':''}>12%</option>
                        <option value="20" ${br==20?'selected':''}>20%</option>
                        <option value="30" ${br==30?'selected':''}>30%</option>
                        <option value="40" ${br==40?'selected':''}>40%</option>
                    </select></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">合併計稅：股利稅 ${fmtN(div * br / 100)} − 抵減 ${fmtN(credit)} ＝ <strong>${optMerge < 0 ? `退稅 $${fmtN(-optMerge)}` : `繳 $${fmtN(optMerge)}`}</strong></span>
                    <span class="fst-edu-fstep">分開計稅：股利 × 28% ＝ <strong>繳 $${fmtN(optSep)}</strong></span>
                    推薦：<strong>${winMerge ? '合併計稅（8.5% 抵減）' : '分開計稅（28%）'}</strong>，可省 <strong>$${fmtN(saveDiff)}</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：8.5% 抵減上限 8 萬元（約年領 94.1 萬股利達滿額）；單次領息達 $20,000 會另扣 2.11% 二代健保。</span></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05">↗ 前往 SYS_05 稅務試算</button></div>`;
            } else if (tab === 'tier') {
                const inc = Math.max(0, parseFloat(toolState.txIncome) || 0);
                const brackets = [
                    { limit: 590000, rate: 0.05, label: '0 ~ 59 萬 (5%)' },
                    { limit: 1330000, rate: 0.12, label: '59 ~ 133 萬 (12%)' },
                    { limit: 2660000, rate: 0.20, label: '133 ~ 266 萬 (20%)' },
                    { limit: 4980000, rate: 0.30, label: '266 ~ 498 萬 (30%)' },
                    { limit: Infinity, rate: 0.40, label: '498 萬以上 (40%)' }
                ];
                let prev = 0, totalTax = 0, rows = '';
                brackets.forEach(b => {
                    if (inc <= prev) return;
                    const slice = Math.min(inc, b.limit) - prev;
                    const tax = slice * b.rate;
                    totalTax += tax;
                    rows += `<div class="fst-t-row"><span>${b.label}</span><strong>$${fmtN(slice)} × ${b.rate*100}% = $${fmtN(tax)}</strong></div>`;
                    prev = b.limit;
                });
                const effRate = inc > 0 ? (totalTax / inc) * 100 : 0;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>台灣稅率是「切蛋糕」一段一段算，<strong>只有超出的那一小段</strong>才會用比較高的稅率，不會多賺 1 元整筆變虧。</div>
                <div class="fst-t-field"><label>綜合所得淨額（扣完免稅與扣除額後）</label><input id="eTxInc" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.txIncome)}"></div>
                <div class="fst-t-card">${rows || '<div class="fst-t-row"><span>無須繳稅</span><strong>$0</strong></div>'}
                    <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>合計應納稅額（實質稅率 ${effRate.toFixed(1)}%）</span><strong class="fst-t-neg">$${fmtN(totalTax)}</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05">↗ 前往 SYS_05 稅務試算</button></div>`;
            } else {
                const px = parseFloat(toolState.txExPrice) || 0;
                const d = parseFloat(toolState.txExDiv) || 0;
                const ref = Math.max(0, px - d);
                const risePct = ref > 0 ? (d / ref) * 100 : 0;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>配息不是憑空送錢！除息當天股價會先扣掉配息，<strong>等股價漲回原本價格（填息）</strong>才算真的把息賺進口袋。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>除息前一天股價</label><input id="eTxPx" type="number" step="0.1" value="${escHtml(toolState.txExPrice)}"></div>
                    <div class="fst-t-field"><label>這次每股配息（元）</label><input id="eTxD" type="number" step="0.05" value="${escHtml(toolState.txExDiv)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">除息開盤參考價 ＝ 股價 − 每股配息</span>
                    ${px} − ${d} ＝ <strong style="font-size:14px;">${ref.toFixed(2)} 元</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>股價要漲回 ${px} 元（完成填息）需上漲</span><strong class="fst-t-pos">+${risePct.toFixed(2)}%</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys08">↗ 前往 SYS_08 配息試算</button></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduTaxTab = b.dataset.et; renderEduBody(); }));
            bindIn('eTxDiv', 'txDiv'); bindSel('eTxBr', 'txBracket'); bindIn('eTxInc', 'txIncome');
            bindIn('eTxPx', 'txExPrice'); bindIn('eTxD', 'txExDiv');
            _gEl('eGoSys05')?.addEventListener('click', () => openSys('5.綜合所得稅預估與試算系統.html', 'WIN_SYS_05'));
            _gEl('eGoSys08')?.addEventListener('click', () => openSys('8.ETF 未來配息與收益試算系統.html', 'WIN_SYS_08'));
            return;
        }

        // E4. ⚖️ 體檢與保險（SYS_04 / SYS_06 / SYS_10 / SYS_15）
        if (curToolKey === 'edu_health') {
            const tab = toolState.eduHealthTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='check'?'is-active':''}" data-et="check">健康 3 指標</button>
                <button type="button" class="fst-mini-chip ${tab==='ins'?'is-active':''}" data-et="ins">保險雙十原則</button>
                <button type="button" class="fst-mini-chip ${tab==='r72'?'is-active':''}" data-et="r72">72 法則翻倍</button>
            </div>`;
            if (tab === 'check') {
                const inc = Math.max(1, parseFloat(toolState.hlInc) || 1);
                const exp = Math.max(1, parseFloat(toolState.hlExp) || 1);
                const cash = parseFloat(toolState.hlCash) || 0;
                const debt = parseFloat(toolState.hlDebt) || 0;
                const asset = Math.max(1, parseFloat(toolState.hlAsset) || 1);
                const saveRate = ((inc - exp) / inc) * 100;
                const emerMo = cash / exp;
                const debtRate = (debt / asset) * 100;
                const tag = (ok, warn) => ok ? 'is-green' : (warn ? 'is-yellow' : 'is-red');
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>財務健檢就像抽血報告，先看這 3 個保命分數：<strong>儲蓄率（收入能留住幾成）</strong>、<strong>緊急預備金（失業能撐幾個月，建議 ≧ 6 個月）</strong>、<strong>負債比（月還款不超過月收 35%）</strong>，三項過關再談投資槓桿！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>月收入</label><input id="eHlI" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hlInc)}"></div>
                    <div class="fst-t-field"><label>月支出</label><input id="eHlE" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hlExp)}"></div>
                    <div class="fst-t-field"><label>活存／緊急預備金</label><input id="eHlC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hlCash)}"></div>
                    <div class="fst-t-field"><label>總負債 / 總資產</label><div style="display:flex;gap:3px;"><input id="eHlD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hlDebt)}" title="總負債"><input id="eHlA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hlAsset)}" title="總資產"></div></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>1. 儲蓄率（建議 ≥20%）</span><span class="fst-edu-status ${tag(saveRate>=20, saveRate>=10)}">${saveRate.toFixed(1)}%</span></div>
                    <div class="fst-t-row"><span>2. 緊急預備金（建議 3～6 個月）</span><span class="fst-edu-status ${tag(emerMo>=6, emerMo>=3)}">${emerMo.toFixed(1)} 個月</span></div>
                    <div class="fst-t-row"><span>3. 負債比（建議 ≤40%）</span><span class="fst-edu-status ${tag(debtRate<=40, debtRate<=60)}">${debtRate.toFixed(1)}%</span></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys10">↗ 前往 SYS_10 資產整合</button></div>`;
            } else if (tab === 'ins') {
                const yr = parseFloat(toolState.hlYearInc) || 0;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>新手不知道保險要買多少，先用「<strong>雙十原則</strong>」抓個不買貴、也不買不夠的大方向：</div>
                <div class="fst-t-field"><label>你的年收入（元）</label><input id="eHlYr" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hlYearInc)}"></div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">保費不超過年收 10%（1/10）：</span>
                    ${fmtN(yr)} × 10% ＝ <strong style="font-size:14px;">每年約 $${fmtN(yr * 0.1)}</strong>（每月 $${fmtN(yr * 0.1 / 12)}）
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">壽險／重疾保額抓年收 10 倍：</span>
                    ${fmtN(yr)} × 10 倍 ＝ <strong style="font-size:14px;">約 ${fmtW(yr * 10)}</strong>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys15">↗ 前往 SYS_15 保險缺口</button></div>`;
            } else {
                const r = Math.max(0.5, parseFloat(toolState.hlRuleRate) || 6);
                const yrs = 72 / r;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>不用按複雜複利，用 <strong>72 ÷ 年化報酬率</strong> 就能心算「這筆錢大概幾年會變成兩倍」。</div>
                <div class="fst-t-field"><label>年化報酬率（或利率 %）</label><input id="eHlR72" type="number" step="0.5" value="${escHtml(toolState.hlRuleRate)}"></div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">算式：72 ÷ 報酬率</span>
                    72 ÷ ${r} ＝ <strong style="font-size:14px;">約 ${yrs.toFixed(1)} 年翻倍</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>活存 1.5% 翻倍要</span><strong>48 年</strong></div>
                    <div class="fst-t-row"><span>穩健配息 6% 翻倍要</span><strong class="fst-t-pos">12 年</strong></div>
                    <div class="fst-t-row"><span>長期大盤 8% 翻倍要</span><strong class="fst-t-pos">9 年</strong></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduHealthTab = b.dataset.et; renderEduBody(); }));
            bindIn('eHlI', 'hlInc'); bindIn('eHlE', 'hlExp'); bindIn('eHlC', 'hlCash');
            bindIn('eHlD', 'hlDebt'); bindIn('eHlA', 'hlAsset'); bindIn('eHlYr', 'hlYearInc'); bindIn('eHlR72', 'hlRuleRate');
            _gEl('eGoSys10')?.addEventListener('click', () => openSys('10.年度資產明細整合試算系統.html', 'WIN_SYS_10'));
            _gEl('eGoSys15')?.addEventListener('click', () => openSys('15.保險保障缺口與保費現金流系統.html', 'WIN_SYS_15'));
            return;
        }

        // E5. 📊 配置與風險（SYS_12 / SYS_07）
        if (curToolKey === 'edu_alloc') {
            const tab = toolState.eduAllocTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='loss'?'is-active':''}" data-et="loss">跌深回本</button>
                <button type="button" class="fst-mini-chip ${tab==='rebal'?'is-active':''}" data-et="rebal">再平衡加減碼</button>
                <button type="button" class="fst-mini-chip ${tab==='cagr'?'is-active':''}" data-et="cagr">真實年化 CAGR</button>
            </div>`;
            if (tab === 'loss') {
                const drop = Math.max(1, Math.min(99, parseFloat(toolState.alDrop) || 30));
                const need = (drop / (100 - drop)) * 100;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>股市最殘酷的數學就是「漲跌不對稱」：100 萬跌 50% 剩下 50 萬，<strong>從 50 萬漲回 100 萬得大漲整整 100% 才能打平</strong>！因此守住下檔、避免腰斬，遠比盲目追高重要得多。</div>
                <div class="fst-t-field"><label>假設股票虧損下跌了幾 %</label><input id="eAlDrop" type="number" min="1" max="95" step="5" value="${escHtml(toolState.alDrop)}"></div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">原本 100 元跌 ${drop}% 剩下 ${100 - drop} 元</span>
                    要漲回 100 元：${drop} ÷ ${100 - drop} × 100% ＝ <strong style="font-size:14px;" class="fst-t-neg">要漲 +${need.toFixed(1)}%</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>常見參考：跌 20%</span><strong>要漲 +25%</strong></div>
                    <div class="fst-t-row"><span>跌 50%</span><strong class="fst-t-neg">要漲 +100%（翻倍！）</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12">↗ 前往 SYS_12 資產配置</button></div>`;
            } else if (tab === 'rebal') {
                const st = parseFloat(toolState.alCurStock) || 0;
                const bd = parseFloat(toolState.alCurBond) || 0;
                const tot = st + bd;
                const tgtS = Math.max(0, Math.min(100, parseFloat(toolState.alTgtStock) || 70));
                const idealS = tot * (tgtS / 100);
                const diffS = idealS - st; // >0 need buy stock
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>股漲債跌一段時間後比例會跑偏，「再平衡」就是照紀律<strong>賣掉漲多的、補進相對便宜的</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>目前股票總值</label><input id="eAlCS" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.alCurStock)}"></div>
                    <div class="fst-t-field"><label>目前債券／現金</label><input id="eAlCB" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.alCurBond)}"></div>
                    <div class="fst-t-field"><label>目標股票比例 (%)</label><input id="eAlTS" type="number" min="0" max="100" step="5" value="${escHtml(toolState.alTgtStock)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>目前總資產 / 股票佔比</span><strong>$${fmtN(tot)}（${tot > 0 ? ((st/tot)*100).toFixed(1) : 0}%）</strong></div>
                    <div class="fst-t-row"><span>操作建議</span><strong class="fst-t-pos">${Math.abs(diffS) < 1000 ? '比例剛好，無須調整' : (diffS > 0 ? `補買股票 $${fmtN(diffS)}` : `賣股票 $${fmtN(-diffS)} 轉進債券`)}</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12">↗ 前往 SYS_12 資產配置</button></div>`;
            } else {
                const s = Math.max(1, parseFloat(toolState.alStart) || 1);
                const e = Math.max(0, parseFloat(toolState.alEnd) || 0);
                const y = Math.max(1, parseFloat(toolState.alYears) || 1);
                const totalRet = ((e - s) / s) * 100;
                const simpleAvg = totalRet / y;
                const cagr = (Math.pow(e / s, 1 / y) - 1) * 100;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>很多人以為「5 年賺 50% ＝ 每年賺 10%」，其實因為複利滾雪球，<strong>真實年化（CAGR）會低一點</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>一開始本金</label><input id="eAlS" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.alStart)}"></div>
                    <div class="fst-t-field"><label>後來變多少</label><input id="eAlE" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.alEnd)}"></div>
                    <div class="fst-t-field"><label>經過幾年</label><input id="eAlY" type="number" step="1" value="${escHtml(toolState.alYears)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">總報酬 ${totalRet.toFixed(1)}%（直接除以 ${y} 年誤算為 ${simpleAvg.toFixed(2)}%）</span>
                    真實每年複利報酬（CAGR）＝ <strong style="font-size:14px;" class="${cagr >= 0 ? 'fst-t-pos' : 'fst-t-neg'}">${cagr.toFixed(2)}% / 年</strong>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12">↗ 前往 SYS_12 資產配置</button></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduAllocTab = b.dataset.et; renderEduBody(); }));
            bindIn('eAlDrop', 'alDrop'); bindIn('eAlCS', 'alCurStock'); bindIn('eAlCB', 'alCurBond'); bindIn('eAlTS', 'alTgtStock');
            bindIn('eAlS', 'alStart'); bindIn('eAlE', 'alEnd'); bindIn('eAlY', 'alYears');
            _gEl('eGoSys12')?.addEventListener('click', () => openSys('12.資產配置比例調整與年化報酬試算.html', 'WIN_SYS_12'));
            return;
        }

        // E6. ⏳ 退休與提領（SYS_17 / SYS_01 / SYS_06）
        if (curToolKey === 'edu_retire') {
            const tab = toolState.eduRetireTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='life'?'is-active':''}" data-et="life">退休金撐幾年</button>
                <button type="button" class="fst-mini-chip ${tab==='free'?'is-active':''}" data-et="free">自由度覆蓋率</button>
                <button type="button" class="fst-mini-chip ${tab==='infl'?'is-active':''}" data-et="infl">通膨後月開銷</button>
            </div>`;
            if (tab === 'life') {
                const cap = parseFloat(toolState.rtAssets) || 0;
                const yrExp = (parseFloat(toolState.rtMoExp) || 0) * 12;
                const r = (parseFloat(toolState.rtRetRate) || 0) / 100;
                const drawPct = cap > 0 ? (yrExp / cap) * 100 : 0;
                let yrsTxt = '';
                let stCls = 'is-green', stTxt = '🟢 很穩！每年花的比賺的少，幾乎花不完';
                if (yrExp <= cap * r) {
                    yrsTxt = '理論上永續花不完 ∞';
                } else {
                    let bal = cap, y = 0;
                    while (bal > 0 && y < 100) { bal = bal * (1 + r) - yrExp; y++; }
                    yrsTxt = `大約可撐 ${y} 年`;
                    if (y < 25) { stCls = 'is-red'; stTxt = '🔴 提領太快，不到 25 年就會花光'; }
                    else if (y < 35) { stCls = 'is-yellow'; stTxt = '🟡 大約撐 25～35 年，建議留意高齡開銷'; }
                }
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>退休金就像水桶：每年領出來花掉的是「漏水」，投資報酬是「補水」。一般抓 <strong>每年領 4% 以下</strong>最安心。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>退休總資產（元）</label><input id="eRtA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rtAssets)}"></div>
                    <div class="fst-t-field"><label>退休每月開銷</label><input id="eRtM" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rtMoExp)}"></div>
                    <div class="fst-t-field"><label>預期投資年化 (%)</label><input id="eRtR" type="number" step="0.5" value="${escHtml(toolState.rtRetRate)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">年提領率 ＝ 年花費 ÷ 退休資產</span>
                    ${fmtN(yrExp)} ÷ ${fmtN(cap || 1)} ＝ <strong>${drawPct.toFixed(2)}%</strong> ｜ <strong style="font-size:13px;">${yrsTxt}</strong>
                </div>
                <div class="fst-t-card"><span class="fst-edu-status ${stCls}">${stTxt}</span></div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys17">↗ 前往 SYS_17 時光機模擬</button></div>`;
            } else if (tab === 'free') {
                const pas = parseFloat(toolState.rtPassive) || 0;
                const exp = Math.max(1, parseFloat(toolState.rtNeedExp) || 1);
                const cov = (pas / exp) * 100;
                const gapMo = Math.max(0, exp - pas);
                const needCap6 = (gapMo * 12) / 0.06;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>不用等到 100% 才能喘口氣！<strong>先算你的被動收入已經幫你付掉幾 % 生活費</strong>，每多 10% 都更自由。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>目前月均被動收入</label><input id="eRtP" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rtPassive)}"></div>
                    <div class="fst-t-field"><label>理想每月生活費</label><input id="eRtN" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rtNeedExp)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>目前財務自由度</span><span class="fst-t-big fst-t-pos">${cov.toFixed(1)}%</span></div>
                    <div class="fst-pct-bar"><div class="fst-pct-bar-fill" style="width:${Math.min(100, cov)}%"></div></div>
                    <div class="fst-t-row"><span>距離 100% 每月還差</span><strong>$${fmtN(gapMo)}（以 6% 算約差本金 ${fmtW(needCap6)}）</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys01">↗ 前往 SYS_01 生活軌跡</button></div>`;
            } else {
                const nowExp = parseFloat(toolState.rtNowExp) || 0;
                const inf = (parseFloat(toolState.rtInfl) || 0) / 100;
                const yrs = Math.max(1, parseFloat(toolState.rtInflYrs) || 20);
                const futureExp = nowExp * Math.pow(1 + inf, yrs);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>東西會慢慢變貴（通膨），今天覺得很夠用的生活費，<strong>20 年後要準備更多的錢</strong>才買得到同樣生活。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>現在每月生活費</label><input id="eRtNE" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rtNowExp)}"></div>
                    <div class="fst-t-field"><label>每年通膨率 (%)</label><input id="eRtIF" type="number" step="0.5" value="${escHtml(toolState.rtInfl)}"></div>
                    <div class="fst-t-field"><label>幾年以後</label><input id="eRtIY" type="number" step="1" value="${escHtml(toolState.rtInflYrs)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">以每年貴 ${(inf*100).toFixed(1)}% 連續滾 ${yrs} 年計算</span>
                    現在 $${fmtN(nowExp)} → ${yrs} 年後大約需要 <strong style="font-size:14px;" class="fst-t-neg">$${fmtN(futureExp)} / 月</strong>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys17">↗ 前往 SYS_17 時光機模擬</button></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduRetireTab = b.dataset.et; renderEduBody(); }));
            bindIn('eRtA', 'rtAssets'); bindIn('eRtM', 'rtMoExp'); bindIn('eRtR', 'rtRetRate');
            bindIn('eRtP', 'rtPassive'); bindIn('eRtN', 'rtNeedExp');
            bindIn('eRtNE', 'rtNowExp'); bindIn('eRtIF', 'rtInfl'); bindIn('eRtIY', 'rtInflYrs');
            _gEl('eGoSys17')?.addEventListener('click', () => openSys('17.全系統時光機模擬中心.html', 'WIN_SYS_17'));
            _gEl('eGoSys01')?.addEventListener('click', () => openSys('1.lifestyle_生活型態軌跡評估表.html', 'WIN_SYS_01'));
            return;
        }

        // E7. 🔍 ETF 挑選（SYS_07 / SYS_08）
        if (curToolKey === 'edu_etf') {
            const tab = toolState.eduEtfTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='fee'?'is-active':''}" data-et="fee">內扣費用吃掉多少</button>
                <button type="button" class="fst-mini-chip ${tab==='prem'?'is-active':''}" data-et="prem">折溢價風險</button>
            </div>`;
            if (tab === 'fee') {
                const amt = parseFloat(toolState.efAmt) || 0;
                const rBase = (parseFloat(toolState.efRet) || 7) / 100;
                const fLow = (parseFloat(toolState.efLowFee) || 0.03) / 100;
                const fHigh = (parseFloat(toolState.efHighFee) || 0.80) / 100;
                const yrs = Math.max(1, parseFloat(toolState.efYrs) || 20);
                const fvLow = amt * Math.pow(1 + rBase - fLow, yrs);
                const fvHigh = amt * Math.pow(1 + rBase - fHigh, yrs);
                const lost = Math.max(0, fvLow - fvHigh);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>內扣費用是「每天默默從淨值扣掉的手續費」，每年差 0.7% 看起來不多，但放 20 年<strong>少掉的是一整筆旅遊或買車錢</strong>！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>投資本金（元）</label><input id="eEfAmt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.efAmt)}"></div>
                    <div class="fst-t-field"><label>放著幾年 / 市場報酬%</label><div style="display:flex;gap:3px;"><input id="eEfYrs" type="number" step="1" value="${escHtml(toolState.efYrs)}"><input id="eEfRet" type="number" step="0.5" value="${escHtml(toolState.efRet)}"></div></div>
                    <div class="fst-t-field"><label>低費用 ETF (%)</label><input id="eEfLow" type="number" step="0.01" value="${escHtml(toolState.efLowFee)}"></div>
                    <div class="fst-t-field"><label>高費用 ETF (%)</label><input id="eEfHigh" type="number" step="0.05" value="${escHtml(toolState.efHighFee)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">低費用滾出：<strong>${fmtW(fvLow)}</strong> ｜ 高費用滾出：<strong>${fmtW(fvHigh)}</strong></span>
                    ${yrs} 年後被內扣費用吃掉 ＝ <strong style="font-size:14px;" class="fst-t-neg">少賺 $${fmtN(lost)}</strong>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07">↗ 前往 SYS_07 ETF 追蹤</button></div>`;
            } else {
                const nav = Math.max(0.01, parseFloat(toolState.efNav) || 25);
                const mkt = parseFloat(toolState.efMkt) || 25;
                const lots = Math.max(1, parseFloat(toolState.efLots) || 1);
                const diffPct = ((mkt - nav) / nav) * 100;
                const diffAmt = (mkt - nav) * lots * 1000;
                const stCls = diffPct > 1 ? 'is-red' : (diffPct > 0.3 ? 'is-yellow' : 'is-green');
                const stTxt = diffPct > 1 ? '🔴 溢價過高！現在買等於先貴買一截' : (diffPct > 0.3 ? '🟡 稍微偏貴，建議等回到淨值附近' : (diffPct < -0.3 ? '🟢 折價買進，比真實價值還便宜' : '🟢 合理範圍（貼近真實淨值）'));
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>「淨值」是 ETF 裡那籃股票的真實價格；「市價」是你在券商看到的售價。<strong>買貴太多（溢價）就是一開始就先虧</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>真實淨值（NAV）</label><input id="eEfNav" type="number" step="0.05" value="${escHtml(toolState.efNav)}"></div>
                    <div class="fst-t-field"><label>目前市價（成交價）</label><input id="eEfMkt" type="number" step="0.05" value="${escHtml(toolState.efMkt)}"></div>
                    <div class="fst-t-field"><label>預計買進張數</label><input id="eEfLots" type="number" step="1" min="1" value="${escHtml(toolState.efLots)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">折溢價 ＝ (市價 − 淨值) ÷ 淨值 × 100%</span>
                    (${mkt} − ${nav}) ÷ ${nav} ＝ <strong style="font-size:14px;">${diffPct >= 0 ? '溢價 +' : '折價 '}${diffPct.toFixed(2)}%</strong>（${lots} 張差 <strong>$${fmtN(Math.abs(diffAmt))}</strong>）
                </div>
                <div class="fst-t-card"><span class="fst-edu-status ${stCls}">${stTxt}</span></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduEtfTab = b.dataset.et; renderEduBody(); }));
            bindIn('eEfAmt', 'efAmt'); bindIn('eEfYrs', 'efYrs'); bindIn('eEfRet', 'efRet');
            bindIn('eEfLow', 'efLowFee'); bindIn('eEfHigh', 'efHighFee');
            bindIn('eEfNav', 'efNav'); bindIn('eEfMkt', 'efMkt'); bindIn('eEfLots', 'efLots');
            _gEl('eGoSys07')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E7b. 💎 配息預估（SYS_08：8/31 收益平準金 54C ＋ 資本損益平準金 76 ＋ 現實校正與防呆）
        if (curToolKey === 'edu_divest') {
            const inc = Math.max(0, parseFloat(toolState.deIncome) || 0);
            const cap = Math.max(0, parseFloat(toolState.deCap) || 0);
            const capPct = Math.max(0, Math.min(99, parseFloat(toolState.deCapPct) || 0));
            const freq = [1, 2, 4, 12].includes(parseInt(toolState.deFreq, 10)) ? parseInt(toolState.deFreq, 10) : 4;
            const lots = Math.max(1, parseFloat(toolState.deLots) || 1);
            const histAvg = Math.max(0, parseFloat(toolState.deHistAvg) || 0);
            const haircut = Math.max(10, Math.min(100, parseFloat(toolState.deHaircut) || 80));

            const capUse = cap * (capPct / 100);
            const totalPerShareYr = inc + capUse;
            const rawShare = totalPerShareYr / freq;
            const rawCash = rawShare * lots * 1000;
            const adjShare = rawShare * (haircut / 100);
            const adjCash = adjShare * lots * 1000;
            const adjYrCash = adjCash * freq;
            const histCash = histAvg * lots * 1000;

            const freqLabel = freq === 12 ? '每月（月配 ÷12）' : (freq === 4 ? '每季（季配 ÷4）' : (freq === 2 ? '每半年（半年配 ÷2）' : '每年（年配 ÷1）'));
            const unitLabel = freq === 12 ? '每月/股' : (freq === 4 ? '每季/股' : (freq === 2 ? '每半年/股' : '每年/股'));
            const histPh = freq === 12 ? '例如 0.10' : (freq === 4 ? '例如 0.30' : (freq === 2 ? '例如 0.60' : '例如 1.20'));
            const cycleText = freq === 2
                ? '當年下半年 ＋ 隔年上半年（共 2 次，如 00922）'
                : (freq === 1 ? '一整年配 1 次' : (freq === 12 ? '未來 12 個月（當年 Q3/Q4 ＋ 隔年 Q1/Q2）' : '當年 Q3、Q4 ＋ 隔年 Q1、Q2（共 4 次）'));

            // 防呆判斷：避免跨週期殘留或填錯單位產出 300%~600% 離譜區間
            let warnHtml = '';
            if (histAvg > 0 && rawShare > 0) {
                const ratio = rawShare / histAvg;
                if (ratio > 1.8 || ratio < 0.5) {
                    const dirTxt = ratio > 1.8 ? `高達歷史常態 <strong>${ratio.toFixed(1)} 倍</strong>` : `只有歷史常態的 <strong>${Math.round(ratio * 100)}%</strong>`;
                    warnHtml = `<div class="fst-edu-status is-red">🔴 <strong>數值落差過大（防呆提醒）：</strong>理論值 $${rawShare.toFixed(3)} ${dirTxt}，請先確認「歷史平均」是否填到其他配息週期（目前為 <strong>${unitLabel}</strong>），或桶 A/B 數字是否填錯。<div>※ 差距過大時暫不顯示建議區間，以免誤導。</div></div>`;
                } else if (ratio > 1.25) {
                    const lo = Math.min(histAvg, adjShare);
                    const hi = Math.max(histAvg, adjShare);
                    warnHtml = `<div class="fst-edu-status is-yellow">🟡 <strong>留意偏高風險：</strong>理論值 $${rawShare.toFixed(3)} 高於歷史常態 ${Math.round((ratio - 1) * 100)}%，投信未必一次發光。<div style="margin-top:2px;">合理參考區間：<strong>$${lo.toFixed(3)} ～ $${hi.toFixed(3)} / 股</strong></div></div>`;
                } else {
                    warnHtml = `<div class="fst-edu-status is-green">🟢 理論值與歷史常態（$${histAvg.toFixed(3)}）差距合理，建議以打折後 <strong>$${adjShare.toFixed(3)} / 股</strong> 規劃。</div>`;
                }
            } else {
                warnHtml = `<div class="fst-edu-status is-yellow">🟡 尚未填寫歷史平均（${unitLabel}）。目前建議以打折校正值 <strong>$${adjShare.toFixed(3)} / 股</strong> 作為參考上限，勿直接套用理論值。</div>`;
            }

            body.innerHTML = `<div class="fst-edu-intro"><strong>理解（8/31 兩個水桶）：</strong>台股多半在 6～8 月發完股利，<strong>8/31</strong> 帳上水桶最滿。把「<strong>收益平準金（含 54C）100%</strong>」＋「<strong>資本損益平準金（76）× 自訂%</strong>」分給未來一年配息，<strong>最後再做一次現實打折</strong>，才不會高估現金流！</div>
            <div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${freq===12?'is-active':''}" data-def="12">月配 ÷12</button>
                <button type="button" class="fst-mini-chip ${freq===4?'is-active':''}" data-def="4">季配 ÷4</button>
                <button type="button" class="fst-mini-chip ${freq===2?'is-active':''}" data-def="2">半年配 ÷2</button>
                <button type="button" class="fst-mini-chip ${freq===1?'is-active':''}" data-def="1">年配 ÷1</button>
            </div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>桶 A：收益平準金／54C（元/股）</label><input id="eDeInc" type="number" step="0.05" min="0" value="${escHtml(toolState.deIncome)}"></div>
                <div class="fst-t-field"><label>持有張數</label><input id="eDeLots" type="number" step="1" min="1" value="${escHtml(toolState.deLots)}"></div>
                <div class="fst-t-field"><label>桶 B：資本損益／76（元/股）</label><input id="eDeCap" type="number" step="0.05" min="0" value="${escHtml(toolState.deCap)}"></div>
                <div class="fst-t-field"><label>歷史平均（${unitLabel}，選填）</label><input id="eDeHist" type="number" step="0.01" min="0" placeholder="${histPh}" value="${escHtml(toolState.deHistAvg)}"></div>
                <div class="fst-t-field"><label>桶 B 預估提撥比例 (0~99%)</label><input id="eDePct" type="number" step="1" min="0" max="99" value="${escHtml(toolState.deCapPct)}"></div>
                <div class="fst-t-field"><label>現實折扣係數 (10~100%)</label><input id="eDeCut" type="number" step="5" min="10" max="100" value="${escHtml(toolState.deHaircut)}"></div>
            </div>
            <div class="fst-edu-formula">
                <span class="fst-edu-fstep">步驟 1：${inc.toFixed(2)} ＋ (${cap.toFixed(2)} × ${capPct}% ＝ ${capUse.toFixed(2)}) ＝ <strong>${totalPerShareYr.toFixed(2)} 元/股</strong></span>
                <span class="fst-edu-fstep">步驟 2（${freqLabel}）：${totalPerShareYr.toFixed(2)} ÷ ${freq} ＝ 理論上限 <strong>$${rawShare.toFixed(3)} / 股</strong></span>
                <span class="fst-edu-fstep">步驟 3（現實校正 × ${haircut}%）：$${rawShare.toFixed(3)} × ${haircut}% ＝ <strong style="font-size:13px;" class="fst-t-pos">$${adjShare.toFixed(3)} / 股</strong></span>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>期間說明</span><strong style="font-size:10.5px;">${cycleText}</strong></div>
                <div class="fst-t-row"><span>① 水桶理論值 (100%)</span><span>$${rawShare.toFixed(3)}（$${fmtN(rawCash)}/次）</span></div>
                <div class="fst-t-row"><span>② <strong>打折校正值 (×${haircut}%)</strong></span><strong class="fst-t-pos">$${adjShare.toFixed(3)}（$${fmtN(adjCash)}/次）</strong></div>
                ${histAvg > 0 ? `<div class="fst-t-row"><span>③ 歷史基準值（${unitLabel}）</span><strong>$${histAvg.toFixed(3)}（$${fmtN(histCash)}/次）</strong></div>` : ''}
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>依校正值預估年領現金流</span><strong class="fst-t-pos">$${fmtN(adjYrCash)} / 年</strong></div>
                ${warnHtml}
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>稅務提醒：54C 股利會算所得稅／二代健保；收益平準金與資本利得免稅。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys08Div">↗ 前往 SYS_08 完整配息試算</button></div>`;
            body.querySelectorAll('[data-def]').forEach(b => b.addEventListener('click', () => {
                // 切換週期時個別記憶該週期的歷史平均，避免季配 0.22 污染到半年配或年配！
                if (!toolState.deHistByFreq) toolState.deHistByFreq = {};
                toolState.deHistByFreq[String(freq)] = toolState.deHistAvg;
                toolState.deFreq = b.dataset.def;
                toolState.deHistAvg = toolState.deHistByFreq[String(b.dataset.def)] || '';
                renderEduBody();
            }));
            bindIn('eDeInc', 'deIncome'); bindIn('eDeCap', 'deCap'); bindIn('eDePct', 'deCapPct'); bindIn('eDeLots', 'deLots');
            bindIn('eDeHist', 'deHistAvg'); bindIn('eDeCut', 'deHaircut');
            _gEl('eGoSys08Div')?.addEventListener('click', () => openSys('8.ETF 未來配息與收益試算系統.html', 'WIN_SYS_08'));
            return;
        }

        // E8. 📜 遺產與贈與（傳承基礎門檻）
        if (curToolKey === 'edu_estate') {
            const tab = toolState.eduEstateTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='gift'?'is-active':''}" data-et="gift">每年贈與免稅額</button>
                <button type="button" class="fst-mini-chip ${tab==='est'?'is-active':''}" data-et="est">遺產稅基本門檻</button>
            </div>`;
            if (tab === 'gift') {
                const tgt = parseFloat(toolState.esTarget) || 0;
                const parents = parseInt(toolState.esParents, 10) || 1;
                const marry = toolState.esMarry === 'yes';
                const annualCap = parents * 244;
                const marryBonus = marry ? parents * 100 : 0;
                const firstYr = annualCap + marryBonus;
                const needYrs = tgt <= firstYr ? 1 : (1 + Math.ceil((tgt - firstYr) / annualCap));
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>台灣每人每年可以免稅送出去 <strong>244 萬元</strong>。爸媽兩人加起來每年就有 488 萬，子女結婚時每人還能再多 100 萬！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>想移轉資產（萬元）</label><input id="eEsTgt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.esTarget)}"></div>
                    <div class="fst-t-field"><label>贈與人數（父／母）</label><select id="eEsPar">
                        <option value="1" ${parents===1?'selected':''}>1 人（每年 244 萬）</option>
                        <option value="2" ${parents===2?'selected':''}>2 人（每年 488 萬）</option>
                    </select></div>
                    <div class="fst-t-field"><label>搭配子女結婚</label><select id="eEsMar">
                        <option value="no" ${!marry?'selected':''}>否</option>
                        <option value="yes" ${marry?'selected':''}>是（每人多 +100 萬）</option>
                    </select></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">第 1 年免稅額：${annualCap} 萬${marryBonus ? ` ＋ 婚嫁 ${marryBonus} 萬 ＝ ${firstYr} 萬` : ''}</span>
                    移轉 ${tgt} 萬免繳贈與稅，最快需 <strong style="font-size:14px;" class="fst-t-pos">約 ${needYrs} 個年度</strong>
                </div>`;
            } else {
                const estW = parseFloat(toolState.esEstate) || 0;
                const hasSpouse = toolState.esSpouse === 'yes';
                const kids = Math.max(0, parseInt(toolState.esKids, 10) || 0);
                // 2024+ Taiwan estate tax base exemption/deductions (in 萬元)
                const baseEx = 1333;
                const spouseD = hasSpouse ? 553 : 0;
                const kidsD = kids * 56;
                const funeralD = 138;
                const totalFree = baseEx + spouseD + kidsD + funeralD;
                const taxable = Math.max(0, estW - totalFree);
                const estTax = taxable * 0.10;
                const stCls = taxable === 0 ? 'is-green' : 'is-yellow';
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>遺產稅有很厚的免稅墊子（基本免稅 1,333 萬＋配偶／子女／喪葬扣除額）。<strong>沒超過總額就 0 元免稅</strong>，別自己嚇自己。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>粗估遺產總額（萬元）</label><input id="eEsAmt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.esEstate)}"></div>
                    <div class="fst-t-field"><label>有無配偶</label><select id="eEsSp"><option value="yes" ${hasSpouse?'selected':''}>有（+553 萬）</option><option value="no" ${!hasSpouse?'selected':''}>無</option></select></div>
                    <div class="fst-t-field"><label>子女／父母人數</label><input id="eEsKid" type="number" min="0" max="10" value="${escHtml(toolState.esKids)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">免稅＋扣除：1,333 + ${spouseD} + ${kidsD} + 138 ＝ <strong>${totalFree.toLocaleString()} 萬</strong></span>
                    超過部分（課稅淨額）：<strong>${taxable.toLocaleString()} 萬</strong> → 預估稅額（10%）約 <strong>${estTax.toFixed(1)} 萬</strong>
                </div>
                <div class="fst-t-card"><span class="fst-edu-status ${stCls}">${taxable === 0 ? '🟢 未達課稅門檻，遺產稅 0 元' : '🟡 超過免稅門檻，建議提早搭配贈與規劃'}</span></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduEstateTab = b.dataset.et; renderEduBody(); }));
            bindIn('eEsTgt', 'esTarget'); bindSel('eEsPar', 'esParents'); bindSel('eEsMar', 'esMarry');
            bindIn('eEsAmt', 'esEstate'); bindSel('eEsSp', 'esSpouse'); bindIn('eEsKid', 'esKids');
            return;
        }

        // E9. 🏠 買房與租房（SYS_14）
        if (curToolKey === 'edu_housing') {
            const tab = toolState.eduHousingTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='house'?'is-active':''}" data-et="house">房貸寬限期</button>
                <button type="button" class="fst-mini-chip ${tab==='rent'?'is-active':''}" data-et="rent">租金房貸比</button>
                <button type="button" class="fst-mini-chip ${tab==='cost'?'is-active':''}" data-et="cost">隱藏總成本</button>
            </div>`;
            if (tab === 'house') {
                const amt = (parseFloat(toolState.epHouseLoan) || 0) * 10000;
                const yrs = Math.max(1, parseInt(toolState.epHouseYrs, 10) || 30);
                const r = (parseFloat(toolState.epHouseRate) || 0) / 100 / 12;
                const inc = Math.max(1, parseFloat(toolState.epIncome) || 1);
                const gracePay = amt * r;
                const n = yrs * 12;
                const fullPay = r > 0 ? amt * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1) : amt / n;
                const pct = (fullPay / inc) * 100;
                const stCls = pct <= 35 ? 'is-green' : (pct <= 45 ? 'is-yellow' : 'is-red');
                const stTxt = pct <= 35 ? '🟢 輕鬆（佔收入 35% 以下）' : (pct <= 45 ? '🟡 偏緊，生活彈性變小' : '🔴 壓力大！建議拉長年期或提高自備款');
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>房貸寬限期前 2～3 年只繳利息、不還本金，月付看似超輕鬆；但<strong>寬限期一結束，剩餘本金得在更短年限內攤完，月付金常會瞬間跳漲 1.6～2 倍</strong>，簽約前務必先算好跳升後的金額！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>房貸總額（萬元）</label><input id="eHlAmt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.epHouseLoan)}"></div>
                    <div class="fst-t-field"><label>年利率 (%)</label><input id="eHlRate" type="number" step="0.05" value="${escHtml(toolState.epHouseRate)}"></div>
                    <div class="fst-t-field"><label>貸款年限</label><input id="eHlYrs" type="number" step="1" value="${escHtml(toolState.epHouseYrs)}"></div>
                    <div class="fst-t-field"><label>家庭月收入</label><input id="eHlInc" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.epIncome)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">收支比 ＝ 寬限期後月付 ÷ 家庭月收入</span>
                    $${fmtN(fullPay)} ÷ $${fmtN(inc)} ＝ <strong style="font-size:14px;">${pct.toFixed(1)}%</strong>
                </div>
                <div class="fst-t-card">
                    <span class="fst-edu-status ${stCls}">${stTxt}</span>
                    <div class="fst-t-row"><span>寬限期內（只繳息）</span><strong>$${fmtN(gracePay)} / 月</strong></div>
                    <div class="fst-t-row"><span>寬限期後（本息均攤）</span><strong class="fst-t-neg">$${fmtN(fullPay)} / 月（多 $${fmtN(fullPay - gracePay)}）</strong></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys14">↗ 前往 SYS_14 房貸管理</button></div>`;
            } else if (tab === 'rent') {
                const priceW = parseFloat(toolState.hsPrice) || 0;
                const price = priceW * 10000;
                const rent = parseFloat(toolState.hsRent) || 0;
                const mgmt = parseFloat(toolState.hsMgmt) || 0;
                const taxYr = parseFloat(toolState.hsTax) || 0;
                const grossYield = price > 0 ? ((rent * 12) / price) * 100 : 0;
                const netYield = price > 0 ? ((rent * 12 - mgmt * 12 - taxYr) / price) * 100 : 0;
                const buyCostMo = (price * 0.8 * 0.022) / 12 + mgmt + taxYr / 12;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>跟房東比看「<strong>買房單月純利息＋管理費</strong>」有沒有比房租便宜。淨投報低於 2% 時，通常<strong>租房比較划算</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>房子總價（萬元）</label><input id="eHsPr" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hsPrice)}"></div>
                    <div class="fst-t-field"><label>同樣房型月租（元）</label><input id="eHsRt" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hsRent)}"></div>
                    <div class="fst-t-field"><label>每月管理費</label><input id="eHsMg" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hsMgmt)}"></div>
                    <div class="fst-t-field"><label>每年房屋地價稅</label><input id="eHsTx" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hsTax)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>毛租金投報率 / 淨投報率</span><strong>${grossYield.toFixed(2)}% / ${netYield.toFixed(2)}%</strong></div>
                    <div class="fst-t-row"><span>買房純成本（貸8成 2.2% 息+管理稅）</span><strong>約 $${fmtN(buyCostMo)} / 月</strong></div>
                    <div class="fst-t-row"><span>結論</span><strong class="${rent < buyCostMo ? 'fst-t-pos' : 'fst-t-neg'}">${rent < buyCostMo ? '單看成本：租房比較省' : '單看成本：買房不吃虧'}</strong></div>
                </div>`;
            } else {
                const priceW = parseFloat(toolState.hsPrice) || 0;
                const down = priceW * 0.2;
                const fee = priceW * ((parseFloat(toolState.hsFeePct) || 0) / 100);
                const taxEtc = priceW * 0.015; // 契稅+代書+規費粗估
                const deco = parseFloat(toolState.hsDeco) || 0;
                const totalCash = down + fee + taxEtc + deco;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>買房不是只準備 2 成頭期款！仲介費、契稅代書、裝潢家電加起來，<strong>往往要多準備 1 成現金</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>房子總價（萬元）</label><input id="eHsPr2" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hsPrice)}"></div>
                    <div class="fst-t-field"><label>仲介費比例 (%)</label><input id="eHsFee" type="number" step="0.5" value="${escHtml(toolState.hsFeePct)}"></div>
                    <div class="fst-t-field"><label>裝潢家電預算（萬）</label><input id="eHsDec" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.hsDeco)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>頭期款 (20%)</span><strong>${down.toFixed(1)} 萬</strong></div>
                    <div class="fst-t-row"><span>仲介費 ＋ 契稅代書規費(約1.5%)</span><strong>${(fee + taxEtc).toFixed(1)} 萬</strong></div>
                    <div class="fst-t-row"><span>裝潢與家電</span><strong>${deco.toFixed(1)} 萬</strong></div>
                    <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>真正要準備的自備現金</span><span class="fst-t-big fst-t-neg">${totalCash.toFixed(1)} 萬</span></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduHousingTab = b.dataset.et; renderEduBody(); }));
            bindIn('eHlAmt', 'epHouseLoan'); bindIn('eHlRate', 'epHouseRate'); bindIn('eHlYrs', 'epHouseYrs'); bindIn('eHlInc', 'epIncome');
            bindIn('eHsPr', 'hsPrice'); bindIn('eHsPr2', 'hsPrice'); bindIn('eHsRt', 'hsRent'); bindIn('eHsMg', 'hsMgmt'); bindIn('eHsTx', 'hsTax');
            bindIn('eHsFee', 'hsFeePct'); bindIn('eHsDec', 'hsDeco');
            _gEl('eGoSys14')?.addEventListener('click', () => openSys('14.不動產與房貸現金流管理系統.html', 'WIN_SYS_14'));
            return;
        }

        // E10. 💳 債務陷阱（0 利率 / 循環息 / APR）
        if (curToolKey === 'edu_debt') {
            const tab = toolState.eduDebtTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='zero'?'is-active':''}" data-et="zero">0利率 vs 折價</button>
                <button type="button" class="fst-mini-chip ${tab==='rev'?'is-active':''}" data-et="rev">循環息 15%</button>
                <button type="button" class="fst-mini-chip ${tab==='apr'?'is-active':''}" data-et="apr">開辦費真實利率</button>
            </div>`;
            if (tab === 'zero') {
                const p = parseFloat(toolState.dbPrice) || 0;
                const m = Math.max(1, parseInt(toolState.dbMonths, 10) || 12);
                const disc = parseFloat(toolState.dbCashDisc) || 0;
                const altR = (parseFloat(toolState.dbAltRate) || 0) / 100;
                const earned = ((p - disc) * altR * (m / 12)) / 2;
                const winCash = disc >= earned;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>結帳時遇到「刷卡 0 利率分期」vs「現金現折」，別只看 0 利率就心動！把現金折扣換算成年化報酬，如果<strong>省下的折扣率高於你把錢拿去投資的年化報酬</strong>，直接付現拿折扣反而更賺！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>商品原價</label><input id="eDbP" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.dbPrice)}"></div>
                    <div class="fst-t-field"><label>分期月數</label><input id="eDbM" type="number" step="3" value="${escHtml(toolState.dbMonths)}"></div>
                    <div class="fst-t-field"><label>付現可折價多少</label><input id="eDbD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.dbCashDisc)}"></div>
                    <div class="fst-t-field"><label>你的資金年報酬 (%)</label><input id="eDbR" type="number" step="0.5" value="${escHtml(toolState.dbAltRate)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>一次付現直接省</span><strong>$${fmtN(disc)}</strong></div>
                    <div class="fst-t-row"><span>選 0 利率分期期間賺的利息</span><strong>約 $${fmtN(earned)}</strong></div>
                    <div class="fst-t-row"><span>比較划算的是</span><strong class="fst-t-pos">${winCash ? '一次付現拿折扣！' : '選 0 利率分期！'}</strong></div>
                </div>`;
            } else if (tab === 'rev') {
                const bal = parseFloat(toolState.dbRevBal) || 0;
                const rMo = (parseFloat(toolState.dbRevRate) || 15) / 100 / 12;
                const pay = Math.max(100, parseFloat(toolState.dbRevMo) || 3000);
                let cur = bal, months = 0, totInt = 0;
                if (pay <= cur * rMo) {
                    months = 999;
                } else {
                    while (cur > 0 && months < 240) {
                        const it = cur * rMo;
                        totInt += it;
                        cur = cur + it - pay;
                        months++;
                    }
                }
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>信用卡循環息高達 <strong>15%</strong>，每個月還得太少，還進去的錢幾乎都被利息吃掉，本金越滾越慢。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>未繳卡費餘額</label><input id="eDbRB" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.dbRevBal)}"></div>
                    <div class="fst-t-field"><label>循環年利率 (%)</label><input id="eDbRR" type="number" step="0.5" value="${escHtml(toolState.dbRevRate)}"></div>
                    <div class="fst-t-field"><label>每月打算還多少</label><input id="eDbRM" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.dbRevMo)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>多久才能還清</span><strong class="fst-t-neg">${months >= 240 ? '利息太高還不完！' : `${months} 個月（約 ${(months/12).toFixed(1)} 年）`}</strong></div>
                    <div class="fst-t-row"><span>白白多送銀行的總利息</span><strong class="fst-t-neg">${months >= 240 ? '無上限' : `$${fmtN(totInt)}`}</strong></div>
                </div>`;
            } else {
                const amt = Math.max(1, parseFloat(toolState.dbAprAmt) || 300000);
                const fee = parseFloat(toolState.dbAprFee) || 0;
                const nomR = (parseFloat(toolState.dbAprRate) || 2.5) / 100 / 12;
                const n = Math.max(1, parseInt(toolState.dbAprYrs, 10) || 5) * 12;
                const moPay = nomR > 0 ? amt * nomR * Math.pow(1 + nomR, n) / (Math.pow(1 + nomR, n) - 1) : amt / n;
                // Binary search effective APR on (amt - fee)
                const netRecv = Math.max(1, amt - fee);
                let lo = 0, hi = 0.1;
                for (let k = 0; k < 40; k++) {
                    const mid = (lo + hi) / 2;
                    const pv = mid > 0 ? moPay * (1 - Math.pow(1 + mid, -n)) / mid : moPay * n;
                    if (pv > netRecv) lo = mid; else hi = mid;
                }
                const realApr = ((lo + hi) / 2) * 12 * 100;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>銀行廣告寫利率很低，但收一筆「<strong>開辦費</strong>」就等於你實際拿到的錢變少了，換算回來才是<strong>真實年利率 (APR)</strong>。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>借款金額</label><input id="eDbAA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.dbAprAmt)}"></div>
                    <div class="fst-t-field"><label>開辦費／手續費</label><input id="eDbAF" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.dbAprFee)}"></div>
                    <div class="fst-t-field"><label>廣告年利率 (%)</label><input id="eDbAR" type="number" step="0.1" value="${escHtml(toolState.dbAprRate)}"></div>
                    <div class="fst-t-field"><label>貸款年限</label><input id="eDbAY" type="number" step="1" value="${escHtml(toolState.dbAprYrs)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">實拿 $${fmtN(netRecv)}，每月還 $${fmtN(moPay)}</span>
                    真實年利率 APR ＝ <strong style="font-size:14px;" class="fst-t-neg">${realApr.toFixed(2)}%</strong>（比廣告多 ${(realApr - parseFloat(toolState.dbAprRate || 0)).toFixed(2)}%）
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduDebtTab = b.dataset.et; renderEduBody(); }));
            bindIn('eDbP', 'dbPrice'); bindIn('eDbM', 'dbMonths'); bindIn('eDbD', 'dbCashDisc'); bindIn('eDbR', 'dbAltRate');
            bindIn('eDbRB', 'dbRevBal'); bindIn('eDbRR', 'dbRevRate'); bindIn('eDbRM', 'dbRevMo');
            bindIn('eDbAA', 'dbAprAmt'); bindIn('eDbAF', 'dbAprFee'); bindIn('eDbAR', 'dbAprRate'); bindIn('eDbAY', 'dbAprYrs');
            return;
        }

        // E11. ⏰ 時間成本（早開始 vs 晚開始 / 拿鐵因子）
        if (curToolKey === 'edu_time') {
            const tab = toolState.eduTimeTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='early'?'is-active':''}" data-et="early">早 10 年 vs 晚 10 年</button>
                <button type="button" class="fst-mini-chip ${tab==='latte'?'is-active':''}" data-et="latte">拿鐵因子</button>
            </div>`;
            if (tab === 'early') {
                const mo = parseFloat(toolState.tmMonthly) || 0;
                const r = (parseFloat(toolState.tmRate) || 0) / 100 / 12;
                const eAge = parseInt(toolState.tmEarlyAge, 10) || 25;
                const lAge = parseInt(toolState.tmLateAge, 10) || 35;
                const rAge = parseInt(toolState.tmRetAge, 10) || 60;
                const calcFv = (yrs) => {
                    const n = Math.max(0, yrs) * 12;
                    return r > 0 ? mo * ((Math.pow(1 + r, n) - 1) / r) : mo * n;
                };
                const fvE = calcFv(rAge - eAge);
                const fvL = calcFv(rAge - lAge);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>複利最驚人的引擎不是高報酬，而是<strong>提早開始的時間</strong>！25 歲開始存 10 年就停扣，往往到了 60 歲還能贏過 35 歲才開始連續存 25 年的人，這就是複利滾雪球的「早鳥紅利」！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>每月定期投入</label><input id="eTmM" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.tmMonthly)}"></div>
                    <div class="fst-t-field"><label>年化報酬 (%)</label><input id="eTmR" type="number" step="0.5" value="${escHtml(toolState.tmRate)}"></div>
                    <div class="fst-t-field"><label>早開始 / 晚開始（歲）</label><div style="display:flex;gap:3px;"><input id="eTmE" type="number" value="${escHtml(toolState.tmEarlyAge)}"><input id="eTmL" type="number" value="${escHtml(toolState.tmLateAge)}"></div></div>
                    <div class="fst-t-field"><label>預計領回年齡（歲）</label><input id="eTmRet" type="number" value="${escHtml(toolState.tmRetAge)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>${eAge} 歲開始 → ${rAge} 歲滾出</span><strong class="fst-t-pos">${fmtW(fvE)}</strong></div>
                    <div class="fst-t-row"><span>${lAge} 歲開始 → ${rAge} 歲滾出</span><strong>${fmtW(fvL)}</strong></div>
                    <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>晚開始少賺的複利</span><span class="fst-t-big fst-t-neg">少 ${fmtW(Math.max(0, fvE - fvL))}</span></div>
                </div>`;
            } else {
                const cup = parseFloat(toolState.tmCoffee) || 0;
                const yrs = Math.max(1, parseFloat(toolState.tmLatteYrs) || 20);
                const r = (parseFloat(toolState.tmLatteRate) || 6) / 100 / 12;
                const mo = cup * 30;
                const n = yrs * 12;
                const fv = r > 0 ? mo * ((Math.pow(1 + r, n) - 1) / r) : mo * n;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>每天一杯飲料感覺沒多少錢，但換成「拿去投資滾複利」，就能看見這筆小習慣的真正重量。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>每天小花費（元）</label><input id="eTmC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.tmCoffee)}"></div>
                    <div class="fst-t-field"><label>持續幾年 / 報酬率%</label><div style="display:flex;gap:3px;"><input id="eTmY" type="number" value="${escHtml(toolState.tmLatteYrs)}"><input id="eTmLR" type="number" step="0.5" value="${escHtml(toolState.tmLatteRate)}"></div></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">每月存下：$${fmtN(cup)} × 30 天 ＝ $${fmtN(mo)} / 月</span>
                    放 ${yrs} 年滾出 ＝ <strong style="font-size:14px;" class="fst-t-pos">約 ${fmtW(fv)}</strong>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduTimeTab = b.dataset.et; renderEduBody(); }));
            bindIn('eTmM', 'tmMonthly'); bindIn('eTmR', 'tmRate'); bindIn('eTmE', 'tmEarlyAge'); bindIn('eTmL', 'tmLateAge'); bindIn('eTmRet', 'tmRetAge');
            bindIn('eTmC', 'tmCoffee'); bindIn('eTmY', 'tmLatteYrs'); bindIn('eTmLR', 'tmLatteRate');
            return;
        }

        // E12. 💼 薪資結構（實領與時薪 / 年終扣繳）
        if (curToolKey === 'edu_salary') {
            const tab = toolState.eduSalaryTab;
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='net'?'is-active':''}" data-et="net">實領與真實時薪</button>
                <button type="button" class="fst-mini-chip ${tab==='bonus'?'is-active':''}" data-et="bonus">年終扣繳 5%</button>
            </div>`;
            if (tab === 'net') {
                const gross = parseFloat(toolState.slGross) || 0;
                const li = parseFloat(toolState.slLiFee) || 0;
                const hi = parseFloat(toolState.slHiFee) || 0;
                const volPct = Math.max(0, Math.min(6, parseFloat(toolState.slVolPct) || 0));
                const vol = gross * (volPct / 100);
                const net = gross - li - hi - vol;
                const hrs = Math.max(1, parseFloat(toolState.slHours) || 160);
                const hourly = net / hrs;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>月薪 ≠ 實際拿到手的錢。扣完勞健保與勞退自提後除以每月工時，才知道你<strong>每小時真正賺多少</strong>（拿來評估買東西值不值超好用）。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>帳面月薪（元）</label><input id="eSlG" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.slGross)}"></div>
                    <div class="fst-t-field"><label>每月總工時</label><input id="eSlH" type="number" step="8" value="${escHtml(toolState.slHours)}"></div>
                    <div class="fst-t-field"><label>勞保 / 健保自付</label><div style="display:flex;gap:3px;"><input id="eSlLi" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.slLiFee)}"><input id="eSlHi" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.slHiFee)}"></div></div>
                    <div class="fst-t-field"><label>勞退自提 (0~6%)</label><input id="eSlV" type="number" min="0" max="6" step="1" value="${escHtml(toolState.slVolPct)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>真正進口袋的實領月薪</span><span class="fst-t-big fst-t-pos">$${fmtN(net)}</span></div>
                    <div class="fst-t-row"><span>你的真實時薪（實領 ÷ ${hrs} 小時）</span><strong>$${Math.round(hourly).toLocaleString()} / 小時</strong></div>
                    <div class="fst-t-row"><span>小體感：買 $3,000 物品要上班</span><strong>${hourly > 0 ? (3000 / hourly).toFixed(1) : '-'} 小時</strong></div>
                </div>`;
            } else {
                const bonus = parseFloat(toolState.slBonus) || 0;
                const over = bonus >= 88501;
                const withheld = over ? Math.round(bonus * 0.05) : 0;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>年終獎金超過 <strong>88,501 元</strong> 時，公司依法會先幫你「預扣 5%」交給國稅局。<strong>這不是多抽的稅</strong>，明年報稅時可以全數拿回來抵或退稅！</div>
                <div class="fst-t-field"><label>預估年終／非固定獎金（元）</label><input id="eSlB" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.slBonus)}"></div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>是否觸發先扣 5% 門檻</span><strong class="${over ? 'fst-t-neg' : 'fst-t-pos'}">${over ? '是（超過 88,501 元）' : '否（全額實領）'}</strong></div>
                    <div class="fst-t-row"><span>公司先代扣金額（明年報稅可退/抵）</span><strong>$${fmtN(withheld)}</strong></div>
                    <div class="fst-t-row"><span>發放當天實際入帳</span><strong class="fst-t-pos">$${fmtN(bonus - withheld)}</strong></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduSalaryTab = b.dataset.et; renderEduBody(); }));
            bindIn('eSlG', 'slGross'); bindIn('eSlH', 'slHours'); bindIn('eSlLi', 'slLiFee'); bindIn('eSlHi', 'slHiFee'); bindIn('eSlV', 'slVolPct');
            bindIn('eSlB', 'slBonus');
            return;
        }

        // E13. 🎲 蒙地卡羅機率模擬（SYS_07 / SYS_17）
        if (curToolKey === 'edu_mc') {
            const initAmt = Math.max(0, parseFloat(toolState.mcInit) || 0);
            const moAmt = Math.max(0, parseFloat(toolState.mcMonthly) || 0);
            const mu = (parseFloat(toolState.mcRet) || 7) / 100;
            const sigma = Math.max(0, parseFloat(toolState.mcVol) || 15) / 100;
            const yrs = Math.max(1, Math.min(40, parseInt(toolState.mcYrs, 10) || 15));
            // Deterministic PRNG seeded by mcSeed so re-roll works cleanly
            let s = (Number(toolState.mcSeed) || 1) * 9301 + 49297;
            const rand = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
            const randn = () => {
                const u1 = Math.max(1e-6, rand()), u2 = rand();
                return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
            };
            const trials = 300;
            const finals = [];
            for (let t = 0; t < trials; t++) {
                let bal = initAmt;
                for (let y = 0; y < yrs; y++) {
                    const r = mu + sigma * randn();
                    bal = Math.max(0, bal * (1 + r) + moAmt * 12 * (1 + r * 0.5));
                }
                finals.push(bal);
            }
            finals.sort((a, b) => a - b);
            const p10 = finals[Math.floor(trials * 0.10)] || 0;
            const p50 = finals[Math.floor(trials * 0.50)] || 0;
            const p90 = finals[Math.floor(trials * 0.90)] || 0;
            const totalIn = initAmt + moAmt * 12 * yrs;
            const maxBar = Math.max(1, p90);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>市場不會每年乖乖給你固定報酬！蒙地卡羅就像「<strong>擲骰子跑 300 種平行宇宙</strong>」，同時算出運氣很差（P10）、一般正常（P50）、運氣很好（P90）三種結果。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>起始本金（元）</label><input id="eMcInit" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.mcInit)}"></div>
                <div class="fst-t-field"><label>每月加碼（元）</label><input id="eMcMo" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.mcMonthly)}"></div>
                <div class="fst-t-field"><label>預期年化報酬 (%)</label><input id="eMcRet" type="number" step="0.5" value="${escHtml(toolState.mcRet)}"></div>
                <div class="fst-t-field"><label>年化波動度 (%)</label><input id="eMcVol" type="number" step="1" value="${escHtml(toolState.mcVol)}"></div>
                <div class="fst-t-field"><label>投資年數（年）</label><input id="eMcYrs" type="number" min="1" max="40" step="1" value="${escHtml(toolState.mcYrs)}"></div>
                <div class="fst-t-field"><label>重新模擬</label><button type="button" class="fst-mini-chip" id="eMcReroll" style="padding:6px 8px;width:100%;">🎲 再擲 300 次</button></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>總投入本金</span><strong>${fmtW(totalIn)}</strong></div>
                <div class="fst-mc-bar-row">
                    <div class="fst-t-row"><span>🔴 P10 運氣較差 (倒數 10%)</span><strong class="fst-t-neg">${fmtW(p10)}</strong></div>
                    <div class="fst-mc-track"><div class="fst-mc-fill" style="width:${Math.min(100, (p10/maxBar)*100)}%;background:#c0392b;"></div></div>
                </div>
                <div class="fst-mc-bar-row">
                    <div class="fst-t-row"><span>🟢 P50 一般中位數</span><strong class="fst-t-pos">${fmtW(p50)}</strong></div>
                    <div class="fst-mc-track"><div class="fst-mc-fill" style="width:${Math.min(100, (p50/maxBar)*100)}%;background:#1e7a46;"></div></div>
                </div>
                <div class="fst-mc-bar-row">
                    <div class="fst-t-row"><span>🔵 P90 運氣很好 (前 10%)</span><strong>${fmtW(p90)}</strong></div>
                    <div class="fst-mc-track"><div class="fst-mc-fill" style="width:100%;background:#3a7ca5;"></div></div>
                </div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;margin-top:3px;"><span>💡 避坑：規劃退休金請用 <strong>P10～P50</strong> 之間做底線，別拿 P90 當必然結果。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys17Mc">↗ 前往 SYS_17 時光機模擬</button></div>`;
            bindIn('eMcInit', 'mcInit'); bindIn('eMcMo', 'mcMonthly'); bindIn('eMcRet', 'mcRet'); bindIn('eMcVol', 'mcVol'); bindIn('eMcYrs', 'mcYrs');
            _gEl('eMcReroll')?.addEventListener('click', () => { toolState.mcSeed = (Number(toolState.mcSeed) || 1) + 1; renderEduBody(); });
            _gEl('eGoSys17Mc')?.addEventListener('click', () => openSys('17.全系統時光機模擬中心.html', 'WIN_SYS_17'));
            return;
        }

        // E14. ⚡ 夏普比率與 Beta（SYS_07）
        if (curToolKey === 'edu_sharpe') {
            const tab = toolState.eduSharpeTab || 'sharpe';
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='sharpe'?'is-active':''}" data-et="sharpe">夏普比率（CP值）</button>
                <button type="button" class="fst-mini-chip ${tab==='beta'?'is-active':''}" data-et="beta">Beta（大盤放大鏡）</button>
            </div>`;
            if (tab === 'sharpe') {
                const ret = parseFloat(toolState.shRet) || 0;
                const rf = parseFloat(toolState.shRf) || 1.7;
                const vol = Math.max(0.1, parseFloat(toolState.shVol) || 14);
                const sharpe = (ret - rf) / vol;
                const stCls = sharpe >= 1.0 ? 'is-green' : (sharpe >= 0.5 ? 'is-yellow' : 'is-red');
                const stTxt = sharpe >= 1.5 ? '🟢 優秀！每承擔 1 分波動換回的報酬很划算' : (sharpe >= 1.0 ? '🟢 良好（大於 1 代表 CP 值合格）' : (sharpe >= 0.5 ? '🟡 普通，波動偏大但報酬尚可' : '🔴 偏低，承擔的晃動與報酬不成比例'));
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>夏普比率就是「<strong>投資 CP 值</strong>」——扣掉穩拿的定存利率後，每忍受 1% 的劇烈晃動，到底幫你多賺回幾 % 報酬？越高越讚！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>標的年化報酬 (%)</label><input id="eShR" type="number" step="0.5" value="${escHtml(toolState.shRet)}"></div>
                    <div class="fst-t-field"><label>無風險定存利率 (%)</label><input id="eShRf" type="number" step="0.1" value="${escHtml(toolState.shRf)}"></div>
                    <div class="fst-t-field"><label>標的年化波動度 (%)</label><input id="eShV" type="number" step="0.5" value="${escHtml(toolState.shVol)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">算式：(年化報酬 − 定存利率) ÷ 波動度</span>
                    (${ret}% − ${rf}%) ÷ ${vol}% ＝ <strong style="font-size:14px;">${sharpe.toFixed(2)}</strong>
                </div>
                <div class="fst-t-card"><div class="fst-edu-status ${stCls}">${stTxt}</div></div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Sh">↗ 前往 SYS_07 查看投組夏普</button></div>`;
            } else {
                const beta = parseFloat(toolState.shBeta) || 1;
                const mkt = parseFloat(toolState.shMktChg) || -10;
                const cap = parseFloat(toolState.shCap) || 1000000;
                const estPct = beta * mkt;
                const estAmt = cap * (estPct / 100);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>Beta（β）就是「<strong>跟大盤的放大鏡</strong>」。Beta = 1 跟大盤同步；0.6 代表比較溫和抗跌；1.3 代表漲跌都比大盤猛 3 成。</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>標的 Beta 係數</label><input id="eShB" type="number" step="0.05" value="${escHtml(toolState.shBeta)}"></div>
                    <div class="fst-t-field"><label>假設大盤漲跌 (%)</label><input id="eShM" type="number" step="1" value="${escHtml(toolState.shMktChg)}"></div>
                    <div class="fst-t-field"><label>你的投入金額（元）</label><input id="eShC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.shCap)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">算式：大盤漲跌 × Beta 係數</span>
                    ${mkt}% × ${beta} ＝ <strong style="font-size:14px;" class="${estPct >= 0 ? 'fst-t-pos' : 'fst-t-neg'}">${estPct >= 0 ? '+' : ''}${estPct.toFixed(1)}%</strong>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>你的帳面預估波動</span><strong class="${estAmt >= 0 ? 'fst-t-pos' : 'fst-t-neg'}">${estAmt >= 0 ? '+' : '-'}$${fmtN(Math.abs(estAmt))}</strong></div>
                    <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：高 Beta 牛市很爽，但熊市也跌得最重。</span></div>
                </div>
                <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Sh">↗ 前往 SYS_07 查看投組 Beta</button></div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduSharpeTab = b.dataset.et; renderEduBody(); }));
            bindIn('eShR', 'shRet'); bindIn('eShRf', 'shRf'); bindIn('eShV', 'shVol');
            bindIn('eShB', 'shBeta'); bindIn('eShM', 'shMktChg'); bindIn('eShC', 'shCap');
            _gEl('eGoSys07Sh')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E15. 🌊 波動度與最大回撤 MDD（SYS_07）
        if (curToolKey === 'edu_vol') {
            const tab = toolState.eduVolTab || 'vol';
            let inner = `<div class="fst-t-subtabs">
                <button type="button" class="fst-mini-chip ${tab==='vol'?'is-active':''}" data-et="vol">標準差正常晃動</button>
                <button type="button" class="fst-mini-chip ${tab==='mdd'?'is-active':''}" data-et="mdd">MDD 最痛蒸發</button>
            </div>`;
            if (tab === 'vol') {
                const r = parseFloat(toolState.vlRet) || 8;
                const v = Math.max(0, parseFloat(toolState.vlVol) || 15);
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>看到「長期年化報酬 8%」別以為每年都穩領 8%！<strong>標準差（波動度 σ）</strong>告訴你正常年份上下震盪有多劇烈：約有 68% 機率落在「報酬 ± 1 倍波動」，極端年份甚至會晃到 ± 2 倍！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>平均年化報酬 (%)</label><input id="eVlR" type="number" step="0.5" value="${escHtml(toolState.vlRet)}"></div>
                    <div class="fst-t-field"><label>年化波動度 / 標準差 (%)</label><input id="eVlV" type="number" step="1" value="${escHtml(toolState.vlVol)}"></div>
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>約 68% 年份會落在（±1倍）</span><strong>${(r - v).toFixed(1)}% ～ +${(r + v).toFixed(1)}%</strong></div>
                    <div class="fst-t-row"><span>極端年份可能到（±2倍）</span><strong class="fst-t-neg">${(r - 2*v).toFixed(1)}% ～ +${(r + 2*v).toFixed(1)}%</strong></div>
                    <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：遇到負報酬年份很正常，別在晃到下緣時嚇到砍在阿呆谷。</span></div>
                </div>`;
            } else {
                const cap = parseFloat(toolState.vlCap) || 1000000;
                const mdd = Math.max(1, Math.min(95, parseFloat(toolState.vlMdd) || 30));
                const lost = cap * (mdd / 100);
                const left = cap - lost;
                const recPct = (mdd / (100 - mdd)) * 100;
                inner += `<div class="fst-edu-intro"><strong>理解：</strong>MDD（最大回撤）就是「<strong>買在最高點、一路抱到最低點，帳面最多蒸發幾 %</strong>」。換算成真實金額，最能測出心臟撐不撐得住！</div>
                <div class="fst-t-grid2">
                    <div class="fst-t-field"><label>你的投資總額（元）</label><input id="eVlC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.vlCap)}"></div>
                    <div class="fst-t-field"><label>歷史最大回撤 MDD (%)</label><input id="eVlM" type="number" min="1" max="95" step="5" value="${escHtml(toolState.vlMdd)}"></div>
                </div>
                <div class="fst-edu-formula">
                    <span class="fst-edu-fstep">最高 $${fmtN(cap)} 遇上 -${mdd}% 回撤</span>
                    帳面最多蒸發 <strong style="font-size:14px;" class="fst-t-neg">-$${fmtN(lost)}</strong>（剩下 $${fmtN(left)}）
                </div>
                <div class="fst-t-card">
                    <div class="fst-t-row"><span>要從谷底漲回原點需上漲</span><strong>+${recPct.toFixed(1)}%</strong></div>
                    <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：如果看到「-$${fmtN(lost)}」會睡不著，代表股票比例太高了。</span></div>
                </div>`;
            }
            body.innerHTML = inner;
            body.querySelectorAll('[data-et]').forEach(b => b.addEventListener('click', () => { toolState.eduVolTab = b.dataset.et; renderEduBody(); }));
            bindIn('eVlR', 'vlRet'); bindIn('eVlV', 'vlVol'); bindIn('eVlC', 'vlCap'); bindIn('eVlM', 'vlMdd');
            return;
        }

        // E16. 📅 XIRR 真實年化報酬（SYS_07）
        if (curToolKey === 'edu_xirr') {
            const a1 = Math.max(0, parseFloat(toolState.xiAmt1) || 0);
            const m1 = Math.max(0, parseFloat(toolState.xiMo1) || 0);
            const a2 = Math.max(0, parseFloat(toolState.xiAmt2) || 0);
            const m2 = Math.max(0, parseFloat(toolState.xiMo2) || 0);
            const endV = Math.max(0, parseFloat(toolState.xiEnd) || 0);
            const mEnd = Math.max(Math.max(m1, m2) + 1, parseFloat(toolState.xiEndMo) || 18);
            const totIn = a1 + a2;
            const totRet = totIn > 0 ? ((endV - totIn) / totIn) * 100 : 0;
            // Solve XIRR via bisection on annual rate r: -a1*(1+r)^((mEnd-m1)/12) - a2*(1+r)^((mEnd-m2)/12) + endV = 0
            const npv = (r) => {
                const t1 = (mEnd - m1) / 12;
                const t2 = (mEnd - m2) / 12;
                return endV - a1 * Math.pow(1 + r, t1) - a2 * Math.pow(1 + r, t2);
            };
            let lo = -0.95, hi = 5.0;
            for (let k = 0; k < 50; k++) {
                const mid = (lo + hi) / 2;
                if (npv(mid) > 0) lo = mid; else hi = mid;
            }
            const xirr = ((lo + hi) / 2) * 100;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>分批買進時，後面才丟進去的錢「<strong>上場工作時間比較短</strong>」。XIRR 會精準算進每筆錢的進場時間，才是真正公平的年化成績單！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>第 1 筆買進金額（元）</label><input id="eXiA1" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.xiAmt1)}"></div>
                <div class="fst-t-field"><label>第 1 筆在第幾個月買</label><input id="eXiM1" type="number" min="0" step="1" value="${escHtml(toolState.xiMo1)}"></div>
                <div class="fst-t-field"><label>第 2 筆加碼金額（元）</label><input id="eXiA2" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.xiAmt2)}"></div>
                <div class="fst-t-field"><label>第 2 筆在第幾個月買</label><input id="eXiM2" type="number" min="0" step="1" value="${escHtml(toolState.xiMo2)}"></div>
                <div class="fst-t-field"><label>現在總市值含息（元）</label><input id="eXiEnd" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.xiEnd)}"></div>
                <div class="fst-t-field"><label>結算在第幾個月</label><input id="eXiME" type="number" min="1" step="1" value="${escHtml(toolState.xiEndMo)}"></div>
            </div>
            <div class="fst-edu-formula">
                <span class="fst-edu-fstep">總投入 $${fmtN(totIn)} → 現值 $${fmtN(endV)}（帳面總報酬 ${totRet.toFixed(1)}%）</span>
                考慮進場時間的真實年化 <strong>XIRR</strong> ＝ <strong style="font-size:14px;" class="${xirr >= 0 ? 'fst-t-pos' : 'fst-t-neg'}">${xirr.toFixed(2)}% / 年</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：第 2 筆越晚進場，同樣賺到 $${fmtN(endV - totIn)} 時 XIRR 反而越高，因為資金效率更高。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Xi">↗ 前往 SYS_07 看實戰 XIRR</button></div>`;
            bindIn('eXiA1', 'xiAmt1'); bindIn('eXiM1', 'xiMo1'); bindIn('eXiA2', 'xiAmt2'); bindIn('eXiM2', 'xiMo2');
            bindIn('eXiEnd', 'xiEnd'); bindIn('eXiME', 'xiEndMo');
            _gEl('eGoSys07Xi')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E17. 🔄 含息總報酬與 DRIP 配息再投入（SYS_07 / SYS_08）
        if (curToolKey === 'edu_drip') {
            const initAmt = Math.max(0, parseFloat(toolState.drInit) || 0);
            const g = (parseFloat(toolState.drPriceRet) || 0) / 100;
            const d = (parseFloat(toolState.drDivYld) || 0) / 100;
            const yrs = Math.max(1, parseInt(toolState.drYrs, 10) || 15);
            const priceOnly = initAmt * Math.pow(1 + g, yrs);
            let divSum = 0, px = initAmt;
            for (let y = 0; y < yrs; y++) { divSum += px * d; px = px * (1 + g); }
            const withDivCash = priceOnly + divSum;
            const dripVal = initAmt * Math.pow(1 + g + d, yrs);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買高股息 ETF 不能只看帳面價差！同樣一筆錢，<strong>「領息花掉」跟「領息立刻買回（DRIP 滾雪球）」</strong>放 15 年會拉出超大差距。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>起始本金（元）</label><input id="eDrI" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.drInit)}"></div>
                <div class="fst-t-field"><label>投資年數（年）</label><input id="eDrY" type="number" min="1" max="40" step="1" value="${escHtml(toolState.drYrs)}"></div>
                <div class="fst-t-field"><label>每年股價成長 (%)</label><input id="eDrG" type="number" step="0.5" value="${escHtml(toolState.drPriceRet)}"></div>
                <div class="fst-t-field"><label>每年配息率 (%)</label><input id="eDrD" type="number" step="0.5" value="${escHtml(toolState.drDivYld)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>① 只看股價（配息花掉）</span><strong>${fmtW(priceOnly)}</strong></div>
                <div class="fst-t-row"><span>② 含息總報酬（息存起來）</span><strong>${fmtW(withDivCash)}</strong></div>
                <div class="fst-t-row"><span>③ <strong>DRIP 配息再投入</strong></span><span class="fst-t-big fst-t-pos">${fmtW(dripVal)}</span></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>再投入多滾出的雪球紅利</span><strong class="fst-t-pos">+$${fmtN(Math.max(0, dripVal - withDivCash))}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：還沒退休不需要花息時，記得把股息再買回才能真正享受複利。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Dr">↗ 前往 SYS_07 含息追蹤</button></div>`;
            bindIn('eDrI', 'drInit'); bindIn('eDrY', 'drYrs'); bindIn('eDrG', 'drPriceRet'); bindIn('eDrD', 'drDivYld');
            _gEl('eGoSys07Dr')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E18. 📅 跨期帳單日（SYS_04）
        if (curToolKey === 'edu_bill') {
            const closeD = Math.min(28, Math.max(1, parseInt(toolState.billClose, 10) || 15));
            const dueD = Math.min(28, Math.max(1, parseInt(toolState.billDue, 10) || 3));
            const spendD = Math.min(31, Math.max(1, parseInt(toolState.billSpend, 10) || 18));
            const amt = Math.max(0, parseFloat(toolState.billAmt) || 0);
            const isNextCycle = spendD > closeD;
            const daysToClose = isNextCycle ? (30 - spendD + closeD) : (closeD - spendD);
            const closeToDue = dueD >= closeD ? (dueD - closeD) : (30 - closeD + dueD);
            const graceDays = daysToClose + closeToDue;
            const cycleLabel = isNextCycle ? '跨期計入【次月帳單】' : '計入【當月帳單】';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>信用卡有「結帳日」跟「繳款日」。只要在<strong>結帳日之後</strong>刷卡，這筆錢就會跨到下個月帳單才扣款，幫你多爭取近 40 天免息現金流！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>每月結帳日（1~28 號）</label><input id="eBlC" type="number" min="1" max="28" value="${escHtml(toolState.billClose)}"></div>
                <div class="fst-t-field"><label>每月繳款截止日（1~28 號）</label><input id="eBlD" type="number" min="1" max="28" value="${escHtml(toolState.billDue)}"></div>
                <div class="fst-t-field"><label>本次刷卡日（1~31 號）</label><input id="eBlS" type="number" min="1" max="31" value="${escHtml(toolState.billSpend)}"></div>
                <div class="fst-t-field"><label>刷卡金額（元）</label><input id="eBlA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.billAmt)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">判定規則：刷卡日 ${spendD} 號 ${isNextCycle ? '＞' : '≦'} 結帳日 ${closeD} 號</div>
                結果：<strong>${cycleLabel}</strong>（約 <strong>${graceDays} 天</strong> 後才需繳款）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>帳單歸屬期別</span><strong class="${isNextCycle ? 'fst-t-pos' : ''}">${cycleLabel}</strong></div>
                <div class="fst-t-row"><span>預估免息寬限期</span><span class="fst-t-big">約 ${graceDays} 天</span></div>
                <div class="fst-t-row"><span>SYS_04 記帳認列</span><strong>本月消費 $${fmtN(amt)}（不重複計入下月）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：流水帳以「消費日」算本月花費，銀行帳戶則在「繳款日」扣款，兩者分開才不會對帳混亂。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys04Bl">↗ 前往 SYS_04 個人現金流</button></div>`;
            bindIn('eBlC', 'billClose'); bindIn('eBlD', 'billDue'); bindIn('eBlS', 'billSpend'); bindIn('eBlA', 'billAmt');
            _gEl('eGoSys04Bl')?.addEventListener('click', () => openSys('4.個人現金流流水帳系統.html', 'WIN_SYS_04'));
            return;
        }

        // E19. 🏥 定期險 vs 終身險費率（SYS_15）
        if (curToolKey === 'edu_insrate') {
            const age = Math.max(15, Math.min(65, parseInt(toolState.insAge, 10) || 30));
            const whole = Math.max(0, parseFloat(toolState.insWhole) || 0);
            const term0 = Math.max(0, parseFloat(toolState.insTerm) || 0);
            const step = Math.max(0, parseFloat(toolState.insStep) || 0) / 100;
            const yrs = Math.max(5, Math.min(40, parseInt(toolState.insYrs, 10) || 30));
            const wholeTotal = whole * Math.min(20, yrs);
            let termTotal = 0, first10Diff = 0, investDiff = 0;
            for (let y = 0; y < yrs; y++) {
                const wPay = y < 20 ? whole : 0;
                const tPay = term0 * Math.pow(1 + step, Math.floor(y / 5));
                termTotal += tPay;
                if (y < 10) first10Diff += (wPay - tPay);
                investDiff = (investDiff + (wPay - tPay)) * 1.05;
            }
            const termLast = term0 * Math.pow(1 + step, Math.floor((yrs - 1) / 5));
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>終身險是把晚年保費提前平攤在前 20 年繳完（平準費率）；定期險則是「幾歲收幾歲的錢」（自然費率），<strong>年輕時便宜非常多</strong>，省下的差額拿去投資累積資產更靈活。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>終身險年繳（20 年期）</label><input id="eInW" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.insWhole)}"></div>
                <div class="fst-t-field"><label>定期險起始年繳（元）</label><input id="eInT" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.insTerm)}"></div>
                <div class="fst-t-field"><label>定期每 5 年調幅 (%)</label><input id="eInS" type="number" step="1" value="${escHtml(toolState.insStep)}"></div>
                <div class="fst-t-field"><label>比較年限（年）</label><input id="eInY" type="number" min="5" max="40" value="${escHtml(toolState.insYrs)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">${age} 歲起算 ${yrs} 年（至 ${age + yrs} 歲）保費總支出</div>
                終身險（繳滿 20 年）：<strong>${fmtW(wholeTotal)}</strong> ｜ 定期險（末期年繳 $${fmtN(termLast)}）：<strong>${fmtW(termTotal)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>前 10 年定期險省下現金</span><strong class="fst-t-pos">${fmtW(first10Diff)}</strong></div>
                <div class="fst-t-row"><span>${yrs} 年總保費差距（終身 − 定期）</span><strong>${fmtW(wholeTotal - termTotal)}</strong></div>
                <div class="fst-t-row"><span>差額以 5% 複利滾存 ${yrs} 年</span><span class="fst-t-big fst-t-pos">${fmtW(Math.max(0, investDiff))}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：買定期險的核心前提是「把省下來的保費真的拿去存股累積自保金」，而不是花掉。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys15Ir">↗ 前往 SYS_15 保險現金流</button></div>`;
            bindIn('eInW', 'insWhole'); bindIn('eInT', 'insTerm'); bindIn('eInS', 'insStep'); bindIn('eInY', 'insYrs');
            _gEl('eGoSys15Ir')?.addEventListener('click', () => openSys('15.保險保障缺口與保費現金流系統.html', 'WIN_SYS_15'));
            return;
        }

        // E20. 🏦 整戶質押合併維持率（SYS_09）
        if (curToolKey === 'edu_poolplg') {
            const v1 = Math.max(0, parseFloat(toolState.ppV1) || 0);
            const l1 = Math.max(1, parseFloat(toolState.ppL1) || 1);
            const v2 = Math.max(0, parseFloat(toolState.ppV2) || 0);
            const l2 = Math.max(1, parseFloat(toolState.ppL2) || 1);
            const r1 = (v1 / l1) * 100;
            const r2 = (v2 / l2) * 100;
            const totV = v1 + v2;
            const totL = l1 + l2;
            const rPool = (totV / totL) * 100;
            const dropTo130 = totV > 0 ? Math.max(0, (1 - (1.3 * totL) / totV) * 100) : 0;
            const statusCls = rPool >= 180 ? 'fst-t-pos' : (rPool >= 145 ? '' : 'fst-t-neg');
            const statusTxt = rPool >= 180 ? '🟢 安全寬裕' : (rPool >= 145 ? '🟡 留意大盤震盪' : '🔴 接近 130% 警戒');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>在同一家券商有多筆股票質押時，券商看的是<strong>「整戶合併維持率」</strong>！維持率高的那一筆（甚至無借款的擔保品）可以幫維持率低的那一筆撐住防線。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>第 1 筆擔保市值（元）</label><input id="ePpV1" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ppV1)}"></div>
                <div class="fst-t-field"><label>第 1 筆借款金額（元）</label><input id="ePpL1" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ppL1)}"></div>
                <div class="fst-t-field"><label>第 2 筆擔保市值（元）</label><input id="ePpV2" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ppV2)}"></div>
                <div class="fst-t-field"><label>第 2 筆借款金額（元）</label><input id="ePpL2" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ppL2)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：(總擔保市值 ${fmtW(totV)}) ÷ (總借款 ${fmtW(totL)}) × 100%</div>
                整戶維持率 ＝ <strong class="${statusCls}">${rPool.toFixed(1)}%</strong>（${statusTxt}）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>單獨看第 1 筆 / 第 2 筆</span><strong>${r1.toFixed(1)}% ／ ${r2.toFixed(1)}%</strong></div>
                <div class="fst-t-row"><span>整戶合併維持率</span><span class="fst-t-big ${statusCls}">${rPool.toFixed(1)}%</span></div>
                <div class="fst-t-row"><span>距離 130% 追繳抗跌緩衝</span><strong>可承受整體再跌 -${dropTo130.toFixed(1)}%</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：大跌時不一定要急著補現金，把未質押的股票「匯撥加保」同樣能瞬間拉高整戶維持率。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09Pp">↗ 前往 SYS_09 股票質押系統</button></div>`;
            bindIn('ePpV1', 'ppV1'); bindIn('ePpL1', 'ppL1'); bindIn('ePpV2', 'ppV2'); bindIn('ePpL2', 'ppL2');
            _gEl('eGoSys09Pp')?.addEventListener('click', () => openSys('9.股票質押試算與動態管理系統.html', 'WIN_SYS_09'));
            return;
        }

        // E21. 🌱 成本殖利率 YOC（SYS_07）
        if (curToolKey === 'edu_yoc') {
            const buy = Math.max(0.01, parseFloat(toolState.yocBuy) || 18.5);
            const now = Math.max(0.01, parseFloat(toolState.yocNow) || 26.0);
            const div = Math.max(0, parseFloat(toolState.yocDiv) || 0);
            const lots = Math.max(0, parseFloat(toolState.yocLots) || 0);
            const mktY = (div / now) * 100;
            const yoc = (div / buy) * 100;
            const annualCash = div * lots * 1000;
            const paybackYrs = div > 0 ? (buy / div) : 0;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>新聞報的殖利率是用「今天的高股價」算的；但對早年低檔買進的你來說，真正該看的是<strong>成本殖利率（YOC）</strong>——用「現在領的配息 ÷ 當年買進成本」，抱越久、配息越成長，你的專屬殖利率就越高！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>當年買進均價（元）</label><input id="eYcB" type="number" step="0.1" value="${escHtml(toolState.yocBuy)}"></div>
                <div class="fst-t-field"><label>目前市價（元）</label><input id="eYcN" type="number" step="0.1" value="${escHtml(toolState.yocNow)}"></div>
                <div class="fst-t-field"><label>目前全年配息（元/股）</label><input id="eYcD" type="number" step="0.05" value="${escHtml(toolState.yocDiv)}"></div>
                <div class="fst-t-field"><label>持有張數（張）</label><input id="eYcL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.yocLots)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：全年配息 ${fmtStickyDivAmt(div)} ÷ 買進均價 $${buy.toFixed(2)}</div>
                你的成本殖利率 YOC ＝ <strong class="fst-t-pos">${yoc.toFixed(2)}%</strong>（比市價殖利率高 ${(yoc - mktY).toFixed(2)}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>新聞市價殖利率（給新買的人看）</span><strong>${mktY.toFixed(2)}%</strong></div>
                <div class="fst-t-row"><span>你的成本殖利率（YOC）</span><span class="fst-t-big fst-t-pos">${yoc.toFixed(2)}%</span></div>
                <div class="fst-t-row"><span>目前年領股息 ／ 估計回本年數</span><strong>$${fmtN(annualCash)}/年（約 ${paybackYrs.toFixed(1)} 年）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：YOC 超過 8~10% 後就像一台低成本印鈔機，輕易賣出很難用同樣便宜的成本買回來。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Yc">↗ 前往 SYS_07 持股追蹤</button></div>`;
            bindIn('eYcB', 'yocBuy'); bindIn('eYcN', 'yocNow'); bindIn('eYcD', 'yocDiv'); bindIn('eYcL', 'yocLots');
            _gEl('eGoSys07Yc')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E22. 📈 央行升息房貸壓力測試（SYS_14）
        if (curToolKey === 'edu_ratehk') {
            const loan = Math.max(0, parseFloat(toolState.rhLoan) || 0);
            const r0 = Math.max(0.01, parseFloat(toolState.rhRate) || 2.185);
            const yrs = Math.max(1, Math.min(40, parseInt(toolState.rhYrs, 10) || 30));
            const hikeCodes = parseFloat(toolState.rhHike) || 0;
            const r1 = Math.max(0.01, r0 + hikeCodes * 0.25);
            const n = yrs * 12;
            const pmt = (P, annPct) => {
                const mr = (annPct / 100) / 12;
                return P * (mr * Math.pow(1 + mr, n)) / (Math.pow(1 + mr, n) - 1);
            };
            const m0 = pmt(loan, r0);
            const m1 = pmt(loan, r1);
            const mDiff = m1 - m0;
            const totDiff = mDiff * n;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>央行常說「升息半碼」就是 <strong>+0.125%</strong>、「升息一碼」就是 <strong>+0.25%</strong>。房貸金額大、年限長，利率只跳一點點，30 年累積多繳的利息常常就是一台國產車！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>房貸餘額（元）</label><input id="eRhL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rhLoan)}"></div>
                <div class="fst-t-field"><label>目前房貸利率 (%)</label><input id="eRhR" type="number" step="0.05" value="${escHtml(toolState.rhRate)}"></div>
                <div class="fst-t-field"><label>剩餘還款年限（年）</label><input id="eRhY" type="number" min="1" max="40" value="${escHtml(toolState.rhYrs)}"></div>
                <div class="fst-t-field"><label>模擬升息碼數（0.5=半碼）</label><input id="eRhH" type="number" step="0.5" value="${escHtml(toolState.rhHike)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">利率變動：${r0.toFixed(3)}% → ${r1.toFixed(3)}%（${hikeCodes >= 0 ? '+' : ''}${(hikeCodes * 0.25).toFixed(3)}%）</div>
                每月房貸：$${fmtN(m0)} → <strong class="${mDiff > 0 ? 'fst-t-neg' : 'fst-t-pos'}">$${fmtN(m1)}</strong>（${mDiff >= 0 ? '+' : ''}$${fmtN(mDiff)} / 月）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>每月月付變化</span><span class="fst-t-big ${mDiff > 0 ? 'fst-t-neg' : 'fst-t-pos'}">${mDiff >= 0 ? '+' : ''}$${fmtN(mDiff)}</span></div>
                <div class="fst-t-row"><span>每年多繳金額</span><strong>${mDiff >= 0 ? '+' : ''}$${fmtN(mDiff * 12)} / 年</strong></div>
                <div class="fst-t-row"><span>${yrs} 年累計總利息變化</span><strong class="${totDiff > 0 ? 'fst-t-neg' : 'fst-t-pos'}">${totDiff >= 0 ? '+' : ''}${fmtW(totDiff)}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：買房前務必先用「升息 2~4 碼（+0.5%~1%）」壓力測試，確認最壞情況月付仍不超過家庭收入 35%。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys14Rh">↗ 前往 SYS_14 房貸現金流</button></div>`;
            bindIn('eRhL', 'rhLoan'); bindIn('eRhR', 'rhRate'); bindIn('eRhY', 'rhYrs'); bindIn('eRhH', 'rhHike');
            _gEl('eGoSys14Rh')?.addEventListener('click', () => openSys('14.不動產與房貸現金流管理系統.html', 'WIN_SYS_14'));
            return;
        }

        // E23. 🍰 配息三分法現金流配置（SYS_06）
        if (curToolKey === 'edu_div3') {
            const tot = Math.max(0, parseFloat(toolState.d3Total) || 0);
            const pReinv = Math.min(100, Math.max(0, parseFloat(toolState.d3Reinv) || 0));
            const pDebt = Math.min(100 - pReinv, Math.max(0, parseFloat(toolState.d3Debt) || 0));
            const pLife = Math.max(0, 100 - pReinv - pDebt);
            const r = Math.max(0, parseFloat(toolState.d3Rate) || 6) / 100;
            const aReinv = tot * (pReinv / 100);
            const aDebt = tot * (pDebt / 100);
            const aLife = tot * (pLife / 100);
            const fv10 = r > 0 ? aReinv * ((Math.pow(1 + r, 10) - 1) / r) : aReinv * 10;
            const extraDiv10 = fv10 * r;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>領到股息最怕不知不覺花光！把年度配息照比例切三份：<strong>① 滾雪球再投入、② 還貸款／存備用金、③ 犒賞生活加菜</strong>，既能享受領息的快樂，又能讓資產越滾越大。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>年度總配息（元）</label><input id="eD3T" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.d3Total)}"></div>
                <div class="fst-t-field"><label>再投入預期年化 (%)</label><input id="eD3R" type="number" step="0.5" value="${escHtml(toolState.d3Rate)}"></div>
                <div class="fst-t-field"><label>① 再投入比例 (%)</label><input id="eD3I" type="number" min="0" max="100" value="${escHtml(toolState.d3Reinv)}"></div>
                <div class="fst-t-field"><label>② 還款/備用比例 (%)</label><input id="eD3D" type="number" min="0" max="100" value="${escHtml(toolState.d3Debt)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">三分比例：再投入 ${pReinv}% ／ 還款備用 ${pDebt}% ／ 生活費 ${pLife}%（自動補齊 100%）</div>
                月均分配：再投入 <strong>$${fmtN(aReinv / 12)}</strong> ｜ 還款 <strong>$${fmtN(aDebt / 12)}</strong> ｜ 生活 <strong>$${fmtN(aLife / 12)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>① 每年再投入本金</span><strong class="fst-t-pos">$${fmtN(aReinv)} / 年</strong></div>
                <div class="fst-t-row"><span>② 每年還貸／降槓桿</span><strong>$${fmtN(aDebt)} / 年</strong></div>
                <div class="fst-t-row"><span>③ 每年生活加菜金</span><strong>$${fmtN(aLife)} / 年</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>光是①持續 10 年滾出的新資產</span><span class="fst-t-big fst-t-pos">${fmtW(fv10)}（年增息 $${fmtN(extraDiv10)}）</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：上班期建議「再投入 ≧ 50%」，退休後再把生活費比例調高到 70~80%。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys06D3">↗ 前往 SYS_06 收支平衡表</button></div>`;
            bindIn('eD3T', 'd3Total'); bindIn('eD3R', 'd3Rate'); bindIn('eD3I', 'd3Reinv'); bindIn('eD3D', 'd3Debt');
            _gEl('eGoSys06D3')?.addEventListener('click', () => openSys('6.現金流量收支平衡表.html', 'WIN_SYS_06'));
            return;
        }

        // E24. 🎯 填息進度與貼息盲區（SYS_07）
        if (curToolKey === 'edu_fill') {
            const pre = Math.max(0.01, parseFloat(toolState.flPre) || 25.0);
            const div = Math.max(0.01, parseFloat(toolState.flDiv) || 0.55);
            const now = Math.max(0, parseFloat(toolState.flNow) || 24.75);
            const days = Math.max(1, parseInt(toolState.flDays, 10) || 12);
            const ref = Math.max(0, pre - div);
            const fillPct = ((now - ref) / div) * 100;
            const realPnl = (now + div) - pre;
            const realRet = (realPnl / pre) * 100;
            const isFilled = now >= pre;
            const isSticker = now < ref;
            const stTxt = isFilled ? `🟢 已完全填息（費時 ${days} 天）` : (isSticker ? '🔴 貼息中（領股息賠價差）' : `🟡 填息進行中（已完成 ${fillPct.toFixed(0)}%）`);
            const stCls = isFilled ? 'fst-t-pos' : (isSticker ? 'fst-t-neg' : '');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>除息當天股價會先扣掉配息金額（變成除息參考價）。<strong>股價漲回除息前才叫「填息」</strong>；如果一路往下跌破參考價就叫「貼息」，代表這筆股息目前只是左手換右手。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>除息前一日收盤價</label><input id="eFlP" type="number" step="0.05" value="${escHtml(toolState.flPre)}"></div>
                <div class="fst-t-field"><label>本次每股配息（元）</label><input id="eFlD" type="number" step="0.01" value="${escHtml(toolState.flDiv)}"></div>
                <div class="fst-t-field"><label>目前最新股價（元）</label><input id="eFlN" type="number" step="0.05" value="${escHtml(toolState.flNow)}"></div>
                <div class="fst-t-field"><label>除息至今交易日（天）</label><input id="eFlT" type="number" min="1" value="${escHtml(toolState.flDays)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">除息參考價：$${pre.toFixed(2)} − ${fmtStickyDivAmt(div)} ＝ <strong>$${ref.toFixed(2)}</strong></div>
                填息進度 ＝ ($${now.toFixed(2)} − $${ref.toFixed(2)}) ÷ ${fmtStickyDivAmt(div)} ＝ <strong class="${stCls}">${fillPct.toFixed(1)}%</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>目前填息狀態</span><strong class="${stCls}">${stTxt}</strong></div>
                <div class="fst-t-row"><span>含息真實損益（每股）</span><span class="fst-t-big ${realPnl >= 0 ? 'fst-t-pos' : 'fst-t-neg'}">${realPnl >= 0 ? '+' : ''}$${realPnl.toFixed(2)}（${realRet >= 0 ? '+' : ''}${realRet.toFixed(2)}%）</span></div>
                <div class="fst-t-row"><span>距離完全填息還差</span><strong>${isFilled ? '已達標！' : '$' + (pre - now).toFixed(2) + ' / 股'}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：挑選高股息 ETF 不能只看配息率，要同時確認「過去歷次填息率與平均填息天數」。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Fl">↗ 前往 SYS_07 填息追蹤</button></div>`;
            bindIn('eFlP', 'flPre'); bindIn('eFlD', 'flDiv'); bindIn('eFlN', 'flNow'); bindIn('eFlT', 'flDays');
            _gEl('eGoSys07Fl')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E25. 😊 定期定額微笑曲線（SYS_06 / SYS_07）
        if (curToolKey === 'edu_smile') {
            const p1 = Math.max(0.1, parseFloat(toolState.smP1) || 25);
            const p2 = Math.max(0.1, parseFloat(toolState.smP2) || 20);
            const p3 = Math.max(0.1, parseFloat(toolState.smP3) || 16);
            const p4 = Math.max(0.1, parseFloat(toolState.smP4) || 21);
            const amt = Math.max(100, parseFloat(toolState.smAmt) || 10000);
            const totCost = amt * 4;
            const sh = (amt / p1) + (amt / p2) + (amt / p3) + (amt / p4);
            const avgCost = totCost / sh;
            const curVal = sh * p4;
            const pnl = curVal - totCost;
            const roi = (pnl / totCost) * 100;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>定期定額最神奇的地方就是「微笑曲線」：股價下跌時，同樣一萬元可以買到更多股數、把平均成本壓低；<strong>只要稍微反彈，還沒漲回起點就已經開始賺錢！</strong></div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>第 1 期起點價（元）</label><input id="eSm1" type="number" step="0.5" value="${escHtml(toolState.smP1)}"></div>
                <div class="fst-t-field"><label>第 2 期下跌價（元）</label><input id="eSm2" type="number" step="0.5" value="${escHtml(toolState.smP2)}"></div>
                <div class="fst-t-field"><label>第 3 期低谷價（元）</label><input id="eSm3" type="number" step="0.5" value="${escHtml(toolState.smP3)}"></div>
                <div class="fst-t-field"><label>第 4 期反彈價（元）</label><input id="eSm4" type="number" step="0.5" value="${escHtml(toolState.smP4)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">每期固定扣 $${fmtN(amt)} × 4 期 ＝ 總投入 $${fmtN(totCost)}</div>
                累計買進 <strong>${fmtN(sh)} 股</strong> → 平均成本 <strong>$${avgCost.toFixed(2)}</strong>（對比現價 $${p4.toFixed(2)}）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>起點價 vs 現價</span><strong>$${p1.toFixed(1)} → $${p4.toFixed(1)}（${p4 < p1 ? '還沒漲回起點！' : '已超越起點'}）</strong></div>
                <div class="fst-t-row"><span>目前總市值 ／ 損益</span><span class="fst-t-big ${pnl >= 0 ? 'fst-t-pos' : 'fst-t-neg'}">$${fmtN(curVal)}（${roi >= 0 ? '+' : ''}${roi.toFixed(1)}%）</span></div>
                <div class="fst-t-row"><span>低谷期買到的股數</span><strong>${fmtN(amt / p3)} 股（是起點期的 ${(p1 / p3).toFixed(2)} 倍）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：微笑曲線最怕在「第 3 期低谷」嚇到停扣，一停扣就錯過最便宜的籌碼，微笑就畫不出來了。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Sm">↗ 前往 SYS_07 投資組合</button></div>`;
            bindIn('eSm1', 'smP1'); bindIn('eSm2', 'smP2'); bindIn('eSm3', 'smP3'); bindIn('eSm4', 'smP4');
            _gEl('eGoSys07Sm')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E26. 🛡️ 索提諾比率 Sortino（SYS_07）
        if (curToolKey === 'edu_sortino') {
            const ret = parseFloat(toolState.soRet) || 0;
            const rf = parseFloat(toolState.soRf) || 0;
            const down = Math.max(0.1, parseFloat(toolState.soDown) || 8);
            const tot = Math.max(0.1, parseFloat(toolState.soTot) || 14);
            const sortino = (ret - rf) / down;
            const sharpe = (ret - rf) / tot;
            const grade = sortino >= 2 ? '🟢 非常優秀（抗跌高報酬）' : (sortino >= 1 ? '🟢 良好' : (sortino >= 0.5 ? '🟡 普通' : '🔴 下跌風險偏高'));
            const cls = sortino >= 1 ? 'fst-t-pos' : (sortino >= 0.5 ? '' : 'fst-t-neg');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>夏普比率把「往上暴漲」也當成波動扣分，有點不公平；<strong>索提諾比率（Sortino）只計算往下跌的壞波動</strong>，專門衡量「承擔下跌風險的 CP 值」！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>標的年化報酬 (%)</label><input id="eSoR" type="number" step="0.5" value="${escHtml(toolState.soRet)}"></div>
                <div class="fst-t-field"><label>無風險定存利率 (%)</label><input id="eSoF" type="number" step="0.1" value="${escHtml(toolState.soRf)}"></div>
                <div class="fst-t-field"><label>下檔波動度（只算跌 %）</label><input id="eSoD" type="number" step="0.5" value="${escHtml(toolState.soDown)}"></div>
                <div class="fst-t-field"><label>對照：總波動度 (%)</label><input id="eSoT" type="number" step="0.5" value="${escHtml(toolState.soTot)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：(年化報酬 ${ret}% − 定存利率 ${rf}%) ÷ 下檔波動度 ${down}%</div>
                索提諾比率 ＝ <strong class="${cls}">${sortino.toFixed(2)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>索提諾比率（Sortino）</span><span class="fst-t-big ${cls}">${sortino.toFixed(2)}</span></div>
                <div class="fst-t-row"><span>同條件夏普比率（Sharpe）</span><strong>${sharpe.toFixed(2)}</strong></div>
                <div class="fst-t-row"><span>綜合評價</span><strong>${grade}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：如果索提諾明顯高於夏普，代表這檔標的「漲的時候猛、跌的時候溫和」，屬於優質好波動。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07So">↗ 前往 SYS_07 量化分析</button></div>`;
            bindIn('eSoR', 'soRet'); bindIn('eSoF', 'soRf'); bindIn('eSoD', 'soDown'); bindIn('eSoT', 'soTot');
            _gEl('eGoSys07So')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E27. 🏔️ 卡瑪比率 Calmar（SYS_07）
        if (curToolKey === 'edu_calmar') {
            const cagr = parseFloat(toolState.cmCagr) || 0;
            const mdd = Math.max(0.5, parseFloat(toolState.cmMdd) || 18.5);
            const calmar = cagr / mdd;
            const recYrs = cagr > 0 ? (mdd / cagr) : 0;
            const cls = calmar >= 0.8 ? 'fst-t-pos' : (calmar >= 0.4 ? '' : 'fst-t-neg');
            const grade = calmar >= 1.0 ? '🟢 頂級抗震（回撤修復快）' : (calmar >= 0.5 ? '🟢 穩健合格' : '🟡 震盪偏大、考驗心臟');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>卡瑪比率就是把「年化報酬」除以「歷史最痛跌幅（MDD）」。白話說就是：<strong>你每忍受 1% 的最慘套牢痛楚，平均一年能換回多少 % 報酬？</strong>數值越高代表越抗震！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>年化報酬 CAGR (%)</label><input id="eCmC" type="number" step="0.5" value="${escHtml(toolState.cmCagr)}"></div>
                <div class="fst-t-field"><label>歷史最大回撤 MDD (%)</label><input id="eCmM" type="number" step="0.5" value="${escHtml(toolState.cmMdd)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：年化報酬 ${cagr}% ÷ 最大回撤 ${mdd}%</div>
                卡瑪比率 ＝ <strong class="${cls}">${calmar.toFixed(2)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>卡瑪比率（Calmar）</span><span class="fst-t-big ${cls}">${calmar.toFixed(2)}</span></div>
                <div class="fst-t-row"><span>綜合耐震評價</span><strong>${grade}</strong></div>
                <div class="fst-t-row"><span>粗估回撤修復時間</span><strong>${cagr > 0 ? '約 ' + recYrs.toFixed(1) + ' 年' : '報酬為負無法回本'}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：兩檔年化報酬都是 10% 的標的，MDD 15%（卡瑪 0.67）遠比 MDD 35%（卡瑪 0.29）更容易抱得住。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Cm">↗ 前往 SYS_07 風險分析</button></div>`;
            bindIn('eCmC', 'cmCagr'); bindIn('eCmM', 'cmMdd');
            _gEl('eGoSys07Cm')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E28. 🏆 阿爾法 Alpha 超額報酬（SYS_07）
        if (curToolKey === 'edu_alpha') {
            const port = parseFloat(toolState.apPort) || 0;
            const mkt = parseFloat(toolState.apMkt) || 0;
            const rf = parseFloat(toolState.apRf) || 0;
            const beta = parseFloat(toolState.apBeta) || 1;
            const expected = rf + beta * (mkt - rf);
            const alpha = port - expected;
            const cls = alpha > 0.5 ? 'fst-t-pos' : (alpha < -0.5 ? 'fst-t-neg' : '');
            const msg = alpha > 0.5 ? '🟢 正 Alpha：真的靠選股／策略多贏大盤！' : (alpha < -0.5 ? '🔴 負 Alpha：承擔風險卻跑輸大盤預期' : '🟡 接近 0：表現貼近大盤基準');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>今年賺 14% 贏過大盤的 10%，是真的選股厲害，還是只是買了波動比較大的高 Beta 股？<strong>Alpha 就是扣掉「大盤順風車」之後，真正屬於你的超額實力！</strong></div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>你的投組實際報酬 (%)</label><input id="eApP" type="number" step="0.5" value="${escHtml(toolState.apPort)}"></div>
                <div class="fst-t-field"><label>大盤同期報酬 (%)</label><input id="eApM" type="number" step="0.5" value="${escHtml(toolState.apMkt)}"></div>
                <div class="fst-t-field"><label>無風險利率 (%)</label><input id="eApF" type="number" step="0.1" value="${escHtml(toolState.apRf)}"></div>
                <div class="fst-t-field"><label>投組 Beta 值</label><input id="eApB" type="number" step="0.1" value="${escHtml(toolState.apBeta)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">依風險應得報酬：${rf}% ＋ ${beta} × (${mkt}% − ${rf}%) ＝ <strong>${expected.toFixed(2)}%</strong></div>
                Alpha ＝ 實際 ${port}% − 應得 ${expected.toFixed(2)}% ＝ <strong class="${cls}">${alpha >= 0 ? '+' : ''}${alpha.toFixed(2)}%</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>超額報酬（Alpha）</span><span class="fst-t-big ${cls}">${alpha >= 0 ? '+' : ''}${alpha.toFixed(2)}%</span></div>
                <div class="fst-t-row"><span>判定解讀</span><strong>${msg}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：如果主動選股長期 Alpha 都是負的，不如直接買 0050 / 006208 省心又賺更多。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Ap">↗ 前往 SYS_07 績效歸因</button></div>`;
            bindIn('eApP', 'apPort'); bindIn('eApM', 'apMkt'); bindIn('eApF', 'apRf'); bindIn('eApB', 'apBeta');
            _gEl('eGoSys07Ap')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E29. 🔗 資產相關係數分散效應（SYS_07）
        if (curToolKey === 'edu_corr') {
            const vA = Math.max(0, parseFloat(toolState.crVolA) || 18);
            const vB = Math.max(0, parseFloat(toolState.crVolB) || 10);
            const wA = Math.min(100, Math.max(0, parseFloat(toolState.crWa) || 60)) / 100;
            const wB = 1 - wA;
            const rho = Math.min(1, Math.max(-1, parseFloat(toolState.crRho) || 0));
            const weightedVol = wA * vA + wB * vB;
            const portVol = Math.sqrt(Math.max(0, Math.pow(wA * vA, 2) + Math.pow(wB * vB, 2) + 2 * wA * wB * vA * vB * rho));
            const savedVol = Math.max(0, weightedVol - portVol);
            const label = rho <= 0 ? '🟢 負相關／翹翹板（避險效果最強）' : (rho <= 0.4 ? '🟢 低相關（有效分散風險）' : (rho <= 0.75 ? '🟡 中度同向（分散有限）' : '🔴 高度同步（買多檔等於買同一檔）'));
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>相關係數介於 <strong>-1 到 +1</strong>。+1 代表齊漲齊跌（完全沒分散）；0 代表各走各的；負值代表像翹翹板（A 跌時 B 往往撐住），能真正壓低整體波動！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>資產 A 波動度 (%)</label><input id="eCrA" type="number" step="1" value="${escHtml(toolState.crVolA)}"></div>
                <div class="fst-t-field"><label>資產 B 波動度 (%)</label><input id="eCrB" type="number" step="1" value="${escHtml(toolState.crVolB)}"></div>
                <div class="fst-t-field"><label>資產 A 權重 (%)</label><input id="eCrW" type="number" min="0" max="100" value="${escHtml(toolState.crWa)}"></div>
                <div class="fst-t-field"><label>相關係數 (-1 ~ +1)</label><input id="eCrR" type="number" min="-1" max="1" step="0.1" value="${escHtml(toolState.crRho)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">A (${(wA * 100).toFixed(0)}%) ＋ B (${(wB * 100).toFixed(0)}%) 組合波動對比</div>
                未分散加權波動：${weightedVol.toFixed(1)}% → 實際組合波動：<strong class="fst-t-pos">${portVol.toFixed(1)}%</strong>（降波 -${savedVol.toFixed(1)}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>實際組合波動度</span><span class="fst-t-big fst-t-pos">${portVol.toFixed(1)}%</span></div>
                <div class="fst-t-row"><span>分散效果評級</span><strong>${label}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：買 5 檔成分股高度重疊的台股高股息 ETF，相關係數常高達 +0.9 以上，其實幾乎沒有分散效果。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Cr">↗ 前往 SYS_07 相關矩陣</button></div>`;
            bindIn('eCrA', 'crVolA'); bindIn('eCrB', 'crVolB'); bindIn('eCrW', 'crWa'); bindIn('eCrR', 'crRho');
            _gEl('eGoSys07Cr')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E30. 🥧 投組集中度 HHI 指數（SYS_07）
        if (curToolKey === 'edu_hhi') {
            const w1 = Math.max(0, parseFloat(toolState.hhW1) || 0);
            const w2 = Math.max(0, parseFloat(toolState.hhW2) || 0);
            const w3 = Math.max(0, parseFloat(toolState.hhW3) || 0);
            const w4 = Math.max(0, parseFloat(toolState.hhW4) || 0);
            const sumW = w1 + w2 + w3 + w4;
            const norm = sumW > 0 ? [w1, w2, w3, w4].map(w => (w / sumW) * 100) : [25, 25, 25, 25];
            const hhi = norm.reduce((acc, w) => acc + w * w, 0);
            const effN = hhi > 0 ? (10000 / hhi) : 0;
            const cls = hhi < 1800 ? 'fst-t-pos' : (hhi <= 3000 ? '' : 'fst-t-neg');
            const status = hhi < 1800 ? '🟢 分散良好' : (hhi <= 3000 ? '🟡 適度集中（核心衛星型）' : '🔴 高度集中（單一標的風險高）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>把各檔持股佔比「平方再相加」就是 <strong>HHI 集中度指數</strong>（滿分 10,000＝全押單一檔）。它能算出你「實際上等於幾檔等權重標的」，一眼看穿是不是重壓過頭！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>第 1 大標的佔比 (%)</label><input id="eHh1" type="number" min="0" max="100" value="${escHtml(toolState.hhW1)}"></div>
                <div class="fst-t-field"><label>第 2 大標的佔比 (%)</label><input id="eHh2" type="number" min="0" max="100" value="${escHtml(toolState.hhW2)}"></div>
                <div class="fst-t-field"><label>第 3 大標的佔比 (%)</label><input id="eHh3" type="number" min="0" max="100" value="${escHtml(toolState.hhW3)}"></div>
                <div class="fst-t-field"><label>其餘標的合計 (%)</label><input id="eHh4" type="number" min="0" max="100" value="${escHtml(toolState.hhW4)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：${norm.map(w => w.toFixed(0) + '²').join(' ＋ ')}（已依總和 ${sumW.toFixed(0)}% 正規化）</div>
                HHI 指數 ＝ <strong class="${cls}">${fmtN(Math.round(hhi))}</strong> ／ 等效分散檔數 ＝ <strong>${effN.toFixed(1)} 檔</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>HHI 集中度分數</span><span class="fst-t-big ${cls}">${fmtN(Math.round(hhi))}</span></div>
                <div class="fst-t-row"><span>集中度診斷</span><strong>${status}</strong></div>
                <div class="fst-t-row"><span>等效均分檔數（10,000 ÷ HHI）</span><strong>相當於平均分散在 ${effN.toFixed(1)} 檔</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：如果是買大盤市值 ETF（如 0050），單檔本身已分散 50 家公司，HHI 偏高屬正常；若為個股則建議留意。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Hh">↗ 前往 SYS_07 權重診斷</button></div>`;
            bindIn('eHh1', 'hhW1'); bindIn('eHh2', 'hhW2'); bindIn('eHh3', 'hhW3'); bindIn('eHh4', 'hhW4');
            _gEl('eGoSys07Hh')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E31. 🛡️ 下檔抗跌與上檔捕捉率（SYS_07）
        if (curToolKey === 'edu_downcap') {
            const mD = Math.max(0.5, parseFloat(toolState.dcMktD) || 15);
            const pD = Math.max(0, parseFloat(toolState.dcPortD) || 10.5);
            const mU = Math.max(0.5, parseFloat(toolState.dcMktU) || 15);
            const pU = Math.max(0, parseFloat(toolState.dcPortU) || 13.5);
            const downCap = (pD / mD) * 100;
            const upCap = (pU / mU) * 100;
            const ratio = downCap > 0 ? (upCap / downCap) : 0;
            const cls = ratio >= 1.1 ? 'fst-t-pos' : (ratio >= 0.9 ? '' : 'fst-t-neg');
            const verdict = ratio >= 1.1 ? '🟢 攻守俱佳（跌得少、漲得跟得上）' : (ratio >= 0.9 ? '🟡 與大盤攻守相當' : '🔴 跟跌不跟漲（建議檢視持股）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>好標的要看「大盤跌時它跌幾成（<strong>下檔捕捉率，越低越抗跌</strong>）」跟「大盤漲時它跟幾成（<strong>上檔捕捉率，越高越好</strong>）」，兩者一比就能揪出跟跌不跟漲的雷股！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>大盤空頭跌幅 (%)</label><input id="eDcMD" type="number" step="0.5" value="${escHtml(toolState.dcMktD)}"></div>
                <div class="fst-t-field"><label>標的同期跌幅 (%)</label><input id="eDcPD" type="number" step="0.5" value="${escHtml(toolState.dcPortD)}"></div>
                <div class="fst-t-field"><label>大盤多頭漲幅 (%)</label><input id="eDcMU" type="number" step="0.5" value="${escHtml(toolState.dcMktU)}"></div>
                <div class="fst-t-field"><label>標的同期漲幅 (%)</label><input id="eDcPU" type="number" step="0.5" value="${escHtml(toolState.dcPortU)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">下檔捕捉：${pD}% ÷ ${mD}% ＝ <strong>${downCap.toFixed(0)}%</strong> ｜ 上檔捕捉：${pU}% ÷ ${mU}% ＝ <strong>${upCap.toFixed(0)}%</strong></div>
                攻守比（上檔 ÷ 下檔）＝ <strong class="${cls}">${ratio.toFixed(2)}</strong>（＞ 1.0 代表越優秀）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>下檔抗跌表現</span><strong class="${downCap < 90 ? 'fst-t-pos' : 'fst-t-neg'}">大盤跌 10%，它約跌 ${(downCap / 10).toFixed(1)}%</strong></div>
                <div class="fst-t-row"><span>攻守比（Capture Ratio）</span><span class="fst-t-big ${cls}">${ratio.toFixed(2)}</span></div>
                <div class="fst-t-row"><span>診斷結論</span><strong>${verdict}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：最理想的是「下檔 ＜ 85%、上檔 ＞ 90%」，遇到下檔 ＞ 100% 且上檔 ＜ 80% 要果斷汰換。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Dc">↗ 前往 SYS_07 抗跌檢測</button></div>`;
            bindIn('eDcMD', 'dcMktD'); bindIn('eDcPD', 'dcPortD'); bindIn('eDcMU', 'dcMktU'); bindIn('eDcPU', 'dcPortU');
            _gEl('eGoSys07Dc')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E32. 🏷️ 本益比 PE 與股價淨值比 PB（SYS_07）
        if (curToolKey === 'edu_pepb') {
            const px = Math.max(0.01, parseFloat(toolState.pbPrice) || 150);
            const eps = parseFloat(toolState.pbEps) || 0;
            const nav = Math.max(0.01, parseFloat(toolState.pbNav) || 60);
            const pe = eps > 0 ? (px / eps) : null;
            const pb = px / nav;
            const earYld = pe ? (100 / pe) : 0;
            const peTag = !pe ? '🔴 虧損（無法計算 PE）' : (pe <= 15 ? '🟢 偏低／便宜區間（≦15x）' : (pe >= 30 ? '🔴 偏高／高期待區（≧30x）' : '🟡 合理中性區間（15~30x）'));
            const pbTag = pb <= 1.5 ? '🟢 偏低／貼近淨值（≦1.5x）' : (pb >= 4 ? '🔴 偏高／高溢價（≧4x）' : '🟡 合理區間（1.5~4x）');
            const peCls = !pe || pe >= 30 ? 'fst-t-neg' : (pe <= 15 ? 'fst-t-pos' : '');
            const pbCls = pb >= 4 ? 'fst-t-neg' : (pb <= 1.5 ? 'fst-t-pos' : '');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買股票最基本的兩把尺：<strong>PE（本益比）＝股價 ÷ 每股賺多少錢（EPS）</strong>，代表以目前獲利要「幾年回本」；<strong>PB（股價淨值比）＝股價 ÷ 每股淨值</strong>，代表你用「幾倍身價」買這家公司的資產！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>目前股價（元）</label><input id="ePbP" type="number" step="1" value="${escHtml(toolState.pbPrice)}"></div>
                <div class="fst-t-field"><label>近一年 EPS（元/股）</label><input id="ePbE" type="number" step="0.5" value="${escHtml(toolState.pbEps)}"></div>
                <div class="fst-t-field"><label>每股淨值 NAV（元/股）</label><input id="ePbN" type="number" step="1" value="${escHtml(toolState.pbNav)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">PE ＝ ${px} ÷ ${eps} ＝ <strong class="${peCls}">${pe ? pe.toFixed(1) + ' 倍' : '無效'}</strong> ｜ PB ＝ ${px} ÷ ${nav} ＝ <strong class="${pbCls}">${pb.toFixed(2)} 倍</strong></div>
                盈餘殖利率（1 ÷ PE）＝ <strong>${earYld.toFixed(1)}%</strong>（獲利換算年化回報概念）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>本益比 PE 判讀（SYS_07 標準）</span><strong class="${peCls}">${peTag}</strong></div>
                <div class="fst-t-row"><span>股價淨值比 PB 判讀（SYS_07 標準）</span><strong class="${pbCls}">${pbTag}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：穩定獲利股看 PE，景氣循環股（航運／鋼鐵／金融）獲利起伏大要改看 PB 才不會買在高點假低 PE！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Pb">↗ 前往 SYS_07 估值穿透</button></div>`;
            bindIn('ePbP', 'pbPrice'); bindIn('ePbE', 'pbEps'); bindIn('ePbN', 'pbNav');
            _gEl('eGoSys07Pb')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E33. 💸 未來資產實質購買力折現（SYS_01 / SYS_10 / SYS_16）
        if (curToolKey === 'edu_realpv') {
            const fv = Math.max(0, parseFloat(toolState.rpvFv) || 0);
            const inf = Math.max(0, parseFloat(toolState.rpvInf) || 0) / 100;
            const yrs = Math.max(1, Math.min(60, parseInt(toolState.rpvYrs, 10) || 20));
            const factor = Math.pow(1 + inf, yrs);
            const realPv = fv / factor;
            const lostPct = (1 - 1 / factor) * 100;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>20 年後帳面上存到 1,000 萬聽起來很多，但因為物價每年會漲，<strong>必須除以通膨折現係數</strong>，才會知道那筆錢「相當於今天的多少消費力」！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>未來帳面金額（名目終值）</label><input id="eRvF" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.rpvFv)}"></div>
                <div class="fst-t-field"><label>預估年通膨率 (%)</label><input id="eRvI" type="number" step="0.1" value="${escHtml(toolState.rpvInf)}"></div>
                <div class="fst-t-field"><label>距離現在年數（年）</label><input id="eRvY" type="number" min="1" max="60" value="${escHtml(toolState.rpvYrs)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：${fmtW(fv)} ÷ (1 + ${(inf * 100).toFixed(1)}%)^${yrs}（折現係數 ${factor.toFixed(2)}）</div>
                折回今日實質購買力 ＝ <strong class="fst-t-pos">${fmtW(realPv)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>相當於今天的購買力</span><span class="fst-t-big">${fmtW(realPv)}</span></div>
                <div class="fst-t-row"><span>被通膨吃掉的縮水比例</span><strong class="fst-t-neg">-${lostPct.toFixed(1)}%（少了 ${fmtW(fv - realPv)}）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：規劃退休金時，記得用「投資報酬率 − 通膨率」的實質報酬去算，才不會老了才發現錢不夠花。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys10Rv">↗ 前往 SYS_10 年度資產整合</button></div>`;
            bindIn('eRvF', 'rpvFv'); bindIn('eRvI', 'rpvInf'); bindIn('eRvY', 'rpvYrs');
            _gEl('eGoSys10Rv')?.addEventListener('click', () => openSys('10.年度資產明細整合試算系統.html', 'WIN_SYS_10'));
            return;
        }

        // E34. 🏠 房貸本息平均 vs 本金平均攤還（SYS_14 / SYS_16）
        if (curToolKey === 'edu_amort') {
            const loan = Math.max(0, parseFloat(toolState.amLoan) || 0);
            const rate = Math.max(0.01, parseFloat(toolState.amRate) || 2.2) / 100;
            const yrs = Math.max(1, Math.min(40, parseInt(toolState.amYrs, 10) || 30));
            const n = yrs * 12;
            const mr = rate / 12;
            const pmtA = loan * (mr * Math.pow(1 + mr, n)) / (Math.pow(1 + mr, n) - 1);
            const totIntA = pmtA * n - loan;
            const prinM = loan / n;
            const firstB = prinM + loan * mr;
            const lastB = prinM + prinM * mr;
            const totIntB = loan * mr * (n + 1) / 2;
            const savedInt = Math.max(0, totIntA - totIntB);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>房貸有兩種常見還法：<strong>本息平均</strong>是每個月繳一樣的錢（好記但前期多在繳利息）；<strong>本金平均</strong>是每月還固定本金，第 1 期最辛苦、之後越繳越少，總利息也省最多！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>房貸總金額（元）</label><input id="eAmL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.amLoan)}"></div>
                <div class="fst-t-field"><label>年利率 (%)</label><input id="eAmR" type="number" step="0.05" value="${escHtml(toolState.amRate)}"></div>
                <div class="fst-t-field"><label>貸款年限（年）</label><input id="eAmY" type="number" min="1" max="40" value="${escHtml(toolState.amYrs)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>① 本息平均：每月固定月付</span><strong>$${fmtN(pmtA)} / 月</strong></div>
                <div class="fst-t-row"><span>① 本息平均：${yrs} 年總利息</span><strong>${fmtW(totIntA)}</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>② 本金平均：首月 → 末月月付</span><strong>$${fmtN(firstB)} → $${fmtN(lastB)}</strong></div>
                <div class="fst-t-row"><span>② 本金平均：${yrs} 年總利息</span><strong class="fst-t-pos">${fmtW(totIntB)}</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>選本金平均總共省下利息</span><span class="fst-t-big fst-t-pos">省 ${fmtW(savedInt)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：如果你能把「本息平均前期省下的月付差額」拿去投資賺超過房貸利率，本息平均反而更有利！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys14Am">↗ 前往 SYS_14 房貸現金流</button></div>`;
            bindIn('eAmL', 'amLoan'); bindIn('eAmR', 'amRate'); bindIn('eAmY', 'amYrs');
            _gEl('eGoSys14Am')?.addEventListener('click', () => openSys('14.不動產與房貸現金流管理系統.html', 'WIN_SYS_14'));
            return;
        }

        // E35. 🛡️ 淨值槓桿率與資產存活年數（SYS_04）
        if (curToolKey === 'edu_levrun') {
            const debt = Math.max(0, parseFloat(toolState.lvDebt) || 0);
            const net = Math.max(1, parseFloat(toolState.lvNet) || 1);
            const annExp = Math.max(1, parseFloat(toolState.lvAnnExp) || 1);
            const lev = (debt / net) * 100;
            const surviveYrs = net / annExp;
            const levCls = lev < 80 ? 'fst-t-pos' : (lev <= 120 ? '' : 'fst-t-neg');
            const levTxt = lev < 80 ? '🟢 低槓桿安全（＜80%）' : (lev <= 120 ? '🟡 中度槓桿（80~120%）' : '🔴 高度槓桿警戒（＞120%）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>SYS_04 內建的兩大保命指標：<strong>淨值槓桿率（總負債 ÷ 實際淨資產）</strong>衡量你借的錢是不是超過自己的身家；<strong>資產存活年數（淨資產 ÷ 年支出）</strong>算出就算明天不工作，現有身家能撐幾年！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>總負債（房貸+質押+信貸）</label><input id="eLvD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.lvDebt)}"></div>
                <div class="fst-t-field"><label>實際淨資產（總資產−總負債）</label><input id="eLvN" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.lvNet)}"></div>
                <div class="fst-t-field"><label>真實年度總支出（元/年）</label><input id="eLvE" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.lvAnnExp)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">淨值槓桿率：${fmtW(debt)} ÷ ${fmtW(net)} ＝ <strong class="${levCls}">${lev.toFixed(1)}%</strong></div>
                資產存活年數：${fmtW(net)} ÷ ${fmtW(annExp)} ＝ <strong class="fst-t-pos">${surviveYrs.toFixed(1)} 年</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>淨值槓桿率診斷（SYS_04）</span><strong class="${levCls}">${levTxt}</strong></div>
                <div class="fst-t-row"><span>不靠收入可存活年數</span><span class="fst-t-big fst-t-pos">${surviveYrs.toFixed(1)} 年</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：資產存活年數跨過 25 年（對應 4% 法則），原則上就已經具備財務自由的底氣。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys04Lv">↗ 前往 SYS_04 風控看板</button></div>`;
            bindIn('eLvD', 'lvDebt'); bindIn('eLvN', 'lvNet'); bindIn('eLvE', 'lvAnnExp');
            _gEl('eGoSys04Lv')?.addEventListener('click', () => openSys('4.個人現金流流水帳系統.html', 'WIN_SYS_04'));
            return;
        }

        // E36. ⚡ 質押救火：還款降債 vs 補股票效率差（SYS_09）
        if (curToolKey === 'edu_plgeff') {
            const val = Math.max(0, parseFloat(toolState.peVal) || 0);
            const loan = Math.max(1, parseFloat(toolState.peLoan) || 1);
            const cash = Math.max(0, parseFloat(toolState.peCash) || 0);
            const rNow = (val / loan) * 100;
            const rAddStock = ((val + cash) / loan) * 100;
            const rRepay = loan > cash ? (val / (loan - cash)) * 100 : 999;
            const diff = rRepay - rAddStock;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>大盤急跌、維持率快碰 130% 時，手上緊急擠出一筆救命錢：應該拿去<strong>「直接還借款（降分母）」</strong>還是<strong>「買股票補擔保品（拉分子）」</strong>？算一次就知道還債的救火效率遠勝補股票！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>目前擔保股票市值（元）</label><input id="ePeV" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.peVal)}"></div>
                <div class="fst-t-field"><label>目前質押借款餘額（元）</label><input id="ePeL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.peLoan)}"></div>
                <div class="fst-t-field"><label>手邊可動用救命金（元）</label><input id="ePeC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.peCash)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">原本維持率：${rNow.toFixed(1)}%（動用 ${fmtW(cash)} 救火）</div>
                補股票 → <strong>${rAddStock.toFixed(1)}%</strong>（+${(rAddStock - rNow).toFixed(1)}%） ｜ 還借款 → <strong class="fst-t-pos">${rRepay >= 999 ? '全額還清' : rRepay.toFixed(1) + '%'}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>方案 A：買股匯撥補擔保品</span><strong>${rAddStock.toFixed(1)}%（+${(rAddStock - rNow).toFixed(1)}%）</strong></div>
                <div class="fst-t-row"><span>方案 B：直接償還借款本金</span><span class="fst-t-big fst-t-pos">${rRepay >= 999 ? '歸零無負債' : rRepay.toFixed(1) + '%（+' + (rRepay - rNow).toFixed(1) + '%）'}</span></div>
                <div class="fst-t-row"><span>還債比補股多拉升的效率差</span><strong class="fst-t-pos">${rRepay >= 999 ? '徹底解除風險' : '+' + diff.toFixed(1) + '%'}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：還債不只拉高維持率更快，還能同時減少每日利息支出，且不怕補進去的股票繼續跌！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09Pe">↗ 前往 SYS_09 補救效率表</button></div>`;
            bindIn('ePeV', 'peVal'); bindIn('ePeL', 'peLoan'); bindIn('ePeC', 'peCash');
            _gEl('eGoSys09Pe')?.addEventListener('click', () => openSys('9.股票質押試算與動態管理系統.html', 'WIN_SYS_09'));
            return;
        }

        // E37. 📅 質押 360／365 天計息與含息維持率（SYS_09）
        if (curToolKey === 'edu_plg360') {
            const val = Math.max(0, parseFloat(toolState.p360Val) || 0);
            const loan = Math.max(1, parseFloat(toolState.p360Loan) || 1);
            const rate = Math.max(0, parseFloat(toolState.p360Rate) || 2.65) / 100;
            const days = Math.max(1, parseInt(toolState.p360Days, 10) || 180);
            const int360 = loan * rate * (days / 360);
            const int365 = loan * rate * (days / 365);
            const rRaw = (val / loan) * 100;
            const rWithInt = (val / (loan + int360)) * 100;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>多數券商股票質押採「<strong>一年 360 天</strong>」計息（比 365 天制多約 1.4% 利息），而且還沒結清的當期累計利息會悄悄加進維持率分母，讓「實質含息維持率」略低於帳面數字！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>擔保股票市值（元）</label><input id="eP3V" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.p360Val)}"></div>
                <div class="fst-t-field"><label>質押借款本金（元）</label><input id="eP3L" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.p360Loan)}"></div>
                <div class="fst-t-field"><label>質押年利率 (%)</label><input id="eP3R" type="number" step="0.05" value="${escHtml(toolState.p360Rate)}"></div>
                <div class="fst-t-field"><label>當期累計計息天數（天）</label><input id="eP3D" type="number" min="1" max="540" value="${escHtml(toolState.p360Days)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">360 天制日息：$${fmtN(loan * rate / 360)}／天 × ${days} 天 ＝ <strong>$${fmtN(int360)}</strong></div>
                含息維持率 ＝ ${fmtW(val)} ÷ (${fmtW(loan)} ＋ $${fmtN(int360)}) ＝ <strong>${rWithInt.toFixed(2)}%</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>360 天制 vs 365 天制利息</span><strong>$${fmtN(int360)} ／ $${fmtN(int365)}（差 $${fmtN(int360 - int365)}）</strong></div>
                <div class="fst-t-row"><span>未計息帳面維持率 → 實質含息維持率</span><span class="fst-t-big">${rRaw.toFixed(1)}% → ${rWithInt.toFixed(1)}%</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：半年換約結清利息後，未繳息歸零，含息維持率就會瞬間回復到帳面水準。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09P3">↗ 前往 SYS_09 換約計息</button></div>`;
            bindIn('eP3V', 'p360Val'); bindIn('eP3L', 'p360Loan'); bindIn('eP3R', 'p360Rate'); bindIn('eP3D', 'p360Days');
            _gEl('eGoSys09P3')?.addEventListener('click', () => openSys('9.股票質押試算與動態管理系統.html', 'WIN_SYS_09'));
            return;
        }

        // E38. 🧾 夫妻報稅合併 vs 分開計稅省稅差（SYS_05）
        if (curToolKey === 'edu_taxcpl') {
            const incA = Math.max(0, parseFloat(toolState.tcIncA) || 0);
            const incB = Math.max(0, parseFloat(toolState.tcIncB) || 0);
            const ded = Math.max(0, parseFloat(toolState.tcDed) || 0);
            const calcTax = (net) => {
                const x = Math.max(0, net);
                if (x <= 590000) return x * 0.05;
                if (x <= 1330000) return x * 0.12 - 41300;
                if (x <= 2660000) return x * 0.20 - 147700;
                if (x <= 4980000) return x * 0.30 - 413700;
                return x * 0.40 - 911700;
            };
            const mergedTax = calcTax(incA + incB - ded);
            // 簡易模擬分開計稅：較低所得者扣除個人免稅+薪扣約 31.5 萬單獨算稅，其餘扣除歸高所得者
            const low = Math.min(incA, incB), high = Math.max(incA, incB);
            const lowDed = Math.min(ded * 0.35, 315000);
            const splitTax = calcTax(low - lowDed) + calcTax(high - (ded - lowDed));
            const saved = Math.max(0, mergedTax - splitTax);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>台灣綜所稅是累進稅率，雙薪夫妻如果把兩人收入全部疊在一起算，很容易被推到 20% 甚至 30% 的高級距；<strong>改用「分開計稅」讓兩人各自享受一次 5%～12% 低稅率</strong>，常常能直接省下好幾萬元！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>配偶 A 年所得（元）</label><input id="eTcA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.tcIncA)}"></div>
                <div class="fst-t-field"><label>配偶 B 年所得（元）</label><input id="eTcB" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.tcIncB)}"></div>
                <div class="fst-t-field"><label>家庭合計免稅＋扣除額</label><input id="eTcD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.tcDed)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>① 全部合併計稅（估）</span><strong>$${fmtN(mergedTax)}</strong></div>
                <div class="fst-t-row"><span>② 夫妻分開計稅（估）</span><strong class="fst-t-pos">$${fmtN(splitTax)}</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>分開計稅預估省下稅金</span><span class="fst-t-big fst-t-pos">省 $${fmtN(saved)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：SYS_05 會自動幫你跑完 5 種計稅 × 股利二擇一（共 10 軌）挑出最省稅路徑。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05Tc">↗ 前往 SYS_05 十軌省稅試算</button></div>`;
            bindIn('eTcA', 'tcIncA'); bindIn('eTcB', 'tcIncB'); bindIn('eTcD', 'tcDed');
            _gEl('eGoSys05Tc')?.addEventListener('click', () => openSys('5.綜合所得稅預估與試算系統.html', 'WIN_SYS_05'));
            return;
        }

        // E39. 💰 零成本存股進度（扣息真實成本）（SYS_07 / SYS_08）
        if (curToolKey === 'edu_zerocost') {
            const buy = Math.max(0.01, parseFloat(toolState.zcBuy) || 22.5);
            const got = Math.max(0, parseFloat(toolState.zcGotDiv) || 0);
            const ann = Math.max(0.01, parseFloat(toolState.zcAnnDiv) || 1.8);
            const lots = Math.max(0, parseFloat(toolState.zcLots) || 20);
            const realCost = Math.max(0, buy - got);
            const prog = Math.min(100, (got / buy) * 100);
            const leftYrs = realCost > 0 ? (realCost / ann) : 0;
            const gotCash = got * lots * 1000;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>長期存股時，每領一次現金股息，你真正壓在股市裡的本金就少一塊！把<strong>「買進均價 − 累計已領每股配息」</strong>算出來，歸零的那天起，這批股票就變成完全免費的終身印鈔機！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>帳面買進均價（元）</label><input id="eZcB" type="number" step="0.1" value="${escHtml(toolState.zcBuy)}"></div>
                <div class="fst-t-field"><label>歷年累計已領配息（元/股）</label><input id="eZcG" type="number" step="0.1" value="${escHtml(toolState.zcGotDiv)}"></div>
                <div class="fst-t-field"><label>預估未來每年配息（元/股）</label><input id="eZcA" type="number" step="0.05" value="${escHtml(toolState.zcAnnDiv)}"></div>
                <div class="fst-t-field"><label>持有張數（張）</label><input id="eZcL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.zcLots)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：買進均價 $${buy.toFixed(2)} − 已領配息 $${got.toFixed(2)}</div>
                扣息後真實成本 ＝ <strong class="fst-t-pos">$${realCost.toFixed(2)} / 股</strong>（零成本進度 <strong>${prog.toFixed(1)}%</strong>）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>目前已落袋股息總現金</span><strong class="fst-t-pos">$${fmtN(gotCash)}</strong></div>
                <div class="fst-t-row"><span>距離「零成本」還需時間</span><span class="fst-t-big fst-t-pos">${realCost <= 0 ? '🎉 已達成零成本！' : '約 ' + leftYrs.toFixed(1) + ' 年'}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：SYS_07 持股卡片支援一鍵切換「含息真實成本」，能隨時追蹤每檔標的的降本進度。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Zc">↗ 前往 SYS_07 含息成本</button></div>`;
            bindIn('eZcB', 'zcBuy'); bindIn('eZcG', 'zcGotDiv'); bindIn('eZcA', 'zcAnnDiv'); bindIn('eZcL', 'zcLots');
            _gEl('eGoSys07Zc')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E40. 🎲 報酬順序風險 SORR（SYS_07 / SYS_17）
        if (curToolKey === 'edu_sorr') {
            const init = Math.max(100000, parseFloat(toolState.srAssets) || 10000000);
            const draw = Math.max(0, parseFloat(toolState.srDraw) || 500000);
            const crash = (parseFloat(toolState.srCrash) || -25) / 100;
            const norm = (parseFloat(toolState.srNorm) || 9) / 100;
            // 10 年模擬：劇本 A 先遇 2 年股災再走 8 年多頭；劇本 B 先走 8 年多頭最後 2 年遇股災（平均報酬完全相同！）
            const seqBadFirst = [crash, crash * 0.5, norm, norm, norm, norm, norm, norm, norm, norm];
            const seqGoodFirst = [norm, norm, norm, norm, norm, norm, norm, norm, crash * 0.5, crash];
            const sim = (seq) => {
                let b = init;
                for (const r of seq) { b = Math.max(0, b * (1 + r) - draw); }
                return b;
            };
            const endBad = sim(seqBadFirst);
            const endGood = sim(seqGoodFirst);
            const gap = endGood - endBad;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>退休開始領生活費後，最怕的不是平均報酬低，而是<strong>「退休前兩年就遇上大股災（SORR 報酬順序風險）」</strong>！下面兩組的 10 年平均報酬率一模一樣，只因為大跌發生的時間點不同，10 年後資產竟會差上好幾百萬！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>退休起始本金（元）</label><input id="eSrA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.srAssets)}"></div>
                <div class="fst-t-field"><label>每年提領生活費（元）</label><input id="eSrD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.srDraw)}"></div>
                <div class="fst-t-field"><label>股災首年跌幅 (%)</label><input id="eSrC" type="number" step="5" value="${escHtml(toolState.srCrash)}"></div>
                <div class="fst-t-field"><label>正常年份年化報酬 (%)</label><input id="eSrN" type="number" step="1" value="${escHtml(toolState.srNorm)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>劇本 A（前 2 年先遇股災）10 年後剩餘</span><strong class="fst-t-neg">${fmtW(endBad)}</strong></div>
                <div class="fst-t-row"><span>劇本 B（後 2 年才遇股災）10 年後剩餘</span><strong class="fst-t-pos">${fmtW(endGood)}</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>同樣平均報酬，僅順序不同就差了</span><span class="fst-t-big fst-t-neg">${fmtW(Math.abs(gap))}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：破解 SORR 最有效的方法是在退休前保留「2～3 年現金／債券緩衝桶」，大跌時先花現金、不賣在地板價！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys17Sr">↗ 前往 SYS_17 時光機壓測</button></div>`;
            bindIn('eSrA', 'srAssets'); bindIn('eSrD', 'srDraw'); bindIn('eSrC', 'srCrash'); bindIn('eSrN', 'srNorm');
            _gEl('eGoSys17Sr')?.addEventListener('click', () => openSys('17.全系統時光機模擬中心.html', 'WIN_SYS_17'));
            return;
        }

        // E41. 🧭 個人報酬 XIRR vs 策略報酬 TWRR（SYS_07 / SYS_16）
        if (curToolKey === 'edu_xtwrr') {
            const twrr = parseFloat(toolState.xtTwrr) || 0;
            const xirr = parseFloat(toolState.xtXirr) || 0;
            const cap = Math.max(0, parseFloat(toolState.xtCap) || 0);
            const yrs = Math.max(1, parseInt(toolState.xtYrs, 10) || 5);
            const behaviorGap = xirr - twrr;
            const fvTwrr = cap * Math.pow(1 + twrr / 100, yrs);
            const fvXirr = cap * Math.pow(1 + xirr / 100, yrs);
            const moneyGap = fvXirr - fvTwrr;
            const cls = behaviorGap >= 0 ? 'fst-t-pos' : 'fst-t-neg';
            const diag = behaviorGap > 1 ? '🟢 逢低加碼高手（進場時機幫你多賺錢！）' : (behaviorGap < -1 ? '🔴 追高殺低行為損耗（大漲才重壓、大跌不敢買）' : '🟡 紀律穩定（貼近標的真實報酬）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong><strong>TWRR（時間加權）</strong>只看這檔標的本身有多會漲；<strong>XIRR（資金加權）</strong>則是算你「加上自己買賣時機」後真正賺到多少。兩者一減就是你的「行為紅利／行為損耗」！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>標的策略報酬 TWRR (%)</label><input id="eXtT" type="number" step="0.5" value="${escHtml(toolState.xtTwrr)}"></div>
                <div class="fst-t-field"><label>你的實際報酬 XIRR (%)</label><input id="eXtX" type="number" step="0.5" value="${escHtml(toolState.xtXirr)}"></div>
                <div class="fst-t-field"><label>參考投資規模（元）</label><input id="eXtC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.xtCap)}"></div>
                <div class="fst-t-field"><label>累積年限（年）</label><input id="eXtY" type="number" min="1" max="30" value="${escHtml(toolState.xtYrs)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">行為差距 ＝ XIRR (${xirr}%) − TWRR (${twrr}%)</div>
                結果 ＝ <strong class="${cls}">${behaviorGap >= 0 ? '+' : ''}${behaviorGap.toFixed(1)}% / 年</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>進場時機診斷</span><strong class="${cls}">${diag}</strong></div>
                <div class="fst-t-row"><span>${yrs} 年下來換算資產差額</span><span class="fst-t-big ${cls}">${moneyGap >= 0 ? '+' : ''}${fmtW(moneyGap)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：如果長期 XIRR 明顯低於 TWRR，代表標的沒挑錯，只要改成「固定紀律定期定額」就能馬上補回差距！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Xt">↗ 前往 SYS_07 報酬分析</button></div>`;
            bindIn('eXtT', 'xtTwrr'); bindIn('eXtX', 'xtXirr'); bindIn('eXtC', 'xtCap'); bindIn('eXtY', 'xtYrs');
            _gEl('eGoSys07Xt')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E42. 🧮 ETF 調和平均 PE／PB 穿透算法（SYS_07）
        if (curToolKey === 'edu_harmpe') {
            const w1 = Math.max(0, parseFloat(toolState.hmW1) || 60);
            const pe1 = Math.max(1, parseFloat(toolState.hmPe1) || 15);
            const w2 = Math.max(0, parseFloat(toolState.hmW2) || 40);
            const pe2 = Math.max(1, parseFloat(toolState.hmPe2) || 100);
            const totW = Math.max(0.01, w1 + w2);
            const p1 = w1 / totW, p2 = w2 / totW;
            const arithPe = p1 * pe1 + p2 * pe2;
            const harmPe = 1 / ((p1 / pe1) + (p2 / pe2));
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>假設一檔 ETF 裡面有 60% 是穩健股（PE 15 倍），另外 40% 剛好有一家獲利暫時縮水的公司（PE 飆到 100 倍）。如果直接用普通加權平均會算出超誇張的 49 倍；<strong>SYS_07 採用正規「調和平均」</strong>，才能真實反映整籃股票的獲利估值！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>成分股 A 權重 (%)</label><input id="eHmW1" type="number" min="0" max="100" value="${escHtml(toolState.hmW1)}"></div>
                <div class="fst-t-field"><label>成分股 A 本益比 PE</label><input id="eHmP1" type="number" min="1" value="${escHtml(toolState.hmPe1)}"></div>
                <div class="fst-t-field"><label>成分股 B 權重 (%)</label><input id="eHmW2" type="number" min="0" max="100" value="${escHtml(toolState.hmW2)}"></div>
                <div class="fst-t-field"><label>成分股 B 本益比 PE</label><input id="eHmP2" type="number" min="1" value="${escHtml(toolState.hmPe2)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">調和平均：1 ÷ [ (${(p1 * 100).toFixed(0)}% ÷ ${pe1}) ＋ (${(p2 * 100).toFixed(0)}% ÷ ${pe2}) ]</div>
                真實 ETF 本益比 ＝ <strong class="fst-t-pos">${harmPe.toFixed(1)} 倍</strong>（普通算術平均會誤算成 ${arithPe.toFixed(1)} 倍）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>❌ 普通算術加權 PE（易被高 PE 扭曲）</span><strong class="fst-t-neg">${arithPe.toFixed(1)}x</strong></div>
                <div class="fst-t-row"><span>✅ SYS_07 調和平均 PE（真實估值）</span><span class="fst-t-big fst-t-pos">${harmPe.toFixed(1)}x</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：因為 PE 是「價格 ÷ 盈餘」，要把每塊錢買到的「盈餘（1/PE）」加總再倒數，才是國際法人標準算法。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Hm">↗ 前往 SYS_07 成分股穿透</button></div>`;
            bindIn('eHmW1', 'hmW1'); bindIn('eHmP1', 'hmPe1'); bindIn('eHmW2', 'hmW2'); bindIn('eHmP2', 'hmPe2');
            _gEl('eGoSys07Hm')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E43. 🎯 勝率與盈虧比期望值（SYS_07）
        if (curToolKey === 'edu_winrr') {
            const winPct = Math.min(100, Math.max(0, parseFloat(toolState.wrWin) || 45));
            const win = winPct / 100;
            const lose = 1 - win;
            const avgGain = Math.max(0, parseFloat(toolState.wrGain) || 20000);
            const avgLoss = Math.max(1, parseFloat(toolState.wrLoss) || 10000);
            const rr = avgGain / avgLoss;
            const ev = win * avgGain - lose * avgLoss;
            const beWin = (1 / (1 + rr)) * 100;
            const cls = ev > 0 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>投資不是猜大小、不是勝率超過 50% 才會賺錢！只要做到<strong>「賠小賺大（盈虧比 ＞ 1）」</strong>，就算十次裡面只贏四五次，長期期望值依然是正的！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>勝率／月勝率 (%)</label><input id="eWrW" type="number" min="0" max="100" step="1" value="${escHtml(toolState.wrWin)}"></div>
                <div class="fst-t-field"><label>贏的時候平均賺（元）</label><input id="eWrG" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.wrGain)}"></div>
                <div class="fst-t-field"><label>輸的時候平均賠（元）</label><input id="eWrL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.wrLoss)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">期望值 ＝ (${winPct}% × $${fmtN(avgGain)}) − (${(100 - winPct).toFixed(0)}% × $${fmtN(avgLoss)})</div>
                平均每次出手期望值 ＝ <strong class="${cls}">${ev >= 0 ? '+' : ''}$${fmtN(ev)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>盈虧比（平均賺 ÷ 平均賠）</span><strong>${rr.toFixed(2)} : 1</strong></div>
                <div class="fst-t-row"><span>此盈虧比只需多少勝率就打平</span><strong>${beWin.toFixed(1)}%（目前 ${winPct}%）</strong></div>
                <div class="fst-t-row"><span>每執行 10 次預期淨損益</span><span class="fst-t-big ${cls}">${ev >= 0 ? '+' : ''}$${fmtN(ev * 10)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：最慘的是「勝率 80% 但賺小賠大（賺 3 千、一次套牢賠 3 萬）」，長期期望值反而是負的！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Wr">↗ 前往 SYS_07 月勝率檢視</button></div>`;
            bindIn('eWrW', 'wrWin'); bindIn('eWrG', 'wrGain'); bindIn('eWrL', 'wrLoss');
            _gEl('eGoSys07Wr')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E44. 🧭 生活型態軌跡與失衡指數（SYS_01）
        if (curToolKey === 'edu_life5') {
            const vals = [
                Math.min(10, Math.max(1, parseFloat(toolState.lfWork) || 8)),
                Math.min(10, Math.max(1, parseFloat(toolState.lfHealth) || 5)),
                Math.min(10, Math.max(1, parseFloat(toolState.lfFin) || 7)),
                Math.min(10, Math.max(1, parseFloat(toolState.lfRel) || 6)),
                Math.min(10, Math.max(1, parseFloat(toolState.lfGrow) || 7))
            ];
            const names = ['工作事業', '身心健康', '財務底氣', '人際關係', '自我成長'];
            const avg = vals.reduce((a, b) => a + b, 0) / 5;
            const sd = Math.sqrt(vals.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / 5);
            const minIdx = vals.indexOf(Math.min(...vals));
            const cls = sd <= 1.2 ? 'fst-t-pos' : (sd <= 2.2 ? '' : 'fst-t-neg');
            const verdict = sd <= 1.2 ? '🟢 五維均衡穩定' : (sd <= 2.2 ? '🟡 輕微偏科（建議微調短板）' : '🔴 嚴重失衡（單科衝太快易反撲）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>SYS_01 的核心觀念不是只追求賺最多錢，而是用<strong>「失衡指數（五維分數標準差）」</strong>檢查人生有沒有偏科！如果財務拿 9 分、健康只剩 3 分，標準差飆高代表風險正在累積。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>工作事業（1~10 分）</label><input id="eLf1" type="number" min="1" max="10" value="${escHtml(toolState.lfWork)}"></div>
                <div class="fst-t-field"><label>身心健康（1~10 分）</label><input id="eLf2" type="number" min="1" max="10" value="${escHtml(toolState.lfHealth)}"></div>
                <div class="fst-t-field"><label>財務底氣（1~10 分）</label><input id="eLf3" type="number" min="1" max="10" value="${escHtml(toolState.lfFin)}"></div>
                <div class="fst-t-field"><label>人際關係（1~10 分）</label><input id="eLf4" type="number" min="1" max="10" value="${escHtml(toolState.lfRel)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>五維平均分 ／ 失衡指數（標準差）</span><span class="fst-t-big ${cls}">${avg.toFixed(1)} 分 ／ σ ${sd.toFixed(2)}</span></div>
                <div class="fst-t-row"><span>生活均衡診斷</span><strong class="${cls}">${verdict}</strong></div>
                <div class="fst-t-row"><span>目前最需補強的短板</span><strong class="fst-t-neg">${names[minIdx]}（${vals[minIdx]} 分）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：把短板從 4 分補到 7 分帶來的幸福感，遠大於把強項從 8 分衝到 10 分。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys01Lf">↗ 前往 SYS_01 生活軌跡</button></div>`;
            bindIn('eLf1', 'lfWork'); bindIn('eLf2', 'lfHealth'); bindIn('eLf3', 'lfFin'); bindIn('eLf4', 'lfRel');
            _gEl('eGoSys01Lf')?.addEventListener('click', () => openSys('1.lifestyle_生活型態軌跡評估表.html', 'WIN_SYS_01'));
            return;
        }

        // E45. 🚫 無消費天數與預算節奏（SYS_04）
        if (curToolKey === 'edu_nospend') {
            const day = Math.min(30, Math.max(1, parseInt(toolState.nsDay, 10) || 20));
            const bud = Math.max(1000, parseFloat(toolState.nsBudget) || 40000);
            const spent = Math.max(0, parseFloat(toolState.nsSpent) || 32000);
            const zDays = Math.min(day, Math.max(0, parseInt(toolState.nsZeroDays, 10) || 8));
            const timePct = (day / 30) * 100;
            const budPct = (spent / bud) * 100;
            const leftDays = Math.max(1, 30 - day);
            const leftBud = Math.max(0, bud - spent);
            const dailyAllow = leftBud / leftDays;
            const paceDiff = budPct - timePct;
            const cls = paceDiff <= 0 ? 'fst-t-pos' : (paceDiff <= 15 ? '' : 'fst-t-neg');
            const paceTxt = paceDiff <= 0 ? '🟢 節奏穩健（花得比時間慢）' : (paceDiff <= 15 ? '🟡 略為超前（留意月底開支）' : '🔴 燃燒過快（建議啟動無消費日）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>控管預算不用天天痛苦記每一塊錢！只要看封面跑馬燈的兩個數字：<strong>「本月時間進度 %」vs「預算已用 %」</strong>，搭配刻意安排「無消費日（No-Spend Day）」，就能自然穩住每月結餘！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>今天是本月第幾天（1~30）</label><input id="eNsD" type="number" min="1" max="30" value="${escHtml(toolState.nsDay)}"></div>
                <div class="fst-t-field"><label>本月目標預算（元）</label><input id="eNsB" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.nsBudget)}"></div>
                <div class="fst-t-field"><label>目前已累計花費（元）</label><input id="eNsS" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.nsSpent)}"></div>
                <div class="fst-t-field"><label>本月已累積無消費天數</label><input id="eNsZ" type="number" min="0" max="30" value="${escHtml(toolState.nsZeroDays)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">時間已過 <strong>${timePct.toFixed(0)}%</strong> ｜ 預算已用 <strong class="${cls}">${budPct.toFixed(0)}%</strong>（差距 ${paceDiff >= 0 ? '+' : ''}${paceDiff.toFixed(0)}%）</div>
                剩餘 ${leftDays} 天每日平均可用：<strong>$${fmtN(dailyAllow)} / 天</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>消費節奏判定</span><strong class="${cls}">${paceTxt}</strong></div>
                <div class="fst-t-row"><span>本月剩餘預算額度</span><span class="fst-t-big ${leftBud > 0 ? 'fst-t-pos' : 'fst-t-neg'}">$${fmtN(leftBud)}</span></div>
                <div class="fst-t-row"><span>無消費天數佔比</span><strong>${zDays} / ${day} 天（${((zDays / day) * 100).toFixed(0)}%）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：每個月設定 8～12 天「零花費日（帶便當、不網購）」，是最輕鬆把預算拉回綠燈的方法。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys04Ns">↗ 前往 SYS_04 消費日曆</button></div>`;
            bindIn('eNsD', 'nsDay'); bindIn('eNsB', 'nsBudget'); bindIn('eNsS', 'nsSpent'); bindIn('eNsZ', 'nsZeroDays');
            _gEl('eGoSys04Ns')?.addEventListener('click', () => openSys('4.個人現金流流水帳系統.html', 'WIN_SYS_04'));
            return;
        }

        // E46. ⚖️ 綜所稅標準 vs 列舉扣除門檻（SYS_05）
        if (curToolKey === 'edu_stditem') {
            const isMar = toolState.siMarried === '1';
            const stdDed = isMar ? 262000 : 131000;
            const mort = Math.min(300000, Math.max(0, parseFloat(toolState.siMortInt) || 0));
            const med = Math.max(0, parseFloat(toolState.siMed) || 0);
            const don = Math.max(0, parseFloat(toolState.siDon) || 0);
            const itemTot = mort + med + don;
            const useItem = itemTot > stdDed;
            const diff = Math.abs(itemTot - stdDed);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>五月報稅時不用猶豫要選「標準扣除」還是「列舉扣除」——只要把你收集到的<strong>自用房貸利息（上限 30 萬）＋醫藥費＋捐贈＋保險費</strong>加起來，<strong>總和超過標準扣除門檻就選列舉，沒超過就選標準！</strong></div>
            <div class="fst-edu-subtabs">
                <button type="button" class="fst-edu-subtab ${!isMar ? 'is-active' : ''}" data-simar="0">單身申報（標準 $131,000）</button>
                <button type="button" class="fst-edu-subtab ${isMar ? 'is-active' : ''}" data-simar="1">夫妻合併（標準 $262,000）</button>
            </div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>自用房貸利息（上限 30 萬）</label><input id="eSiM" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.siMortInt)}"></div>
                <div class="fst-t-field"><label>醫藥及生育費（元）</label><input id="eSiD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.siMed)}"></div>
                <div class="fst-t-field"><label>捐贈＋合規保費合計（元）</label><input id="eSiN" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.siDon)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>標準扣除門檻 vs 你的列舉合計</span><strong>$${fmtN(stdDed)} ／ $${fmtN(itemTot)}</strong></div>
                <div class="fst-t-row"><span>最佳申報建議</span><span class="fst-t-big fst-t-pos">${useItem ? '✅ 選「列舉扣除」多扣 $' + fmtN(diff) : '✅ 選「標準扣除」省事又多扣 $' + fmtN(diff)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：扶養 70 歲以上直系尊親屬免稅額自動乘 1.5 倍；若適用稅率 ≧ 20% 則會觸發長照／房租特別扣除的「排富條款」。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05Si">↗ 前往 SYS_05 綜所稅試算</button></div>`;
            body.querySelectorAll('[data-simar]').forEach(b => b.addEventListener('click', () => { toolState.siMarried = b.dataset.simar; renderEduBody(); }));
            bindIn('eSiM', 'siMortInt'); bindIn('eSiD', 'siMed'); bindIn('eSiN', 'siDon');
            _gEl('eGoSys05Si')?.addEventListener('click', () => openSys('5.綜合所得稅預估與試算系統.html', 'WIN_SYS_05'));
            return;
        }

        // E47. 🏥 保險金字塔與保障缺口（SYS_15）
        if (curToolKey === 'edu_insgap') {
            const mort = Math.max(0, parseFloat(toolState.igMort) || 0);
            const famMo = Math.max(0, parseFloat(toolState.igFamExp) || 0);
            const yrs = Math.max(1, parseInt(toolState.igYrs, 10) || 10);
            const hasIns = Math.max(0, parseFloat(toolState.igHasIns) || 0);
            const needTot = mort + famMo * 12 * yrs;
            const gap = Math.max(0, needTot - hasIns);
            const cls = gap <= 0 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>正確的「保險金字塔」原則是<strong>先保無法承受的大風險（身故留債、失能無法工作、重大傷病），再保住院實支實付</strong>！把房貸餘額加上想留給家人的生活費，扣掉既有保額，就是你的真實保障缺口。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>未清償房貸／負債（元）</label><input id="eIgM" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.igMort)}"></div>
                <div class="fst-t-field"><label>家庭每月必要生活費（元）</label><input id="eIgE" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.igFamExp)}"></div>
                <div class="fst-t-field"><label>需照護預留年數（年）</label><input id="eIgY" type="number" min="1" max="30" value="${escHtml(toolState.igYrs)}"></div>
                <div class="fst-t-field"><label>目前已有壽險＋可變現資產</label><input id="eIgH" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.igHasIns)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">家庭責任總額：負債 ${fmtW(mort)} ＋ 生活費 ${fmtW(famMo * 12 * yrs)} ＝ <strong>${fmtW(needTot)}</strong></div>
                保障缺口 ＝ ${fmtW(needTot)} − 既有保障 ${fmtW(hasIns)} ＝ <strong class="${cls}">${gap <= 0 ? '已足夠（無缺口）' : fmtW(gap)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>尚需補強保額（建議用定期壽險）</span><span class="fst-t-big ${cls}">${gap <= 0 ? '✅ 保障充足' : fmtW(gap)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：家庭責任會隨房貸遞減、孩子長大而減少，用低保費「定期壽險」補強缺口最符合成本效益。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys15Ig">↗ 前往 SYS_15 保障缺口</button></div>`;
            bindIn('eIgM', 'igMort'); bindIn('eIgE', 'igFamExp'); bindIn('eIgY', 'igYrs'); bindIn('eIgH', 'igHasIns');
            _gEl('eGoSys15Ig')?.addEventListener('click', () => openSys('15.保險保障缺口與保費現金流系統.html', 'WIN_SYS_15'));
            return;
        }

        // E48. ❄️ 還債策略：雪球法 vs 雪崩法（SYS_06 / SYS_17）
        if (curToolKey === 'edu_snowball') {
            const a1 = Math.max(0, parseFloat(toolState.sbAmt1) || 150000);
            const r1 = Math.max(0, parseFloat(toolState.sbRate1) || 3.0) / 100 / 12;
            const a2 = Math.max(0, parseFloat(toolState.sbAmt2) || 600000);
            const r2 = Math.max(0, parseFloat(toolState.sbRate2) || 8.5) / 100 / 12;
            const pay = Math.max(2000, parseFloat(toolState.sbPay) || 25000);
            const simDebt = (firstIdx) => {
                let b = [a1, a2], r = [r1, r2], totInt = 0, mo = 0;
                while ((b[0] > 1 || b[1] > 1) && mo < 600) {
                    mo++;
                    const i0 = b[0] * r[0], i1 = b[1] * r[1];
                    totInt += i0 + i1;
                    b[0] += i0; b[1] += i1;
                    let rem = pay;
                    // 先付最低利息防膨脹，再把主力集中打在優先順位
                    const order = firstIdx === 0 ? [0, 1] : [1, 0];
                    for (const idx of order) {
                        const p = Math.min(b[idx], rem);
                        b[idx] -= p; rem -= p;
                    }
                }
                return { mo, totInt };
            };
            const smallFirst = a1 <= a2 ? 0 : 1;
            const highRateFirst = r1 >= r2 ? 0 : 1;
            const resSnow = simDebt(smallFirst);
            const resAval = simDebt(highRateFirst);
            const saved = Math.max(0, resSnow.totInt - resAval.totInt);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>手上有兩筆以上負債時有兩派打法：<strong>雪球法</strong>先消滅金額最小的那筆（快速獲得成就感）；<strong>雪崩法</strong>先狂打利率最高的那筆（數學上省下最多總利息）！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>債務 A 餘額（元）</label><input id="eSbA1" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.sbAmt1)}"></div>
                <div class="fst-t-field"><label>債務 A 年利率 (%)</label><input id="eSbR1" type="number" step="0.5" value="${escHtml(toolState.sbRate1)}"></div>
                <div class="fst-t-field"><label>債務 B 餘額（元）</label><input id="eSbA2" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.sbAmt2)}"></div>
                <div class="fst-t-field"><label>債務 B 年利率 (%)</label><input id="eSbR2" type="number" step="0.5" value="${escHtml(toolState.sbRate2)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>❄️ 雪球法（先清小筆）總利息 ／ 月數</span><strong>$${fmtN(resSnow.totInt)}（${resSnow.mo} 個月）</strong></div>
                <div class="fst-t-row"><span>🏔️ 雪崩法（先打高利）總利息 ／ 月數</span><strong class="fst-t-pos">$${fmtN(resAval.totInt)}（${resAval.mo} 個月）</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>改用雪崩法可多省下利息</span><span class="fst-t-big fst-t-pos">省 $${fmtN(saved)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：以每月總還款 $${fmtN(pay)} 試算。高利差大（如卡債 vs 房貸）一定要選雪崩法；若利率相近選雪球法更有動力！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys17Sb">↗ 前往 SYS_17 還款策略</button></div>`;
            bindIn('eSbA1', 'sbAmt1'); bindIn('eSbR1', 'sbRate1'); bindIn('eSbA2', 'sbAmt2'); bindIn('eSbR2', 'sbRate2');
            _gEl('eGoSys17Sb')?.addEventListener('click', () => openSys('17.全系統時光機模擬中心.html', 'WIN_SYS_17'));
            return;
        }

        // E49. 🏛️ 房地合一稅 2.0 與重購退稅（SYS_14）
        if (curToolKey === 'edu_housetax') {
            const gain = Math.max(0, parseFloat(toolState.htGain) || 0);
            const yrs = Math.max(0.5, parseFloat(toolState.htYrs) || 4);
            const isSelf6 = toolState.htSelf === '1';
            let rate = 45, tierLabel = '2 年內短期持有（45%）';
            if (isSelf6 && yrs >= 6) { rate = 10; tierLabel = '自住設籍滿 6 年（400 萬免稅＋超過 10%）'; }
            else if (yrs > 10) { rate = 15; tierLabel = '持有超過 10 年（15%）'; }
            else if (yrs > 5) { rate = 20; tierLabel = '持有 5～10 年（20%）'; }
            else if (yrs > 2) { rate = 35; tierLabel = '持有 2～5 年（35%）'; }
            const taxable = (isSelf6 && yrs >= 6) ? Math.max(0, gain - 4000000) : gain;
            const tax = taxable * (rate / 100);
            const netGain = gain - tax;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>2016 年後買的房子賣掉獲利要課<strong>房地合一稅 2.0</strong>，稅率看「持有幾年」：2 年內重課 45%、2～5 年 35%、5～10 年 20%、超過 10 年 15%；若<strong>自住設籍滿 6 年</strong>更享 400 萬免稅＋超過部分只要 10%！</div>
            <div class="fst-edu-subtabs">
                <button type="button" class="fst-edu-subtab ${!isSelf6 ? 'is-active' : ''}" data-htself="0">一般持有稅率</button>
                <button type="button" class="fst-edu-subtab ${isSelf6 ? 'is-active' : ''}" data-htself="1">自住設籍滿 6 年優惠</button>
            </div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>預估賣房淨獲利（扣費用後）</label><input id="eHtG" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.htGain)}"></div>
                <div class="fst-t-field"><label>已持有年數（年）</label><input id="eHtY" type="number" min="0.5" max="30" step="0.5" value="${escHtml(toolState.htYrs)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>適用稅率級距</span><strong>${tierLabel}</strong></div>
                <div class="fst-t-row"><span>預估房地合一稅</span><span class="fst-t-big ${tax > 0 ? 'fst-t-neg' : 'fst-t-pos'}">$${fmtN(tax)}</span></div>
                <div class="fst-t-row"><span>稅後實拿獲利</span><strong class="fst-t-pos">${fmtW(netGain)}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：如果是「小屋換大屋」自住換屋（2 年內買賣），符合條件可申請「重購退稅」把這筆稅全額退回（需綁 5 年）。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys14Ht">↗ 前往 SYS_14 不動產管理</button></div>`;
            body.querySelectorAll('[data-htself]').forEach(b => b.addEventListener('click', () => { toolState.htSelf = b.dataset.htself; renderEduBody(); }));
            bindIn('eHtG', 'htGain'); bindIn('eHtY', 'htYrs');
            _gEl('eGoSys14Ht')?.addEventListener('click', () => openSys('14.不動產與房貸現金流管理系統.html', 'WIN_SYS_14'));
            return;
        }

        // E50. 📊 ETF 規模門檻、流動性與籌碼安定（SYS_07）
        if (curToolKey === 'edu_etfchip') {
            const aum = Math.max(0.1, parseFloat(toolState.ecAum) || 15);
            const vol = Math.max(1, parseFloat(toolState.ecVol) || 3000);
            const fee = Math.max(0, parseFloat(toolState.ecFee) || 0.35);
            const aumTag = aum < 2 ? '🔴 低於 2 億（面臨下市清算警戒！）' : (aum < 10 ? '🟡 2~10 億（小型，留意規模縮水）' : '🟢 10 億以上（安全穩健）');
            const volTag = vol < 300 ? '🔴 日均量偏低（進出易滑價）' : (vol < 1000 ? '🟡 普通（大額請分批限價）' : '🟢 流動性極佳（買賣價差小）');
            const feeTag = fee <= 0.4 ? '🟢 低內扣優秀' : (fee <= 0.8 ? '🟡 中等費用' : '🔴 內扣偏高');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>挑 ETF 除了看報酬與配息，SYS_07 評分模型還會檢查「安全下限」：<strong>規模跌破 1～2 億可能強制下市清算</strong>、日成交量太冷門會讓你買貴賣便宜（滑價損失），而受益人數穩步成長通常代表籌碼更安定！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>基金規模 AUM（億元）</label><input id="eEcA" type="number" step="0.5" value="${escHtml(toolState.ecAum)}"></div>
                <div class="fst-t-field"><label>日均成交量（張/日）</label><input id="eEcV" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ecVol)}"></div>
                <div class="fst-t-field"><label>全年總內扣費用率 (%)</label><input id="eEcF" type="number" step="0.05" value="${escHtml(toolState.ecFee)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>① 規模安全健檢</span><strong>${aumTag}</strong></div>
                <div class="fst-t-row"><span>② 流動性滑價健檢</span><strong>${volTag}</strong></div>
                <div class="fst-t-row"><span>③ 總費用率健檢</span><strong>${feeTag}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：遇到冷門低量 ETF 想買賣時，千萬不要按「市價單」，務必對照即時淨值掛「限價單」保護自己。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Ec">↗ 前往 SYS_07 綜合評分</button></div>`;
            bindIn('eEcA', 'ecAum'); bindIn('eEcV', 'ecVol'); bindIn('eEcF', 'ecFee');
            _gEl('eGoSys07Ec')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E51. 🏗️ 市值型 vs 高股息「核心＋衛星」配置（SYS_07 / SYS_12）
        if (curToolKey === 'edu_coresat') {
            const init = Math.max(0, parseFloat(toolState.csInit) || 2000000);
            const corePct = Math.min(100, Math.max(0, parseFloat(toolState.csCorePct) || 70));
            const satPct = 100 - corePct;
            const yrs = Math.max(1, Math.min(40, parseInt(toolState.csYrs, 10) || 15));
            // 市值型假設總年化 9% (配息2%+成長7%)；高股息假設總年化 6.5% (配息6%+成長0.5%)
            const fvMix = init * (corePct / 100) * Math.pow(1.09, yrs) + init * (satPct / 100) * Math.pow(1.065, yrs);
            const fvAllDiv = init * Math.pow(1.065, yrs);
            const divMix = init * (corePct / 100) * Math.pow(1.09, yrs) * 0.02 + init * (satPct / 100) * Math.pow(1.065, yrs) * 0.06;
            const divAll = fvAllDiv * 0.06;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>新手最常糾結「買市值型（0050）還是高股息？」其實不用二選一！用<strong>「核心市值成長（衝總資產）＋衛星高息防禦（領現金流）」</strong>混搭，既能享受到長期資本爆發力，大盤震盪時也有配息安撫心臟！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>起始投入本金（元）</label><input id="eCsI" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.csInit)}"></div>
                <div class="fst-t-field"><label>核心「市值型」佔比 (%)</label><input id="eCsC" type="number" min="0" max="100" step="5" value="${escHtml(toolState.csCorePct)}"></div>
                <div class="fst-t-field"><label>投資滾存年數（年）</label><input id="eCsY" type="number" min="1" max="40" value="${escHtml(toolState.csYrs)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>混搭（${corePct}% 市值＋${satPct}% 高息）${yrs} 年終值</span><span class="fst-t-big fst-t-pos">${fmtW(fvMix)}</span></div>
                <div class="fst-t-row"><span>對照：100% 全押高股息 ${yrs} 年終值</span><strong>${fmtW(fvAllDiv)}</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>核心＋衛星多滾出的總財富</span><strong class="fst-t-pos">+${fmtW(Math.max(0, fvMix - fvAllDiv))}</strong></div>
                <div class="fst-t-row"><span>第 ${yrs} 年預估年領股息（混搭 vs 全高息）</span><strong>$${fmtN(divMix)} ／ $${fmtN(divAll)}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：以市值型年化 9%、高股息 6.5%（含息再投入）模型試算；距離退休越久，核心市值佔比可越高。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12Cs">↗ 前往 SYS_12 資產配置</button></div>`;
            bindIn('eCsI', 'csInit'); bindIn('eCsC', 'csCorePct'); bindIn('eCsY', 'csYrs');
            _gEl('eGoSys12Cs')?.addEventListener('click', () => openSys('12.資產配置比例調整與年化報酬試算.html', 'WIN_SYS_12'));
            return;
        }

        // E52. 🌊 ETF 追蹤誤差與折溢價套利機制（SYS_07）
        if (curToolKey === 'edu_trackerr') {
            const fee = Math.max(0, parseFloat(toolState.teFee) || 0.35);
            const cashPct = Math.max(0, parseFloat(toolState.teCash) || 2.0);
            const mkt = parseFloat(toolState.teMkt) || 10.0;
            const prem = parseFloat(toolState.tePrem) || 1.8;
            const cashDrag = (cashPct / 100) * mkt;
            const totalLag = fee + cashDrag;
            const premWarn = prem >= 1.5 ? '🔴 溢價過高！切勿追買（套利盤隨時壓回）' : (prem >= 0.5 ? '🟡 微幅溢價，建議等貼近淨值再買' : '🟢 合理貼近淨值');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>ETF 績效永遠會跟追蹤指數差一點點，主因是<strong>「內扣費用＋保留現金沒買股（現金拖累）」</strong>；而當市場狂熱把市價炒到高於淨值（<strong>溢價</strong>）時，法人造市商會大量申購賣出套利，把市價硬壓回淨值！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>ETF 年度內扣費用 (%)</label><input id="eTeF" type="number" step="0.05" value="${escHtml(toolState.teFee)}"></div>
                <div class="fst-t-field"><label>帳上保留現金比例 (%)</label><input id="eTeC" type="number" step="0.5" value="${escHtml(toolState.teCash)}"></div>
                <div class="fst-t-field"><label>指數該年漲幅 (%)</label><input id="eTeM" type="number" step="1" value="${escHtml(toolState.teMkt)}"></div>
                <div class="fst-t-field"><label>目前市價溢價幅度 (%)</label><input id="eTeP" type="number" step="0.1" value="${escHtml(toolState.tePrem)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>內扣＋現金拖累預估落後指數</span><strong>-${totalLag.toFixed(2)}% / 年</strong></div>
                <div class="fst-t-row"><span>即時溢價風險判定</span><strong class="${prem >= 1.5 ? 'fst-t-neg' : 'fst-t-pos'}">${premWarn}</strong></div>
                <div class="fst-t-row"><span>若用溢價 ${prem}% 買進 100 萬</span><span class="fst-t-big fst-t-neg">現買先虧 $${fmtN(Math.max(0, prem * 10000))}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：除息前或新掛牌 ETF 最常出現 2~5% 瘋狂溢價，下單前務必先看 SYS_07 即時折溢價！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Te">↗ 前往 SYS_07 折溢價監控</button></div>`;
            bindIn('eTeF', 'teFee'); bindIn('eTeC', 'teCash'); bindIn('eTeM', 'teMkt'); bindIn('eTeP', 'tePrem');
            _gEl('eGoSys07Te')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E53. ⏳ 勞保提前領投資打平年化報酬率（SYS_02）
        if (curToolKey === 'edu_labbr') {
            const fullMo = Math.max(1000, parseFloat(toolState.lbFull) || 24000);
            const disc = Math.min(20, Math.max(4, parseFloat(toolState.lbEarlyPct) || 20));
            const lifeAge = Math.min(100, Math.max(70, parseInt(toolState.lbLifeAge, 10) || 85));
            const earlyYrs = Math.round(disc / 4); // 每年減 4%
            const earlyMo = fullMo * (1 - disc / 100);
            const earlyPot0 = earlyMo * 12 * earlyYrs; // 提早領的本金池
            const annualGap = (fullMo - earlyMo) * 12;
            const drawYrs = Math.max(1, lifeAge - 65);
            // 二分法求解：從 65 歲開始每年從提早領的庫存補差額，活到 lifeAge 剛好不歸零所需年化 r
            let lo = 0, hi = 0.25;
            for (let it = 0; it < 35; it++) {
                const mid = (lo + hi) / 2;
                // 先滾存 earlyYrs 年（每年領入 earlyMo*12）
                let pot = 0;
                for (let y = 0; y < earlyYrs; y++) pot = (pot + earlyMo * 12) * (1 + mid);
                // 65 歲後每年補差額
                for (let y = 0; y < drawYrs; y++) pot = pot * (1 + mid) - annualGap;
                if (pot >= 0) hi = mid; else lo = mid;
            }
            const reqR = hi * 100;
            const cls = reqR <= 5 ? 'fst-t-pos' : (reqR <= 7.5 ? '' : 'fst-t-neg');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>勞保到底要 60 歲提早領（打 8 折）還是 65 歲正常領？SYS_02 雙軌沙盤的精髓是：<strong>如果你把提早領出來的錢拿去投資滾複利，投資年化要賺幾 %，才能在 65 歲後一路補齊月退差額直到目標歲數？</strong></div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>65 歲正常月領金額（元）</label><input id="eLbF" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.lbFull)}"></div>
                <div class="fst-t-field"><label>提前領折扣（4%~20%）</label><input id="eLbD" type="number" min="4" max="20" step="4" value="${escHtml(toolState.lbEarlyPct)}"></div>
                <div class="fst-t-field"><label>預計活到幾歲（歲）</label><input id="eLbA" type="number" min="70" max="100" value="${escHtml(toolState.lbLifeAge)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">提早 ${earlyYrs} 年領：每月領 $${fmtN(earlyMo)}（先領入總本金 ${fmtW(earlyPot0)}）</div>
                65 歲後每年需補差額 $${fmtN(annualGap)}，撐到 ${lifeAge} 歲打平需年化：<strong class="${cls}">${reqR.toFixed(2)}%</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>打平所需投資年化報酬率</span><span class="fst-t-big ${cls}">${reqR.toFixed(2)}% / 年</span></div>
                <div class="fst-t-row"><span>決策判讀</span><strong>${reqR <= 5.5 ? '🟢 門檻不高（有紀律投資 ETF 提前領佔優）' : '🟡 門檻偏高（若不想承擔波動，正常領較穩）'}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：提前領佔優的前提是「領出來真的拿去投資」，如果放定存或花掉，活超過 80 歲一定會虧！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys02Lb">↗ 前往 SYS_02 雙軌沙盤</button></div>`;
            bindIn('eLbF', 'lbFull'); bindIn('eLbD', 'lbEarlyPct'); bindIn('eLbA', 'lbLifeAge');
            _gEl('eGoSys02Lb')?.addEventListener('click', () => openSys('2.勞保老年給付試算表.html', 'WIN_SYS_02'));
            return;
        }

        // E54. 📉 風險值 VaR 與極端尾部虧損 CVaR（SYS_07）
        if (curToolKey === 'edu_varcvar') {
            const cap = Math.max(0, parseFloat(toolState.vcCap) || 5000000);
            const ret = parseFloat(toolState.vcRet) || 8;
            const vol = Math.max(1, parseFloat(toolState.vcVol) || 16);
            // 常態分佈 95% 單尾：z=1.645；CVaR(Expected Shortfall 95%) = mu - 2.063 * sigma
            const varPct = Math.min(0, ret - 1.645 * vol);
            const cvarPct = Math.min(0, ret - 2.063 * vol);
            const varAmt = cap * (Math.abs(varPct) / 100);
            const cvarAmt = cap * (Math.abs(cvarPct) / 100);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>銀行與機構法人控管極端風險看兩個數字：<strong>95% VaR（20 年一遇壞年頭至少虧多少）</strong>，以及更殘酷的 <strong>CVaR（萬一真的遇到最衰的那 5% 黑天鵝，平均會蒸發多少錢）</strong>！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>投資組合總規模（元）</label><input id="eVcC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.vcCap)}"></div>
                <div class="fst-t-field"><label>預期年化報酬 (%)</label><input id="eVcR" type="number" step="0.5" value="${escHtml(toolState.vcRet)}"></div>
                <div class="fst-t-field"><label>年化波動度 σ (%)</label><input id="eVcV" type="number" step="1" value="${escHtml(toolState.vcVol)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>95% 風險值 VaR（年度壞年頭）</span><strong class="fst-t-neg">${varPct.toFixed(1)}%（約 -${fmtW(varAmt)}）</strong></div>
                <div class="fst-t-row"><span>95% 尾部虧損 CVaR（5% 黑天鵝平均）</span><span class="fst-t-big fst-t-neg">${cvarPct.toFixed(1)}%（約 -${fmtW(cvarAmt)}）</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：先問自己「如果帳面突然蒸發 ${fmtW(cvarAmt)}，我還能照常睡覺、不被斷頭嗎？」如果不行，就要調降波動度或槓桿。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Vc">↗ 前往 SYS_07 風險體檢</button></div>`;
            bindIn('eVcC', 'vcCap'); bindIn('eVcR', 'vcRet'); bindIn('eVcV', 'vcVol');
            _gEl('eGoSys07Vc')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E55. 🎯 年度目標甘特圖進度逆推（SYS_11 / SYS_13）
        if (curToolKey === 'edu_gantt') {
            const goal = Math.max(1, parseFloat(toolState.gtGoal) || 1000000);
            const done = Math.max(0, parseFloat(toolState.gtDone) || 420000);
            const leftMo = Math.max(1, Math.min(12, parseInt(toolState.gtLeftMo, 10) || 5));
            const passedMo = Math.max(1, 12 - leftMo);
            const pct = (done / goal) * 100;
            const idealPct = (passedMo / 12) * 100;
            const leftAmt = Math.max(0, goal - done);
            const origPace = goal / 12;
            const needPace = leftAmt / leftMo;
            const accel = origPace > 0 ? (needPace / origPace) : 0;
            const cls = pct >= idealPct ? 'fst-t-pos' : (accel <= 1.35 ? '' : 'fst-t-neg');
            const light = pct >= idealPct ? '🟢 進度超前達標！' : (accel <= 1.35 ? '🟡 稍微落後（微幅加速可補回）' : '🔴 明顯落後（需重新拆解或調整目標）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>訂了年度存錢或資產目標最怕年底才發現差一大截！用 SYS_11／13 的<strong>里程碑逆推法</strong>，把「還差多少 ÷ 剩下幾個月」，立刻算出接下來每個月需要幾倍速度追趕！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>年度目標金額（元）</label><input id="eGtG" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.gtGoal)}"></div>
                <div class="fst-t-field"><label>目前已達成金額（元）</label><input id="eGtD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.gtDone)}"></div>
                <div class="fst-t-field"><label>今年剩餘月數（1~12 月）</label><input id="eGtM" type="number" min="1" max="12" value="${escHtml(toolState.gtLeftMo)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">目前達成 <strong>${pct.toFixed(1)}%</strong>（時間基準線 ${idealPct.toFixed(1)}%）</div>
                剩餘 ${leftMo} 個月每月需達：<strong class="${cls}">$${fmtN(needPace)} / 月</strong>（原定進度的 ${accel.toFixed(2)} 倍）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>里程碑燈號</span><strong class="${cls}">${light}</strong></div>
                <div class="fst-t-row"><span>距離目標還差</span><span class="fst-t-big">${leftAmt <= 0 ? '🎉 已達標' : fmtW(leftAmt)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：在 SYS_13 把最核心的 2～3 個目標標記為 ★★★ 高優先級，集中資源推進成功率最高。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys13Gt">↗ 前往 SYS_13 年度目標</button></div>`;
            bindIn('eGtG', 'gtGoal'); bindIn('eGtD', 'gtDone'); bindIn('eGtM', 'gtLeftMo');
            _gEl('eGoSys13Gt')?.addEventListener('click', () => openSys('13.年度目標記錄規劃系統.html', 'WIN_SYS_13'));
            return;
        }

        // E56. 💳 信用卡回饋上限與溢刷盲區（SYS_04）
        if (curToolKey === 'edu_cccap') {
            const hiR = Math.max(0.1, parseFloat(toolState.ccHighR) || 5);
            const cap = Math.max(0, parseFloat(toolState.ccCap) || 300);
            const baseR = Math.max(0, parseFloat(toolState.ccBaseR) || 1);
            const spend = Math.max(1, parseFloat(toolState.ccSpend) || 12000);
            const extraR = Math.max(0.01, hiR - baseR);
            const ceiling = cap / (extraR / 100);
            const within = Math.min(spend, ceiling);
            const over = Math.max(0, spend - ceiling);
            const reward = within * (hiR / 100) + over * (baseR / 100);
            const effR = (reward / spend) * 100;
            const isOver = spend > ceiling;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>很多標榜 5%～10% 的高回饋神卡都有「每月加碼回饋上限」（例如 300 元），<strong>一旦刷超過天花板，超出部分會瞬間掉回 1% 基本回饋</strong>，刷越多平均回饋率越低！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>廣告高回饋率 (%)</label><input id="eCcH" type="number" step="0.5" value="${escHtml(toolState.ccHighR)}"></div>
                <div class="fst-t-field"><label>每月加碼回饋上限（元）</label><input id="eCcC" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ccCap)}"></div>
                <div class="fst-t-field"><label>超過上限基本回饋 (%)</label><input id="eCcB" type="number" step="0.1" value="${escHtml(toolState.ccBaseR)}"></div>
                <div class="fst-t-field"><label>本月預計刷卡總額（元）</label><input id="eCcS" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ccSpend)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">天花板算式：加碼上限 $${fmtN(cap)} ÷ 加碼差額 ${extraR.toFixed(1)}%</div>
                最佳刷卡上限 ＝ <strong>$${fmtN(ceiling)} / 月</strong>（${isOver ? '⚠️ 已溢刷 $' + fmtN(over) : '✅ 仍在高回饋甜蜜區'}）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>本月實拿總回饋金</span><strong class="fst-t-pos">$${fmtN(reward)}</strong></div>
                <div class="fst-t-row"><span>實質平均回饋率</span><span class="fst-t-big ${isOver ? 'fst-t-neg' : 'fst-t-pos'}">${effR.toFixed(2)}%（原廣告 ${hiR}%）</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：大額消費超過天花板時，建議改刷「無上限 2%～3% 卡」，才不會白白損失回饋。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys04Cc">↗ 前往 SYS_04 信用卡管理</button></div>`;
            bindIn('eCcH', 'ccHighR'); bindIn('eCcC', 'ccCap'); bindIn('eCcB', 'ccBaseR'); bindIn('eCcS', 'ccSpend');
            _gEl('eGoSys04Cc')?.addEventListener('click', () => openSys('4.個人現金流流水帳系統.html', 'WIN_SYS_04'));
            return;
        }

        // E57. 🧾 勞健保自付額分攤速算（SYS_02 / SYS_04）
        if (curToolKey === 'edu_nhi') {
            const sal = Math.max(27470, parseFloat(toolState.nhSal) || 45800);
            const dep = Math.min(3, Math.max(0, parseInt(toolState.nhDep, 10) || 0));
            const labBase = Math.min(45800, sal);
            // 勞保普通事故+就業保險合計 12% × 員工自付 20%
            const labSelf = Math.round(labBase * 0.12 * 0.20);
            // 健保費率 5.17% × 員工自付 30% × (本人1 + 眷屬最多計3口)
            const nhiSelf = Math.round(sal * 0.0517 * 0.30 * (1 + dep));
            const tot = labSelf + nhiSelf;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>上班族每個月薪資單固定被扣的勞健保其實有明確比例：<strong>勞保員工只付 20%</strong>（老闆付 70%、政府 10%，且投保上限 45,800）；<strong>健保員工付 30%</strong>，眷屬依附最多只收 3 口、第 4 口起免費！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>月投保薪資級距（元）</label><input id="eNhS" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.nhSal)}"></div>
                <div class="fst-t-field"><label>依附健保眷屬人數（0~3+）</label><input id="eNhD" type="number" min="0" max="5" value="${escHtml(toolState.nhDep)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>勞保自付額（上限 45,800 × 12% × 20%）</span><strong>$${fmtN(labSelf)} / 月</strong></div>
                <div class="fst-t-row"><span>健保自付額（5.17% × 30% × ${1 + dep} 口）</span><strong>$${fmtN(nhiSelf)} / 月</strong></div>
                <div class="fst-t-row" style="border-top:1px dashed var(--fst-line);padding-top:4px;"><span>每月勞健保合計扣款（估）</span><span class="fst-t-big">$${fmtN(tot)} / 月</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：夫妻皆有工作時，把小孩與長輩健保「掛在薪資級距較低的那一方」名下，每年可省下數千元健保費！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys02Nh">↗ 前往 SYS_02 勞保試算</button></div>`;
            bindIn('eNhS', 'nhSal'); bindIn('eNhD', 'nhDep');
            _gEl('eGoSys02Nh')?.addEventListener('click', () => openSys('2.勞保老年給付試算表.html', 'WIN_SYS_02'));
            return;
        }

        // E58. 🏦 定存拆單技巧與解約利息打折（理財基礎）
        if (curToolKey === 'edu_cdsplit') {
            const tot = Math.max(10000, parseFloat(toolState.cdTot) || 600000);
            const parts = Math.max(2, Math.min(20, parseInt(toolState.cdParts, 10) || 6));
            const need = Math.min(tot, Math.max(10000, parseFloat(toolState.cdNeed) || 100000));
            const rate = Math.max(0.1, parseFloat(toolState.cdRate) || 1.7) / 100;
            // 假設第 6 個月急用：單筆整張解約全部利息打 8 折（且降用 6 個月牌告約 0.8 倍）；拆單只需解需要張數
            const unit = tot / parts;
            const brokenUnits = Math.ceil(need / unit);
            const brokenAmt = Math.min(tot, brokenUnits * unit);
            const fullYearInt = tot * rate;
            const singleInt = (tot * rate * 0.5 * 0.8) + ((tot - need) * rate * 0.5);
            const splitInt = (brokenAmt * rate * 0.5 * 0.8) + ((tot - brokenAmt) * rate);
            const savedInt = Math.max(0, splitInt - singleInt);
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>緊急預備金放定存最怕臨時要用 10 萬，卻得把整張 60 萬定存全部解約（<strong>銀行中途解約利息直接打 8 折</strong>）！只要預先「<strong>拆成 6 張 10 萬定存</strong>」，急用時只解 1 張，其餘 50 萬照領滿滿利息！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>預備金定存總額（元）</label><input id="eCdT" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.cdTot)}"></div>
                <div class="fst-t-field"><label>拆成幾張小額定存（張）</label><input id="eCdP" type="number" min="2" max="20" value="${escHtml(toolState.cdParts)}"></div>
                <div class="fst-t-field"><label>年中臨時急用金額（元）</label><input id="eCdN" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.cdNeed)}"></div>
                <div class="fst-t-field"><label>一年期定存利率 (%)</label><input id="eCdR" type="number" step="0.1" value="${escHtml(toolState.cdRate)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>拆單每張面額 ／ 急用僅需解約</span><strong>$${fmtN(unit)}/張（僅解 ${brokenUnits} 張）</strong></div>
                <div class="fst-t-row"><span>沒拆單（整筆解約）保留利息（估）</span><strong>$${fmtN(singleInt)}</strong></div>
                <div class="fst-t-row"><span>有拆單（只解急用張）保留利息（估）</span><span class="fst-t-big fst-t-pos">$${fmtN(splitInt)}（多保住 $${fmtN(savedInt)}）</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：網銀開多筆 5～10 萬小額定存完全免手續費，是放緊急預備金最零成本的防禦技巧。</span></div>
            </div>`;
            bindIn('eCdT', 'cdTot'); bindIn('eCdP', 'cdParts'); bindIn('eCdN', 'cdNeed'); bindIn('eCdR', 'cdRate');
            return;
        }

        // E59. 📉 質押三道防線與斷頭時間軸（SYS_09）
        if (curToolKey === 'edu_plg3l') {
            const loan = Math.max(1, parseFloat(toolState.p3Loan) || 1000000);
            const val = Math.max(0, parseFloat(toolState.p3Val) || 1250000);
            const ratio = (val / loan) * 100;
            const repayTo130 = Math.max(0, loan - val / 1.3);
            const repayTo166 = Math.max(0, loan - val / 1.66);
            const isCall = ratio < 130;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>質押遇到大跌別慌，記住券商<strong>「T → T+2 → T+3」三道防線時間軸</strong>：T 日收盤破 130% 才會發追繳通知，你有 <strong>2 個營業日（T+2 下午前）</strong>可以補錢降債或匯撥加保，T+3 開盤沒補齊才會被強制斷頭！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>目前質押借款餘額（元）</label><input id="eP3lL" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.p3Loan)}"></div>
                <div class="fst-t-field"><label>收盤後擔保品市值（元）</label><input id="eP3lV" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.p3Val)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">目前維持率：<strong class="${isCall ? 'fst-t-neg' : 'fst-t-pos'}">${ratio.toFixed(1)}%</strong>（${isCall ? '🔴 已觸發 T 日追繳！' : '🟢 尚未觸發 130% 追繳'}）</div>
                ① <strong>T 日收盤</strong>破 130% 發通知 → ② <strong>T+2 日</strong>前補回 130% 免斷頭（補回 166% 徹底解除追繳） → ③ <strong>T+3 開盤</strong>強制賣出
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>T+2 救急底線：還款拉回 130% 需</span><strong class="${repayTo130 > 0 ? 'fst-t-neg' : 'fst-t-pos'}">${repayTo130 > 0 ? '$' + fmtN(repayTo130) : '目前免補'}</strong></div>
                <div class="fst-t-row"><span>徹底解除追繳：還款拉回 166% 需</span><span class="fst-t-big">${repayTo166 > 0 ? '$' + fmtN(repayTo166) : '已超過 166%'}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：若只補回 131% 沒補回 166%，隔天只要再小跌破 130% 就會「當天追繳、隔天直接斷頭」，務必一次補夠安全緩衝！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09P3l">↗ 前往 SYS_09 質押防線</button></div>`;
            bindIn('eP3lL', 'p3Loan'); bindIn('eP3lV', 'p3Val');
            _gEl('eGoSys09P3l')?.addEventListener('click', () => openSys('9.股票質押試算與動態管理系統.html', 'WIN_SYS_09'));
            return;
        }

        // E60. 🌍 海外所得 750 萬最低稅負（美股／債券 ETF）（SYS_05 / SYS_07）
        if (curToolKey === 'edu_overseas') {
            const dom = Math.max(0, parseFloat(toolState.ovDom) || 1500000);
            const frg = Math.max(0, parseFloat(toolState.ovFor) || 2500000);
            const needReport = frg >= 1000000;
            const basicInc = dom + (needReport ? frg : 0);
            const excess = Math.max(0, basicInc - 7500000);
            const amtTax = excess * 0.20;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買美股（VOO／QQQ）或台股掛牌的「美債／海外股票 ETF」，配息與賣出價差都算<strong>海外所得</strong>！記住兩大數字：<strong>全戶海外所得 ＜ 100 萬免申報</strong>；就算超過 100 萬，加計國內所得淨額<strong>沒超過 750 萬免稅額一樣免繳最低稅負</strong>！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>國內綜合所得淨額（元）</label><input id="eOvD" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ovDom)}"></div>
                <div class="fst-t-field"><label>全年海外所得合計（元）</label><input id="eOvF" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.ovFor)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">基本所得額：國內 ${fmtW(dom)} ＋ 海外 ${needReport ? fmtW(frg) : '0（未達百萬免計）'} ＝ <strong>${fmtW(basicInc)}</strong></div>
                超過 750 萬免稅額部分：${fmtW(excess)} × 20% ＝ <strong>$${fmtN(amtTax)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>是否需計入申報（100 萬門檻）</span><strong>${needReport ? '🟡 需申報（≧ 100 萬）' : '🟢 免申報（＜ 100 萬）'}</strong></div>
                <div class="fst-t-row"><span>預估基本稅額（最低稅負）</span><span class="fst-t-big ${amtTax > 0 ? 'fst-t-neg' : 'fst-t-pos'}">${amtTax > 0 ? '$' + fmtN(amtTax) : '🎉 $0（未達 750 萬免繳）'}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：台股掛牌的 00679B、00937B 等美債 ETF 領息不只免繳二代健保 2.11%，還享有 750 萬海外所得免稅大空間！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05Ov">↗ 前往 SYS_05 綜所稅試算</button></div>`;
            bindIn('eOvD', 'ovDom'); bindIn('eOvF', 'ovFor');
            _gEl('eGoSys05Ov')?.addEventListener('click', () => openSys('5.綜合所得稅預估與試算系統.html', 'WIN_SYS_05'));
            return;
        }

        // E61. 💧 收益平準金防稀釋原理（SYS_08）
        if (curToolKey === 'edu_eqfund') {
            const oldU = Math.max(1, parseFloat(toolState.eqOldU) || 10);
            const pool = Math.max(1, parseFloat(toolState.eqDivPool) || 100);
            const newU = Math.max(0, parseFloat(toolState.eqNewU) || 10);
            const origPerU = pool / oldU;
            const dilutedPerU = pool / (oldU + newU);
            const eqNeeded = newU * origPerU;
            const eqRatio = (eqNeeded / (pool + eqNeeded)) * 100;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>很多人誤會「收益平準金是拿自己本金配給自己」。其實它的真正用途是<strong>保護舊股東配息不被暴衝的新投資人稀釋</strong>：新資金進來時會先切一塊放進平準金水桶，讓每個人維持原本該領的配息，而且<strong>這筆平準金免繳所得稅與二代健保</strong>！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>原本老股東人數（份）</label><input id="eEqO" type="number" min="1" value="${escHtml(toolState.eqOldU)}"></div>
                <div class="fst-t-field"><label>帳上已累積股息池（元）</label><input id="eEqP" type="number" min="1" value="${escHtml(toolState.eqDivPool)}"></div>
                <div class="fst-t-field"><label>除息前突然湧入新股東（份）</label><input id="eEqN" type="number" min="0" value="${escHtml(toolState.eqNewU)}"></div>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>❌ 沒有平準金（大家平分舊股息池）</span><strong class="fst-t-neg">$${dilutedPerU.toFixed(2)} / 份（被稀釋 -${((1 - dilutedPerU / origPerU) * 100).toFixed(0)}%！）</strong></div>
                <div class="fst-t-row"><span>✅ 有平準金（新人自帶 $${fmtN(eqNeeded)} 補水桶）</span><span class="fst-t-big fst-t-pos">維持 $${origPerU.toFixed(2)} / 份</span></div>
                <div class="fst-t-row"><span>本次配息中「免稅平準金」佔比</span><strong>${eqRatio.toFixed(1)}%（此部分免 54C 稅與二代健保）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：真正要避開的是「沒賺錢硬拉高配息率」，而不是單純看到有平準金就害怕。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys08Eq">↗ 前往 SYS_08 配息結構</button></div>`;
            bindIn('eEqO', 'eqOldU'); bindIn('eEqP', 'eqDivPool'); bindIn('eEqN', 'eqNewU');
            _gEl('eGoSys08Eq')?.addEventListener('click', () => openSys('8.ETF 未來配息與收益試算系統.html', 'WIN_SYS_08'));
            return;
        }

        // E62. 🪙 債券存續期間與升降息漲跌（SYS_07 / SYS_12）
        if (curToolKey === 'edu_dur') {
            const dur = Math.max(0.5, parseFloat(toolState.duDur) || 16.5);
            const chg = parseFloat(toolState.duRateChg) || -1.0;
            const amt = Math.max(0, parseFloat(toolState.duAmt) || 1000000);
            const pxChgPct = -dur * chg;
            const pnlAmt = amt * (pxChgPct / 100);
            const cls = pxChgPct >= 0 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>債券價格與利率走勢完全相反（<strong>降息債價漲、升息債價跌</strong>）！其中「<strong>存續期間（Duration）</strong>」就是槓桿倍數：20 年美債 ETF 存續期間約 16～17 年，代表市場殖利率每降 1%，債價理論上就大漲約 16%！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>債券存續期間 Duration（年）</label><input id="eDuD" type="number" step="0.5" value="${escHtml(toolState.duDur)}"></div>
                <div class="fst-t-field"><label>市場殖利率變動（-降 / +升 %）</label><input id="eDuR" type="number" step="0.25" value="${escHtml(toolState.duRateChg)}"></div>
                <div class="fst-t-field"><label>持有債券市值（元）</label><input id="eDuA" type="text" inputmode="decimal" data-comma="1" value="${escHtml(toolState.duAmt)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">理論漲跌幅 ＝ −存續期間 (${dur}) × 利率變動 (${chg >= 0 ? '+' : ''}${chg}%)</div>
                債價預估變化 ＝ <strong class="${cls}">${pxChgPct >= 0 ? '+' : ''}${pxChgPct.toFixed(1)}%</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>預估債券價差損益（不含息）</span><span class="fst-t-big ${cls}">${pnlAmt >= 0 ? '+' : ''}${fmtW(pnlAmt)}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 避坑：短債（Duration 1~3 年）穩如定存、長債（Duration 15~17 年）波動直逼股票！想穩領息選短／中債，想賺降息價差才選長債。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12Du">↗ 前往 SYS_12 股債配置</button></div>`;
            bindIn('eDuD', 'duDur'); bindIn('eDuR', 'duRateChg'); bindIn('eDuA', 'duAmt');
            _gEl('eGoSys12Du')?.addEventListener('click', () => openSys('12.資產配置比例調整與年化報酬試算.html', 'WIN_SYS_12'));
            return;
        }

        // E63. 📐 資訊比率（IR）與選股穩定度（SYS_07）
        if (curToolKey === 'edu_ir') {
            const alpha = parseFloat(toolState.irAlpha) || 3.5;
            const te = Math.max(0.5, parseFloat(toolState.irTe) || 5.0);
            const ir = alpha / te;
            const cls = ir >= 0.5 ? 'fst-t-pos' : (ir >= 0.2 ? '' : 'fst-t-neg');
            const grade = ir >= 1.0 ? '🟢 頂級高手（極少數基金能達標）' : (ir >= 0.5 ? '🟢 優秀且穩定勝過大盤' : (ir > 0 ? '🟡 略贏大盤但波動不小' : '🔴 跑輸大盤'));
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>今年贏大盤 5% 可能是剛好壓中一檔飆股，明年就吐回去！<strong>資訊比率（IR）＝ 超額報酬 ÷ 追蹤誤差（偏離大盤的波動）</strong>，專門鑑定你打敗大盤究竟是「偶爾蒙到」還是「穩定可複製的實力」！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>年化超額報酬（贏大盤 %）</label><input id="eIrA" type="number" step="0.5" value="${escHtml(toolState.irAlpha)}"></div>
                <div class="fst-t-field"><label>年化追蹤誤差（偏離波動 %）</label><input id="eIrT" type="number" step="0.5" value="${escHtml(toolState.irTe)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：超額報酬 ${alpha}% ÷ 追蹤誤差 ${te}%</div>
                資訊比率 IR ＝ <strong class="${cls}">${ir.toFixed(2)}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>資訊比率（Information Ratio）</span><span class="fst-t-big ${cls}">${ir.toFixed(2)}</span></div>
                <div class="fst-t-row"><span>穩定度評價</span><strong>${grade}</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：華爾街實務上，主動型基金能長期維持 IR ＞ 0.5 就已經屬於非常難得的優等生。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Ir">↗ 前往 SYS_07 績效檢視</button></div>`;
            bindIn('eIrA', 'irAlpha'); bindIn('eIrT', 'irTe');
            _gEl('eGoSys07Ir')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E64. ⚖️ 特雷諾比率（Treynor Ratio）（SYS_07）
        if (curToolKey === 'edu_treynor') {
            const ret = parseFloat(toolState.trRet) || 11.0;
            const rf = parseFloat(toolState.trRf) || 1.7;
            const beta = Math.max(0.1, parseFloat(toolState.trBeta) || 0.85);
            const tr = (ret - rf) / beta;
            const cls = tr >= 10 ? 'fst-t-pos' : (tr >= 6 ? '' : 'fst-t-neg');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>夏普比率是除以「總波動」，適合看單一標的；但如果你已經買了一整籃高度分散的 ETF 投組，個股風險早被分散掉了，此時改看<strong>特雷諾比率＝(報酬 − 定存) ÷ Beta</strong>，衡量每承擔 1 單位「大盤系統風險」換回多少超額報酬！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>投組年化報酬 (%)</label><input id="eTrR" type="number" step="0.5" value="${escHtml(toolState.trRet)}"></div>
                <div class="fst-t-field"><label>無風險定存利率 (%)</label><input id="eTrF" type="number" step="0.1" value="${escHtml(toolState.trRf)}"></div>
                <div class="fst-t-field"><label>投組 Beta 值</label><input id="eTrB" type="number" step="0.05" value="${escHtml(toolState.trBeta)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：(${ret}% − ${rf}%) ÷ Beta (${beta})</div>
                特雷諾比率 ＝ <strong class="${cls}">${tr.toFixed(2)}%</strong>（每承擔 1 倍大盤 Beta 賺取的超額報酬）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>特雷諾比率（Treynor）</span><span class="fst-t-big ${cls}">${tr.toFixed(2)}%</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：拿你的特雷諾比率去跟「大盤本身（大盤超額報酬 ÷ 1.0）」比，高於大盤代表你的配置比單買大盤更有效率！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07Tr">↗ 前往 SYS_07 量化分析</button></div>`;
            bindIn('eTrR', 'trRet'); bindIn('eTrF', 'trRf'); bindIn('eTrB', 'trBeta');
            _gEl('eGoSys07Tr')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }

        // E65. 🔄 海外投資換回台幣實質報酬（SYS_07 / SYS_12）
        if (curToolKey === 'edu_fxreal') {
            const rA = parseFloat(toolState.fxAsset) || 12;
            const rFx = parseFloat(toolState.fxChg) || -5;
            const realTwd = ((1 + rA / 100) * (1 + rFx / 100) - 1) * 100;
            const naive = rA + rFx;
            const cls = realTwd >= 0 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買美股或美債 ETF 帳面賺了 +12%，但如果這段期間美元對台幣貶值了 -5%，換回台幣不是簡單 12 − 5 ＝ 7%，而是要用<strong>乘法公式 (1 + 資產報酬) × (1 + 匯率變動) − 1</strong>，因為你賺到的獲利本身也會被匯率打折！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>原幣別資產報酬率 (%)</label><input id="eFxA" type="number" step="1" value="${escHtml(toolState.fxAsset)}"></div>
                <div class="fst-t-field"><label>外幣對台幣升貶幅（-貶 / +升 %）</label><input id="eFxC" type="number" step="0.5" value="${escHtml(toolState.fxChg)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">算式：(1 + ${rA}%) × (1 ${rFx >= 0 ? '+' : ''} ${rFx}%) − 1</div>
                換回台幣實質報酬 ＝ <strong class="${cls}">${realTwd >= 0 ? '+' : ''}${realTwd.toFixed(2)}%</strong>（簡單加減誤算為 ${naive.toFixed(2)}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>台幣實質總報酬率</span><span class="fst-t-big ${cls}">${realTwd >= 0 ? '+' : ''}${realTwd.toFixed(2)}%</span></div>
                <div class="fst-t-row"><span>匯率造成的交叉影響</span><strong>${(realTwd - rA).toFixed(2)}%（含本金與獲利匯差）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：長期（10 年以上）股票成長幅度遠大於匯率區間震盪，但買低報酬的美債時，匯率波動就會佔損益很大比重！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12Fx">↗ 前往 SYS_12 跨幣別配置</button></div>`;
            bindIn('eFxA', 'fxAsset'); bindIn('eFxC', 'fxChg');
            _gEl('eGoSys12Fx')?.addEventListener('click', () => openSys('12.資產配置比例調整與年化報酬試算.html', 'WIN_SYS_12'));
            return;
        }
        // 74. E2EE 端對端加密與 drive.file 零信任（雲端同步）
        if (curToolKey === 'edu_e2ee') {
            const len = Math.max(4, Math.min(32, parseInt(toolState.e2eeLen) || 14));
            const mix = Math.max(1, Math.min(4, parseInt(toolState.e2eeMix) || 4));
            const pool = mix === 1 ? 10 : (mix === 2 ? 36 : (mix === 3 ? 62 : 94));
            const bits = len * Math.log2(pool);
            const lvlTxt = bits >= 80 ? '🟢 銀行等級（暴力破解需數百年以上）' : (bits >= 60 ? '🟡 良好強度（建議 ≥ 12 碼含符號）' : '🔴 偏弱（建議拉長至 12 碼以上）');
            const lvlCls = bits >= 80 ? 'fst-t-pos' : (bits >= 60 ? '' : 'fst-t-neg');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>本系統的雲端同步採 <strong>零信任（Zero-Trust）端對端加密</strong>：備份資料在離開你的瀏覽器前就先用 <strong>PBKDF2 密鑰派生 ＋ AES-GCM-256</strong> 鎖成密文，再透過 <code>drive.file</code> 最低權限直存進<strong>你自己的 Google Drive / FlowSystem_Backup</strong>。開發者沒有伺服器，也完全看不到你的密碼與雲端檔案。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>加密密碼長度（字元）</label><input id="eE2Len" type="number" min="4" max="32" value="${escHtml(toolState.e2eeLen)}"></div>
                <div class="fst-t-field"><label>字元複雜度（1純數/2英數/3大小寫/4含符號）</label><input id="eE2Mix" type="number" min="1" max="4" value="${escHtml(toolState.e2eeMix)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">密碼熵值 Entropy ＝ ${len} × log₂(${pool})</div>
                估算強度 ＝ <strong class="${lvlCls}">${bits.toFixed(1)} bits</strong>（加密演算法：AES-GCM-256 + 隨機 Salt/IV）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>安全評級</span><span class="fst-t-big ${lvlCls}" style="font-size:12px;">${lvlTxt}</span></div>
                <div class="fst-t-row"><span>雲端權限隔離</span><strong>僅限本 App 建立的 FlowSystem_Backup（drive.file）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：因為連開發者都無法幫你重設密碼，務必把「密碼提示」記在實體備忘卡或家人清冊中（不要直接寫明文密碼）。</span></div>
            </div>`;
            bindIn('eE2Len', 'e2eeLen'); bindIn('eE2Mix', 'e2eeMix');
            return;
        }
        // 75. 房貸成數 LTV 與負債收支比（SYS_14）
        if (curToolKey === 'edu_ltv') {
            const val = Math.max(100, parseFloat(toolState.ltvVal) || 1500);
            const loan = Math.max(0, parseFloat(toolState.ltvLoan) || 1050);
            const rate = Math.max(0.1, parseFloat(toolState.ltvRate) || 2.2) / 100 / 12;
            const n = Math.max(1, parseFloat(toolState.ltvYrs) || 30) * 12;
            const inc = Math.max(1, parseFloat(toolState.ltvInc) || 12);
            const ltv = (loan / val) * 100;
            const pmtW = loan * (rate * Math.pow(1 + rate, n)) / (Math.pow(1 + rate, n) - 1);
            const dti = (pmtW / inc) * 100;
            const eq = val - loan;
            const dtiCls = dti <= 33 ? 'fst-t-pos' : (dti <= 40 ? '' : 'fst-t-neg');
            const dtiTag = dti <= 33 ? '🟢 健康安全線（≤33%）' : (dti <= 40 ? '🟡 略緊（建議預留升息緩衝）' : '🔴 警戒區（>40% 壓縮生活與投資）');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買房要同時盯緊兩個指標：<strong>LTV（貸款成數＝貸款÷市值）</strong>決定房價下跌時你會不會變負資產；<strong>房貸收支比（月付÷月收）</strong>決定升息或收入波動時現金流會不會斷裂，銀行與財務規劃通常以 <strong>≤ 33%</strong> 為黃金安全線。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>房屋市值／鑑價（萬）</label><input id="eLtvV" type="number" step="50" value="${escHtml(toolState.ltvVal)}"></div>
                <div class="fst-t-field"><label>房貸餘額（萬）</label><input id="eLtvL" type="number" step="50" value="${escHtml(toolState.ltvLoan)}"></div>
                <div class="fst-t-field"><label>房貸年利率 (%)</label><input id="eLtvR" type="number" step="0.1" value="${escHtml(toolState.ltvRate)}"></div>
                <div class="fst-t-field"><label>家庭月收入（萬）</label><input id="eLtvI" type="number" step="0.5" value="${escHtml(toolState.ltvInc)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">LTV ＝ ${loan} ÷ ${val} ｜ 收支比 ＝ ${pmtW.toFixed(2)} 萬 ÷ ${inc} 萬</div>
                貸款成數 <strong>${ltv.toFixed(1)}%</strong> ｜ 房貸收支比 <strong class="${dtiCls}">${dti.toFixed(1)}%</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>每月本息攤還</span><strong>${Math.round(pmtW * 10000).toLocaleString()} 元（${pmtW.toFixed(2)} 萬）</strong></div>
                <div class="fst-t-row"><span>收支比健檢</span><span class="fst-t-big ${dtiCls}" style="font-size:12px;">${dtiTag}</span></div>
                <div class="fst-t-row"><span>房屋淨權益（安全墊）</span><strong>${eq.toFixed(0)} 萬（可承受房價跌 ${(100 - ltv).toFixed(1)}%）</strong></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys14Ltv">↗ 前往 SYS_14 房貸與信貸管理</button></div>`;
            bindIn('eLtvV', 'ltvVal'); bindIn('eLtvL', 'ltvLoan'); bindIn('eLtvR', 'ltvRate'); bindIn('eLtvI', 'ltvInc');
            _gEl('eGoSys14Ltv')?.addEventListener('click', () => openSys('14.不動產與房貸現金流管理系統.html', 'WIN_SYS_14'));
            return;
        }
        // 76. 六大保險保障綜合覆蓋率（單項封頂原則）（SYS_15）
        if (curToolKey === 'edu_ins6') {
            const pL = Math.min(1, (parseFloat(toolState.ins6L) || 0) / Math.max(1, parseFloat(toolState.ins6LT) || 500));
            const pM = Math.min(1, (parseFloat(toolState.ins6M) || 0) / Math.max(1, parseFloat(toolState.ins6MT) || 30));
            const pC = Math.min(1, (parseFloat(toolState.ins6C) || 0) / Math.max(1, parseFloat(toolState.ins6CT) || 150));
            const pD = Math.min(1, (parseFloat(toolState.ins6D) || 0) / Math.max(1, parseFloat(toolState.ins6DT) || 5));
            const rawAvg = ((parseFloat(toolState.ins6L)||0)/Math.max(1,parseFloat(toolState.ins6LT)||500) + (parseFloat(toolState.ins6M)||0)/Math.max(1,parseFloat(toolState.ins6MT)||30) + (parseFloat(toolState.ins6C)||0)/Math.max(1,parseFloat(toolState.ins6CT)||150) + (parseFloat(toolState.ins6D)||0)/Math.max(1,parseFloat(toolState.ins6DT)||5)) / 4 * 100;
            const cappedAvg = ((pL + pM + pC + pD) / 4) * 100;
            const cls = cappedAvg >= 85 ? 'fst-t-pos' : (cappedAvg >= 60 ? '' : 'fst-t-neg');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>買保險要照<strong>「保險金字塔」</strong>先保大風險（壽險、失能長照、癌症一次金）再保小風險，且 SYS_15 計算綜合覆蓋率時刻意採用<strong>「單項最高封頂 100%」</strong>原則——因為壽險買到目標的 200%，並不能在住院時幫你付達文西雜費或失能照護費！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>壽險現有／目標（萬）</label><input id="eI6L" type="number" step="50" value="${escHtml(toolState.ins6L)}"></div>
                <div class="fst-t-field"><label>醫療實支雜費（萬，建議30）</label><input id="eI6M" type="number" step="5" value="${escHtml(toolState.ins6M)}"></div>
                <div class="fst-t-field"><label>癌症一次金（萬，建議150）</label><input id="eI6C" type="number" step="10" value="${escHtml(toolState.ins6C)}"></div>
                <div class="fst-t-field"><label>失能長照月扶助（萬，建議5）</label><input id="eI6D" type="number" step="0.5" value="${escHtml(toolState.ins6D)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">封頂覆蓋率 ＝ 平均( min(100%, 各項現有 ÷ 各項目標) )</div>
                壽險 ${(pL*100).toFixed(0)}% ｜ 實支 ${(pM*100).toFixed(0)}% ｜ 癌症 ${(pC*100).toFixed(0)}% ｜ 失能 ${(pD*100).toFixed(0)}%
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>真實封頂綜合覆蓋率</span><span class="fst-t-big ${cls}">${cappedAvg.toFixed(1)}%</span></div>
                <div class="fst-t-row"><span>若未封頂的虛胖幻覺</span><strong>${rawAvg.toFixed(1)}%（超保項目無法互補缺口）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：檢視保單時優先補齊最低分那塊（常見盲區是失能／長照月扶助與實支雜費上限）。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys15I6">↗ 前往 SYS_15 保險保障缺口</button></div>`;
            bindIn('eI6L', 'ins6L'); bindIn('eI6M', 'ins6M'); bindIn('eI6C', 'ins6C'); bindIn('eI6D', 'ins6D');
            _gEl('eGoSys15I6')?.addEventListener('click', () => openSys('15.保險保障缺口與保費現金流系統.html', 'WIN_SYS_15'));
            return;
        }
        // 77. 勞退新制月領年金與平均餘命精算（SYS_03）
        if (curToolKey === 'edu_ret3ann') {
            const bal = Math.max(10, parseFloat(toolState.r3Bal) || 260) * 10000;
            const yrs = Math.max(5, Math.min(35, parseFloat(toolState.r3Yrs) || 18));
            const r = Math.max(0.1, parseFloat(toolState.r3Rate) || 1.1473) / 100;
            // 勞保局年金現值期初年金公式：年領額 = 專戶餘額 / ( (1 - (1+r)^-n) / r * (1+r) )
            const pvFactor = ((1 - Math.pow(1 + r, -yrs)) / r) * (1 + r);
            const annualPmt = bal / pvFactor;
            const monthlyPmt = annualPmt / 12;
            const totalReceive = annualPmt * yrs;
            const breakEvenYrs = bal / annualPmt;
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>勞退新制 60 歲以上可選「一次領」或「月領」。月領不是單純把專戶餘額除以平均餘命，而是把未領完的錢繼續留在專戶裡按<strong>官方預定利率（如 1.1473%）</strong>滾存，算出每季發放、折合每月的年金金額。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>勞退專戶累積總額（萬）</label><input id="eR3B" type="number" step="10" value="${escHtml(toolState.r3Bal)}"></div>
                <div class="fst-t-field"><label>請領年齡平均餘命（年，65歲≈18）</label><input id="eR3Y" type="number" step="1" value="${escHtml(toolState.r3Yrs)}"></div>
                <div class="fst-t-field"><label>官方月領預定利率 (%)</label><input id="eR3R" type="number" step="0.01" value="${escHtml(toolState.r3Rate)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">年金現值因子 ＝ ${pvFactor.toFixed(4)}（${yrs} 年 / ${toolState.r3Rate}%）</div>
                折合每月可領 <strong>${Math.round(monthlyPmt).toLocaleString()} 元</strong>（每年約 ${(annualPmt/10000).toFixed(1)} 萬）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>月領預估金額</span><span class="fst-t-big fst-t-pos">$${Math.round(monthlyPmt).toLocaleString()} / 月</span></div>
                <div class="fst-t-row"><span>領滿 ${yrs} 年總領回</span><strong>${(totalReceive/10000).toFixed(1)} 萬（多賺利息 ${((totalReceive-bal)/10000).toFixed(1)} 萬）</strong></div>
                <div class="fst-t-row"><span>領回本金年數</span><strong>約 ${breakEvenYrs.toFixed(1)} 年（若中途過世，餘額由遺屬領回不充公）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：月領預定利率僅約 1.15%，但完全免操心且享有退職所得定額免稅；若自認投資年化能穩贏 4% 以上且有紀律，才考慮一次領出自行配置。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys03Ann">↗ 前往 SYS_03 勞退個人專戶試算</button></div>`;
            bindIn('eR3B', 'r3Bal'); bindIn('eR3Y', 'r3Yrs'); bindIn('eR3R', 'r3Rate');
            _gEl('eGoSys03Ann')?.addEventListener('click', () => openSys('3.勞工退休金個人專戶金額試算與紀錄表.html', 'WIN_SYS_03'));
            return;
        }
        // 78. 綜所稅級距緩衝空間與 20% 排富懸崖（SYS_05）
        if (curToolKey === 'edu_taxbuf') {
            const net = Math.max(0, parseFloat(toolState.tbNet) || 118); // 萬
            const ded = Math.max(0, parseFloat(toolState.tbDed) || 18);  // 長照/房租排富特扣(萬)
            // 115年台灣綜所稅級距約 59 / 133 / 266 / 498 萬
            const brackets = [
                { max: 59, rate: 5, next: 12 },
                { max: 133, rate: 12, next: 20 },
                { max: 266, rate: 20, next: 30 },
                { max: 498, rate: 30, next: 40 },
                { max: 99999, rate: 40, next: 40 }
            ];
            const b = brackets.find(x => net <= x.max) || brackets[brackets.length - 1];
            const bufToNext = b.max < 99999 ? Math.max(0, b.max - net) : 0;
            const excludedNow = b.rate >= 20;
            const cliffTaxCost = ded * 0.20; // 跨入20%喪失排富特扣多繳的稅(萬)
            const cls = excludedNow ? 'fst-t-neg' : (bufToNext <= 15 && b.next === 20 ? '' : 'fst-t-pos');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>台灣綜所稅有隱藏的<strong>「20% 排富懸崖」</strong>：只要適用稅率 ≥ 20%（所得淨額超過 133 萬），或股利選 28% 分開計稅，就會<strong>立刻喪失長照（18萬）與房租（18萬）特別扣除額</strong>！有時只多賺 1 萬元跨過門檻，反而多繳好幾萬稅。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>預估綜合所得淨額（萬）</label><input id="eTbN" type="number" step="5" value="${escHtml(toolState.tbNet)}"></div>
                <div class="fst-t-field"><label>排富特扣（長照／房租合計，萬）</label><input id="eTbD" type="number" step="3" value="${escHtml(toolState.tbDed)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">目前邊際稅率：${b.rate}%（級距上限 ${b.max < 99999 ? b.max + ' 萬' : '無上限'}）</div>
                距下一級距（${b.next}%）緩衝空間 ＝ <strong class="${cls}">${b.max < 99999 ? bufToNext.toFixed(1) + ' 萬' : '已達最高級距'}</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>排富條款狀態</span><span class="fst-t-big ${cls}" style="font-size:12px;">${excludedNow ? '🔴 已觸發排富（無法扣長照／房租）' : '🟢 未觸發排富（可正常扣抵）'}</span></div>
                <div class="fst-t-row"><span>跨過 20% 懸崖的瞬間稅損</span><strong class="fst-t-neg">多繳約 ${(cliffTaxCost * 10000).toLocaleString()} 元（喪失 ${ded} 萬特扣×20%）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：若淨額卡在 133 萬邊緣，可善用「勞退自提 6%」或調整除息部位（免稅平準金／債券 ETF）把淨額壓回 12% 級距，一次省雙倍！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05Buf">↗ 前往 SYS_05 綜合所得稅試算</button></div>`;
            bindIn('eTbN', 'tbNet'); bindIn('eTbD', 'tbDed');
            _gEl('eGoSys05Buf')?.addEventListener('click', () => openSys('5.綜合所得稅預估與試算系統.html', 'WIN_SYS_05'));
            return;
        }
        // 79. 全戶基本生活費差額省稅精算（SYS_05）
        if (curToolKey === 'edu_basiclife') {
            const cnt = Math.max(1, parseInt(toolState.blCnt) || 3);
            const per = Math.max(15, parseFloat(toolState.blPer) || 21);
            const sumDed = Math.max(0, parseFloat(toolState.blSum) || 52);
            const rate = Math.max(5, parseFloat(toolState.blRate) || 12) / 100;
            const totalBasic = cnt * per;
            const diff = Math.max(0, totalBasic - sumDed);
            const taxSave = diff * rate;
            const cls = diff > 0 ? 'fst-t-pos' : '';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>依納稅者權利保護法，全戶「人數 × 每人基本生活費」若大於「免稅額 ＋ 標/列舉扣除 ＋ 儲蓄/身障/教育/幼兒/長照/房租特扣」合計，差額可以直接從綜合所得總額中<strong>額外扣除</strong>（注意：薪資特扣與財產交易損失不計入比較基準）。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>申報戶總人數（含扶養）</label><input id="eBlC" type="number" min="1" max="12" value="${escHtml(toolState.blCnt)}"></div>
                <div class="fst-t-field"><label>每人基本生活費（萬）</label><input id="eBlP" type="number" step="0.2" value="${escHtml(toolState.blPer)}"></div>
                <div class="fst-t-field"><label>免稅＋標扣＋指定特扣合計（萬）</label><input id="eBlS" type="number" step="2" value="${escHtml(toolState.blSum)}"></div>
                <div class="fst-t-field"><label>適用邊際稅率 (%)</label><input id="eBlR" type="number" step="1" value="${escHtml(toolState.blRate)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">差額 ＝ max(0, ${cnt} × ${per}萬 − ${sumDed}萬)</div>
                可額外多扣 <strong class="${cls}">${diff.toFixed(1)} 萬</strong>（全戶基本生活費總額 ${totalBasic.toFixed(1)} 萬）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>預估實省綜所稅</span><span class="fst-t-big ${cls}">${Math.round(taxSave * 10000).toLocaleString()} 元</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：多口之家（如扶養雙親或多位小孩）最容易觸發這筆「隱藏紅包」，報稅時系統會自動幫你比對並扣除。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys05Bl">↗ 前往 SYS_05 檢驗基本生活費</button></div>`;
            bindIn('eBlC', 'blCnt'); bindIn('eBlP', 'blPer'); bindIn('eBlS', 'blSum'); bindIn('eBlR', 'blRate');
            _gEl('eGoSys05Bl')?.addEventListener('click', () => openSys('5.綜合所得稅預估與試算系統.html', 'WIN_SYS_05'));
            return;
        }
        // 80. 閒置資金決策：提前還房貸 vs 投入 ETF（SYS_14 / SYS_07）
        if (curToolKey === 'edu_etfpay') {
            const cash = Math.max(10, parseFloat(toolState.epCash) || 100);
            const rL = Math.max(0.5, parseFloat(toolState.epLoanR) || 2.2) / 100;
            const rE = Math.max(0, parseFloat(toolState.epEtfR) || 7.0) / 100;
            const yrs = Math.max(1, Math.min(40, parseFloat(toolState.epYrs) || 15));
            const fvLoanSave = cash * Math.pow(1 + rL, yrs);
            const fvEtf = cash * Math.pow(1 + rE, yrs);
            const diff = fvEtf - fvLoanSave;
            const spread = (rE - rL) * 100;
            const cls = diff >= 0 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>手上有 100 萬閒錢該拿去還房貸還是買 ETF？本質是「<strong>確定無風險的稅後報酬（房貸利率）</strong>」對決「<strong>帶波動的長期複利（ETF 年化報酬）</strong>」。只要預期報酬比房貸利率高出 3% 以上且能抱超過 10 年，複利差距會極為可觀。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>待配置閒置資金（萬）</label><input id="eEpC" type="number" step="10" value="${escHtml(toolState.epCash)}"></div>
                <div class="fst-t-field"><label>房貸年利率 (%)</label><input id="eEpL" type="number" step="0.1" value="${escHtml(toolState.epLoanR)}"></div>
                <div class="fst-t-field"><label>ETF 預期年化報酬 (%)</label><input id="eEpE" type="number" step="0.5" value="${escHtml(toolState.epEtfR)}"></div>
                <div class="fst-t-field"><label>比較期間（年）</label><input id="eEpY" type="number" step="1" value="${escHtml(toolState.epYrs)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">淨利差 ＝ ${(rE*100).toFixed(1)}% − ${(rL*100).toFixed(1)}% ＝ ${spread >= 0 ? '+' : ''}${spread.toFixed(1)}% / 年</div>
                ${yrs} 年後：存 ETF <strong>${fvEtf.toFixed(1)} 萬</strong> vs 還房貸等值 <strong>${fvLoanSave.toFixed(1)} 萬</strong>
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>${yrs} 年後淨資產差距</span><span class="fst-t-big ${cls}">${diff >= 0 ? '存 ETF 多賺 +' : '還房貸較划算 '}${Math.abs(diff).toFixed(1)} 萬</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：若房貸利率低於 2.5% 且緊急預備金充足，不急著提前還本；但若房貸收支比已超過 40% 或心理壓力大，先降債買安心更有價值。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys14Ep">↗ 前往 SYS_14 房貸決策試算</button></div>`;
            bindIn('eEpC', 'epCash'); bindIn('eEpL', 'epLoanR'); bindIn('eEpE', 'epEtfR'); bindIn('eEpY', 'epYrs');
            _gEl('eGoSys14Ep')?.addEventListener('click', () => openSys('14.不動產與房貸現金流管理系統.html', 'WIN_SYS_14'));
            return;
        }
        // 81. 停滯性通膨／升息連動現金流壓測（SYS_17 v2.2）
        if (curToolKey === 'edu_stagflation') {
            const debt = Math.max(0, parseFloat(toolState.sfDebt) || 1000);
            const baseR = Math.max(0, parseFloat(toolState.sfRate) || 2.2);
            const hike = Math.max(0, parseFloat(toolState.sfHike) || 1.5);
            const exp = Math.max(10, parseFloat(toolState.sfExp) || 80);
            const extraInf = Math.max(0, parseFloat(toolState.sfInf) || 3.0);
            const passInc = Math.max(0, parseFloat(toolState.sfPass) || 65);
            const extraInt = debt * (hike / 100);
            const extraExp = exp * (extraInf / 100);
            const totalShock1Y = extraInt + extraExp;
            const shock3Y = extraInt * 3 + exp * (Math.pow(1 + extraInf / 100, 1) + Math.pow(1 + extraInf / 100, 2) + Math.pow(1 + extraInf / 100, 3) - 3);
            const newCov = (passInc / Math.max(1, exp + totalShock1Y)) * 100;
            const cls = newCov >= 100 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>一般股災只是帳面縮水，但 1970 年代式的<strong>「停滯性通膨（Stagflation）」</strong>是資產與負債的雙重夾殺：一邊是物價暴漲推升生活費，另一邊是央行被迫猛烈升息拉高房貸與質押利息，同時股債可能同步回檔！這正是 SYS_17 v2.2 內建的最高階壓力測試劇本。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>房貸＋質押總負債（萬）</label><input id="eSfD" type="number" step="100" value="${escHtml(toolState.sfDebt)}"></div>
                <div class="fst-t-field"><label>升息幅度（+%，預設 1.5）</label><input id="eSfH" type="number" step="0.25" value="${escHtml(toolState.sfHike)}"></div>
                <div class="fst-t-field"><label>原年生活費（萬）</label><input id="eSfE" type="number" step="5" value="${escHtml(toolState.sfExp)}"></div>
                <div class="fst-t-field"><label>額外通膨衝擊（+%，預設 3.0）</label><input id="eSfI" type="number" step="0.5" value="${escHtml(toolState.sfInf)}"></div>
                <div class="fst-t-field"><label>年被動／穩定收入（萬）</label><input id="eSfP" type="number" step="5" value="${escHtml(toolState.sfPass)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">首年雙殺衝擊 ＝ 新增利息 ${extraInt.toFixed(1)}萬 ＋ 通膨漲幅 ${extraExp.toFixed(1)}萬</div>
                每年多燒 <strong class="fst-t-neg">+${totalShock1Y.toFixed(1)} 萬</strong>（利率 ${baseR.toFixed(1)}% → ${(baseR + hike).toFixed(1)}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>壓測後被動收入覆蓋率</span><span class="fst-t-big ${cls}">${newCov.toFixed(1)}%</span></div>
                <div class="fst-t-row"><span>連續 3 年停滯性通膨累計多燒</span><strong class="fst-t-neg">${shock3Y.toFixed(1)} 萬（應提前備妥現金安全墊）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：對抗停滯性通膨的最佳防線不是純現金，而是「低槓桿＋18 個月以上預備金＋具定價權的市值型股票」。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys17Sf">↗ 前往 SYS_17 啟動停滯性通膨時光機</button></div>`;
            bindIn('eSfD', 'sfDebt'); bindIn('eSfH', 'sfHike'); bindIn('eSfE', 'sfExp'); bindIn('eSfI', 'sfInf'); bindIn('eSfP', 'sfPass');
            _gEl('eGoSys17Sf')?.addEventListener('click', () => openSys('17.全系統時光機模擬中心.html', 'WIN_SYS_17'));
            return;
        }
        // 82. 全市場 ETF 五維客觀雷達評分（SYS_14 / SYS_07）
        if (curToolKey === 'edu_etf5d') {
            const s1 = Math.max(0, Math.min(100, parseFloat(toolState.e5Ret) || 82));
            const s2 = Math.max(0, Math.min(100, parseFloat(toolState.e5Shp) || 78));
            const s3 = Math.max(0, Math.min(100, parseFloat(toolState.e5LowV) || 70));
            const s4 = Math.max(0, Math.min(100, parseFloat(toolState.e5Liq) || 90));
            const s5 = Math.max(0, Math.min(100, parseFloat(toolState.e5Fee) || 85));
            const score = s1 * 0.25 + s2 * 0.25 + s3 * 0.20 + s4 * 0.15 + s5 * 0.15;
            const tier = score >= 80 ? '🏆 S 級核心候選（五維均衡優秀）' : (score >= 65 ? '🟢 A 級穩健標的' : '🟡 需留意短板維度');
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>挑 ETF 最怕只看單一指標（例如只看殖利率卻買到內扣超高或規模過小的地雷）。全市場客觀評分會先按代號尾碼分賽道（原型股票、債券 <code>B/D</code>、主動式 <code>A</code>、槓反 <code>L/R</code>），再於同賽道內換算 <strong>5 大維度百分位（PR 0–100）</strong>加權評分。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>收益／總報酬 PR (25%)</label><input id="eE51" type="number" min="0" max="100" value="${escHtml(toolState.e5Ret)}"></div>
                <div class="fst-t-field"><label>風險調整夏普 PR (25%)</label><input id="eE52" type="number" min="0" max="100" value="${escHtml(toolState.e5Shp)}"></div>
                <div class="fst-t-field"><label>低波動／抗跌 PR (20%)</label><input id="eE53" type="number" min="0" max="100" value="${escHtml(toolState.e5LowV)}"></div>
                <div class="fst-t-field"><label>規模與流動性 PR (15%)</label><input id="eE54" type="number" min="0" max="100" value="${escHtml(toolState.e5Liq)}"></div>
                <div class="fst-t-field"><label>低內扣費用 PR (15%)</label><input id="eE55" type="number" min="0" max="100" value="${escHtml(toolState.e5Fee)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">五維加權 ＝ 0.25×${s1} + 0.25×${s2} + 0.20×${s3} + 0.15×${s4} + 0.15×${s5}</div>
                雷達綜合評分 ＝ <strong class="fst-t-pos">${score.toFixed(1)} 分</strong>（滿分 100）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>客觀綜合評級</span><span class="fst-t-big fst-t-pos" style="font-size:12px;">${tier}</span></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：一定要「同賽道比較」！拿美債 ETF 跟台股科技 ETF 直接比報酬沒有意義，但在各自賽道內比五維 PR 就能一眼看出王者。</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys07E5">↗ 前往 SYS_07 ETF 投組分析</button></div>`;
            bindIn('eE51', 'e5Ret'); bindIn('eE52', 'e5Shp'); bindIn('eE53', 'e5LowV'); bindIn('eE54', 'e5Liq'); bindIn('eE55', 'e5Fee');
            _gEl('eGoSys07E5')?.addEventListener('click', () => openSys('7.ETF 投資組合與單筆明細追蹤系統.html', 'WIN_SYS_07'));
            return;
        }
        // 83. 股債動態再平衡 ±5% 漂移門檻（SYS_12）
        if (curToolKey === 'edu_rebal') {
            const tgt = Math.max(10, Math.min(90, parseFloat(toolState.rbTgt) || 70));
            const eq = Math.max(0, parseFloat(toolState.rbEq) || 780);
            const bd = Math.max(0, parseFloat(toolState.rbBd) || 220);
            const band = Math.max(1, parseFloat(toolState.rbBand) || 5);
            const tot = Math.max(1, eq + bd);
            const curEqPct = (eq / tot) * 100;
            const drift = curEqPct - tgt;
            const triggered = Math.abs(drift) >= band;
            const sellAmt = eq - tot * (tgt / 100); // >0 賣股買債, <0 賣債買股
            // 若不賣股，純靠新資金投入弱勢資產回到目標比例所需金額
            const newCashNeeded = sellAmt > 0 ? (eq / (tgt / 100) - tot) : (bd / ((100 - tgt) / 100) - tot);
            const cls = triggered ? 'fst-t-neg' : 'fst-t-pos';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>再平衡（Rebalancing）是強迫自己「賣高買低」的自動化紀律。實務上最推薦<strong>「±5% 門檻法」</strong>：平常不管它以省稅費，只有當股票權重偏離目標超過 ±5% 時才出手調整；若正在累積期，更可以用<strong>「新資金只買低估端」</strong>來免賣股省交易稅！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>目標股票比例 (%)</label><input id="eRbT" type="number" step="5" value="${escHtml(toolState.rbTgt)}"></div>
                <div class="fst-t-field"><label>目前股票市值（萬）</label><input id="eRbE" type="number" step="20" value="${escHtml(toolState.rbEq)}"></div>
                <div class="fst-t-field"><label>目前債券／現金市值（萬）</label><input id="eRbB" type="number" step="20" value="${escHtml(toolState.rbBd)}"></div>
                <div class="fst-t-field"><label>漂移容忍門檻 (±%)</label><input id="eRbD" type="number" step="1" value="${escHtml(toolState.rbBand)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">目前股債比：${curEqPct.toFixed(1)}% / ${(100 - curEqPct).toFixed(1)}%（目標 ${tgt}% / ${100 - tgt}%）</div>
                偏離幅度 <strong class="${cls}">${drift >= 0 ? '+' : ''}${drift.toFixed(1)}%</strong>（門檻 ±${band}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>觸發狀態</span><span class="fst-t-big ${cls}" style="font-size:12px;">${triggered ? '⚡ 已觸發再平衡！' : '🟢 容忍區間內（免交易省稅費）'}</span></div>
                <div class="fst-t-row"><span>傳統賣高買低調整</span><strong>${sellAmt >= 0 ? `賣股 ${sellAmt.toFixed(1)} 萬 → 補買債／現金` : `賣債 ${Math.abs(sellAmt).toFixed(1)} 萬 → 逢低補買股`}</strong></div>
                <div class="fst-t-row"><span>免賣股方案（純新資金）</span><strong>新投入 ${Math.max(0, newCashNeeded).toFixed(1)} 萬至${sellAmt >= 0 ? '債／現金' : '股票'}端即可歸位</strong></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys12Rb">↗ 前往 SYS_12 資產配置調整</button></div>`;
            bindIn('eRbT', 'rbTgt'); bindIn('eRbE', 'rbEq'); bindIn('eRbB', 'rbBd'); bindIn('eRbD', 'rbBand');
            _gEl('eGoSys12Rb')?.addEventListener('click', () => openSys('12.資產配置比例調整與年化報酬試算.html', 'WIN_SYS_12'));
            return;
        }
        // 84. 淨資產成長歸因：主動儲蓄 vs 複利雪球（SYS_10 / SYS_04）
        if (curToolKey === 'edu_nwattr') {
            const s = Math.max(1, parseFloat(toolState.nwStart) || 800);
            const e = Math.max(0, parseFloat(toolState.nwEnd) || 1020);
            const save = parseFloat(toolState.nwSave) || 85;
            const delta = e - s;
            const invGain = delta - save;
            const growPct = (delta / s) * 100;
            const invShare = delta > 0 ? (invGain / delta) * 100 : 0;
            const stage = invGain > save ? '🚀 複利主導期（已跨過財富交叉點，錢滾錢快過存錢！）' : (invGain > 0 ? '⚡ 雙引擎加速期（儲蓄與複利並進）' : '🛡️ 勞力累積／逆風扛壓期（靠儲蓄穩住底盤）');
            const cls = invGain >= 0 ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>年度淨資產增加了 220 萬，到底有多少是你辛苦省下來存的、多少是資產自己幫你賺的？把增量拆成<strong>「主動儲蓄貢獻 ＋ 投資複利貢獻」</strong>，當投資貢獻正式超越主動儲蓄的那一年，你就跨過了傳說中的<strong>財富雪球交叉點</strong>！</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>年初淨資產（萬）</label><input id="eNwS" type="number" step="50" value="${escHtml(toolState.nwStart)}"></div>
                <div class="fst-t-field"><label>年底淨資產（萬）</label><input id="eNwE" type="number" step="50" value="${escHtml(toolState.nwEnd)}"></div>
                <div class="fst-t-field"><label>全年度主動儲蓄含還本（萬）</label><input id="eNwV" type="number" step="5" value="${escHtml(toolState.nwSave)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">淨資產年增量 ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}萬 ＝ 儲蓄 ${save.toFixed(1)}萬 ＋ 投資複利 ${invGain >= 0 ? '+' : ''}${invGain.toFixed(1)}萬</div>
                年度淨資產成長率 <strong>${growPct >= 0 ? '+' : ''}${growPct.toFixed(1)}%</strong>（投資貢獻佔比 ${invShare.toFixed(0)}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>投資複利貢獻金額</span><span class="fst-t-big ${cls}">${invGain >= 0 ? '+' : ''}${invGain.toFixed(1)} 萬</span></div>
                <div class="fst-t-row"><span>財富階段判定</span><strong style="font-size:11.5px;">${stage}</strong></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys10Nw">↗ 前往 SYS_10 年度資產明細</button></div>`;
            bindIn('eNwS', 'nwStart'); bindIn('eNwE', 'nwEnd'); bindIn('eNwV', 'nwSave');
            _gEl('eGoSys10Nw')?.addEventListener('click', () => openSys('10.年度資產明細整合試算系統.html', 'WIN_SYS_10'));
            return;
        }
        // 85. 股票質押借低買高乘數與雙殺臨界（SYS_09）
        if (curToolKey === 'edu_plgloop') {
            const cap = Math.max(10, parseFloat(toolState.plCap) || 200);
            const ltv = Math.max(5, Math.min(60, parseFloat(toolState.plLtv) || 50)) / 100;
            const rA = parseFloat(toolState.plRet) || 7.5;
            const rD = parseFloat(toolState.plDebtR) || 2.5;
            const loan = cap * ltv;
            const totalPos = cap + loan;
            const lev = totalPos / cap;
            const effRet = rA + (lev - 1) * (rA - rD);
            const initMaint = (totalPos / loan) * 100; // 若連買進部位一併補進擔保品
            const singleMaint = (cap / loan) * 100;    // 僅原部位當擔保品
            const dropTo130Single = Math.max(0, (1 - (1.30 * loan) / cap) * 100);
            const dropTo130Merged = Math.max(0, (1 - (1.30 * loan) / totalPos) * 100);
            const cls = effRet > rA ? 'fst-t-pos' : 'fst-t-neg';
            body.innerHTML = `<div class="fst-edu-intro"><strong>理解：</strong>把股票質押借出來的錢再買進同類標的，槓桿公式為 <strong>實質報酬 ＝ 標的報酬 ＋ (槓桿倍數 − 1) × (標的報酬 − 借款利率)</strong>。多頭時正利差會放大獲利，但空頭時跌勢也會同步放大，一定要先算清楚<strong>「跌幾 % 會破 130% 追繳線」</strong>。</div>
            <div class="fst-t-grid2">
                <div class="fst-t-field"><label>自有股票本金（萬）</label><input id="ePlC" type="number" step="20" value="${escHtml(toolState.plCap)}"></div>
                <div class="fst-t-field"><label>質押借出成數 (% ，上限60)</label><input id="ePlL" type="number" min="5" max="60" step="5" value="${escHtml(toolState.plLtv)}"></div>
                <div class="fst-t-field"><label>標的預期年化／殖利率 (%)</label><input id="ePlR" type="number" step="0.5" value="${escHtml(toolState.plRet)}"></div>
                <div class="fst-t-field"><label>質押借款年利率 (%)</label><input id="ePlD" type="number" step="0.1" value="${escHtml(toolState.plDebtR)}"></div>
            </div>
            <div class="fst-edu-formula">
                <div class="f-title">實質槓桿 ${lev.toFixed(2)} 倍（總部位 ${totalPos.toFixed(0)}萬 ／ 借款 ${loan.toFixed(0)}萬）</div>
                槓桿後淨報酬 ＝ <strong class="${cls}">${effRet.toFixed(2)}%</strong>（正利差 ${(rA - rD) >= 0 ? '+' : ''}${(rA - rD).toFixed(1)}%）
            </div>
            <div class="fst-t-card">
                <div class="fst-t-row"><span>僅原股質押維持率 / 追繳跌幅</span><strong>${singleMaint.toFixed(0)}%（跌 <span class="fst-t-neg">${dropTo130Single.toFixed(1)}%</span> 破 130%）</strong></div>
                <div class="fst-t-row"><span>新買股併入擔保維持率 / 跌幅</span><strong class="fst-t-pos">${initMaint.toFixed(0)}%（跌 ${dropTo130Merged.toFixed(1)}% 才破 130%）</strong></div>
                <div class="fst-t-row" style="color:var(--fst-sub);font-size:10.5px;"><span>💡 重點：實務老手會把質押成數控制在 35%–45% 以內，並把再投入買到的股票也補進擔保品，讓整戶抗跌空間拉大到 50% 以上！</span></div>
            </div>
            <div class="fst-edu-go-row"><button type="button" class="fst-edu-go-btn" id="eGoSys09Pl">↗ 前往 SYS_09 股票質押動態管理</button></div>`;
            bindIn('ePlC', 'plCap'); bindIn('ePlL', 'plLtv'); bindIn('ePlR', 'plRet'); bindIn('ePlD', 'plDebtR');
            _gEl('eGoSys09Pl')?.addEventListener('click', () => openSys('9.股票質押試算與動態管理系統.html', 'WIN_SYS_09'));
            return;
        }
    }

    
    function renderToolBody() {
        _renderTargetMode = 'tool';
        _renderToolBodyInner();
        if (!_isLiveTypingPatch) {
            const realBody = document.getElementById('fsTodoToolBody');
            applyCommaFormattingIn(realBody);
        }
    }

    function ensureEduSplitDom() {
        const wrap = document.getElementById('fsWingEduWrap');
        const eduBody = document.getElementById('fsWingEduBody');
        if (!wrap || !eduBody) return null;
        let split = document.getElementById('fsWingEduSplit');
        if (!split) {
            split = document.createElement('div');
            split.id = 'fsWingEduSplit';
            split.className = 'fst-edu-split';
            const sidebar = document.createElement('aside');
            sidebar.id = 'fsWingEduSidebar';
            sidebar.className = 'fst-edu-sidebar';
            eduBody.parentNode.insertBefore(split, eduBody);
            split.appendChild(sidebar);
            split.appendChild(eduBody);
        }
        return {
            split,
            sidebar: document.getElementById('fsWingEduSidebar'),
            body: eduBody
        };
    }

    function _renderEduCardHtml(item) {
        const pinned = eduPins.includes(item.id);
        const lm = EDU_LVL_META[item.lvl] || EDU_LVL_META.basic;
        return `<div class="fst-edu-lib-card card-lvl-${item.lvl || 'basic'} ${activeEdu===item.id ? 'is-active' : ''}" data-openedu="${item.id}">
            <div class="fst-edu-lib-top">
                <span>${item.label}</span>
                <span style="display:inline-flex;align-items:center;gap:3px;flex-shrink:0;">
                    <span class="fst-lvl-badge ${lm.cls}">${lm.short}</span>
                    <button type="button" class="fst-edu-star-btn ${pinned ? 'is-pinned' : ''}" data-pinedu="${item.id}" title="${pinned ? '取消釘選' : '加入 ⭐ 常用釘選'}">${pinned ? '⭐' : '☆'}</button>
                </span>
            </div>
            <div style="display:flex;align-items:center;gap:4px;"><span class="fst-edu-lib-sys">${item.sys}</span></div>
            <div class="fst-edu-lib-desc">${item.desc}</div>
        </div>`;
    }

    function renderEduLvlBar() {
        const grp = document.getElementById('fsWingEduLvlGroup');
        if (!grp) return;
        const cAll = EDU_CATALOG.length;
        const cBasic = EDU_CATALOG.filter(x => x.lvl === 'basic').length;
        const cMid = EDU_CATALOG.filter(x => x.lvl === 'mid').length;
        const cAdv = EDU_CATALOG.filter(x => x.lvl === 'adv').length;
        const cMaster = EDU_CATALOG.filter(x => x.lvl === 'master').length;
        const filteredCnt = getFilteredEduList(activeEduCat, '', activeEduLvl).length;
        const isLib = (eduViewMode === 'library');

        grp.innerHTML =
            `<button type="button" class="fst-mini-chip ${activeEduLvl==='all' ? 'is-active' : ''}" data-eplvl="all">全部 (${cAll})</button>` +
            `<button type="button" class="fst-lvl-btn fst-lvl-basic ${activeEduLvl==='basic' ? 'is-active' : ''}" data-eplvl="basic">基礎 (${cBasic})</button>` +
            `<button type="button" class="fst-lvl-btn fst-lvl-mid ${activeEduLvl==='mid' ? 'is-active' : ''}" data-eplvl="mid">進階 (${cMid})</button>` +
            `<button type="button" class="fst-lvl-btn fst-lvl-adv ${activeEduLvl==='adv' ? 'is-active' : ''}" data-eplvl="adv">高階 (${cAdv})</button>` +
            `<button type="button" class="fst-lvl-btn fst-lvl-master ${activeEduLvl==='master' ? 'is-active' : ''}" data-eplvl="master">大師 (${cMaster})</button>` +
            `<span class="fst-edu-right-ctrls">` +
            (isLib ? '' : `<button type="button" class="fst-mini-chip fst-edu-toggle-btn ${eduDrawerExpanded ? 'is-active' : ''}" id="fsEduToggleDrawerBtn" title="僅由本按鈕控制清單顯示與收合">${eduDrawerExpanded ? '◀ 收合清單' : `▶ 展開清單 (${filteredCnt})`}</button>`) +
            `<button type="button" class="fst-mini-chip ${isLib ? 'is-active' : ''}" id="fsEduDirToggleBtn" title="切換 3 欄完整總目錄卡片牆 / 雙欄試算">${isLib ? '🧮 回到試算' : '📚 總目錄'}</button>` +
            `</span>`;

        // 在試算模式切四階時【絕不跳回總目錄遮蔽右側試算】；在總目錄模式則篩選 3 欄卡片牆
        grp.querySelectorAll('[data-eplvl]').forEach(b => b.addEventListener('click', () => {
            activeEduLvl = b.dataset.eplvl;
            renderEduBody();
        }));
        document.getElementById('fsEduToggleDrawerBtn')?.addEventListener('click', () => {
            eduDrawerExpanded = !eduDrawerExpanded;
            renderEduBody();
        });
        document.getElementById('fsEduDirToggleBtn')?.addEventListener('click', () => {
            eduViewMode = (eduViewMode === 'library') ? 'lesson' : 'library';
            renderEduBody();
            updateLeftToolHighlights();
        });
    }

    function renderEduPillsBar() {
        renderEduLvlBar();
        const bar = document.getElementById('fsWingEduPills');
        if (!bar) return;
        const cats = ['all', 'fav', 'invest', 'quant', 'retire', 'life'];
        const showList = getFilteredEduList(activeEduCat, '', activeEduLvl);
        const curIdx = showList.findIndex(x => x.id === activeEdu);
        const totalCnt = showList.length;
        const prevItem = totalCnt > 1 ? showList[(curIdx <= 0 ? totalCnt - 1 : curIdx - 1)] : null;
        const nextItem = totalCnt > 1 ? showList[(curIdx < 0 || curIdx >= totalCnt - 1 ? 0 : curIdx + 1)] : null;

        const catHtml = cats.map(c => {
            const cnt = getFilteredEduList(c, '', activeEduLvl).length;
            return `<button type="button" class="fst-mini-chip ${activeEduCat===c ? 'is-active' : ''}" data-epcat="${c}">${EDU_CAT_LABELS[c]} (${cnt})</button>`;
        }).join('');

        const navHtml = (eduViewMode === 'library') ? '' : `<span class="fst-edu-inline-nav">
            <button type="button" class="fst-mini-chip" id="fsEduPrevBtn" ${prevItem ? '' : 'disabled'} title="${prevItem ? escHtml(prevItem.label) : ''}">←</button>
            <span class="fst-edu-nav-pos">${curIdx >= 0 ? `${curIdx + 1}/${totalCnt}` : `共${totalCnt}`}</span>
            <button type="button" class="fst-mini-chip" id="fsEduNextBtn" ${nextItem ? '' : 'disabled'} title="${nextItem ? escHtml(nextItem.label) : ''}">→</button>
        </span>`;

        bar.innerHTML = catHtml + navHtml;

        bar.querySelectorAll('[data-epcat]').forEach(b => b.addEventListener('click', () => {
            activeEduCat = b.dataset.epcat;
            renderEduBody();
            updateLeftToolHighlights();
        }));
        document.getElementById('fsEduPrevBtn')?.addEventListener('click', () => {
            if (!prevItem) return;
            activeEdu = prevItem.id;
            eduViewMode = 'lesson';
            renderEduBody();
        });
        document.getElementById('fsEduNextBtn')?.addEventListener('click', () => {
            if (!nextItem) return;
            activeEdu = nextItem.id;
            eduViewMode = 'lesson';
            renderEduBody();
        });
    }

    function renderEduSidebar() {
        const dom = ensureEduSplitDom();
        if (!dom || !dom.sidebar) return;
        const sidebar = dom.sidebar;
        const showSide = (eduViewMode !== 'library') && eduDrawerExpanded;
        sidebar.classList.toggle('is-collapsed', !showSide);
        if (!showSide) return;

        const prevScrollTop = sidebar.scrollTop;
        const list = getFilteredEduList(activeEduCat, '', activeEduLvl);
        if (!list.length) {
            sidebar.innerHTML = `<div class="fst-edu-side-empty">此分類與階層目前無項目，請切換「全部」。</div>`;
            return;
        }

        const renderSideItem = (item) => {
            const lm = EDU_LVL_META[item.lvl] || EDU_LVL_META.basic;
            const pinned = eduPins.includes(item.id);
            const active = activeEdu === item.id;
            return `<div class="fst-edu-side-item ${lm.cls} ${active ? 'is-active' : ''}" data-eplesson="${item.id}" title="${escHtml(item.title)}">
                <div class="fst-edu-side-top">
                    <span class="fst-edu-side-lbl">${item.label}</span>
                    <button type="button" class="fst-edu-star-btn ${pinned ? 'is-pinned' : ''}" data-pinedu="${item.id}" title="${pinned ? '取消釘選' : '加入 ⭐ 常用'}">${pinned ? '⭐' : '☆'}</button>
                </div>
                <div class="fst-edu-side-meta">
                    <span class="fst-edu-side-sys">${escHtml(item.sys)}</span>
                    <span class="fst-lvl-badge ${lm.cls}">${lm.short}</span>
                </div>
            </div>`;
        };

        if (activeEduLvl === 'all') {
            sidebar.innerHTML = ['basic', 'mid', 'adv', 'master'].map(lv => {
                const sub = list.filter(x => x.lvl === lv);
                if (!sub.length) return '';
                const lm = EDU_LVL_META[lv];
                return `<div class="fst-edu-side-sec"><span class="fst-lvl-badge ${lm.cls}">${lm.text} (${sub.length})</span></div>` +
                    `<div class="fst-edu-side-list">${sub.map(renderSideItem).join('')}</div>`;
            }).join('');
        } else {
            sidebar.innerHTML = `<div class="fst-edu-side-list">${list.map(renderSideItem).join('')}</div>`;
        }

        sidebar.scrollTop = prevScrollTop;

        sidebar.querySelectorAll('[data-pinedu]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = btn.dataset.pinedu;
                if (eduPins.includes(id)) eduPins = eduPins.filter(x => x !== id);
                else eduPins.push(id);
                saveEduPins();
                renderEduBody();
            });
        });
        // 點選算式時【絕對保持清單展開】，只切換右側試算內容！
        sidebar.querySelectorAll('[data-eplesson]').forEach(card => {
            card.addEventListener('click', () => {
                activeEdu = card.dataset.eplesson;
                eduViewMode = 'lesson';
                renderEduBody();
            });
        });
    }

    function renderEduLibrary() {
        const dom = ensureEduSplitDom();
        if (dom && dom.sidebar) dom.sidebar.classList.add('is-collapsed');
        const eduBody = document.getElementById('fsWingEduBody');
        const titleEl = document.getElementById('fsWingEduTitle');
        if (!eduBody) return;
        const list = getFilteredEduList(activeEduCat, '', activeEduLvl);
        if (titleEl) {
            const lvlSuffix = activeEduLvl !== 'all' && EDU_LVL_META[activeEduLvl] ? `・${EDU_LVL_META[activeEduLvl].text}` : '';
            titleEl.textContent = `📚 公式與觀念圖書館（${EDU_CAT_LABELS[activeEduCat] || '全部'}${lvlSuffix}・${list.length} / ${EDU_CATALOG.length} 項）`;
        }
        const pinBtn = document.getElementById('fsWingEduPinBtn');
        const resetBtn = document.getElementById('fsWingEduResetBtn');
        if (pinBtn) pinBtn.style.display = 'none';
        if (resetBtn) resetBtn.style.display = 'none';

        if (!list.length) {
            eduBody.innerHTML = `<div class="fst-t-card" style="text-align:center;padding:18px;color:var(--fst-sub);">此分類與階層目前無項目，請切換「全部」。</div>`;
            return;
        }

        if (activeEduLvl === 'all') {
            const sections = ['basic', 'mid', 'adv', 'master'].map(lv => {
                const sub = list.filter(x => x.lvl === lv);
                if (!sub.length) return '';
                const lm = EDU_LVL_META[lv];
                return `<div class="fst-edu-sec-head">
                    <span class="fst-lvl-badge ${lm.cls}" style="font-size:10.5px;padding:2px 9px;">${lm.text}（${sub.length}）</span>
                </div>
                <div class="fst-edu-lib-grid">${sub.map(_renderEduCardHtml).join('')}</div>`;
            }).join('');
            eduBody.innerHTML = sections;
        } else {
            eduBody.innerHTML = `<div class="fst-edu-lib-grid">${list.map(_renderEduCardHtml).join('')}</div>`;
        }

        eduBody.querySelectorAll('[data-pinedu]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = btn.dataset.pinedu;
                if (eduPins.includes(id)) eduPins = eduPins.filter(x => x !== id);
                else eduPins.push(id);
                saveEduPins();
                renderEduBody();
            });
        });
        eduBody.querySelectorAll('[data-openedu]').forEach(card => {
            card.addEventListener('click', () => {
                activeEdu = card.dataset.openedu;
                eduViewMode = 'lesson';
                renderEduBody();
                updateLeftToolHighlights();
            });
        });
    }

    function appendCopySummaryBtn(eduBody) {
        if (!eduBody) return;
        let goRow = eduBody.querySelector('.fst-edu-go-row');
        if (!goRow) {
            goRow = document.createElement('div');
            goRow.className = 'fst-edu-go-row';
            eduBody.appendChild(goRow);
        }
        if (goRow.querySelector('.fst-edu-copy-btn')) return;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'fst-edu-go-btn fst-edu-copy-btn';
        copyBtn.textContent = '📋 複製算式摘要';
        copyBtn.addEventListener('click', async () => {
            const meta = EDU_MAP[activeEdu];
            const lines = [meta ? `【${meta.title}】` : '【財務算式摘要】'];
            const intro = eduBody.querySelector('.fst-edu-intro');
            if (intro) lines.push(intro.innerText.trim());
            eduBody.querySelectorAll('.fst-edu-formula').forEach(el => lines.push(el.innerText.replace(/\n+/g, '\n').trim()));
            eduBody.querySelectorAll('.fst-t-card .fst-t-row').forEach(r => {
                const txt = r.innerText.replace(/\s+/g, ' ').trim();
                if (txt && !txt.startsWith('💡')) lines.push('• ' + txt);
            });
            const summary = lines.join('\n');
            try {
                await navigator.clipboard.writeText(summary);
                copyBtn.textContent = '✓ 已複製摘要';
                setTimeout(() => { copyBtn.textContent = '📋 複製算式摘要'; }, 1500);
            } catch (_) {
                alert(summary);
            }
        });
        goRow.insertBefore(copyBtn, goRow.firstChild);
    }

    function renderEduBody() {
        renderEduPillsBar();
        if (eduViewMode === 'library') {
            renderEduLibrary();
            return;
        }
        if (!activeEdu || !EDU_MAP[activeEdu]) {
            const firstList = getFilteredEduList(activeEduCat, '', activeEduLvl);
            activeEdu = (firstList[0] || EDU_CATALOG[0]).id;
        }
        renderEduSidebar();

        const meta = EDU_MAP[activeEdu];
        const titleEl = document.getElementById('fsWingEduTitle');
        if (titleEl) {
            if (meta) {
                const lm = EDU_LVL_META[meta.lvl] || EDU_LVL_META.basic;
                titleEl.innerHTML = `📚 公式與觀念圖書館 <span class="fst-edu-title-sep">｜</span> ${escHtml(meta.title)} <span class="fst-lvl-badge ${lm.cls}" style="margin-left:4px;">${lm.text}</span>`;
            } else {
                titleEl.textContent = '📚 公式與觀念圖書館';
            }
        }
        const pinBtn = document.getElementById('fsWingEduPinBtn');
        const resetBtn = document.getElementById('fsWingEduResetBtn');
        if (pinBtn) {
            const pinned = eduPins.includes(activeEdu);
            pinBtn.style.display = '';
            pinBtn.textContent = pinned ? '⭐ 已釘選' : '☆ 釘選';
            pinBtn.classList.toggle('is-active', pinned);
        }
        if (resetBtn) resetBtn.style.display = '';

        _renderTargetMode = 'edu';
        _renderToolBodyInner();
        _renderTargetMode = 'tool';
        if (!_isLiveTypingPatch) {
            const eduBody = document.getElementById('fsWingEduBody');
            arrangeEduTwoColumn(eduBody);
            appendCopySummaryBtn(eduBody);
            applyCommaFormattingIn(eduBody);
        }
    }

/* ================= 11. 初始化與事件綁定 ================= */
    function init() {
        loadState();
        populateWeatherCities();
        applyThemeAndSize();

        const pill = document.getElementById('fsTodoPill');
        const dragBar = document.getElementById('fsTodoDragBar');
        bindDrag(pill, 'pill');
        bindDrag(dragBar, 'card');

        bindResizeHandle(document.getElementById('fsCalResizeL'), 'l');
        bindResizeHandle(document.getElementById('fsCalResizeR'), 'r');
        bindResizeHandle(document.getElementById('fsCalResizeT'), 't');
        bindResizeHandle(document.getElementById('fsCalResizeTL'), 'lt');
        bindResizeHandle(document.getElementById('fsCardResizeTL'), 'card_tl');

        document.getElementById('fsTodoBtnMin')?.addEventListener('click', () => setOpen(false));
        document.getElementById('fsTodoBtnStyle')?.addEventListener('click', () => {
            document.getElementById('fsTodoSettings')?.classList.toggle('is-open');
        });
        document.getElementById('fsTodoBtnCalc')?.addEventListener('click', () => openToolPanel('calc'));
        document.getElementById('fsTodoBtnSync')?.addEventListener('click', async () => {
            sys04CacheRaw = null; sys04AsyncCache = null;
            if (window.HeroTickerEngine && typeof window.HeroTickerEngine.syncGoogleCalendar === 'function') {
                await window.HeroTickerEngine.syncGoogleCalendar(true);
            }
            if (state.wingOpen && state.wingMode === 'schedule') {
                await fetchGcalMonthIfNeeded(state.calYm, true);
            }
            ensureWeatherLoaded(true);
            renderAll();
        });

        // 左欄：點大日期切回今天
        document.getElementById('fsTodoDateBox')?.addEventListener('click', () => {
            state.selectedDate = todayStr();
            state.calYm = ymOfDate(state.selectedDate);
            state.cfShowFullMonth = false;
            state.divShowFullMonth = false;
            saveState();
            renderAll();
        });

        // 天氣城市切換與定位
        document.getElementById('fsWeatherCitySel')?.addEventListener('change', (e) => {
            state.weatherCity = e.target.value;
            saveState();
            ensureWeatherLoaded(true);
        });
        document.getElementById('fsWeatherGeoBtn')?.addEventListener('click', () => {
            if (!navigator.geolocation) { alert('此瀏覽器不支援定位功能'); return; }
            navigator.geolocation.getCurrentPosition((pos) => {
                state.weatherCustom = { name: '目前位置', lat: pos.coords.latitude, lon: pos.coords.longitude };
                state.weatherCity = '__geo__';
                saveState();
                populateWeatherCities();
                ensureWeatherLoaded(true);
            }, () => alert('無法取得定位權限，可直接使用下拉選單選擇縣市。'), { timeout: 8000 });
        });

        // 右欄可收合 8 合 1 工具抽屜綁定
        renderToolSwitcher();
        updateToolHandleMeta();
        document.getElementById('fsTodoToolHandle')?.addEventListener('click', toggleToolDrawer);
        // 左欄 12 顆初學者白話公式小教室綁定 ＋ 自適應捲動淡出提示
        const learnWrap = document.getElementById('fsTodoLearnWrap');
        const learnDock = document.getElementById('fsTodoLearnDock');
        const syncLearnFade = () => {
            if (!learnWrap || !learnDock) return;
            const hasMore = (learnDock.scrollHeight - learnDock.clientHeight - learnDock.scrollTop) > 4;
            learnWrap.classList.toggle('has-overflow-bottom', hasMore);
        };
        learnDock?.addEventListener('scroll', syncLearnFade, { passive: true });
        window.addEventListener('resize', syncLearnFade);
        if (typeof ResizeObserver !== 'undefined' && learnDock) {
            new ResizeObserver(syncLearnFade).observe(learnDock);
        }
        setTimeout(syncLearnFade, 200);
        document.querySelectorAll('#fsTodoLearnDock .fst-learn-btn[data-educat]').forEach(btn => {
            btn.addEventListener('click', () => openEduCategory(btn.dataset.educat));
        });
        document.getElementById('fsTodoOpenEtfBtn')?.addEventListener('click', () => {
            openEtfBoard();
        });
        document.getElementById('fsWingEduSearch')?.addEventListener('input', (e) => {
            eduSearchQuery = e.target.value || '';
            if (eduSearchQuery.trim()) eduViewMode = 'lesson';
            renderEduBody();
        });
        document.getElementById('fsWingEduLibBtn')?.addEventListener('click', () => {
            eduViewMode = (eduViewMode === 'library') ? 'lesson' : 'library';
            renderEduBody();
        });
        document.getElementById('fsWingEduPinBtn')?.addEventListener('click', () => {
            if (!activeEdu) return;
            if (eduPins.includes(activeEdu)) eduPins = eduPins.filter(x => x !== activeEdu);
            else eduPins.push(activeEdu);
            saveEduPins();
            renderEduBody();
        });
        document.getElementById('fsWingEduResetBtn')?.addEventListener('click', () => {
            Object.keys(DEFAULT_TOOL_STATE).forEach(k => {
                if (k === 'timerRunning' || k === 'timerInterval' || k === 'timerRemainSec' || k === 'alarmEnabled' || k === 'alarmTime') return;
                toolState[k] = typeof DEFAULT_TOOL_STATE[k] === 'object'
                    ? JSON.parse(JSON.stringify(DEFAULT_TOOL_STATE[k]))
                    : DEFAULT_TOOL_STATE[k];
            });
            renderEduBody();
        });
        // 計算機鍵盤輸入支援
        window.addEventListener('keydown', (e) => {
            if (!state.open || activeTool !== 'calc') return;
            const tag = (e.target && e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            if (/^[0-9.+\-*/]$/.test(e.key)) { e.preventDefault(); handleCalcInput(e.key); }
            else if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); handleCalcInput('='); }
            else if (e.key === 'Backspace') { e.preventDefault(); handleCalcInput('BS'); }
            else if (e.key === 'Escape') { e.preventDefault(); handleCalcInput('C'); }
        });

        // 左欄月曆展開切換鍵
        document.getElementById('fsTodoBtnToggleWing')?.addEventListener('click', () => {
            const targetMode = state.tab === 'cashflow' ? 'cashflow' : (state.tab === 'dividend' ? 'dividend' : 'schedule');
            setWingOpen(!state.wingOpen, targetMode);
        });
        document.getElementById('fsTodoBtnCloseWing')?.addEventListener('click', () => setWingOpen(false));

        // 獨立開啟 Google 日曆月檢視小視窗
        document.getElementById('fsTodoBtnOpenGcalWin')?.addEventListener('click', () => {
            const y = state.calYm.slice(0, 4);
            const m = parseInt(state.calYm.slice(5, 7), 10) || (new Date().getMonth() + 1);
            const url = `https://calendar.google.com/calendar/u/0/r/month/${y}/${m}/1`;
            window.open(url, 'FlowSystemGcalPopup', 'width=980,height=740,noopener,noreferrer');
        });

        // 月曆／算式側翼模式切換
        document.querySelectorAll('#fsTodoCalWing [data-wmode]').forEach(btn => {
            btn.addEventListener('click', () => {
                state.wingMode = btn.dataset.wmode;
                if (state.wingMode === 'edu') {
                    if (!activeEdu) activeEdu = 'edu_pledge';
                    saveState();
                    renderCalWing();
                    return;
                }
                if (state.wingMode === 'etf') {
                    saveState();
                    renderCalWing();
                    return;
                }
                if (state.wingMode === 'cashflow') state.tab = 'cashflow';
                else if (state.wingMode === 'dividend') state.tab = 'dividend';
                else if (state.tab === 'cashflow' || state.tab === 'dividend') state.tab = 'all';
                saveState();
                renderAll();
                if (state.wingMode === 'schedule') fetchGcalMonthIfNeeded(state.calYm, false);
            });
        });
        document.getElementById('fsWingOpenCalcBtn')?.addEventListener('click', () => {
            openToolPanel('calc');
        });

        // 一鍵尺寸切換
        document.querySelectorAll('#fsTodoCalWing .fst-size-btn').forEach(btn => {
            btn.addEventListener('click', () => applySizePreset(btn.dataset.preset));
        });

        // 月份導覽
        const shiftMonth = (delta) => {
            const y = parseInt(state.calYm.slice(0, 4), 10);
            const m = parseInt(state.calYm.slice(5, 7), 10);
            const dt = new Date(y, m - 1 + delta, 1);
            state.calYm = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`;
            saveState();
            renderAll();
            if (state.wingMode === 'schedule') fetchGcalMonthIfNeeded(state.calYm, false);
        };
        document.getElementById('fsWingPrevM')?.addEventListener('click', () => shiftMonth(-1));
        document.getElementById('fsWingNextM')?.addEventListener('click', () => shiftMonth(1));
        document.getElementById('fsWingYmSelect')?.addEventListener('change', (e) => {
            state.calYm = e.target.value;
            saveState();
            renderAll();
            if (state.wingMode === 'schedule') fetchGcalMonthIfNeeded(state.calYm, false);
        });
        document.getElementById('fsWingTodayBtn')?.addEventListener('click', () => {
            state.selectedDate = todayStr();
            state.calYm = ymOfDate(state.selectedDate);
            saveState();
            renderAll();
        });

        // 右側分頁與筆數上限
        document.querySelectorAll('#fsTodoCard [data-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                closeToolPanel();
                state.tab = btn.dataset.tab;
                if (state.wingMode !== 'edu') {
                    if (state.tab === 'cashflow') state.wingMode = 'cashflow';
                    else if (state.tab === 'dividend') state.wingMode = 'dividend';
                    else state.wingMode = 'schedule';
                }
                saveState();
                renderAll();
            });
        });
        document.getElementById('fsTodoLimitSelect')?.addEventListener('change', (e) => {
            state.limit = parseInt(e.target.value, 10) || 0;
            saveState();
            renderList();
        });

        // 新增 / 編輯表單事件
        document.getElementById('fsTodoBtnAdd')?.addEventListener('click', () => openForm(null));
        document.getElementById('fsTodoBtnCancel')?.addEventListener('click', closeForm);
        document.getElementById('fsTodoBtnSave')?.addEventListener('click', saveForm);
        document.getElementById('fsTodoBtnFormDel')?.addEventListener('click', async () => {
            if (editingGcal) {
                await deleteGcalEvent(editingGcal);
            } else if (editingId) {
                state.todos = state.todos.filter(x => x.id !== editingId);
                saveState();
                closeForm();
                renderAll();
            }
        });
        document.getElementById('fsTodoInpTime')?.addEventListener('change', (e) => {
            const endEl = document.getElementById('fsTodoInpEndTime');
            if (e.target.value && endEl && !endEl.value) {
                endEl.value = addHoursToHHMM(e.target.value, 1);
            }
        });
        document.querySelectorAll('#fsTodoHlPicker .fst-hl-dot').forEach(b => {
            b.addEventListener('click', () => setFormHl(b.dataset.hl));
        });

        // 外觀設定事件
        document.querySelectorAll('#fsTodoBgSwatches .fst-swatch').forEach(sw => {
            sw.addEventListener('click', () => {
                state.bgColor = sw.dataset.bg;
                state.borderColor = sw.dataset.border;
                saveState();
                applyThemeAndSize();
            });
        });
        document.getElementById('fsTodoBgColor')?.addEventListener('input', (e) => {
            state.bgColor = e.target.value; saveState(); applyThemeAndSize();
        });
        document.getElementById('fsTodoBorderColor')?.addEventListener('input', (e) => {
            state.borderColor = e.target.value; saveState(); applyThemeAndSize();
        });
        document.getElementById('fsTodoAlphaRange')?.addEventListener('input', (e) => {
            state.alpha = parseInt(e.target.value, 10) || 88; saveState(); applyThemeAndSize();
        });
        document.querySelectorAll('#fsTodoSettings [data-ink]').forEach(btn => {
            btn.addEventListener('click', () => { state.ink = btn.dataset.ink; saveState(); applyThemeAndSize(); });
        });

        // 監聽跨分頁資料更新與金額遮罩變更
        window.addEventListener('storage', (e) => {
            if (e.key === SYS04_KEY) { sys04CacheRaw = null; sys04AsyncCache = null; if (state.open) renderAll(); }
            else if (e.key === GCAL_CACHE_KEY || e.key === SYS07_KEY) { renderAll(); }
        });
        try {
            const bc = new BroadcastChannel(SYNC_CHANNEL);
            bc.onmessage = () => { sys04CacheRaw = null; sys04AsyncCache = null; if (state.open) renderAll(); };
        } catch (_) {}

        let _vpRelayoutTimer = 0;
        const handleViewportRelayout = () => {
            applyThemeAndSize();
            applyPositions(true);
            clearTimeout(_vpRelayoutTimer);
            // iPadOS / iOS 旋轉動畫結束後再補對齊一次，避免直橫向轉換中途量到舊尺寸
            _vpRelayoutTimer = setTimeout(() => {
                applyThemeAndSize();
                applyPositions(true);
            }, 220);
        };
        window.addEventListener('resize', handleViewportRelayout);
        window.addEventListener('orientationchange', () => {
            requestAnimationFrame(handleViewportRelayout);
            setTimeout(handleViewportRelayout, 360);
        });
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', handleViewportRelayout);
        }

        // 啟動狀態還原
        const wing = document.getElementById('fsTodoCalWing');
        const wingBtn = document.getElementById('fsTodoBtnToggleWing');
        if (wing) wing.classList.toggle('is-hidden', !state.wingOpen);
        if (wingBtn) wingBtn.classList.toggle('is-active', state.wingOpen);

        let lastAuthVisible = false;
        function canShowSticky() {
            const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? !!isSessionVerifiedUnlocked() : true;
            if (!unlocked) return false;
            const modal = document.getElementById('profileModalBackdrop');
            if (modal && modal.classList.contains('show')) return false;
            return true;
        }
        function syncAuthVisibility() {
            const root = document.getElementById('fsTodoStickyRoot');
            if (!root) return;
            const visible = canShowSticky();
            root.classList.toggle('is-locked-hidden', !visible);
            if (visible && !lastAuthVisible) {
                // 剛解鎖或切換身分完成：清空快取並重新載入該身分資料
                sys04CacheRaw = null;
                sys04AsyncCache = null;
                sys07AsyncCache = null;
                setOpen(state.open);
                requestAnimationFrame(applyPositions);
            }
            lastAuthVisible = visible;
        }

        // 監聽身分鎖定／切換視窗狀態，解鎖瞬間立刻顯示、上鎖瞬間立刻隱藏
        const profileModalEl = document.getElementById('profileModalBackdrop');
        if (profileModalEl && typeof MutationObserver !== 'undefined') {
            const mo = new MutationObserver(() => syncAuthVisibility());
            mo.observe(profileModalEl, { attributes: true, attributeFilter: ['class'] });
        }

        // 初始檢查：未解鎖前完全隱藏且不發送天氣／行程請求
        if (canShowSticky()) {
            syncAuthVisibility();
        } else {
            const root = document.getElementById('fsTodoStickyRoot');
            if (root) root.classList.add('is-locked-hidden');
        }

        // 解鎖後背景懶載入一次匯率（1 小時快取，供跑馬燈與匯率工具共用）
        setTimeout(() => { if (canShowSticky()) ensureFxLoaded(false); }, 1800);

        // 每 15 秒檢查指定時間鬧鐘
        setInterval(() => {
            if (!toolState.alarmEnabled || !toolState.alarmTime) return;
            const now = new Date();
            const curHHMM = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
            const fireKey = `${todayStr()}_${curHHMM}`;
            if (curHHMM === toolState.alarmTime && toolState.alarmLastFired !== fireKey) {
                toolState.alarmLastFired = fireKey;
                playGentleChime();
                alert(`⏰ ${toolState.alarmLabel || '提醒時間到！'} (${curHHMM})`);
            }
        }, 15000);

        // 每 60 秒輕量更新進行中標記與時間軸（僅在解鎖顯示時執行）
        setInterval(() => {
            if (!canShowSticky()) return;
            const form = document.getElementById('fsTodoForm');
            if (form && form.classList.contains('is-open')) return;
            if (state.open && !activeTool) renderList();
            else if (!state.open) updatePillBadge();
        }, 60000);

        window.FlowTodoSticky = {
            open: () => { if (canShowSticky()) setOpen(true); },
            close: () => setOpen(false),
            toggle: () => { if (canShowSticky()) setOpen(!state.open); },
            openTool: (toolId) => {
                if (!canShowSticky()) return;
                if (!state.open) setOpen(true);
                openToolPanel(toolId || 'calc');
            },
            refresh: () => {
                sys04CacheRaw = null;
                sys04AsyncCache = null;
                sys07AsyncCache = null;
                if (canShowSticky() && !activeTool) renderAll();
            },
            syncAuthVisibility
        };
    }

    window.FlowTodoSticky = {
        open: () => {},
        close: () => {},
        toggle: () => {},
        refresh: () => {},
        syncAuthVisibility: () => {}
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();