/**
 * sys09-sys04-sync.js — FlowSystem「SYS_09 股票質押 → SYS_04 個人現金流流水帳」單向自動化串接引擎 (v3.16)
 *
 * v3.16 核心升級：
 * 1. 定期還本排程「同月實績自動沖銷」：先彙總所有合約同月已登錄實績還款總額，依序沖銷定期還本額度（全額沖銷不重覆產生預估，部分沖銷僅對差額推估並顯示註記）。
 * 2. 完整支援 SYS_09 單筆實績還款新增／修改／刪除即時同步至 SYS_04（嚴守已結月與 manualLocked 保護），並暴露 syncFromExternalSys09State 供 SYS_04 Cat13「轉為實績並換合約回寫 SYS_09」閉環即時重算未來降息。
 */
(function (global) {
    'use strict';

    const SYS04_STORAGE_KEY = 'cashflow_system_v4_2_catstats';
    const SYNC_CHANNEL_NAME = 'LIFESTYLE_SYNC_CHANNEL_V1';

    // SYS_04 既有科目索引（對應 sys04-core.js CATEGORIES）
    const CAT_PLE_INTEREST = 11; // 質押利息還款 (支出)
    const CAT_PLE_BORROW = 12;   // 質押本金借出(現金流入) (收入)
    const CAT_PLE_REPAY = 13;    // 質押本金還款(現金流出) (支出)

    // ==================== 基礎日期與數值工具 ====================
    function todayIso() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    function parseIsoDate(str) {
        if (!str || typeof str !== 'string') return null;
        const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const y = parseInt(m[1], 10);
        const mo = parseInt(m[2], 10);
        const d = parseInt(m[3], 10);
        const dt = new Date(y, mo - 1, d);
        if (isNaN(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
        return { y, m: mo, d, dt, iso: `${m[1]}-${m[2]}-${m[3]}` };
    }

    function formatIsoDate(dt) {
        if (!dt || isNaN(dt.getTime())) return '';
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    }

    function diffDays(startIso, endIso) {
        const a = parseIsoDate(startIso);
        const b = parseIsoDate(endIso);
        if (!a || !b) return 180;
        return Math.round((b.dt.getTime() - a.dt.getTime()) / (1000 * 60 * 60 * 24));
    }

    function addMonthsIso(isoStr, monthsToAdd) {
        const p = parseIsoDate(isoStr);
        if (!p) return '';
        const targetMonthIdx = (p.m - 1) + monthsToAdd;
        const targetYear = p.y + Math.floor(targetMonthIdx / 12);
        const normMonth = ((targetMonthIdx % 12) + 12) % 12;
        const maxDay = new Date(targetYear, normMonth + 1, 0).getDate();
        const day = Math.min(p.d, maxDay);
        return `${targetYear}-${String(normMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtMoney(n) {
        const v = Math.round(Number(n) || 0);
        return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('zh-TW');
    }

    // ==================== 18 個月三期輪迴標籤工具（1-1期 展延 → 1-2期 展延 → 1-3期 換約 → 2-1期…） ====================
    function getCyclePhaseInfo(pledge, idxZeroBased) {
        const sr = Math.max(1, parseInt(pledge && pledge.startRound, 10) || 1);
        const spRaw = parseInt(pledge && pledge.startPhase, 10) || 1;
        const sp = (spRaw >= 1 && spRaw <= 3) ? spRaw : 1;
        const idx = Math.max(0, parseInt(idxZeroBased, 10) || 0);
        const offset = (sr - 1) * 3 + (sp - 1) + idx;
        const round = Math.floor(offset / 3) + 1;
        const phase = (offset % 3) + 1;
        const isRenewal = (phase === 3);
        const action = isRenewal ? '換約' : '展延';
        return {
            round,
            phase,
            isRenewal,
            action,
            label: `${round}-${phase}期 ${action}`
        };
    }

    // 100% 跟隨 SYS_09 合約自身排程規則（起算天數＋遇週末規則）
    function calcNextDateBySys09Rule(baseDateStr, scheduleRule) {
        const p = parseIsoDate(baseDateStr);
        if (!p) return '';
        const rule = scheduleRule && typeof scheduleRule === 'object'
            ? scheduleRule
            : { dayMode: 'inclusive', weekendRule: 'prev_biz' };
        const addDays = rule.dayMode === 'exclusive' ? 180 : 179;
        const nextDt = new Date(p.dt.getTime() + addDays * 24 * 60 * 60 * 1000);
        const dow = nextDt.getDay(); // 0=週日, 6=週六
        if (rule.weekendRule === 'prev_biz') {
            if (dow === 6) nextDt.setDate(nextDt.getDate() - 1);
            else if (dow === 0) nextDt.setDate(nextDt.getDate() - 2);
        } else if (rule.weekendRule === 'next_biz') {
            if (dow === 6) nextDt.setDate(nextDt.getDate() + 2);
            else if (dow === 0) nextDt.setDate(nextDt.getDate() + 1);
        }
        return formatIsoDate(nextDt);
    }

    // ==================== 串接設定預設與無損遷移 (v3.12) ====================
    const VALID_ALLOCATION_ORDERS = ['maintenance_asc', 'rate_desc', 'contract_order', 'balance_asc'];

    function createDefaultSyncConfig() {
        return {
            schemaVer: 3,
            syncToSys04Enabled: false,                  // 主開關：開啟同步至現金流流水帳（預設關閉）
            autoForecast180Enabled: true,               // 未來每半年預估利息連續彈入
            forecastHorizonMode: 'contract',            // 'contract' | 'until_zero_99yr'
            syncStartDate: '',                          // 選填：僅同步此日期之後（留空＝不限）
            skipClosedMonths: true,                     // 自動略過流水帳已結帳月份
            conflictStrategy: 'ask',                    // 'ask' | 'overwrite' | 'skip' | 'append'
            syncMode: 'preview',                        // 'preview' | 'auto'
            syncInterest: true,                         // 質押利息（含未來每半年預估）
            syncDrawdown: true,                         // 借款入帳
            syncRepay: true,                            // 本金還款
            repaySourceMode: 'sys09_plan',              // 'sys09_plan' (模式A) | 'sys04_manual' (模式B)
            readSys04Cat13Repays: false,                // 與 repaySourceMode 同步維護以相容舊資料
            sys04Cat13AllocationOrder: 'maintenance_asc',
            repayPlans: [],                             // 使用者自訂定期定額還本計畫
            lastSyncAt: '',
            lastSyncSummary: '',
            skippedConflictCount: 0,
            skippedConflictMonths: []
        };
    }

    function normalizeRepayPlan(rp) {
        if (!rp || typeof rp !== 'object') return null;
        return {
            id: String(rp.id || ('rp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6))),
            enabled: rp.enabled !== false,
            title: String(rp.title || '定期定額還本').trim() || '定期定額還本',
            frequency: ['monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly'].includes(rp.frequency) ? rp.frequency : 'quarterly',
            amount: Math.max(0, Math.round(Number(rp.amount) || 0)),
            startDate: parseIsoDate(rp.startDate) ? String(rp.startDate).trim() : todayIso(),
            endDate: parseIsoDate(rp.endDate) ? String(rp.endDate).trim() : '',
            targetScope: rp.targetScope === 'specific' ? 'specific' : 'priority',
            targetLoanId: String(rp.targetLoanId || ''),
            allocationOrder: VALID_ALLOCATION_ORDERS.includes(rp.allocationOrder) ? rp.allocationOrder : 'maintenance_asc'
        };
    }

    function ensureSyncConfig(stateObj) {
        const def = createDefaultSyncConfig();
        if (!stateObj || typeof stateObj !== 'object') return def;
        if (!stateObj.sys04SyncConfig || typeof stateObj.sys04SyncConfig !== 'object') {
            stateObj.sys04SyncConfig = def;
            return stateObj.sys04SyncConfig;
        }
        const c = stateObj.sys04SyncConfig;
        if ((Number(c.schemaVer) || 1) < 2) {
            if (c.startMode !== 'custom') c.syncStartDate = '';
            delete c.startMode;
            delete c.deferHoliday;
        }
        if ((Number(c.schemaVer) || 1) < 3) {
            if (!c.repaySourceMode) {
                const hasEnabledPlans = Array.isArray(c.repayPlans) && c.repayPlans.some(p => p && p.enabled && Number(p.amount) > 0);
                c.repaySourceMode = (c.readSys04Cat13Repays && !hasEnabledPlans) ? 'sys04_manual' : 'sys09_plan';
            }
            c.schemaVer = 3;
        }
        c.syncToSys04Enabled = !!c.syncToSys04Enabled;
        if (typeof c.autoForecast180Enabled !== 'boolean') c.autoForecast180Enabled = true;
        if (!['contract', 'until_zero_99yr'].includes(c.forecastHorizonMode)) c.forecastHorizonMode = 'contract';
        if (typeof c.syncStartDate !== 'string') c.syncStartDate = '';
        if (c.syncStartDate && !parseIsoDate(c.syncStartDate)) c.syncStartDate = '';
        if (typeof c.skipClosedMonths !== 'boolean') c.skipClosedMonths = true;
        if (!['ask', 'overwrite', 'skip', 'append'].includes(c.conflictStrategy)) c.conflictStrategy = 'ask';
        if (!['preview', 'auto'].includes(c.syncMode)) c.syncMode = 'preview';
        if (typeof c.syncInterest !== 'boolean') c.syncInterest = true;
        if (typeof c.syncDrawdown !== 'boolean') c.syncDrawdown = true;
        if (typeof c.syncRepay !== 'boolean') c.syncRepay = true;
        if (!['sys09_plan', 'sys04_manual'].includes(c.repaySourceMode)) {
            c.repaySourceMode = c.readSys04Cat13Repays ? 'sys04_manual' : 'sys09_plan';
        }
        c.readSys04Cat13Repays = (c.repaySourceMode === 'sys04_manual');
        if (!VALID_ALLOCATION_ORDERS.includes(c.sys04Cat13AllocationOrder)) c.sys04Cat13AllocationOrder = 'maintenance_asc';
        if (!Array.isArray(c.repayPlans)) c.repayPlans = [];
        else c.repayPlans = c.repayPlans.map(normalizeRepayPlan).filter(Boolean);
        if (typeof c.lastSyncAt !== 'string') c.lastSyncAt = '';
        if (typeof c.lastSyncSummary !== 'string') c.lastSyncSummary = '';
        if (typeof c.skippedConflictCount !== 'number' || isNaN(c.skippedConflictCount)) {
            c.skippedConflictCount = Number(c.pendingConflictCount) || 0;
        }
        if (!Array.isArray(c.skippedConflictMonths)) c.skippedConflictMonths = [];
        return c;
    }

    function getEffectiveStartDate(cfg) {
        if (!cfg || !cfg.syncStartDate) return null;
        return parseIsoDate(cfg.syncStartDate) ? cfg.syncStartDate.trim() : null;
    }

    const IDB_DB_NAME = 'LifeStyleArchitectureDB';
    const IDB_STORE_NAME = 'financial_modules_store';

    function readRawFromNativeIdb(key, timeoutMs = 2500) {
        return new Promise((resolve) => {
            if (typeof indexedDB === 'undefined') { resolve(null); return; }
            let settled = false;
            let dbRef = null;
            const done = (v) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { if (dbRef) dbRef.close(); } catch (e) {}
                resolve(v);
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
                        const getReq = tx.objectStore(IDB_STORE_NAME).get(key);
                        getReq.onsuccess = () => done(getReq.result !== undefined ? getReq.result : null);
                        getReq.onerror = () => done(null);
                        tx.onerror = () => done(null);
                        tx.onabort = () => done(null);
                    } catch (e) { done(null); }
                };
            } catch (e) { done(null); }
        });
    }

    function writeRawToNativeIdb(key, val, timeoutMs = 2500) {
        return new Promise((resolve) => {
            if (typeof indexedDB === 'undefined') { resolve(false); return; }
            let settled = false;
            let dbRef = null;
            const done = (ok) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { if (dbRef) dbRef.close(); } catch (e) {}
                resolve(ok);
            };
            const timer = setTimeout(() => done(false), timeoutMs);
            try {
                const req = indexedDB.open(IDB_DB_NAME);
                req.onerror = () => done(false);
                req.onblocked = () => done(false);
                req.onsuccess = () => {
                    dbRef = req.result;
                    if (!dbRef || !dbRef.objectStoreNames || !dbRef.objectStoreNames.contains(IDB_STORE_NAME)) {
                        done(false);
                        return;
                    }
                    try {
                        const tx = dbRef.transaction(IDB_STORE_NAME, 'readwrite');
                        tx.objectStore(IDB_STORE_NAME).put(val, key);
                        tx.oncomplete = () => done(true);
                        tx.onerror = () => done(false);
                        tx.onabort = () => done(false);
                    } catch (e) { done(false); }
                };
            } catch (e) { done(false); }
        });
    }

    // ==================== 讀寫 SYS_04 儲存與多帳本解析 ====================
    async function loadSys04Payload() {
        let raw = null;
        try {
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                raw = await global.AppStorage.getItem(SYS04_STORAGE_KEY);
            }
        } catch (e) {}
        if (raw === null || raw === undefined || raw === '') {
            try { raw = await readRawFromNativeIdb(SYS04_STORAGE_KEY); } catch (e) {}
        }
        if (raw === null || raw === undefined || raw === '') {
            try { raw = localStorage.getItem(SYS04_STORAGE_KEY); } catch (e) {}
        }
        let parsed = null;
        if (raw) {
            try { parsed = (typeof raw === 'string') ? JSON.parse(raw) : raw; } catch (e) { parsed = null; }
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            const curYear = new Date().getFullYear();
            parsed = {
                schemaVersion: '5.0',
                startYear: String(curYear),
                initialCash: 100000,
                autoRollover: true,
                autoWithhold: true,
                closedMonths: {},
                detailsData: {},
                dailyNotes: {}
            };
        }
        if (!parsed.detailsData || typeof parsed.detailsData !== 'object') parsed.detailsData = {};
        if (!parsed.closedMonths || typeof parsed.closedMonths !== 'object') parsed.closedMonths = {};
        return parsed;
    }

    function loadSys04PayloadSyncCached() {
        try {
            const raw = localStorage.getItem(SYS04_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
        } catch (e) {
            return null;
        }
    }

    function resolveSys04TargetBucket(sys04) {
        let targetLid = 'default';
        if (sys04 && sys04.multiLedger && Array.isArray(sys04.multiLedger.ledgers)) {
            const extLedger = sys04.multiLedger.ledgers.find(l => l && l.syncToExternal);
            if (extLedger && extLedger.id) targetLid = extLedger.id;
        }
        if (targetLid !== 'default' && sys04.multiLedger && sys04.multiLedger.extraLedgersData && sys04.multiLedger.extraLedgersData[targetLid]) {
            const b = sys04.multiLedger.extraLedgersData[targetLid];
            if (!b.detailsData || typeof b.detailsData !== 'object') b.detailsData = {};
            if (!b.closedMonths || typeof b.closedMonths !== 'object') b.closedMonths = {};
            return { ledgerId: targetLid, detailsData: b.detailsData, closedMonths: b.closedMonths };
        }
        if (!sys04.detailsData || typeof sys04.detailsData !== 'object') sys04.detailsData = {};
        if (!sys04.closedMonths || typeof sys04.closedMonths !== 'object') sys04.closedMonths = {};
        return { ledgerId: 'default', detailsData: sys04.detailsData, closedMonths: sys04.closedMonths };
    }

    async function saveSys04Payload(sys04) {
        const syncAt = Date.now();
        sys04._lastExternalSyncAt = syncAt;
        sys04._lastExternalSyncSource = 'SYS_09_SYNC';
        if (Array.isArray(sys04.customCategoryList)) {
            if (!sys04.customCategoryList.includes('質押利息還款')) {
                const idxInt = sys04.customCategoryList.indexOf('借貸還款');
                if (idxInt >= 0) sys04.customCategoryList.splice(idxInt + 1, 0, '質押利息還款');
                else sys04.customCategoryList.push('質押利息還款');
            }
            if (!sys04.customCategoryList.includes('質押本金還款')) {
                const idxRep = sys04.customCategoryList.indexOf('質押利息還款');
                const idxLoan = idxRep >= 0 ? idxRep : sys04.customCategoryList.indexOf('借貸還款');
                if (idxLoan >= 0) sys04.customCategoryList.splice(idxLoan + 1, 0, '質押本金還款');
                else sys04.customCategoryList.push('質押本金還款');
            }
        }
        const serialized = JSON.stringify(sys04);
        let idbWritten = false;
        try {
            if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                await global.AppStorage.setItem(SYS04_STORAGE_KEY, serialized);
                idbWritten = true;
            }
        } catch (e) {}
        if (!idbWritten) {
            try { await writeRawToNativeIdb(SYS04_STORAGE_KEY, serialized); } catch (e) {}
        }
        try {
            const isDual = !(global.AppStorage && typeof global.AppStorage.getDualWriteMode === 'function' && !global.AppStorage.getDualWriteMode());
            if (isDual || !idbWritten) localStorage.setItem(SYS04_STORAGE_KEY, serialized);
        } catch (e) {}
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_09_SYNC', syncAt, timestamp: syncAt });
                ch.close();
            }
        } catch (e) {}
    }

    function dateToSys04CellKey(isoDate, sys04StartYear, catIdx) {
        const p = parseIsoDate(isoDate);
        if (!p) return null;
        const yIdx = p.y - sys04StartYear + 1;
        if (yIdx < 1 || yIdx > 99) return null;
        const mIdx = p.m - 1;
        return {
            key: `Y${yIdx}_M${mIdx}_Cat${catIdx}`,
            yIdx,
            mIdx,
            monthKey: `Y${yIdx}_M${mIdx}`,
            billingMonth: `${p.y}-${String(p.m).padStart(2, '0')}`
        };
    }

    // ==================== 動態剩餘本金滾算引擎（含維持率低→高動態救援＋18個月三期輪迴） ====================
    function isRowExplicitlyActual(row, idx) {
        if (!row) return false;
        const hasActDate = !!parseIsoDate(row.actualDate);
        const hasActInt = row.actualInterest !== '' && row.actualInterest !== null && row.actualInterest !== undefined && Number(row.actualInterest) > 0;
        if (idx === 0) return Boolean(row.settled || hasActInt);
        return Boolean(row.settled || (hasActDate && hasActInt));
    }

    function getExplicitPositiveBalance(row, idx) {
        if (!row) return null;
        const val = row.actualBalance;
        if (val === '' || val === null || val === undefined) return null;
        const num = Number(val);
        if (isNaN(num)) return null;
        if (num > 0) {
            if (idx === 0 || row.settled || parseIsoDate(row.actualDate)) return Math.round(num);
        }
        return null;
    }

    function calcContractCollateralMarketValue(pledge) {
        if (!pledge || !Array.isArray(pledge.items)) return 0;
        let total = 0;
        pledge.items.forEach(it => {
            if (!it) return;
            const shares = Math.max(0, Number(it.shares) || 0);
            const curP = Number(it.currentPrice) || 0;
            const initP = Number(it.initPrice) || 0;
            const price = curP > 0 ? curP : (initP > 0 ? initP : 0);
            total += shares * price * 1000;
        });
        return Math.round(total);
    }

    function calcReferenceInterest(principal, ratePct, days, dayBasis) {
        const p = Math.max(0, Number(principal) || 0);
        const r = Math.max(0, Number(ratePct) || 0);
        const d = Math.max(0, Number(days) || 0);
        const basis = (Number(dayBasis) === 360) ? 360 : 365;
        if (p <= 0 || r <= 0 || d <= 0) return 0;
        return Math.round(p * (r / 100) * (d / basis));
    }

    function freqToMonths(freq) {
        if (freq === 'monthly') return 1;
        if (freq === 'bimonthly') return 2;
        if (freq === 'semiannual') return 6;
        if (freq === 'yearly') return 12;
        return 3; // quarterly
    }

    function freqLabel(freq) {
        if (freq === 'monthly') return '每月';
        if (freq === 'bimonthly') return '每 2 月';
        if (freq === 'semiannual') return '每半年';
        if (freq === 'yearly') return '每年';
        return '每季';
    }

    function orderLabel(order) {
        if (order === 'maintenance_asc') return '維持率最低';
        if (order === 'contract_order') return '合約順序';
        if (order === 'balance_asc') return '餘額最小';
        return '利率最高';
    }

    function orderFullLabel(order) {
        if (order === 'maintenance_asc') return '依維持率低 → 高（優先救維持率）';
        if (order === 'contract_order') return '依合約建立順序';
        if (order === 'balance_asc') return '依餘額小 → 大（快速消單）';
        return '依利率高 → 低（最省息）';
    }

    function buildOrderOptionsHtml(selectedVal) {
        const cur = VALID_ALLOCATION_ORDERS.includes(selectedVal) ? selectedVal : 'maintenance_asc';
        return VALID_ALLOCATION_ORDERS.map(k =>
            `<option value="${k}" ${cur === k ? 'selected' : ''}>${escHtml(orderFullLabel(k))}</option>`
        ).join('');
    }

    // ==================== 定期還本清償日即時試算與 99 年防呆截斷 ====================
    function estimateRepayPlanPayoff(stateObj, sys04) {
        const cfg = ensureSyncConfig(stateObj);
        const pledges = Array.isArray(stateObj && stateObj.pledges) ? stateObj.pledges : [];
        const rule = (stateObj && stateObj.scheduleRule) ? stateObj.scheduleRule : { dayMode: 'inclusive', weekendRule: 'prev_biz' };
        const sys04StartYear = (sys04 && parseInt(sys04.startYear, 10)) || new Date().getFullYear();
        const maxSys04Date = `${sys04StartYear + 98}-12-31`;
        const today = todayIso();

        const simLoans = [];
        const simLoanById = new Map();
        const contractCapDateByLoan = {};
        let totalInitialPrincipal = 0;

        pledges.forEach((pledge, orderIdx) => {
            if (!pledge || !pledge.id) return;
            const loanId = String(pledge.id);
            const title = (pledge.title && String(pledge.title).trim()) ? String(pledge.title).trim() : loanId;
            const borrow = Math.max(0, Math.round(Number(pledge.borrow) || 0));
            const initRepay = Math.max(0, Math.round(Number(pledge.repay) || 0));
            const rate = Math.max(0, Number(pledge.rate) || 0);
            const collateralVal = calcContractCollateralMarketValue(pledge);
            const rawSched = Array.isArray(pledge.schedule) ? pledge.schedule : [];
            const closedAtPeriod = Number(pledge.closedAtPeriod) || 0;

            const p0 = rawSched[0] || { period: 1, estDate: '2025-01-01', actualDate: '2025-01-01' };
            const startDate = (parseIsoDate(p0.actualDate) ? String(p0.actualDate).trim() : (parseIsoDate(p0.estDate) ? String(p0.estDate).trim() : '2025-01-01'));
            const p0ExplicitBal = getExplicitPositiveBalance(p0, 0);
            const initPrincipal = p0ExplicitBal !== null ? p0ExplicitBal : Math.max(0, borrow - initRepay);
            totalInitialPrincipal += initPrincipal;

            // 計算「contract 模式」既定規劃年限截斷日
            const contractMaxPeriods = Math.max(2, rawSched.length || ((parseInt(pledge.planYears, 10) || 20) * 2));
            let prevD = startDate;
            let capDate = startDate;
            for (let idx = 1; idx < contractMaxPeriods; idx++) {
                const periodNum = idx + 1;
                if (closedAtPeriod > 0 && periodNum > closedAtPeriod) break;
                const rawRow = rawSched[idx] || null;
                const computedEst = calcNextDateBySys09Rule(prevD, rule);
                if (!computedEst) break;
                const isAct = isRowExplicitlyActual(rawRow, idx);
                const actDate = (rawRow && parseIsoDate(rawRow.actualDate)) ? String(rawRow.actualDate).trim() : '';
                const effDate = (isAct && actDate) ? actDate : computedEst;
                capDate = effDate;
                prevD = actDate || computedEst;
                if (capDate >= maxSys04Date) { capDate = maxSys04Date; break; }
            }
            contractCapDateByLoan[loanId] = capDate;

            const ls = {
                pledge,
                loanId,
                title,
                orderIdx,
                rate,
                collateralVal,
                startDate,
                balance: initPrincipal
            };
            simLoans.push(ls);
            simLoanById.set(loanId, ls);
        });

        const repayEvents = [];
        const actualByMonth = {};

        // (a) 單筆實際還款
        simLoans.forEach(ls => {
            const recs = Array.isArray(ls.pledge.repayRecords) ? ls.pledge.repayRecords : [];
            recs.forEach(r => {
                if (!r || !r.id) return;
                const amt = Math.round(Math.max(0, Number(r.amount) || 0));
                const d = r.date ? String(r.date).trim() : '';
                if (amt <= 0 || !parseIsoDate(d) || d > maxSys04Date) return;
                const ym = d.slice(0, 7);
                actualByMonth[ym] = (actualByMonth[ym] || 0) + amt;
                repayEvents.push({
                    date: d,
                    amount: amt,
                    source: 'repayRecord',
                    targetScope: 'specific',
                    targetLoanId: ls.loanId,
                    prioritySort: 1
                });
            });
        });

        // (b) 模式 A：定期還本排程
        const remainingActualCredit = Object.assign({}, actualByMonth);
        const enabledPlans = (cfg.repayPlans || []).filter(p => p && p.enabled && Number(p.amount) > 0 && parseIsoDate(p.startDate));
        if (cfg.repaySourceMode !== 'sys04_manual') {
            enabledPlans.forEach(plan => {
                const stepMonths = freqToMonths(plan.frequency);
                const endBound = (plan.endDate && parseIsoDate(plan.endDate) && plan.endDate < maxSys04Date)
                    ? plan.endDate
                    : maxSys04Date;
                let seq = 0;
                let guard = 0;
                while (guard < 1200) {
                    const d = addMonthsIso(plan.startDate, seq * stepMonths);
                    if (!d || d > endBound) break;
                    seq++;
                    guard++;
                    const ym = d.slice(0, 7);
                    const planAmt = Math.round(Number(plan.amount) || 0);
                    const availCredit = Math.max(0, Number(remainingActualCredit[ym]) || 0);
                    const offsetAmt = Math.min(planAmt, availCredit);
                    const effectivePlanAmt = Math.max(0, planAmt - offsetAmt);
                    if (offsetAmt > 0) remainingActualCredit[ym] = Math.max(0, availCredit - offsetAmt);
                    if (effectivePlanAmt <= 0) continue;
                    repayEvents.push({
                        date: d,
                        amount: effectivePlanAmt,
                        source: 'repayPlan',
                        targetScope: plan.targetScope,
                        targetLoanId: plan.targetLoanId,
                        allocationOrder: plan.allocationOrder,
                        prioritySort: 2
                    });
                }
            });
        }

        // (c) 模式 B：讀取流水帳未來手動還本
        let modeBCount = 0;
        if (cfg.repaySourceMode === 'sys04_manual' && sys04) {
            const bucket = resolveSys04TargetBucket(sys04);
            Object.keys(bucket.detailsData || {}).forEach(key => {
                const m = key.match(/^Y(\d+)_M(\d+)_Cat13$/);
                if (!m) return;
                const mk = `Y${m[1]}_M${m[2]}`;
                if (bucket.closedMonths && bucket.closedMonths[mk]) return;
                const arr = bucket.detailsData[key];
                if (!Array.isArray(arr)) return;
                arr.forEach(it => {
                    if (!it) return;
                    if (it.sourceRef && String(it.sourceRef).startsWith('SYS_09:')) return;
                    const amt = Math.round(Math.max(0, Number(it.amount) || 0));
                    const d = it.date ? String(it.date).trim() : '';
                    if (amt <= 0 || !parseIsoDate(d) || d < today || d > maxSys04Date) return;
                    modeBCount++;
                    repayEvents.push({
                        date: d,
                        amount: amt,
                        source: 'sys04Cat13',
                        targetScope: 'priority',
                        targetLoanId: '',
                        allocationOrder: cfg.sys04Cat13AllocationOrder || 'maintenance_asc',
                        prioritySort: 3
                    });
                });
            });
        }

        repayEvents.sort((a, b) => {
            if (a.date !== b.date) return a.date.localeCompare(b.date);
            return (a.prioritySort || 0) - (b.prioritySort || 0);
        });

        const getDynamicMaintRatio = (ls) => {
            if (!ls || ls.balance <= 0) return Infinity;
            if (!ls.collateralVal || ls.collateralVal <= 0) return Infinity;
            return (ls.collateralVal / ls.balance) * 100;
        };
        const sortLoans = (activeLoans, orderMode) => {
            const list = [...activeLoans];
            if (orderMode === 'maintenance_asc') {
                list.sort((a, b) => {
                    const ra = getDynamicMaintRatio(a);
                    const rb = getDynamicMaintRatio(b);
                    if (Math.abs(ra - rb) > 1e-6) return ra - rb;
                    return (b.rate - a.rate) || (a.orderIdx - b.orderIdx);
                });
            } else if (orderMode === 'contract_order') {
                list.sort((a, b) => a.orderIdx - b.orderIdx);
            } else if (orderMode === 'balance_asc') {
                list.sort((a, b) => (a.balance - b.balance) || (b.rate - a.rate) || (a.orderIdx - b.orderIdx));
            } else {
                list.sort((a, b) => (b.rate - a.rate) || (a.orderIdx - b.orderIdx));
            }
            return list;
        };

        let lastRepayDate = '';
        let lastPlanRepayDate = '';
        let payoffDate = '';

        for (let i = 0; i < repayEvents.length; i++) {
            const ev = repayEvents[i];
            let targets = [];
            if (ev.targetScope === 'specific') {
                const ls = simLoanById.get(String(ev.targetLoanId));
                if (ls && ls.balance > 0 && ev.date >= ls.startDate) targets = [ls];
            } else {
                const eligible = simLoans.filter(ls => ls.balance > 0 && ev.date >= ls.startDate);
                targets = sortLoans(eligible, ev.allocationOrder || 'maintenance_asc');
            }
            let remaining = ev.amount;
            let appliedAny = false;
            targets.forEach(ls => {
                if (remaining <= 0 || ls.balance <= 0) return;
                const applied = Math.min(ls.balance, remaining);
                if (applied > 0) {
                    ls.balance = Math.max(0, Math.round(ls.balance - applied));
                    remaining -= applied;
                    appliedAny = true;
                }
            });
            if (appliedAny) {
                lastRepayDate = ev.date;
                if (ev.source === 'repayPlan' || ev.source === 'sys04Cat13') {
                    lastPlanRepayDate = ev.date;
                }
                const totalRemNow = simLoans.reduce((s, l) => s + l.balance, 0);
                if (totalRemNow <= 0 && !payoffDate) {
                    payoffDate = ev.date;
                    break;
                }
            }
        }

        const remainingBalance = simLoans.reduce((s, l) => s + l.balance, 0);
        const isFullyPaidOff = (totalInitialPrincipal > 0 && remainingBalance <= 0);
        const effectiveLastPlanDate = lastPlanRepayDate || lastRepayDate || '';
        const lastRepayPlus1Yr = effectiveLastPlanDate ? addMonthsIso(effectiveLastPlanDate, 12) : '';

        const safeCutoffDateByLoan = {};
        Object.keys(contractCapDateByLoan).forEach(lid => {
            const cCap = contractCapDateByLoan[lid];
            let chosen = cCap;
            if (lastRepayPlus1Yr && lastRepayPlus1Yr > chosen) chosen = lastRepayPlus1Yr;
            if (chosen > maxSys04Date) chosen = maxSys04Date;
            safeCutoffDateByLoan[lid] = chosen;
        });

        return {
            totalInitialPrincipal,
            isFullyPaidOff,
            payoffDate,
            payoffYearMonth: (isFullyPaidOff && payoffDate) ? payoffDate.slice(0, 7) : '',
            remainingBalance,
            lastRepayDate: effectiveLastPlanDate,
            lastRepayYearMonth: effectiveLastPlanDate ? effectiveLastPlanDate.slice(0, 7) : '',
            enabledPlanCount: enabledPlans.length,
            hasActivePlan: cfg.repaySourceMode === 'sys04_manual' ? (modeBCount > 0) : (enabledPlans.length > 0),
            repaySourceMode: cfg.repaySourceMode,
            safeCutoffDateByLoan,
            maxSys04Date
        };
    }

    function renderPayoffPreviewBannerHtml(payoffInfo, compact = false) {
        if (!payoffInfo) return '';
        const pad = compact ? 'padding:6px 9px;font-size:11.5px;margin-top:6px;' : 'padding:9px 12px;font-size:12px;';
        if (payoffInfo.totalInitialPrincipal <= 0) {
            return `<div style="${pad}border-radius:7px;background:#f8fafc;border:1px solid #cbd5e1;color:#334155;font-weight:700;line-height:1.5;">ℹ 目前尚無未清償質押本金（$0）</div>`;
        }
        if (!payoffInfo.hasActivePlan && !payoffInfo.isFullyPaidOff) {
            return `<div style="${pad}border-radius:7px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-weight:700;line-height:1.5;">⚠ 目前未啟用任何定期還本排程，尚餘 ${fmtMoney(payoffInfo.remainingBalance)} 未清償；未清償部分之利息推估將自動截斷於合約規劃年限（不無限延展至 99 年）</div>`;
        }
        if (payoffInfo.isFullyPaidOff) {
            return `<div style="${pad}border-radius:7px;background:#ecfdf5;border:1px solid #86efac;color:#14532d;font-weight:700;line-height:1.5;">✓ 預估於 <span style="font-family:monospace;font-size:12.5px;">${escHtml(payoffInfo.payoffYearMonth)}</span> 全部清償歸零並停息</div>`;
        }
        const untilTxt = payoffInfo.lastRepayYearMonth || '尚未排定';
        return `<div style="${pad}border-radius:7px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-weight:700;line-height:1.5;">⚠ 依目前排程僅還至 <span style="font-family:monospace;">${escHtml(untilTxt)}</span>，尚餘 <span style="font-family:monospace;">${fmtMoney(payoffInfo.remainingBalance)}</span> 未清償；未清償部分之利息推估將自動截斷於合約規劃年限（不無限延展至 99 年）</div>`;
    }

    function computeAllContractsProjection(stateObj, sys04) {
        const cfg = ensureSyncConfig(stateObj);
        const pledges = Array.isArray(stateObj && stateObj.pledges) ? stateObj.pledges : [];
        const rule = (stateObj && stateObj.scheduleRule) ? stateObj.scheduleRule : { dayMode: 'inclusive', weekendRule: 'prev_biz' };
        const dayBasis = (Number(stateObj && stateObj.interestDayBasis) === 360) ? 360 : 365;
        const sys04StartYear = (sys04 && parseInt(sys04.startYear, 10)) || new Date().getFullYear();
        const maxSys04Date = `${sys04StartYear + 98}-12-31`;
        const today = todayIso();

        // 先行評估定期還本清償結果，用於 until_zero_99yr 無法歸零時之防呆安全截斷
        const payoffSummary = estimateRepayPlanPayoff(stateObj, sys04);
        const shouldApplyUnpaidCutoff = (cfg.forecastHorizonMode === 'until_zero_99yr' && !payoffSummary.isFullyPaidOff);

        const loanStates = [];
        const loanById = new Map();
        let globalMaxDate = `${Math.min(sys04StartYear + 98, new Date().getFullYear() + 25)}-12-31`;

        pledges.forEach((pledge, orderIdx) => {
            if (!pledge || !pledge.id) return;
            const loanId = String(pledge.id);
            const title = (pledge.title && String(pledge.title).trim()) ? String(pledge.title).trim() : loanId;
            const borrow = Math.max(0, Math.round(Number(pledge.borrow) || 0));
            const initRepay = Math.max(0, Math.round(Number(pledge.repay) || 0));
            const rate = Math.max(0, Number(pledge.rate) || 0);
            const collateralVal = calcContractCollateralMarketValue(pledge);
            const rawSched = Array.isArray(pledge.schedule) ? pledge.schedule : [];
            const closedAtPeriod = Number(pledge.closedAtPeriod) || 0;

            const p0 = rawSched[0] || { period: 1, estDate: '2025-01-01', actualDate: '2025-01-01' };
            const startDate = (parseIsoDate(p0.actualDate) ? String(p0.actualDate).trim() : (parseIsoDate(p0.estDate) ? String(p0.estDate).trim() : '2025-01-01'));
            const p0ExplicitBal = getExplicitPositiveBalance(p0, 0);
            const initPrincipal = p0ExplicitBal !== null ? p0ExplicitBal : Math.max(0, borrow - initRepay);

            const targetMaxPeriods = cfg.forecastHorizonMode === 'until_zero_99yr'
                ? 220
                : Math.max(2, rawSched.length || ((parseInt(pledge.planYears, 10) || 20) * 2));
            const loanSafeCutoffDate = shouldApplyUnpaidCutoff
                ? (payoffSummary.safeCutoffDateByLoan[loanId] || maxSys04Date)
                : maxSys04Date;

            const periods = [];
            let prevBaseDate = startDate;
            const p0Phase = getCyclePhaseInfo(pledge, 0);
            periods.push({
                period: 1,
                idx: 0,
                phaseInfo: p0Phase,
                estDate: parseIsoDate(p0.estDate) ? String(p0.estDate).trim() : startDate,
                actualDate: parseIsoDate(p0.actualDate) ? String(p0.actualDate).trim() : startDate,
                effectiveDate: startDate,
                rawRow: p0,
                isActual: isRowExplicitlyActual(p0, 0)
            });

            for (let idx = 1; idx < targetMaxPeriods; idx++) {
                const periodNum = idx + 1;
                if (closedAtPeriod > 0 && periodNum > closedAtPeriod) break;
                const rawRow = rawSched[idx] || null;
                const computedEst = calcNextDateBySys09Rule(prevBaseDate, rule);
                if (!computedEst) break;
                if (cfg.forecastHorizonMode === 'until_zero_99yr' && computedEst > maxSys04Date) break;

                const isAct = isRowExplicitlyActual(rawRow, idx);
                const actDate = (rawRow && parseIsoDate(rawRow.actualDate)) ? String(rawRow.actualDate).trim() : '';
                const effDate = (isAct && actDate) ? actDate : computedEst;

                // 防呆：until_zero_99yr 模式下若所有合約在排程結束後仍無法歸零，未實績期數自動截斷於安全年限（不灌水至 99 年）
                if (shouldApplyUnpaidCutoff && !isAct && effDate > loanSafeCutoffDate) break;

                periods.push({
                    period: periodNum,
                    idx,
                    phaseInfo: getCyclePhaseInfo(pledge, idx),
                    estDate: computedEst,
                    actualDate: actDate,
                    effectiveDate: effDate,
                    rawRow,
                    isActual: isAct
                });

                prevBaseDate = actDate || computedEst;
                if (effDate > globalMaxDate && effDate <= maxSys04Date) {
                    globalMaxDate = effDate;
                }
            }

            const syncDrawdownToSys04 = !!pledge.syncDrawdownToSys04;
            const drawdownDate = parseIsoDate(pledge.drawdownDate) ? String(pledge.drawdownDate).trim() : '';
            const rawDdAmt = pledge.drawdownAmount;
            const drawdownAmount = (rawDdAmt !== '' && rawDdAmt !== null && rawDdAmt !== undefined && Number(rawDdAmt) > 0)
                ? Math.round(Number(rawDdAmt))
                : borrow;

            const ls = {
                pledge,
                loanId,
                title,
                orderIdx,
                borrow,
                initRepay,
                rate,
                collateralVal,
                startDate,
                syncDrawdownToSys04,
                drawdownDate,
                drawdownAmount,
                initPrincipal,
                balance: initPrincipal,
                closedAtPeriod,
                periods,
                periodResults: new Map(),
                appliedRepays: [],
                interestPrepayments: Array.isArray(pledge.interestPrepayments)
                    ? pledge.interestPrepayments.filter(ip => ip && Number(ip.amount) > 0 && parseIsoDate(ip.date)).map(ip => ({
                        id: String(ip.id || ''),
                        cycleNum: (ip.cycleNum !== undefined && ip.cycleNum !== null && ip.cycleNum !== '') ? Math.max(1, parseInt(ip.cycleNum, 10) || 1) : null,
                        date: String(ip.date).trim(),
                        amount: Math.round(Number(ip.amount)),
                        note: String(ip.note || '').trim()
                    }))
                    : []
            };
            loanStates.push(ls);
            loanById.set(loanId, ls);
        });

        if (globalMaxDate > maxSys04Date) globalMaxDate = maxSys04Date;

        // 2. 彙整還本事件流（單筆實際還款 + 同月實績沖銷後之模式 A 定期還本排程 OR 模式 B 讀取流水帳既有還本）
        const repayEvents = [];
        const actualByMonth = {};

        // (a) 各合約單筆實際還款（依唯一 loan.id 辨識，永遠納入並計入同月實績沖銷額度）
        loanStates.forEach(ls => {
            const recs = Array.isArray(ls.pledge.repayRecords) ? ls.pledge.repayRecords : [];
            recs.forEach(r => {
                if (!r || !r.id) return;
                const amt = Math.round(Math.max(0, Number(r.amount) || 0));
                const d = r.date ? String(r.date).trim() : '';
                if (amt <= 0 || !parseIsoDate(d)) return;
                const ym = d.slice(0, 7);
                actualByMonth[ym] = (actualByMonth[ym] || 0) + amt;
                repayEvents.push({
                    date: d,
                    amount: amt,
                    source: 'repayRecord',
                    targetScope: 'specific',
                    targetLoanId: ls.loanId,
                    repayId: String(r.id),
                    title: (r.title && String(r.title).trim()) ? String(r.title).trim() : '',
                    fromSys04Actual: !!r.fromSys04Actual,
                    writeToSys04: true,
                    prioritySort: 1
                });
            });
        });

        // (b) 模式 A：由質押系統統一排程並同步至流水帳（依同月實績自動沖銷，絕不重複記帳或重複扣本金）
        const remainingActualCredit = Object.assign({}, actualByMonth);
        const offsetRepayPlanNotes = [];
        if (cfg.repaySourceMode === 'sys09_plan') {
            (cfg.repayPlans || []).forEach(plan => {
                if (!plan || !plan.enabled || plan.amount <= 0 || !parseIsoDate(plan.startDate)) return;
                const stepMonths = freqToMonths(plan.frequency);
                const endBound = (plan.endDate && parseIsoDate(plan.endDate) && plan.endDate < globalMaxDate)
                    ? plan.endDate
                    : globalMaxDate;
                const planTitle = plan.title || `${freqLabel(plan.frequency)}定期還本`;
                let seq = 0;
                let guard = 0;
                while (guard < 1200) {
                    const d = addMonthsIso(plan.startDate, seq * stepMonths);
                    if (!d || d > endBound) break;
                    seq++;
                    guard++;
                    const ym = d.slice(0, 7);
                    const planAmt = Math.round(Number(plan.amount) || 0);
                    const availCredit = Math.max(0, Number(remainingActualCredit[ym]) || 0);
                    const offsetAmt = Math.min(planAmt, availCredit);
                    const effectivePlanAmt = Math.max(0, planAmt - offsetAmt);
                    if (offsetAmt > 0) {
                        remainingActualCredit[ym] = Math.max(0, availCredit - offsetAmt);
                        offsetRepayPlanNotes.push({
                            planId: plan.id,
                            planTitle,
                            ym,
                            date: d,
                            originalAmount: planAmt,
                            offsetAmount: offsetAmt,
                            effectiveAmount: effectivePlanAmt
                        });
                    }
                    if (effectivePlanAmt <= 0) {
                        // 該期已由同月實績全額沖銷，不產生預估還本候選，也不重複扣減本金
                        continue;
                    }
                    repayEvents.push({
                        date: d,
                        amount: effectivePlanAmt,
                        originalPlanAmount: planAmt,
                        offsetAmount: offsetAmt,
                        source: 'repayPlan',
                        planId: plan.id,
                        seq,
                        title: planTitle,
                        targetScope: plan.targetScope,
                        targetLoanId: plan.targetLoanId,
                        allocationOrder: plan.allocationOrder,
                        writeToSys04: true,
                        prioritySort: 2
                    });
                }
            });
        }

        // (c) 模式 B：保留在流水帳手動排還本（僅讀取 SYS_04 未來未結還本納入扣本金，絕不反向寫回）
        if (cfg.repaySourceMode === 'sys04_manual' && sys04) {
            const bucket = resolveSys04TargetBucket(sys04);
            Object.keys(bucket.detailsData || {}).forEach(key => {
                const m = key.match(/^Y(\d+)_M(\d+)_Cat13$/);
                if (!m) return;
                const mk = `Y${m[1]}_M${m[2]}`;
                if (bucket.closedMonths && bucket.closedMonths[mk]) return;
                const arr = bucket.detailsData[key];
                if (!Array.isArray(arr)) return;
                arr.forEach(it => {
                    if (!it) return;
                    if (it.sourceRef && String(it.sourceRef).startsWith('SYS_09:')) return;
                    const amt = Math.round(Math.max(0, Number(it.amount) || 0));
                    const d = it.date ? String(it.date).trim() : '';
                    if (amt <= 0 || !parseIsoDate(d)) return;
                    if (d < today) return;
                    repayEvents.push({
                        date: d,
                        amount: amt,
                        source: 'sys04Cat13',
                        title: it.item || '流水帳還本排程',
                        targetScope: 'priority',
                        targetLoanId: '',
                        allocationOrder: cfg.sys04Cat13AllocationOrder || 'maintenance_asc',
                        writeToSys04: false,
                        prioritySort: 3
                    });
                });
            });
        }

        // 3. 建立時間軸事件並動態滾算
        const timeline = [];
        repayEvents.forEach((ev, idx) => {
            timeline.push({ kind: 'repay', date: ev.date, sortOrder: 10 + (ev.prioritySort || 0), seq: idx, ev });
        });
        loanStates.forEach(ls => {
            // 若第 1 列（idx=0）本身就已明確填有實繳利息（例如既有老合約從 1-2期 起記），納入實績紀錄
            const p0 = ls.periods[0];
            if (p0 && p0.isActual && p0.rawRow && Number(p0.rawRow.actualInterest) > 0) {
                ls.periodResults.set(1, {
                    period: 1,
                    idx: 0,
                    cycleNum: 0,
                    phaseInfo: p0.phaseInfo,
                    estDate: p0.estDate,
                    actualDate: p0.actualDate,
                    effectiveDate: p0.effectiveDate,
                    prevDate: p0.effectiveDate,
                    days: 180,
                    startBalance: ls.initPrincipal,
                    endBalance: ls.initPrincipal,
                    periodRepaid: 0,
                    estInterest: Math.round(Number(p0.rawRow.actualInterest)),
                    finalAmount: Math.round(Number(p0.rawRow.actualInterest)),
                    isActual: true,
                    stoppedAtZero: false,
                    rawRow: p0.rawRow
                });
            }
            for (let i = 1; i < ls.periods.length; i++) {
                const per = ls.periods[i];
                timeline.push({ kind: 'period', date: per.effectiveDate, sortOrder: 50, seq: i, ls, per, prevPer: ls.periods[i - 1] });
            }
        });
        timeline.sort((a, b) => {
            if (a.date !== b.date) return a.date.localeCompare(b.date);
            if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
            return a.seq - b.seq;
        });

        const accCursorByLoan = new Map();
        loanStates.forEach(ls => {
            accCursorByLoan.set(ls.loanId, {
                lastDate: ls.startDate,
                accruedExact: 0,
                periodStartBalance: ls.balance,
                periodRepaidTotal: 0
            });
        });

        const accrueLoanUpTo = (ls, toDate) => {
            const cur = accCursorByLoan.get(ls.loanId);
            if (!cur || toDate <= cur.lastDate) return;
            const days = Math.max(0, diffDays(cur.lastDate, toDate));
            if (days > 0 && ls.balance > 0 && ls.rate > 0) {
                cur.accruedExact += ls.balance * (ls.rate / 100) * (days / dayBasis);
            }
            cur.lastDate = toDate;
        };

        const getDynamicMaintRatio = (ls) => {
            if (!ls || ls.balance <= 0) return Infinity;
            if (!ls.collateralVal || ls.collateralVal <= 0) return Infinity;
            return (ls.collateralVal / ls.balance) * 100;
        };

        const sortLoansByOrder = (activeLoans, orderMode) => {
            const list = [...activeLoans];
            if (orderMode === 'maintenance_asc') {
                // 即時依「當前擔保品總市值 ÷ 動態剩餘本金 × 100%」由低到高排序（優先救維持率最低合約）
                list.sort((a, b) => {
                    const ra = getDynamicMaintRatio(a);
                    const rb = getDynamicMaintRatio(b);
                    if (Math.abs(ra - rb) > 1e-6) return ra - rb;
                    return (b.rate - a.rate) || (a.orderIdx - b.orderIdx);
                });
            } else if (orderMode === 'contract_order') {
                list.sort((a, b) => a.orderIdx - b.orderIdx);
            } else if (orderMode === 'balance_asc') {
                list.sort((a, b) => (a.balance - b.balance) || (b.rate - a.rate) || (a.orderIdx - b.orderIdx));
            } else {
                list.sort((a, b) => (b.rate - a.rate) || (a.orderIdx - b.orderIdx));
            }
            return list;
        };

        const appliedPlanRepaysMap = new Map();

        timeline.forEach(item => {
            if (item.kind === 'repay') {
                const ev = item.ev;
                let targets = [];
                if (ev.targetScope === 'specific') {
                    const ls = loanById.get(String(ev.targetLoanId));
                    if (ls && ls.balance > 0 && ev.date >= ls.startDate) {
                        targets = [ls];
                    }
                } else {
                    const eligible = loanStates.filter(ls => ls.balance > 0 && ev.date >= ls.startDate);
                    targets = sortLoansByOrder(eligible, ev.allocationOrder || 'maintenance_asc');
                }
                let remaining = ev.amount;
                targets.forEach(ls => {
                    if (remaining <= 0 || ls.balance <= 0) return;
                    accrueLoanUpTo(ls, ev.date);
                    const applied = Math.min(ls.balance, remaining);
                    if (applied > 0) {
                        ls.balance = Math.max(0, Math.round(ls.balance - applied));
                        remaining -= applied;
                        const cur = accCursorByLoan.get(ls.loanId);
                        if (cur) cur.periodRepaidTotal += applied;
                        ls.appliedRepays.push({
                            date: ev.date,
                            amount: applied,
                            source: ev.source,
                            planId: ev.planId || '',
                            repayId: ev.source === 'repayRecord' ? ev.repayId : `plan_${ev.planId}_${ev.seq}`,
                            title: ev.title,
                            writeToSys04: !!ev.writeToSys04
                        });
                        if (ev.source === 'repayPlan' && ev.writeToSys04) {
                            const ym = ev.date.slice(0, 7);
                            const aggKey = `${ev.planId}:${ym}`;
                            if (!appliedPlanRepaysMap.has(aggKey)) {
                                appliedPlanRepaysMap.set(aggKey, {
                                    planId: ev.planId,
                                    ym,
                                    date: ev.date,
                                    amount: 0,
                                    originalPlanAmount: Number(ev.originalPlanAmount) || 0,
                                    offsetAmount: Number(ev.offsetAmount) || 0,
                                    title: ev.title || '定期定額還本',
                                    loanTitles: [],
                                    loanAllocations: []
                                });
                            }
                            const rec = appliedPlanRepaysMap.get(aggKey);
                            rec.amount += applied;
                            if (!rec.loanTitles.includes(ls.title)) rec.loanTitles.push(ls.title);
                            rec.loanAllocations.push({ loanId: ls.loanId, title: ls.title, amount: applied });
                        }
                    }
                });
            } else if (item.kind === 'period') {
                const { ls, per, prevPer } = item;
                const cur = accCursorByLoan.get(ls.loanId);
                accrueLoanUpTo(ls, per.effectiveDate);

                const daysTotal = Math.max(1, diffDays(prevPer.effectiveDate, per.effectiveDate));
                const cycleNumCur = Math.max(1, per.period - 1);
                const grossEstInterest = Math.round(cur.accruedExact);
                const periodPrepaidTotal = Array.isArray(ls.interestPrepayments)
                    ? ls.interestPrepayments.reduce((sum, ip) => {
                        if (!ip || ip.amount <= 0) return sum;
                        const matchByCycle = ip.cycleNum !== null ? (ip.cycleNum === cycleNumCur) : (ip.date > prevPer.effectiveDate && ip.date <= per.effectiveDate);
                        return matchByCycle ? (sum + ip.amount) : sum;
                    }, 0)
                    : 0;
                const estInterest = Math.max(0, grossEstInterest - periodPrepaidTotal);
                const startBal = cur.periodStartBalance;
                const endBal = ls.balance;

                const explicitActualInt = (per.rawRow && per.rawRow.actualInterest !== '' && per.rawRow.actualInterest !== null && per.rawRow.actualInterest !== undefined && Number(per.rawRow.actualInterest) > 0)
                    ? Math.round(Number(per.rawRow.actualInterest))
                    : 0;
                const explicitBal = getExplicitPositiveBalance(per.rawRow, per.idx);

                const stoppedAtZero = (!per.isActual && startBal <= 0 && endBal <= 0 && grossEstInterest <= 0);
                const finalAmount = (per.isActual && explicitActualInt > 0) ? explicitActualInt : estInterest;

                ls.periodResults.set(per.period, {
                    period: per.period,
                    idx: per.idx,
                    cycleNum: cycleNumCur,
                    phaseInfo: per.phaseInfo,
                    estDate: per.estDate,
                    actualDate: per.actualDate,
                    effectiveDate: per.effectiveDate,
                    prevDate: prevPer.effectiveDate,
                    days: daysTotal,
                    startBalance: startBal,
                    endBalance: explicitBal !== null ? explicitBal : endBal,
                    periodRepaid: cur.periodRepaidTotal,
                    grossEstInterest,
                    periodPrepaidTotal,
                    estInterest,
                    finalAmount,
                    isActual: per.isActual,
                    stoppedAtZero,
                    rawRow: per.rawRow
                });

                if (per.isActual && explicitBal !== null) {
                    ls.balance = explicitBal;
                }
                cur.lastDate = per.effectiveDate;
                cur.accruedExact = 0;
                cur.periodStartBalance = ls.balance;
                cur.periodRepaidTotal = 0;
            }
        });

        return {
            loanStates,
            loanById,
            appliedPlanRepays: Array.from(appliedPlanRepaysMap.values()),
            actualByMonth,
            offsetRepayPlanNotes,
            payoffSummary,
            dayBasis,
            sys04StartYear,
            maxSys04Date
        };
    }

    // ==================== 候選事件產生器 ====================
    function buildCandidatesFromProjection(stateObj, projection) {
        const cfg = ensureSyncConfig(stateObj);
        const candidates = [];
        const today = todayIso();

        projection.loanStates.forEach(ls => {
            const { loanId, title, syncDrawdownToSys04, drawdownDate, drawdownAmount } = ls;

            // 1. 借款入帳 (Cat12) — 僅當總開關未關閉、該合約明確勾選 syncDrawdownToSys04 且指定有效 drawdownDate 時才產生，絕不誤用第 1 列繳息日
            if (cfg.syncDrawdown !== false && syncDrawdownToSys04 === true && parseIsoDate(drawdownDate) && drawdownAmount > 0) {
                candidates.push({
                    kind: 'drawdown',
                    loanId,
                    loanTitle: title,
                    catIdx: CAT_PLE_BORROW,
                    catName: '質押借款入帳',
                    sourceRef: `SYS_09:${loanId}:drawdown`,
                    date: drawdownDate,
                    amount: Math.round(drawdownAmount),
                    item: `【質押撥款】${title}`,
                    category: '借貸還款',
                    syncStatus: drawdownDate <= today ? 'actual' : 'forecast',
                    estimatedDate: drawdownDate,
                    estimatedAmount: Math.round(drawdownAmount),
                    lockOnWrite: false
                });
            }

            // 2. 單筆實際還款 (Cat13) — 統一標記為綠色 SYS_09 實績與「質押本金還款」分類，後續於 SYS_09 或 SYS_04 修改/刪除可雙向同步更新
            if (cfg.syncRepay && Array.isArray(ls.appliedRepays)) {
                ls.appliedRepays.forEach(rep => {
                    if (!rep.writeToSys04 || rep.source !== 'repayRecord' || rep.amount <= 0 || !parseIsoDate(rep.date)) return;
                    const noteSuffix = rep.title ? ` · ${rep.title}` : '';
                    candidates.push({
                        kind: 'repay',
                        loanId,
                        loanTitle: title,
                        catIdx: CAT_PLE_REPAY,
                        catName: '質押本金還款',
                        sourceRef: `SYS_09:${loanId}:repay:${rep.repayId}`,
                        date: rep.date,
                        amount: Math.round(rep.amount),
                        item: `【質押還本】${title}${noteSuffix}`,
                        category: '質押本金還款',
                        syncStatus: 'actual',
                        plannedLoanId: loanId,
                        estimatedDate: rep.date,
                        estimatedAmount: Math.round(rep.amount),
                        lockOnWrite: false
                    });
                });
            }

            // 3. 質押利息還款 (Cat11) — 統一格式：【質押利息】<合約名稱> · <round>-<phase>期 <展延|換約> (預估|實績)
            if (cfg.syncInterest && ls.rate > 0) {
                ls.periodResults.forEach(pr => {
                    if (pr.stoppedAtZero || pr.finalAmount <= 0) return;
                    if (!pr.isActual && !cfg.autoForecast180Enabled) return;

                    const origEstDate = (pr.rawRow && pr.rawRow.origEstimatedDate) ? pr.rawRow.origEstimatedDate : pr.estDate;
                    const origEstAmt = (pr.rawRow && Number(pr.rawRow.origEstimatedAmount) > 0)
                        ? Math.round(Number(pr.rawRow.origEstimatedAmount))
                        : pr.estInterest;
                    const phaseLbl = (pr.phaseInfo && pr.phaseInfo.label) ? pr.phaseInfo.label : `第${pr.cycleNum}期 展延`;
                    const prepaidTag = (!pr.isActual && pr.periodPrepaidTotal > 0) ? `已扣預繳 ${fmtMoney(pr.periodPrepaidTotal)}・` : '';

                    candidates.push({
                        kind: 'interest',
                        loanId,
                        loanTitle: title,
                        period: pr.period,
                        cycleNum: pr.cycleNum,
                        phaseLabel: phaseLbl,
                        catIdx: CAT_PLE_INTEREST,
                        catName: '質押利息還款',
                        sourceRef: `SYS_09:${loanId}:interest:cycle_${pr.cycleNum}`,
                        date: pr.effectiveDate,
                        amount: pr.finalAmount,
                        item: `【質押利息】${title} · ${phaseLbl} (${prepaidTag}${pr.isActual ? '實績' : '預估'})`,
                        category: '質押利息還款',
                        syncStatus: pr.isActual ? 'actual' : 'forecast',
                        estimatedDate: origEstDate,
                        estimatedAmount: origEstAmt,
                        lockOnWrite: false
                    });
                });
            }

            // 3b. 期中預繳／部分繳息實績 (Cat11) — 追蹤碼 SYS_09:<loanId>:interestPrepay:<prepayId>
            if (cfg.syncInterest && Array.isArray(ls.interestPrepayments)) {
                ls.interestPrepayments.forEach(ip => {
                    if (!ip || !ip.id || ip.amount <= 0 || !parseIsoDate(ip.date)) return;
                    const cNum = ip.cycleNum || 1;
                    const phaseLbl = getCyclePhaseInfo(ls.pledge, cNum).label;
                    const noteSuffix = ip.note ? ` · ${ip.note}` : ' · 期中預繳利息';
                    candidates.push({
                        kind: 'interestPrepay',
                        loanId,
                        loanTitle: title,
                        cycleNum: cNum,
                        prepayId: ip.id,
                        phaseLabel: phaseLbl,
                        catIdx: CAT_PLE_INTEREST,
                        catName: '質押利息還款',
                        sourceRef: `SYS_09:${loanId}:interestPrepay:${ip.id}`,
                        date: ip.date,
                        amount: Math.round(ip.amount),
                        item: `【質押預繳息】${title} · ${phaseLbl}${noteSuffix}`,
                        category: '質押利息還款',
                        syncStatus: 'actual',
                        estimatedDate: ip.date,
                        estimatedAmount: Math.round(ip.amount),
                        lockOnWrite: false
                    });
                });
            }
        });

        // 4. 定期本金還款排程 (Cat13) — 僅模式 A 寫入，追蹤碼格式 SYS_09:repayPlan:<planId>:<YYYY-MM>
        if (cfg.syncRepay && cfg.repaySourceMode === 'sys09_plan' && Array.isArray(projection.appliedPlanRepays)) {
            projection.appliedPlanRepays.forEach(pr => {
                if (!pr || pr.amount <= 0 || !parseIsoDate(pr.date)) return;
                const loanDesc = (pr.loanTitles && pr.loanTitles.length > 0) ? ` · ${pr.loanTitles.join('＋')}` : '';
                const partialTag = (Number(pr.offsetAmount) > 0) ? ` · 同月實績已沖銷${fmtMoney(pr.offsetAmount)}剩餘差額` : '';
                const primaryLoanId = (Array.isArray(pr.loanAllocations) && pr.loanAllocations[0]) ? String(pr.loanAllocations[0].loanId) : '';
                candidates.push({
                    kind: 'repayPlan',
                    loanId: primaryLoanId,
                    plannedLoanId: primaryLoanId,
                    loanTitle: (pr.loanTitles || []).join('＋'),
                    catIdx: CAT_PLE_REPAY,
                    catName: '質押本金還款',
                    sourceRef: `SYS_09:repayPlan:${pr.planId}:${pr.ym}`,
                    date: pr.date,
                    amount: Math.round(pr.amount),
                    item: `【質押還本】${pr.title}${loanDesc}${partialTag} (預估)`,
                    category: '質押本金還款',
                    syncStatus: 'forecast',
                    estimatedDate: pr.date,
                    estimatedAmount: Math.round(pr.amount),
                    lockOnWrite: false
                });
            });
        }

        return candidates;
    }

    // ==================== 差異規劃引擎 ====================
    function indexExistingSys09Entries(detailsData) {
        const byRef = new Map();
        if (!detailsData || typeof detailsData !== 'object') return byRef;
        Object.keys(detailsData).forEach(key => {
            const arr = detailsData[key];
            if (!Array.isArray(arr)) return;
            const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
            const yIdx = m ? parseInt(m[1], 10) : 0;
            const mIdx = m ? parseInt(m[2], 10) : 0;
            const catIdx = m ? parseInt(m[3], 10) : -1;
            arr.forEach((entry, idx) => {
                if (entry && entry.sourceRef && String(entry.sourceRef).startsWith('SYS_09:')) {
                    const ref = String(entry.sourceRef);
                    if (!byRef.has(ref)) byRef.set(ref, []);
                    byRef.get(ref).push({ key, idx, entry, yIdx, mIdx, catIdx });
                }
            });
        });
        return byRef;
    }

    function getManualEntriesInCell(detailsData, cellKey) {
        const arr = (detailsData && Array.isArray(detailsData[cellKey])) ? detailsData[cellKey] : [];
        return arr.filter(it => it && !it.sourceRef);
    }

    function planSync(stateObj, sys04, options = {}) {
        const cfg = ensureSyncConfig(stateObj);
        const bucket = resolveSys04TargetBucket(sys04);
        const sys04StartYear = parseInt(sys04.startYear, 10) || new Date().getFullYear();
        const effectiveStart = getEffectiveStartDate(cfg);
        const forceSettleRef = options.forceSettleRef || null;
        const protectClosed = cfg.skipClosedMonths !== false;

        const projection = computeAllContractsProjection(stateObj, sys04);
        const candidates = buildCandidatesFromProjection(stateObj, projection);
        const existingMap = indexExistingSys09Entries(bucket.detailsData);
        const activeRefSet = new Set(candidates.map(c => c.sourceRef));
        const activeLoanIds = new Set((stateObj.pledges || []).map(p => String(p.id)));

        const toAdd = [];
        const toUpdate = [];
        const toRemoveOrphan = [];
        const conflictCellsMap = new Map();
        const skipped = {
            beforeStart: 0,
            lockedOrActual: 0,
            closedMonth: 0,
            outOfRange: 0,
            unchanged: 0
        };

        const checkConflictForCell = (coord, cand) => {
            const manuals = getManualEntriesInCell(bucket.detailsData, coord.key);
            if (manuals.length === 0) return false;
            if (!conflictCellsMap.has(coord.key)) {
                const manualAmount = manuals.reduce((s, it) => s + Math.abs(Math.round(Number(it.amount) || 0)), 0);
                conflictCellsMap.set(coord.key, {
                    key: coord.key,
                    billingMonth: coord.billingMonth,
                    catIdx: cand.catIdx,
                    catName: cand.catName,
                    manualCount: manuals.length,
                    manualAmount,
                    sampleItem: manuals[0] ? (manuals[0].item || '手動紀錄') : ''
                });
            }
            return true;
        };

        candidates.forEach(cand => {
            const coord = dateToSys04CellKey(cand.date, sys04StartYear, cand.catIdx);
            if (!coord) {
                skipped.outOfRange++;
                return;
            }
            const existingList = existingMap.get(cand.sourceRef) || [];
            const primaryExisting = existingList[0] || null;
            const isForcedSettle = !!(forceSettleRef && cand.sourceRef === forceSettleRef);

            if (primaryExisting) {
                const exEntry = primaryExisting.entry;
                const isBidirectionalRecord = (cand.kind === 'repay' || cand.kind === 'interest');
                if (!isForcedSettle && (exEntry.manualLocked === true || (!isBidirectionalRecord && exEntry.syncStatus === 'actual'))) {
                    skipped.lockedOrActual++;
                    return;
                }
                const oldMonthKey = `Y${primaryExisting.yIdx}_M${primaryExisting.mIdx}`;
                if (protectClosed && (bucket.closedMonths[oldMonthKey] || bucket.closedMonths[coord.monthKey])) {
                    skipped.closedMonth++;
                    return;
                }
                const nextEntry = {
                    date: cand.date,
                    billingMonth: coord.billingMonth,
                    category: cand.catIdx === CAT_PLE_REPAY
                        ? '質押本金還款'
                        : (cand.catIdx === CAT_PLE_INTEREST ? '質押利息還款' : (exEntry.category || cand.category)),
                    item: cand.item,
                    amount: cand.amount,
                    sourceRef: cand.sourceRef,
                    syncStatus: cand.syncStatus,
                    manualLocked: cand.lockOnWrite ? true : false,
                    estimatedDate: exEntry.estimatedDate || cand.estimatedDate,
                    estimatedAmount: Number(exEntry.estimatedAmount) > 0 ? Math.round(Number(exEntry.estimatedAmount)) : cand.estimatedAmount
                };
                if (cand.plannedLoanId) nextEntry.plannedLoanId = cand.plannedLoanId;
                if (exEntry.paymentMethod) {
                    nextEntry.paymentMethod = exEntry.paymentMethod;
                    if (exEntry.cardId) nextEntry.cardId = exEntry.cardId;
                    if (exEntry.cardName) nextEntry.cardName = exEntry.cardName;
                    if (exEntry.bankId) nextEntry.bankId = exEntry.bankId;
                    if (exEntry.bankName) nextEntry.bankName = exEntry.bankName;
                }
                const moved = primaryExisting.key !== coord.key;
                const changed = moved
                    || exEntry.date !== nextEntry.date
                    || exEntry.billingMonth !== nextEntry.billingMonth
                    || (exEntry.category || '') !== (nextEntry.category || '')
                    || Math.round(Number(exEntry.amount) || 0) !== nextEntry.amount
                    || exEntry.item !== nextEntry.item
                    || (exEntry.syncStatus || 'forecast') !== nextEntry.syncStatus
                    || !!exEntry.manualLocked !== !!nextEntry.manualLocked
                    || existingList.length > 1;

                if (!changed) {
                    skipped.unchanged++;
                    return;
                }
                const hasManualConflict = checkConflictForCell(coord, cand);
                toUpdate.push({
                    candidate: cand,
                    fromKey: primaryExisting.key,
                    fromDate: exEntry.date || '',
                    fromAmount: Math.round(Number(exEntry.amount) || 0),
                    toKey: coord.key,
                    moved,
                    hasManualConflict,
                    nextEntry,
                    allExistingLocations: existingList
                });
                return;
            }

            if (effectiveStart && cand.date < effectiveStart && !isForcedSettle) {
                skipped.beforeStart++;
                return;
            }
            if (protectClosed && bucket.closedMonths[coord.monthKey]) {
                skipped.closedMonth++;
                return;
            }
            const hasManualConflict = checkConflictForCell(coord, cand);
            const newEntry = {
                date: cand.date,
                billingMonth: coord.billingMonth,
                category: cand.category,
                item: cand.item,
                amount: cand.amount,
                sourceRef: cand.sourceRef,
                syncStatus: cand.syncStatus,
                manualLocked: cand.lockOnWrite ? true : false,
                estimatedDate: cand.estimatedDate,
                estimatedAmount: cand.estimatedAmount
            };
            if (cand.plannedLoanId) newEntry.plannedLoanId = cand.plannedLoanId;
            toAdd.push({
                candidate: cand,
                toKey: coord.key,
                hasManualConflict,
                newEntry
            });
        });

        const offsetYmSet = new Set((projection.offsetRepayPlanNotes || []).filter(n => n.effectiveAmount <= 0).map(n => `${n.planId}:${n.ym}`));

        existingMap.forEach((locs, ref) => {
            if (activeRefSet.has(ref)) return;
            locs.forEach(loc => {
                const e = loc.entry;
                if (!e || e.manualLocked === true) return;
                const mk = `Y${loc.yIdx}_M${loc.mIdx}`;
                if (protectClosed && bucket.closedMonths[mk]) return;
                const parts = ref.split(':');
                const seg1 = parts[1];
                const seg2 = parts[2];

                // 誤寫撥款自動清理：合約關閉 syncDrawdownToSys04 或總開關關閉時，即使 syncStatus === 'actual' 也要自動清除（嚴守已結月與 manualLocked 保護）
                if (seg2 === 'drawdown') {
                    toRemoveOrphan.push({
                        sourceRef: ref,
                        fromKey: loc.key,
                        entry: e,
                        allowActualRemove: true,
                        reason: '移除已關閉之撥款同步'
                    });
                    return;
                }
                if (seg2 === 'interestPrepay') {
                    toRemoveOrphan.push({
                        sourceRef: ref,
                        fromKey: loc.key,
                        entry: e,
                        allowActualRemove: true,
                        reason: '移除已刪除之期中預繳息實績'
                    });
                    return;
                }

                // 單筆還款於 SYS_09 被刪除或遷移：只要未結月且未手動鎖定，同步移除舊實績紀錄
                if (seg2 === 'repay' && cfg.syncRepay) {
                    toRemoveOrphan.push({
                        sourceRef: ref,
                        fromKey: loc.key,
                        entry: e,
                        allowActualRemove: true,
                        reason: String(parts[3] || '').startsWith('plan_') ? '清理已歸零定期預估' : '清理已刪除之單筆還款'
                    });
                    return;
                }

                if (e.syncStatus === 'actual') return;
                if (seg1 === 'repayPlan' && cfg.syncRepay) {
                    const isOffsetByActual = offsetYmSet.has(`${seg2}:${parts[3] || ''}`);
                    toRemoveOrphan.push({
                        sourceRef: ref,
                        fromKey: loc.key,
                        entry: e,
                        reason: isOffsetByActual ? '已由同月實績沖銷' : '清理歸零預估'
                    });
                    return;
                }
                if (!activeLoanIds.has(seg1)) return;
                if (seg2 === 'interest' && cfg.syncInterest) {
                    toRemoveOrphan.push({ sourceRef: ref, fromKey: loc.key, entry: e });
                }
            });
        });

        const conflicts = Array.from(conflictCellsMap.values()).sort((a, b) => a.billingMonth.localeCompare(b.billingMonth));

        return {
            ledgerId: bucket.ledgerId,
            effectiveStart,
            protectClosed,
            projection,
            toAdd,
            toUpdate,
            toRemoveOrphan,
            conflicts,
            skipped,
            totalSkipped: skipped.beforeStart + skipped.lockedOrActual + skipped.closedMonth + skipped.outOfRange + skipped.unchanged
        };
    }

    function applySyncPlan(plan, sys04, conflictStrategyOverride = null) {
        const bucket = resolveSys04TargetBucket(sys04);
        const details = bucket.detailsData;
        const strategy = ['overwrite', 'skip', 'append'].includes(conflictStrategyOverride)
            ? conflictStrategyOverride
            : 'append';

        const conflictByKey = new Map((plan.conflicts || []).map(c => [c.key, c]));
        const purgedManualKeys = new Set();
        const skippedConflictMonthsSet = new Set();

        const removeByRef = (ref, allowLocked, allowActual = false) => {
            Object.keys(details).forEach(k => {
                const arr = details[k];
                if (!Array.isArray(arr)) return;
                const next = arr.filter(it => {
                    if (!it || String(it.sourceRef) !== ref) return true;
                    if (!allowLocked && it.manualLocked === true) return true;
                    if (!allowLocked && !allowActual && it.syncStatus === 'actual') return true;
                    return false;
                });
                if (next.length === 0) delete details[k];
                else if (next.length !== arr.length) details[k] = next;
            });
        };

        const handleManualConflictBeforeWrite = (toKey) => {
            if (!conflictByKey.has(toKey)) return true;
            if (strategy === 'skip') {
                const info = conflictByKey.get(toKey);
                if (info && info.billingMonth) skippedConflictMonthsSet.add(info.billingMonth);
                return false;
            }
            if (strategy === 'overwrite' && !purgedManualKeys.has(toKey)) {
                purgedManualKeys.add(toKey);
                const arr = details[toKey];
                if (Array.isArray(arr)) {
                    const kept = arr.filter(it => !!(it && it.sourceRef));
                    if (kept.length === 0) delete details[toKey];
                    else details[toKey] = kept;
                }
            }
            return true;
        };

        let added = 0;
        let updated = 0;
        let removed = 0;
        let skippedConflict = 0;

        plan.toRemoveOrphan.forEach(item => {
            removeByRef(item.sourceRef, false, !!item.allowActualRemove);
            removed++;
        });

        plan.toUpdate.forEach(item => {
            if (!handleManualConflictBeforeWrite(item.toKey)) {
                skippedConflict++;
                return;
            }
            removeByRef(item.nextEntry.sourceRef, true);
            if (!Array.isArray(details[item.toKey])) details[item.toKey] = [];
            details[item.toKey].push(item.nextEntry);
            updated++;
        });

        plan.toAdd.forEach(item => {
            if (!handleManualConflictBeforeWrite(item.toKey)) {
                skippedConflict++;
                return;
            }
            if (!Array.isArray(details[item.toKey])) details[item.toKey] = [];
            const dup = details[item.toKey].some(it => it && String(it.sourceRef) === item.newEntry.sourceRef);
            if (!dup) {
                details[item.toKey].push(item.newEntry);
                added++;
            }
        });

        return {
            added,
            updated,
            removed,
            skippedConflict,
            skippedConflictMonths: Array.from(skippedConflictMonthsSet).sort(),
            conflictStrategyUsed: strategy,
            skipped: plan.skipped
        };
    }

    async function purgeUnlockedForecastsFromSys04() {
        const sys04 = await loadSys04Payload();
        const bucket = resolveSys04TargetBucket(sys04);
        const details = bucket.detailsData;
        let removed = 0;
        let keptProtected = 0;

        Object.keys(details).forEach(key => {
            const arr = details[key];
            if (!Array.isArray(arr)) return;
            const m = key.match(/^Y(\d+)_M(\d+)_/);
            const monthKey = m ? `Y${m[1]}_M${m[2]}` : '';
            const isClosed = !!(monthKey && bucket.closedMonths[monthKey]);

            const kept = [];
            arr.forEach(it => {
                if (it && it.sourceRef && String(it.sourceRef).startsWith('SYS_09:')) {
                    if (!isClosed && (it.syncStatus || 'forecast') === 'forecast' && it.manualLocked !== true) {
                        removed++;
                        return;
                    }
                    keptProtected++;
                }
                kept.push(it);
            });
            if (kept.length === 0) delete details[key];
            else details[key] = kept;
        });

        if (removed > 0) {
            await saveSys04Payload(sys04);
        }
        return { removed, keptProtected };
    }

    function getContractSchedulePreview(pledgeId, stateOverride = null) {
        const st = stateOverride || getState();
        if (!st) return null;
        try {
            const s04 = loadSys04PayloadSyncCached();
            const proj = computeAllContractsProjection(st, s04);
            const ls = proj.loanById.get(String(pledgeId));
            return ls ? ls.periodResults : null;
        } catch (e) {
            return null;
        }
    }

    // ==================== 主流程入口（防重入鎖＋無靜默略過） ====================
    let _hostHooks = null;
    let _autoSyncTimer = null;
    let _isSyncRunning = false;
    let _suppressAutoSyncCount = 0;
    let _advancedExpanded = false; // 進階設定預設收合

    function getState() {
        return (_hostHooks && typeof _hostHooks.getState === 'function') ? _hostHooks.getState() : null;
    }

    function notifyToast(msg, type = 'info') {
        if (_hostHooks && typeof _hostHooks.showToast === 'function') {
            _hostHooks.showToast(msg, type);
        }
    }

    async function persistSys09State(immediate = true, opts = {}) {
        if (!_hostHooks || typeof _hostHooks.saveState !== 'function') return;
        const skipAuto = opts.skipAutoSync !== false;
        if (skipAuto) _suppressAutoSyncCount++;
        try {
            await _hostHooks.saveState(immediate);
        } finally {
            if (skipAuto) {
                setTimeout(() => {
                    _suppressAutoSyncCount = Math.max(0, _suppressAutoSyncCount - 1);
                }, 0);
            }
        }
    }

    function rerenderSys09UI() {
        if (_hostHooks && typeof _hostHooks.rerender === 'function') {
            _hostHooks.rerender();
        }
        renderSyncPanel();
    }

    function rerenderActiveScheduleOnly() {
        if (_hostHooks && typeof _hostHooks.rerenderActiveSchedule === 'function') {
            _hostHooks.rerenderActiveSchedule();
        }
    }

    function updateSyncPanelStatusOnly() {
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        const lastEl = document.getElementById('s09LastSyncStatusLine');
        if (lastEl) {
            lastEl.innerHTML = `最近同步：${cfg.lastSyncAt ? `${escHtml(cfg.lastSyncAt)}（${escHtml(cfg.lastSyncSummary)}）` : '尚未執行同步'}`;
        }
        const skipBanner = document.getElementById('s09SkippedConflictBanner');
        if (skipBanner) {
            if (cfg.skippedConflictCount > 0) {
                const sample = (cfg.skippedConflictMonths || []).slice(0, 4).join('、');
                const more = (cfg.skippedConflictMonths || []).length > 4 ? '…' : '';
                skipBanner.style.display = 'flex';
                const txtEl = document.getElementById('s09SkippedConflictText');
                if (txtEl) {
                    txtEl.textContent = `⚠ 偵測到 ${cfg.skippedConflictCount} 個月份已有舊手動紀錄被略過${sample ? `（${sample}${more}）` : ''}`;
                }
            } else {
                skipBanner.style.display = 'none';
            }
        }
    }

    async function runSyncNow(options = {}) {
        if (_isSyncRunning && options.isBackgroundAuto) return null;
        const st = getState();
        if (!st) return null;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncToSys04Enabled && !options.ignoreDisabled) {
            if (!options.silent) notifyToast('請先開啟「開啟同步至現金流流水帳」', 'info');
            return null;
        }
        _isSyncRunning = true;
        try {
            const sys04 = await loadSys04Payload();
            const plan = planSync(st, sys04, options);

            const isBgAuto = !!options.isBackgroundAuto;
            const hasUnresolvedConflict = plan.conflicts.length > 0 && cfg.conflictStrategy === 'ask' && !options.conflictStrategy;

            if (isBgAuto && hasUnresolvedConflict) {
                return await commitSyncPlan(plan, sys04, {
                    ...options,
                    conflictStrategy: 'skip',
                    preservePanelDom: true
                });
            }

            const shouldPreview = !isBgAuto && (
                (options.forcePreview === true)
                || hasUnresolvedConflict
                || (options.skipPreview !== true && cfg.syncMode === 'preview')
            );

            if (shouldPreview) {
                openPreviewModal(plan, sys04, options);
                return { previewing: true, plan };
            }
            const resolvedStrategy = options.conflictStrategy || (cfg.conflictStrategy !== 'ask' ? cfg.conflictStrategy : 'append');
            return await commitSyncPlan(plan, sys04, {
                ...options,
                conflictStrategy: resolvedStrategy,
                preservePanelDom: isBgAuto
            });
        } finally {
            _isSyncRunning = false;
        }
    }

    async function commitSyncPlan(plan, sys04, options = {}) {
        const st = getState();
        const cfg = ensureSyncConfig(st);
        const strategy = options.conflictStrategy || (cfg.conflictStrategy !== 'ask' ? cfg.conflictStrategy : 'append');
        const res = applySyncPlan(plan, sys04, strategy);
        const hasChanges = (res.added + res.updated + res.removed) > 0;
        if (hasChanges) {
            await saveSys04Payload(sys04);
        }

        // 若因衝突策略為「略過保留」導致部分月份有舊手動紀錄未被寫入，記錄並於狀態列醒目提示
        if (res.skippedConflictMonths.length > 0) {
            cfg.skippedConflictCount = res.skippedConflictMonths.length;
            cfg.skippedConflictMonths = res.skippedConflictMonths;
        } else {
            cfg.skippedConflictCount = 0;
            cfg.skippedConflictMonths = [];
        }

        const now = new Date();
        cfg.lastSyncAt = `${todayIso()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const skipTot = res.skipped.beforeStart + res.skipped.lockedOrActual + res.skipped.closedMonth + res.skippedConflict;
        cfg.lastSyncSummary = `新增 ${res.added}・更新/搬移 ${res.updated}${res.removed ? `・清理 ${res.removed}` : ''}・略過 ${skipTot}`;

        await persistSys09State(true, { skipAutoSync: true });
        if (options.preservePanelDom) {
            updateSyncPanelStatusOnly();
        } else {
            renderSyncPanel();
        }
        if (!options.silent) {
            if (hasChanges) {
                notifyToast(`✅ 同步完成：新增 ${res.added} 筆、更新/搬移 ${res.updated} 筆${res.removed ? `、清理 ${res.removed} 筆` : ''}${res.skippedConflictMonths.length ? `（另有 ${res.skippedConflictMonths.length} 個月份因舊手動紀錄已略過）` : ''}`, 'success');
            } else if (res.skippedConflictMonths.length > 0) {
                notifyToast(`⚠ 偵測到 ${res.skippedConflictMonths.length} 個月份已有舊手動紀錄被略過，可點狀態列「一鍵覆蓋接管」`, 'info');
            } else {
                notifyToast(`ℹ️ 流水帳皆已為最新狀態（略過保護 ${skipTot} 筆，未異動 ${res.skipped.unchanged} 筆）`, 'info');
            }
        }
        return { committed: true, ...res };
    }

    function scheduleAutoSyncIfEnabled() {
        if (_suppressAutoSyncCount > 0 || _isSyncRunning) return;
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncToSys04Enabled || cfg.syncMode !== 'auto') return;
        if (_autoSyncTimer) clearTimeout(_autoSyncTimer);
        _autoSyncTimer = setTimeout(() => {
            _autoSyncTimer = null;
            runSyncNow({ skipPreview: true, silent: true, isBackgroundAuto: true }).catch(() => {});
        }, 450);
    }

    // ==================== 兩階段：登記實繳／提前展延原地搬移轉正 ====================
    async function settleAndRolloverPeriod(pledgeId, periodNum, payload) {
        const st = getState();
        if (!st || !Array.isArray(st.pledges)) return { ok: false, error: '找不到質押資料' };
        const pledge = st.pledges.find(p => String(p.id) === String(pledgeId));
        if (!pledge || !Array.isArray(pledge.schedule)) return { ok: false, error: '找不到指定質押合約' };

        const idx = pledge.schedule.findIndex(r => Number(r.period) === Number(periodNum));
        if (idx < 1) return { ok: false, error: '找不到對應繳息期數（僅第 2 列起為繳息期）' };

        const row = pledge.schedule[idx];
        const actualDate = String(payload.actualDate || '').trim();
        const actualAmount = Math.round(Number(payload.actualAmount) || 0);
        const rolloverNext = payload.rolloverNext !== false;

        if (!parseIsoDate(actualDate)) return { ok: false, error: '請輸入有效的實際發生日期 (YYYY-MM-DD)' };
        if (actualAmount <= 0) return { ok: false, error: '實際扣款金額必須大於 0' };

        const cfg = ensureSyncConfig(st);
        const s04Prev = await loadSys04Payload();
        const prevProj = computeAllContractsProjection(st, s04Prev);
        const prevLs = prevProj.loanById.get(String(pledge.id));
        const prevPr = prevLs ? prevLs.periodResults.get(Number(periodNum)) : null;

        if (!row.origEstimatedDate) row.origEstimatedDate = (prevPr && prevPr.estDate) || row.estDate || actualDate;
        if (!row.origEstimatedAmount) row.origEstimatedAmount = (prevPr && prevPr.estInterest) || actualAmount;

        row.actualDate = actualDate;
        row.actualInterest = actualAmount;
        row.settled = true;
        const phaseLbl = getCyclePhaseInfo(pledge, idx).label;
        if (typeof payload.note === 'string' && payload.note.trim()) {
            row.note = payload.note.trim();
        } else if (!row.note) {
            row.note = rolloverNext ? `${phaseLbl} 已實繳 (${actualDate})` : `${phaseLbl} 已實繳結案 (${actualDate})`;
        }

        if (rolloverNext) {
            delete pledge.closedAtPeriod;
            if (idx >= pledge.schedule.length - 1 && _hostHooks && typeof _hostHooks.extendSchedule === 'function') {
                _hostHooks.extendSchedule(pledge);
            }
            if (_hostHooks && typeof _hostHooks.recalculateScheduleDates === 'function') {
                _hostHooks.recalculateScheduleDates(pledge);
            }
        } else {
            pledge.closedAtPeriod = Number(row.period);
        }

        await persistSys09State(true, { skipAutoSync: true });
        rerenderSys09UI();

        const cycleNum = Math.max(1, Number(row.period) - 1);
        const targetRef = `SYS_09:${pledge.id}:interest:cycle_${cycleNum}`;

        let syncRes = null;
        if (cfg.syncToSys04Enabled) {
            const sys04 = await loadSys04Payload();
            const plan = planSync(st, sys04, { forceSettleRef: targetRef });
            const resolvedStrategy = cfg.conflictStrategy !== 'ask' ? cfg.conflictStrategy : 'append';
            syncRes = await commitSyncPlan(plan, sys04, { silent: true, conflictStrategy: resolvedStrategy });
            const nextRow = rolloverNext ? pledge.schedule[idx + 1] : null;
            const nextDateTxt = nextRow ? nextRow.estDate : '';
            notifyToast(
                `✅ 已登記 ${phaseLbl} 實繳（${actualDate} · ${fmtMoney(actualAmount)}）並原地轉正至流水帳` +
                (rolloverNext && nextDateTxt ? `；下一期預估日已自 ${actualDate} 起算為 ${nextDateTxt}` : '；本合約已標記結案'),
                'success'
            );
        } else {
            notifyToast(`✅ 已登記 ${phaseLbl} 實繳（${actualDate} · ${fmtMoney(actualAmount)}）`, 'success');
        }

        return {
            ok: true,
            sourceRef: targetRef,
            phaseLabel: phaseLbl,
            actualDate,
            actualAmount,
            rolloverNext,
            nextEstDate: (rolloverNext && pledge.schedule[idx + 1]) ? pledge.schedule[idx + 1].estDate : '',
            syncRes
        };
    }

    // ==================== UI：v3.12 白話精簡同步面板（頂部列＋2張白話卡＋折疊進階設定） ====================
    function injectStylesOnce() {
        if (document.getElementById('sys09-sys04-sync-styles')) return;
        const style = document.createElement('style');
        style.id = 'sys09-sys04-sync-styles';
        style.textContent = `
            .s09-sync-panel {
                border: 1.5px solid #d3ccc0;
                border-radius: 10px;
                background: #faf8f5;
                overflow: hidden;
                margin-bottom: 18px;
            }
            .s09-sync-head {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 11px 16px;
                background: linear-gradient(135deg, #2d3e34 0%, #3b5245 100%);
                color: #f8faf8;
            }
            .s09-sync-body {
                padding: 14px 16px;
                display: flex;
                flex-direction: column;
                gap: 11px;
                font-size: 12.5px;
                color: #222e27;
            }
            .s09-sync-cards {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
                gap: 12px;
            }
            .s09-sync-box {
                background: #ffffff;
                border: 1px solid #dfd8cc;
                border-radius: 9px;
                padding: 12px 14px;
                display: flex;
                flex-direction: column;
                gap: 9px;
            }
            .s09-adv-drawer {
                background: #f5f2ec;
                border: 1px solid #dfd8cc;
                border-radius: 9px;
                padding: 12px 14px;
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
                gap: 10px;
                font-size: 12px;
            }
            .s09-sync-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 2px 9px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 700;
            }
            .s09-sync-pill.is-on { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
            .s09-sync-pill.is-off { background: rgba(255,255,255,0.16); color: #e2e8f0; border: 1px solid rgba(255,255,255,0.28); }
            .s09-count-badge {
                display: inline-flex;
                align-items: center;
                padding: 1px 8px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 800;
                background: #eef5f0;
                color: #1f4732;
                border: 1px solid #b7d3c2;
                font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            }
            .s09-switch {
                position: relative;
                display: inline-flex;
                align-items: center;
                gap: 7px;
                cursor: pointer;
                font-weight: 700;
                font-size: 12.5px;
                user-select: none;
            }
            .s09-switch input { width: 16px; height: 16px; accent-color: #c86f28; cursor: pointer; }
            .s09-modal-backdrop {
                position: fixed;
                inset: 0;
                z-index: 9990;
                background: rgba(15, 23, 18, 0.56);
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            .s09-modal-backdrop.hidden { display: none !important; }
            .s09-modal-card {
                width: min(680px, 100%);
                max-height: 86vh;
                overflow-y: auto;
                background: #faf8f5;
                border: 1.5px solid #cfc7ba;
                border-radius: 12px;
                box-shadow: 0 18px 42px rgba(15, 23, 18, 0.28);
                color: #222e27;
            }
            .s09-modal-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 13px 16px;
                background: #2d3e34;
                color: #fff;
                border-bottom: 1px solid #d3ccc0;
            }
            .s09-modal-body { padding: 15px 16px; font-size: 12.5px; }
            .s09-modal-foot {
                padding: 11px 16px;
                background: #f1ede6;
                border-top: 1px solid #dfd8cc;
                display: flex;
                flex-wrap: wrap;
                justify-content: flex-end;
                gap: 8px;
            }
            .s09-btn-primary {
                background: #3b5245; color: #fff; border: none;
                padding: 7px 14px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s09-btn-primary:hover { background: #2d3e34; }
            .s09-btn-amber {
                background: #c86f28; color: #fff; border: none;
                padding: 7px 14px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s09-btn-amber:hover { background: #a8591c; }
            .s09-btn-ghost {
                background: #fff; color: #334155; border: 1px solid #cbd5e1;
                padding: 6px 12px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s09-btn-ghost:hover { background: #f8fafc; }
            .s09-btn-danger {
                background: #fef2f2; color: #b91c1c; border: 1px solid #fca5a5;
                padding: 7px 12px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s09-btn-danger:hover { background: #fee2e2; }
            .s09-settle-btn {
                padding: 3px 8px; border-radius: 5px; font-size: 11px; font-weight: 700;
                border: 1px solid #c86f28; background: #fff7ed; color: #9a3412; cursor: pointer;
                white-space: nowrap;
            }
            .s09-settle-btn:hover { background: #ffedd5; }
            .s09-settle-btn.is-done {
                border-color: #86efac; background: #f0fdf4; color: #166534;
            }
            .s09-est-hint {
                font-size: 10.5px;
                color: #78716c;
                text-align: right;
                margin-top: 2px;
                font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            }
            .s09-est-hint.is-zero { color: #15803d; font-weight: 700; }
            .s09-phase-pill {
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 2px 7px;
                border-radius: 5px;
                font-size: 11px;
                font-weight: 800;
                white-space: nowrap;
            }
            .s09-phase-pill.is-roll {
                background: #f1f5f9;
                color: #334155;
                border: 1px solid #cbd5e1;
            }
            .s09-phase-pill.is-renew {
                background: #fff7ed;
                color: #9a3412;
                border: 1.5px solid #fb923c;
            }
        `;
        document.head.appendChild(style);
    }

    function ensureSyncPanelContainer() {
        let host = document.getElementById('sys09-sys04-sync-panel-host');
        if (host) return host;
        const viewCore = document.getElementById('view-core');
        if (!viewCore) return null;
        host = document.createElement('div');
        host.id = 'sys09-sys04-sync-panel-host';
        host.className = 'no-print';
        const sections = viewCore.querySelectorAll(':scope > section');
        if (sections.length >= 3) {
            viewCore.insertBefore(host, sections[2]);
        } else {
            viewCore.appendChild(host);
        }
        return host;
    }

    function renderSyncPanel() {
        injectStylesOnce();
        const host = ensureSyncPanelContainer();
        const st = getState();
        if (!host || !st) return;
        const cfg = ensureSyncConfig(st);
        const on = !!cfg.syncToSys04Enabled;
        const pledges = Array.isArray(st.pledges) ? st.pledges : [];

        // 修復 (1) 計數 Bug：只計算實際建立且啟用中之定期還本排程筆數，絕不計入「讀取流水帳」模式
        const enabledPlans = (cfg.repayPlans || []).filter(p => p.enabled && p.amount > 0);
        const activePlanCount = enabledPlans.length;

        const formatPlanSummary = (p) => {
            const targetDesc = p.targetScope === 'specific'
                ? `指定：${(pledges.find(x => String(x.id) === String(p.targetLoanId))?.title) || '指定合約'}`
                : `優先：${orderLabel(p.allocationOrder)}`;
            return `${freqLabel(p.frequency)}還 ${fmtMoney(p.amount)}｜${targetDesc}`;
        };

        let repaySummaryHtml = '';
        let offsetBadgeHtml = '';
        let payoffBannerHtml = '';
        try {
            const s04Snap = loadSys04PayloadSyncCached();
            const payoffSnap = estimateRepayPlanPayoff(st, s04Snap);
            payoffBannerHtml = `<div id="s09PanelPayoffPreviewLine">${renderPayoffPreviewBannerHtml(payoffSnap, true)}</div>`;
            if (cfg.repaySourceMode === 'sys09_plan' && enabledPlans.length > 0) {
                const projSnap = computeAllContractsProjection(st, s04Snap);
                const offNotes = (projSnap && Array.isArray(projSnap.offsetRepayPlanNotes)) ? projSnap.offsetRepayPlanNotes : [];
                if (offNotes.length > 0) {
                    const sampleYms = offNotes.slice(0, 3).map(n => n.ym).join('、') + (offNotes.length > 3 ? '…' : '');
                    offsetBadgeHtml = `<div style="margin-top:5px;padding:3px 7px;border-radius:5px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-size:11px;font-weight:700;">✓ 已由同月實績沖銷 ${offNotes.length} 期（${escHtml(sampleYms)}），絕不重複扣本或重複記帳</div>`;
                }
            }
        } catch (e) {}
        if (cfg.repaySourceMode === 'sys04_manual') {
            repaySummaryHtml = `目前採用：<strong>讀取流水帳既有還本</strong>（優先：${escHtml(orderLabel(cfg.sys04Cat13AllocationOrder))}）` + payoffBannerHtml;
        } else if (enabledPlans.length > 0) {
            const lines = enabledPlans.slice(0, 2).map(formatPlanSummary).join('<br>');
            repaySummaryHtml = lines + (enabledPlans.length > 2 ? `<br><span style="color:#64748b;">…等共 ${enabledPlans.length} 組計畫</span>` : '') + offsetBadgeHtml + payoffBannerHtml;
        } else {
            repaySummaryHtml = `<span style="color:#64748b;">尚未設定定期還本計畫（可設定每月／每季／每年固定還本，自動連動降息至本金歸零）</span>` + payoffBannerHtml;
        }

        const skipMonthsTxt = (cfg.skippedConflictMonths || []).slice(0, 4).join('、') + ((cfg.skippedConflictMonths || []).length > 4 ? '…' : '');

        host.innerHTML = `
            <div class="s09-sync-panel" id="sys09Sys04SyncPanel">
                <div class="s09-sync-head">
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <strong style="font-size:13.5px;">🔗 現金流流水帳同步</strong>
                        <label class="s09-switch" style="color:#fff;">
                            <input type="checkbox" id="s09SyncEnabledToggle" ${on ? 'checked' : ''} />
                            <span>開啟同步至現金流流水帳</span>
                        </label>
                        <span class="s09-sync-pill ${on ? 'is-on' : 'is-off'}" id="s09SyncStatusPill">${on ? '已開啟' : '未開啟'}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        ${on ? `<button type="button" id="s09SyncNowBtn" class="s09-btn-amber">🔄 立即同步</button>` : ''}
                        ${on ? `<button type="button" id="s09AdvancedToggleBtn" class="s09-btn-ghost" style="padding:6px 11px;font-size:12px;">⚙️ 進階設定 ${_advancedExpanded ? '▲' : '▼'}</button>` : ''}
                    </div>
                </div>

                <div class="s09-sync-body" style="${on ? '' : 'display:none;'}" id="s09SyncBody">
                    <div class="s09-sync-cards">
                        <!-- 左卡｜自動帶入項目 -->
                        <div class="s09-sync-box">
                            <div style="display:flex;align-items:center;justify-content:space-between;">
                                <strong style="color:#2d3e34;font-size:13px;">📋 自動帶入項目</strong>
                                <span style="font-size:11px;color:#64748b;">日期自動對齊各合約設定</span>
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;">
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-weight:600;">
                                    <input type="checkbox" id="s09ChkInterest" ${cfg.syncInterest ? 'checked' : ''} style="accent-color:#c86f28;" />
                                    <span>質押利息（含未來每半年預估）</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-weight:600;">
                                    <input type="checkbox" id="s09ChkDrawdown" ${cfg.syncDrawdown ? 'checked' : ''} style="accent-color:#3b5245;" />
                                    <span>借款入帳</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-weight:600;">
                                    <input type="checkbox" id="s09ChkRepay" ${cfg.syncRepay ? 'checked' : ''} style="accent-color:#3b5245;" />
                                    <span>本金還款</span>
                                </label>
                            </div>
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:4px;border-top:1px dashed #e5e0d6;">
                                <label for="s09ForecastHorizonSelect" style="font-size:12px;color:#475569;font-weight:700;">推估範圍：</label>
                                <select id="s09ForecastHorizonSelect" style="flex:1;min-width:170px;border:1px solid #cbd5e1;border-radius:6px;padding:5px 8px;font-size:12px;background:#fff;" ${cfg.syncInterest ? '' : 'disabled'}>
                                    <option value="contract" ${cfg.forecastHorizonMode === 'contract' ? 'selected' : ''}>跟隨合約規劃年數</option>
                                    <option value="until_zero_99yr" ${cfg.forecastHorizonMode === 'until_zero_99yr' ? 'selected' : ''}>一路推估至本金還完</option>
                                </select>
                            </div>
                        </div>

                        <!-- 右卡｜定期還本計畫 -->
                        <div class="s09-sync-box">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                                <div style="display:flex;align-items:center;gap:7px;">
                                    <strong style="color:#2d3e34;font-size:13px;">💰 定期還本計畫</strong>
                                    <span class="s09-count-badge" id="s09RepayPlanCountBadge">${activePlanCount} 組</span>
                                </div>
                                <button type="button" id="s09OpenRepayPlansBtn" class="s09-btn-primary" style="padding:5px 12px;font-size:12px;">設定還本計畫</button>
                            </div>
                            <div id="s09RepaySummaryText" style="font-size:12px;color:#1e293b;line-height:1.55;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:8px 10px;">
                                ${repaySummaryHtml}
                            </div>
                        </div>
                    </div>

                    <!-- 折疊區：⚙️ 進階設定（預設收合） -->
                    <div id="s09AdvancedDrawer" class="s09-adv-drawer" style="display:${_advancedExpanded ? 'grid' : 'none'};">
                        <div style="display:flex;flex-direction:column;gap:7px;">
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:700;color:#166534;">
                                <input type="checkbox" id="s09SkipClosedChk" ${cfg.skipClosedMonths ? 'checked' : ''} />
                                <span>自動略過流水帳已結帳月份（保護歷史實績）</span>
                            </label>
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span style="color:#475569;font-weight:600;">僅同步此日期之後（選填，留空＝不限）：</span>
                                <input type="date" id="s09SyncStartDateInput" value="${escHtml(cfg.syncStartDate || '')}" style="border:1px solid #cbd5e1;border-radius:5px;padding:3px 6px;font-family:monospace;font-size:11.5px;background:#fff;" />
                                ${cfg.syncStartDate ? `<button type="button" id="s09ClearStartDateBtn" style="font-size:11px;padding:2px 7px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;">清空</button>` : ''}
                            </div>
                        </div>
                        <div style="display:flex;flex-direction:column;gap:7px;">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <label for="s09ConflictPrefSelect" style="color:#475569;font-weight:700;">目標月份已有舊手動資料時：</label>
                                <select id="s09ConflictPrefSelect" style="flex:1;min-width:130px;border:1px solid #cbd5e1;border-radius:6px;padding:4px 7px;font-size:12px;background:#fff;">
                                    <option value="ask" ${cfg.conflictStrategy === 'ask' ? 'selected' : ''}>每次詢問</option>
                                    <option value="overwrite" ${cfg.conflictStrategy === 'overwrite' ? 'selected' : ''}>覆蓋替換</option>
                                    <option value="skip" ${cfg.conflictStrategy === 'skip' ? 'selected' : ''}>略過保留</option>
                                    <option value="append" ${cfg.conflictStrategy === 'append' ? 'selected' : ''}>保留並追加</option>
                                </select>
                            </div>
                            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                                <span style="color:#475569;font-weight:700;">同步方式：</span>
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                                    <input type="radio" name="s09SyncMode" value="auto" ${cfg.syncMode === 'auto' ? 'checked' : ''} />
                                    <span>存檔自動同步</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                                    <input type="radio" name="s09SyncMode" value="preview" ${cfg.syncMode === 'preview' ? 'checked' : ''} />
                                    <span>先預覽再寫入</span>
                                </label>
                            </div>
                        </div>
                    </div>

                    <!-- 底部狀態列 ＋ 舊手動被略過醒目提示與一鍵覆蓋接管 -->
                    <div style="display:flex;flex-direction:column;gap:6px;">
                        <div id="s09SkippedConflictBanner" style="display:${cfg.skippedConflictCount > 0 ? 'flex' : 'none'};align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:#fff7ed;border:1.5px solid #fb923c;border-radius:8px;padding:8px 12px;color:#9a3412;font-size:12px;font-weight:700;">
                            <span id="s09SkippedConflictText">⚠ 偵測到 ${cfg.skippedConflictCount} 個月份已有舊手動紀錄被略過${skipMonthsTxt ? `（${escHtml(skipMonthsTxt)}）` : ''}</span>
                            <button type="button" id="s09OneClickTakeoverBtn" class="s09-btn-amber" style="padding:5px 11px;font-size:11.5px;">⚡ 一鍵覆蓋接管</button>
                        </div>
                        <div id="s09LastSyncStatusLine" style="font-size:11.5px;color:#64748b;">
                            最近同步：${cfg.lastSyncAt ? `${escHtml(cfg.lastSyncAt)}（${escHtml(cfg.lastSyncSummary)}）` : '尚未執行同步'}
                        </div>
                    </div>
                </div>
            </div>
        `;

        // 綁定所有事件（嚴守防重入 skipAutoSync: true）
        const toggleEl = document.getElementById('s09SyncEnabledToggle');
        if (toggleEl) {
            toggleEl.addEventListener('change', async (e) => {
                if (e.target.checked) {
                    cfg.syncToSys04Enabled = true;
                    await persistSys09State(true, { skipAutoSync: true });
                    renderSyncPanel();
                    notifyToast('✅ 已開啟同步至現金流流水帳（預設自動保護已結帳月份）', 'success');
                } else {
                    e.target.checked = true;
                    openDisableSyncModal();
                }
            });
        }

        const nowBtn = document.getElementById('s09SyncNowBtn');
        if (nowBtn) nowBtn.addEventListener('click', () => runSyncNow({ forcePreview: cfg.syncMode === 'preview' }));

        const advBtn = document.getElementById('s09AdvancedToggleBtn');
        if (advBtn) {
            advBtn.addEventListener('click', () => {
                _advancedExpanded = !_advancedExpanded;
                const dr = document.getElementById('s09AdvancedDrawer');
                if (dr) dr.style.display = _advancedExpanded ? 'grid' : 'none';
                advBtn.textContent = `⚙️ 進階設定 ${_advancedExpanded ? '▲' : '▼'}`;
            });
        }

        const repayBtn = document.getElementById('s09OpenRepayPlansBtn');
        if (repayBtn) repayBtn.addEventListener('click', () => openRepayPlansModal());

        const takeoverBtn = document.getElementById('s09OneClickTakeoverBtn');
        if (takeoverBtn) takeoverBtn.addEventListener('click', () => openOneClickTakeoverModal());

        const horizonSel = document.getElementById('s09ForecastHorizonSelect');
        if (horizonSel) {
            horizonSel.value = cfg.forecastHorizonMode;
            horizonSel.addEventListener('change', async () => {
                cfg.forecastHorizonMode = horizonSel.value === 'until_zero_99yr' ? 'until_zero_99yr' : 'contract';
                await persistSys09State(true, { skipAutoSync: true });
                rerenderActiveScheduleOnly();
                scheduleAutoSyncIfEnabled();
            });
        }

        const closedChk = document.getElementById('s09SkipClosedChk');
        if (closedChk) {
            closedChk.addEventListener('change', async () => {
                cfg.skipClosedMonths = !!closedChk.checked;
                await persistSys09State(true, { skipAutoSync: true });
                scheduleAutoSyncIfEnabled();
            });
        }

        const dateInput = document.getElementById('s09SyncStartDateInput');
        if (dateInput) {
            dateInput.addEventListener('change', async () => {
                cfg.syncStartDate = dateInput.value || '';
                await persistSys09State(true, { skipAutoSync: true });
                renderSyncPanel();
                scheduleAutoSyncIfEnabled();
            });
        }

        const clearDateBtn = document.getElementById('s09ClearStartDateBtn');
        if (clearDateBtn) {
            clearDateBtn.addEventListener('click', async () => {
                cfg.syncStartDate = '';
                await persistSys09State(true, { skipAutoSync: true });
                renderSyncPanel();
                scheduleAutoSyncIfEnabled();
            });
        }

        const confSel = document.getElementById('s09ConflictPrefSelect');
        if (confSel) {
            confSel.value = cfg.conflictStrategy;
            confSel.addEventListener('change', async () => {
                const v = confSel.value;
                cfg.conflictStrategy = ['ask', 'overwrite', 'skip', 'append'].includes(v) ? v : 'ask';
                await persistSys09State(true, { skipAutoSync: true });
                if (cfg.syncMode === 'auto' && cfg.conflictStrategy !== 'ask') {
                    scheduleAutoSyncIfEnabled();
                }
            });
        }

        host.querySelectorAll('input[name="s09SyncMode"]').forEach(radio => {
            radio.addEventListener('change', async () => {
                cfg.syncMode = radio.value === 'auto' ? 'auto' : 'preview';
                await persistSys09State(true, { skipAutoSync: true });
                if (cfg.syncMode === 'auto') {
                    scheduleAutoSyncIfEnabled();
                }
            });
        });

        [
            ['s09ChkInterest', 'syncInterest'],
            ['s09ChkDrawdown', 'syncDrawdown'],
            ['s09ChkRepay', 'syncRepay']
        ].forEach(([elId, field]) => {
            const el = document.getElementById(elId);
            if (el) {
                el.addEventListener('change', async () => {
                    cfg[field] = !!el.checked;
                    if (field === 'syncInterest') {
                        cfg.autoForecast180Enabled = !!el.checked;
                        const hEl = document.getElementById('s09ForecastHorizonSelect');
                        if (hEl) hEl.disabled = !cfg.syncInterest;
                    }
                    await persistSys09State(true, { skipAutoSync: true });
                    scheduleAutoSyncIfEnabled();
                });
            }
        });
    }

    function ensureModalBackdrop(id) {
        let el = document.getElementById(id);
        if (!el) {
            el = document.createElement('div');
            el.id = id;
            el.className = 's09-modal-backdrop hidden';
            document.body.appendChild(el);
        }
        return el;
    }

    // ==================== 一鍵覆蓋接管確認彈窗 ====================
    function openOneClickTakeoverModal(customOpts = {}) {
        injectStylesOnce();
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        const months = Array.isArray(customOpts.months) && customOpts.months.length > 0
            ? customOpts.months
            : (cfg.skippedConflictMonths || []);
        const count = Number(customOpts.count) > 0 ? Number(customOpts.count) : (cfg.skippedConflictCount || months.length);
        const titleText = customOpts.title || '⚡ 一鍵覆蓋接管舊手動紀錄';
        const leadText = customOpts.leadHtml || `確定要由質押系統接管以下 <strong>${count} 個未結帳月份</strong> 的舊手動預估嗎？`;
        const modal = ensureModalBackdrop('sys09TakeoverModal');

        modal.innerHTML = `
            <div class="s09-modal-card" style="max-width:500px;" role="dialog" aria-modal="true" aria-label="一鍵覆蓋接管舊手動紀錄確認">
                <div class="s09-modal-head">
                    <strong>${escHtml(titleText)}</strong>
                    <button type="button" id="s09TakeoverCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s09-modal-body" style="line-height:1.6;">
                    <p style="margin:0 0 8px 0;">${leadText}</p>
                    ${months.length > 0 ? `<div style="background:#fff;border:1px solid #fed7aa;border-radius:7px;padding:8px 10px;font-family:monospace;font-size:11.5px;color:#9a3412;margin-bottom:10px;">受影響月份：${escHtml(months.join('、'))}</div>` : ''}
                    <label style="display:flex;align-items:flex-start;gap:7px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:7px;padding:8px 10px;margin-bottom:10px;cursor:pointer;font-size:12px;color:#166534;font-weight:700;">
                        <input type="checkbox" id="s09TakeoverRememberOverwriteChk" checked style="margin-top:2px;accent-color:#15803d;" />
                        <span>同時將日後舊資料衝突策略設為「覆蓋替換」（避免之後自動同步再度略過）</span>
                    </label>
                    <div style="font-size:11.5px;color:#475569;">
                        • 僅替換上述未結帳月份中無追蹤標記之舊手動預估，改由質押系統精準推估接管。<br>
                        • 所有已結帳月份與已轉為實績／手動鎖定之紀錄均完整保護不受影響。
                    </div>
                </div>
                <div class="s09-modal-foot">
                    <button type="button" id="s09TakeoverCancelBtn" class="s09-btn-ghost">${escHtml(customOpts.cancelLabel || '取消')}</button>
                    <button type="button" id="s09TakeoverConfirmBtn" class="s09-btn-amber">${escHtml(customOpts.confirmLabel || '✅ 確認覆蓋接管')}</button>
                </div>
            </div>
        `;
        modal.classList.remove('hidden');

        const close = () => modal.classList.add('hidden');
        document.getElementById('s09TakeoverCloseX').onclick = close;
        document.getElementById('s09TakeoverCancelBtn').onclick = close;
        document.getElementById('s09TakeoverConfirmBtn').onclick = async () => {
            const rememberChk = document.getElementById('s09TakeoverRememberOverwriteChk');
            const rememberOverwrite = !!(rememberChk && rememberChk.checked);
            close();
            if (rememberOverwrite) {
                cfg.conflictStrategy = 'overwrite';
                await persistSys09State(true, { skipAutoSync: true });
                const prefSel = document.getElementById('s09ConflictPrefSelect');
                if (prefSel) prefSel.value = 'overwrite';
            }
            const res = await runSyncNow({ skipPreview: true, conflictStrategy: 'overwrite', silent: true });
            const written = (res ? (Number(res.added) || 0) + (Number(res.updated) || 0) : 0);
            const takenMonths = count || months.length || 0;
            notifyToast(`✅ 已覆蓋接管 ${takenMonths} 個月份、寫入 ${written} 筆定期還本／利息，SYS_04 已即時更新`, 'success');
        };
    }

    // ==================== 「設定還本計畫」二選一清楚模式彈窗 ====================
    function openRepayPlansModal() {
        injectStylesOnce();
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        const pledges = Array.isArray(st.pledges) ? st.pledges : [];
        const modal = ensureModalBackdrop('sys09RepayPlansModal');

        const refreshPayoffPreviewEl = () => {
            const box = document.getElementById('s09RepayPayoffPreviewBanner');
            if (!box) return;
            try {
                const s04Snap = loadSys04PayloadSyncCached();
                const info = estimateRepayPlanPayoff(st, s04Snap);
                box.innerHTML = renderPayoffPreviewBannerHtml(info, false);
            } catch (e) {}
        };

        const renderBody = () => {
            const isModeA = cfg.repaySourceMode !== 'sys04_manual';
            const rowsHtml = (cfg.repayPlans || []).map((plan, idx) => `
                <div style="background:#fff;border:1px solid #dfd8cc;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <label style="display:inline-flex;align-items:center;gap:6px;font-weight:700;cursor:pointer;">
                            <input type="checkbox" data-rp-idx="${idx}" data-rp-field="enabled" ${plan.enabled ? 'checked' : ''} style="accent-color:#16a34a;" />
                            <input type="text" data-rp-idx="${idx}" data-rp-field="title" value="${escHtml(plan.title)}" style="border:1px solid #cbd5e1;border-radius:5px;padding:3px 7px;font-size:12px;font-weight:700;width:170px;" />
                        </label>
                        <button type="button" data-rp-del="${idx}" class="s09-btn-danger" style="padding:3px 8px;font-size:11px;">刪除</button>
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:7px;font-size:11.5px;">
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">還本週期</label>
                            <select data-rp-idx="${idx}" data-rp-field="frequency" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                <option value="monthly" ${plan.frequency === 'monthly' ? 'selected' : ''}>每月一次</option>
                                <option value="bimonthly" ${plan.frequency === 'bimonthly' ? 'selected' : ''}>每 2 月一次</option>
                                <option value="quarterly" ${plan.frequency === 'quarterly' ? 'selected' : ''}>每季一次</option>
                                <option value="semiannual" ${plan.frequency === 'semiannual' ? 'selected' : ''}>每半年一次</option>
                                <option value="yearly" ${plan.frequency === 'yearly' ? 'selected' : ''}>每年一次（每 12 個月）</option>
                            </select>
                        </div>
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">每次還本金額 (元)</label>
                            <input type="number" min="1000" step="5000" data-rp-idx="${idx}" data-rp-field="amount" value="${plan.amount}" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;text-align:right;font-family:monospace;font-weight:700;" />
                        </div>
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">起始還本日</label>
                            <input type="date" data-rp-idx="${idx}" data-rp-field="startDate" value="${escHtml(plan.startDate)}" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;font-family:monospace;" />
                        </div>
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">結束日 (選填)</label>
                            <input type="date" data-rp-idx="${idx}" data-rp-field="endDate" value="${escHtml(plan.endDate || '')}" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;font-family:monospace;" />
                        </div>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;font-size:11.5px;">
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">沖銷對象</label>
                            <select data-rp-idx="${idx}" data-rp-field="targetScope" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                <option value="priority" ${plan.targetScope === 'priority' ? 'selected' : ''}>跨合約自動依序沖銷</option>
                                <option value="specific" ${plan.targetScope === 'specific' ? 'selected' : ''}>指定單一合約</option>
                            </select>
                        </div>
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">${plan.targetScope === 'specific' ? '選擇合約' : '跨合約優先順序'}</label>
                            ${plan.targetScope === 'specific' ? `
                                <select data-rp-idx="${idx}" data-rp-field="targetLoanId" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                    ${pledges.map(p => `<option value="${escHtml(p.id)}" ${String(plan.targetLoanId) === String(p.id) ? 'selected' : ''}>${escHtml(p.title || p.id)}</option>`).join('')}
                                </select>
                            ` : `
                                <select data-rp-idx="${idx}" data-rp-field="allocationOrder" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                    ${buildOrderOptionsHtml(plan.allocationOrder)}
                                </select>
                            `}
                        </div>
                    </div>
                </div>
            `).join('');

            modal.innerHTML = `
                <div class="s09-modal-card" role="dialog" aria-modal="true" aria-label="設定定期還本計畫">
                    <div class="s09-modal-head">
                        <strong>💰 設定定期還本計畫（本金遞減 → 後續利息自動降息至歸零）</strong>
                        <button type="button" id="s09RpCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div class="s09-modal-body" style="display:flex;flex-direction:column;gap:12px;">
                        <div id="s09RepayPayoffPreviewBanner"></div>
                        <!-- 模式 A -->
                        <div style="border:${isModeA ? '2px solid #3b5245' : '1px solid #d3ccc0'};background:${isModeA ? '#f4f8f5' : '#fff'};border-radius:9px;padding:12px;display:flex;flex-direction:column;gap:10px;">
                            <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
                                <input type="radio" name="s09RepaySourceMode" value="sys09_plan" ${isModeA ? 'checked' : ''} style="margin-top:3px;accent-color:#3b5245;" />
                                <div>
                                    <div style="font-weight:800;color:#1f4732;font-size:13px;">模式 A（推薦）｜由質押系統統一排程並同步至流水帳</div>
                                    <div style="font-size:11.5px;color:#475569;margin-top:2px;">在此設定定期定額還本，同步時自動寫入流水帳「本金還款」並即時扣減後續每半年預估利息。</div>
                                </div>
                            </label>
                            ${isModeA ? `
                                <div style="display:flex;justify-content:flex-end;">
                                    <button type="button" id="s09RpAddBtn" class="s09-btn-amber">➕ 新增定期還本</button>
                                </div>
                                <div style="display:flex;flex-direction:column;gap:8px;">
                                    ${rowsHtml || `<div style="padding:12px;text-align:center;background:#fff;border:1px dashed #cbd5e1;border-radius:8px;color:#64748b;">尚未建立定期還本計畫，點擊「新增定期還本」即可設定。</div>`}
                                </div>
                            ` : ''}
                        </div>

                        <!-- 模式 B -->
                        <div style="border:${!isModeA ? '2px solid #c86f28' : '1px solid #d3ccc0'};background:${!isModeA ? '#fff9f2' : '#fff'};border-radius:9px;padding:12px;display:flex;flex-direction:column;gap:9px;">
                            <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
                                <input type="radio" name="s09RepaySourceMode" value="sys04_manual" ${!isModeA ? 'checked' : ''} style="margin-top:3px;accent-color:#c86f28;" />
                                <div>
                                    <div style="font-weight:800;color:#9a3412;font-size:13px;">模式 B｜保留在流水帳手動排還本</div>
                                    <div style="font-size:11.5px;color:#475569;margin-top:2px;">不在此建立排程，僅讀取流水帳未來未結的本金還款來推算降息（絕不重複寫回流水帳）。</div>
                                </div>
                            </label>
                            ${!isModeA ? `
                                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-left:22px;font-size:12px;">
                                    <span style="font-weight:700;color:#7c2d12;">跨合約優先沖銷順序：</span>
                                    <select id="s09RpModeBOrderSel" style="border:1px solid #fdba74;border-radius:6px;padding:4px 8px;background:#fff;color:#1e293b;font-size:12px;">
                                        ${buildOrderOptionsHtml(cfg.sys04Cat13AllocationOrder)}
                                    </select>
                                </div>
                            ` : ''}
                        </div>
                    </div>
                    <div class="s09-modal-foot">
                        <button type="button" id="s09RpDoneBtn" class="s09-btn-primary">✅ 儲存計畫並套用推估</button>
                    </div>
                </div>
            `;

            const closeAndApply = async () => {
                cfg.readSys04Cat13Repays = (cfg.repaySourceMode === 'sys04_manual');
                await persistSys09State(true, { skipAutoSync: true });
                modal.classList.add('hidden');
                rerenderSys09UI();

                // 模式 A 儲存後主動檢查 SYS_04 質押本金還款 (Cat13) 是否有未結手動衝突，立即提示覆蓋接管、絕不靜默略過
                if (cfg.repaySourceMode === 'sys09_plan' && cfg.syncToSys04Enabled && cfg.syncRepay && cfg.conflictStrategy !== 'overwrite') {
                    try {
                        const sys04Now = await loadSys04Payload();
                        const dryPlan = planSync(st, sys04Now);
                        const cat13Conflicts = (dryPlan.conflicts || []).filter(c => c.catIdx === CAT_PLE_REPAY);
                        if (cat13Conflicts.length > 0) {
                            const months = Array.from(new Set(cat13Conflicts.map(c => c.billingMonth))).sort();
                            cfg.skippedConflictCount = months.length;
                            cfg.skippedConflictMonths = months;
                            updateSyncPanelStatusOnly();
                            openOneClickTakeoverModal({
                                title: '⚡ 偵測到流水帳既有手動還本紀錄',
                                leadHtml: `偵測到流水帳有 <strong>${months.length} 個未結月份</strong> 已有既有手動「質押本金還款」紀錄，是否立即以新設定的定期還本排程覆蓋接管？`,
                                months,
                                count: months.length,
                                cancelLabel: '先略過維持原狀',
                                confirmLabel: '⚡ 立即覆蓋接管還本排程'
                            });
                            return;
                        }
                    } catch (e) {}
                }

                scheduleAutoSyncIfEnabled();
                notifyToast('✅ 還本計畫已儲存，歷程表預估利息已即時重算', 'success');
            };

            document.getElementById('s09RpCloseX').onclick = closeAndApply;
            document.getElementById('s09RpDoneBtn').onclick = closeAndApply;

            modal.querySelectorAll('input[name="s09RepaySourceMode"]').forEach(r => {
                r.onchange = () => {
                    cfg.repaySourceMode = r.value === 'sys04_manual' ? 'sys04_manual' : 'sys09_plan';
                    cfg.readSys04Cat13Repays = (cfg.repaySourceMode === 'sys04_manual');
                    renderBody();
                };
            });

            const addBtn = document.getElementById('s09RpAddBtn');
            if (addBtn) {
                addBtn.onclick = () => {
                    cfg.repayPlans.push(normalizeRepayPlan({
                        title: '每季定期還本',
                        frequency: 'quarterly',
                        amount: 50000,
                        startDate: todayIso(),
                        targetScope: 'priority',
                        targetLoanId: pledges[0] ? pledges[0].id : '',
                        allocationOrder: 'maintenance_asc'
                    }));
                    renderBody();
                };
            }

            modal.querySelectorAll('[data-rp-del]').forEach(btn => {
                btn.onclick = () => {
                    const i = parseInt(btn.getAttribute('data-rp-del'), 10);
                    if (!isNaN(i)) cfg.repayPlans.splice(i, 1);
                    renderBody();
                };
            });

            modal.querySelectorAll('[data-rp-idx]').forEach(el => {
                const handler = () => {
                    const i = parseInt(el.getAttribute('data-rp-idx'), 10);
                    const f = el.getAttribute('data-rp-field');
                    const p = cfg.repayPlans[i];
                    if (!p) return;
                    if (f === 'enabled') p.enabled = !!el.checked;
                    else if (f === 'amount') p.amount = Math.max(0, Math.round(Number(el.value) || 0));
                    else p[f] = el.value;
                    if (f === 'targetScope') {
                        if (p.targetScope === 'specific' && !p.targetLoanId && pledges[0]) p.targetLoanId = pledges[0].id;
                        renderBody();
                        return;
                    }
                    refreshPayoffPreviewEl();
                };
                el.addEventListener('change', handler);
                if (el.tagName === 'INPUT' && (el.type === 'number' || el.type === 'text')) {
                    el.addEventListener('input', handler);
                }
            });

            const modeBOrder = document.getElementById('s09RpModeBOrderSel');
            if (modeBOrder) {
                modeBOrder.onchange = () => {
                    cfg.sys04Cat13AllocationOrder = modeBOrder.value;
                    refreshPayoffPreviewEl();
                };
            }
            refreshPayoffPreviewEl();
        };

        renderBody();
        modal.classList.remove('hidden');
    }

    function openDisableSyncModal() {
        injectStylesOnce();
        const modal = ensureModalBackdrop('sys09SyncDisableModal');
        modal.innerHTML = `
            <div class="s09-modal-card" style="max-width:480px;" role="dialog" aria-modal="true" aria-label="關閉流水帳同步確認">
                <div class="s09-modal-head">
                    <strong>🔌 關閉現金流流水帳同步 — 安全退場選項</strong>
                    <button type="button" id="s09DisableCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s09-modal-body" style="line-height:1.6;">
                    <p style="margin:0 0 10px 0;">關閉總開關後，質押系統將停止寫入新資料至現金流流水帳。請選擇已匯入紀錄的處理方式：</p>
                    <ul style="margin:0;padding-left:18px;color:#475569;font-size:12px;">
                        <li><strong>僅停止未來同步</strong>：保留所有已寫入流水帳的預估與實績紀錄。</li>
                        <li><strong>清除未修改之預估紀錄</strong>：僅移除尚未手動鎖定之預估項目，<strong>完整保留所有實績與手動修改項目</strong>。</li>
                    </ul>
                </div>
                <div class="s09-modal-foot">
                    <button type="button" id="s09DisableCancelBtn" class="s09-btn-ghost">取消（維持開啟）</button>
                    <button type="button" id="s09DisableKeepBtn" class="s09-btn-primary">僅停止同步（保留紀錄）</button>
                    <button type="button" id="s09DisablePurgeBtn" class="s09-btn-danger">停止並清除未鎖定預估</button>
                </div>
            </div>
        `;
        modal.classList.remove('hidden');

        const close = () => modal.classList.add('hidden');
        document.getElementById('s09DisableCloseX').onclick = close;
        document.getElementById('s09DisableCancelBtn').onclick = close;
        document.getElementById('s09DisableKeepBtn').onclick = async () => {
            const st = getState();
            const cfg = ensureSyncConfig(st);
            cfg.syncToSys04Enabled = false;
            await persistSys09State(true, { skipAutoSync: true });
            close();
            renderSyncPanel();
            notifyToast('已關閉現金流流水帳同步（完整保留既有已匯入紀錄）', 'info');
        };
        document.getElementById('s09DisablePurgeBtn').onclick = async () => {
            const st = getState();
            const cfg = ensureSyncConfig(st);
            const res = await purgeUnlockedForecastsFromSys04();
            cfg.syncToSys04Enabled = false;
            cfg.skippedConflictCount = 0;
            cfg.skippedConflictMonths = [];
            await persistSys09State(true, { skipAutoSync: true });
            close();
            renderSyncPanel();
            notifyToast(`已關閉同步並清除 ${res.removed} 筆未鎖定預估（保留 ${res.keptProtected} 筆實績／手動鎖定）`, 'info');
        };
    }

    function openPreviewModal(plan, sys04, options = {}) {
        injectStylesOnce();
        const st = getState();
        const cfg = ensureSyncConfig(st);
        const modal = ensureModalBackdrop('sys09SyncPreviewModal');
        const skipProt = plan.skipped.beforeStart + plan.skipped.lockedOrActual + plan.skipped.closedMonth;
        const hasConflicts = Array.isArray(plan.conflicts) && plan.conflicts.length > 0;
        const defaultStrategy = ['overwrite', 'skip', 'append'].includes(options.conflictStrategy)
            ? options.conflictStrategy
            : (['overwrite', 'skip', 'append'].includes(cfg.conflictStrategy) ? cfg.conflictStrategy : 'overwrite');

        const rowsHtml = [];
        plan.toAdd.slice(0, 40).forEach(x => {
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;"><span style="background:#dcfce7;color:#166534;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">新增</span>${x.hasManualConflict ? ' <span style="color:#b45309;font-size:10.5px;">⚠衝突</span>' : ''}</td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.newEntry.date)}</td>
                <td style="padding:5px 7px;">${escHtml(x.candidate.catName)}</td>
                <td style="padding:5px 7px;">${escHtml(x.newEntry.item)}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;font-weight:700;">${fmtMoney(x.newEntry.amount)}</td>
            </tr>`);
        });
        plan.toUpdate.slice(0, 30).forEach(x => {
            const tag = x.moved ? '搬移更新' : '更新';
            const moveNote = x.moved ? ` (${escHtml(x.fromDate)} → ${escHtml(x.nextEntry.date)})` : '';
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;"><span style="background:#fef3c7;color:#92400e;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">${tag}</span></td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.nextEntry.date)}</td>
                <td style="padding:5px 7px;">${escHtml(x.candidate.catName)}</td>
                <td style="padding:5px 7px;">${escHtml(x.nextEntry.item)}${moveNote}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;font-weight:700;">${fmtMoney(x.nextEntry.amount)}</td>
            </tr>`);
        });
        plan.toRemoveOrphan.slice(0, 15).forEach(x => {
            const labelTxt = x.reason || '清理歸零預估';
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;"><span style="background:#fee2e2;color:#991b1b;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">${escHtml(labelTxt)}</span></td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.entry.date || '')}</td>
                <td style="padding:5px 7px;">${x.allowActualRemove ? '撥款清理' : '預估清理'}</td>
                <td style="padding:5px 7px;">${escHtml(x.entry.item || '')}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;">${fmtMoney(x.entry.amount)}</td>
            </tr>`);
        });

        const conflictBoxHtml = hasConflicts ? `
            <div id="s09ConflictResolutionBox" style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                <div style="font-weight:800;color:#92400e;font-size:12px;">
                    ⚠️ 偵測到 ${plan.conflicts.length} 個目標月份已有既有手動紀錄，請選擇處理方式：
                </div>
                <div style="max-height:92px;overflow:auto;font-size:11px;color:#78350f;background:#fff;border:1px solid #fde68a;border-radius:6px;padding:6px 8px;line-height:1.5;">
                    ${plan.conflicts.map(c => `• <strong class="mono">${escHtml(c.billingMonth)}</strong> [${escHtml(c.catName)}]：既有 ${c.manualCount} 筆手動（合計 ${fmtMoney(c.manualAmount)}，如「${escHtml(c.sampleItem)}」）`).join('<br>')}
                </div>
                <div style="display:flex;flex-direction:column;gap:5px;font-size:12px;color:#1e293b;">
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s09PreviewConflictChoice" value="overwrite" ${defaultStrategy === 'overwrite' ? 'checked' : ''} />
                        <span><strong>覆蓋替換</strong>：清除該月舊手動預估，改由質押系統推估接管</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s09PreviewConflictChoice" value="skip" ${defaultStrategy === 'skip' ? 'checked' : ''} />
                        <span><strong>略過保留</strong>：不動該月既有舊資料</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s09PreviewConflictChoice" value="append" ${defaultStrategy === 'append' ? 'checked' : ''} />
                        <span><strong>保留並追加</strong>：保留原舊資料並同時寫入新紀錄供自行核對</span>
                    </label>
                </div>
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#92400e;cursor:pointer;">
                    <input type="checkbox" id="s09SaveConflictPrefChk" />
                    <span>記住此選擇為日後預設</span>
                </label>
            </div>
        ` : '';

        const offsetNotes = (plan.projection && Array.isArray(plan.projection.offsetRepayPlanNotes))
            ? plan.projection.offsetRepayPlanNotes
            : [];
        const offsetBoxHtml = offsetNotes.length > 0 ? `
            <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:8px 11px;font-size:11.5px;color:#065f46;line-height:1.55;">
                <strong>✓ 同月實績自動沖銷（共 ${offsetNotes.length} 期）</strong><br>
                ${offsetNotes.slice(0, 6).map(n => n.effectiveAmount <= 0
                    ? `• <span class="mono">${escHtml(n.ym)}</span> ${escHtml(n.planTitle)} ${fmtMoney(n.originalAmount)} → <strong>已由同月實績全額沖銷</strong>（不再產生預估）`
                    : `• <span class="mono">${escHtml(n.ym)}</span> ${escHtml(n.planTitle)} ${fmtMoney(n.originalAmount)} → 已由同月實績沖銷 ${fmtMoney(n.offsetAmount)}，僅預估差額 <strong>${fmtMoney(n.effectiveAmount)}</strong>`
                ).join('<br>')}
                ${offsetNotes.length > 6 ? `<br>…等共 ${offsetNotes.length} 期` : ''}
            </div>
        ` : '';

        const totalDelta = plan.toAdd.length + plan.toUpdate.length + plan.toRemoveOrphan.length;

        modal.innerHTML = `
            <div class="s09-modal-card" role="dialog" aria-modal="true" aria-label="流水帳同步差異預覽">
                <div class="s09-modal-head">
                    <strong>🔍 同步至現金流流水帳 — 差異預覽</strong>
                    <button type="button" id="s09PrevCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s09-modal-body" style="display:flex;flex-direction:column;gap:10px;">
                    ${offsetBoxHtml}
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;">
                        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:8px 10px;">
                            <div style="font-size:11px;color:#166534;">將新增</div>
                            <div style="font-size:18px;font-weight:800;color:#15803d;font-family:monospace;">${plan.toAdd.length} 筆</div>
                        </div>
                        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:8px 10px;">
                            <div style="font-size:11px;color:#92400e;">將更新／搬移未鎖定預估</div>
                            <div style="font-size:18px;font-weight:800;color:#b45309;font-family:monospace;">${plan.toUpdate.length} 筆</div>
                        </div>
                        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;">
                            <div style="font-size:11px;color:#475569;">將略過（保護／未變）</div>
                            <div style="font-size:18px;font-weight:800;color:#334155;font-family:monospace;">${skipProt + plan.skipped.unchanged} 筆</div>
                        </div>
                    </div>
                    <div style="font-size:11.5px;color:#475569;background:#fff;border:1px solid #e2e8f0;border-radius:7px;padding:8px 10px;line-height:1.5;">
                        保護明細：🔒 已結帳月份保護 <strong>${plan.skipped.closedMonth}</strong> 筆 ｜ 已實績／手動鎖定保護 <strong>${plan.skipped.lockedOrActual}</strong> 筆 ｜ 早於選填起始日 (${escHtml(plan.effectiveStart || '不限')}) <strong>${plan.skipped.beforeStart}</strong> 筆 ｜ 無異動 <strong>${plan.skipped.unchanged}</strong> 筆
                    </div>
                    ${conflictBoxHtml}
                    ${rowsHtml.length > 0 ? `
                        <div style="max-height:240px;overflow:auto;border:1px solid #dfd8cc;border-radius:8px;background:#fff;">
                            <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
                                <thead>
                                    <tr style="background:#f1ede6;border-bottom:1px solid #dfd8cc;text-align:left;">
                                        <th style="padding:6px 7px;">動作</th>
                                        <th style="padding:6px 7px;">日期</th>
                                        <th style="padding:6px 7px;">流水帳項目</th>
                                        <th style="padding:6px 7px;">摘要說明</th>
                                        <th style="padding:6px 7px;text-align:right;">金額</th>
                                    </tr>
                                </thead>
                                <tbody>${rowsHtml.join('')}</tbody>
                            </table>
                        </div>
                        ${totalDelta > 85 ? `<div style="font-size:11px;color:#64748b;">（僅預覽前 85 筆異動，確認後將寫入全部 ${totalDelta} 筆）</div>` : ''}
                    ` : `<div style="padding:14px;text-align:center;background:#fff;border:1px solid #e2e8f0;border-radius:8px;color:#475569;">目前無須新增或更新任何紀錄，流水帳已保持最新一致。</div>`}
                </div>
                <div class="s09-modal-foot">
                    <button type="button" id="s09PrevCancelBtn" class="s09-btn-ghost">取消</button>
                    <button type="button" id="s09PrevConfirmBtn" class="s09-btn-primary">${totalDelta > 0 ? `✅ 確認寫入流水帳（${totalDelta} 筆異動）` : '確定'}</button>
                </div>
            </div>
        `;
        modal.classList.remove('hidden');

        const close = () => modal.classList.add('hidden');
        document.getElementById('s09PrevCloseX').onclick = close;
        document.getElementById('s09PrevCancelBtn').onclick = close;
        document.getElementById('s09PrevConfirmBtn').onclick = async () => {
            let chosenStrategy = defaultStrategy;
            if (hasConflicts) {
                const selRadio = modal.querySelector('input[name="s09PreviewConflictChoice"]:checked');
                if (selRadio) chosenStrategy = selRadio.value;
                const savePref = document.getElementById('s09SaveConflictPrefChk');
                if (savePref && savePref.checked) {
                    cfg.conflictStrategy = chosenStrategy;
                }
            }
            close();
            await commitSyncPlan(plan, sys04, { ...options, conflictStrategy: chosenStrategy });
        };
    }

    function openActualRolloverModal(pledgeId, periodNum) {
        injectStylesOnce();
        const st = getState();
        if (!st || !Array.isArray(st.pledges)) return;
        const pledge = st.pledges.find(p => String(p.id) === String(pledgeId));
        if (!pledge || !Array.isArray(pledge.schedule)) return;

        let targetPeriod = Number(periodNum) || 0;
        if (targetPeriod < 2) {
            const nextUnsettled = pledge.schedule.find((r, i) => i >= 1 && !isRowExplicitlyActual(r, i));
            targetPeriod = nextUnsettled ? Number(nextUnsettled.period) : 2;
        }
        const idx = pledge.schedule.findIndex(r => Number(r.period) === targetPeriod);
        if (idx < 1) {
            notifyToast('找不到可登記的繳息期數', 'info');
            return;
        }
        const row = pledge.schedule[idx];
        const prevRow = pledge.schedule[idx - 1];
        const phaseInfo = getCyclePhaseInfo(pledge, idx);
        const nextPhaseInfo = getCyclePhaseInfo(pledge, idx + 1);
        const dayBasis = (Number(st.interestDayBasis) === 360) ? 360 : 365;
        const prevDate = (prevRow.actualDate && String(prevRow.actualDate).trim()) || (prevRow.estDate && String(prevRow.estDate).trim()) || todayIso();

        const projMap = getContractSchedulePreview(pledge.id);
        const pr = projMap ? projMap.get(targetPeriod) : null;
        const principal = pr ? pr.startBalance : Math.max(0, (Number(pledge.borrow) || 0) - (Number(pledge.repay) || 0));
        const estDate = pr ? pr.estDate : row.estDate;
        const estAmt = pr ? pr.estInterest : calcReferenceInterest(principal, pledge.rate, Math.max(1, diffDays(prevDate, estDate)), dayBasis);

        const defaultActualDate = (row.actualDate && String(row.actualDate).trim()) ? String(row.actualDate).trim() : todayIso();
        const initRefDays = Math.max(1, diffDays(prevDate, defaultActualDate));
        const initRefAmt = calcReferenceInterest(principal, pledge.rate, initRefDays, dayBasis);
        const defaultActualAmt = (row.actualInterest !== '' && row.actualInterest !== null && row.actualInterest !== undefined && Number(row.actualInterest) > 0)
            ? Math.round(Number(row.actualInterest))
            : initRefAmt;

        const modal = ensureModalBackdrop('sys09ActualRolloverModal');
        modal.innerHTML = `
            <div class="s09-modal-card" style="max-width:520px;" role="dialog" aria-modal="true" aria-label="登記實繳與提前展延">
                <div class="s09-modal-head">
                    <strong>🧾 登記實繳／${escHtml(phaseInfo.action)}（${escHtml(pledge.title)} · ${escHtml(phaseInfo.label)}）</strong>
                    <button type="button" id="s09ActCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s09-modal-body" style="display:flex;flex-direction:column;gap:12px;">
                    <div style="background:#fff;border:1px solid #dfd8cc;border-radius:8px;padding:10px 12px;font-size:11.5px;display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                        <div><span style="color:#64748b;">上期起息日：</span><strong class="mono">${escHtml(prevDate)}</strong></div>
                        <div><span style="color:#64748b;">原預估到期日：</span><strong class="mono">${escHtml(estDate)}</strong></div>
                        <div><span style="color:#64748b;">計息本金：</span><strong class="mono">${fmtMoney(principal)}</strong></div>
                        <div><span style="color:#64748b;">原預估滿期息：</span><strong class="mono" style="color:#b91c1c;">${fmtMoney(estAmt)}</strong></div>
                    </div>

                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                        <div>
                            <label for="s09ActDateInput" style="display:block;font-weight:700;margin-bottom:4px;">實際發生日期</label>
                            <input type="date" id="s09ActDateInput" value="${escHtml(defaultActualDate)}" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:7px;font-family:monospace;font-size:13px;background:#fff;" />
                        </div>
                        <div>
                            <label for="s09ActAmtInput" style="display:block;font-weight:700;margin-bottom:4px;">實際扣款金額 (元)</label>
                            <input type="number" id="s09ActAmtInput" value="${defaultActualAmt}" min="1" step="1" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:7px;font-family:monospace;font-size:13px;font-weight:700;text-align:right;background:#fff;" />
                        </div>
                    </div>

                    <div id="s09ActRefBox" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:9px 11px;font-size:11.5px;color:#9a3412;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <span id="s09ActRefText">實際計息 <strong>${initRefDays}</strong> 天（${dayBasis}天制）參考利息：<strong>${fmtMoney(initRefAmt)}</strong></span>
                        <button type="button" id="s09ActCopyRefBtn" style="padding:3px 8px;border-radius:5px;border:1px solid #fdba74;background:#fff;color:#9a3412;font-size:11px;font-weight:700;cursor:pointer;">帶入參考息</button>
                    </div>

                    <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 12px;">
                        <label style="display:flex;align-items:center;gap:7px;font-weight:700;color:#166534;cursor:pointer;">
                            <input type="checkbox" id="s09ActRolloverChk" checked style="width:15px;height:15px;accent-color:#16a34a;" />
                            <span>同時展延／續約下一期（以實際發生日起算新到期日，純換單不產生本金進出）</span>
                        </label>
                        <div id="s09ActNextPreview" style="margin-top:5px;font-size:11.5px;color:#15803d;"></div>
                    </div>

                    <div style="font-size:11px;color:#64748b;line-height:1.5;">
                        💡 確認後將自動於流水帳執行<strong>原地搬移轉正</strong>（若提前跨月／跨年，原預估月份會自動移除不留幽靈紀錄），並鎖定為實績。
                    </div>
                </div>
                <div class="s09-modal-foot">
                    <button type="button" id="s09ActCancelBtn" class="s09-btn-ghost">取消</button>
                    <button type="button" id="s09ActConfirmBtn" class="s09-btn-amber">✅ 確認實繳並轉正</button>
                </div>
            </div>
        `;
        modal.classList.remove('hidden');

        const dateEl = document.getElementById('s09ActDateInput');
        const amtEl = document.getElementById('s09ActAmtInput');
        const refTextEl = document.getElementById('s09ActRefText');
        const copyRefBtn = document.getElementById('s09ActCopyRefBtn');
        const rollChk = document.getElementById('s09ActRolloverChk');
        const nextPrevEl = document.getElementById('s09ActNextPreview');
        let latestRefAmt = initRefAmt;

        const updateLiveRef = () => {
            const dVal = dateEl.value;
            const days = Math.max(1, diffDays(prevDate, dVal));
            latestRefAmt = calcReferenceInterest(principal, pledge.rate, days, dayBasis);
            refTextEl.innerHTML = `實際計息 <strong>${days}</strong> 天（${dayBasis}天制 · 年率 ${Number(pledge.rate || 0).toFixed(2)}%）參考利息：<strong>${fmtMoney(latestRefAmt)}</strong>`;
            if (rollChk.checked && parseIsoDate(dVal)) {
                const nextDt = calcNextDateBySys09Rule(dVal, st.scheduleRule);
                nextPrevEl.textContent = `📅 下一期（${nextPhaseInfo.label}）將自 ${dVal} 起算，新預估扣息日：${nextDt}`;
            } else if (!rollChk.checked) {
                nextPrevEl.textContent = '⏹ 不展延：此期登記後標記結案，不再為後續期數產生預估利息。';
            } else {
                nextPrevEl.textContent = '';
            }
        };

        dateEl.addEventListener('input', updateLiveRef);
        dateEl.addEventListener('change', updateLiveRef);
        rollChk.addEventListener('change', updateLiveRef);
        copyRefBtn.onclick = () => { amtEl.value = latestRefAmt; };
        updateLiveRef();

        const close = () => modal.classList.add('hidden');
        document.getElementById('s09ActCloseX').onclick = close;
        document.getElementById('s09ActCancelBtn').onclick = close;
        document.getElementById('s09ActConfirmBtn').onclick = async () => {
            const res = await settleAndRolloverPeriod(pledge.id, targetPeriod, {
                actualDate: dateEl.value,
                actualAmount: amtEl.value,
                rolloverNext: rollChk.checked
            });
            if (!res.ok) {
                notifyToast(`❌ ${res.error}`, 'error');
                return;
            }
            close();
        };
    }

    function recalculatePledgeScheduleDates(pledge, scheduleRule) {
        if (!pledge || !Array.isArray(pledge.schedule)) return;
        const rule = scheduleRule || { dayMode: 'inclusive', weekendRule: 'prev_biz' };
        for (let i = 0; i < pledge.schedule.length; i++) {
            const row = pledge.schedule[i];
            if (!row) continue;
            if (i === 0) {
                if (!row.estDate) row.estDate = '2025-01-01';
                if (!row.actualDate) row.actualDate = row.estDate;
            } else {
                const prev = pledge.schedule[i - 1];
                const baseDateStr = (prev && prev.actualDate && String(prev.actualDate).trim() !== '')
                    ? String(prev.actualDate).trim()
                    : (prev && prev.estDate ? String(prev.estDate).trim() : '');
                const nextStr = calcNextDateBySys09Rule(baseDateStr, rule);
                if (nextStr) row.estDate = nextStr;
            }
        }
    }

    function getPeriodSnapshotForSys04(sys09StateObj, sys04Obj, loanId, cycleNum) {
        if (!sys09StateObj || !Array.isArray(sys09StateObj.pledges)) return null;
        const pledge = sys09StateObj.pledges.find(p => String(p.id) === String(loanId));
        if (!pledge) return null;
        const cNum = Math.max(0, parseInt(cycleNum, 10) || 0);
        const periodNum = cNum + 1;
        const proj = computeAllContractsProjection(sys09StateObj, sys04Obj || null);
        const ls = proj.loanById.get(String(pledge.id));
        const pr = ls ? ls.periodResults.get(periodNum) : null;
        const rawRow = (Array.isArray(pledge.schedule) && pledge.schedule[cNum]) ? pledge.schedule[cNum] : null;
        const phaseInfo = getCyclePhaseInfo(pledge, cNum);
        const fallbackBal = Math.max(0, Math.round((Number(pledge.borrow) || 0) - (Number(pledge.repay) || 0)
            - (Array.isArray(pledge.repayRecords) ? pledge.repayRecords.reduce((s, r) => s + Math.max(0, Number(r && r.amount) || 0), 0) : 0)));
        return {
            pledge,
            loanId: String(pledge.id),
            loanTitle: (pledge.title && String(pledge.title).trim()) ? String(pledge.title).trim() : String(pledge.id),
            periodNum,
            cycleNum: cNum,
            phaseLabel: phaseInfo.label,
            estDate: (pr && pr.estDate) || (rawRow && rawRow.estDate) || '',
            effectiveDate: (pr && pr.effectiveDate) || (rawRow && (rawRow.actualDate || rawRow.estDate)) || '',
            estInterest: (pr && pr.estInterest > 0) ? pr.estInterest : 0,
            estBalance: (pr && isFinite(pr.endBalance)) ? Math.max(0, Math.round(pr.endBalance)) : fallbackBal,
            existingNote: rawRow ? String(rawRow.note || '') : ''
        };
    }

    function syncFromExternalSys09State(sys09StateObj, sys04Obj, options = {}) {
        if (!sys09StateObj || !sys04Obj) return null;
        const cfg = ensureSyncConfig(sys09StateObj);
        const plan = planSync(sys09StateObj, sys04Obj, options);
        const strategy = ['overwrite', 'skip', 'append'].includes(options.conflictStrategy)
            ? options.conflictStrategy
            : (['overwrite', 'skip', 'append'].includes(cfg.conflictStrategy) ? cfg.conflictStrategy : 'append');
        const res = applySyncPlan(plan, sys04Obj, strategy);
        return { plan, res };
    }

    function init(hooks) {
        _hostHooks = hooks || {};
        renderSyncPanel();
    }

    function findActiveCycleForLoanAtDate(sys09StateObj, sys04Obj, loanId, targetDateIso) {
        if (!sys09StateObj || !Array.isArray(sys09StateObj.pledges)) return null;
        const proj = computeAllContractsProjection(sys09StateObj, sys04Obj || null);
        const ls = proj.loanById.get(String(loanId));
        if (!ls) return null;
        const target = parseIsoDate(targetDateIso) ? String(targetDateIso).trim() : todayIso();
        const rows = Array.from(ls.periodResults.values()).filter(r => r.cycleNum >= 1).sort((a, b) => a.cycleNum - b.cycleNum);
        // 優先找「未結清（!isActual）且 target 落在 (prevDate, effectiveDate]」之期數，否則找第一筆未結清期數
        let match = rows.find(r => !r.isActual && !r.stoppedAtZero && target >= r.prevDate && target <= r.effectiveDate);
        if (!match) match = rows.find(r => !r.isActual && !r.stoppedAtZero);
        if (!match && rows.length > 0) match = rows[rows.length - 1];
        return match ? match.cycleNum : 1;
    }

    function estimateAccruedInterestAtDate(sys09StateObj, sys04Obj, loanId, cycleNum, targetDateIso) {
        if (!sys09StateObj || !Array.isArray(sys09StateObj.pledges)) return null;
        const proj = computeAllContractsProjection(sys09StateObj, sys04Obj || null);
        const ls = proj.loanById.get(String(loanId));
        if (!ls) return null;
        const cNum = Math.max(1, parseInt(cycleNum, 10) || 1);
        const pr = ls.periodResults.get(cNum + 1);
        if (!pr) return null;

        const target = parseIsoDate(targetDateIso) ? String(targetDateIso).trim() : pr.effectiveDate;
        const startDt = pr.prevDate;
        const dayBasis = proj.dayBasis || 365;
        let bal = pr.startBalance;
        let cursor = startDt;
        let accrued = 0;

        // 套用本期內（startDt ~ target）之實際／排程還本，以逐日精準計算截至 target 當日之應計利息
        const repaysInWindow = (ls.appliedRepays || [])
            .filter(r => r && r.amount > 0 && r.date >= startDt && r.date <= target)
            .sort((a, b) => a.date.localeCompare(b.date));

        repaysInWindow.forEach(r => {
            if (r.date > cursor && bal > 0 && ls.rate > 0) {
                const d = Math.max(0, diffDays(cursor, r.date));
                accrued += bal * (ls.rate / 100) * (d / dayBasis);
            }
            bal = Math.max(0, Math.round(bal - r.amount));
            if (r.date > cursor) cursor = r.date;
        });

        if (target > cursor && bal > 0 && ls.rate > 0) {
            const d = Math.max(0, diffDays(cursor, target));
            accrued += bal * (ls.rate / 100) * (d / dayBasis);
        }

        const daysElapsed = target > startDt ? Math.max(1, diffDays(startDt, target)) : 0;
        const grossAccruedAtDate = Math.round(accrued);
        const prepaidTotal = pr.periodPrepaidTotal || 0;
        const fullGrossEstInterest = pr.grossEstInterest !== undefined ? pr.grossEstInterest : pr.estInterest;
        return {
            loanId: ls.loanId,
            loanTitle: ls.title,
            cycleNum: cNum,
            phaseLabel: (pr.phaseInfo && pr.phaseInfo.label) ? pr.phaseInfo.label : `第${cNum}期 展延`,
            prevDate: startDt,
            estDate: pr.estDate,
            effectiveDate: pr.effectiveDate,
            targetDate: target,
            daysElapsed,
            fullEstDays: pr.days,
            rate: ls.rate,
            startBalance: pr.startBalance,
            endBalanceAtDate: bal,
            grossAccruedAtDate,
            fullGrossEstInterest,
            prepaidTotal,
            remainingAtDate: Math.max(0, grossAccruedAtDate - prepaidTotal),
            remainingAtMaturity: Math.max(0, fullGrossEstInterest - prepaidTotal),
            isActual: !!pr.isActual
        };
    }

    global.Sys09Sys04Sync = {
        VERSION: '3.33',
        init,
        createDefaultSyncConfig,
        ensureSyncConfig,
        getEffectiveStartDate,
        getCyclePhaseInfo,
        estimateRepayPlanPayoff,
        renderSyncPanel,
        runSyncNow,
        scheduleAutoSyncIfEnabled,
        openRepayPlansModal,
        openOneClickTakeoverModal,
        openActualRolloverModal,
        settleAndRolloverPeriod,
        purgeUnlockedForecastsFromSys04,
        computeAllContractsProjection,
        getContractSchedulePreview,
        recalculatePledgeScheduleDates,
        getPeriodSnapshotForSys04,
        findActiveCycleForLoanAtDate,
        estimateAccruedInterestAtDate,
        planSync,
        applySyncPlan,
        syncFromExternalSys09State,
        loadSys04Payload,
        saveSys04Payload,
        calcNextDateBySys09Rule,
        CAT_PLE_INTEREST,
        CAT_PLE_BORROW,
        CAT_PLE_REPAY
    };
})(window);
