/**
 * sys04-debt-sim.js — SYS_04 未來負債自動遞減引擎 & 互動式負債還款／淨資產沙盒模擬器 (v3.34)
 * 兩層架構：
 *   Layer 1（主表未來月份自動遞減推演，預設開啟、可一鍵開關）：
 *     - 僅針對「未來未結帳月份（> 當月 YYYY-MM）」且「該格無手動明細」的 AssetPledge / AssetLoan 生效。
 *     - 質押負債自動依該月 Cat12（借出）與 Cat13（還本）逐月遞減；借貸負債依 SYS_14 攤還表逐月扣減本金。
 *     - 純動態顯示推演，絕不寫入 detailsData，已結帳與歷史月份 100% 鎖定不受影響。
 *   Layer 2（純沙盒互動模擬器）：
 *     - 從各年度「淨資產試算」表頭或質押／借貸明細彈窗一鍵開啟。
 *     - 支援 1 / 2 / 3 / 5 / 10 年區間（預設 2 年，或自動涵蓋點擊年度）、每月加碼還本、單筆大額還款、
 *       高利率／小額優先清償策略、股票現值年化報酬率與現金水位扣減／外部資金切換。
 *     - 即時重算逐月利息與總省息、4 張對比 KPI 卡、Chart.js 基準 vs 模擬曲線、逐月明細對照表。
 * 規範：純前端零污染、100% 純 IndexedDB 相容、零 backdrop-filter: blur、支援全站主題高對比。
 */
(function (global) {
    'use strict';

    const VERSION = '3.48.2';
    const ROLLDOWN_LS_KEY = 'sys04_future_debt_rolldown_v1';
    const SIM_STATE_KEY = 'SYS04_DEBT_SIM_STATE_V1';
    let _stateHydrated = false;
    let _savedTemplateYear = 0;
    const IDB_DB_NAME = 'LifeStyleArchitectureDB';
    const IDB_STORE_NAME = 'financial_modules_store';
    const KEY_SYS09 = 'pledge_calculator_state_v8';
    const KEY_SYS14 = 'REAL_ESTATE_PORTFOLIO_DATA_V1';

    let _host = null;
    let _rollDownEnabled = true;
    let _sys09Cache = { loaded: false, pledges: [], weightedRate: 2.5, totalBal: 0 };
    let _sys14Cache = {
        loaded: false,
        hasData: false,
        loans: [],          // 正規化後的房貸＋信貸清單（供沙盒模擬使用）
        monthlyPrinMap: {}, // 'YYYY-MM' -> 該月預定償還本金合計（供主表 Layer 1 遞減使用）
        monthlyIntMap: {},  // 'YYYY-MM' -> 該月預定利息合計
        totalBal: 0
    };
    let _simChartInstance = null;
    let _currentChartTab = 'debt'; // 'debt' | 'networth' | 'cash'
    let _lastSimState = null;
    let _tableGranularity = 'auto'; // 'auto' | 'monthly' | 'yearly'
    let _exceptionIncomes = []; // [{ id, name, ym, amount }]

    // ---------- 基礎工具 ----------
    function toNum(v) {
        if (typeof v === 'number') return isFinite(v) ? v : 0;
        const n = parseFloat(String(v ?? '').replace(/,/g, '').trim());
        return isFinite(n) ? n : 0;
    }

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function fmtMoney(v, withSign) {
        const n = Math.round(Number(v) || 0);
        if (n === 0) return '$0';
        if (withSign) return (n > 0 ? '+$' : '-$') + Math.abs(n).toLocaleString();
        return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString();
    }

    function fmtWan(v) {
        const n = Number(v) || 0;
        const sign = n < 0 ? '-' : '';
        const abs = Math.abs(n);
        if (abs >= 1e8) return `${sign}$${(abs / 1e8).toFixed(2)}億`;
        if (abs >= 1e4) return `${sign}$${(abs / 1e4).toFixed(abs >= 1e6 ? 0 : 1)}萬`;
        return `${sign}$${Math.round(abs).toLocaleString()}`;
    }

    function getTodayYM() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }

    function ymFromYearMonth(yearNum, monthIndex) {
        return `${String(yearNum).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}`;
    }

    function addMonthsYM(baseYM, offset) {
        const parts = String(baseYM || getTodayYM()).split('-').map(x => parseInt(x, 10));
        const tot = parts[0] * 12 + (parts[1] - 1) + offset;
        const y = Math.floor(tot / 12);
        const m = (tot % 12) + 1;
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    }

    function diffMonthsYM(fromYM, toYM) {
        const a = String(fromYM).split('-').map(x => parseInt(x, 10));
        const b = String(toYM).split('-').map(x => parseInt(x, 10));
        return (b[0] - a[0]) * 12 + (b[1] - a[1]);
    }

    function calcPmt(bal, r, rem) {
        if (rem <= 0 || bal <= 0) return 0;
        if (r <= 0) return bal / rem;
        const f = Math.pow(1 + r, rem);
        return (bal * r * f) / (f - 1);
    }

    function isValidDateStr(s) {
        return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
    }

    function addMonthsPayDay(startIso, offset, payDay, fallbackYM) {
        const base = isValidDateStr(startIso) ? startIso.trim() : `${fallbackYM || getTodayYM()}-01`;
        const [y0, m0, d0] = base.split('-').map(n => parseInt(n, 10));
        const totM = y0 * 12 + (m0 - 1) + offset;
        const y = Math.floor(totM / 12);
        const m = (totM % 12) + 1;
        const dd = Math.min(28, Math.max(1, parseInt(payDay, 10) || d0 || 15));
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }

    // ---------- IndexedDB 讀取層（純 IDB 相容） ----------
    function readRawFromNativeIdb(key, timeoutMs = 2500) {
        return new Promise((resolve) => {
            if (typeof indexedDB === 'undefined') { resolve(null); return; }
            let settled = false;
            let dbRef = null;
            const done = (val) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { if (dbRef) dbRef.close(); } catch (e) {}
                resolve(val);
            };
            const timer = setTimeout(() => done(null), timeoutMs);
            try {
                const req = indexedDB.open(IDB_DB_NAME);
                req.onerror = () => done(null);
                req.onblocked = () => done(null);
                req.onsuccess = () => {
                    dbRef = req.result;
                    if (!dbRef || !dbRef.objectStoreNames || !dbRef.objectStoreNames.contains(IDB_STORE_NAME)) {
                        done(null);
                        return;
                    }
                    try {
                        const tx = dbRef.transaction(IDB_STORE_NAME, 'readonly');
                        const store = tx.objectStore(IDB_STORE_NAME);
                        const getReq = store.get(key);
                        getReq.onsuccess = () => done(getReq.result !== undefined ? getReq.result : null);
                        getReq.onerror = () => done(null);
                        tx.onerror = () => done(null);
                        tx.onabort = () => done(null);
                    } catch (e) {
                        done(null);
                    }
                };
            } catch (e) {
                done(null);
            }
        });
    }

    async function readJsonFromStorage(key) {
        let raw = null;
        try {
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                raw = await global.AppStorage.getItem(key);
            }
        } catch (e) {}
        if (raw === null || raw === undefined || raw === '') {
            try {
                const nativeVal = await readRawFromNativeIdb(key);
                if (nativeVal !== null && nativeVal !== undefined && nativeVal !== '') raw = nativeVal;
            } catch (e) {}
        }
        if (raw === null || raw === undefined || raw === '') {
            try { raw = localStorage.getItem(key); } catch (e) {}
        }
        if (raw === null || raw === undefined || raw === '') return null;
        try {
            return (typeof raw === 'string') ? JSON.parse(raw) : raw;
        } catch (e) {
            return null;
        }
    }

    // ---------- 解析 SYS_09 質押合約 ----------
    function parseSys09Pledges(sys09) {
        const res = { loaded: true, pledges: [], weightedRate: 2.5, totalBal: 0 };
        if (!sys09 || !Array.isArray(sys09.pledges)) return res;
        let rateWeightedSum = 0;
        sys09.pledges.forEach((p, idx) => {
            if (!p || typeof p !== 'object') return;
            const borrow = Math.max(0, toNum(p.borrow));
            const initRepay = Math.max(0, toNum(p.repay));
            const sumRecs = (Array.isArray(p.repayRecords) ? p.repayRecords : [])
                .reduce((s, r) => s + Math.max(0, toNum(r && r.amount)), 0);
            const balance = Math.round(Math.max(0, borrow - initRepay - sumRecs));
            if (balance <= 0) return;
            const rate = Math.max(0, toNum(p.rate !== undefined ? p.rate : (p.interestRate !== undefined ? p.interestRate : 2.5)));
            res.pledges.push({
                id: String(p.id || `pledge_${idx + 1}`),
                name: String(p.name || p.label || `質押合約 ${idx + 1}`),
                balance,
                annualRate: rate > 0 ? rate : 2.5
            });
            res.totalBal += balance;
            rateWeightedSum += balance * (rate > 0 ? rate : 2.5);
        });
        if (res.totalBal > 0) {
            res.weightedRate = Number((rateWeightedSum / res.totalBal).toFixed(3));
        }
        return res;
    }

    // ---------- 解析 SYS_14 房貸＋信貸逐月攤還表 ----------
    function parseSys14Schedules(sys14, refYM) {
        const todayYM = refYM || getTodayYM();
        const res = {
            loaded: true,
            hasData: false,
            loans: [],
            monthlyPrinMap: {},
            monthlyIntMap: {},
            totalBal: 0
        };
        if (!sys14 || typeof sys14 !== 'object') return res;

        const addMonthDelta = (ym, prin, intr) => {
            if (prin > 0) res.monthlyPrinMap[ym] = (res.monthlyPrinMap[ym] || 0) + Math.round(prin);
            if (intr > 0) res.monthlyIntMap[ym] = (res.monthlyIntMap[ym] || 0) + Math.round(intr);
        };

        // 1. 個人信貸／其他借貸（對齊 sys04-networth-sync.js & sys14-loans.js）
        const personalLoans = Array.isArray(sys14.personalLoans) ? sys14.personalLoans : [];
        personalLoans.forEach((raw, idx) => {
            if (!raw || typeof raw !== 'object' || raw.status === 'settled') return;
            const P = Math.max(0, Math.round(toNum(raw.principal)));
            if (P <= 0) return;
            res.hasData = true;
            const N = Math.max(1, Math.min(480, parseInt(raw.termMonths, 10) || 60));
            const payDay = Math.min(28, Math.max(1, parseInt(raw.payDay, 10) || 15));
            const rateMode = raw.rateMode === 'two_tier' ? 'two_tier' : 'fixed';
            const t1m = Math.max(1, Math.min(N, parseInt(raw.tier1Months, 10) || 12));
            const rFix = Math.max(0, toNum(raw.rateFixed));
            const rT1 = Math.max(0, toNum(raw.rateTier1));
            const rT2 = Math.max(0, toNum(raw.rateTier2));
            const method = ['equal_payment', 'equal_principal', 'interest_only'].includes(raw.repayMethod) ? raw.repayMethod : 'equal_payment';
            const getRate = (k) => (rateMode === 'two_tier' ? (k <= t1m ? rT1 : rT2) : rFix);

            const periodDates = [];
            for (let k = 1; k <= N; k++) periodDates.push(addMonthsPayDay(raw.startDate, k, payDay, todayYM));

            const prepByPeriod = new Map();
            const preps = (Array.isArray(raw.prepayments) ? raw.prepayments : [])
                .filter(pr => pr && toNum(pr.amount) > 0 && isValidDateStr(pr.date))
                .slice()
                .sort((a, b) => a.date.localeCompare(b.date));
            preps.forEach(pr => {
                let assigned = N;
                for (let k = 1; k <= N; k++) {
                    if (pr.date <= periodDates[k - 1]) { assigned = k; break; }
                }
                if (!prepByPeriod.has(assigned)) prepByPeriod.set(assigned, []);
                prepByPeriod.get(assigned).push(pr);
            });

            let bal = P, fixedPmt = 0, fixedPrinSlice = P / N, prevRate = null, lockedReduceTermPmt = null;
            let curBalAtRef = P;
            let curRateAtRef = getRate(1);
            let remMonthsAtRef = N;
            let curPmtAtRef = 0;
            let foundRef = false;

            for (let k = 1; k <= N; k++) {
                if (bal <= 0) break;
                const rem = N - k + 1;
                const annRate = getRate(k);
                const r = annRate / 100 / 12;
                if (k === 1 || annRate !== prevRate) {
                    if (method === 'equal_payment') {
                        const freshPmt = calcPmt(bal, r, rem);
                        fixedPmt = lockedReduceTermPmt !== null ? Math.max(freshPmt, lockedReduceTermPmt) : freshPmt;
                    } else if (method === 'equal_principal' && k === 1) {
                        fixedPrinSlice = P / N;
                    }
                }
                const startBal = bal;
                const interest = Math.round(startBal * r);
                let prinPaid = 0;
                if (method === 'equal_payment') {
                    prinPaid = (rem === 1) ? startBal : Math.min(startBal, Math.max(0, Math.round(fixedPmt) - interest));
                } else if (method === 'equal_principal') {
                    prinPaid = (rem === 1) ? startBal : Math.min(startBal, Math.max(1, Math.round(fixedPrinSlice)));
                } else {
                    prinPaid = (rem === 1) ? startBal : 0;
                }
                bal = Math.max(0, startBal - prinPaid);

                const pList = prepByPeriod.get(k) || [];
                let prepSum = 0, lastMode = null;
                pList.forEach(pr => {
                    if (bal <= 0) return;
                    const app = Math.min(bal, Math.round(toNum(pr.amount)));
                    if (app > 0) { bal = Math.max(0, bal - app); prepSum += app; lastMode = pr.mode; }
                });
                if (prepSum > 0 && bal > 0) {
                    const nextRem = N - k;
                    const nextR = (k < N ? getRate(k + 1) : annRate) / 100 / 12;
                    if (lastMode === 'reduce_payment') {
                        lockedReduceTermPmt = null;
                        if (method === 'equal_payment' && nextRem > 0) fixedPmt = calcPmt(bal, nextR, nextRem);
                        else if (method === 'equal_principal' && nextRem > 0) fixedPrinSlice = bal / nextRem;
                    } else if (lastMode === 'reduce_term') {
                        if (method === 'equal_payment') lockedReduceTermPmt = fixedPmt;
                    }
                }

                const pYm = periodDates[k - 1].slice(0, 7);
                if (pYm <= todayYM) {
                    curBalAtRef = bal;
                    curRateAtRef = annRate;
                    remMonthsAtRef = Math.max(0, N - k);
                    curPmtAtRef = Math.round(fixedPmt || (prinPaid + interest));
                    foundRef = true;
                } else {
                    if (!foundRef) {
                        curBalAtRef = startBal;
                        curRateAtRef = annRate;
                        remMonthsAtRef = rem;
                        curPmtAtRef = Math.round(fixedPmt || (prinPaid + interest));
                        foundRef = true;
                    }
                    addMonthDelta(pYm, prinPaid + prepSum, interest);
                }
                prevRate = annRate;
            }

            if (curBalAtRef > 0) {
                res.totalBal += Math.round(curBalAtRef);
                res.loans.push({
                    id: String(raw.id || `loan_${idx + 1}`),
                    name: String(raw.name || `信貸 ${idx + 1}`),
                    balance: Math.round(curBalAtRef),
                    annualRate: curRateAtRef > 0 ? curRateAtRef : 2.5,
                    remMonths: Math.max(1, remMonthsAtRef || 1),
                    repayMethod: method,
                    monthlyPmt: curPmtAtRef > 0 ? curPmtAtRef : Math.round(calcPmt(curBalAtRef, (curRateAtRef || 2.5) / 100 / 12, Math.max(1, remMonthsAtRef || 1)))
                });
            }
        });

        // 2. 不動產房貸（properties[]）
        const props = Array.isArray(sys14.properties) ? sys14.properties : [];
        const curY = parseInt(todayYM.slice(0, 4), 10);
        const curM = parseInt(todayYM.slice(5, 7), 10);
        props.forEach((p, idx) => {
            if (!p || typeof p !== 'object' || p.usage === 'presale') return;
            const P = Math.max(0, toNum(p.loanAmount));
            if (P <= 0) return;
            res.hasData = true;
            const yrs = Math.max(1, parseInt(p.loanYears, 10) || 30);
            const gYrs = Math.max(0, Math.min(yrs - 1, parseInt(p.graceYears, 10) || 0));
            const annRate = Math.max(0, toNum(p.annualRate));
            const r = annRate / 100 / 12;
            const N = yrs * 12, G = gYrs * 12, M = Math.max(1, N - G);
            const buyY = parseInt(p.buyYear, 10) || curY;
            const elapsedNow = Math.min(N, Math.max(0, (curY - buyY) * 12 + (curM - 1)));
            const method = p.repayType === 'equal_principal' ? 'equal_principal' : 'equal_payment';

            let bal = P;
            if (elapsedNow >= N) bal = 0;
            else if (elapsedNow > G) {
                const k = elapsedNow - G;
                if (method === 'equal_principal') bal = Math.max(0, P * (1 - k / M));
                else bal = r > 0 ? Math.max(0, P * (Math.pow(1 + r, M) - Math.pow(1 + r, k)) / (Math.pow(1 + r, M) - 1)) : Math.max(0, P * (1 - k / M));
            }
            const remTotal = Math.max(0, N - elapsedNow);
            if (bal <= 0 || remTotal <= 0) return;

            const startBalAtRef = Math.round(bal);
            res.totalBal += startBalAtRef;
            const pmt = method === 'equal_payment' ? calcPmt(bal, r, Math.max(1, N - Math.max(elapsedNow, G))) : 0;
            res.loans.push({
                id: String(p.id || `mortgage_${idx + 1}`),
                name: String(p.name || `房貸 ${idx + 1}`),
                balance: startBalAtRef,
                annualRate: annRate > 0 ? annRate : 2.1,
                remMonths: remTotal,
                graceRem: Math.max(0, G - elapsedNow),
                repayMethod: method,
                monthlyPmt: Math.round(pmt)
            });

            // 預先展開未來 15 年（180 個月）本金與利息
            let simBal = bal;
            const maxStep = Math.min(remTotal, 1188);
            for (let step = 1; step <= maxStep && simBal > 0; step++) {
                const el = elapsedNow + step;
                const ym = addMonthsYM(todayYM, step);
                const intr = Math.round(simBal * r);
                let prin = 0;
                if (el > G) {
                    const remAfterG = Math.max(1, N - el + 1);
                    if (method === 'equal_principal') {
                        prin = Math.min(simBal, Math.round(P / M));
                    } else {
                        const curPmt = calcPmt(simBal, r, remAfterG);
                        prin = (remAfterG === 1) ? simBal : Math.min(simBal, Math.max(0, Math.round(curPmt) - intr));
                    }
                }
                simBal = Math.max(0, simBal - prin);
                addMonthDelta(ym, prin, intr);
            }
        });

        return res;
    }

    async function refreshExternalDebtData() {
        const [raw09, raw14] = await Promise.all([
            readJsonFromStorage(KEY_SYS09),
            readJsonFromStorage(KEY_SYS14)
        ]);
        _sys09Cache = parseSys09Pledges(raw09);
        _sys14Cache = parseSys14Schedules(raw14, getTodayYM());
        return { sys09: _sys09Cache, sys14: _sys14Cache };
    }

    // ---------- Layer 1：主表未來負債遞減開關與查詢 API ----------
    function loadRollDownPref() {
        try {
            const v = localStorage.getItem(ROLLDOWN_LS_KEY);
            if (v === '0' || v === 'false') return false;
            return true; // 預設開啟，解決未來月份負債凍結不動問題
        } catch (e) {
            return true;
        }
    }

    function collectModalStateForSave() {
        const g = (id) => document.getElementById(id);
        const pEl = g('dsimInitPledgeOverride');
        const lEl = g('dsimInitLoanOverride');
        return {
            v: 1,
            startYM: g('dsimStartYM')?.value || '',
            endYM: g('dsimEndYM')?.value || '',
            initPledgeEdited: pEl?.dataset?.userEdited === '1',
            initPledgeVal: pEl ? pEl.value : '',
            initLoanEdited: lEl?.dataset?.userEdited === '1',
            initLoanVal: lEl ? lEl.value : '',
            extraMonthlyPledge: g('dsimExtraPledge')?.value || '0',
            extraMonthlyLoan: g('dsimExtraLoan')?.value || '0',
            lumpSumPledge: g('dsimLumpPledge')?.value || '0',
            lumpSumPledgeYM: g('dsimLumpPledgeYM')?.value || '',
            lumpSumLoan: g('dsimLumpLoan')?.value || '0',
            lumpSumLoanYM: g('dsimLumpLoanYM')?.value || '',
            exceptionIncomes: Array.isArray(_exceptionIncomes) ? _exceptionIncomes.slice() : [],
            templateYear: parseInt(g('dsimTemplateYear')?.value, 10) || _savedTemplateYear || 0,
            pledgeStrategy: g('dsimStrategy')?.value || 'rate_desc',
            stockCagr: g('dsimStockCagr')?.value || '0',
            deductExtraPledgeFromCash: g('dsimDeductCashPledge') ? !!g('dsimDeductCashPledge').checked : true,
            deductExtraLoanFromCash: g('dsimDeductCashLoan') ? !!g('dsimDeductCashLoan').checked : true,
            applyInitDebtToBaseline: g('dsimApplyInitDebtToBase') ? !!g('dsimApplyInitDebtToBase').checked : true,
            applyExceptionsToBaseline: g('dsimApplyExcToBase') ? !!g('dsimApplyExcToBase').checked : false,
            chartTab: _currentChartTab || 'debt',
            tableGranularity: _tableGranularity || 'auto'
        };
    }

    if (!global.__SYS04_DEBT_SIM_UNLOAD_BOUND__) {
        global.__SYS04_DEBT_SIM_UNLOAD_BOUND__ = true;
        const _flushDebtSim = () => {
            try {
                if (modalEl && modalEl.classList.contains('active')) saveSimState();
            } catch (_) {}
        };
        global.addEventListener('pagehide', _flushDebtSim);
        global.addEventListener('beforeunload', _flushDebtSim);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _flushDebtSim(); });
    }
    function saveSimState() {
        if (!_stateHydrated) return;
        try {
            const payload = JSON.stringify(collectModalStateForSave());
            try { localStorage.setItem(SIM_STATE_KEY, payload); } catch (e) {}
            if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                Promise.resolve(global.AppStorage.setItem(SIM_STATE_KEY, payload)).catch(() => {});
            }
        } catch (e) {}
    }

    function clearSimState() {
        _savedTemplateYear = 0;
        try { localStorage.removeItem(SIM_STATE_KEY); } catch (e) {}
        if (global.AppStorage && typeof global.AppStorage.removeItem === 'function') {
            Promise.resolve(global.AppStorage.removeItem(SIM_STATE_KEY)).catch(() => {});
        } else if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
            Promise.resolve(global.AppStorage.setItem(SIM_STATE_KEY, '')).catch(() => {});
        }
    }

    async function loadSimState() {
        const parsed = await readJsonFromStorage(SIM_STATE_KEY);
        return (parsed && typeof parsed === 'object') ? parsed : null;
    }

    function applySimStateToDom(st) {
        if (!st || typeof st !== 'object') return false;
        const setVal = (id, v) => {
            const el = document.getElementById(id);
            if (el && v !== undefined && v !== null && String(v) !== '') el.value = String(v);
        };
        const setChk = (id, v) => {
            const el = document.getElementById(id);
            if (el && typeof v === 'boolean') el.checked = v;
        };
        if (/^\d{4}-\d{2}$/.test(st.startYM || '')) setVal('dsimStartYM', st.startYM);
        if (/^\d{4}-\d{2}$/.test(st.endYM || '')) setVal('dsimEndYM', st.endYM);
        const pEl = document.getElementById('dsimInitPledgeOverride');
        if (pEl) {
            if (st.initPledgeEdited && st.initPledgeVal !== undefined && String(st.initPledgeVal).trim() !== '') {
                pEl.value = String(st.initPledgeVal);
                pEl.dataset.userEdited = '1';
            } else {
                pEl.dataset.userEdited = '0';
                pEl.value = '';
            }
        }
        const lEl = document.getElementById('dsimInitLoanOverride');
        if (lEl) {
            if (st.initLoanEdited && st.initLoanVal !== undefined && String(st.initLoanVal).trim() !== '') {
                lEl.value = String(st.initLoanVal);
                lEl.dataset.userEdited = '1';
            } else {
                lEl.dataset.userEdited = '0';
                lEl.value = '';
            }
        }
        setVal('dsimExtraPledge', st.extraMonthlyPledge);
        setVal('dsimExtraLoan', st.extraMonthlyLoan);
        setVal('dsimLumpPledge', st.lumpSumPledge);
        if (/^\d{4}-\d{2}$/.test(st.lumpSumPledgeYM || '')) setVal('dsimLumpPledgeYM', st.lumpSumPledgeYM);
        setVal('dsimLumpLoan', st.lumpSumLoan);
        if (/^\d{4}-\d{2}$/.test(st.lumpSumLoanYM || '')) setVal('dsimLumpLoanYM', st.lumpSumLoanYM);
        setVal('dsimStrategy', st.pledgeStrategy);
        setVal('dsimStockCagr', st.stockCagr);
        setChk('dsimDeductCashPledge', st.deductExtraPledgeFromCash);
        setChk('dsimDeductCashLoan', st.deductExtraLoanFromCash);
        setChk('dsimApplyInitDebtToBase', st.applyInitDebtToBaseline);
        setChk('dsimApplyExcToBase', st.applyExceptionsToBaseline);
        if (Array.isArray(st.exceptionIncomes)) {
            _exceptionIncomes = st.exceptionIncomes
                .filter(e => e && typeof e.ym === 'string' && /^\d{4}-\d{2}$/.test(e.ym) && toNum(e.amount) > 0)
                .map(e => ({ id: e.id || ('exc_' + Math.random().toString(36).slice(2)), name: String(e.name || '例外單筆收入'), ym: e.ym, amount: Math.round(toNum(e.amount)) }));
        }
        if (st.templateYear) _savedTemplateYear = parseInt(st.templateYear, 10) || 0;
        if (st.chartTab && ['debt', 'interest', 'cash'].includes(st.chartTab)) {
            _currentChartTab = st.chartTab;
            document.querySelectorAll('#dsimChartTabs .dsim-tab-btn').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-tab') === _currentChartTab);
            });
        }
        if (st.tableGranularity && ['auto', 'monthly', 'yearly'].includes(st.tableGranularity)) {
            _tableGranularity = st.tableGranularity;
        }
        return true;
    }

    function isFutureDebtRollDownEnabled() {
        return !!_rollDownEnabled;
    }

    function setFutureDebtRollDownEnabled(enabled, silent) {
        _rollDownEnabled = !!enabled;
        try { localStorage.setItem(ROLLDOWN_LS_KEY, _rollDownEnabled ? '1' : '0'); } catch (e) {}
        if (_host && typeof _host.onRollDownToggled === 'function') {
            _host.onRollDownToggled(_rollDownEnabled);
        }
        if (!silent && _host && typeof _host.showToast === 'function') {
            _host.showToast(
                _rollDownEnabled
                    ? '🔮 已開啟「未來月份負債自動遞減」：未來未結帳月份將自動依還本與 SYS_14 攤還表推演（不寫入明細）'
                    : '📌 已關閉「未來月份負債自動遞減」：恢復原始存量承接（平拉）模式',
                'info',
                3600
            );
        }
        return _rollDownEnabled;
    }

    function toggleFutureDebtRollDown() {
        return setFutureDebtRollDownEnabled(!_rollDownEnabled, false);
    }

    /**
     * 主表 calculateBucketYearsData 逐月呼叫：
     * 計算單一未來未結帳月份的質押／借貸推演餘額（純顯示、不寫入 detailsData）
     */
    function projectFutureMonthDebts(ctx) {
        // ctx: { yearNum, monthIndex, isClosed, autoRollover, hasPledgeDet, hasLoanDet,
        //        prevStockPledge, prevCreditLoan, pledgeBorrow, pledgeRepay }
        const ym = ymFromYearMonth(ctx.yearNum, ctx.monthIndex);
        const todayYM = ctx.todayYM || getTodayYM();
        const isFuture = ym > todayYM;

        let stockPledge = ctx.autoRollover ? ctx.prevStockPledge : 0;
        let isPledgeProjected = false;
        let pledgeNote = '';

        let creditLoan = ctx.autoRollover ? ctx.prevCreditLoan : 0;
        let isLoanProjected = false;
        let loanNote = '';

        if (_rollDownEnabled && ctx.autoRollover && isFuture && !ctx.isClosed) {
            if (!ctx.hasPledgeDet) {
                const borrow = Math.abs(toNum(ctx.pledgeBorrow));
                const repay = Math.abs(toNum(ctx.pledgeRepay));
                if (ctx.prevStockPledge > 0 || borrow > 0) {
                    const nextP = Math.max(0, Math.round(ctx.prevStockPledge + borrow - repay));
                    stockPledge = nextP;
                    if (nextP !== ctx.prevStockPledge || repay > 0 || borrow > 0) {
                        isPledgeProjected = true;
                        pledgeNote = `🔮 未來遞減推演（不寫入明細）：上月 ${fmtMoney(ctx.prevStockPledge)}` +
                            (borrow > 0 ? ` ＋ 借出 ${fmtMoney(borrow)}` : '') +
                            (repay > 0 ? ` － 還本 ${fmtMoney(repay)}` : '') +
                            ` ＝ ${fmtMoney(nextP)}`;
                    }
                }
            }
            if (!ctx.hasLoanDet && ctx.prevCreditLoan > 0) {
                const prinDelta = toNum(_sys14Cache.monthlyPrinMap[ym]);
                if (prinDelta > 0) {
                    const nextL = Math.max(0, Math.round(ctx.prevCreditLoan - prinDelta));
                    creditLoan = nextL;
                    isLoanProjected = true;
                    loanNote = `🔮 未來遞減推演（依 SYS_14 攤還表，不寫入明細）：上月 ${fmtMoney(ctx.prevCreditLoan)} － 預定還本 ${fmtMoney(prinDelta)} ＝ ${fmtMoney(nextL)}`;
                }
            }
        }

        return {
            stockPledge,
            creditLoan,
            isPledgeProjected,
            isLoanProjected,
            pledgeNote,
            loanNote
        };
    }

    // ---------- Layer 2：純記憶體沙盒模擬核心（完全可單元測試、零 DOM 依賴） ----------
    /**
     * 執行單一軌道模擬（基準或加碼模擬）
     * @param {Object} snapshot - 起算基準快照
     * @param {Object} cfg - 模擬參數
     * @returns {Object} { rows, totalPledgeInterest, totalLoanInterest, totalInterest, pledgeZeroYM, allDebtZeroYM, minCash, minCashYM }
     */
    function simulateTrack(snapshot, cfg) {
        const horizon = Math.max(1, Math.min(1188, parseInt(cfg.horizonMonths, 10) || 24));
        const anchorYM = snapshot.anchorYM || getTodayYM();
        const monthlyStockGrowth = Math.pow(1 + (toNum(cfg.stockCagr) / 100), 1 / 12) - 1;
        const strategy = cfg.pledgeStrategy === 'balance_asc' ? 'balance_asc' : 'rate_desc';
        const extraMonthlyPledge = Math.max(0, Math.round(toNum(cfg.extraMonthlyPledge)));
        const extraMonthlyLoan = Math.max(0, Math.round(toNum(cfg.extraMonthlyLoan)));
        const lumpSumPledge = Math.max(0, Math.round(toNum(cfg.lumpSumPledge)));
        const lumpSumPledgeYM = (typeof cfg.lumpSumPledgeYM === 'string' && /^\d{4}-\d{2}$/.test(cfg.lumpSumPledgeYM.trim()))
            ? cfg.lumpSumPledgeYM.trim() : '';
        const lumpSumPledgeMonth = Math.max(1, Math.min(horizon, parseInt(cfg.lumpSumPledgeMonth, 10) || 1));
        const lumpSumLoan = Math.max(0, Math.round(toNum(cfg.lumpSumLoan)));
        const lumpSumLoanYM = (typeof cfg.lumpSumLoanYM === 'string' && /^\d{4}-\d{2}$/.test(cfg.lumpSumLoanYM.trim()))
            ? cfg.lumpSumLoanYM.trim() : '';
        const lumpSumLoanMonth = Math.max(1, Math.min(horizon, parseInt(cfg.lumpSumLoanMonth, 10) || 1));
        const deductExtraFromCash = cfg.deductExtraFromCash !== false;
        const deductExtraPledgeFromCash = (cfg.deductExtraPledgeFromCash !== undefined)
            ? (cfg.deductExtraPledgeFromCash !== false)
            : deductExtraFromCash;
        const deductExtraLoanFromCash = (cfg.deductExtraLoanFromCash !== undefined)
            ? (cfg.deductExtraLoanFromCash !== false)
            : deductExtraFromCash;
        const initPledgeOverride = (cfg.initPledgeOverride !== null && cfg.initPledgeOverride !== undefined && cfg.initPledgeOverride !== '')
            ? Math.max(0, Math.round(toNum(cfg.initPledgeOverride)))
            : null;
        const initLoanOverride = (cfg.initLoanOverride !== null && cfg.initLoanOverride !== undefined && cfg.initLoanOverride !== '')
            ? Math.max(0, Math.round(toNum(cfg.initLoanOverride)))
            : null;
        const simMonthlyIncome = Math.max(0, Math.round(toNum(cfg.simMonthlyIncome)));
        const simAnnualIncome = Math.max(0, Math.round(toNum(cfg.simAnnualIncome)));
        const simAnnualIncomeMonth = Math.max(1, Math.min(12, parseInt(cfg.simAnnualIncomeMonth, 10) || 12));
        const simIncomeMode = cfg.simIncomeMode === 'always_add' ? 'always_add' : 'fill_blank';
        const exceptionIncomes = Array.isArray(cfg.exceptionIncomes)
            ? cfg.exceptionIncomes.filter(e => e && typeof e.ym === 'string' && /^\d{4}-\d{2}$/.test(e.ym.trim()) && toNum(e.amount) > 0)
            : [];
        const excByYM = {};
        exceptionIncomes.forEach(e => {
            const k = e.ym.trim();
            excByYM[k] = (excByYM[k] || 0) + Math.round(toNum(e.amount));
        });

        // 深度複製質押合約清單；若 SYS_09 無合約或總額與主表有落差，自動補齊差額合約確保起算值與主表 100% 一致
        const pledges = (Array.isArray(snapshot.pledges) ? snapshot.pledges : [])
            .filter(p => p && toNum(p.balance) > 0)
            .map(p => ({
                id: p.id,
                name: p.name,
                balance: Math.round(toNum(p.balance)),
                annualRate: Math.max(0, toNum(p.annualRate) || snapshot.fallbackPledgeRate || 2.5)
            }));
        const sumPledgeContracts = pledges.reduce((s, p) => s + p.balance, 0);
        const anchorPledgeTotal = Math.max(0, Math.round(toNum(snapshot.startPledgeDebt)));
        if (anchorPledgeTotal > sumPledgeContracts + 10) {
            pledges.push({
                id: '__pledge_residual__',
                name: pledges.length > 0 ? '其他質押差額' : '質押負債總額',
                balance: anchorPledgeTotal - sumPledgeContracts,
                annualRate: toNum(snapshot.fallbackPledgeRate) || 2.5
            });
        } else if (sumPledgeContracts > anchorPledgeTotal + 10 && anchorPledgeTotal > 0 && sumPledgeContracts > 0) {
            // 依比例縮放至主表起算金額
            const ratio = anchorPledgeTotal / sumPledgeContracts;
            pledges.forEach(p => { p.balance = Math.round(p.balance * ratio); });
        }

        // 深度複製借貸清單；若 SYS_14 無合約或有差額，補齊合成借貸
        const loans = (Array.isArray(snapshot.loans) ? snapshot.loans : [])
            .filter(l => l && toNum(l.balance) > 0)
            .map(l => ({
                id: l.id,
                name: l.name,
                balance: Math.round(toNum(l.balance)),
                annualRate: Math.max(0, toNum(l.annualRate) || 2.5),
                remMonths: Math.max(1, parseInt(l.remMonths, 10) || 60),
                graceRem: Math.max(0, parseInt(l.graceRem, 10) || 0),
                repayMethod: l.repayMethod || 'equal_payment',
                monthlyPmt: Math.round(toNum(l.monthlyPmt))
            }));
        const sumLoanContracts = loans.reduce((s, l) => s + l.balance, 0);
        const anchorLoanTotal = Math.max(0, Math.round(toNum(snapshot.startLoanDebt)));
        if (anchorLoanTotal > sumLoanContracts + 10) {
            const diffBal = anchorLoanTotal - sumLoanContracts;
            const fbRate = toNum(snapshot.fallbackLoanRate) || 2.5;
            loans.push({
                id: '__loan_residual__',
                name: loans.length > 0 ? '其他借貸差額' : '借貸負債總額',
                balance: diffBal,
                annualRate: fbRate,
                remMonths: 60,
                graceRem: 0,
                repayMethod: 'equal_payment',
                monthlyPmt: Math.round(calcPmt(diffBal, fbRate / 100 / 12, 60))
            });
        } else if (sumLoanContracts > anchorLoanTotal + 10 && anchorLoanTotal > 0 && sumLoanContracts > 0) {
            const ratio = anchorLoanTotal / sumLoanContracts;
            loans.forEach(l => {
                l.balance = Math.round(l.balance * ratio);
                l.monthlyPmt = Math.round(l.monthlyPmt * ratio);
            });
        }

        const scheduleByYM = snapshot.scheduleByYM || {};
        let cash = Math.round(toNum(snapshot.startCash));
        let stockMarket = Math.round(toNum(snapshot.startStockMarket));
        let totalPledgeInterest = 0;
        let totalLoanInterest = 0;
        let pledgeZeroYM = null;
        let allDebtZeroYM = null;
        let minCash = cash;
        let minCashYM = anchorYM;

        // v3.47: 起算負債餘額直接微調（不重扣流動現金；適用於已在流水帳扣現還清或沙盒試算自訂起算餘額）
        const applyInitialDebtOverride = (list, targetTotal, sortStrategy, fallbackRate, isLoan) => {
            if (targetTotal === null || targetTotal === undefined) return;
            const target = Math.max(0, Math.round(targetTotal));
            if (target <= 0) {
                list.forEach(item => {
                    item.balance = 0;
                    if (isLoan) {
                        item.monthlyPmt = 0;
                        item.remMonths = 0;
                    }
                });
                return;
            }
            const curTotal = list.reduce((s, item) => s + Math.max(0, item.balance), 0);
            if (Math.abs(target - curTotal) <= 1) return;
            if (target < curTotal) {
                let remCut = curTotal - target;
                const ordered = list.filter(item => item.balance > 0).sort((a, b) => {
                    if (!isLoan && sortStrategy === 'balance_asc') {
                        return (a.balance - b.balance) || (b.annualRate - a.annualRate);
                    }
                    return (b.annualRate - a.annualRate) || (b.balance - a.balance);
                });
                for (let i = 0; i < ordered.length && remCut > 0; i++) {
                    const item = ordered[i];
                    const oldBal = item.balance;
                    const cut = Math.min(oldBal, remCut);
                    item.balance = Math.max(0, oldBal - cut);
                    remCut -= cut;
                    if (isLoan) {
                        if (item.balance <= 0) {
                            item.monthlyPmt = 0;
                            item.remMonths = 0;
                        } else if (oldBal > 0 && item.monthlyPmt > 0) {
                            item.monthlyPmt = Math.round(item.monthlyPmt * (item.balance / oldBal));
                        }
                    }
                }
            } else {
                const delta = target - curTotal;
                const weightedRate = curTotal > 0
                    ? (list.reduce((s, item) => s + item.balance * item.annualRate, 0) / curTotal)
                    : (toNum(fallbackRate) || 2.5);
                if (isLoan) {
                    list.push({
                        id: '__loan_override_delta__',
                        name: '起算微調新增借貸',
                        balance: delta,
                        annualRate: weightedRate,
                        remMonths: 60,
                        graceRem: 0,
                        repayMethod: 'equal_payment',
                        monthlyPmt: Math.round(calcPmt(delta, weightedRate / 100 / 12, 60))
                    });
                } else {
                    list.push({
                        id: '__pledge_override_delta__',
                        name: '起算微調新增質押',
                        balance: delta,
                        annualRate: weightedRate
                    });
                }
            }
        };

        applyInitialDebtOverride(pledges, initPledgeOverride, strategy, snapshot.fallbackPledgeRate || 2.5, false);
        applyInitialDebtOverride(loans, initLoanOverride, 'rate_desc', snapshot.fallbackLoanRate || 2.5, true);

        const rows = [];
        const initPledgeBal = pledges.reduce((s, p) => s + p.balance, 0);
        const initLoanBal = loans.reduce((s, l) => s + l.balance, 0);

        // 若單筆大額提前還款設定在「起算當月（anchorYM）」，立即於 step=0 套用扣抵本金與現金
        let anchorExtraPledgePaid = 0;
        let anchorExtraLoanPaid = 0;
        if (lumpSumPledge > 0 && lumpSumPledgeYM === anchorYM) {
            const ordered0 = pledges.filter(p => p.balance > 0).sort((a, b) => {
                if (strategy === 'balance_asc') return (a.balance - b.balance) || (b.annualRate - a.annualRate);
                return (b.annualRate - a.annualRate) || (b.balance - a.balance);
            });
            let rem0 = lumpSumPledge;
            for (let i = 0; i < ordered0.length && rem0 > 0; i++) {
                const pay = Math.min(ordered0[i].balance, rem0);
                ordered0[i].balance -= pay;
                rem0 -= pay;
                anchorExtraPledgePaid += pay;
            }
        }
        if (lumpSumLoan > 0 && lumpSumLoanYM === anchorYM) {
            const orderedL0 = loans.filter(l => l.balance > 0).sort((a, b) => b.annualRate - a.annualRate);
            let remL0 = lumpSumLoan;
            for (let i = 0; i < orderedL0.length && remL0 > 0; i++) {
                const pay = Math.min(orderedL0[i].balance, remL0);
                orderedL0[i].balance -= pay;
                remL0 -= pay;
                anchorExtraLoanPaid += pay;
            }
        }
        const anchorExcInflow = excByYM[anchorYM] || 0;
        const anchorExtraOutflow = (deductExtraPledgeFromCash ? anchorExtraPledgePaid : 0) + (deductExtraLoanFromCash ? anchorExtraLoanPaid : 0);
        if (anchorExcInflow > 0 || anchorExtraOutflow > 0) {
            cash = Math.round(cash + anchorExcInflow - anchorExtraOutflow);
            if (cash < minCash) {
                minCash = cash;
                minCashYM = anchorYM;
            }
        }

        const step0PledgeBal = pledges.reduce((s, p) => s + p.balance, 0);
        const step0LoanBal = loans.reduce((s, l) => s + l.balance, 0);
        const step0TotalDebt = step0PledgeBal + step0LoanBal;
        if (pledgeZeroYM === null && initPledgeBal > 0 && step0PledgeBal <= 0) pledgeZeroYM = anchorYM;
        if (allDebtZeroYM === null && (initPledgeBal + initLoanBal) > 0 && step0TotalDebt <= 0) allDebtZeroYM = anchorYM;

        rows.push({
            step: 0,
            ym: anchorYM,
            cash,
            stockMarket,
            pledgeBal: step0PledgeBal,
            loanBal: step0LoanBal,
            totalDebt: step0TotalDebt,
            netAsset: cash + stockMarket - step0TotalDebt,
            pledgeInterest: 0,
            loanInterest: 0,
            pledgeRepaid: anchorExtraPledgePaid,
            loanPrinPaid: anchorExtraLoanPaid,
            extraPaid: anchorExtraPledgePaid + anchorExtraLoanPaid
        });

        for (let step = 1; step <= horizon; step++) {
            const ym = addMonthsYM(anchorYM, step);
            let sched = scheduleByYM[ym];
            if (!sched) {
                const availYrs = Array.isArray(snapshot.availableYears) ? snapshot.availableYears : [];
                const tplYr = (cfg && cfg.templateYear && snapshot.yearTemplates && snapshot.yearTemplates[cfg.templateYear])
                    ? cfg.templateYear
                    : (availYrs.length > 0 ? availYrs[availYrs.length - 1] : null);
                const mIdx0 = Math.max(0, Math.min(11, parseInt(ym.slice(5, 7), 10) - 1));
                sched = (tplYr && snapshot.yearTemplates && snapshot.yearTemplates[tplYr] && snapshot.yearTemplates[tplYr][mIdx0])
                    ? snapshot.yearTemplates[tplYr][mIdx0]
                    : {};
            }

            // 1. 質押當月應計利息（依各合約期初餘額 × 年利率 / 12）
            let monthPledgeInt = 0;
            pledges.forEach(p => {
                if (p.balance > 0) {
                    monthPledgeInt += Math.round(p.balance * (p.annualRate / 100) / 12);
                }
            });
            totalPledgeInterest += monthPledgeInt;

            // 2. 質押當月借出與還本（既有排程 Cat12/Cat13 + 沙盒額外還款）
            const schedBorrow = Math.max(0, Math.round(toNum(sched.pledgeBorrow)));
            const schedPledgeRepay = Math.max(0, Math.round(toNum(sched.pledgeRepay)));
            if (schedBorrow > 0) {
                if (pledges.length > 0) {
                    pledges[0].balance += schedBorrow;
                } else {
                    pledges.push({
                        id: '__new_borrow__',
                        name: '新增質押借款',
                        balance: schedBorrow,
                        annualRate: toNum(snapshot.fallbackPledgeRate) || 2.5
                    });
                }
            }

            const hitLumpPledge = lumpSumPledgeYM ? (ym === lumpSumPledgeYM) : (step === lumpSumPledgeMonth);
            const extraP = extraMonthlyPledge + (hitLumpPledge ? lumpSumPledge : 0);
            const totalPledgePayBudget = schedPledgeRepay + extraP;
            let actualSchedPledgePaid = 0;
            let actualExtraPledgePaid = 0;

            if (totalPledgePayBudget > 0) {
                // 排序：高利率優先 或 小額優先
                const ordered = pledges.filter(p => p.balance > 0).sort((a, b) => {
                    if (strategy === 'balance_asc') return (a.balance - b.balance) || (b.annualRate - a.annualRate);
                    return (b.annualRate - a.annualRate) || (b.balance - a.balance);
                });
                let remSched = schedPledgeRepay;
                let remExtra = extraP;
                for (let i = 0; i < ordered.length; i++) {
                    const p = ordered[i];
                    if (remSched > 0 && p.balance > 0) {
                        const pay = Math.min(p.balance, remSched);
                        p.balance -= pay;
                        remSched -= pay;
                        actualSchedPledgePaid += pay;
                    }
                    if (remExtra > 0 && p.balance > 0) {
                        const pay = Math.min(p.balance, remExtra);
                        p.balance -= pay;
                        remExtra -= pay;
                        actualExtraPledgePaid += pay;
                    }
                }
            }

            // 3. 借貸當月利息、排程本金與額外加碼還本
            let monthLoanInt = 0;
            let monthLoanPrin = 0;
            let actualExtraLoanPaid = 0;
            const hitLumpLoan = lumpSumLoanYM ? (ym === lumpSumLoanYM) : (step === lumpSumLoanMonth);
            const extraL = extraMonthlyLoan + (hitLumpLoan ? lumpSumLoan : 0);
            let remExtraLoan = extraL;

            // 先執行排程攤還
            loans.forEach(l => {
                if (l.balance <= 0) return;
                const r = (l.annualRate / 100) / 12;
                const intr = Math.round(l.balance * r);
                monthLoanInt += intr;
                let prin = 0;
                if (l.graceRem > 0) {
                    l.graceRem--;
                    prin = 0;
                } else {
                    const remM = Math.max(1, l.remMonths);
                    if (l.repayMethod === 'equal_principal') {
                        prin = Math.min(l.balance, Math.round(l.balance / remM));
                    } else if (l.repayMethod === 'interest_only') {
                        prin = remM === 1 ? l.balance : 0;
                    } else {
                        const pmt = l.monthlyPmt > 0 ? l.monthlyPmt : calcPmt(l.balance, r, remM);
                        prin = remM === 1 ? l.balance : Math.min(l.balance, Math.max(0, Math.round(pmt) - intr));
                    }
                    l.remMonths = Math.max(0, l.remMonths - 1);
                }
                l.balance = Math.max(0, l.balance - prin);
                monthLoanPrin += prin;
            });
            totalLoanInterest += monthLoanInt;

            // 借貸額外加碼還本（高利率優先）
            if (remExtraLoan > 0) {
                const orderedLoans = loans.filter(l => l.balance > 0).sort((a, b) => b.annualRate - a.annualRate);
                for (let i = 0; i < orderedLoans.length && remExtraLoan > 0; i++) {
                    const l = orderedLoans[i];
                    const pay = Math.min(l.balance, remExtraLoan);
                    l.balance -= pay;
                    remExtraLoan -= pay;
                    actualExtraLoanPaid += pay;
                    monthLoanPrin += pay;
                }
            }

            // 4. 現金流與股票現值更新（基準與模擬雙軌 100% 對稱扣除實際債務本息，確保帳務平衡）
            const baseFlowExclAllDebt = (sched.netFlowExclDebtService !== undefined)
                ? toNum(sched.netFlowExclDebtService)
                : (toNum(sched.netFlowExclPledgeIntAndRepay) + Math.max(0, Math.round(toNum(sched.cat5LoanPay))));
            const schedLoanCashOut = monthLoanInt + Math.max(0, monthLoanPrin - actualExtraLoanPaid);

            // 常規模擬現金收入（補齊空白月份 或 全區間疊加）
            const hasRecordedInc = toNum(sched.recordedIncome) > 0;
            const mNum = parseInt(ym.slice(5, 7), 10);
            let regSimInflow = 0;
            if (simIncomeMode === 'always_add' || !hasRecordedInc) {
                regSimInflow += simMonthlyIncome;
                if (simAnnualIncome > 0 && mNum === simAnnualIncomeMonth) {
                    regSimInflow += simAnnualIncome;
                }
            }
            const monthExcInflow = excByYM[ym] || 0;

            const extraCashDeduction = (deductExtraPledgeFromCash ? actualExtraPledgePaid : 0) + (deductExtraLoanFromCash ? actualExtraLoanPaid : 0);
            // 若當月借貸已包在自動預扣預算內（Cat5=0 且 Cat9>0）：基準期不再重複扣除；模擬期若因提前還清而減少月付，則把省下的月付金加回現金
            let effectiveLoanCashOut = schedLoanCashOut;
            if (sched.loanCoveredByBudget) {
                const baseRefLoanOut = (cfg && cfg.baselineLoanCashOutByStep && cfg.baselineLoanCashOutByStep[step] !== undefined)
                    ? cfg.baselineLoanCashOutByStep[step]
                    : schedLoanCashOut;
                effectiveLoanCashOut = schedLoanCashOut - baseRefLoanOut;
            }
            const monthCashDelta = baseFlowExclAllDebt + regSimInflow + monthExcInflow - monthPledgeInt - actualSchedPledgePaid - effectiveLoanCashOut - extraCashDeduction;
            cash = Math.round(cash + monthCashDelta);

            const dcaBuy = Math.max(0, Math.round(toNum(sched.stockInvest)));
            stockMarket = Math.round(stockMarket * (1 + monthlyStockGrowth) + dcaBuy);

            const pledgeBal = pledges.reduce((s, p) => s + p.balance, 0);
            const loanBal = loans.reduce((s, l) => s + l.balance, 0);
            const totalDebt = pledgeBal + loanBal;
            const netAsset = cash + stockMarket - totalDebt;

            if (pledgeZeroYM === null && initPledgeBal > 0 && pledgeBal <= 0) pledgeZeroYM = ym;
            if (allDebtZeroYM === null && (initPledgeBal + initLoanBal) > 0 && totalDebt <= 0) allDebtZeroYM = ym;
            if (cash < minCash) {
                minCash = cash;
                minCashYM = ym;
            }

            rows.push({
                step,
                ym,
                cash,
                stockMarket,
                pledgeBal,
                loanBal,
                totalDebt,
                netAsset,
                pledgeInterest: monthPledgeInt,
                loanInterest: monthLoanInt,
                pledgeRepaid: actualSchedPledgePaid + actualExtraPledgePaid,
                loanPrinPaid: monthLoanPrin,
                schedLoanCashOut,
                extraPaid: actualExtraPledgePaid + actualExtraLoanPaid
            });
        }

        return {
            rows,
            totalPledgeInterest,
            totalLoanInterest,
            totalInterest: totalPledgeInterest + totalLoanInterest,
            pledgeZeroYM,
            allDebtZeroYM,
            minCash,
            minCashYM
        };
    }

    /**
     * 同時執行「基準軌跡」與「加碼模擬軌跡」並產出對比摘要
     */
    function runComparison(snapshot, params) {
        const isFillBlank = (params.simIncomeMode !== 'always_add');
        const baseCfg = {
            horizonMonths: params.horizonMonths,
            templateYear: params.templateYear,
            stockCagr: params.stockCagr,
            pledgeStrategy: params.pledgeStrategy,
            extraMonthlyPledge: 0,
            extraMonthlyLoan: 0,
            lumpSumPledge: 0,
            lumpSumPledgeMonth: 1,
            lumpSumLoan: 0,
            lumpSumLoanMonth: 1,
            deductExtraFromCash: true,
            deductExtraPledgeFromCash: true,
            deductExtraLoanFromCash: true,
            initPledgeOverride: params.applyInitDebtToBaseline ? params.initPledgeOverride : null,
            initLoanOverride: params.applyInitDebtToBaseline ? params.initLoanOverride : null,
            simMonthlyIncome: isFillBlank ? params.simMonthlyIncome : 0,
            simAnnualIncome: isFillBlank ? params.simAnnualIncome : 0,
            simAnnualIncomeMonth: params.simAnnualIncomeMonth,
            simIncomeMode: 'fill_blank',
            exceptionIncomes: params.applyExceptionsToBaseline ? (params.exceptionIncomes || []) : []
        };
        const baseline = simulateTrack(snapshot, baseCfg);
        const baselineLoanCashOutByStep = {};
        baseline.rows.forEach(r => { baselineLoanCashOutByStep[r.step] = toNum(r.schedLoanCashOut); });
        const simulated = simulateTrack(snapshot, { ...params, baselineLoanCashOutByStep });

        const baseEnd = baseline.rows[baseline.rows.length - 1];
        const simEnd = simulated.rows[simulated.rows.length - 1];
        const debtSavedAtEnd = baseEnd.totalDebt - simEnd.totalDebt;
        const interestSaved = baseline.totalInterest - simulated.totalInterest;
        const netAssetDiff = simEnd.netAsset - baseEnd.netAsset;

        return {
            baseline,
            simulated,
            summary: {
                anchorYM: snapshot.anchorYM,
                endYM: simEnd.ym,
                startDebt: baseline.rows[0].totalDebt,
                baseEndDebt: baseEnd.totalDebt,
                simEndDebt: simEnd.totalDebt,
                debtSavedAtEnd,
                debtReductionPct: baseEnd.totalDebt > 0 ? ((debtSavedAtEnd / baseEnd.totalDebt) * 100) : 0,
                baseTotalInterest: baseline.totalInterest,
                simTotalInterest: simulated.totalInterest,
                interestSaved,
                baseEndNetAsset: baseEnd.netAsset,
                simEndNetAsset: simEnd.netAsset,
                netAssetDiff,
                basePledgeZeroYM: baseline.pledgeZeroYM,
                simPledgeZeroYM: simulated.pledgeZeroYM,
                baseAllDebtZeroYM: baseline.allDebtZeroYM,
                simAllDebtZeroYM: simulated.allDebtZeroYM,
                minCash: simulated.minCash,
                minCashYM: simulated.minCashYM
            }
        };
    }

    // ---------- 從 SYS_04 宿主擷取真實基準快照 ----------
    function buildSnapshotFromHost(customStartYM) {
        const targetYM = (typeof customStartYM === 'string' && /^\d{4}-\d{2}$/.test(customStartYM.trim()))
            ? customStartYM.trim() : getTodayYM();
        const todayYM = targetYM;
        const fallback = {
            anchorYM: todayYM,
            startCash: 0,
            startStockMarket: 0,
            startPledgeDebt: _sys09Cache.totalBal || 0,
            startLoanDebt: _sys14Cache.totalBal || 0,
            pledges: _sys09Cache.pledges || [],
            loans: _sys14Cache.loans || [],
            fallbackPledgeRate: _sys09Cache.weightedRate || 2.5,
            fallbackLoanRate: 2.5,
            scheduleByYM: {},
            yearTemplates: {},
            yearSummaries: {},
            availableYears: []
        };
        if (!_host || typeof _host.getYearsData !== 'function') return fallback;

        const rawYearsData = _host.getYearsData() || [];
        const vrEl = typeof document !== 'undefined' ? document.getElementById('viewRange') : null;
        const vrNum = vrEl ? parseInt(vrEl.value, 10) : 0;
        const syEl = typeof document !== 'undefined' ? document.getElementById('startYear') : null;
        const syNum = syEl ? parseInt(syEl.value, 10) : 0;
        const yearsData = (vrNum > 0 && vrNum < rawYearsData.length && syNum > 0)
            ? rawYearsData.filter(yd => yd && Number(yd.yearNum) >= syNum && Number(yd.yearNum) < syNum + vrNum)
            : rawYearsData;
        const scheduleByYM = {};
        const yearTemplates = {};
        const yearSummaries = {};
        const availableYears = [];
        let anchorRow = null;
        let lastAvailableRow = null;

        yearsData.forEach(yd => {
            if (!yd || !Array.isArray(yd.monthRows)) return;
            const yNum = parseInt(yd.yearNum, 10);
            if (!isNaN(yNum) && !availableYears.includes(yNum)) availableYears.push(yNum);
            if (!yearTemplates[yNum]) yearTemplates[yNum] = {};
            if (!yearSummaries[yNum]) yearSummaries[yNum] = { totalInc: 0, totalExpExclDebt: 0, netFlowExclDebt: 0, stockInvest: 0, pledgeRepay: 0 };
            yd.monthRows.forEach(r => {
                const ym = ymFromYearMonth(yd.yearNum, r.monthIndex);
                const cat = r.catVals || [];
                const pledgeInt = Math.abs(toNum(cat[11]));
                const pledgeBorrow = Math.abs(toNum(cat[12]));
                const pledgeRepay = Math.abs(toNum(cat[13]));
                const stockInvest = Math.abs(toNum(cat[14]));
                const cat5LoanPay = Math.abs(toNum(cat[5]));
                const cat9Withhold = Math.abs(toNum(cat[9]));
                // 若當月 Cat5 未單獨填寫、但已開啟「自動預扣 (Cat9 > 0)」，代表借貸月付已包在支出上限內，不可重複扣除
                const loanCoveredByBudget = (cat5LoanPay === 0 && cat9Withhold > 0);
                // 記錄該月原流水帳是否已有常規／變動收入（不含質押借出）
                const recordedIncome = Math.max(0, Math.round(toNum(r.overviewTotalInc) - pledgeBorrow));
                // 扣除全部債務本息（Cat11 質押利息 + Cat13 質押還本 + Cat5 借貸還款）後的純淨現金流，由模擬引擎雙軌對稱扣除
                const netFlowExclPledgeIntAndRepay = toNum(r.overviewNetFlow) + pledgeInt + pledgeRepay;
                const netFlowExclDebtService = netFlowExclPledgeIntAndRepay + cat5LoanPay;

                const netFlowExclDebtAndBorrow = Math.round(netFlowExclDebtService - pledgeBorrow);
                const monthExpExclDebt = Math.max(0, Math.round(recordedIncome - netFlowExclDebtAndBorrow));

                scheduleByYM[ym] = {
                    pledgeInt,
                    pledgeBorrow,
                    pledgeRepay,
                    stockInvest,
                    cat5LoanPay,
                    loanCoveredByBudget,
                    recordedIncome,
                    netFlowExclPledgeIntAndRepay,
                    netFlowExclDebtService
                };
                yearTemplates[yNum][r.monthIndex] = {
                    pledgeInt: 0,
                    pledgeBorrow: 0,
                    pledgeRepay,
                    cat5LoanPay: 0,
                    loanCoveredByBudget,
                    stockInvest,
                    recordedIncome,
                    netFlowExclPledgeIntAndRepay: netFlowExclDebtAndBorrow,
                    netFlowExclDebtService: netFlowExclDebtAndBorrow,
                    isCarriedTemplate: true
                };
                yearSummaries[yNum].totalInc += recordedIncome;
                yearSummaries[yNum].totalExpExclDebt += monthExpExclDebt;
                yearSummaries[yNum].netFlowExclDebt += netFlowExclDebtAndBorrow;
                yearSummaries[yNum].stockInvest += stockInvest;
                yearSummaries[yNum].pledgeRepay += pledgeRepay;

                if (ym === todayYM) {
                    anchorRow = { ym, row: r };
                }
                if (ym <= todayYM) {
                    lastAvailableRow = { ym, row: r };
                }
            });
        });

        const chosen = anchorRow || lastAvailableRow || (yearsData[0] && yearsData[0].monthRows[0] ? {
            ym: ymFromYearMonth(yearsData[0].yearNum, 0),
            row: yearsData[0].monthRows[0]
        } : null);

        if (chosen && chosen.row) {
            fallback.anchorYM = chosen.ym;
            fallback.startCash = Math.round(toNum(chosen.row.currentCash));
            fallback.startStockMarket = Math.round(toNum(chosen.row.stockMarket));
            fallback.startPledgeDebt = Math.round(toNum(chosen.row.stockPledge));
            fallback.startLoanDebt = Math.round(toNum(chosen.row.creditLoan));
        }
        availableYears.sort((a, b) => a - b);
        fallback.scheduleByYM = scheduleByYM;
        fallback.yearTemplates = yearTemplates;
        fallback.yearSummaries = yearSummaries;
        fallback.availableYears = availableYears;
        return fallback;
    }

    // ---------- Modal UI 注入與渲染（高對比、零 backdrop-filter: blur） ----------
    function ensureModalDom() {
        if (typeof document === 'undefined') return null;
        let overlay = document.getElementById('sys04DebtSimModal');
        if (overlay) return overlay;

        const style = document.createElement('style');
        style.id = 'sys04-debt-sim-style';
        style.textContent = `
            #sys04DebtSimModal {
                position: fixed;
                inset: 0;
                z-index: 12050;
                background: rgba(24, 30, 27, 0.62);
                display: none;
                align-items: center;
                justify-content: center;
                padding: 14px;
                box-sizing: border-box;
            }
            #sys04DebtSimModal.is-open { display: flex; }
            .dsim-dialog {
                width: min(1360px, 96vw);
                height: min(92vh, 920px);
                max-height: 94vh;
                background: #fdfcf9;
                color: #1f2937;
                border: 1.5px solid #cbd5ce;
                border-radius: 14px;
                box-shadow: 0 22px 52px rgba(15, 23, 20, 0.30);
                display: flex;
                flex-direction: column;
                overflow: hidden;
                font-family: inherit;
            }
            .dsim-header {
                flex-shrink: 0;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 10px 16px;
                background: #eef3ef;
                border-bottom: 1px solid #d5dfd7;
            }
            .dsim-title-wrap {
                min-width: 0;
                display: flex;
                flex-direction: column;
                gap: 2px;
            }
            .dsim-title-row {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-wrap: wrap;
            }
            .dsim-title-wrap h3 {
                margin: 0;
                font-size: 15.5px;
                font-weight: 800;
                color: #1b3a2d;
            }
            .dsim-sandbox-pill {
                display: inline-flex;
                align-items: center;
                padding: 2px 8px;
                border-radius: 999px;
                background: #fef6d8;
                border: 1px solid #ebd488;
                color: #784f08;
                font-size: 11px;
                font-weight: 700;
                white-space: nowrap;
            }
            .dsim-subtitle {
                font-size: 11.5px;
                color: #475569;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .dsim-header-actions {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                flex-shrink: 0;
            }
            .dsim-reset-top-btn {
                border: 1px solid #bcc8c0;
                background: #ffffff;
                color: #334155;
                border-radius: 7px;
                padding: 5px 10px;
                font-size: 12px;
                font-weight: 700;
                cursor: pointer;
                white-space: nowrap;
            }
            .dsim-reset-top-btn:hover { background: #f1f5f9; color: #0f172a; }
            .dsim-close-btn {
                border: 1px solid #cbd5e1;
                background: #ffffff;
                color: #334155;
                border-radius: 8px;
                width: 30px;
                height: 30px;
                font-size: 18px;
                font-weight: 700;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
            }
            .dsim-close-btn:hover { background: #f1f5f9; color: #0f172a; }

            /* 左右雙欄儀表板主體 */
            .dsim-workspace {
                flex: 1 1 auto;
                min-height: 0;
                display: grid;
                grid-template-columns: 372px minmax(0, 1fr);
                overflow: hidden;
            }
            .dsim-sidebar {
                overflow-y: auto;
                padding: 12px 13px 16px;
                background: #f3f6f4;
                border-right: 1px solid #d5dfd7;
                display: flex;
                flex-direction: column;
                gap: 10px;
                min-height: 0;
            }
            .dsim-main {
                overflow-y: auto;
                padding: 12px 16px 18px;
                background: #fdfcf9;
                display: flex;
                flex-direction: column;
                gap: 12px;
                min-width: 0;
                min-height: 0;
            }
            @media (max-width: 980px) {
                .dsim-workspace {
                    display: flex;
                    flex-direction: column;
                    overflow-y: auto;
                }
                .dsim-sidebar {
                    overflow: visible;
                    border-right: none;
                    border-bottom: 1px solid #d5dfd7;
                    flex-shrink: 0;
                }
                .dsim-main {
                    overflow: visible;
                    flex-shrink: 0;
                }
            }

            /* 左側三張精簡設定卡 */
            .dsim-card {
                flex-shrink: 0;
                background: #ffffff;
                border: 1px solid #d8e1db;
                border-radius: 10px;
                padding: 10px 12px;
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .dsim-card-title {
                font-size: 12.5px;
                font-weight: 800;
                color: #1b4332;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
                padding-bottom: 5px;
                border-bottom: 1px solid #edf2ee;
            }
            .dsim-field {
                display: flex;
                flex-direction: column;
                gap: 3px;
                min-width: 0;
            }
            .dsim-field label {
                font-size: 11px;
                font-weight: 700;
                color: #3f5249;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .dsim-field input[type="number"],
            .dsim-field input[type="month"],
            .dsim-field input[type="text"],
            .dsim-field select {
                width: 100%;
                min-width: 0;
                height: 30px;
                padding: 3px 7px;
                border: 1px solid #c2cec6;
                border-radius: 6px;
                background: #ffffff;
                color: #111827;
                font-size: 12px;
                font-weight: 600;
                box-sizing: border-box;
            }
            .dsim-two-col {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 7px 8px;
            }
            .dsim-range-pair {
                display: grid;
                grid-template-columns: 1fr auto 1fr;
                gap: 5px;
                align-items: center;
            }
            .dsim-range-sep {
                font-size: 12px;
                font-weight: 700;
                color: #64748b;
                text-align: center;
            }
            .dsim-horizon-pills {
                display: grid;
                grid-template-columns: repeat(8, minmax(0, 1fr));
                gap: 3px;
            }
            .dsim-pill {
                border: 1px solid #c2cec6;
                background: #f8faf9;
                color: #273c32;
                border-radius: 5px;
                padding: 4px 1px;
                font-size: 10.5px;
                font-weight: 700;
                cursor: pointer;
                text-align: center;
                white-space: nowrap;
            }
            .dsim-pill.active {
                background: #2d5a45;
                border-color: #2d5a45;
                color: #ffffff;
            }
            .dsim-inline-check {
                display: flex;
                align-items: flex-start;
                gap: 6px;
                font-size: 11px;
                font-weight: 600;
                color: #334155;
                line-height: 1.35;
                cursor: pointer;
                padding-top: 2px;
            }
            .dsim-inline-check input { margin-top: 2px; flex-shrink: 0; }
            .dsim-preset-btns {
                display: flex;
                gap: 4px;
                flex-wrap: wrap;
            }
            .dsim-preset-btn {
                border: 1px solid #cbd5e1;
                background: #f8fafc;
                color: #334155;
                border-radius: 5px;
                padding: 3px 7px;
                font-size: 11px;
                font-weight: 700;
                cursor: pointer;
                white-space: nowrap;
            }
            .dsim-preset-btn:hover { background: #e8f1ec; border-color: #7da692; color: #1b4332; }
            .dsim-exc-divider {
                border-top: 1px dashed #d1ded5;
                padding-top: 7px;
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .dsim-exc-row-b {
                display: grid;
                grid-template-columns: 1.05fr 0.95fr auto;
                gap: 5px;
                align-items: center;
            }
            .dsim-exc-add-btn {
                height: 30px;
                padding: 0 9px;
                border: 1px solid #1f5c3f;
                background: #1f5c3f;
                color: #ffffff;
                border-radius: 6px;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
                white-space: nowrap;
            }
            .dsim-exc-add-btn:hover { background: #16442e; }
            .dsim-exc-list {
                display: flex;
                flex-wrap: wrap;
                gap: 5px;
                align-items: center;
            }
            .dsim-exc-chip {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                background: #eef7f1;
                border: 1px solid #9cc2aa;
                color: #16442e;
                border-radius: 999px;
                padding: 2px 8px;
                font-size: 11px;
                font-weight: 700;
            }
            .dsim-exc-del {
                border: none;
                background: #fee2e2;
                color: #991b1b;
                border-radius: 50%;
                width: 16px;
                height: 16px;
                font-size: 10px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                padding: 0;
            }
            .dsim-label-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 4px;
            }
            .dsim-mini-acts {
                display: inline-flex;
                gap: 3px;
            }
            .dsim-mini-act {
                border: 1px solid #cbd5e1;
                background: #ffffff;
                color: #334155;
                border-radius: 4px;
                padding: 1px 5px;
                font-size: 10px;
                font-weight: 700;
                cursor: pointer;
                line-height: 1.3;
            }
            .dsim-mini-act:hover { background: #e8f1ec; border-color: #7da692; color: #1b4332; }
            .dsim-mini-act.is-zero:hover { background: #fee2e2; border-color: #fca5a5; color: #991b1b; }
            .dsim-details {
                background: #ffffff;
                border: 1px solid #dbe2dd;
                border-radius: 10px;
                padding: 8px 11px;
            }
            .dsim-details > summary {
                cursor: pointer;
                font-size: 12px;
                font-weight: 800;
                color: #475569;
                list-style: none;
                display: flex;
                align-items: center;
                justify-content: space-between;
                user-select: none;
            }
            .dsim-details > summary::-webkit-details-marker { display: none; }
            .dsim-details > summary::after {
                content: '▾ 展開';
                font-size: 10.5px;
                font-weight: 700;
                color: #64748b;
            }
            .dsim-details[open] > summary::after { content: '▴ 收合'; }
            .dsim-details-body {
                margin-top: 8px;
                padding-top: 8px;
                border-top: 1px dashed #d1ded5;
                display: flex;
                flex-direction: column;
                gap: 7px;
            }
            .dsim-repay-badge {
                display: inline-block;
                margin-left: 5px;
                padding: 1px 5px;
                border-radius: 4px;
                background: #dcfce7;
                color: #166534;
                font-size: 10px;
                font-weight: 700;
                vertical-align: middle;
            }
            .dsim-int-drop { color: #166534 !important; font-weight: 700; }

            /* 右側結果區（全部禁止 flex 壓縮，確保明細表永不被壓扁） */
            .dsim-kpi-grid {
                flex-shrink: 0;
                display: grid;
                grid-template-columns: repeat(4, minmax(0, 1fr));
                gap: 9px;
            }
            @media (max-width: 720px) {
                .dsim-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            }
            .dsim-kpi-card {
                background: #ffffff;
                border: 1px solid #dbe2dd;
                border-radius: 10px;
                padding: 9px 11px;
                display: flex;
                flex-direction: column;
                gap: 2px;
            }
            .dsim-kpi-label { font-size: 11px; font-weight: 700; color: #52635b; }
            .dsim-kpi-val { font-size: 17px; font-weight: 800; color: #111827; font-variant-numeric: tabular-nums; }
            .dsim-kpi-sub { font-size: 11px; color: #475569; line-height: 1.35; }
            .dsim-kpi-good { color: #166534; font-weight: 700; }
            .dsim-kpi-warn { color: #b91c1c; font-weight: 700; }

            .dsim-chart-box {
                flex-shrink: 0;
                background: #ffffff;
                border: 1px solid #dbe2dd;
                border-radius: 10px;
                padding: 10px 13px;
            }
            .dsim-chart-top {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 8px;
                margin-bottom: 8px;
            }
            .dsim-chart-tabs { display: flex; gap: 5px; flex-wrap: wrap; }
            .dsim-tab-btn {
                border: 1px solid #cbd5e1;
                background: #f8fafc;
                color: #334155;
                border-radius: 6px;
                padding: 4px 10px;
                font-size: 11.5px;
                font-weight: 700;
                cursor: pointer;
            }
            .dsim-tab-btn.active {
                background: #1f4d36;
                border-color: #1f4d36;
                color: #ffffff;
            }
            .dsim-canvas-wrap {
                position: relative;
                width: 100%;
                height: 235px;
            }

            .dsim-table-card {
                flex-shrink: 0;
                background: #ffffff;
                border: 1px solid #dbe2dd;
                border-radius: 10px;
                overflow: hidden;
                display: flex;
                flex-direction: column;
            }
            .dsim-table-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 8px;
                padding: 8px 13px;
                background: #f3f6f4;
                border-bottom: 1px solid #dbe2dd;
                font-size: 12.5px;
                font-weight: 800;
                color: #1f3a2e;
            }
            .dsim-table-scroll {
                min-height: 260px;
                max-height: 360px;
                overflow: auto;
                width: 100%;
                background: #ffffff;
            }
            #sys04DebtSimModal table.dsim-table {
                width: 100% !important;
                min-width: 640px !important;
                table-layout: auto !important;
                border-collapse: collapse !important;
                border-spacing: 0 !important;
                font-size: 12px !important;
                font-variant-numeric: tabular-nums;
                text-align: right !important;
            }
            #sys04DebtSimModal table.dsim-table thead tr:nth-child(1) th {
                position: sticky !important;
                top: 0 !important;
                left: auto !important;
                z-index: 4 !important;
                height: auto !important;
                min-height: 0 !important;
                background: #eef3ef !important;
                background-color: #eef3ef !important;
                color: #1f3a2e !important;
                font-weight: 700 !important;
                padding: 8px 10px !important;
                border-bottom: 1.5px solid #cbd5ce !important;
                border-right: 1px solid #dce4de !important;
                text-align: right !important;
                white-space: nowrap !important;
            }
            #sys04DebtSimModal table.dsim-table thead tr:nth-child(1) th:first-child {
                text-align: center !important;
            }
            #sys04DebtSimModal table.dsim-table tbody td {
                padding: 7px 10px !important;
                border-bottom: 1px solid #e7ece8 !important;
                border-right: 1px solid #eef2ef !important;
                text-align: right !important;
                white-space: nowrap !important;
                color: #1f2937 !important;
                background-color: #ffffff !important;
                overflow: visible !important;
            }
            #sys04DebtSimModal table.dsim-table tbody td:first-child {
                position: static !important;
                left: auto !important;
                z-index: auto !important;
                text-align: center !important;
                border-right: 1px solid #dce4de !important;
                min-width: 98px;
            }
            #sys04DebtSimModal table.dsim-table tbody tr:nth-child(even) td {
                background-color: #f8faf9 !important;
            }
            #sys04DebtSimModal table.dsim-table tbody tr.is-cash-neg td {
                background-color: #fef2f2 !important;
            }
            .dsim-arrow {
                display: inline-block;
                margin: 0 4px;
                color: #64748b;
                font-weight: 600;
            }
            .dsim-cash-badge {
                display: inline-block;
                padding: 1px 5px;
                border-radius: 4px;
                background: #fee2e2;
                color: #991b1b;
                font-size: 10px;
                font-weight: 700;
                margin-left: 4px;
            }
        `;
        document.head.appendChild(style);

        overlay = document.createElement('div');
        overlay.id = 'sys04DebtSimModal';
        overlay.innerHTML = `
            <div class="dsim-dialog" role="dialog" aria-modal="true" aria-label="未來負債還款與淨資產沙盒模擬器">
                <div class="dsim-header">
                    <div class="dsim-title-wrap">
                        <div class="dsim-title-row">
                            <h3>🔮 未來負債還款與淨資產沙盒模擬器</h3>
                            <span class="dsim-sandbox-pill">🧪 純沙盒推演・絕不修改真實帳本</span>
                            <span id="dsimSourceBadge" style="font-size:11px; color:#475569; font-weight:600;"></span>
                        </div>
                        <div class="dsim-subtitle" id="dsimAnchorDesc">載入基準快照中...</div>
                    </div>
                    <div class="dsim-header-actions">
                        <button type="button" class="dsim-reset-top-btn dsim-preset-btn" data-preset="reset">↺ 歸零重設</button>
                        <button type="button" class="dsim-close-btn" id="dsimCloseBtn" title="關閉模擬器">&times;</button>
                    </div>
                </div>

                <div class="dsim-workspace">
                    <!-- 左側：極簡直覺債務調整欄 -->
                    <aside class="dsim-sidebar">
                        <div class="dsim-card">
                            <div class="dsim-card-title"><span>📅 模擬期間（最長 99 年）</span></div>
                            <div class="dsim-range-pair">
                                <input type="month" id="dsimStartYM" title="起算基準年月">
                                <span class="dsim-range-sep">～</span>
                                <input type="month" id="dsimEndYM" title="模擬目標年月">
                            </div>
                            <div class="dsim-horizon-pills" id="dsimHorizonPills">
                                <button type="button" class="dsim-pill" data-m="12">1年</button>
                                <button type="button" class="dsim-pill active" data-m="24">2年</button>
                                <button type="button" class="dsim-pill" data-m="60">5年</button>
                                <button type="button" class="dsim-pill" data-m="120">10年</button>
                                <button type="button" class="dsim-pill" data-m="240">20年</button>
                                <button type="button" class="dsim-pill" data-m="360">30年</button>
                                <button type="button" class="dsim-pill" data-m="480">40年</button>
                                <button type="button" class="dsim-pill" data-m="1188">99年</button>
                            </div>
                        </div>

                        <div class="dsim-card">
                            <div class="dsim-card-title">
                                <span>💳 債務調整</span>
                                <div class="dsim-preset-btns">
                                    <button type="button" class="dsim-preset-btn" data-preset="p20k">+2萬/月</button>
                                    <button type="button" class="dsim-preset-btn" data-preset="p50k">+5萬/月</button>
                                    <button type="button" class="dsim-preset-btn" data-preset="lump500k">單筆50萬</button>
                                </div>
                            </div>

                            <div style="background:#f5f8f5; border:1px solid #cbd9cf; border-radius:7px; padding:7px 9px; margin-bottom:2px;">
                                <div style="font-size:11px; font-weight:700; color:#2b3a32; margin-bottom:5px;">起算餘額（直接改數字，不重扣當月現金）</div>
                                <div class="dsim-two-col">
                                    <div class="dsim-field">
                                        <div class="dsim-label-row">
                                            <label for="dsimInitPledgeOverride" style="font-size:11px;">質押起算 ($)</label>
                                            <span class="dsim-mini-acts">
                                                <button type="button" class="dsim-mini-act is-zero" id="dsimZeroInitPledge" title="將起算質押歸零">歸零</button>
                                                <button type="button" class="dsim-mini-act" id="dsimResetInitPledge" title="還原 SYS_09 餘額">還原</button>
                                            </span>
                                        </div>
                                        <input type="number" id="dsimInitPledgeOverride" min="0" step="10000" placeholder="依 SYS_09">
                                        <div id="dsimInitPledgeHint" style="font-size:10px; color:#52635b; margin-top:2px;">原值 --</div>
                                    </div>
                                    <div class="dsim-field">
                                        <div class="dsim-label-row">
                                            <label for="dsimInitLoanOverride" style="font-size:11px;">借貸起算 ($)</label>
                                            <span class="dsim-mini-acts">
                                                <button type="button" class="dsim-mini-act is-zero" id="dsimZeroInitLoan" title="將起算借貸歸零">歸零</button>
                                                <button type="button" class="dsim-mini-act" id="dsimResetInitLoan" title="還原 SYS_14 餘額">還原</button>
                                            </span>
                                        </div>
                                        <input type="number" id="dsimInitLoanOverride" min="0" step="10000" placeholder="依 SYS_14">
                                        <div id="dsimInitLoanHint" style="font-size:10px; color:#52635b; margin-top:2px;">原值 --</div>
                                    </div>
                                </div>
                            </div>

                            <div class="dsim-two-col">
                                <div class="dsim-field">
                                    <label for="dsimExtraPledge">每月多還質押 ($)</label>
                                    <input type="number" id="dsimExtraPledge" min="0" step="5000" value="0">
                                </div>
                                <div class="dsim-field">
                                    <label for="dsimExtraLoan">每月多還借貸 ($)</label>
                                    <input type="number" id="dsimExtraLoan" min="0" step="5000" value="0">
                                </div>
                            </div>
                            <div class="dsim-two-col">
                                <div class="dsim-field">
                                    <label for="dsimLumpPledge">單筆大還質押 ($)</label>
                                    <input type="number" id="dsimLumpPledge" min="0" step="50000" value="0" placeholder="金額">
                                </div>
                                <div class="dsim-field">
                                    <label for="dsimLumpPledgeYM">還款年月</label>
                                    <input type="month" id="dsimLumpPledgeYM" title="選擇預計單筆還質押的年份與月份">
                                </div>
                            </div>
                            <div class="dsim-two-col">
                                <div class="dsim-field">
                                    <label for="dsimLumpLoan">單筆大還借貸 ($)</label>
                                    <input type="number" id="dsimLumpLoan" min="0" step="50000" value="0" placeholder="金額">
                                </div>
                                <div class="dsim-field">
                                    <label for="dsimLumpLoanYM">還款年月</label>
                                    <input type="month" id="dsimLumpLoanYM" title="選擇預計單筆還借貸的年份與月份">
                                </div>
                            </div>

                            <div class="dsim-exc-divider">
                                <div class="dsim-field">
                                    <label for="dsimExcName">✨ 例外單筆流入（選填，如勞退／賣股）</label>
                                    <input type="text" id="dsimExcName" placeholder="事件名稱（例：勞退一次領）">
                                </div>
                                <div class="dsim-exc-row-b">
                                    <input type="month" id="dsimExcYM" title="入帳年月">
                                    <input type="number" id="dsimExcAmt" min="0" step="50000" placeholder="金額 ($)">
                                    <button type="button" class="dsim-exc-add-btn" id="dsimExcAddBtn">＋新增</button>
                                </div>
                                <div class="dsim-exc-list" id="dsimExcList"></div>
                            </div>
                        </div>

                        <details class="dsim-details">
                            <summary>⚙️ 進階設定（範本年度／扣現／清償順序）</summary>
                            <div class="dsim-details-body">
                                <div style="background:#f5f8f5; border:1px solid #cbd9cf; border-radius:7px; padding:7px 9px; font-size:11px; color:#2b3a32; line-height:1.45;">
                                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
                                        <span style="font-weight:700;">📊 SYS_04 年度收支延續</span>
                                        <span id="dsimLedgerRangeBadge" style="font-size:10px; padding:1px 6px; border-radius:999px; background:#e2eee6; color:#166534; font-weight:700;">--</span>
                                    </div>
                                    <div class="dsim-field" style="margin-bottom:4px;">
                                        <label for="dsimTemplateYear" style="font-size:10.5px; color:#475569;">未檢視年度延續範本</label>
                                        <select id="dsimTemplateYear" style="font-size:11.5px; padding:4px 6px;"></select>
                                    </div>
                                    <div id="dsimTemplateSummary" style="font-size:10.5px; color:#475569;"></div>
                                </div>
                                <div class="dsim-two-col">
                                    <div class="dsim-field">
                                        <label for="dsimStrategy">質押清償順序</label>
                                        <select id="dsimStrategy">
                                            <option value="rate_desc">高利率優先（最省息）</option>
                                            <option value="balance_asc">小額優先（降筆數）</option>
                                        </select>
                                    </div>
                                    <div class="dsim-field">
                                        <label for="dsimStockCagr">股票預估年化 (%)</label>
                                        <input type="number" id="dsimStockCagr" min="-20" max="30" step="0.5" value="0">
                                    </div>
                                </div>
                                <label class="dsim-inline-check">
                                    <input type="checkbox" id="dsimDeductCashPledge" checked>
                                    <span>質押額外還款從模擬現金扣除</span>
                                </label>
                                <label class="dsim-inline-check">
                                    <input type="checkbox" id="dsimDeductCashLoan" checked>
                                    <span>借貸額外還款從模擬現金扣除</span>
                                </label>
                                <label class="dsim-inline-check">
                                    <input type="checkbox" id="dsimApplyInitDebtToBase" checked>
                                    <span>起算負債調整同步套用於基準</span>
                                </label>
                                <label class="dsim-inline-check">
                                    <input type="checkbox" id="dsimApplyExcToBase">
                                    <span>例外流入同步套用於基準</span>
                                </label>
                            </div>
                        </details>
                    </aside>

                    <!-- 右側：精簡 KPI、餘額與利息曲線、清爽 6 欄明細表 -->
                    <section class="dsim-main">
                        <div class="dsim-kpi-grid" id="dsimKpiGrid"></div>

                        <div class="dsim-chart-box">
                            <div class="dsim-chart-top">
                                <div class="dsim-chart-tabs" id="dsimChartTabs">
                                    <button type="button" class="dsim-tab-btn active" data-tab="debt">📉 負債餘額變化</button>
                                    <button type="button" class="dsim-tab-btn" data-tab="interest">💰 每月利息變化</button>
                                    <button type="button" class="dsim-tab-btn" data-tab="cash">💸 模擬現金水位</button>
                                </div>
                                <span id="dsimCashAlert" style="font-size:11.5px; font-weight:700;"></span>
                            </div>
                            <div class="dsim-canvas-wrap">
                                <canvas id="dsimChartCanvas"></canvas>
                            </div>
                        </div>

                        <div class="dsim-table-card">
                            <div class="dsim-table-header">
                                <span id="dsimTableTitle">📋 逐月負債與利息變化表</span>
                                <span style="display:inline-flex; gap:4px;">
                                    <button type="button" class="dsim-preset-btn" id="dsimBtnViewMonthly" data-gran="monthly">逐月明細</button>
                                    <button type="button" class="dsim-preset-btn" id="dsimBtnViewYearly" data-gran="yearly">年度彙總</button>
                                </span>
                            </div>
                            <div class="dsim-table-scroll">
                                <table class="dsim-table">
                                    <thead>
                                        <tr>
                                            <th>月份</th>
                                            <th>質押餘額</th>
                                            <th>借貸餘額</th>
                                            <th>當月質押息</th>
                                            <th>當月借貸息</th>
                                            <th>模擬期末現金</th>
                                        </tr>
                                    </thead>
                                    <tbody id="dsimTableBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </section>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeDebtSimulatorModal();
        });
        document.getElementById('dsimCloseBtn').addEventListener('click', closeDebtSimulatorModal);

        // 快捷區間按鈕（一鍵更新目標年月）
        overlay.querySelectorAll('#dsimHorizonPills .dsim-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                const months = parseInt(btn.getAttribute('data-m'), 10) || 24;
                const startEl = document.getElementById('dsimStartYM');
                const endEl = document.getElementById('dsimEndYM');
                const startYM = (startEl && /^\d{4}-\d{2}$/.test(startEl.value)) ? startEl.value : getTodayYM();
                if (endEl) endEl.value = addMonthsYM(startYM, months);
                syncHorizonPillHighlight();
                recalcAndRenderModal();
            });
        });

        // 圖表分頁
        overlay.querySelectorAll('#dsimChartTabs .dsim-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                overlay.querySelectorAll('#dsimChartTabs .dsim-tab-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                _currentChartTab = btn.getAttribute('data-tab') || 'debt';
                saveSimState();
                if (_lastSimState) renderSimChart(_lastSimState);
            });
        });

        // 明細表「逐月 / 年度彙總」切換
        ['dsimBtnViewMonthly', 'dsimBtnViewYearly'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    _tableGranularity = btn.getAttribute('data-gran') || 'monthly';
                    saveSimState();
                    if (_lastSimState) renderSimTable(_lastSimState);
                });
            }
        });

        // 起迄年月變更時同步快捷鍵高亮並防呆（確保目標月 > 起算月）
        ['dsimStartYM', 'dsimEndYM'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('change', () => {
                    const sEl = document.getElementById('dsimStartYM');
                    const eEl = document.getElementById('dsimEndYM');
                    if (sEl && eEl && /^\d{4}-\d{2}$/.test(sEl.value) && /^\d{4}-\d{2}$/.test(eEl.value)) {
                        if (diffMonthsYM(sEl.value, eEl.value) < 1) {
                            eEl.value = addMonthsYM(sEl.value, 12);
                        }
                    }
                    syncHorizonPillHighlight();
                    recalcAndRenderModal();
                });
            }
        });

        // 起算負債微調輸入監聽（標記為使用者手動微調，清空則恢復跟隨原值）
        ['dsimInitPledgeOverride', 'dsimInitLoanOverride'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                const onEdit = () => {
                    el.dataset.userEdited = (el.value.trim() !== '') ? '1' : '0';
                    recalcAndRenderModal();
                };
                el.addEventListener('input', onEdit);
                el.addEventListener('change', onEdit);
            }
        });
        const bindInitQuickBtn = (btnId, inputId, mode) => {
            const btn = document.getElementById(btnId);
            if (!btn) return;
            btn.addEventListener('click', () => {
                const el = document.getElementById(inputId);
                if (!el) return;
                if (mode === 'zero') {
                    el.value = '0';
                    el.dataset.userEdited = '1';
                } else {
                    el.value = '';
                    el.dataset.userEdited = '0';
                }
                recalcAndRenderModal();
            });
        };
        bindInitQuickBtn('dsimZeroInitPledge', 'dsimInitPledgeOverride', 'zero');
        bindInitQuickBtn('dsimResetInitPledge', 'dsimInitPledgeOverride', 'reset');
        bindInitQuickBtn('dsimZeroInitLoan', 'dsimInitLoanOverride', 'zero');
        bindInitQuickBtn('dsimResetInitLoan', 'dsimInitLoanOverride', 'reset');

        // 輸入即時重算
        ['dsimExtraPledge', 'dsimExtraLoan', 'dsimLumpPledge', 'dsimLumpPledgeYM', 'dsimLumpLoan', 'dsimLumpLoanYM', 'dsimStrategy', 'dsimStockCagr', 'dsimDeductCashPledge', 'dsimDeductCashLoan', 'dsimApplyInitDebtToBase', 'dsimTemplateYear', 'dsimApplyExcToBase']
            .forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.addEventListener('input', recalcAndRenderModal);
                    el.addEventListener('change', recalcAndRenderModal);
                }
            });

        // 情境快捷鍵
        overlay.querySelectorAll('.dsim-preset-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const p = btn.getAttribute('data-preset');
                const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
                const startYM = (document.getElementById('dsimStartYM')?.value) || getTodayYM();
                const nextYM = addMonthsYM(startYM, 1);
                if (p === 'reset') {
                    setVal('dsimExtraPledge', 0);
                    setVal('dsimExtraLoan', 0);
                    setVal('dsimLumpPledge', 0);
                    setVal('dsimLumpPledgeYM', nextYM);
                    setVal('dsimLumpLoan', 0);
                    setVal('dsimLumpLoanYM', nextYM);
                    setVal('dsimStockCagr', 0);
                    ['dsimInitPledgeOverride', 'dsimInitLoanOverride'].forEach(id => {
                        const el = document.getElementById(id);
                        if (el) { el.dataset.userEdited = '0'; el.value = ''; }
                    });
                    ['dsimApplyInitDebtToBase', 'dsimDeductCashPledge', 'dsimDeductCashLoan'].forEach(id => {
                        const cb = document.getElementById(id);
                        if (cb) cb.checked = true;
                    });
                    const tplSel = document.getElementById('dsimTemplateYear');
                    if (tplSel && tplSel.options.length > 0) tplSel.selectedIndex = tplSel.options.length - 1;
                    _exceptionIncomes = [];
                    renderExceptionIncomeList();
                    clearSimState();
                } else if (p === 'p20k') {
                    setVal('dsimExtraPledge', 20000);
                } else if (p === 'p50k') {
                    setVal('dsimExtraPledge', 50000);
                } else if (p === 'lump500k') {
                    setVal('dsimLumpPledge', 500000);
                    setVal('dsimLumpPledgeYM', nextYM);
                }
                recalcAndRenderModal();
            });
        });

        const addExcBtn = document.getElementById('dsimExcAddBtn');
        if (addExcBtn) {
            addExcBtn.addEventListener('click', () => {
                const nameEl = document.getElementById('dsimExcName');
                const ymEl = document.getElementById('dsimExcYM');
                const amtEl = document.getElementById('dsimExcAmt');
                const amt = Math.round(toNum(amtEl ? amtEl.value : 0));
                const ym = (ymEl && /^\d{4}-\d{2}$/.test(ymEl.value)) ? ymEl.value : ((document.getElementById('dsimStartYM')?.value) || getTodayYM());
                const name = String(nameEl ? nameEl.value : '').trim() || '例外單筆收入';
                if (amt <= 0) {
                    if (_host && typeof _host.showToast === 'function') _host.showToast('請輸入大於 0 的例外收入金額', 'warning', 2400);
                    return;
                }
                _exceptionIncomes.push({
                    id: 'exc_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
                    name,
                    ym,
                    amount: amt
                });
                _exceptionIncomes.sort((a, b) => a.ym.localeCompare(b.ym));
                if (nameEl) nameEl.value = '';
                if (amtEl) amtEl.value = '';
                renderExceptionIncomeList();
                recalcAndRenderModal();
            });
        }

        return overlay;
    }

    function renderExceptionIncomeList() {
        const box = document.getElementById('dsimExcList');
        if (!box) return;
        if (_exceptionIncomes.length === 0) {
            box.innerHTML = `<span style="font-size:11.5px; color:#52635b;">尚未新增例外單筆收入（可輸入如勞退一次領、保單到期、賣股回流等特定年月進帳）</span>`;
            return;
        }
        const total = _exceptionIncomes.reduce((s, e) => s + e.amount, 0);
        box.innerHTML = _exceptionIncomes.map((e, idx) => `
            <span class="dsim-exc-chip">
                <span>${escapeHtml(e.ym)}｜${escapeHtml(e.name)} <strong>+${fmtMoney(e.amount)}</strong></span>
                <button type="button" class="dsim-exc-del" data-idx="${idx}" title="移除此筆">×</button>
            </span>
        `).join('') + `<span style="font-size:11.5px; font-weight:700; color:#166534; margin-left:4px;">合計 +${fmtMoney(total)}</span>`;

        box.querySelectorAll('.dsim-exc-del').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.getAttribute('data-idx'), 10);
                if (!isNaN(idx) && idx >= 0 && idx < _exceptionIncomes.length) {
                    _exceptionIncomes.splice(idx, 1);
                    renderExceptionIncomeList();
                    recalcAndRenderModal();
                }
            });
        });
    }

    function syncHorizonPillHighlight() {
        const sVal = document.getElementById('dsimStartYM')?.value || '';
        const eVal = document.getElementById('dsimEndYM')?.value || '';
        const diff = (/^\d{4}-\d{2}$/.test(sVal) && /^\d{4}-\d{2}$/.test(eVal)) ? diffMonthsYM(sVal, eVal) : -1;
        document.querySelectorAll('#dsimHorizonPills .dsim-pill').forEach(b => {
            b.classList.toggle('active', parseInt(b.getAttribute('data-m'), 10) === diff);
        });
    }

    function readModalParams() {
        const startRaw = document.getElementById('dsimStartYM')?.value || '';
        const endRaw = document.getElementById('dsimEndYM')?.value || '';
        const startYM = /^\d{4}-\d{2}$/.test(startRaw) ? startRaw : getTodayYM();
        const rawDiff = /^\d{4}-\d{2}$/.test(endRaw) ? diffMonthsYM(startYM, endRaw) : 24;
        const horizonMonths = Math.max(1, Math.min(1188, rawDiff > 0 ? rawDiff : 24));
        const lpYM = document.getElementById('dsimLumpPledgeYM')?.value || '';
        const llYM = document.getElementById('dsimLumpLoanYM')?.value || '';
        return {
            startYM,
            horizonMonths,
            extraMonthlyPledge: toNum(document.getElementById('dsimExtraPledge')?.value),
            extraMonthlyLoan: toNum(document.getElementById('dsimExtraLoan')?.value),
            lumpSumPledge: toNum(document.getElementById('dsimLumpPledge')?.value),
            lumpSumPledgeYM: /^\d{4}-\d{2}$/.test(lpYM) ? lpYM : addMonthsYM(startYM, 1),
            lumpSumLoan: toNum(document.getElementById('dsimLumpLoan')?.value),
            lumpSumLoanYM: /^\d{4}-\d{2}$/.test(llYM) ? llYM : addMonthsYM(startYM, 1),
            pledgeStrategy: document.getElementById('dsimStrategy')?.value || 'rate_desc',
            stockCagr: toNum(document.getElementById('dsimStockCagr')?.value),
            deductExtraPledgeFromCash: !!document.getElementById('dsimDeductCashPledge')?.checked,
            deductExtraLoanFromCash: !!document.getElementById('dsimDeductCashLoan')?.checked,
            deductExtraFromCash: !!(document.getElementById('dsimDeductCashPledge')?.checked && document.getElementById('dsimDeductCashLoan')?.checked),
            initPledgeOverride: (() => {
                const el = document.getElementById('dsimInitPledgeOverride');
                return (el && el.dataset.userEdited === '1' && el.value.trim() !== '') ? Math.max(0, Math.round(toNum(el.value))) : null;
            })(),
            initLoanOverride: (() => {
                const el = document.getElementById('dsimInitLoanOverride');
                return (el && el.dataset.userEdited === '1' && el.value.trim() !== '') ? Math.max(0, Math.round(toNum(el.value))) : null;
            })(),
            applyInitDebtToBaseline: !!document.getElementById('dsimApplyInitDebtToBase')?.checked,
            templateYear: parseInt(document.getElementById('dsimTemplateYear')?.value, 10) || 0,
            simMonthlyIncome: 0,
            simAnnualIncome: 0,
            simAnnualIncomeMonth: 12,
            simIncomeMode: 'fill_blank',
            applyExceptionsToBaseline: !!document.getElementById('dsimApplyExcToBase')?.checked,
            exceptionIncomes: _exceptionIncomes.slice()
        };
    }

    function renderSimChart(result) {
        const canvas = document.getElementById('dsimChartCanvas');
        if (!canvas || typeof global.Chart !== 'function') return;
        if (_simChartInstance) {
            try { _simChartInstance.destroy(); } catch (e) {}
            _simChartInstance = null;
        }
        const totalSteps = result.baseline.rows.length - 1;
        const pickIdx = [];
        const isAnnualSample = totalSteps > 120;
        for (let i = 0; i < result.baseline.rows.length; i++) {
            const r = result.baseline.rows[i];
            if (_currentChartTab === 'interest' && i === 0) continue;
            const isFirstValid = (_currentChartTab === 'interest') ? (i === 1) : (i === 0);
            const isLast = (i === result.baseline.rows.length - 1);
            if (!isAnnualSample || isFirstValid || isLast || r.ym.endsWith('-12')) {
                pickIdx.push(i);
            }
        }
        const bPlot = pickIdx.map(i => result.baseline.rows[i]);
        const sPlot = pickIdx.map(i => result.simulated.rows[i]);
        // v3.48.2: 避免起算月（如 2027-01）與同年 12 月（2027-12）同時縮寫成重複的「2027年」
        const yearCounts = {};
        if (isAnnualSample) {
            sPlot.forEach(r => {
                const y = r.ym.slice(0, 4);
                yearCounts[y] = (yearCounts[y] || 0) + 1;
            });
        }
        const labels = sPlot.map(r => {
            if (!isAnnualSample) return r.ym;
            const y = r.ym.slice(0, 4);
            if (yearCounts[y] > 1) return r.ym; // 同年有起點與年底兩點時，保留 YYYY-MM（例如 2027-01、2027-12）
            return y + '年';
        });

        let datasets = [];
        let yTickFmt = (v) => fmtWan(v);

        if (_currentChartTab === 'interest') {
            yTickFmt = (v) => fmtMoney(v);
            datasets = [
                {
                    label: '模擬：當月總利息（質押＋借貸）',
                    data: sPlot.map(r => r.pledgeInterest + r.loanInterest),
                    borderColor: '#0f766e',
                    backgroundColor: 'rgba(15, 118, 110, 0.10)',
                    borderWidth: 2.8,
                    fill: true,
                    pointRadius: labels.length > 40 ? 0 : 3,
                    tension: 0.15
                },
                {
                    label: '其中：當月質押息',
                    data: sPlot.map(r => r.pledgeInterest),
                    borderColor: '#b45309',
                    backgroundColor: 'transparent',
                    borderWidth: 2,
                    borderDash: [5, 4],
                    pointRadius: labels.length > 40 ? 0 : 2,
                    tension: 0.15
                }
            ];
            const hasLoanInt = sPlot.some(r => r.loanInterest > 0);
            if (hasLoanInt) {
                datasets.push({
                    label: '其中：當月借貸息',
                    data: sPlot.map(r => r.loanInterest),
                    borderColor: '#6366f1',
                    backgroundColor: 'transparent',
                    borderWidth: 1.8,
                    borderDash: [3, 3],
                    pointRadius: labels.length > 40 ? 0 : 2,
                    tension: 0.15
                });
            }
        } else if (_currentChartTab === 'cash') {
            datasets = [
                {
                    label: '模擬期末現金水位',
                    data: sPlot.map(r => r.cash),
                    borderColor: '#2563eb',
                    backgroundColor: 'rgba(37, 99, 235, 0.08)',
                    borderWidth: 2.6,
                    fill: true,
                    pointRadius: labels.length > 40 ? 0 : 3,
                    tension: 0.2
                }
            ];
        } else {
            datasets = [
                {
                    label: '原排程基準：總負債',
                    data: bPlot.map(r => r.totalDebt),
                    borderColor: '#94a3b8',
                    backgroundColor: 'transparent',
                    borderWidth: 2,
                    borderDash: [6, 4],
                    pointRadius: labels.length > 40 ? 0 : 2,
                    tension: 0.18
                },
                {
                    label: '模擬調整：總負債餘額',
                    data: sPlot.map(r => r.totalDebt),
                    borderColor: '#b91c1c',
                    backgroundColor: 'rgba(185, 28, 28, 0.06)',
                    borderWidth: 2.8,
                    fill: true,
                    pointRadius: labels.length > 40 ? 0 : 3,
                    tension: 0.18
                }
            ];
        }

        _simChartInstance = new global.Chart(canvas.getContext('2d'), {
            type: 'line',
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: {
                        position: 'top',
                        labels: { color: '#1f2937', font: { size: 12, weight: '700' } }
                    },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `${ctx.dataset.label}：${fmtMoney(ctx.parsed.y)}`
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: { color: '#475569', maxTicksLimit: 12, font: { size: 11 } },
                        grid: { color: 'rgba(148, 163, 184, 0.16)' }
                    },
                    y: {
                        ticks: {
                            color: '#475569',
                            font: { size: 11 },
                            callback: yTickFmt
                        },
                        grid: { color: 'rgba(148, 163, 184, 0.18)' }
                    }
                }
            }
        });
    }


    function renderSimTable(result) {
        const tbody = document.getElementById('dsimTableBody');
        if (!tbody) return;
        const sRows = result.simulated.rows;
        const totalSteps = sRows.length - 1;
        const effectiveGran = (_tableGranularity === 'auto')
            ? (totalSteps > 60 ? 'yearly' : 'monthly')
            : _tableGranularity;

        const btnM = document.getElementById('dsimBtnViewMonthly');
        const btnY = document.getElementById('dsimBtnViewYearly');
        if (btnM) {
            btnM.style.background = effectiveGran === 'monthly' ? '#2d5a45' : '#ffffff';
            btnM.style.color = effectiveGran === 'monthly' ? '#ffffff' : '#334155';
        }
        if (btnY) {
            btnY.style.background = effectiveGran === 'yearly' ? '#2d5a45' : '#ffffff';
            btnY.style.color = effectiveGran === 'yearly' ? '#ffffff' : '#334155';
        }
        const titleEl = document.getElementById('dsimTableTitle');
        if (titleEl) {
            titleEl.textContent = effectiveGran === 'yearly'
                ? `📋 年度負債與利息彙總（共 ${totalSteps} 個月；利息欄為當年累計）`
                : `📋 逐月負債與利息變化表（共 ${totalSteps} 個月）`;
        }

        const html = [];
        let accPledgeInt = 0;
        let accLoanInt = 0;
        let accPledgeRepaid = 0;
        let prevPledgeInt = null;
        let prevLoanInt = null;

        for (let i = 0; i < sRows.length; i++) {
            const sr = sRows[i];
            accPledgeInt += sr.pledgeInterest;
            accLoanInt += sr.loanInterest;
            accPledgeRepaid += sr.pledgeRepaid;

            const isEdge = (i === 0 || i === sRows.length - 1);
            const isDec = sr.ym.endsWith('-12');
            if (effectiveGran === 'yearly' && !isEdge && !isDec) continue;

            const shownPledgeInt = (effectiveGran === 'yearly') ? accPledgeInt : sr.pledgeInterest;
            const shownLoanInt = (effectiveGran === 'yearly') ? accLoanInt : sr.loanInterest;
            const shownRepaid = (effectiveGran === 'yearly') ? accPledgeRepaid : sr.pledgeRepaid;
            if (effectiveGran === 'yearly') {
                accPledgeInt = 0;
                accLoanInt = 0;
                accPledgeRepaid = 0;
            }

            const isNeg = sr.cash < 0;
            const pIntDrop = (i > 1 && prevPledgeInt !== null && shownPledgeInt < prevPledgeInt);
            const lIntDrop = (i > 1 && prevLoanInt !== null && shownLoanInt < prevLoanInt);
            if (i > 0) {
                prevPledgeInt = shownPledgeInt;
                prevLoanInt = shownLoanInt;
            }

            const repayTag = (shownRepaid >= 10000 && effectiveGran === 'monthly')
                ? `<span class="dsim-repay-badge">-${fmtWan(shownRepaid)}</span>`
                : '';

            html.push(`
                <tr class="${isNeg ? 'is-cash-neg' : ''}">
                    <td><strong>${escapeHtml(sr.ym)}</strong>${i === 0 ? ' (起點)' : (i === sRows.length - 1 && totalSteps > 1 ? ' (終點)' : '')}</td>
                    <td><strong>${fmtMoney(sr.pledgeBal)}</strong>${repayTag}</td>
                    <td><strong>${fmtMoney(sr.loanBal)}</strong></td>
                    <td class="${pIntDrop ? 'dsim-int-drop' : ''}">${i === 0 ? '—' : fmtMoney(shownPledgeInt)}</td>
                    <td class="${lIntDrop ? 'dsim-int-drop' : ''}">${i === 0 ? '—' : fmtMoney(shownLoanInt)}</td>
                    <td>${fmtMoney(sr.cash)}${isNeg ? '<span class="dsim-cash-badge">透支</span>' : ''}</td>
                </tr>
            `);
        }
        tbody.innerHTML = html.join('');
    }

    function recalcAndRenderModal() {
        const params = readModalParams();
        const snapshot = buildSnapshotFromHost(params.startYM);
        const availYrs = Array.isArray(snapshot.availableYears) ? snapshot.availableYears : [];
        const tplSel = document.getElementById('dsimTemplateYear');
        if (tplSel && availYrs.length > 0) {
            const curVal = parseInt(tplSel.value, 10);
            const sigYrs = availYrs.join(',');
            if (tplSel.dataset.yearsSig !== sigYrs) {
                tplSel.dataset.yearsSig = sigYrs;
                const lastYr = availYrs[availYrs.length - 1];
                tplSel.innerHTML = availYrs.map(y =>
                    `<option value="${y}">${y} 年${y === lastYr ? '（最後檢視年度，預設）' : ''}</option>`
                ).join('');
                const preferYr = availYrs.includes(curVal) ? curVal : (availYrs.includes(_savedTemplateYear) ? _savedTemplateYear : lastYr);
                tplSel.value = String(preferYr);
            }
            params.templateYear = parseInt(tplSel.value, 10) || availYrs[availYrs.length - 1];
        } else if (availYrs.length > 0) {
            params.templateYear = availYrs[availYrs.length - 1];
        }
        const rangeBadge = document.getElementById('dsimLedgerRangeBadge');
        if (rangeBadge) {
            rangeBadge.textContent = availYrs.length > 0
                ? (availYrs.length === 1 ? `${availYrs[0]} 年` : `${availYrs[0]}～${availYrs[availYrs.length - 1]} 年（${availYrs.length}年）`)
                : '尚無檢視年度';
        }
        const tplSumEl = document.getElementById('dsimTemplateSummary');
        if (tplSumEl && params.templateYear && snapshot.yearSummaries && snapshot.yearSummaries[params.templateYear]) {
            const ys = snapshot.yearSummaries[params.templateYear];
            const netSign = ys.netFlowExclDebt >= 0 ? '+' : '';
            const netColor = ys.netFlowExclDebt >= 0 ? '#15803d' : '#b8334a';
            const prText = ys.pledgeRepay > 0 ? `｜質押排程還本 <span class="mono" style="color:#1f4d36;font-weight:700;">-${fmtMoney(ys.pledgeRepay)}/年</span>` : '';
            tplSumEl.innerHTML = `<b>${params.templateYear} 範本年計</b>（不含債息）：收入 <span class="mono" style="color:#15803d;font-weight:700;">+${fmtMoney(ys.totalInc)}</span>｜支出 <span class="mono" style="color:#b8334a;font-weight:700;">-${fmtMoney(ys.totalExpExclDebt)}</span>｜淨流 <span class="mono" style="color:${netColor};font-weight:700;">${netSign}${fmtMoney(ys.netFlowExclDebt)}</span>${prText}`;
        }
        // v3.47: 同步起算負債微調欄位的預設值與原值提示
        const origPledge = Math.max(0, Math.round(toNum(snapshot.startPledgeDebt)));
        const origLoan = Math.max(0, Math.round(toNum(snapshot.startLoanDebt)));
        const initPEl = document.getElementById('dsimInitPledgeOverride');
        const initLEl = document.getElementById('dsimInitLoanOverride');
        const initPHint = document.getElementById('dsimInitPledgeHint');
        const initLHint = document.getElementById('dsimInitLoanHint');
        if (initPEl && initPEl.dataset.userEdited !== '1') {
            initPEl.value = String(origPledge);
        }
        if (initLEl && initLEl.dataset.userEdited !== '1') {
            initLEl.value = String(origLoan);
        }
        const isPledgeOverridden = params.initPledgeOverride !== null && params.initPledgeOverride !== origPledge;
        const isLoanOverridden = params.initLoanOverride !== null && params.initLoanOverride !== origLoan;
        if (initPHint) {
            initPHint.innerHTML = isPledgeOverridden
                ? `<span style="color:#b45309;font-weight:700;">已微調</span>（原 ${fmtMoney(origPledge)}）`
                : `原值 ${fmtMoney(origPledge)}`;
        }
        if (initLHint) {
            initLHint.innerHTML = isLoanOverridden
                ? `<span style="color:#b45309;font-weight:700;">已微調</span>（原 ${fmtMoney(origLoan)}）`
                : `原值 ${fmtMoney(origLoan)}`;
        }

        const result = runComparison(snapshot, params);
        _lastSimState = result;
        const s = result.summary;

        const effInitPledge = (params.initPledgeOverride !== null) ? params.initPledgeOverride : origPledge;
        const effInitLoan = (params.initLoanOverride !== null) ? params.initLoanOverride : origLoan;
        const effStartDebt = effInitPledge + effInitLoan;
        const overrideTag = (isPledgeOverridden || isLoanOverridden) ? '［已微調起算負債］' : '';

        const anchorDesc = document.getElementById('dsimAnchorDesc');
        if (anchorDesc) {
            anchorDesc.textContent = `起算基準 ${s.anchorYM} → 目標 ${s.endYM}（共 ${params.horizonMonths} 個月）｜起算總負債 ${fmtMoney(effStartDebt)}（質押 ${fmtMoney(effInitPledge)} ＋ 借貸 ${fmtMoney(effInitLoan)}）${overrideTag}`;
        }
        const srcBadge = document.getElementById('dsimSourceBadge');
        if (srcBadge) {
            srcBadge.textContent = `合約來源：SYS_09 ${snapshot.pledges.length} 筆（均率 ${snapshot.fallbackPledgeRate}%）｜SYS_14 ${snapshot.loans.length} 筆`;
        }

        // KPI 卡片（v3.48：聚焦負債變化、累計利息、月息變化、模擬期末現金）
        const kpiGrid = document.getElementById('dsimKpiGrid');
        if (kpiGrid) {
            const simRows = result.simulated.rows;
            const firstIntRow = simRows.length > 1 ? simRows[1] : simRows[0];
            const endRow = simRows[simRows.length - 1];
            const startMonthlyInt = firstIntRow ? (firstIntRow.pledgeInterest + firstIntRow.loanInterest) : 0;
            const endMonthlyInt = endRow ? (endRow.pledgeInterest + endRow.loanInterest) : 0;
            const monthlyIntDrop = startMonthlyInt - endMonthlyInt;
            const totalReducedFromStart = effStartDebt - s.simEndDebt;

            const debtSub = totalReducedFromStart > 0
                ? `質押 ${fmtMoney(endRow.pledgeBal)} ＋ 借貸 ${fmtMoney(endRow.loanBal)}<br><span class="dsim-kpi-good">比起算減少 ${fmtMoney(totalReducedFromStart)}</span>`
                : `質押 ${fmtMoney(endRow.pledgeBal)} ＋ 借貸 ${fmtMoney(endRow.loanBal)}`;

            const intSub = `質押息 ${fmtMoney(result.simulated.totalPledgeInterest)}｜借貸息 ${fmtMoney(result.simulated.totalLoanInterest)}`
                + (s.interestSaved > 0 ? `<br><span class="dsim-kpi-good">較原排程省息 ${fmtMoney(s.interestSaved)}</span>` : '');

            const monthlyIntSub = monthlyIntDrop > 0
                ? `<span class="dsim-kpi-good">期末每月少繳 ${fmtMoney(monthlyIntDrop)}</span><br>${escapeHtml(firstIntRow.ym)} → ${escapeHtml(endRow.ym)}`
                : (monthlyIntDrop < 0
                    ? `<span class="dsim-kpi-warn">期末每月多繳 ${fmtMoney(-monthlyIntDrop)}</span><br>${escapeHtml(firstIntRow.ym)} → ${escapeHtml(endRow.ym)}`
                    : `區間月息持平<br>${escapeHtml(firstIntRow.ym)} → ${escapeHtml(endRow.ym)}`);

            const cashSub = s.minCash < 0
                ? `<span class="dsim-kpi-warn">區間最低 ${fmtMoney(s.minCash)}（${escapeHtml(s.minCashYM)}）</span>`
                : `<span class="dsim-kpi-good">區間最低 ${fmtMoney(s.minCash)}（${escapeHtml(s.minCashYM)}）</span>`;

            kpiGrid.innerHTML = `
                <div class="dsim-kpi-card">
                    <div class="dsim-kpi-label">${escapeHtml(s.endYM)} 期末總負債</div>
                    <div class="dsim-kpi-val">${fmtMoney(s.simEndDebt)}</div>
                    <div class="dsim-kpi-sub">${debtSub}</div>
                </div>
                <div class="dsim-kpi-card">
                    <div class="dsim-kpi-label">區間累計利息</div>
                    <div class="dsim-kpi-val">${fmtMoney(s.simTotalInterest)}</div>
                    <div class="dsim-kpi-sub">${intSub}</div>
                </div>
                <div class="dsim-kpi-card">
                    <div class="dsim-kpi-label">每月利息變化（起點 → 終點）</div>
                    <div class="dsim-kpi-val" style="font-size:15px;">${fmtMoney(startMonthlyInt)} → ${fmtMoney(endMonthlyInt)}</div>
                    <div class="dsim-kpi-sub">${monthlyIntSub}</div>
                </div>
                <div class="dsim-kpi-card">
                    <div class="dsim-kpi-label">${escapeHtml(s.endYM)} 期末模擬現金</div>
                    <div class="dsim-kpi-val" style="${endRow.cash < 0 ? 'color:#b91c1c;' : ''}">${fmtMoney(endRow.cash)}</div>
                    <div class="dsim-kpi-sub">${cashSub}</div>
                </div>
            `;
        }

        // 現金水位預警
        const cashAlert = document.getElementById('dsimCashAlert');
        if (cashAlert) {
            if (s.minCash < 0) {
                cashAlert.style.color = '#b91c1c';
                cashAlert.textContent = `⚠️ 現金警示：最低點 ${s.minCashYM} 達 ${fmtMoney(s.minCash)}（建議降低加碼額或改用外部資金）`;
            } else {
                cashAlert.style.color = '#166534';
                cashAlert.textContent = `✓ 現金水位安全：區間最低 ${fmtMoney(s.minCash)}（${s.minCashYM}）`;
            }
        }

        // 圖表
        renderSimChart(result);

        // 逐月／年度明細對照表
        renderSimTable(result);

        // v3.48.2: 自動記憶沙盒設定（IndexedDB + localStorage）
        saveSimState();
    }

    async function openDebtSimulatorModal(focusCalYear) {
        const overlay = ensureModalDom();
        if (!overlay) return;
        await refreshExternalDebtData();

        // v3.48.2: 首次開啟時自動還原上次記憶的沙盒設定
        let hasSavedState = false;
        if (!_stateHydrated) {
            const saved = await loadSimState();
            if (saved) hasSavedState = applySimStateToDom(saved);
            _stateHydrated = true;
        } else {
            hasSavedState = true;
        }

        // 初始化未填的起迄年月與單筆還款年月選擇器
        const todayYM = getTodayYM();
        const todayY = parseInt(todayYM.slice(0, 4), 10);
        let targetMonths = 24;
        if (focusCalYear && Number(focusCalYear) > todayY) {
            const yrSpan = Number(focusCalYear) - todayY;
            if (yrSpan <= 2) targetMonths = 24;
            else if (yrSpan === 3) targetMonths = 36;
            else if (yrSpan <= 5) targetMonths = 60;
            else targetMonths = Math.min(1188, yrSpan * 12);
        }
        const startEl = document.getElementById('dsimStartYM');
        const endEl = document.getElementById('dsimEndYM');
        const lpYmEl = document.getElementById('dsimLumpPledgeYM');
        const llYmEl = document.getElementById('dsimLumpLoanYM');
        if (startEl && !startEl.value) startEl.value = todayYM;
        const effectiveStart = (startEl && startEl.value) ? startEl.value : todayYM;
        if (endEl && (!hasSavedState || !endEl.value)) {
            endEl.value = addMonthsYM(effectiveStart, targetMonths);
        }
        const defaultNextYM = addMonthsYM(effectiveStart, 1);
        if (lpYmEl && !lpYmEl.value) lpYmEl.value = defaultNextYM;
        if (llYmEl && !llYmEl.value) llYmEl.value = defaultNextYM;
        const excYmEl = document.getElementById('dsimExcYM');
        if (excYmEl && !excYmEl.value) excYmEl.value = addMonthsYM(effectiveStart, 12);
        renderExceptionIncomeList();
        syncHorizonPillHighlight();

        if (!hasSavedState) _tableGranularity = 'auto';
        overlay.classList.add('is-open');
        recalcAndRenderModal();
    }

    function closeDebtSimulatorModal() {
        const overlay = document.getElementById('sys04DebtSimModal');
        if (overlay) overlay.classList.remove('is-open');
    }

    async function init(host) {
        _host = host || null;
        _rollDownEnabled = loadRollDownPref();
        await refreshExternalDebtData();
        // 資料載入完成後，若開啟未來遞減且 SYS_14 有攤還表，靜默重繪主表以反映最新借貸本金遞減
        if (_rollDownEnabled && _sys14Cache.hasData && _host && typeof _host.onExternalDataReady === 'function') {
            _host.onExternalDataReady();
        }
        return true;
    }

    global.Sys04DebtSim = {
        VERSION,
        init,
        refreshExternalDebtData,
        isFutureDebtRollDownEnabled,
        setFutureDebtRollDownEnabled,
        toggleFutureDebtRollDown,
        projectFutureMonthDebts,
        openDebtSimulatorModal,
        closeDebtSimulatorModal,
        // 匯出純運算函式供單元測試驗證
        _internal: {
            parseSys09Pledges,
            parseSys14Schedules,
            simulateTrack,
            runComparison
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);
