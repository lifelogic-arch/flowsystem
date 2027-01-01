/**
 * sys04-networth-sync.js — SYS_04 淨資產試算 4 欄位跨系統自動連動引擎 (v3.22)
 * 對接來源：
 *   - AssetCost   (股票基金成本) ← SYS_07 全組合淨成本（正值）
 *   - AssetMarket (股票基金現值) ← SYS_07 持股總市值（正值）
 *   - AssetPledge (質押負債)     ← SYS_09 即時合約淨借款（依 SYS_04 既有規則轉負值扣除）
 *   - AssetLoan   (借貸負債)     ← SYS_14 全負債總餘額（房貸＋信貸／其他進行中借貸，轉負值扣除）
 * 四層優先順序：
 *   1. 已結帳歷史月份（closedMonths）永久鎖定，絕不覆寫
 *   2. 各欄位獨立開關（預設關閉，開啟後自動帶入；關閉完全走原純手動＋存量承接）
 *   3. 未結帳當月自動同步；當月手動修改後自動標記 manualOverrides 保護，點擊「立即重新同步」一鍵恢復對齊
 *   4. 未來未結帳月份透過 SYS_04 原生 autoRollover 自動承接，絕不洗掉未來月份既有的手動推演值
 */
(function (global) {
    'use strict';

    const LINK_CFG_LS_KEY = 'sys04_networth_link_cfg_v1';
    const IDB_DB_NAME = 'LifeStyleArchitectureDB';
    const IDB_STORE_NAME = 'financial_modules_store';
    const KEY_SYS07 = 'ETF_PORTFOLIO_MULTI_ACCOUNT_DATA_V2';
    const KEY_SYS07_UI = 'ETF_PORTFOLIO_UI_COLLAPSED_STATE_V2';
    const KEY_SYS07_UI_LEGACY = 'ETF_PORTFOLIO_UI_STATE_V2';
    const KEY_SYS09 = 'pledge_calculator_state_v8';
    const KEY_SYS14 = 'REAL_ESTATE_PORTFOLIO_DATA_V1';
    const SYNC_CHANNEL = 'LIFESTYLE_SYNC_CHANNEL_V1';

    const FIELD_DEFS = [
        {
            field: 'AssetCost',
            label: '股票基金成本',
            sourceSys: 'SYS_07',
            sourceLabel: 'SYS_07 全組合淨成本',
            itemDesc: '全組合淨成本',
            isDebt: false,
            category: '投資理財'
        },
        {
            field: 'AssetMarket',
            label: '股票基金現值',
            sourceSys: 'SYS_07',
            sourceLabel: 'SYS_07 持股總市值',
            itemDesc: '持股總市值',
            isDebt: false,
            category: '投資理財'
        },
        {
            field: 'AssetPledge',
            label: '質押負債',
            sourceSys: 'SYS_09',
            sourceLabel: 'SYS_09 即時合約淨借款',
            itemDesc: '即時合約淨借款',
            isDebt: true,
            category: '借貸還款'
        },
        {
            field: 'AssetLoan',
            label: '借貸負債',
            sourceSys: 'SYS_14',
            sourceLabel: 'SYS_14 房貸＋信貸總餘額',
            itemDesc: '房貸＋信貸總餘額',
            isDebt: true,
            category: '借貸還款'
        }
    ];

    const FIELD_MAP = {};
    FIELD_DEFS.forEach(d => { FIELD_MAP[d.field] = d; });

    function createDefaultConfig() {
        return {
            AssetCost: false,
            AssetMarket: false,
            AssetPledge: false,
            AssetLoan: false,
            manualOverrides: {},
            lastSyncMeta: {}
        };
    }

    function normalizeConfig(raw) {
        const base = createDefaultConfig();
        if (!raw || typeof raw !== 'object') return base;
        base.AssetCost = !!raw.AssetCost;
        base.AssetMarket = !!raw.AssetMarket;
        base.AssetPledge = !!raw.AssetPledge;
        base.AssetLoan = !!raw.AssetLoan;
        base.manualOverrides = (raw.manualOverrides && typeof raw.manualOverrides === 'object') ? Object.assign({}, raw.manualOverrides) : {};
        base.lastSyncMeta = (raw.lastSyncMeta && typeof raw.lastSyncMeta === 'object') ? Object.assign({}, raw.lastSyncMeta) : {};
        return base;
    }

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function fmtNowHm() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return `${y}-${m}-${day} ${hh}:${mm}`;
    }

    function toNum(v) {
        if (typeof v === 'number') return isFinite(v) ? v : 0;
        const n = parseFloat(String(v ?? '').replace(/,/g, '').trim());
        return isFinite(n) ? n : 0;
    }

    /**
     * 原生 IndexedDB 直接讀取（不遞增版號、不建立空表），確保純 IDB 模式下即使 localForage 未就緒仍可 100% 讀取
     */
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
                    } catch (txErr) {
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
        // 1. 優先透過 AppStorage（IndexedDB / localForage）非同步讀取
        try {
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                raw = await global.AppStorage.getItem(key);
            }
        } catch (e) {}
        // 2. 若 AppStorage 查無或尚未就緒，直接以原生 IndexedDB 讀取 LifeStyleArchitectureDB / financial_modules_store（純 IDB 關鍵保底）
        if (raw === null || raw === undefined || raw === '') {
            try {
                const nativeVal = await readRawFromNativeIdb(key);
                if (nativeVal !== null && nativeVal !== undefined && nativeVal !== '') {
                    raw = nativeVal;
                }
            } catch (e) {}
        }
        // 3. 僅當 IndexedDB 查無資料時，才退回讀取 localStorage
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

    // ---------- 來源 1：SYS_07 全組合淨成本 & 持股總市值 ----------
    async function readSys07Values() {
        const [sys07, sys07UiPrimary, sys07UiLegacy] = await Promise.all([
            readJsonFromStorage(KEY_SYS07),
            readJsonFromStorage(KEY_SYS07_UI),
            readJsonFromStorage(KEY_SYS07_UI_LEGACY)
        ]);
        if (!sys07 || !sys07.accounts || typeof sys07.accounts !== 'object') {
            return { available: false, netCost: 0, marketVal: 0 };
        }
        const ui = (sys07UiPrimary && typeof sys07UiPrimary === 'object')
            ? sys07UiPrimary
            : ((sys07UiLegacy && typeof sys07UiLegacy === 'object') ? sys07UiLegacy : {});
        const globalDeductDiv = (ui.tableExcludeDividends !== undefined)
            ? !ui.tableExcludeDividends
            : (ui.deductDividends !== false);

        let totalStockVal = 0;
        let totalNetCost = 0;
        let activeHoldingCount = 0;

        Object.keys(sys07.accounts).forEach(accId => {
            const acc = sys07.accounts[accId];
            if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
            Object.keys(acc.symbols).forEach(sym => {
                const symObj = acc.symbols[sym];
                if (!symObj || typeof symObj !== 'object') return;
                const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
                let shares = 0;
                let avgCost = 0;
                trades.forEach(t => {
                    const price = toNum(t.price);
                    const s = toNum(t.shares);
                    const fee = toNum(t.fee);
                    const tax = toNum(t.tax);
                    if (t.type === 'BUY') {
                        const outF = (price * s) + fee + tax;
                        const newS = shares + s;
                        if (newS > 0) avgCost = ((shares * avgCost) + outF) / newS;
                        shares = newS;
                    } else {
                        shares = Math.max(0, shares - s);
                        if (shares === 0) avgCost = 0;
                    }
                });
                if (shares <= 0.0001) return;
                activeHoldingCount++;

                let netDivs = 0;
                (symObj.dividends || []).forEach(div => {
                    const gr = toNum(div.amountPerShare) * toNum(div.shares);
                    netDivs += gr - toNum(div.wireFee) - toNum(div.nhidFee);
                });

                const curPrice = toNum(symObj.currentPrice);
                const mktVal = shares * curPrice;
                const rawCost = shares * avgCost;
                const mode = symObj.divDeductionMode || 'FOLLOW_GLOBAL';
                const deductDiv = mode === 'DEDUCT' ? true : (mode === 'NO_DEDUCT' ? false : globalDeductDiv);
                const effCost = deductDiv ? Math.max(0, rawCost - netDivs) : Math.max(0, rawCost);

                totalStockVal += Math.max(0, mktVal);
                totalNetCost += Math.max(0, effCost);
            });
        });

        if (activeHoldingCount === 0) {
            return { available: false, netCost: 0, marketVal: 0 };
        }
        return {
            available: true,
            netCost: Math.round(totalNetCost),
            marketVal: Math.round(totalStockVal)
        };
    }

    // ---------- 來源 2：SYS_09 即時合約淨借款 ----------
    async function readSys09PledgeDebt() {
        const sys09 = await readJsonFromStorage(KEY_SYS09);
        if (!sys09 || !Array.isArray(sys09.pledges) || sys09.pledges.length === 0) {
            return { available: false, debt: 0 };
        }
        let hasAnyContract = false;
        let totalNetDebt = 0;
        sys09.pledges.forEach(p => {
            if (!p || typeof p !== 'object') return;
            const borrow = Math.max(0, toNum(p.borrow));
            const initRepay = Math.max(0, toNum(p.repay));
            if (borrow > 0) hasAnyContract = true;
            const sumRecs = (Array.isArray(p.repayRecords) ? p.repayRecords : [])
                .reduce((s, r) => s + Math.max(0, toNum(r && r.amount)), 0);
            totalNetDebt += Math.max(0, borrow - initRepay - sumRecs);
        });
        if (!hasAnyContract) return { available: false, debt: 0 };
        return { available: true, debt: Math.round(totalNetDebt) };
    }

    // ---------- 來源 3：SYS_14 全負債總餘額（房貸＋信貸／其他進行中借貸） ----------
    function computePersonalLoansRemaining(personalLoans) {
        if (!Array.isArray(personalLoans) || personalLoans.length === 0) {
            return { activeCount: 0, totalBal: 0 };
        }
        const now = new Date();
        const refYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
        const addMonthsPayDay = (startIso, offset, payDay) => {
            const base = isDateStr(startIso) ? startIso.trim() : `${refYm}-01`;
            const [y0, m0, d0] = base.split('-').map(n => parseInt(n, 10));
            const totM = y0 * 12 + (m0 - 1) + offset;
            const y = Math.floor(totM / 12);
            const m = (totM % 12) + 1;
            const dd = Math.min(28, Math.max(1, parseInt(payDay, 10) || d0 || 15));
            return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        };
        const calcPmt = (bal, r, rem) => {
            if (rem <= 0 || bal <= 0) return 0;
            if (r <= 0) return bal / rem;
            const f = Math.pow(1 + r, rem);
            return (bal * r * f) / (f - 1);
        };

        let activeCount = 0;
        let totalBal = 0;
        personalLoans.forEach(raw => {
            if (!raw || typeof raw !== 'object' || raw.status === 'settled') return;
            activeCount++;
            const P = Math.max(0, Math.round(Number(raw.principal) || 0));
            if (P <= 0) return;
            const N = Math.max(1, Math.min(480, parseInt(raw.termMonths, 10) || 60));
            const payDay = Math.min(28, Math.max(1, parseInt(raw.payDay, 10) || 15));
            const rateMode = raw.rateMode === 'two_tier' ? 'two_tier' : 'fixed';
            const t1m = Math.max(1, Math.min(N, parseInt(raw.tier1Months, 10) || 12));
            const rFix = Math.max(0, Number(raw.rateFixed) || 0);
            const rT1 = Math.max(0, Number(raw.rateTier1) || 0);
            const rT2 = Math.max(0, Number(raw.rateTier2) || 0);
            const method = ['equal_payment', 'equal_principal', 'interest_only'].includes(raw.repayMethod) ? raw.repayMethod : 'equal_payment';
            const getRate = (k) => (rateMode === 'two_tier' ? (k <= t1m ? rT1 : rT2) : rFix);

            const periodDates = [];
            for (let k = 1; k <= N; k++) periodDates.push(addMonthsPayDay(raw.startDate, k, payDay));

            const prepByPeriod = new Map();
            const preps = (Array.isArray(raw.prepayments) ? raw.prepayments : [])
                .filter(pr => pr && Number(pr.amount) > 0 && isDateStr(pr.date))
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
            let curBal = P, foundCurrentOrFuture = false;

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
                    const app = Math.min(bal, Math.round(Number(pr.amount) || 0));
                    if (app > 0) { bal = Math.max(0, bal - app); prepSum += app; lastMode = pr.mode; }
                });
                if (prepSum > 0 && bal > 0) {
                    const nextRem = N - k;
                    const nextR = (k < N ? getRate(k + 1) : annRate) / 100 / 12;
                    if (lastMode === 'reduce_payment') {
                        lockedReduceTermPmt = null;
                        if (method === 'equal_payment' && nextRem > 0) fixedPmt = calcPmt(bal, nextR, nextRem);
                        else if (method === 'equal_principal' && nextRem > 0) fixedPrinSlice = bal / nextRem;
                    } else if (lastMode === 'reduce_term' && method === 'equal_payment') {
                        lockedReduceTermPmt = fixedPmt;
                    }
                }

                const ym = periodDates[k - 1].slice(0, 7);
                if (ym < refYm) curBal = bal;
                else if (!foundCurrentOrFuture) foundCurrentOrFuture = true;
                prevRate = annRate;
                if (bal <= 0) break;
            }
            if (!foundCurrentOrFuture) curBal = bal;
            totalBal += curBal;
        });
        return { activeCount, totalBal: Math.round(totalBal) };
    }

    async function readSys14TotalDebt() {
        const sys14 = await readJsonFromStorage(KEY_SYS14);
        if (!sys14 || typeof sys14 !== 'object') {
            return { available: false, totalDebt: 0, mortgageBal: 0, loansBal: 0 };
        }
        const props = Array.isArray(sys14.properties) ? sys14.properties : [];
        const loanAgg = computePersonalLoansRemaining(sys14.personalLoans);
        if (props.length === 0 && loanAgg.activeCount === 0) {
            return { available: false, totalDebt: 0, mortgageBal: 0, loansBal: 0 };
        }

        const curY = new Date().getFullYear();
        let mortgageBal = 0;
        props.forEach(p => {
            const P = Math.max(0, Number(p.loanAmount) || 0);
            const yrs = Math.max(1, parseInt(p.loanYears, 10) || 30);
            const gYrs = Math.max(0, Math.min(yrs - 1, parseInt(p.graceYears, 10) || 0));
            const r = Math.max(0, Number(p.annualRate) || 0) / 100 / 12;
            const N = yrs * 12, G = gYrs * 12, M = Math.max(1, N - G);
            const buyY = parseInt(p.buyYear, 10) || curY;
            const elapsed = p.usage === 'presale' ? 0 : Math.min(N, Math.max(0, curY - buyY) * 12);
            let bal = P;
            if (P > 0 && p.usage !== 'presale') {
                if (elapsed < G) bal = P;
                else if (elapsed >= N) bal = 0;
                else {
                    const k = elapsed - G;
                    if (p.repayType === 'equal_principal') bal = Math.max(0, P * (1 - k / M));
                    else bal = r > 0 ? Math.max(0, P * (Math.pow(1 + r, M) - Math.pow(1 + r, k)) / (Math.pow(1 + r, M) - 1)) : Math.max(0, P * (1 - k / M));
                }
            }
            mortgageBal += bal;
        });

        const mRound = Math.round(mortgageBal);
        return {
            available: true,
            totalDebt: mRound + loanAgg.totalBal,
            mortgageBal: mRound,
            loansBal: loanAgg.totalBal
        };
    }

    async function readAllSourceSnapshots() {
        const [s07, s09, s14] = await Promise.all([
            readSys07Values(),
            readSys09PledgeDebt(),
            readSys14TotalDebt()
        ]);
        const s14Parts = [];
        if (s14.mortgageBal > 0) s14Parts.push(`房貸 $${s14.mortgageBal.toLocaleString()}`);
        if (s14.loansBal > 0) s14Parts.push(`信貸 $${s14.loansBal.toLocaleString()}`);
        const s14Sub = s14Parts.length > 0 ? `（${s14Parts.join('＋')}）` : '';

        return {
            AssetCost:   { available: s07.available, value: s07.netCost,   detail: s07.available ? `SYS_07 實讀：$${s07.netCost.toLocaleString()}` : '尚無資料' },
            AssetMarket: { available: s07.available, value: s07.marketVal, detail: s07.available ? `SYS_07 實讀：$${s07.marketVal.toLocaleString()}` : '尚無資料' },
            AssetPledge: { available: s09.available, value: s09.debt,      detail: s09.available ? `SYS_09 實讀：-$${s09.debt.toLocaleString()}` : '尚無資料' },
            AssetLoan:   { available: s14.available, value: s14.totalDebt, detail: s14.available ? `SYS_14 實讀：-$${s14.totalDebt.toLocaleString()}${s14Sub}` : '尚無資料' }
        };
    }

    // ==================== 核心控制器 ====================
    const Sys04NetWorthSync = {
        VERSION: '3.23',
        FIELD_DEFS,
        _hooks: null,
        _config: createDefaultConfig(),
        _hydratedFromPayload: false,
        _bc: null,
        _syncInFlight: false,
        _listenersBound: false,

        async init(hooks) {
            this._hooks = hooks || {};
            if (!this._hydratedFromPayload) {
                await this._loadConfigFromStorageFallback();
            }
            this.updatePillBadge();
            this._bindCrossTabListeners();
        },

        async _loadConfigFromStorageFallback() {
            try {
                const raw = await readJsonFromStorage(LINK_CFG_LS_KEY);
                if (raw && typeof raw === 'object') {
                    this._config = normalizeConfig(raw);
                    return;
                }
            } catch (e) {}
            try {
                const lsRaw = localStorage.getItem(LINK_CFG_LS_KEY);
                if (lsRaw) this._config = normalizeConfig(JSON.parse(lsRaw));
            } catch (e) {}
        },

        _persistConfigLocalMirror() {
            const str = JSON.stringify(this._config);
            try {
                if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                    Promise.resolve(global.AppStorage.setItem(LINK_CFG_LS_KEY, str)).catch(() => {});
                }
            } catch (e) {}
            try {
                const isDual = !(global.AppStorage && typeof global.AppStorage.getDualWriteMode === 'function' && !global.AppStorage.getDualWriteMode());
                if (isDual) localStorage.setItem(LINK_CFG_LS_KEY, str);
            } catch (e) {}
        },

        getConfig() {
            return this._config;
        },

        hydrateConfig(rawCfg) {
            if (rawCfg && typeof rawCfg === 'object') {
                this._config = normalizeConfig(rawCfg);
                this._hydratedFromPayload = true;
                this._persistConfigLocalMirror();
            }
            this.updatePillBadge();
        },

        exportConfig() {
            return normalizeConfig(this._config);
        },

        getEnabledCount() {
            return FIELD_DEFS.reduce((cnt, d) => cnt + (this._config[d.field] ? 1 : 0), 0);
        },

        getCurrentMonthCoord() {
            const startYear = (this._hooks && typeof this._hooks.getStartYear === 'function')
                ? this._hooks.getStartYear()
                : (parseInt(document.getElementById('startYear')?.value, 10) || new Date().getFullYear());
            const now = new Date();
            const curY = now.getFullYear();
            const curM = now.getMonth(); // 0..11
            const yIdx = curY - startYear + 1;
            if (yIdx < 1 || yIdx > 99) return null;
            return { yIdx, mIdx: curM, calYear: curY, calMonth: curM + 1 };
        },

        updatePillBadge() {
            const btn = document.getElementById('btnSys04NwLinkConfig');
            if (!btn) return;
            const n = this.getEnabledCount();
            btn.textContent = n > 0 ? `🔗 連動 ${n}/4` : '🔗 連動設定';
            btn.classList.toggle('is-active', n > 0);
        },

        /**
         * 使用者在當月手動編輯／刪除 4 欄任一儲存格時呼叫：標記「手動優先」，暫時不被背景自動同步覆蓋
         */
        markManualOverrideIfCurrentMonth(cellKey) {
            if (!cellKey || typeof cellKey !== 'string') return;
            const m = cellKey.match(/^Y(\d+)_M(\d+)_(AssetCost|AssetMarket|AssetPledge|AssetLoan)$/);
            if (!m) return;
            const yIdx = parseInt(m[1], 10);
            const mIdx = parseInt(m[2], 10);
            const field = m[3];
            const cur = this.getCurrentMonthCoord();
            if (!cur || cur.yIdx !== yIdx || cur.mIdx !== mIdx) return;
            if (!this._config[field]) return;
            this._config.manualOverrides[cellKey] = true;
            this._persistConfigLocalMirror();
        },

        /**
         * 供 sys04-core.js 渲染主表 4 欄儲存格時取得 tooltip 與手動覆寫微點樣式
         */
        getCellVisualInfo(yIdx, mIdx, field, detailsDataRef) {
            const meta = FIELD_MAP[field];
            if (!meta) return { title: '', isManualOverride: false, isAutoSynced: false };
            const cellKey = `Y${yIdx}_M${mIdx}_${field}`;
            const cur = this.getCurrentMonthCoord();
            const isCurMonth = !!(cur && cur.yIdx === yIdx && cur.mIdx === mIdx);
            const isEnabled = !!this._config[field];

            const list = (detailsDataRef && Array.isArray(detailsDataRef[cellKey])) ? detailsDataRef[cellKey] : null;
            const hasAutoEntry = !!(list && list.length > 0 && list.every(it => it && it.sourceModule === 'SYS04_NW_SYNC'));
            const isManualOverride = !!(isEnabled && isCurMonth && this._config.manualOverrides[cellKey]);

            if (isManualOverride) {
                return {
                    title: `${meta.label}：已手動覆寫（優先保留您的手動數值；可點「🔗 連動設定 → 立即重新同步」恢復對齊 ${meta.sourceLabel}）`,
                    isManualOverride: true,
                    isAutoSynced: false
                };
            }
            if (isEnabled && hasAutoEntry) {
                const syncAt = (list[0] && list[0].syncedAt) || (this._config.lastSyncMeta[field] && this._config.lastSyncMeta[field].at) || '';
                return {
                    title: `來源：${meta.sourceLabel}（自動同步${syncAt ? ' ' + syncAt : ''}）｜點擊可手動修改`,
                    isManualOverride: false,
                    isAutoSynced: true
                };
            }
            if (isEnabled && cur && (yIdx > cur.yIdx || (yIdx === cur.yIdx && mIdx > cur.mIdx)) && (!list || list.length === 0)) {
                return {
                    title: `承接來源：${meta.sourceLabel}（自動順推至未手動修改之未來月份）｜點擊可做未來沙盤推演`,
                    isManualOverride: false,
                    isAutoSynced: true
                };
            }
            return { title: '', isManualOverride: false, isAutoSynced: false };
        },

        async syncEnabledColumns(options = {}) {
            if (this._syncInFlight) return { updated: 0, skippedClosed: 0, skippedManual: 0 };
            if (!this._hooks) return { updated: 0, skippedClosed: 0, skippedManual: 0 };
            const cur = this.getCurrentMonthCoord();
            if (!cur) return { updated: 0, skippedClosed: 0, skippedManual: 0 };

            const forceOverwriteManual = !!options.forceOverwriteManual;
            const forceFields = Array.isArray(options.forceFields) ? new Set(options.forceFields) : null;
            const silent = options.silent !== false;

            const anyEnabled = FIELD_DEFS.some(d => this._config[d.field]);
            if (!anyEnabled) return { updated: 0, skippedClosed: 0, skippedManual: 0 };

            this._syncInFlight = true;
            let updatedCount = 0;
            let skippedClosed = 0;
            let skippedManual = 0;

            try {
                // 層級 1：已結帳月份永久鎖定，絕不覆寫
                if (typeof this._hooks.isMonthClosed === 'function' && this._hooks.isMonthClosed(cur.yIdx, cur.mIdx)) {
                    skippedClosed = this.getEnabledCount();
                    if (!silent && typeof this._hooks.showToast === 'function') {
                        this._hooks.showToast('🔒 當月已標記「已結」鎖定，未覆寫任何歷史結帳數值', 'info', 2600);
                    }
                    return { updated: 0, skippedClosed, skippedManual: 0 };
                }

                const detailsData = (typeof this._hooks.getDetailsData === 'function') ? this._hooks.getDetailsData() : null;
                if (!detailsData) return { updated: 0, skippedClosed: 0, skippedManual: 0 };

                const snapshots = await readAllSourceSnapshots();
                const nowIso = `${cur.calYear}-${String(cur.calMonth).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`;
                const curYm = `${cur.calYear}-${String(cur.calMonth).padStart(2, '0')}`;
                const stamp = fmtNowHm();

                FIELD_DEFS.forEach(def => {
                    const f = def.field;
                    // 層級 2：僅處理開啟聯動的欄位
                    if (!this._config[f]) return;
                    const snap = snapshots[f];
                    if (!snap || !snap.available || !isFinite(snap.value)) return;

                    const cellKey = `Y${cur.yIdx}_M${cur.mIdx}_${f}`;
                    const isForced = forceOverwriteManual || (forceFields && forceFields.has(f));

                    // 層級 3：未強制覆寫時，尊重當月手動覆寫標記
                    if (!isForced && this._config.manualOverrides[cellKey]) {
                        skippedManual++;
                        return;
                    }

                    const nextAmt = Math.max(0, Math.round(snap.value));
                    const curArr = Array.isArray(detailsData[cellKey]) ? detailsData[cellKey] : null;
                    const expectedItemText = `【${def.sourceSys} 連動】${def.itemDesc}`;
                    const expectedRef = `SYS04_NW_SYNC:${f}:${curYm}`;
                    const autoIdx = curArr ? curArr.findIndex(it => it && (it.sourceModule === 'SYS04_NW_SYNC' || it.sourceRef === expectedRef)) : -1;
                    const isSameAuto = !!(curArr && curArr.length === 1 && autoIdx === 0 && Math.round(Number(curArr[0].amount) || 0) === nextAmt && curArr[0].item === expectedItemText);

                    if (isForced) {
                        delete this._config.manualOverrides[cellKey];
                    }

                    if (!isSameAuto || isForced) {
                        const syncedRecord = {
                            date: nowIso,
                            billingMonth: curYm,
                            category: def.category,
                            item: expectedItemText,
                            amount: nextAmt,
                            sourceRef: expectedRef,
                            sourceModule: 'SYS04_NW_SYNC',
                            syncStatus: 'auto',
                            syncedAt: stamp
                        };
                        if (isForced || !curArr || curArr.length === 0 || (curArr.length === 1 && autoIdx === 0)) {
                            // 單筆標準連動明細（原地更新，絕不重複堆疊）
                            detailsData[cellKey] = [syncedRecord];
                        } else if (autoIdx >= 0) {
                            // 原地更新既有連動項目，避免重複堆疊
                            curArr[autoIdx] = syncedRecord;
                        } else {
                            // 該格原先無手動覆寫旗標，改由連動項目接管對齊
                            detailsData[cellKey] = [syncedRecord];
                        }
                        this._config.lastSyncMeta[f] = {
                            at: stamp,
                            val: nextAmt,
                            sourceLabel: def.sourceLabel
                        };
                        updatedCount++;
                    }
                });

                this._persistConfigLocalMirror();
                this.updatePillBadge();

                if (updatedCount > 0) {
                    if (typeof this._hooks.onAfterSync === 'function') {
                        await this._hooks.onAfterSync(forceOverwriteManual);
                    }
                    if (!silent && typeof this._hooks.showToast === 'function') {
                        this._hooks.showToast(`✅ 已同步 ${updatedCount} 項淨資產欄位並即時重算淨損與淨資產`, 'success', 2600);
                    }
                } else if (!silent && typeof this._hooks.showToast === 'function') {
                    this._hooks.showToast(
                        skippedManual > 0
                            ? `ℹ️ 目前數值已是最新（略過 ${skippedManual} 欄當月手動優先項目）`
                            : 'ℹ️ 所有已啟用連動欄位目前均已是最新數據',
                        'info',
                        2200
                    );
                }

                return { updated: updatedCount, skippedClosed, skippedManual };
            } finally {
                this._syncInFlight = false;
            }
        },

        closeConfigModal() {
            const backdrop = document.getElementById('sys04NwLinkModal');
            if (backdrop) backdrop.style.display = 'none';
        },

        async openConfigModal() {
            const snapshots = await readAllSourceSnapshots();
            const cur = this.getCurrentMonthCoord();
            const curLabel = cur ? `${cur.calYear}年 ${cur.calMonth}月` : '超出帳本年度範圍';
            const curClosed = !!(cur && this._hooks && typeof this._hooks.isMonthClosed === 'function' && this._hooks.isMonthClosed(cur.yIdx, cur.mIdx));

            let backdrop = document.getElementById('sys04NwLinkModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04NwLinkModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10065;background:rgba(15,23,18,0.56);display:flex;align-items:center;justify-content:center;padding:16px;';
                document.body.appendChild(backdrop);
            }

            const renderModalInner = () => {
                const rowsHtml = FIELD_DEFS.map(def => {
                    const f = def.field;
                    const checked = !!this._config[f];
                    const snap = snapshots[f];
                    const cellKey = cur ? `Y${cur.yIdx}_M${cur.mIdx}_${f}` : '';
                    const isOverridden = !!(checked && cellKey && this._config.manualOverrides[cellKey]);
                    const valColor = !snap.available ? '#64748b' : (def.isDebt ? '#b8334a' : '#166534');
                    return `
                        <label style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:8px;background:#ffffff;border:1px solid ${checked ? '#7cae96' : '#dfd8cc'};cursor:pointer;">
                            <div style="display:flex;align-items:flex-start;gap:8px;min-width:0;">
                                <input type="checkbox" data-nw-field="${f}" ${checked ? 'checked' : ''} style="margin-top:3px;width:15px;height:15px;accent-color:#1f5c44;cursor:pointer;" />
                                <div>
                                    <div style="font-size:13px;font-weight:800;color:#1f2937;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                        <span>${escapeHtml(def.label)}</span>
                                        <span style="font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:999px;background:#eef2ef;color:#1f4d36;border:1px solid #86b59c;">${escapeHtml(def.sourceSys)}</span>
                                        ${isOverridden ? '<span style="font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:999px;background:#fff7ed;color:#9a3412;border:1px solid #fdba74;">當月手動優先</span>' : ''}
                                    </div>
                                    <div style="font-size:11.5px;color:#475569;margin-top:2px;">來源：${escapeHtml(def.sourceLabel)}</div>
                                </div>
                            </div>
                            <div data-nw-preview="${f}" style="text-align:right;font-family:monospace;font-size:12px;font-weight:800;color:${valColor};flex-shrink:0;max-width:255px;line-height:1.4;">
                                ${escapeHtml(snap.detail)}
                            </div>
                        </label>
                    `;
                }).join('');

                backdrop.innerHTML = `
                    <div style="width:min(560px,100%);background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 18px 40px rgba(15,23,18,0.28);overflow:hidden;color:#1f2937;" role="dialog" aria-modal="true" aria-label="淨資產試算跨系統連動設定">
                        <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;">
                            <strong style="font-size:13.5px;">🔗 淨資產試算 4 欄位跨系統連動設定</strong>
                            <button type="button" id="s04NwCloseX" style="background:none;border:none;color:#ffffff;font-size:18px;cursor:pointer;">&times;</button>
                        </div>
                        <div style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;font-size:12px;">
                            <div style="padding:8px 10px;border-radius:7px;background:${curClosed ? '#fef2f2' : '#eef2ef'};border:1px solid ${curClosed ? '#fecaca' : '#86b59c'};color:${curClosed ? '#991b1b' : '#1f4d36'};font-weight:700;line-height:1.5;">
                                ${curClosed
                                    ? `🔒 系統當月（${escapeHtml(curLabel)}）已結帳鎖定，所有連動自動略過絕不覆寫。`
                                    : `✓ 目前同步目標月份：<strong>${escapeHtml(curLabel)}</strong>（已結帳歷史月永久鎖定；未來月若有手動推演值亦完全保留不被洗掉）`}
                            </div>
                            <div style="display:flex;flex-direction:column;gap:8px;">
                                ${rowsHtml}
                            </div>
                            <div style="font-size:11px;color:#475569;line-height:1.55;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:7px 10px;">
                                • 關閉開關的欄位 100% 維持原有手動輸入與存量承接。<br>
                                • 開啟後仍可直接點儲存格手動修改當月數值（將顯示微小橘點提醒並優先保留手動值）。
                            </div>
                        </div>
                        <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                            <button type="button" id="s04NwForceResyncBtn" style="padding:7px 12px;border-radius:7px;border:1px solid #164432;background:#1f5c44;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">
                                🔄 立即重新同步（覆蓋並解除當月手動標記）
                            </button>
                            <button type="button" id="s04NwDoneBtn" style="padding:7px 16px;border-radius:7px;border:1px solid #cbd5e1;background:#ffffff;color:#1f2937;font-size:12px;font-weight:700;cursor:pointer;">
                                完成
                            </button>
                        </div>
                    </div>
                `;

                const close = () => { backdrop.style.display = 'none'; };
                document.getElementById('s04NwCloseX').onclick = close;
                document.getElementById('s04NwDoneBtn').onclick = close;
                backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

                backdrop.querySelectorAll('input[data-nw-field]').forEach(chk => {
                    chk.addEventListener('change', async () => {
                        const f = chk.getAttribute('data-nw-field');
                        this._config[f] = !!chk.checked;
                        this._persistConfigLocalMirror();
                        this.updatePillBadge();
                        if (this._config[f]) {
                            await this.syncEnabledColumns({ forceFields: [f], silent: true });
                        } else if (this._hooks && typeof this._hooks.onAfterSync === 'function') {
                            await this._hooks.onAfterSync(false);
                        }
                        renderModalInner();
                    });
                });

                document.getElementById('s04NwForceResyncBtn').onclick = async () => {
                    await this.syncEnabledColumns({ forceOverwriteManual: true, silent: false });
                    const freshSnaps = await readAllSourceSnapshots();
                    Object.assign(snapshots, freshSnaps);
                    renderModalInner();
                };
            };

            renderModalInner();
            backdrop.style.display = 'flex';
        },

        _bindCrossTabListeners() {
            if (this._listenersBound) return;
            this._listenersBound = true;
            try {
                if (typeof BroadcastChannel !== 'undefined') {
                    this._bc = new BroadcastChannel(SYNC_CHANNEL);
                    this._bc.onmessage = (ev) => {
                        const msg = ev && ev.data;
                        if (!msg || msg.type !== 'DATA_UPDATED') return;
                        const src = String(msg.source || '');
                        if (src === 'SYS_04') return;
                        if (this.getEnabledCount() > 0) {
                            this.syncEnabledColumns({ silent: true });
                        }
                    };
                }
            } catch (e) {}

            global.addEventListener('storage', (ev) => {
                if (!ev || !ev.key) return;
                if ([KEY_SYS07, KEY_SYS07_UI, KEY_SYS09, KEY_SYS14].includes(ev.key) && this.getEnabledCount() > 0) {
                    this.syncEnabledColumns({ silent: true });
                }
            });

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible' && this.getEnabledCount() > 0) {
                    this.syncEnabledColumns({ silent: true });
                }
            });
        }
    };

    global.Sys04NetWorthSync = Sys04NetWorthSync;
})(window);
