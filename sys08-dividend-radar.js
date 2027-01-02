/**
 * sys08-dividend-radar.js — SYS_08「配息續航與超發預警雷達」獨立模組 (v3.37)
 * 功能：
 *   1. 串接 SYS_08 既有 279 檔財報水庫（已實現資本利得 A、現金股利/平準金 B、可分配總額 A+B）與完整歷史除息紀錄。
 *   2. 計算「單期水庫消耗率 (Burn Rate %)」與「配息偏離倍數 (Spike Ratio)」，支援 4 種對比基準（上一期 / 近 2 期均 / 近 1 年均 / 成立以來均）。
 *   3. 五級預防性診斷燈號（高危超發 / 偏高警戒 / 均衡健康 / 保守偏低 / 資料不足），支援全市場排行與依 ETF 種類分組橫向比較。
 *   4. 內建「📖 公式與燈號判別基準」完整查詢彈窗，清楚公開所有計算公式、量化區間門檻與 00927 實例說明。
 * 規範：純前端獨立運作、零 backdrop-filter: blur、支援全站主題高對比。
 */
(function (global) {
    'use strict';

    const VERSION = '3.44.1';
    const DIV_CAL_URL = './etf_div_calendar.json';
    const DIV_COMP_URL = './etf_div_composition_db.json';

    const BASIS_DEFS = {
        prev1:     { label: '對比上一期',   short: '上期',     desc: '最新 1 期 ÷ 前 1 期實際配息' },
        prev2:     { label: '近 2 期平均',  short: '前2期均',  desc: '最新 1 期 ÷ 前 2 期平均（不含最新期）' },
        yr1:       { label: '近 1 年平均',  short: '近1年均',  desc: '最新 1 期 ÷ 近 12 個月所有配息單期平均' },
        inception: { label: '成立以來平均', short: '成立以來均', desc: '最新 1 期 ÷ 掛牌成立以來全部歷史配息平均' }
    };

    const ETF_TYPES = [
        { key: 'all',      label: '全部種類' },
        { key: 'high_div', label: '高股息股票' },
        { key: 'equity',   label: '市值／主題／海外' },
        { key: 'bond',     label: '債券型 (B/D)' },
        { key: 'active',   label: '主動式 (A)' },
        { key: 'other',    label: '平衡／槓反' }
    ];

    const LEVEL_META = {
        high:    { label: '高危超發', sub: '砍息高風險', color: '#b91c1c', bg: '#fee2e2', border: '#f87171', bar: '#dc2626', order: 1 },
        warn:    { label: '偏高警戒', sub: '透支注意',   color: '#c2410c', bg: '#ffedd5', border: '#fb923c', bar: '#ea580c', order: 2 },
        healthy: { label: '均衡健康', sub: '續航穩健',   color: '#15803d', bg: '#dcfce7', border: '#4ade80', bar: '#16a34a', order: 3 },
        low:     { label: '保守偏低', sub: '厚水庫緩衝', color: '#1d4ed8', bg: '#dbeafe', border: '#60a5fa', bar: '#2563eb', order: 4 },
        nodata:  { label: '資料不足', sub: '無財報／不配息', color: '#475569', bg: '#f8fafc', border: '#cbd5e1', bar: '#94a3b8', order: 5 }
    };

    let _host = null;
    let _divDataLoaded = false;
    let _divDataPromise = null;
    let _localDivCal = null;
    let _localDivComp = null;

    const UNREALIZED_PRESETS = [
        { pct: 0,  label: '0% 純財報' },
        { pct: 10, label: '10% 保守' },
        { pct: 20, label: '20% 穩健' },
        { pct: 30, label: '30% 積極' }
    ];

    function loadSavedUnrealizedPct() {
        try {
            if (typeof localStorage !== 'undefined') {
                const raw = localStorage.getItem('sys08_radar_unrealized_pct');
                if (raw !== null && raw !== '') {
                    const v = Number(raw);
                    if ([0, 10, 20, 30].includes(v)) return v;
                }
            }
        } catch (_) {}
        return 20;
    }

    const RADAR_UI_KEY = 'SYS08_RADAR_UI_STATE_V1';
    function loadSavedRadarUi() {
        try {
            const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem(RADAR_UI_KEY) : null;
            if (raw) return JSON.parse(raw) || {};
        } catch (_) {}
        return {};
    }
    function saveRadarUiState() {
        try {
            const payload = JSON.stringify({
                scope: uiState.scope,
                basis: uiState.basis,
                unrealizedPct: uiState.unrealizedPct,
                etfType: uiState.etfType,
                level: uiState.level,
                specialFilter: uiState.specialFilter,
                sortKey: uiState.sortKey,
                sortDir: uiState.sortDir
            });
            if (typeof localStorage !== 'undefined') localStorage.setItem(RADAR_UI_KEY, payload);
            if (typeof window !== 'undefined' && window.AppStorage && typeof window.AppStorage.setItem === 'function') {
                Promise.resolve(window.AppStorage.setItem(RADAR_UI_KEY, payload)).catch(() => {});
            }
        } catch (_) {}
    }
    const _savedRadarUi = loadSavedRadarUi();

    const uiState = {
        scope: _savedRadarUi.scope || 'all',          // 'all' | 'sys07' | 'sim'
        basis: 'yr1',          // 'prev1' | 'prev2' | 'yr1' | 'inception'
        unrealizedPct: loadSavedUnrealizedPct(), // 0 | 10 | 20 | 30
        etfType: 'all',
        level: 'all',          // 'all' | 'high' | 'warn' | 'healthy' | 'low' | 'nodata'
        specialFilter: 'all',  // 'all' | 'pre_bomb' | 'cliff_dropped'
        bombBannerOpen: false,
        viewMode: 'flat',      // 'flat' | 'by_type'
        hideNoData: true,
        query: '',
        sortKey: 'riskScore',  // 'riskScore' | 'burnRate' | 'spikeRatio' | 'runwayY' | 'abUnit' | 'code'
        sortDir: 'desc',
        page: 1,
        pageSize: 25
    };
    try {
        if (_savedRadarUi.basis) uiState.basis = _savedRadarUi.basis;
        if (_savedRadarUi.etfType) uiState.etfType = _savedRadarUi.etfType;
        if (_savedRadarUi.level) uiState.level = _savedRadarUi.level;
        if (_savedRadarUi.specialFilter) uiState.specialFilter = _savedRadarUi.specialFilter;
        if (_savedRadarUi.sortKey) uiState.sortKey = _savedRadarUi.sortKey;
        if (_savedRadarUi.sortDir) uiState.sortDir = _savedRadarUi.sortDir;
    } catch (_) {}


    function toNum(v, fallback) {
        const n = Number(v);
        return Number.isFinite(n) ? n : (fallback !== undefined ? fallback : 0);
    }

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function normCode(raw) {
        return String(raw || '').trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
    }

    function fmtUnit(v, digits) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
        const d = digits !== undefined ? digits : 2;
        const n = Number(v);
        return (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(d);
    }

    function fmtDiv(v) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
        const n = Number(v);
        if (n >= 1) return '$' + n.toFixed(2);
        if (n >= 0.1) return '$' + n.toFixed(3).replace(/0$/, '');
        return '$' + n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    }

    // ---------- 讀取與合併完整歷史除息資料 ----------
    async function ensureDividendDatabases() {
        if (_divDataLoaded) return true;
        if (_divDataPromise) return _divDataPromise;
        _divDataPromise = (async () => {
            const fetches = [];
            if (!global.__SYS08_DIV_CALENDAR && !_localDivCal && typeof fetch === 'function') {
                fetches.push(
                    fetch(`${DIV_CAL_URL}?_t=${Date.now()}`, { cache: 'no-store' })
                        .then(r => (r.ok ? r.json() : null))
                        .then(d => { if (d && d.items) { _localDivCal = d; global.__SYS08_DIV_CALENDAR = d; } })
                        .catch(() => {})
                );
            }
            if (!global.__SYS08_DIV_COMP_DB && !_localDivComp && typeof fetch === 'function') {
                fetches.push(
                    fetch(`${DIV_COMP_URL}?_t=${Date.now()}`, { cache: 'no-store' })
                        .then(r => (r.ok ? r.json() : null))
                        .then(d => { if (d) { _localDivComp = d; global.__SYS08_DIV_COMP_DB = d; } })
                        .catch(() => {})
                );
            }
            await Promise.allSettled(fetches);
            _divDataLoaded = true;
            return true;
        })();
        return _divDataPromise;
    }

    /**
     * 合併 etf_div_calendar.json 與 etf_div_composition_db.json，回傳依除息日由新到舊排序的歷史配息陣列
     * @returns {Array<{exDate: string, div: number}>}
     */
    function getMergedDividendsForCode(rawCode, calDbOverride, compDbOverride) {
        const code = normCode(rawCode);
        if (!code) return [];
        const calDb = calDbOverride || global.__SYS08_DIV_CALENDAR || _localDivCal;
        const compDb = compDbOverride || global.__SYS08_DIV_COMP_DB || _localDivComp;

        const byDate = new Map();

        // 1. 先讀 div_composition_db（含較早歷史年度）
        const compRoot = (compDb && compDb.items) ? compDb.items : compDb;
        const compArr = (compRoot && Array.isArray(compRoot[code])) ? compRoot[code] : [];
        compArr.forEach(row => {
            if (!row) return;
            const ex = String(row.exDate || row.ex || '').trim().slice(0, 10);
            const amt = toNum(row.amt !== undefined ? row.amt : row.div, 0);
            if (/^\d{4}-\d{2}-\d{2}$/.test(ex) && amt > 0) {
                byDate.set(ex, { exDate: ex, div: amt });
            }
        });

        // 2. 再讀 div_calendar（較新、權威公告優先覆蓋）
        const calRoot = (calDb && calDb.items) ? calDb.items : calDb;
        const calEntry = calRoot ? calRoot[code] : null;
        const calEvents = (calEntry && Array.isArray(calEntry.events)) ? calEntry.events : (Array.isArray(calEntry) ? calEntry : []);
        calEvents.forEach(ev => {
            if (!ev) return;
            const ex = String(ev.ex || ev.exDate || '').trim().slice(0, 10);
            const amt = toNum(ev.div !== undefined ? ev.div : ev.amt, 0);
            if (/^\d{4}-\d{2}-\d{2}$/.test(ex) && amt > 0) {
                byDate.set(ex, { exDate: ex, div: amt });
            }
        });

        return Array.from(byDate.values()).sort((a, b) => b.exDate.localeCompare(a.exDate));
    }

    // ---------- 核心公式引擎（完全純函式，可供單元測試驗證） ----------
    /**
     * 依對比基準計算分母 D_base 與偏離倍數
     * @param {Array<{exDate: string, div: number}>} divs - 由新到舊排序
     * @param {string} basisKey - 'prev1' | 'prev2' | 'yr1' | 'inception'
     * @param {number} freqPerYear - 每年配息次數 (12/6/4/2/1)
     */
    function computeDividendBenchmark(divs, basisKey, freqPerYear) {
        if (!Array.isArray(divs) || divs.length === 0) {
            return { latestDiv: null, latestExDate: '', baseDiv: null, baseCount: 0, spikeRatio: null, spikePct: null, isFirstDiv: false };
        }
        const latestDiv = divs[0].div;
        const latestExDate = divs[0].exDate;
        if (divs.length === 1) {
            return { latestDiv, latestExDate, baseDiv: null, baseCount: 0, spikeRatio: null, spikePct: null, isFirstDiv: true };
        }

        let slice = [];
        if (basisKey === 'prev1') {
            slice = divs.slice(1, 2);
        } else if (basisKey === 'prev2') {
            slice = divs.slice(1, 3);
        } else if (basisKey === 'inception') {
            slice = divs.slice();
        } else {
            // 'yr1': 近 12 個月內所有配息（以最新除息日回推 370 天，確保完整涵蓋 4 季 / 12 月，並至少取 freqPerYear 筆上限）
            const latestTs = Date.parse(latestExDate);
            const maxN = Math.max(1, Math.min(12, toNum(freqPerYear, 4)));
            if (Number.isFinite(latestTs)) {
                const cutoffTs = latestTs - (370 * 86400 * 1000);
                slice = divs.filter(d => {
                    const ts = Date.parse(d.exDate);
                    return Number.isFinite(ts) && ts >= cutoffTs;
                }).slice(0, maxN);
            }
            if (slice.length === 0) slice = divs.slice(0, maxN);
        }

        const baseCount = slice.length;
        const baseDiv = baseCount > 0 ? (slice.reduce((s, d) => s + d.div, 0) / baseCount) : null;
        const spikeRatio = (latestDiv > 0 && baseDiv > 0) ? (latestDiv / baseDiv) : null;
        const spikePct = (spikeRatio !== null) ? ((spikeRatio - 1) * 100) : null;

        return { latestDiv, latestExDate, baseDiv, baseCount, spikeRatio, spikePct, isFirstDiv: false };
    }

    /**
     * 綜合評估單一 ETF 的五級預警燈號、五維「事前未爆彈」分數、安全配息上限與已斷崖砍息標記 (v3.39)
     */
    function evaluateEtfRisk(catItem, divs, basisKey, unrealizedPct) {
        const freqPerYear = Math.max(1, toNum(catItem.freqPerYear, 4));
        const bufPct = (unrealizedPct !== undefined && unrealizedPct !== null && Number.isFinite(Number(unrealizedPct)))
            ? Math.max(0, Math.min(100, Number(unrealizedPct)))
            : 20;

        const live = catItem.live || {};
        const aUnit = (live.distCapAUnit !== null && live.distCapAUnit !== undefined && Number.isFinite(Number(live.distCapAUnit)))
            ? Number(live.distCapAUnit) : null;
        const bUnit = (live.incBUnit !== null && live.incBUnit !== undefined && Number.isFinite(Number(live.incBUnit)))
            ? Number(live.incBUnit) : null;
        const abUnit = (live.totalDistUnit !== null && live.totalDistUnit !== undefined && Number.isFinite(Number(live.totalDistUnit)))
            ? Number(live.totalDistUnit) : null;
        const unrealizedUnit = (live.unrealizedUnit !== null && live.unrealizedUnit !== undefined && Number.isFinite(Number(live.unrealizedUnit)))
            ? Number(live.unrealizedUnit) : null;
        const navUnit = toNum(live.navUnit, 0);

        const bench = computeDividendBenchmark(divs, basisKey, freqPerYear);
        const latestDiv = bench.latestDiv;
        const prevDiv = (Array.isArray(divs) && divs.length >= 2 && Number.isFinite(Number(divs[1].div))) ? Number(divs[1].div) : null;
        const qoqDiff = (latestDiv !== null && prevDiv !== null) ? (latestDiv - prevDiv) : null;
        const qoqPct = (qoqDiff !== null && prevDiv > 0) ? ((qoqDiff / prevDiv) * 100) : null;
        const todayIso = new Date().toISOString().slice(0, 10);
        const recent4 = Array.isArray(divs) ? divs.slice(0, 4).reverse().map(d => ({
            exDate: d.exDate || '',
            div: Number(d.div) || 0,
            isUpcoming: !!(d.exDate && d.exDate > todayIso)
        })) : [];
        const isUpcomingLatest = !!(bench.latestExDate && bench.latestExDate > todayIso);

        // 計算近 1 年（回推 370 天，最多 freqPerYear 期）實際配息總額與期數
        let yr1DivSum = null;
        let yr1DivCount = 0;
        if (Array.isArray(divs) && divs.length > 0 && latestDiv !== null && latestDiv > 0) {
            const latestTs = Date.parse(bench.latestExDate);
            const maxN = Math.max(1, Math.min(12, freqPerYear));
            let yr1Slice = [];
            if (Number.isFinite(latestTs)) {
                const cutoffTs = latestTs - (370 * 86400 * 1000);
                yr1Slice = divs.filter(d => {
                    const ts = Date.parse(d.exDate);
                    return Number.isFinite(ts) && ts >= cutoffTs;
                }).slice(0, maxN);
            }
            if (yr1Slice.length === 0) yr1Slice = divs.slice(0, maxN);
            yr1DivCount = yr1Slice.length;
            yr1DivSum = yr1Slice.reduce((s, d) => s + d.div, 0);
        }

        const latestYieldPct = (navUnit > 0 && latestDiv !== null && latestDiv > 0) ? (latestDiv / navUnit) * 100 : null;
        const yr1YieldPct = (navUnit > 0 && yr1DivSum !== null && yr1DivSum > 0) ? (yr1DivSum / navUnit) * 100 : null;

        // 未實現資本利得緩衝（僅加計正數，帳面虧損不加分）
        const unrealizedBuf = (unrealizedUnit !== null && unrealizedUnit > 0) ? (unrealizedUnit * (bufPct / 100)) : 0;
        const effectiveAbUnit = (abUnit !== null) ? (abUnit + unrealizedBuf) : null;

        // v3.39 缺平準金 B 防呆：若 B 未揭露且 A <= 0 且無正值未實現，歸類為資料不足（避免如 00701/00702/00771 誤列高危枯竭）
        const isMissingBZero = (bUnit === null && toNum(aUnit, 0) <= 0.0001 && (unrealizedUnit === null || unrealizedUnit <= 0));
        const hasValidReservoir = !!catItem.hasReport && abUnit !== null && !isMissingBZero;

        if (catItem.isNoDiv || !hasValidReservoir || latestDiv === null || latestDiv <= 0) {
            const reason = catItem.isNoDiv ? '不配息標的'
                : (isMissingBZero ? '缺平準金 B 資料（待補充）'
                : (!catItem.hasReport ? '僅平準金／尚無財報水庫' : '尚無歷史配息資料'));
            return {
                code: catItem.code,
                name: catItem.name || '',
                etfTypeKey: catItem.etfTypeKey || 'equity',
                etfTypeLabel: catItem.etfTypeLabel || '市值／主題／海外',
                providerName: catItem.providerName || '',
                freqLabel: catItem.freqLabel || '季配',
                unitLabel: catItem.unitLabel || '季',
                freqPerYear,
                navUnit,
                scaleYi: toNum(live.scaleTwd, 0) / 1e8,
                aUnit, bUnit, abUnit,
                unrealizedUnit, unrealizedBuf, effectiveAbUnit, bufPct,
                latestDiv, prevDiv, qoqDiff, qoqPct, recent4, isUpcomingLatest, latestExDate: bench.latestExDate,
                yr1DivSum, yr1DivCount, latestYieldPct, yr1YieldPct,
                baseDiv: bench.baseDiv, baseCount: bench.baseCount,
                spikeRatio: bench.spikeRatio, spikePct: bench.spikePct,
                isFirstDiv: bench.isFirstDiv,
                burnRatePct: null,
                singleBurnRatePct: null,
                runwayPeriods: null,
                latestRunwayPeriods: null,
                runwayYears: null,
                latestRunwayYears: null,
                safeDivCeiling: null,
                safeDropPct: null,
                isCliffDropped: false,
                isNotableDrop: false,
                isPreBomb: false,
                bombScore: 0,
                bombFlags: [],
                level: 'nodata',
                riskScore: -1,
                reasons: [reason]
            };
        }

        // 年化配息估算：滿 1 年取近 1 年實配總額；未滿 1 年按已配均息推估全年
        const annualDivEst = (yr1DivCount >= freqPerYear && yr1DivSum > 0)
            ? yr1DivSum
            : ((yr1DivCount > 0 && yr1DivSum > 0) ? (yr1DivSum / yr1DivCount) * freqPerYear : latestDiv * freqPerYear);

        const latestAnnualDiv = latestDiv * freqPerYear;

        let burnRatePct = 0;        // 年化水庫消耗率 (%) = annualDivEst / effectiveAbUnit * 100
        let singleBurnRatePct = 0;  // 單期水庫消耗率 (%) = latestDiv / effectiveAbUnit * 100
        let runwayYears = 0;
        let runwayPeriods = 0;      // v3.39 統一為年化口徑對應期數 (runwayYears * freqPerYear)
        let latestRunwayYears = 0;  // 最新一期年化壓力續航年數
        let latestRunwayPeriods = 0;

        if (effectiveAbUnit <= 0) {
            burnRatePct = 999;
            singleBurnRatePct = 999;
            runwayYears = 0;
            runwayPeriods = 0;
            latestRunwayYears = 0;
            latestRunwayPeriods = 0;
        } else {
            burnRatePct = (annualDivEst / effectiveAbUnit) * 100;
            singleBurnRatePct = (latestDiv / effectiveAbUnit) * 100;
            runwayYears = effectiveAbUnit / annualDivEst;
            runwayPeriods = runwayYears * freqPerYear;
            latestRunwayYears = effectiveAbUnit / latestAnnualDiv;
            latestRunwayPeriods = effectiveAbUnit / latestDiv;
        }

        // 安全單期配息上限（維持 1.5 年健康續航）與潛在縮水幅度
        const safeDivCeiling = effectiveAbUnit > 0 ? (effectiveAbUnit / (1.5 * freqPerYear)) : 0;
        const safeDropPct = (latestDiv > 0 && safeDivCeiling < latestDiv)
            ? ((safeDivCeiling - latestDiv) / latestDiv) * 100
            : 0;

        const sp = bench.spikeRatio;
        // v3.42 兩階段配息縮水標記：斷崖砍息 (>= 60%，偏離 <= 0.40x) ／ 顯著縮水 (35%～59.9%，偏離 0.41x～0.65x)
        const isCliffDropped = (sp !== null && sp <= 0.40);
        const isNotableDrop = (sp !== null && sp > 0.40 && sp <= 0.65);

        // v3.41 單一統一「綜合砍息風險評分 (0~100分)」：燈號嚴格綁定分數區間，徹底消除雙分數打架
        const worstRunwayY = isCliffDropped ? runwayYears : Math.min(runwayYears, latestRunwayYears);
        const aVal = Math.max(0, toNum(aUnit, 0));
        const aShare = effectiveAbUnit > 0 ? (aVal / effectiveAbUnit) : 0;
        const latestAnnualYieldPct = navUnit > 0 ? (latestAnnualDiv / navUnit) * 100 : 0;

        let riskScore = 0;
        const reasons = [];

        if (effectiveAbUnit <= 0) {
            riskScore = 100;
            reasons.push('有效水庫已枯竭 (≤0)');
        } else {
            // 1) 有效續航雙軌壓力（最高 40 分）
            let sRunway = 0;
            if (worstRunwayY <= 0.4) {
                sRunway = 40;
            } else if (worstRunwayY <= 1.0) {
                sRunway = 24 + ((1.0 - worstRunwayY) / 0.6) * 16;
            } else if (worstRunwayY <= 2.5) {
                sRunway = 4 + ((2.5 - worstRunwayY) / 1.5) * 20;
            } else {
                sRunway = Math.max(0, 4 - (worstRunwayY - 2.5) * 1.5);
            }
            if (worstRunwayY < 1.0) {
                reasons.push(latestRunwayYears < runwayYears && !isCliffDropped
                    ? `最新期續航 ${latestRunwayYears.toFixed(2)}年`
                    : `續航僅 ${runwayYears.toFixed(1)}年`);
            } else if (worstRunwayY >= 2.5) {
                reasons.push(`厚水庫 ${runwayYears.toFixed(1)}年`);
            } else {
                reasons.push(`續航 ${runwayYears.toFixed(1)}年`);
            }

            // 2) 已實現資本利得 A 枯竭度（最高 20 分；厚水庫 >= 3 年者上限 5 分避免誤傷長期低配息標的）
            let sCapA = 0;
            if (aVal <= 0.05 || aShare < 0.10) {
                sCapA = worstRunwayY >= 3.0 ? 5 : 20;
                if (worstRunwayY < 3.0) reasons.push('已實現 A 枯竭');
            } else if (aShare < 0.25) {
                sCapA = worstRunwayY >= 3.0 ? 3 : 10;
            }

            // 3) 配息偏離暴衝度（最高 20 分；克制配息 < 0.80x 扣 5 分）
            let sSpike = 0;
            if (sp !== null) {
                if (sp >= 1.50) {
                    sSpike = 20;
                    reasons.push(`暴衝 ${sp.toFixed(2)}x`);
                } else if (sp >= 1.25) {
                    sSpike = 12 + ((sp - 1.25) / 0.25) * 8;
                    reasons.push(`拉高 ${sp.toFixed(2)}x`);
                } else if (sp >= 1.10) {
                    sSpike = ((sp - 1.10) / 0.15) * 10;
                } else if (sp < 0.80 && !isCliffDropped) {
                    sSpike = -5;
                    reasons.push(`配息克制 ${Math.round(bench.spikePct)}%`);
                }
                // 厚水庫 (>= 1.8 年) 可較從容吸收配息拉升，暴衝加權減半
                if (sSpike > 0 && worstRunwayY >= 1.8) sSpike = sSpike * 0.5;
                else if (sSpike > 0 && worstRunwayY >= 1.1 && aShare >= 0.30) sSpike = sSpike * 0.7;
            }

            // 4) 單期水庫掏空率（最高 12 分，跨頻率校準）
            let sSingle = 0;
            if (freqPerYear === 1) {
                if (singleBurnRatePct >= 100) {
                    sSingle = 12;
                    reasons.push(`單期掏空 ${Math.min(999, Math.round(singleBurnRatePct))}%`);
                } else if (singleBurnRatePct >= 70) {
                    sSingle = 8;
                }
            } else {
                if (singleBurnRatePct >= 40) {
                    sSingle = 12;
                    reasons.push(`單期掏空 ${Math.min(999, Math.round(singleBurnRatePct))}%`);
                } else if (singleBurnRatePct >= 25) {
                    sSingle = 8;
                    if (reasons.length < 3) reasons.push(`單期消耗 ${Math.round(singleBurnRatePct)}%`);
                } else if (singleBurnRatePct >= 18) {
                    sSingle = 4;
                }
            }

            // 5) 高殖利率虛胖 / 未實現虧損加權（最高 8 分）
            let sExtra = 0;
            if (latestAnnualYieldPct >= 15) sExtra += 5;
            else if (latestAnnualYieldPct >= 10) sExtra += 4;
            if (unrealizedUnit !== null && unrealizedUnit < -0.05) {
                sExtra += 4;
                reasons.push(`未實現虧損 ${fmtUnit(unrealizedUnit)}`);
            }
            sExtra = Math.min(8, sExtra);

            riskScore = Math.max(0, Math.min(100, Math.round(sRunway + sCapA + sSpike + sSingle + sExtra)));
        }

        // 燈號嚴格綁定唯一分數區間（75-100 紅 / 50-74 橘 / 25-49 綠 / 0-24 藍）
        let level = 'low';
        if (riskScore >= 75) level = 'high';
        else if (riskScore >= 50) level = 'warn';
        else if (riskScore >= 25) level = 'healthy';
        else level = 'low';

        // v3.42 事前未爆彈狀態標籤：嚴格對齊高危超發（綜合風險分 >= 75 分）且尚未顯著縮水（偏離 > 0.65x）
        const isPreBomb = !isCliffDropped && !isNotableDrop && (sp === null || sp > 0.65) && riskScore >= 75;
        const bombScore = riskScore;
        const bombFlags = reasons.slice(0, 3);

        return {
            code: catItem.code,
            name: catItem.name || '',
            etfTypeKey: catItem.etfTypeKey || 'equity',
            etfTypeLabel: catItem.etfTypeLabel || '市值／主題／海外',
            providerName: catItem.providerName || '',
            freqLabel: catItem.freqLabel || '季配',
            unitLabel: catItem.unitLabel || '季',
            freqPerYear,
            navUnit,
            scaleYi: toNum(live.scaleTwd, 0) / 1e8,
            aUnit, bUnit, abUnit,
            unrealizedUnit, unrealizedBuf, effectiveAbUnit, bufPct,
            latestDiv, prevDiv, qoqDiff, qoqPct, recent4, isUpcomingLatest, latestExDate: bench.latestExDate,
            yr1DivSum, yr1DivCount, latestYieldPct, yr1YieldPct,
            baseDiv: bench.baseDiv, baseCount: bench.baseCount,
            spikeRatio: bench.spikeRatio, spikePct: bench.spikePct,
            isFirstDiv: bench.isFirstDiv,
            burnRatePct,
            singleBurnRatePct,
            runwayPeriods,
            latestRunwayPeriods,
            runwayYears,
            latestRunwayYears,
            safeDivCeiling,
            safeDropPct,
            isCliffDropped,
            isNotableDrop,
            isPreBomb,
            bombScore,
            bombFlags,
            level,
            riskScore,
            reasons
        };
    }

    // ---------- 樣式注入（高對比、零 backdrop-filter: blur） ----------
    function ensureStyles() {
        if (typeof document === 'undefined' || document.getElementById('sys08-radar-style')) return;
        const st = document.createElement('style');
        st.id = 'sys08-radar-style';
        st.textContent = `
            .s8r-kpi-grid {
                display: grid;
                grid-template-columns: repeat(4, minmax(0, 1fr));
                gap: 10px;
            }
            @media (max-width: 860px) {
                .s8r-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            }
            .s8r-kpi-card {
                background: #ffffff;
                border: 1.5px solid #d8e1db;
                border-top-width: 4px;
                border-radius: 10px;
                padding: 11px 14px;
                cursor: pointer;
                transition: transform 0.12s ease, box-shadow 0.12s ease;
                text-align: left;
                display: flex;
                flex-direction: column;
                gap: 3px;
            }
            .s8r-cmd-shell {
                background: #faf8f5;
                border: 1px solid #d3ccc0;
                border-radius: 10px;
                padding: 8px 11px;
                box-shadow: 0 1px 4px rgba(34, 46, 39, 0.05);
                display: flex;
                flex-direction: column;
                gap: 7px;
            }
            .s8r-cmd-row {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
            }
            .s8r-cmd-group {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 5px;
            }
            .s8r-kpi-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 4px 10px;
                border-radius: 8px;
                border: 1.5px solid transparent;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                transition: transform 0.1s, box-shadow 0.12s;
                white-space: nowrap;
            }
            .s8r-kpi-pill:hover { transform: translateY(-1px); box-shadow: 0 2px 6px rgba(0,0,0,0.08); }
            .s8r-kpi-pill.is-active { box-shadow: 0 0 0 2px #1b4332; }
            .s8r-select {
                padding: 4px 8px;
                border-radius: 7px;
                border: 1px solid #cbd5e1;
                background: #ffffff;
                color: #1e293b;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                outline: none;
            }
            .s8r-select:focus { border-color: #1b4332; }
            .s8r-drawer {
                border-top: 1px dashed #d3ccc0;
                padding-top: 8px;
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .s8r-search-sm {
                padding: 4px 9px;
                border-radius: 7px;
                border: 1px solid #cbd5e1;
                font-size: 11.5px;
                background: #ffffff;
                color: #1e293b;
                width: 138px;
                outline: none;
            }
            .s8r-search-sm:focus { border-color: #1b4332; }
            .s8r-bomb-banner {
                margin-top: 10px;
                border-radius: 10px;
                border: 1.5px solid #fda4af;
                background: #fff7f8;
                padding: 11px 14px;
                box-shadow: 0 2px 6px rgba(190, 18, 60, 0.08);
            }
            .s8r-bomb-banner.is-safe {
                border-color: #d3ccc0;
                background: #faf8f5;
            }
            .s8r-bomb-top {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
            }
            .s8r-bomb-pills {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 7px;
            }
            .s8r-status-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 3px 10px;
                border-radius: 999px;
                font-size: 11.5px;
                font-weight: 800;
                border: 1px solid transparent;
                cursor: pointer;
                transition: transform 0.12s;
            }
            .s8r-status-pill:hover { transform: translateY(-1px); }
            .s8r-status-pill.is-safe { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
            .s8r-status-pill.is-danger { background: #dc2626; color: #ffffff; border-color: #b91c1c; }
            .s8r-status-pill.is-warn { background: #ffe4e6; color: #be123c; border-color: #fda4af; }
            .s8r-bomb-cards {
                display: grid;
                grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
                gap: 8px;
                margin-top: 9px;
            }
            .s8r-bomb-mini {
                background: #ffffff;
                border: 1px solid #fecdd3;
                border-left: 3.5px solid #dc2626;
                border-radius: 8px;
                padding: 8px 10px;
                cursor: pointer;
                transition: box-shadow 0.15s, transform 0.12s;
                text-align: left;
            }
            .s8r-bomb-mini:hover {
                transform: translateY(-1px);
                box-shadow: 0 3px 10px rgba(190, 18, 60, 0.12);
            }
            .s8r-bomb-mini.is-holding {
                background: #fffbeb;
                border-color: #fbbf24;
                border-left-color: #b91c1c;
            }
            .s8r-pill-bomb.is-active {
                background: #dc2626 !important;
                color: #ffffff !important;
                border-color: #b91c1c !important;
            }
            .s8r-pill-cliff {
                border-color: #f472b6 !important;
                color: #be185d !important;
                background: #fdf2f8 !important;
            }
            .s8r-pill-cliff.is-active {
                background: #e6007a !important;
                color: #ffffff !important;
                border-color: #be185d !important;
                box-shadow: 0 1px 8px rgba(230, 0, 122, 0.35) !important;
            }
            .s8r-tag-bomb {
                display: inline-flex;
                align-items: center;
                gap: 3px;
                padding: 1.5px 7px;
                border-radius: 999px;
                background: #ffe4e6;
                color: #be123c;
                border: 1px solid #fda4af;
                font-size: 10.5px;
                font-weight: 800;
                margin-bottom: 3px;
            }
            .s8r-tag-drop {
                display: inline-flex;
                align-items: center;
                gap: 3px;
                padding: 1.5px 7px;
                border-radius: 999px;
                background: #f1f5f9;
                color: #475569;
                border: 1px solid #cbd5e1;
                font-size: 10.5px;
                font-weight: 800;
                margin-bottom: 0;
            }
            .s8r-tag-cliff {
                display: inline-flex;
                align-items: center;
                gap: 3px;
                padding: 2px 8px;
                border-radius: 999px;
                background: #e6007a;
                color: #ffffff;
                border: 1px solid #be185d;
                font-size: 10.5px;
                font-weight: 800;
                margin-bottom: 3px;
                box-shadow: 0 1px 7px rgba(230, 0, 122, 0.36);
            }
            .s8r-upcoming-tag {
                display: inline-block;
                padding: 0.5px 4px;
                border-radius: 4px;
                background: #fdf2f8;
                border: 1px solid #f472b6;
                color: #db2777;
                font-size: 9.5px;
                font-weight: 800;
                margin-left: 3px;
                vertical-align: middle;
            }
            .s8r-traj-wrap {
                display: flex;
                align-items: center;
                gap: 11px;
            }
            .s8r-spark {
                display: flex;
                align-items: flex-end;
                gap: 4px;
                height: 42px;
                padding: 10px 5px 0 5px;
                border-bottom: 1.5px solid #cbd5e1;
                background: linear-gradient(to top, rgba(241,245,249,0.55) 0%, rgba(255,255,255,0) 70%);
                border-radius: 4px 4px 0 0;
                flex-shrink: 0;
            }
            .s8r-spark-col {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: flex-end;
                height: 100%;
                width: 21px;
            }
            .s8r-spark-val {
                font-size: 8.5px;
                line-height: 1;
                color: #64748b;
                font-family: ui-monospace, monospace;
                margin-bottom: 2px;
                white-space: nowrap;
            }
            .s8r-spark-bar {
                width: 13px;
                border-radius: 3px 3px 0 0;
                min-height: 3px;
            }
            .s8r-step-row {
                display: flex;
                align-items: center;
                flex-wrap: nowrap;
                gap: 3px;
                margin-top: 4px;
            }
            .s8r-step-pill {
                display: inline-block;
                padding: 1.5px 5px;
                border-radius: 5px;
                background: #f4f1eb;
                border: 1px solid #dfd8cc;
                color: #475569;
                font-size: 10.5px;
                font-weight: 700;
                font-family: ui-monospace, monospace;
                line-height: 1.25;
                white-space: nowrap;
            }
            .s8r-step-pill.is-latest {
                font-weight: 800;
            }
            .s8r-step-arr {
                color: #cbd5e1;
                font-size: 10px;
                font-weight: 700;
            }
            .s8r-ratio-chip {
                display: inline-block;
                margin-left: 5px;
                padding: 0.5px 5px;
                border-radius: 4px;
                background: #f1f5f9;
                border: 1px solid #e2e8f0;
                color: #475569;
                font-size: 10px;
                font-weight: 700;
            }
            .s8r-kpi-card:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); }
            .s8r-kpi-card.is-active { box-shadow: 0 0 0 2px #1b4332; }
            .s8r-kpi-title { font-size: 12px; font-weight: 800; display: flex; align-items: center; justify-content: space-between; }
            .s8r-kpi-num { font-size: 22px; font-weight: 800; line-height: 1.2; font-variant-numeric: tabular-nums; }
            .s8r-kpi-desc { font-size: 11px; color: #52635b; }

            .s8r-toolbar {
                background: #faf8f5;
                border: 1px solid #d3ccc0;
                border-radius: 10px;
                padding: 11px 14px;
                display: flex;
                flex-direction: column;
                gap: 9px;
            }
            .s8r-tool-row {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 6px 10px;
            }
            .s8r-lbl { font-size: 11.5px; font-weight: 800; color: #4a5d52; white-space: nowrap; }
            .s8r-pill {
                border: 1px solid #c9c2b6;
                background: #ffffff;
                color: #334155;
                border-radius: 999px;
                padding: 3px 10px;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                white-space: nowrap;
            }
            .s8r-pill:hover { background: #eef3ef; border-color: #7da692; }
            .s8r-pill.is-active { background: #2d5a45; border-color: #2d5a45; color: #ffffff; }
            .s8r-formula-btn {
                margin-left: auto;
                border: 1px solid #1e40af;
                background: #eff6ff;
                color: #1e3a8a;
                border-radius: 7px;
                padding: 4px 11px;
                font-size: 12px;
                font-weight: 800;
                cursor: pointer;
                white-space: nowrap;
            }
            .s8r-formula-btn:hover { background: #dbeafe; }
            .s8r-search {
                height: 30px;
                padding: 3px 10px;
                border: 1px solid #c9c2b6;
                border-radius: 7px;
                background: #ffffff;
                color: #111827;
                font-size: 12px;
                min-width: 175px;
            }

            .s8r-cat-strip {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
                gap: 8px;
            }
            .s8r-cat-box {
                background: #ffffff;
                border: 1px solid #ddd6ca;
                border-radius: 9px;
                padding: 9px 11px;
                cursor: pointer;
            }
            .s8r-cat-box:hover { border-color: #2d5a45; background: #f8fbf9; }
            .s8r-cat-box.is-active { border: 1.5px solid #2d5a45; background: #eef6f1; }
            .s8r-cat-head { display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 800; color: #1f2937; margin-bottom: 4px; }
            .s8r-cat-meta { font-size: 11px; color: #475569; display: flex; flex-wrap: wrap; gap: 6px; font-variant-numeric: tabular-nums; }

            .s8r-table-wrap {
                background: #ffffff;
                border: 1px solid #d3ccc0;
                border-radius: 10px;
                overflow: hidden;
            }
            .s8r-table-scroll {
                overflow-x: auto;
                width: 100%;
            }
            table.s8r-table {
                width: 100%;
                min-width: 1020px;
                border-collapse: collapse;
                font-size: 12.5px;
                font-variant-numeric: tabular-nums;
            }
            table.s8r-table th {
                background: #f1ede6;
                color: #1f3a2e;
                font-weight: 800;
                font-size: 12px;
                padding: 7px 8px;
                border-bottom: 1.5px solid #d3ccc0;
                text-align: left;
                white-space: nowrap;
                cursor: pointer;
                user-select: none;
            }
            table.s8r-table td {
                padding: 6.5px 8px;
                border-bottom: 1px solid #eeeae2;
                vertical-align: middle;
                color: #1f2937;
            }
            table.s8r-table tbody tr:hover td { background: #f8faf9; }
            .s8r-badge {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 2px 8px;
                border-radius: 6px;
                font-size: 11.5px;
                font-weight: 800;
                border: 1px solid transparent;
                white-space: nowrap;
            }
            .s8r-reason-chip {
                display: inline-block;
                padding: 1px 6px;
                border-radius: 4px;
                background: #f1f5f9;
                color: #334155;
                font-size: 10.5px;
                font-weight: 700;
                margin: 2px 3px 0 0;
                white-space: nowrap;
            }
            .s8r-bar-track {
                width: 96px;
                height: 7px;
                border-radius: 999px;
                background: #e2e8f0;
                overflow: hidden;
                margin-top: 4px;
            }
            .s8r-bar-fill { height: 100%; border-radius: 999px; }
            .s8r-act-btn {
                border: 1px solid #cbd5e1;
                background: #ffffff;
                color: #1f2937;
                border-radius: 6px;
                padding: 3px 8px;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                white-space: nowrap;
            }
            .s8r-act-btn:hover { background: #eef3ef; border-color: #2d5a45; color: #1b4332; }
            .s8r-group-hdr {
                background: #e9efe9;
                color: #1b4332;
                font-size: 12.5px;
                font-weight: 800;
                padding: 8px 12px;
                border-top: 1.5px solid #cbd5ce;
                border-bottom: 1px solid #cbd5ce;
                display: flex;
                justify-content: space-between;
                align-items: center;
                flex-wrap: wrap;
                gap: 8px;
            }
            .s8r-pager {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 9px 14px;
                background: #faf8f5;
                border-top: 1px solid #e5dfd5;
                font-size: 12px;
                color: #475569;
                flex-wrap: wrap;
                gap: 8px;
            }
            .s8r-qmark {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 15px;
                height: 15px;
                border-radius: 50%;
                background: #cbd5e1;
                color: #1e293b;
                font-size: 10px;
                font-weight: 800;
                margin-left: 3px;
                vertical-align: middle;
            }

            /* 公式與燈號判別基準查詢彈窗（零 backdrop-filter: blur） */
            #sys08RadarFormulaModal {
                position: fixed;
                inset: 0;
                z-index: 12100;
                background: rgba(20, 26, 23, 0.62);
                display: none;
                align-items: center;
                justify-content: center;
                padding: 16px;
                box-sizing: border-box;
            }
            #sys08RadarFormulaModal.is-open { display: flex; }
            .s8r-fmodal-box {
                width: min(880px, 96vw);
                max-height: 90vh;
                background: #fdfcf9;
                color: #1f2937;
                border: 1.5px solid #cbd5ce;
                border-radius: 14px;
                box-shadow: 0 22px 50px rgba(15, 23, 42, 0.30);
                display: flex;
                flex-direction: column;
                overflow: hidden;
            }
            .s8r-fmodal-head {
                padding: 13px 18px;
                background: #eef3ef;
                border-bottom: 1px solid #d5dfd7;
                display: flex;
                align-items: center;
                justify-content: space-between;
            }
            .s8r-fmodal-body {
                padding: 16px 20px 22px;
                overflow-y: auto;
                display: flex;
                flex-direction: column;
                gap: 14px;
                font-size: 13px;
                line-height: 1.6;
            }
            .s8r-fcard {
                background: #ffffff;
                border: 1px solid #dce3de;
                border-radius: 10px;
                padding: 12px 14px;
            }
            .s8r-fcard h4 { margin: 0 0 8px 0; font-size: 14px; font-weight: 800; color: #1b4332; }
            .s8r-formula-eq {
                background: #f4f7f5;
                border-left: 3.5px solid #2d5a45;
                padding: 8px 12px;
                border-radius: 6px;
                font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
                font-size: 12.5px;
                font-weight: 700;
                color: #143325;
                margin: 6px 0;
            }
            table.s8r-ref-table {
                width: 100%;
                border-collapse: collapse;
                font-size: 12px;
            }
            table.s8r-ref-table th, table.s8r-ref-table td {
                border: 1px solid #dce3de;
                padding: 7px 9px;
                text-align: left;
                vertical-align: top;
            }
            table.s8r-ref-table th { background: #eef3ef; font-weight: 800; color: #1b4332; }
        `;
        document.head.appendChild(st);
    }

    // ---------- 公式與燈號判別基準查詢彈窗 ----------
    function openFormulaModal() {
        ensureStyles();
        let modal = document.getElementById('sys08RadarFormulaModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'sys08RadarFormulaModal';
            modal.innerHTML = `
                <div class="s8r-fmodal-box" role="dialog" aria-modal="true" aria-label="配息續航與超發預警公式與燈號判別基準">
                    <div class="s8r-fmodal-head">
                        <h3 style="margin:0; font-size:15.5px; font-weight:800; color:#1b4332;">📖 配息續航與超發預警：單一綜合評分與燈號區間基準 (v3.44)</h3>
                        <button type="button" id="s8rFormulaCloseBtn" style="border:1px solid #cbd5e1; background:#fff; border-radius:8px; width:30px; height:30px; font-size:18px; font-weight:700; cursor:pointer;">&times;</button>
                    </div>
                    <div class="s8r-fmodal-body">
                        <div class="s8r-fcard">
                            <h4>1. 平衡後有效水庫（含財報落後半年之未實現緩衝）</h4>
                            <div class="s8r-formula-eq">
                                有效水庫 = (已實現資本利得 A + 收益平準金 B) + max(0, 現況未實現資本利得 U × 緩衝係數 k%)
                            </div>
                            <p style="margin:6px 0 0; font-size:12px; color:#475569;">
                                • MOPS 半年報存在約半年時間差，因此提供 <strong>0%（純財報）/ 10%（保守）/ 20%（預設穩健）/ 30%（積極）</strong> 四段未實現緩衝可即時切換。<br>
                                • <strong>只緩衝正數、不美化虧損</strong>：當未實現資本利得 U &gt; 0 時按 k% 折算安全緩衝；當 U ≤ 0（帳面套牢）時加計 0，並於該列直接標示「未實現虧損」提醒。
                            </p>
                        </div>

                        <div class="s8r-fcard">
                            <h4>2. 年化水庫消耗率、有效續航力與偏離倍數</h4>
                            <div class="s8r-formula-eq">
                                年化水庫消耗率 (%) = (近 1 年實配總額 ÷ 有效水庫) × 100%<br>
                                有效續航年數 = 有效水庫 ÷ 近 1 年實配總額 ｜ 偏離倍數 = 最近 1 期配息 ÷ 對比基準配息 (D_base)
                            </div>
                            <p style="margin:6px 0 0; font-size:12px; color:#475569;">
                                • <strong>跨頻率公平校準</strong>：改用「年化消耗率」取代單期消耗率，避免年配／半年配 ETF（一年只配 1～2 次、單期消耗天生偏高）被誤殺成高危；掛牌未滿 1 年的標的會依已配均息等比例年化。<br>
                                • <strong>4 種對比基準</strong>：<strong>對比上一期</strong>（D<sub>t-1</sub>）、<strong>近 2 期平均</strong>（不含最新期）、<strong>近 1 年平均</strong>（預設，取近 12 個月期數均息）、<strong>成立以來平均</strong>。
                            </p>
                        </div>

                        <div class="s8r-fcard">
                            <h4>3. 單一「綜合砍息風險評分 (0～100 分)」配分權重與嚴格燈號區間 (v3.44)</h4>
                            <p style="margin:0 0 6px; font-size:12px; color:#475569;">
                                全系統僅採用<strong>唯一一套 0～100 分</strong>綜合評分（① 有效續航雙軌壓力 40 分 ＋ ② 已實現 A 枯竭度 20 分 ＋ ③ 配息偏離暴衝 20 分 ＋ ④ 單期掏空率 12 分 ＋ ⑤ 高殖利率／未實現虧損 8 分；有效水庫 ≤ 0 直接計 100 分），<strong>燈號嚴格綁定分數區間</strong>，絕不互打：
                            </p>
                            <table class="s8r-ref-table">
                                <thead>
                                    <tr>
                                        <th style="width:115px;">綜合風險區間</th>
                                        <th style="width:120px;">對應燈號</th>
                                        <th>判讀意義與操作提醒</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr style="background:#fef2f2;">
                                        <td><strong>75 ～ 100 分</strong></td>
                                        <td><strong style="color:#b91c1c;">🔴 高危超發</strong></td>
                                        <td>續航見底、水庫枯竭或最新期嚴重暴衝透支（如 00947 / 00930 / 00927），未來 1～2 期砍息風險極高。</td>
                                    </tr>
                                    <tr style="background:#fffbeb;">
                                        <td><strong>50 ～ 74 分</strong></td>
                                        <td><strong style="color:#b45309;">🟠 偏高警戒</strong></td>
                                        <td>水庫消耗偏快、已實現 A 偏薄或配息明顯拉高，需密切追蹤下次財報是否能順利回補獲利。</td>
                                    </tr>
                                    <tr style="background:#f0fdf4;">
                                        <td><strong>25 ～ 49 分</strong></td>
                                        <td><strong style="color:#15803d;">🟢 均衡健康</strong></td>
                                        <td>有效水庫厚度與配息節奏匹配良好，屬於可持續性較高的健康區間。</td>
                                    </tr>
                                    <tr style="background:#eff6ff;">
                                        <td><strong>0 ～ 24 分</strong></td>
                                        <td><strong style="color:#1d4ed8;">🔵 保守偏低</strong></td>
                                        <td>厚水庫緩衝或配息相對克制，抗砍息能力強。</td>
                                    </tr>
                                    <tr style="background:#f8fafc;">
                                        <td><strong>不計分</strong></td>
                                        <td><strong style="color:#475569;">⚪ 資料不足</strong></td>
                                        <td>不配息型、尚無財報水庫，或 A = $0 且平準金 B 未揭露（缺資料防呆）。</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>

                        <div class="s8r-fcard">
                            <h4>4. 狀態標籤（💣 事前未爆彈 / 📉 已斷崖砍息）與安全配息上限</h4>
                            <div class="s8r-formula-eq">
                                單期安全配息上限 = 有效水庫 ÷ (1.5 年 × 每年配息次數)<br>
                                潛在縮水幅度 (%) = ((安全配息上限 - 最近 1 期配息) ÷ 最近 1 期配息) × 100%
                            </div>
                            <ul style="margin:6px 0 0; padding-left:18px; font-size:12px; color:#334155;">
                                <li><strong>💣 事前未爆彈</strong>：嚴格對齊 <strong>🔴 高危超發（綜合風險分 ≥ 75 分）</strong>，且尚未顯著縮水（偏離 <strong>&gt; 0.65x</strong>）的標的，自動於頂部快報點名並可一鍵快篩。</li>
                                <li><strong>📉 斷崖砍息（二階段·重度）</strong>：最新一期相對基準大砍 <strong>≥ 60%（偏離 ≤ 0.40x）</strong>，歸入「已斷崖砍息」專項快篩（如 00927 -75%、00962 -79%）。</li>
                                <li><strong>↘ 顯著縮水（二階段·中度）</strong>：最新一期相對基準縮水 <strong>35% ～ 59.9%（偏離 0.41x ～ 0.65x）</strong>，屬台股常見淡旺季／景氣修正，以柔和標籤提示且不列入斷崖或事前未爆彈。</li>
                            </ul>
                        </div>

                        <div class="s8r-fcard">
                            <h4>5. 實例對照（00927 / 00930）與現值殖利率說明</h4>
                            <ul style="margin:4px 0 0; padding-left:18px; font-size:12.5px; color:#334155;">
                                <li><strong>00927 實例回測</strong>：2026-10 季配拉高至 <strong>$2.00</strong>，對比成立以來均息 $0.86 偏離 <strong>2.32x（+132%）</strong> 且續航偏緊 → 系統提前亮起 <strong>🔴 高危超發</strong>；2027-01 隨即回落至 $0.50（對比上期 0.25x / -75%）。</li>
                                <li><strong>最新淨值與殖利率</strong>：表格同步顯示每日更新之最新淨值（<code>navUnit</code>），並據此計算「單次殖利率（近 1 期 ÷ 淨值）」與「近 1 年殖利率（近 1 年累計 ÷ 淨值）」。</li>
                            </ul>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
            modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('is-open'); });
            document.getElementById('s8rFormulaCloseBtn').addEventListener('click', () => modal.classList.remove('is-open'));
        }
        modal.classList.add('is-open');
    }

    // ---------- 取得全部評估清單 ----------
    function buildEvaluatedRows() {
        if (!global.Sys08Reservoir || typeof global.Sys08Reservoir.getQualifiedCatalog !== 'function') {
            return { all: [], ready: false };
        }
        const qCat = global.Sys08Reservoir.getQualifiedCatalog();
        const items = (qCat && Array.isArray(qCat.items)) ? qCat.items : [];
        const sys07Set = (_host && typeof _host.getSys07HoldingCodes === 'function')
            ? new Set(_host.getSys07HoldingCodes().map(normCode))
            : new Set();
        const simSet = (_host && typeof _host.getActivePortfolioCodes === 'function')
            ? new Set(_host.getActivePortfolioCodes().map(normCode))
            : new Set();

        const rows = items.map(it => {
            const divs = getMergedDividendsForCode(it.code);
            const ev = evaluateEtfRisk(it, divs, uiState.basis, uiState.unrealizedPct);
            ev.inSys07 = sys07Set.has(ev.code);
            ev.inSim = simSet.has(ev.code);
            return ev;
        });

        return { all: rows, ready: !!(qCat && qCat.ready) };
    }

    function sortRows(rows) {
        const dir = uiState.sortDir === 'asc' ? 1 : -1;
        const k = uiState.sortKey;
        return rows.slice().sort((a, b) => {
            if (uiState.specialFilter === 'pre_bomb' && k === 'riskScore') {
                const bd = (b.bombScore - a.bombScore);
                if (bd !== 0) return bd;
            }
            if (k === 'code') return a.code.localeCompare(b.code) * dir;
            const getV = (r) => {
                if (k === 'burnRate') return r.burnRatePct === null ? -1 : r.burnRatePct;
                if (k === 'spikeRatio') return r.spikeRatio === null ? -1 : r.spikeRatio;
                if (k === 'qoqPct') return r.qoqPct === null ? -9999 : r.qoqPct;
                if (k === 'runwayY') return r.runwayYears === null ? -1 : r.runwayYears;
                if (k === 'abUnit') return r.effectiveAbUnit === null ? -999 : r.effectiveAbUnit;
                return r.riskScore;
            };
            const d = (getV(a) - getV(b)) * dir;
            return d !== 0 ? d : a.code.localeCompare(b.code);
        });
    }

    function renderRowHtml(r) {
        const lm = LEVEL_META[r.level] || LEVEL_META.nodata;
        const barW = r.burnRatePct === null ? 0 : Math.max(2, Math.min(100, (r.burnRatePct / 200) * 100));
        const burnText = r.burnRatePct === null ? '--' : (r.burnRatePct >= 999 ? '水庫枯竭' : `${r.burnRatePct.toFixed(1)}%`);

        const aStr = r.aUnit !== null ? `A ${fmtUnit(r.aUnit)}` : 'A --';
        const bStr = r.bUnit !== null ? `B ${fmtUnit(r.bUnit)}` : 'B --';
        const effStr = r.effectiveAbUnit !== null ? `<strong>${fmtUnit(r.effectiveAbUnit)}</strong>` : '--';
        let uLine = '';
        if (r.unrealizedUnit !== null) {
            if (r.unrealizedUnit > 0 && r.bufPct > 0) {
                uLine = `<div style="font-size:10.5px; color:#0f766e;">未實現 +${fmtUnit(r.unrealizedUnit)} (納${r.bufPct}%: +${fmtUnit(r.unrealizedBuf)})</div>`;
            } else if (r.unrealizedUnit > 0) {
                uLine = `<div style="font-size:10.5px; color:#64748b;">未實現 +${fmtUnit(r.unrealizedUnit)} (未納入)</div>`;
            } else if (r.unrealizedUnit < 0) {
                uLine = `<div style="font-size:10.5px; color:#be123c;">未實現 ${fmtUnit(r.unrealizedUnit)} (不加分)</div>`;
            }
        }

        // 合併至水庫欄的續航力徽章
        const runwayInline = r.runwayYears !== null
            ? `<span style="margin-left:5px; padding:1px 6px; border-radius:4px; background:#f1f5f9; color:#334155; font-size:11px; font-weight:800;">${r.runwayYears.toFixed(1)}年 (${r.runwayPeriods.toFixed(1)}${escapeHtml(r.unitLabel)})</span>`
            : '';
        const latestPeriodHint = ((r.isCliffDropped || r.isNotableDrop) && r.latestRunwayPeriods !== null && r.latestRunwayPeriods > 0)
            ? `<div style="font-size:10px; color:#db2777; font-weight:700;">按新息約 ${r.latestRunwayPeriods.toFixed(1)} ${escapeHtml(r.unitLabel)}</div>`
            : '';

        const navBadge = r.navUnit > 0
            ? `<span style="display:inline-block; padding:1px 6px; border-radius:4px; background:#ecfdf5; border:1px solid #a7f3d0; color:#065f46; font-size:11px; font-weight:800; font-family:ui-monospace,monospace;">淨值 ${fmtUnit(r.navUnit)}</span>`
            : '';
        const holdingBadges = (r.inSys07 ? '<span style="margin-left:4px; padding:1px 5px; border-radius:4px; background:#fef3c7; color:#92400e; font-size:10px; font-weight:800;">持股</span>' : '')
            + (r.inSim ? '<span style="margin-left:3px; padding:1px 5px; border-radius:4px; background:#e0e7ff; color:#3730a3; font-size:10px; font-weight:800;">組合</span>' : '');

        const latestYieldTag = r.latestYieldPct !== null ? ` <span style="color:#0f766e; font-weight:700;">(${r.latestYieldPct.toFixed(1)}%)</span>` : '';
        const yr1YieldTag = r.yr1YieldPct !== null ? ` <span style="color:#1d4ed8; font-weight:700;">(${r.yr1YieldPct.toFixed(1)}%)</span>` : '';
        const upcomingBadge = r.isUpcomingLatest ? `<span class="s8r-upcoming-tag">預告</span>` : '';

        let safeLine = '';
        if (r.safeDivCeiling !== null && r.latestDiv > 0) {
            if (r.safeDropPct <= -15) {
                safeLine = `<div style="font-size:11px; color:#be123c; font-weight:700;">安全上限 ${fmtDiv(r.safeDivCeiling)} (${Math.round(r.safeDropPct)}%)</div>`;
            } else {
                safeLine = `<div style="font-size:10.5px; color:#15803d;">安全上限 ${fmtDiv(r.safeDivCeiling)} (充裕)</div>`;
            }
        }

        const specialTagHtml = r.isCliffDropped
            ? `<div style="margin-top:3px;"><span class="s8r-tag-cliff" style="margin-bottom:0;">💥 斷崖砍息 (${Math.round(r.spikePct)}%)</span></div>`
            : (r.isPreBomb
                ? `<div style="margin-top:3px;"><span class="s8r-tag-bomb" style="margin-bottom:0;">💣 事前未爆彈</span></div>`
                : (r.isNotableDrop
                    ? `<div style="margin-top:3px;"><span class="s8r-tag-drop">↘ 顯著縮水 (${Math.round(r.spikePct)}%)</span></div>`
                    : ''));

        const displayReasons = r.reasons.slice(0, 3);

        // 全新主視覺欄：近 4 期微型長條波形 ＋ 最新兩期落差 ＋ 偏離倍數 ＋ 4 期金額鏈
        const trajHtml = (() => {
            const pts = Array.isArray(r.recent4) ? r.recent4 : [];
            if (pts.length === 0) return `<span style="font-size:11px; color:#94a3b8;">尚無配息紀錄</span>`;

            // 決定最新一期強調色（斷崖砍息用高飽和螢光桃紅 #e6007a！）
            const latestCol = r.isCliffDropped ? '#e6007a'
                : (r.qoqPct !== null && r.qoqPct <= -60 ? '#e6007a'
                : (r.qoqDiff !== null && r.qoqDiff < -0.0001 ? '#be123c'
                : (r.spikeRatio !== null && r.spikeRatio >= 1.35 ? '#dc2626'
                : (r.qoqDiff !== null && r.qoqDiff > 0.0001 ? '#ea580c' : '#15803d'))));
            const baseBarCol = r.isCliffDropped ? '#f9a8d4'
                : (r.level === 'high' ? '#fca5a5'
                : (r.level === 'warn' ? '#fdba74'
                : (r.level === 'healthy' ? '#86efac' : '#93c5fd')));

            const maxV = Math.max(0.0001, ...pts.map(pt => pt.div));
            const sparkCols = pts.map((pt, idx) => {
                const isLast = idx === pts.length - 1;
                const hPx = Math.max(3, Math.round((pt.div / maxV) * 24));
                const shortV = pt.div >= 1 ? pt.div.toFixed(2).replace(/0$/, '') : pt.div.toFixed(2);
                return `<div class="s8r-spark-col" title="${escapeHtml(pt.exDate)}：$${pt.div.toFixed(3)}">
                    <span class="s8r-spark-val" style="${isLast ? `color:${latestCol}; font-weight:800;` : ''}">${shortV}</span>
                    <div class="s8r-spark-bar" style="height:${hPx}px; background:${isLast ? latestCol : baseBarCol};"></div>
                </div>`;
            }).join('');

            let diffTop = '';
            if (r.isFirstDiv || r.prevDiv === null || r.qoqDiff === null) {
                diffTop = `<div style="font-size:11px; color:#94a3b8; font-weight:700;">首配（無上期）</div>`;
            } else {
                const sign = r.qoqDiff > 0 ? '+' : (r.qoqDiff < 0 ? '-' : '');
                const diffStr = `${sign}${fmtDiv(Math.abs(r.qoqDiff))}`;
                const pctStr = r.qoqPct !== null ? `${r.qoqPct > 0 ? '+' : ''}${r.qoqPct.toFixed(1)}%` : '--';
                const spStr = r.spikeRatio !== null ? `<span class="s8r-ratio-chip" title="對比${escapeHtml(BASIS_DEFS[uiState.basis].short)}之偏離倍數">偏離 ${r.spikeRatio.toFixed(2)}x</span>` : '';
                diffTop = `<div style="font-size:12px; font-weight:800; color:${latestCol}; white-space:nowrap;">${diffStr} (${pctStr})${spStr}</div>`;
            }

            const latestPillStyle = r.isCliffDropped
                ? 'background:#e6007a; color:#ffffff; border-color:#be185d;'
                : (latestCol === '#dc2626' || latestCol === '#be123c'
                    ? 'background:#fee2e2; color:#b91c1c; border-color:#fca5a5;'
                    : (latestCol === '#ea580c'
                        ? 'background:#ffedd5; color:#c2410c; border-color:#fdba74;'
                        : 'background:#dcfce7; color:#15803d; border-color:#86efac;'));

            const stepPillsHtml = pts.map((pt, idx) => {
                const isLast = idx === pts.length - 1;
                const vStr = pt.div >= 1 ? pt.div.toFixed(2) : (pt.div >= 0.1 ? pt.div.toFixed(2) : pt.div.toFixed(3));
                return isLast
                    ? `<span class="s8r-step-pill is-latest" style="${latestPillStyle}" title="${escapeHtml(pt.exDate)}：$${pt.div.toFixed(3)}">${vStr}</span>${pt.isUpcoming ? `<span class="s8r-upcoming-tag">預告</span>` : ''}`
                    : `<span class="s8r-step-pill" title="${escapeHtml(pt.exDate)}：$${pt.div.toFixed(3)}">${vStr}</span>`;
            }).join('<span class="s8r-step-arr">›</span>');

            const minV = Math.min(...pts.map(pt => pt.div));
            const rangeMeta = pts.length >= 2
                ? `<div style="font-size:10px; color:#64748b; margin-top:2.5px;">近${pts.length}期區間 ${fmtDiv(minV)} ～ ${fmtDiv(maxV)}</div>`
                : '';

            return `
                <div class="s8r-traj-wrap">
                    <div class="s8r-spark">${sparkCols}</div>
                    <div style="min-width:0;">
                        ${diffTop}
                        <div class="s8r-step-row">${stepPillsHtml}</div>
                        ${rangeMeta}
                    </div>
                </div>
            `;
        })();

        return `
            <tr>
                <td>
                    <span class="s8r-badge" style="background:${lm.bg}; color:${lm.color}; border-color:${lm.border};">${escapeHtml(lm.label)}${r.riskScore >= 0 ? ` · ${r.riskScore}分` : ''}</span>
                    ${specialTagHtml}
                    <div>${displayReasons.map(rs => `<span class="s8r-reason-chip">${escapeHtml(rs)}</span>`).join('')}</div>
                </td>
                <td>
                    <div style="font-weight:800; color:#111827;">${escapeHtml(r.code)} ${escapeHtml(r.name)}${holdingBadges}</div>
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:2px;">
                        ${navBadge}
                        <span style="font-size:11px; color:#64748b;">${escapeHtml(r.etfTypeLabel)} ｜ ${escapeHtml(r.freqLabel)}${r.scaleYi > 0 ? ` ｜ ${r.scaleYi.toFixed(0)}億` : ''}</span>
                    </div>
                </td>
                <td>
                    <div>${r.bufPct > 0 ? '有效' : 'A+B'}：${effStr}${runwayInline}</div>
                    <div style="font-size:11px; color:#64748b;">${aStr} ＋ ${bStr}</div>
                    ${uLine}
                    ${latestPeriodHint}
                </td>
                <td>
                    <div>近1期 <strong>${fmtDiv(r.latestDiv)}</strong>${latestYieldTag}${upcomingBadge} <span style="font-size:10.5px; color:#64748b;">${escapeHtml(r.latestExDate || '--')}</span></div>
                    ${safeLine}
                    <div style="font-size:11px; color:#475569;">近1年 <strong>${fmtDiv(r.yr1DivSum)}</strong>${yr1YieldTag} <span style="font-size:10px; color:#64748b;">(${r.yr1DivCount}期 · ${escapeHtml(BASIS_DEFS[uiState.basis].short)} ${fmtDiv(r.baseDiv)})</span></div>
                </td>
                <td>${trajHtml}</td>
                <td>
                    <div style="font-weight:800; color:${lm.color};">${burnText}</div>
                    ${r.burnRatePct !== null ? `<div class="s8r-bar-track"><div class="s8r-bar-fill" style="width:${barW}%; background:${lm.bar};"></div></div>` : ''}
                    ${r.singleBurnRatePct !== null && r.singleBurnRatePct < 999 ? `<div style="font-size:10.5px; color:#64748b;">單期 ${r.singleBurnRatePct.toFixed(1)}%</div>` : ''}
                </td>
                <td style="width:62px;">
                    <div style="display:flex; flex-direction:column; gap:4px; align-items:stretch;">
                        <button type="button" class="s8r-act-btn" style="padding:3px 6px; font-size:11px; text-align:center;" onclick="window.openCatalogDetailModal && openCatalogDetailModal('${escapeHtml(r.code)}', '${escapeHtml(r.name)}')">明細</button>
                        <button type="button" class="s8r-act-btn" style="padding:3px 6px; font-size:11px; text-align:center;" onclick="window.openCatalogPortfolioPopover ? openCatalogPortfolioPopover(event, '${escapeHtml(r.code)}') : (window.sys08QuickWatchOrAddTarget && sys08QuickWatchOrAddTarget('${escapeHtml(r.code)}'))">＋組合</button>
                    </div>
                </td>
            </tr>
        `;
    }

    // ---------- 主視圖渲染 ----------
    async function renderRadarView() {
        saveRadarUiState();
        ensureStyles();
        const container = document.getElementById('radarView');
        if (!container) return;

        if (!_divDataLoaded) {
            container.innerHTML = `<div style="padding:28px; text-align:center; color:#52635b; font-weight:700;">⏳ 正在載入全市場水庫與歷期除息資料庫...</div>`;
            await ensureDividendDatabases();
        }

        const { all } = buildEvaluatedRows();

        // 先依檢視範圍過濾（供 KPI 與分類摘要統計）
        const scoped = all.filter(r => {
            if (uiState.scope === 'sys07') return r.inSys07;
            if (uiState.scope === 'sim') return r.inSim;
            return true;
        });

        const counts = { high: 0, warn: 0, healthy: 0, low: 0, nodata: 0 };
        scoped.forEach(r => { counts[r.level] = (counts[r.level] || 0) + 1; });
        const radarPill = document.getElementById('sys08RadarHighCountPill');
        if (radarPill && uiState.scope === 'all') {
            const alertCnt = counts.high + counts.warn;
            radarPill.textContent = alertCnt > 0 ? `${alertCnt} 警戒` : `${scoped.length} 檔`;
        }
        const validTotal = counts.high + counts.warn + counts.healthy + counts.low;

        // 依 ETF 種類計算橫向摘要
        const typeStats = ETF_TYPES.filter(t => t.key !== 'all').map(t => {
            const sub = scoped.filter(r => r.etfTypeKey === t.key && r.level !== 'nodata');
            const highCnt = sub.filter(r => r.level === 'high').length;
            const warnCnt = sub.filter(r => r.level === 'warn').length;
            const avgAb = sub.length > 0 ? sub.reduce((s, r) => s + toNum(r.effectiveAbUnit, 0), 0) / sub.length : 0;
            const avgRunY = sub.length > 0 ? sub.reduce((s, r) => s + toNum(r.runwayYears, 0), 0) / sub.length : 0;
            const validBurn = sub.filter(r => r.burnRatePct !== null && r.burnRatePct < 999);
            const avgBurn = validBurn.length > 0 ? validBurn.reduce((s, r) => s + r.burnRatePct, 0) / validBurn.length : 0;
            return { key: t.key, label: t.label, count: sub.length, highCnt, warnCnt, avgAb, avgRunY, avgBurn };
        }).filter(s => s.count > 0);

        // 自動事前未爆彈＆已斷崖砍息統計（全市場＋既有持股優先偵測）
        const allPreBombs = all.filter(r => r.isPreBomb).sort((a, b) => (b.bombScore - a.bombScore) || a.code.localeCompare(b.code));
        const sys07PreBombs = allPreBombs.filter(r => r.inSys07);
        const scopedPreBombs = scoped.filter(r => r.isPreBomb);
        const scopedCliffDropped = scoped.filter(r => r.isCliffDropped);

        // 套用全部篩選條件
        const q = uiState.query.trim().toUpperCase();
        const filtered = scoped.filter(r => {
            if (uiState.scope === 'all' && uiState.hideNoData && r.level === 'nodata' && uiState.level !== 'nodata') return false;
            if (uiState.specialFilter === 'pre_bomb' && !r.isPreBomb) return false;
            if (uiState.specialFilter === 'cliff_dropped' && !r.isCliffDropped) return false;
            if (uiState.etfType !== 'all' && r.etfTypeKey !== uiState.etfType) return false;
            if (uiState.level !== 'all' && r.level !== uiState.level) return false;
            if (q && !(r.code.includes(q) || r.name.toUpperCase().includes(q) || r.providerName.toUpperCase().includes(q))) return false;
            return true;
        });

        const sorted = sortRows(filtered);
        const totalPages = Math.max(1, Math.ceil(sorted.length / uiState.pageSize));
        if (uiState.page > totalPages) uiState.page = totalPages;

        const sortArrow = (k) => uiState.sortKey === k ? (uiState.sortDir === 'desc' ? ' ▼' : ' ▲') : '';
        const theadHtml = `
            <thead>
                <tr>
                    <th onclick="Sys08DividendRadar.setSort('riskScore')">綜合風險燈號與原因${sortArrow('riskScore')}</th>
                    <th onclick="Sys08DividendRadar.setSort('code')">ETF 標的／最新淨值${sortArrow('code')}</th>
                    <th onclick="Sys08DividendRadar.setSort('abUnit')">有效水庫 ＆ 續航力 (${uiState.unrealizedPct}%U)${sortArrow('abUnit')}</th>
                    <th>最新配息 ＆ 安全上限</th>
                    <th onclick="Sys08DividendRadar.setSort('qoqPct')" title="近 4 期實際配息軌跡（含已公告之最新預告）＋ 上期與本期差額及漲跌幅 %（點擊可依單期漲跌幅排序）">近 4 期配息軌跡 ＆ 落差${sortArrow('qoqPct')}</th>
                    <th onclick="Sys08DividendRadar.setSort('burnRate')" title="年化水庫消耗率 = 近1年實配總額 ÷ 有效水庫 × 100%（跨頻率公平比較）">年化消耗率<span class="s8r-qmark">?</span>${sortArrow('burnRate')}</th>
                    <th>操作</th>
                </tr>
            </thead>
        `;

        let bodySectionHtml = '';
        if (sorted.length === 0) {
            bodySectionHtml = `<div style="padding:28px; text-align:center; color:#64748b; font-weight:700;">目前篩選條件下無符合標的 <button type="button" class="s8r-act-btn" style="margin-left:8px; border-color:#1b4332; color:#1b4332;" onclick="Sys08DividendRadar.resetFilters()">↺ 清除全部篩選</button></div>`;
        } else if (uiState.viewMode === 'by_type') {
            const groups = ETF_TYPES.filter(t => t.key !== 'all').map(t => ({
                ...t,
                rows: sorted.filter(r => r.etfTypeKey === t.key)
            })).filter(g => g.rows.length > 0);

            bodySectionHtml = groups.map(g => {
                const hi = g.rows.filter(r => r.level === 'high').length;
                const avgR = g.rows.filter(r => r.runwayYears !== null);
                const avgRunY = avgR.length > 0 ? (avgR.reduce((s, r) => s + r.runwayYears, 0) / avgR.length).toFixed(1) : '--';
                return `
                    <div class="s8r-group-hdr">
                        <span>📂 ${escapeHtml(g.label)}（${g.rows.length} 檔）</span>
                        <span style="font-size:11.5px;">高危超發：<strong style="color:#b91c1c;">${hi} 檔</strong> ｜ 組內平均續航：<strong>${avgRunY} 年</strong></span>
                    </div>
                    <div class="s8r-table-scroll">
                        <table class="s8r-table">${theadHtml}<tbody>${g.rows.map(renderRowHtml).join('')}</tbody></table>
                    </div>
                `;
            }).join('');
        } else {
            const startIdx = (uiState.page - 1) * uiState.pageSize;
            const pageRows = sorted.slice(startIdx, startIdx + uiState.pageSize);
            bodySectionHtml = `
                <div class="s8r-table-scroll">
                    <table class="s8r-table">${theadHtml}<tbody>${pageRows.map(renderRowHtml).join('')}</tbody></table>
                </div>
                <div class="s8r-pager">
                    <span>顯示第 ${startIdx + 1}～${Math.min(sorted.length, startIdx + pageRows.length)} 筆，共 ${sorted.length} 檔（有效財報標的 ${validTotal} 檔，未列入／不配息 ${counts.nodata} 檔）</span>
                    <div style="display:flex; gap:6px; align-items:center;">
                        <button type="button" class="s8r-act-btn" ${uiState.page <= 1 ? 'disabled' : ''} onclick="Sys08DividendRadar.setPage(${uiState.page - 1})">上一頁</button>
                        <strong>${uiState.page} / ${totalPages}</strong>
                        <button type="button" class="s8r-act-btn" ${uiState.page >= totalPages ? 'disabled' : ''} onclick="Sys08DividendRadar.setPage(${uiState.page + 1})">下一頁</button>
                    </div>
                </div>
            `;
        }

        // v3.40 一體化精簡雙列指揮列（將原本 4 大塊 ~405px 壓縮至 ~94px，表格表頭與多筆明細一進頁直接進視野）
        const kpiPillsHtml = ['high', 'warn', 'healthy', 'low'].map(lv => {
            const m = LEVEL_META[lv];
            const pct = validTotal > 0 ? ((counts[lv] / validTotal) * 100).toFixed(0) : '0';
            const activeCls = uiState.level === lv ? ' is-active' : '';
            const shortLbl = lv === 'high' ? '🔴 高危 (75-100分)' : (lv === 'warn' ? '🟠 警戒 (50-74分)' : (lv === 'healthy' ? '🟢 健康 (25-49分)' : '🔵 保守 (0-24分)'));
            const tip = lv === 'high' ? '綜合風險 75～100 分：續航見底或最新期嚴重暴衝透支'
                : (lv === 'warn' ? '綜合風險 50～74 分：水庫消耗偏快、已實現 A 偏薄或配息明顯拉高'
                : (lv === 'healthy' ? '綜合風險 25～49 分：有效水庫與配息節奏匹配、續航穩健' : '綜合風險 0～24 分：厚水庫緩衝或配息克制'));
            return `
                <button type="button" class="s8r-kpi-pill${activeCls}" style="background:${m.bg}; color:${m.color}; border-color:${m.border};" title="${tip}" onclick="Sys08DividendRadar.toggleLevel('${lv}')">
                    <span>${shortLbl}</span>
                    <span style="font-size:13px;">${counts[lv]}</span>
                </button>
            `;
        }).join('');

        const holdingPillHtml = sys07PreBombs.length > 0
            ? `<button type="button" class="s8r-status-pill is-danger" onclick="Sys08DividendRadar.jumpToHoldingBombs()" title="點擊立即檢視你的持股未爆彈">⚠️ 持股未爆彈 ${sys07PreBombs.length} 檔</button>`
            : `<span class="s8r-status-pill is-safe" style="cursor:default;">✅ 持股安全 (0)</span>`;
        const marketPillHtml = `<button type="button" class="s8r-status-pill ${allPreBombs.length > 0 ? 'is-warn' : 'is-safe'}" onclick="Sys08DividendRadar.toggleSpecial('pre_bomb')" title="點擊切換事前未爆彈篩選">💣 全市場未爆彈 ${allPreBombs.length}</button>`;

        // 展開抽屜內容：4 張未爆彈預覽卡 ＋ 4 格 ETF 種類摘要（預設收合，需要時一鍵展開）
        const previewBombs = [...sys07PreBombs, ...allPreBombs.filter(r => !r.inSys07)].slice(0, 4);
        const bombCardsHtml = previewBombs.length > 0
            ? `<div class="s8r-bomb-cards" style="margin-top:0;">${previewBombs.map(r => `
                <button type="button" class="s8r-bomb-mini${r.inSys07 ? ' is-holding' : ''}" onclick="window.openCatalogDetailModal && openCatalogDetailModal('${escapeHtml(r.code)}', '${escapeHtml(r.name)}')">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                        <strong style="font-size:12px; color:#111827;">${escapeHtml(r.code)} ${escapeHtml(r.name)}${r.inSys07 ? ' <span style="padding:1px 4px; border-radius:3px; background:#fef3c7; color:#92400e; font-size:9.5px;">持股</span>' : ''}</strong>
                        <span style="padding:1px 6px; border-radius:999px; background:#ffe4e6; color:#be123c; font-size:10px; font-weight:800; white-space:nowrap;">風險 ${r.riskScore}分</span>
                    </div>
                    <div style="font-size:11px; color:#475569; margin-top:3px;">
                        最新 <strong style="color:#111827;">${fmtDiv(r.latestDiv)}</strong> → 安全上限 <strong style="color:#be123c;">${fmtDiv(r.safeDivCeiling)}</strong>${r.safeDropPct < 0 ? ` <span style="color:#be123c; font-weight:700;">(${Math.round(r.safeDropPct)}%)</span>` : ''}
                    </div>
                </button>
            `).join('')}</div>`
            : `<div style="font-size:11.5px; color:#15803d; font-weight:700;">目前未實現緩衝 (${uiState.unrealizedPct}%) 口徑下，無命中事前未爆彈紅線之標的。</div>`;

        const catStripHtml = typeStats.map(s => `
            <div class="s8r-cat-box${uiState.etfType === s.key ? ' is-active' : ''}" style="padding:6px 9px;" onclick="Sys08DividendRadar.setFilter('etfType', '${uiState.etfType === s.key ? 'all' : s.key}')">
                <div class="s8r-cat-head" style="font-size:11.5px;">
                    <span>${escapeHtml(s.label)}（${s.count}檔）</span>
                    <span style="color:${s.highCnt > 0 ? '#b91c1c' : '#15803d'};">高危 ${s.highCnt}</span>
                </div>
                <div class="s8r-cat-meta" style="font-size:10.5px;">
                    <span>均水庫 ${fmtUnit(s.avgAb)}</span>
                    <span>均續航 ${s.avgRunY.toFixed(1)}年</span>
                    <span>年化消耗 ${s.avgBurn.toFixed(0)}%</span>
                </div>
            </div>
        `).join('');

        const drawerHtml = uiState.bombBannerOpen ? `
            <div class="s8r-drawer">
                ${bombCardsHtml}
                ${typeStats.length > 0 ? `<div class="s8r-cat-strip" style="margin-top:0;">${catStripHtml}</div>` : ''}
            </div>
        ` : '';

        container.innerHTML = `
            <div class="s8r-cmd-shell">
                <div class="s8r-cmd-row">
                    <div class="s8r-cmd-group">${kpiPillsHtml}</div>
                    <div class="s8r-cmd-group">
                        ${holdingPillHtml}
                        ${marketPillHtml}
                        <button type="button" class="s8r-act-btn" onclick="Sys08DividendRadar.toggleBombBanner()" title="展開或收合未爆彈預覽卡與各類 ETF 統計摘要">${uiState.bombBannerOpen ? '收合快報 ▲' : '快報／分類 ▾'}</button>
                    </div>
                </div>

                ${drawerHtml}

                <div class="s8r-cmd-row" style="border-top:1px solid #ece7df; padding-top:6px;">
                    <div class="s8r-cmd-group">
                        <select class="s8r-select" title="檢視範圍" onchange="Sys08DividendRadar.setFilter('scope', this.value)">
                            <option value="all"${uiState.scope === 'all' ? ' selected' : ''}>🌐 全部收錄</option>
                            <option value="sys07"${uiState.scope === 'sys07' ? ' selected' : ''}>💼 既有持股 (SYS_07)</option>
                            <option value="sim"${uiState.scope === 'sim' ? ' selected' : ''}>🧪 目前模擬組合</option>
                        </select>
                        <select class="s8r-select" title="ETF 種類" onchange="Sys08DividendRadar.setFilter('etfType', this.value)">
                            ${ETF_TYPES.map(t => `<option value="${t.key}"${uiState.etfType === t.key ? ' selected' : ''}>📂 ${escapeHtml(t.label)}</option>`).join('')}
                        </select>
                        <select class="s8r-select" title="配息對比基準" onchange="Sys08DividendRadar.setFilter('basis', this.value)">
                            ${Object.keys(BASIS_DEFS).map(bk => `<option value="${bk}"${uiState.basis === bk ? ' selected' : ''}>📊 ${escapeHtml(BASIS_DEFS[bk].label)}</option>`).join('')}
                        </select>
                        <select class="s8r-select" title="未實現資本利得緩衝係數（僅納正數、虧損不加分）" onchange="Sys08DividendRadar.setUnrealizedPct(Number(this.value))">
                            ${UNREALIZED_PRESETS.map(pr => `<option value="${pr.pct}"${uiState.unrealizedPct === pr.pct ? ' selected' : ''}>🛡️ 緩衝 ${escapeHtml(pr.label)}</option>`).join('')}
                        </select>

                        <button type="button" class="s8r-pill s8r-pill-bomb${uiState.specialFilter === 'pre_bomb' ? ' is-active' : ''}" onclick="Sys08DividendRadar.toggleSpecial('pre_bomb')">💣 未爆彈 (${scopedPreBombs.length})</button>
                        <button type="button" class="s8r-pill s8r-pill-cliff${uiState.specialFilter === 'cliff_dropped' ? ' is-active' : ''}" onclick="Sys08DividendRadar.toggleSpecial('cliff_dropped')">💥 斷崖砍息 (${scopedCliffDropped.length})</button>
                        <button type="button" class="s8r-pill${uiState.viewMode === 'by_type' ? ' is-active' : ''}" onclick="Sys08DividendRadar.setFilter('viewMode', '${uiState.viewMode === 'by_type' ? 'flat' : 'by_type'}')">${uiState.viewMode === 'by_type' ? '📋 切換排行' : '📂 依類分組'}</button>
                    </div>

                    <div class="s8r-cmd-group">
                        <input type="text" class="s8r-search-sm" placeholder="🔍 搜尋代號／名稱..." value="${escapeHtml(uiState.query)}" oninput="Sys08DividendRadar.setSearch(this.value)">
                        <label style="font-size:11px; font-weight:700; color:#475569; display:inline-flex; align-items:center; gap:3px; cursor:pointer; white-space:nowrap;">
                            <input type="checkbox" ${uiState.hideNoData ? 'checked' : ''} onchange="Sys08DividendRadar.setFilter('hideNoData', this.checked)">隱無財報
                        </label>
                        ${(uiState.level !== 'all' || uiState.specialFilter !== 'all' || uiState.etfType !== 'all' || uiState.query) ? `<button type="button" class="s8r-act-btn" style="border-color:#dc2626; color:#b91c1c; background:#fef2f2;" onclick="Sys08DividendRadar.resetFilters()" title="清除燈號、未爆彈、種類與搜尋篩選">↺ 清除篩選</button>` : ''}
                        <button type="button" class="s8r-formula-btn" style="padding:4px 9px; font-size:11.5px;" onclick="Sys08DividendRadar.openFormulaModal()">📖 公式基準</button>
                    </div>
                </div>
            </div>

            <div class="s8r-table-wrap">${bodySectionHtml}</div>
        `;
    }

    function setFilter(key, val) {
        uiState[key] = val;
        if (key === 'scope') {
            uiState.level = 'all';
            uiState.specialFilter = 'all';
            uiState.etfType = 'all';
            uiState.query = '';
        }
        uiState.page = 1;
        renderRadarView();
    }

    function resetFilters() {
        uiState.level = 'all';
        uiState.specialFilter = 'all';
        uiState.etfType = 'all';
        uiState.query = '';
        uiState.page = 1;
        renderRadarView();
    }

    function setUnrealizedPct(pct) {
        const v = Number(pct);
        uiState.unrealizedPct = [0, 10, 20, 30].includes(v) ? v : 20;
        try { if (typeof localStorage !== 'undefined') localStorage.setItem('sys08_radar_unrealized_pct', String(uiState.unrealizedPct)); } catch (_) {}
        uiState.page = 1;
        renderRadarView();
    }

    function toggleLevel(lv) {
        uiState.level = (uiState.level === lv) ? 'all' : lv;
        if (uiState.level !== 'all') uiState.specialFilter = 'all';
        uiState.page = 1;
        renderRadarView();
    }

    function toggleSpecial(spKey) {
        uiState.specialFilter = (uiState.specialFilter === spKey) ? 'all' : spKey;
        if (uiState.specialFilter !== 'all') uiState.level = 'all';
        uiState.page = 1;
        renderRadarView();
    }

    function toggleBombBanner() {
        uiState.bombBannerOpen = !uiState.bombBannerOpen;
        renderRadarView();
    }

    function jumpToHoldingBombs() {
        uiState.scope = 'sys07';
        uiState.specialFilter = 'pre_bomb';
        uiState.level = 'all';
        uiState.page = 1;
        renderRadarView();
    }

    function setSearch(val) {
        uiState.query = String(val || '');
        uiState.page = 1;
        renderRadarView();
    }

    function setSort(key) {
        if (uiState.sortKey === key) {
            uiState.sortDir = uiState.sortDir === 'desc' ? 'asc' : 'desc';
        } else {
            uiState.sortKey = key;
            uiState.sortDir = (key === 'code') ? 'asc' : 'desc';
        }
        uiState.page = 1;
        renderRadarView();
    }

    function setPage(p) {
        uiState.page = Math.max(1, parseInt(p, 10) || 1);
        renderRadarView();
    }

    function init(host) {
        _host = host || null;
        ensureDividendDatabases();
    }

    global.Sys08DividendRadar = {
        VERSION,
        init,
        renderRadarView,
        openFormulaModal,
        setFilter,
        resetFilters,
        setUnrealizedPct,
        toggleLevel,
        toggleSpecial,
        toggleBombBanner,
        jumpToHoldingBombs,
        setSearch,
        setSort,
        setPage,
        _internal: {
            getMergedDividendsForCode,
            computeDividendBenchmark,
            evaluateEtfRisk
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);
