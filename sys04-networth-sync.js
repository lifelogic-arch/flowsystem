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
            shortToggleLabel: '連動 SYS_07 成本',
            sourceSys: 'SYS_07',
            sourceLabel: 'SYS_07 全組合淨成本',
            itemDesc: '全組合淨成本',
            isDebt: false,
            category: '投資理財'
        },
        {
            field: 'AssetMarket',
            label: '股票基金現值',
            shortToggleLabel: '連動 SYS_07 現值',
            sourceSys: 'SYS_07',
            sourceLabel: 'SYS_07 持股總市值',
            itemDesc: '持股總市值',
            isDebt: false,
            category: '投資理財'
        },
        {
            field: 'AssetPledge',
            label: '質押負債',
            shortToggleLabel: '連動 SYS_09 淨借款',
            sourceSys: 'SYS_09',
            sourceLabel: 'SYS_09 即時合約淨借款',
            itemDesc: '即時合約淨借款',
            isDebt: true,
            category: '借貸還款'
        },
        {
            field: 'AssetLoan',
            label: '借貸負債',
            shortToggleLabel: '連動 SYS_14 全負債',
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

    // ---------- 來源 1：SYS_07 全組合淨成本 & 持股總市值（已扣賣出估算稅費，與 SYS_07 100% 同口徑） ----------
    async function readSys07Values() {
        const [sys07, sys07UiPrimary, sys07UiLegacy] = await Promise.all([
            readJsonFromStorage(KEY_SYS07),
            readJsonFromStorage(KEY_SYS07_UI),
            readJsonFromStorage(KEY_SYS07_UI_LEGACY)
        ]);
        if (!sys07 || !sys07.accounts || typeof sys07.accounts !== 'object') {
            return { available: false, netCost: 0, marketVal: 0, sellCost: 0 };
        }
        const ui = (sys07UiPrimary && typeof sys07UiPrimary === 'object')
            ? sys07UiPrimary
            : ((sys07UiLegacy && typeof sys07UiLegacy === 'object') ? sys07UiLegacy : {});

        const exclTaxFees = (ui.tableExcludeTaxFees !== undefined)
            ? !!ui.tableExcludeTaxFees
            : (ui.deductSellFees === false);
        const exclDivs = (ui.tableExcludeDividends !== undefined)
            ? !!ui.tableExcludeDividends
            : (ui.deductDividends === false);
        const sellDiscountRaw = parseFloat(ui.sellFeeDiscount);
        const validDiscount = isNaN(sellDiscountRaw) ? 2.8 : sellDiscountRaw;
        const sellMinFeeRaw = parseFloat(ui.sellMinFee);
        const validMinFee = isNaN(sellMinFeeRaw) ? 1 : sellMinFeeRaw;
        const sellTaxRateRaw = parseFloat(ui.sellTaxRate);
        const validTaxRate = isNaN(sellTaxRateRaw) ? 0.1 : sellTaxRateRaw;

        let totalDisplayVal = 0;
        let totalNetCost = 0;
        let totalSellCost = 0;
        let activeHoldingCount = 0;

        Object.keys(sys07.accounts).forEach(accId => {
            const acc = sys07.accounts[accId];
            if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
            Object.keys(acc.symbols).forEach(sym => {
                const symObj = acc.symbols[sym];
                if (!symObj || typeof symObj !== 'object') return;
                const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date || '1970-01-01') - new Date(b.date || '1970-01-01'));
                let shares = 0;
                let avgCost = 0;
                let avgCostNoFees = 0;
                trades.forEach(t => {
                    const price = toNum(t.price);
                    const s = toNum(t.shares);
                    const fee = toNum(t.fee);
                    const tax = toNum(t.tax);
                    const grossAmt = price * s;
                    if (t.type === 'BUY') {
                        const outF = grossAmt + fee + tax;
                        const newS = shares + s;
                        if (newS > 0) {
                            avgCost = ((shares * avgCost) + outF) / newS;
                            avgCostNoFees = ((shares * avgCostNoFees) + grossAmt) / newS;
                        }
                        shares = newS;
                    } else {
                        shares = Math.max(0, shares - s);
                        if (shares === 0) {
                            avgCost = 0;
                            avgCostNoFees = 0;
                        }
                    }
                });
                if (shares > 0.0001) activeHoldingCount++;

                let divs = 0;
                let grossDivs = 0;
                let divsExclWire = 0;
                (symObj.dividends || []).forEach(div => {
                    const gr = toNum(div.amountPerShare) * toNum(div.shares);
                    const wire = toNum(div.wireFee);
                    const nhid = toNum(div.nhidFee);
                    grossDivs += gr;
                    divsExclWire += (gr - nhid);
                    divs += (gr - wire - nhid);
                });

                // 兩層除息扣抵基準解析（完全對齊 sys07-core.js calculateStats）
                const symDivMode = symObj.divDeductionMode || 'FOLLOW_GLOBAL';
                let effectiveDivMode = symDivMode;
                if (symDivMode === 'FOLLOW_GLOBAL') {
                    effectiveDivMode = ui.excludeWireFeeInCost ? 'NO_WIRE' : 'NET_ACTUAL';
                }
                let costDeductibleDivs = divs;
                if (effectiveDivMode === 'NO_WIRE') {
                    costDeductibleDivs = divsExclWire;
                } else if (effectiveDivMode === 'GROSS_ALL') {
                    costDeductibleDivs = grossDivs;
                }

                const curPrice = toNum(symObj.currentPrice);
                const mktVal = shares * curPrice;

                const calcSellFee = (mktVal > 0 && validDiscount > 0)
                    ? Math.max(validMinFee, Math.floor(mktVal * 0.001425 * (validDiscount / 10)))
                    : 0;
                const calcSellTax = (mktVal > 0 && validTaxRate > 0)
                    ? Math.floor(mktVal * (validTaxRate / 100))
                    : 0;
                const estSellCost = exclTaxFees ? 0 : (calcSellFee + calcSellTax);
                const displayVal = mktVal > 0 ? Math.max(0, mktVal - estSellCost) : 0;

                const activeRawCost = exclTaxFees ? (shares * avgCostNoFees) : (shares * avgCost);
                const effCost = exclDivs ? activeRawCost : (activeRawCost - costDeductibleDivs);

                totalDisplayVal += displayVal;
                totalNetCost += effCost;
                totalSellCost += estSellCost;
            });
        });

        if (activeHoldingCount === 0) {
            return { available: false, netCost: 0, marketVal: 0, sellCost: 0 };
        }
        return {
            available: true,
            netCost: Math.round(totalNetCost),
            marketVal: Math.round(totalDisplayVal),
            sellCost: Math.round(totalSellCost)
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
        VERSION: '3.25',
        FIELD_DEFS,
        _hooks: null,
        _config: createDefaultConfig(),
        _hydratedFromPayload: false,
        _bc: null,
        _syncInFlight: false,
        _listenersBound: false,
        _modalCtx: null,
        _modalReqSeq: 0,

        async init(hooks) {
            this._hooks = hooks || {};
            if (!this._hydratedFromPayload) {
                await this._loadConfigFromStorageFallback();
            }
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
        },

        exportConfig() {
            return normalizeConfig(this._config);
        },

        getEnabledCount() {
            return FIELD_DEFS.reduce((cnt, d) => cnt + (this._config[d.field] ? 1 : 0), 0);
        },

        getStartYear() {
            return (this._hooks && typeof this._hooks.getStartYear === 'function')
                ? this._hooks.getStartYear()
                : (parseInt(document.getElementById('startYear')?.value, 10) || new Date().getFullYear());
        },

        coordToYm(yIdx, mIdx) {
            const startYear = this.getStartYear();
            const calYear = startYear + (yIdx - 1);
            const calMonth = mIdx + 1;
            return `${String(calYear).padStart(4, '0')}-${String(calMonth).padStart(2, '0')}`;
        },

        getTodayYm() {
            const now = new Date();
            return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        },

        getCurrentMonthCoord() {
            const startYear = this.getStartYear();
            const now = new Date();
            const curY = now.getFullYear();
            const curM = now.getMonth(); // 0..11
            const yIdx = curY - startYear + 1;
            if (yIdx < 1 || yIdx > 99) return null;
            return {
                yIdx,
                mIdx: curM,
                calYear: curY,
                calMonth: curM + 1,
                ym: `${String(curY).padStart(4, '0')}-${String(curM + 1).padStart(2, '0')}`
            };
        },

        getPrevMonthCoord(coord) {
            if (!coord) return null;
            let yIdx = coord.yIdx;
            let mIdx = coord.mIdx - 1;
            if (mIdx < 0) {
                yIdx -= 1;
                mIdx = 11;
            }
            if (yIdx < 1) return null;
            const startYear = this.getStartYear();
            const calYear = startYear + (yIdx - 1);
            const calMonth = mIdx + 1;
            const lastDay = new Date(calYear, calMonth, 0).getDate();
            return {
                yIdx,
                mIdx,
                calYear,
                calMonth,
                ym: `${String(calYear).padStart(4, '0')}-${String(calMonth).padStart(2, '0')}`,
                lastDayIso: `${String(calYear).padStart(4, '0')}-${String(calMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
            };
        },

        /**
         * 跨月自動凍結補定格：若跨入新自然月時，上一個過往月曾由連動/承接呈現數值但尚未實體化，
         * 先原地實體化定格為歷史快照，確保過往月度走勢不被新月份更新洗成一條直線。
         */
        _materializeFrozenPrevMonthIfNeeded(field, cur, detailsData, stamp) {
            const def = FIELD_MAP[field];
            if (!def || !cur || !detailsData) return false;
            const prev = this.getPrevMonthCoord(cur);
            if (!prev) return false;
            const prevKey = `Y${prev.yIdx}_M${prev.mIdx}_${field}`;

            // 上個月已有實際明細（含已同步的歷史明細或手動明細）→ 直接保留凍結，絕對不動
            if (Array.isArray(detailsData[prevKey]) && detailsData[prevKey].length > 0) {
                return false;
            }
            // 若上個月已手動結帳，不動
            if (this._hooks && typeof this._hooks.isMonthClosed === 'function' && this._hooks.isMonthClosed(prev.yIdx, prev.mIdx)) {
                return false;
            }

            // 往前尋找上個月原本承接到的留存數值（優先找最近一筆實體明細，其次看上個月先前的 lastSyncMeta）
            let carriedAmt = 0;
            let cursor = this.getPrevMonthCoord(prev);
            while (cursor) {
                const k = `Y${cursor.yIdx}_M${cursor.mIdx}_${field}`;
                const arr = detailsData[k];
                if (Array.isArray(arr) && arr.length > 0) {
                    carriedAmt = arr.reduce((s, it) => s + Math.round(Number(it && it.amount) || 0), 0);
                    break;
                }
                cursor = this.getPrevMonthCoord(cursor);
            }
            if (carriedAmt <= 0) {
                const meta = this._config.lastSyncMeta && this._config.lastSyncMeta[field];
                if (meta && meta.ym && meta.ym < cur.ym && Number(meta.val) > 0) {
                    carriedAmt = Math.round(Number(meta.val));
                }
            }
            if (carriedAmt <= 0) return false;

            detailsData[prevKey] = [{
                date: prev.lastDayIso,
                billingMonth: prev.ym,
                category: def.category,
                item: `【${def.sourceSys} 歷史快照】${def.itemDesc}`,
                amount: carriedAmt,
                sourceRef: `SYS04_NW_SYNC:${field}:${prev.ym}`,
                sourceModule: 'SYS04_NW_SYNC',
                syncStatus: 'frozen',
                syncedAt: stamp
            }];
            return true;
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
            const cellYm = this.coordToYm(yIdx, mIdx);
            const todayYm = this.getTodayYm();
            const isPast = cellYm < todayYm;
            const isCurMonth = cellYm === todayYm;
            const isFuture = cellYm > todayYm;
            const isEnabled = !!this._config[field];

            const list = (detailsDataRef && Array.isArray(detailsDataRef[cellKey])) ? detailsDataRef[cellKey] : null;
            const hasAutoEntry = !!(list && list.length > 0 && list.some(it => it && it.sourceModule === 'SYS04_NW_SYNC'));
            const isManualOverride = !!(isEnabled && isCurMonth && this._config.manualOverrides[cellKey]);

            if (isPast) {
                if (hasAutoEntry) {
                    return {
                        title: `🔒 歷史月份快照（${cellYm} 已跨月自動凍結，不受跨系統自動同步覆寫；點擊仍可手動微調）`,
                        isManualOverride: false,
                        isAutoSynced: false
                    };
                }
                return { title: '', isManualOverride: false, isAutoSynced: false };
            }
            if (isManualOverride) {
                return {
                    title: `${meta.label}：當月已手動覆寫（優先保留您的手動數值；點開明細可按「↻ 立即帶入」恢復對齊 ${meta.sourceLabel}）`,
                    isManualOverride: true,
                    isAutoSynced: false
                };
            }
            if (isCurMonth && isEnabled && hasAutoEntry) {
                const syncAt = (list[0] && list[0].syncedAt) || (this._config.lastSyncMeta[field] && this._config.lastSyncMeta[field].at) || '';
                return {
                    title: `🟢 當月即時連動：${meta.sourceLabel}（${syncAt || '已同步'}，跨月後自動凍結）｜點擊管理連動或手動修改`,
                    isManualOverride: false,
                    isAutoSynced: true
                };
            }
            if (isFuture && isEnabled && (!list || list.length === 0)) {
                return {
                    title: `⏭ 未來月份存量承接：${meta.sourceLabel}｜點擊可手動新增未來沙盤推演值`,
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
            const targetFields = Array.isArray(options.onlyFields) ? new Set(options.onlyFields) : null;
            const silent = options.silent !== false;

            const anyToProcess = FIELD_DEFS.some(d => (targetFields ? targetFields.has(d.field) : this._config[d.field]));
            if (!anyToProcess) return { updated: 0, skippedClosed: 0, skippedManual: 0 };

            this._syncInFlight = true;
            let updatedCount = 0;
            let frozenCount = 0;
            let skippedClosed = 0;
            let skippedManual = 0;

            try {
                // 層級 1：當月已手動結帳則永久鎖定，絕不覆寫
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
                const curYm = cur.ym;
                const stamp = fmtNowHm();

                FIELD_DEFS.forEach(def => {
                    const f = def.field;
                    if (targetFields && !targetFields.has(f)) return;
                    // 層級 2：僅處理開啟聯動的欄位（除非明確指定強制帶入）
                    if (!targetFields && !this._config[f]) return;

                    const snap = snapshots[f];
                    if (!snap || !snap.available || !isFinite(snap.value)) return;

                    // 跨月保護：寫入新當月前，先確認上一個過往月是否需要實體化凍結，避免月度走勢被洗平
                    if (this._materializeFrozenPrevMonthIfNeeded(f, cur, detailsData, stamp)) {
                        frozenCount++;
                    }

                    // 僅寫入「當月 (ym === todayYM)」，嚴禁回寫任何過往月份 (ym < todayYM)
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
                            detailsData[cellKey] = [syncedRecord];
                        } else if (autoIdx >= 0) {
                            curArr[autoIdx] = syncedRecord;
                        } else {
                            detailsData[cellKey] = [syncedRecord];
                        }
                        this._config.lastSyncMeta[f] = {
                            at: stamp,
                            ym: curYm,
                            val: nextAmt,
                            sourceLabel: def.sourceLabel
                        };
                        updatedCount++;
                    }
                });

                this._persistConfigLocalMirror();

                if (updatedCount > 0 || frozenCount > 0) {
                    if (typeof this._hooks.onAfterSync === 'function') {
                        await this._hooks.onAfterSync(forceOverwriteManual);
                    }
                    if (!silent && updatedCount > 0 && typeof this._hooks.showToast === 'function') {
                        this._hooks.showToast(`✅ 已同步 ${updatedCount} 項淨資產欄位並即時重算淨損與淨資產`, 'success', 2600);
                    }
                } else if (!silent && typeof this._hooks.showToast === 'function') {
                    this._hooks.showToast(
                        skippedManual > 0
                            ? `ℹ️ 目前數值已是最新（略過 ${skippedManual} 欄當月手動優先項目）`
                            : 'ℹ️ 目前數值與來源系統已是最新狀態',
                        'info',
                        2200
                    );
                }

                return { updated: updatedCount, frozen: frozenCount, skippedClosed, skippedManual };
            } finally {
                this._syncInFlight = false;
            }
        },

        // ==================== #detailModal 內建單欄連動控制列 ====================
        parseNetWorthFieldFromKey(key) {
            if (!key || typeof key !== 'string') return null;
            const m = key.match(/^Y(\d+)_M(\d+)_(AssetCost|AssetMarket|AssetPledge|AssetLoan)$/);
            if (!m) return null;
            return { yIdx: parseInt(m[1], 10), mIdx: parseInt(m[2], 10), field: m[3] };
        },

        hideDetailModalControls() {
            this._modalCtx = null;
            const wrap = document.getElementById('nwModalControlsWrap');
            const bar = document.getElementById('nwModalStatusBar');
            if (wrap) wrap.style.display = 'none';
            if (bar) bar.style.display = 'none';
        },

        async refreshDetailModalControls(yIdx, mIdx, key) {
            const wrap = document.getElementById('nwModalControlsWrap');
            const toggleBtn = document.getElementById('btnNwModalToggle');
            const applyBtn = document.getElementById('btnNwModalApplyNow');
            const bar = document.getElementById('nwModalStatusBar');
            if (!wrap || !toggleBtn || !applyBtn || !bar) return;

            const parsed = this.parseNetWorthFieldFromKey(key);
            if (!parsed) {
                this.hideDetailModalControls();
                return;
            }

            const f = parsed.field;
            const def = FIELD_MAP[f];
            if (!def) {
                this.hideDetailModalControls();
                return;
            }

            const cellYm = this.coordToYm(parsed.yIdx, parsed.mIdx);
            const todayYm = this.getTodayYm();
            const isClosed = !!(this._hooks && typeof this._hooks.isMonthClosed === 'function' && this._hooks.isMonthClosed(parsed.yIdx, parsed.mIdx));
            const isPast = cellYm < todayYm;
            const isCur = cellYm === todayYm;
            const isFuture = cellYm > todayYm;
            const isFrozenOrClosed = isPast || isClosed;
            const isOn = !!this._config[f];
            const isManualOverride = !!(isOn && isCur && !isClosed && this._config.manualOverrides[key]);

            this._modalCtx = { yIdx: parsed.yIdx, mIdx: parsed.mIdx, key, field: f, cellYm, isPast, isCur, isFuture, isClosed };
            const mySeq = ++this._modalReqSeq;

            // 1) 先同步顯示開關按鈕與狀態列（不閃爍）
            wrap.style.display = 'inline-flex';
            toggleBtn.textContent = `🔗 ${def.shortToggleLabel}：${isOn ? '開' : '關'}`;
            toggleBtn.classList.toggle('is-on', isOn);
            toggleBtn.title = isOn
                ? `已開啟 ${def.sourceLabel} 自動連動（點擊切換為手動模式）`
                : `目前為手動模式（點擊開啟 ${def.sourceLabel} 自動連動）`;

            // 2) 月份狀態精簡提示列
            bar.style.display = 'block';
            if (isFrozenOrClosed) {
                bar.className = 'nw-modal-status-bar is-frozen';
                bar.textContent = '🔒 此月已凍結為歷史快照（不受跨系統自動連動覆寫，仍可於下方手動微調）';
            } else if (isFuture) {
                bar.className = 'nw-modal-status-bar is-future';
                bar.textContent = '⏭ 未來月份目前透過存量承接延續當月預估（若於下方手動新增明細即鎖定為推演值）';
            } else if (isOn) {
                bar.className = isManualOverride ? 'nw-modal-status-bar is-frozen' : 'nw-modal-status-bar is-live';
                bar.textContent = isManualOverride
                    ? '🟠 當月已手動覆寫（優先保留手動值；點擊上方「↻ 立即帶入」可恢復當月即時連動）'
                    : '🟢 當月即時連動中（月底跨月後自動凍結為歷史快照）';
            } else {
                bar.className = 'nw-modal-status-bar is-manual';
                bar.textContent = '⚪ 目前為手動模式（開啟上方連動即可自動帶入最新數據）';
            }

            // 3) 立即帶入按鈕：僅在未結帳當月顯示，已凍結過往月／已結帳月／未來月自動隱藏以防誤洗快照
            if (isCur && !isClosed) {
                applyBtn.style.display = 'inline-flex';
                applyBtn.disabled = true;
                applyBtn.textContent = '↻ 立即帶入 (讀取中...)';
                const snapshots = await readAllSourceSnapshots();
                if (mySeq !== this._modalReqSeq || !this._modalCtx || this._modalCtx.key !== key) return;
                const snap = snapshots[f];
                if (snap && snap.available && isFinite(snap.value)) {
                    const fmtAmt = def.isDebt
                        ? `-$${Math.round(snap.value).toLocaleString()}`
                        : `$${Math.round(snap.value).toLocaleString()}`;
                    applyBtn.disabled = false;
                    applyBtn.textContent = `↻ 立即帶入 (${fmtAmt})`;
                    applyBtn.title = `立即從 ${def.sourceLabel} 實讀寫入當月（${snap.detail}），並解除當月手動覆寫標記`;
                } else {
                    applyBtn.disabled = true;
                    applyBtn.textContent = '↻ 立即帶入 (尚無資料)';
                    applyBtn.title = `${def.sourceSys} 目前尚無可帶入資料`;
                }
            } else {
                applyBtn.style.display = 'none';
            }
        },

        async toggleModalField() {
            const ctx = this._modalCtx;
            if (!ctx || !ctx.field) return;
            const f = ctx.field;
            const def = FIELD_MAP[f];
            this._config[f] = !this._config[f];
            this._persistConfigLocalMirror();

            // 立即反映開關按鈕與狀態列視覺切換，零延遲回饋
            this.refreshDetailModalControls(ctx.yIdx, ctx.mIdx, ctx.key);

            if (this._config[f]) {
                // 開啟時僅同步「當月 (todayYM)」，絕不碰過往凍結月份
                const forceCur = (ctx.isCur && !ctx.isClosed) ? [f] : [];
                await this.syncEnabledColumns({
                    onlyFields: [f],
                    forceFields: forceCur,
                    silent: true
                });
                if (this._hooks && typeof this._hooks.onAfterSync === 'function') {
                    await this._hooks.onAfterSync(true);
                }
                if (this._hooks && typeof this._hooks.showToast === 'function') {
                    this._hooks.showToast(`✅ 已開啟「${def.label}」跨系統連動`, 'success', 2000);
                }
            } else {
                if (this._hooks && typeof this._hooks.onAfterSync === 'function') {
                    await this._hooks.onAfterSync(true);
                }
                if (this._hooks && typeof this._hooks.showToast === 'function') {
                    this._hooks.showToast(`ℹ️ 已關閉「${def.label}」跨系統連動，回歸純手動模式`, 'info', 2000);
                }
            }
            if (this._modalCtx && this._modalCtx.key === ctx.key) {
                await this.refreshDetailModalControls(ctx.yIdx, ctx.mIdx, ctx.key);
            }
        },

        async applyNowForModalField() {
            const ctx = this._modalCtx;
            if (!ctx || !ctx.field) return;
            if (!ctx.isCur || ctx.isClosed) {
                if (this._hooks && typeof this._hooks.showToast === 'function') {
                    this._hooks.showToast('🔒 此月份已凍結或已結帳，不可覆寫歷史快照', 'info', 2200);
                }
                return;
            }
            const f = ctx.field;
            await this.syncEnabledColumns({
                onlyFields: [f],
                forceFields: [f],
                forceOverwriteManual: true,
                silent: false
            });
            if (this._modalCtx && this._modalCtx.key === ctx.key) {
                await this.refreshDetailModalControls(ctx.yIdx, ctx.mIdx, ctx.key);
            }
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
                if ([KEY_SYS07, KEY_SYS07_UI, KEY_SYS07_UI_LEGACY, KEY_SYS09, KEY_SYS14].includes(ev.key) && this.getEnabledCount() > 0) {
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
