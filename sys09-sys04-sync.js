/**
 * sys09-sys04-sync.js — FlowSystem「SYS_09 股票質押 → SYS_04 99年個人現金流流水帳」單向自動化串接引擎 (v3.10)
 *
 * v3.10 核心升級：
 * 1. 移除預設起始日期假設（預設不限日期全量處理，僅留選填「僅同步此日期之後」）；新增「自動略過 SYS_04『🔒 已結』月份」保護（預設開啟）。
 * 2. 目標格子已有無 sourceRef 舊手動紀錄時，於差異預覽提供三選一衝突策略：覆蓋替換 / 略過保留 / 保留並追加（可存偏好）。
 * 3. 拆分兩顆獨立主開關：開關 A（總串接）＋ 開關 B（+180 天未來預估利息連續彈入，附「跟隨各合約規劃年數」或「一路推估至本金歸零／SYS_04 99 年上限」）。
 * 4. 徹底修復未來空值期數（actualBalance=0 / actualDate=""）被跳過導致「新增 0」之 Bug；日期 100% 統一跟隨各合約在 SYS_09 自身的計息天數與遇週末規則。
 * 5. 新增使用者自訂「還本排程設定」（定期定額還本＋跨合約沖銷優先順序＋選配連動讀取 SYS_04 Cat13 未來未結還本不重寫），動態滾算剩餘本金讓後續 +180 天利息自動遞減，歸零即自動停息並清理多餘未鎖定預估。
 * 6. 嚴守 SYS_04 零侵入原則，所有彈窗不使用 backdrop-filter: blur。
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

    // ==================== 串接設定預設與無損遷移 (v3.10) ====================
    function createDefaultSyncConfig() {
        return {
            schemaVer: 2,
            syncToSys04Enabled: false,             // 開關 A：總串接開關（預設關閉）
            autoForecast180Enabled: true,          // 開關 B：+180 天未來預估利息連續彈入
            forecastHorizonMode: 'contract',       // 'contract' | 'until_zero_99yr'
            syncStartDate: '',                     // 選填篩選欄，預設空白＝不限日期
            skipClosedMonths: true,                // 自動略過 SYS_04「🔒 已結」月份（預設開啟）
            conflictStrategy: 'ask',               // 'ask' | 'overwrite' | 'skip' | 'append'
            syncMode: 'preview',                   // 'preview' | 'auto'
            syncInterest: true,
            syncDrawdown: true,
            syncRepay: true,
            readSys04Cat13Repays: false,           // 選配：連動讀取 SYS_04 Cat13 未來未結還本排程納入扣本金
            sys04Cat13AllocationOrder: 'rate_desc', // 'rate_desc' | 'contract_order' | 'balance_asc'
            repayPlans: [],                        // 使用者自訂定期定額還本排程
            lastSyncAt: '',
            lastSyncSummary: ''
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
            allocationOrder: ['rate_desc', 'contract_order', 'balance_asc'].includes(rp.allocationOrder) ? rp.allocationOrder : 'rate_desc'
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
        // 從 v3.09 (schemaVer < 2) 平滑升級：若先前非使用者自訂起日，自動清空預設今日切分門檻改為不限日期
        if ((Number(c.schemaVer) || 1) < 2) {
            if (c.startMode !== 'custom') {
                c.syncStartDate = '';
            }
            delete c.startMode;
            delete c.deferHoliday;
            c.schemaVer = 2;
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
        if (typeof c.readSys04Cat13Repays !== 'boolean') c.readSys04Cat13Repays = false;
        if (!['rate_desc', 'contract_order', 'balance_asc'].includes(c.sys04Cat13AllocationOrder)) c.sys04Cat13AllocationOrder = 'rate_desc';
        if (!Array.isArray(c.repayPlans)) c.repayPlans = [];
        else c.repayPlans = c.repayPlans.map(normalizeRepayPlan).filter(Boolean);
        if (typeof c.lastSyncAt !== 'string') c.lastSyncAt = '';
        if (typeof c.lastSyncSummary !== 'string') c.lastSyncSummary = '';
        if (typeof c.pendingConflictCount !== 'number' || isNaN(c.pendingConflictCount)) c.pendingConflictCount = 0;
        return c;
    }

    function getEffectiveStartDate(cfg) {
        if (!cfg || !cfg.syncStartDate) return null;
        return parseIsoDate(cfg.syncStartDate) ? cfg.syncStartDate.trim() : null;
    }

    // ==================== 讀寫 SYS_04 儲存與多帳本解析 ====================
    async function loadSys04Payload() {
        let raw = null;
        try {
            if (global.AppStorage && typeof global.AppStorage.getItem === 'function') {
                raw = await global.AppStorage.getItem(SYS04_STORAGE_KEY);
            }
        } catch (e) {}
        if (raw === null || raw === undefined) {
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
        // 同步快速讀取 localStorage（用於 SYS_09 歷程表即時預估渲染，不阻塞 UI）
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
        const serialized = JSON.stringify(sys04);
        try {
            if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                await global.AppStorage.setItem(SYS04_STORAGE_KEY, serialized);
            } else {
                localStorage.setItem(SYS04_STORAGE_KEY, serialized);
            }
        } catch (e) {
            localStorage.setItem(SYS04_STORAGE_KEY, serialized);
        }
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_09_SYNC', timestamp: Date.now() });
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

    // ==================== 動態剩餘本金滾算引擎（多合約＋還本排程＋分段計息＋歸零停息） ====================
    function isRowExplicitlyActual(row, idx) {
        if (!row) return false;
        if (idx === 0) return true;
        const hasActDate = !!parseIsoDate(row.actualDate);
        const hasActInt = row.actualInterest !== '' && row.actualInterest !== null && row.actualInterest !== undefined && Number(row.actualInterest) > 0;
        return Boolean(row.settled || (hasActDate && hasActInt));
    }

    function getExplicitPositiveBalance(row, idx) {
        if (!row) return null;
        // 關鍵修復：未來空白列常見 actualBalance === 0 或 ""，絕不可把未填寫的 0 當成「本金已歸零」
        const val = row.actualBalance;
        if (val === '' || val === null || val === undefined) return null;
        const num = Number(val);
        if (isNaN(num)) return null;
        if (num > 0) {
            // 僅當該列為第 1 期，或已有實際日期／實繳標記時，才視為明確輸入之實績餘額
            if (idx === 0 || row.settled || parseIsoDate(row.actualDate)) return Math.round(num);
        }
        return null;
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
        if (order === 'contract_order') return '依合約順序';
        if (order === 'balance_asc') return '依餘額小→大';
        return '依利率高→低';
    }

    /**
     * 核心推演引擎：同時對所有獨立質押合約做時間軸動態滾算：
     * - 每個合約依其自身 scheduleRule (+179/+180 天、提前至週五/順延至週一/日曆) 展開每期日期
     * - 納入：(1) 各合約單筆 repayRecords、(2) 使用者自訂定期定額 repayPlans、(3) 選配 SYS_04 Cat13 未來未結還本
     * - 在計息區間內發生還本時以「分段實際天數計息」精算該期預估利息，並即時扣減剩餘本金
     * - 剩餘本金歸零後自動停息
     */
    function computeAllContractsProjection(stateObj, sys04) {
        const cfg = ensureSyncConfig(stateObj);
        const pledges = Array.isArray(stateObj && stateObj.pledges) ? stateObj.pledges : [];
        const rule = (stateObj && stateObj.scheduleRule) ? stateObj.scheduleRule : { dayMode: 'inclusive', weekendRule: 'prev_biz' };
        // 依使用者規格：預設 365 天制（若使用者於 SYS_09 明確選 365 或未設則採 365；選 360 則跟隨 360）
        const dayBasis = (Number(stateObj && stateObj.interestDayBasis) === 360) ? 360 : 365;
        const sys04StartYear = (sys04 && parseInt(sys04.startYear, 10)) || new Date().getFullYear();
        const maxSys04Date = `${sys04StartYear + 98}-12-31`;
        const today = todayIso();

        // 1. 建立各合約初始資料與期程日期序列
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
            const rawSched = Array.isArray(pledge.schedule) ? pledge.schedule : [];
            const closedAtPeriod = Number(pledge.closedAtPeriod) || 0;

            const p0 = rawSched[0] || { period: 1, estDate: '2025-01-01', actualDate: '2025-01-01' };
            const startDate = (parseIsoDate(p0.actualDate) ? String(p0.actualDate).trim() : (parseIsoDate(p0.estDate) ? String(p0.estDate).trim() : '2025-01-01'));
            const p0ExplicitBal = getExplicitPositiveBalance(p0, 0);
            const initPrincipal = p0ExplicitBal !== null ? p0ExplicitBal : Math.max(0, borrow - initRepay);

            // 展開合約期程（完全遵循 SYS_09 自身規則）
            const targetMaxPeriods = cfg.forecastHorizonMode === 'until_zero_99yr'
                ? 220
                : Math.max(2, rawSched.length || ((parseInt(pledge.planYears, 10) || 20) * 2));

            const periods = [];
            let prevBaseDate = startDate;
            periods.push({
                period: 1,
                idx: 0,
                estDate: parseIsoDate(p0.estDate) ? String(p0.estDate).trim() : startDate,
                actualDate: parseIsoDate(p0.actualDate) ? String(p0.actualDate).trim() : startDate,
                effectiveDate: startDate,
                rawRow: p0,
                isActual: true
            });

            for (let idx = 1; idx < targetMaxPeriods; idx++) {
                const periodNum = idx + 1;
                if (closedAtPeriod > 0 && periodNum > closedAtPeriod) break;
                const rawRow = rawSched[idx] || null;
                const computedEst = calcNextDateBySys09Rule(prevBaseDate, rule);
                if (!computedEst) break;
                // 若既有排程表有 estDate，且與推算一致或尚未展開完，一律用 computedEst（當 prev 有 actualDate 時精準連動）
                const estDate = computedEst;
                if (cfg.forecastHorizonMode === 'until_zero_99yr' && estDate > maxSys04Date) break;

                const isAct = isRowExplicitlyActual(rawRow, idx);
                const actDate = (rawRow && parseIsoDate(rawRow.actualDate)) ? String(rawRow.actualDate).trim() : '';
                const effDate = (isAct && actDate) ? actDate : estDate;

                periods.push({
                    period: periodNum,
                    idx,
                    estDate,
                    actualDate: actDate,
                    effectiveDate: effDate,
                    rawRow,
                    isActual: isAct
                });

                prevBaseDate = actDate || estDate;
                if (effDate > globalMaxDate && effDate <= maxSys04Date) {
                    globalMaxDate = effDate;
                }
            }

            const ls = {
                pledge,
                loanId,
                title,
                orderIdx,
                borrow,
                initRepay,
                rate,
                startDate,
                initPrincipal,
                balance: initPrincipal,
                closedAtPeriod,
                periods,
                periodResults: new Map(), // periodNum -> result obj
                appliedRepays: []         // 實際扣抵本金後的還本紀錄（供分段計息與寫入 Cat13）
            };
            loanStates.push(ls);
            loanById.set(loanId, ls);
        });

        if (globalMaxDate > maxSys04Date) globalMaxDate = maxSys04Date;

        // 2. 彙整全合約還本事件流（單筆 repayRecords + 定期定額 repayPlans + 選配 SYS_04 Cat13）
        const repayEvents = [];

        // (a) 各合約既有的單筆不定期還本 repayRecords
        loanStates.forEach(ls => {
            const recs = Array.isArray(ls.pledge.repayRecords) ? ls.pledge.repayRecords : [];
            recs.forEach(r => {
                if (!r || !r.id) return;
                const amt = Math.round(Math.max(0, Number(r.amount) || 0));
                const d = r.date ? String(r.date).trim() : '';
                if (amt <= 0 || !parseIsoDate(d)) return;
                repayEvents.push({
                    date: d,
                    amount: amt,
                    source: 'repayRecord',
                    targetScope: 'specific',
                    targetLoanId: ls.loanId,
                    repayId: String(r.id),
                    title: (r.title && String(r.title).trim()) ? String(r.title).trim() : '',
                    writeToSys04: true,
                    prioritySort: 1
                });
            });
        });

        // (b) 使用者自訂定期定額還本排程 repayPlans
        (cfg.repayPlans || []).forEach(plan => {
            if (!plan || !plan.enabled || plan.amount <= 0 || !parseIsoDate(plan.startDate)) return;
            const stepMonths = freqToMonths(plan.frequency);
            const endBound = (plan.endDate && parseIsoDate(plan.endDate) && plan.endDate < globalMaxDate)
                ? plan.endDate
                : globalMaxDate;
            let seq = 0;
            let guard = 0;
            while (guard < 1200) {
                const d = addMonthsIso(plan.startDate, seq * stepMonths);
                if (!d || d > endBound) break;
                seq++;
                guard++;
                repayEvents.push({
                    date: d,
                    amount: plan.amount,
                    source: 'repayPlan',
                    planId: plan.id,
                    seq,
                    title: plan.title || `${freqLabel(plan.frequency)}定期還本`,
                    targetScope: plan.targetScope,
                    targetLoanId: plan.targetLoanId,
                    allocationOrder: plan.allocationOrder,
                    writeToSys04: true,
                    prioritySort: 2
                });
            }
        });

        // (c) 選配：連動讀取 SYS_04 Cat13 既有的未來未結還本排程（絕不反向寫回 SYS_04）
        if (cfg.readSys04Cat13Repays && sys04) {
            const bucket = resolveSys04TargetBucket(sys04);
            Object.keys(bucket.detailsData || {}).forEach(key => {
                const m = key.match(/^Y(\d+)_M(\d+)_Cat13$/);
                if (!m) return;
                const mk = `Y${m[1]}_M${m[2]}`;
                if (bucket.closedMonths && bucket.closedMonths[mk]) return; // 已結帳月份不重複當未來排程
                const arr = bucket.detailsData[key];
                if (!Array.isArray(arr)) return;
                arr.forEach((it, i) => {
                    if (!it) return;
                    if (it.sourceRef && String(it.sourceRef).startsWith('SYS_09:')) return; // 避免把 SYS_09 寫入的自己又讀回
                    const amt = Math.round(Math.max(0, Number(it.amount) || 0));
                    const d = it.date ? String(it.date).trim() : '';
                    if (amt <= 0 || !parseIsoDate(d)) return;
                    if (d < today) return; // 僅讀取未來未結排程
                    repayEvents.push({
                        date: d,
                        amount: amt,
                        source: 'sys04Cat13',
                        title: it.item || 'SYS_04 Cat13 還本排程',
                        targetScope: 'priority',
                        targetLoanId: '',
                        allocationOrder: cfg.sys04Cat13AllocationOrder || 'rate_desc',
                        writeToSys04: false,
                        prioritySort: 3
                    });
                });
            });
        }

        // 3. 建立全域時間軸事件（結合「還本事件」與「各合約期次邊界」），確保跨合約沖銷順序 100% 精確
        const timeline = [];
        repayEvents.forEach((ev, idx) => {
            timeline.push({ kind: 'repay', date: ev.date, sortOrder: 10 + (ev.prioritySort || 0), seq: idx, ev });
        });
        loanStates.forEach(ls => {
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

        // 每個合約維護「自上期結算日起的本金變動段」以做分段實際天數計息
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

        const sortLoansByOrder = (activeLoans, orderMode) => {
            const list = [...activeLoans];
            if (orderMode === 'contract_order') {
                list.sort((a, b) => a.orderIdx - b.orderIdx);
            } else if (orderMode === 'balance_asc') {
                list.sort((a, b) => (a.balance - b.balance) || (b.rate - a.rate) || (a.orderIdx - b.orderIdx));
            } else {
                // rate_desc
                list.sort((a, b) => (b.rate - a.rate) || (a.orderIdx - b.orderIdx));
            }
            return list;
        };

        // 彙總每次定期定額還本實際扣抵紀錄（用於寫入 SYS_04 Cat13，追蹤碼格式 SYS_09:repayPlan:<planId>:<YYYY-MM>）
        const appliedPlanRepaysMap = new Map(); // key = `${planId}:${YYYY-MM}` -> { planId, ym, date, amount, title, loanTitles: [] }

        // 執行時間軸滾算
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
                    targets = sortLoansByOrder(eligible, ev.allocationOrder || 'rate_desc');
                }
                let remaining = ev.amount;
                targets.forEach(ls => {
                    if (remaining <= 0 || ls.balance <= 0) return;
                    // 先結算至還本日當天的利息，再扣減本金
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
                                    title: ev.title || '定期定額還本',
                                    loanTitles: []
                                });
                            }
                            const rec = appliedPlanRepaysMap.get(aggKey);
                            rec.amount += applied;
                            if (!rec.loanTitles.includes(ls.title)) rec.loanTitles.push(ls.title);
                        }
                    }
                });
            } else if (item.kind === 'period') {
                const { ls, per, prevPer } = item;
                const cur = accCursorByLoan.get(ls.loanId);
                accrueLoanUpTo(ls, per.effectiveDate);

                const daysTotal = Math.max(1, diffDays(prevPer.effectiveDate, per.effectiveDate));
                const estInterest = Math.round(cur.accruedExact);
                const startBal = cur.periodStartBalance;
                const endBal = ls.balance;

                const explicitActualInt = (per.rawRow && per.rawRow.actualInterest !== '' && per.rawRow.actualInterest !== null && per.rawRow.actualInterest !== undefined && Number(per.rawRow.actualInterest) > 0)
                    ? Math.round(Number(per.rawRow.actualInterest))
                    : 0;
                const explicitBal = getExplicitPositiveBalance(per.rawRow, per.idx);

                const stoppedAtZero = (!per.isActual && startBal <= 0 && endBal <= 0 && estInterest <= 0);
                const finalAmount = (per.isActual && explicitActualInt > 0) ? explicitActualInt : estInterest;

                ls.periodResults.set(per.period, {
                    period: per.period,
                    cycleNum: Math.max(1, per.period - 1),
                    estDate: per.estDate,
                    actualDate: per.actualDate,
                    effectiveDate: per.effectiveDate,
                    prevDate: prevPer.effectiveDate,
                    days: daysTotal,
                    startBalance: startBal,
                    endBalance: explicitBal !== null ? explicitBal : endBal,
                    periodRepaid: cur.periodRepaidTotal,
                    estInterest,
                    finalAmount,
                    isActual: per.isActual,
                    stoppedAtZero,
                    rawRow: per.rawRow
                });

                // 若該已實繳期數有明確輸入實際餘額，往後從該實績餘額繼續滾算
                if (per.isActual && explicitBal !== null) {
                    ls.balance = explicitBal;
                }
                // 重置下一期累加器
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
            dayBasis,
            sys04StartYear,
            maxSys04Date
        };
    }

    // ==================== 候選事件產生器（含開關 B 控制、歸零停息、合約規則對齊） ====================
    function buildCandidatesFromProjection(stateObj, projection) {
        const cfg = ensureSyncConfig(stateObj);
        const candidates = [];
        const today = todayIso();

        projection.loanStates.forEach(ls => {
            const { loanId, title, borrow, startDate } = ls;

            // 1. 借款撥款入帳 (Cat12: 質押本金借出(現金流入))
            if (cfg.syncDrawdown && borrow > 0 && parseIsoDate(startDate)) {
                candidates.push({
                    kind: 'drawdown',
                    loanId,
                    loanTitle: title,
                    catIdx: CAT_PLE_BORROW,
                    catName: '質押本金借出(現金流入)',
                    sourceRef: `SYS_09:${loanId}:drawdown`,
                    date: startDate,
                    amount: Math.round(borrow),
                    item: `[質押撥款] ${title}`,
                    category: '借貸還款',
                    syncStatus: startDate <= today ? 'actual' : 'forecast',
                    estimatedDate: startDate,
                    estimatedAmount: Math.round(borrow),
                    lockOnWrite: false
                });
            }

            // 2. 實質還本 (Cat13: 質押本金還款(現金流出)) — 單筆臨時還款（定期還本排程於下方統一依 SYS_09:repayPlan:<planId>:<YYYY-MM> 寫入）
            if (cfg.syncRepay && Array.isArray(ls.appliedRepays)) {
                ls.appliedRepays.forEach(rep => {
                    if (!rep.writeToSys04 || rep.source !== 'repayRecord' || rep.amount <= 0 || !parseIsoDate(rep.date)) return;
                    const noteSuffix = rep.title ? ` · ${rep.title}` : '';
                    candidates.push({
                        kind: 'repay',
                        loanId,
                        loanTitle: title,
                        catIdx: CAT_PLE_REPAY,
                        catName: '質押本金還款(現金流出)',
                        sourceRef: `SYS_09:${loanId}:repay:${rep.repayId}`,
                        date: rep.date,
                        amount: Math.round(rep.amount),
                        item: `[質押還本] ${title}${noteSuffix}`,
                        category: '借貸還款',
                        syncStatus: rep.date <= today ? 'actual' : 'forecast',
                        estimatedDate: rep.date,
                        estimatedAmount: Math.round(rep.amount),
                        lockOnWrite: false
                    });
                });
            }

            // 3. 質押利息還款 (Cat11: 質押利息還款) — 依開關 B 決定是否連續彈入未來預估期數
            if (cfg.syncInterest && ls.rate > 0) {
                ls.periodResults.forEach(pr => {
                    if (pr.stoppedAtZero || pr.finalAmount <= 0) return;
                    // 若開關 B 關閉，僅同步已實繳 (isActual) 之期數，不自動展開未來 forecast
                    if (!pr.isActual && !cfg.autoForecast180Enabled) return;

                    const origEstDate = (pr.rawRow && pr.rawRow.origEstimatedDate) ? pr.rawRow.origEstimatedDate : pr.estDate;
                    const origEstAmt = (pr.rawRow && Number(pr.rawRow.origEstimatedAmount) > 0)
                        ? Math.round(Number(pr.rawRow.origEstimatedAmount))
                        : pr.estInterest;

                    candidates.push({
                        kind: 'interest',
                        loanId,
                        loanTitle: title,
                        period: pr.period,
                        cycleNum: pr.cycleNum,
                        catIdx: CAT_PLE_INTEREST,
                        catName: '質押利息還款',
                        sourceRef: `SYS_09:${loanId}:interest:cycle_${pr.cycleNum}`,
                        date: pr.effectiveDate,
                        amount: pr.finalAmount,
                        item: `[質押利息] ${title} · 第${pr.cycleNum}期${pr.isActual ? ' (實績)' : ' (預估)'}`,
                        category: '借貸還款',
                        syncStatus: pr.isActual ? 'actual' : 'forecast',
                        estimatedDate: origEstDate,
                        estimatedAmount: origEstAmt,
                        lockOnWrite: pr.isActual
                    });
                });
            }
        });

        // 4. 定期本金還款排程 (Cat13: 質押本金還款(現金流出)) — 追蹤碼格式 SYS_09:repayPlan:<planId>:<YYYY-MM>，標記 forecast（歸零自動停止）
        if (cfg.syncRepay && Array.isArray(projection.appliedPlanRepays)) {
            projection.appliedPlanRepays.forEach(pr => {
                if (!pr || pr.amount <= 0 || !parseIsoDate(pr.date)) return;
                const loanDesc = (pr.loanTitles && pr.loanTitles.length > 0) ? ` · ${pr.loanTitles.join('＋')}` : '';
                candidates.push({
                    kind: 'repayPlan',
                    loanId: '',
                    loanTitle: (pr.loanTitles || []).join('＋'),
                    catIdx: CAT_PLE_REPAY,
                    catName: '質押本金還款(現金流出)',
                    sourceRef: `SYS_09:repayPlan:${pr.planId}:${pr.ym}`,
                    date: pr.date,
                    amount: Math.round(pr.amount),
                    item: `[質押還本] ${pr.title}${loanDesc} (預估)`,
                    category: '借貸還款',
                    syncStatus: 'forecast',
                    estimatedDate: pr.date,
                    estimatedAmount: Math.round(pr.amount),
                    lockOnWrite: false
                });
            });
        }

        return candidates;
    }

    // ==================== 差異規劃引擎（已結帳保護＋舊手動資料衝突偵測＋孤兒清理） ====================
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
        const effectiveStart = getEffectiveStartDate(cfg); // 預設 null（不限日期）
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
        const conflictCellsMap = new Map(); // cellKey -> { key, billingMonth, catIdx, catName, manualCount, manualAmount, items }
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
                if (!isForcedSettle && (exEntry.manualLocked === true || exEntry.syncStatus === 'actual')) {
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
                    category: exEntry.category || cand.category,
                    item: cand.item,
                    amount: cand.amount,
                    sourceRef: cand.sourceRef,
                    syncStatus: cand.syncStatus,
                    manualLocked: cand.lockOnWrite ? true : false,
                    estimatedDate: exEntry.estimatedDate || cand.estimatedDate,
                    estimatedAmount: Number(exEntry.estimatedAmount) > 0 ? Math.round(Number(exEntry.estimatedAmount)) : cand.estimatedAmount
                };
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

            // 尚不存在於 SYS_04：檢查選填起始日（預設 null 不限制）與已結帳月份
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
            toAdd.push({
                candidate: cand,
                toKey: coord.key,
                hasManualConflict,
                newEntry
            });
        });

        // 清理已歸零停息／已結案／已關閉排程之「未鎖定 forecast」孤兒預估（絕不動實績、手動鎖定、已結月份）
        existingMap.forEach((locs, ref) => {
            if (activeRefSet.has(ref)) return;
            locs.forEach(loc => {
                const e = loc.entry;
                if (!e || e.manualLocked === true || e.syncStatus === 'actual') return;
                const mk = `Y${loc.yIdx}_M${loc.mIdx}`;
                if (protectClosed && bucket.closedMonths[mk]) return;
                const parts = ref.split(':');
                const seg1 = parts[1];
                const seg2 = parts[2];
                // 清理定期還本排程之歸零後／停用後未鎖定預估（支援新版 SYS_09:repayPlan:<planId>:<YYYY-MM> 與舊版 plan_）
                if (seg1 === 'repayPlan' && cfg.syncRepay) {
                    toRemoveOrphan.push({ sourceRef: ref, fromKey: loc.key, entry: e });
                    return;
                }
                if (!activeLoanIds.has(seg1)) return;
                if (seg2 === 'interest' && cfg.syncInterest) {
                    toRemoveOrphan.push({ sourceRef: ref, fromKey: loc.key, entry: e });
                } else if (seg2 === 'repay' && cfg.syncRepay && String(parts[3] || '').startsWith('plan_')) {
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

        const conflictKeysSet = new Set((plan.conflicts || []).map(c => c.key));
        const purgedManualKeys = new Set();

        const removeByRef = (ref, allowLocked) => {
            Object.keys(details).forEach(k => {
                const arr = details[k];
                if (!Array.isArray(arr)) return;
                const next = arr.filter(it => {
                    if (!it || String(it.sourceRef) !== ref) return true;
                    if (!allowLocked && (it.manualLocked === true || it.syncStatus === 'actual')) return true;
                    return false;
                });
                if (next.length === 0) delete details[k];
                else if (next.length !== arr.length) details[k] = next;
            });
        };

        const handleManualConflictBeforeWrite = (toKey) => {
            if (!conflictKeysSet.has(toKey)) return true; // 無衝突，正常寫入
            if (strategy === 'skip') return false;        // 略過保留：不動該格既有舊資料
            if (strategy === 'overwrite' && !purgedManualKeys.has(toKey)) {
                purgedManualKeys.add(toKey);
                const arr = details[toKey];
                if (Array.isArray(arr)) {
                    const kept = arr.filter(it => !!(it && it.sourceRef));
                    if (kept.length === 0) delete details[toKey];
                    else details[toKey] = kept;
                }
            }
            return true; // overwrite / append 繼續寫入 SYS_09 紀錄
        };

        let added = 0;
        let updated = 0;
        let removed = 0;
        let skippedConflict = 0;

        // 1. 清理已歸零停息／結案之未鎖定預估
        plan.toRemoveOrphan.forEach(item => {
            removeByRef(item.sourceRef, false);
            removed++;
        });

        // 2. 更新／跨月原地搬移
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

        // 3. 新增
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

    // ==================== 供 SYS_09 歷程表使用的即時預估預覽 ====================
    let _lastPreviewCache = null;
    function getContractSchedulePreview(pledgeId, stateOverride = null) {
        const st = stateOverride || getState();
        if (!st) return null;
        try {
            const s04 = loadSys04PayloadSyncCached();
            const proj = computeAllContractsProjection(st, s04);
            _lastPreviewCache = proj;
            const ls = proj.loanById.get(String(pledgeId));
            return ls ? ls.periodResults : null;
        } catch (e) {
            return null;
        }
    }

    // ==================== 主流程入口（預覽 / 直接執行 / 單筆實繳展延 + 防重入迴圈鎖） ====================
    let _hostHooks = null;
    let _autoSyncTimer = null;
    let _isSyncRunning = false;
    let _suppressAutoSyncCount = 0;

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
        const pendingEl = document.getElementById('s09PendingConflictBanner');
        if (pendingEl) {
            if (cfg.pendingConflictCount > 0) {
                pendingEl.style.display = 'block';
                pendingEl.textContent = `⚠ 背景自動同步偵測到 ${cfg.pendingConflictCount} 個月份有舊手動衝突已先安全略過，點擊「立即同步」可三選一處理。`;
            } else {
                pendingEl.style.display = 'none';
                pendingEl.textContent = '';
            }
        }
    }

    async function runSyncNow(options = {}) {
        if (_isSyncRunning && options.isBackgroundAuto) return null;
        const st = getState();
        if (!st) return null;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncToSys04Enabled && !options.ignoreDisabled) {
            if (!options.silent) notifyToast('請先開啟「開關 A｜啟動 SYS_09 → SYS_04 串接」', 'info');
            return null;
        }
        _isSyncRunning = true;
        try {
            const sys04 = await loadSys04Payload();
            const plan = planSync(st, sys04, options);

            const isBgAuto = !!options.isBackgroundAuto;
            const hasUnresolvedConflict = plan.conflicts.length > 0 && cfg.conflictStrategy === 'ask' && !options.conflictStrategy;

            // 背景自動同步模式：若偏好為「每次預覽三選一」且遇到衝突，不彈窗打擾也不重設下拉選單，安全略過衝突格並於狀態列提示
            if (isBgAuto && hasUnresolvedConflict) {
                cfg.pendingConflictCount = plan.conflicts.length;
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
            cfg.pendingConflictCount = 0;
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
        if (!options.isBackgroundAuto) {
            cfg.pendingConflictCount = 0;
        }
        const now = new Date();
        cfg.lastSyncAt = `${todayIso()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const skipTot = res.skipped.beforeStart + res.skipped.lockedOrActual + res.skipped.closedMonth + res.skippedConflict;
        cfg.lastSyncSummary = `新增 ${res.added}・更新/搬移 ${res.updated}${res.removed ? `・清理 ${res.removed}` : ''}・略過 ${skipTot}`;
        // 關鍵修復：skipAutoSync: true 避免存檔回呼無限重觸發 scheduleAutoSyncIfEnabled()！
        await persistSys09State(true, { skipAutoSync: true });
        if (options.preservePanelDom) {
            updateSyncPanelStatusOnly();
        } else {
            renderSyncPanel();
        }
        if (!options.silent) {
            if (hasChanges) {
                notifyToast(`✅ SYS_04 同步完成：新增 ${res.added} 筆、更新/搬移 ${res.updated} 筆${res.removed ? `、清理歸零預估 ${res.removed} 筆` : ''}（略過保護 ${skipTot} 筆）`, 'success');
            } else {
                notifyToast(`ℹ️ SYS_04 皆已為最新狀態（保護略過 ${skipTot} 筆，未異動 ${res.skipped.unchanged} 筆）`, 'info');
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
        if (idx < 1) return { ok: false, error: '找不到對應繳息期數（僅第 2 期起為繳息期）' };

        const row = pledge.schedule[idx];
        const prevRow = pledge.schedule[idx - 1];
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
        if (typeof payload.note === 'string' && payload.note.trim()) {
            row.note = payload.note.trim();
        } else if (!row.note) {
            row.note = rolloverNext ? `已實繳並展延 (${actualDate})` : `已實繳結案 (${actualDate})`;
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

        await persistSys09State(true);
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
                `✅ 已登記第 ${cycleNum} 期實繳（${actualDate} · ${fmtMoney(actualAmount)}）並原地轉正至 SYS_04` +
                (rolloverNext && nextDateTxt ? `；下一期預估日已自 ${actualDate} 起算為 ${nextDateTxt}` : '；本合約已標記結案不再產生後續預估'),
                'success'
            );
        } else {
            notifyToast(`✅ 已登記第 ${cycleNum} 期實繳（${actualDate} · ${fmtMoney(actualAmount)}）於 SYS_09`, 'success');
        }

        return {
            ok: true,
            sourceRef: targetRef,
            actualDate,
            actualAmount,
            rolloverNext,
            nextEstDate: (rolloverNext && pledge.schedule[idx + 1]) ? pledge.schedule[idx + 1].estDate : '',
            syncRes
        };
    }

    // ==================== UI：v3.10 雙主開關控制面板＋還本排程設定＋三選一衝突預覽（無 backdrop-filter: blur） ====================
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
                gap: 12px;
                font-size: 12px;
                color: #222e27;
            }
            .s09-sync-grid {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
                gap: 10px;
            }
            .s09-sync-box {
                background: #ffffff;
                border: 1px solid #dfd8cc;
                border-radius: 8px;
                padding: 10px 12px;
                display: flex;
                flex-direction: column;
                gap: 7px;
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
            .s09-switch {
                position: relative;
                display: inline-flex;
                align-items: center;
                gap: 7px;
                cursor: pointer;
                font-weight: 700;
                font-size: 12px;
                user-select: none;
            }
            .s09-switch input { width: 15px; height: 15px; accent-color: #c86f28; cursor: pointer; }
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
                padding: 7px 12px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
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
        const activeRepayPlans = (cfg.repayPlans || []).filter(p => p.enabled && p.amount > 0);
        const activeRepayPlanCount = activeRepayPlans.length;
        const pledges = Array.isArray(st.pledges) ? st.pledges : [];
        const formatPlanSummary = (p) => {
            const targetDesc = p.targetScope === 'specific'
                ? `指定：${(pledges.find(x => String(x.id) === String(p.targetLoanId))?.title) || '指定合約'}`
                : `優先：${orderLabel(p.allocationOrder)}`;
            return `${freqLabel(p.frequency)}還 ${fmtMoney(p.amount)}｜${targetDesc}`;
        };
        const repaySummaryText = activeRepayPlans.length > 0
            ? activeRepayPlans.slice(0, 2).map(formatPlanSummary).join('；') + (activeRepayPlans.length > 2 ? `…（共 ${activeRepayPlans.length} 組）` : '')
            : '尚未設定定期還本排程';
        const rule = st.scheduleRule || { dayMode: 'inclusive', weekendRule: 'prev_biz' };
        const ruleLabel = (rule.dayMode === 'exclusive' ? '+180天' : '+179天(含當日180天)') + ' · ' +
            (rule.weekendRule === 'prev_biz' ? '遇週末提前至週五' : (rule.weekendRule === 'next_biz' ? '遇週末順延至週一' : '純照日曆天數'));

        host.innerHTML = `
            <div class="s09-sync-panel" id="sys09Sys04SyncPanel">
                <div class="s09-sync-head">
                    <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;">
                        <span style="font-family:monospace;font-size:11px;color:#f5c28b;">SYNC // SYS_09 → SYS_04</span>
                        <strong style="font-size:13.5px;">🔗 單向串接至「SYS_04 99年個人現金流流水帳」</strong>
                        <span class="s09-sync-pill ${on ? 'is-on' : 'is-off'}" id="s09SyncStatusPill">${on ? '● 已啟用' : '○ 未啟用（預設關閉）'}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <label class="s09-switch" style="color:#fff;">
                            <input type="checkbox" id="s09SyncEnabledToggle" ${on ? 'checked' : ''} />
                            <span>開關 A｜啟動串接</span>
                        </label>
                        <button type="button" id="s09OpenRepayPlansBtn" class="s09-btn-ghost" style="padding:5px 10px;font-size:11.5px;">
                            💰 設定／編輯還本排程${activeRepayPlanCount > 0 || cfg.readSys04Cat13Repays ? ` (${activeRepayPlanCount + (cfg.readSys04Cat13Repays ? 1 : 0)})` : ''}
                        </button>
                        ${on ? `<button type="button" id="s09SyncNowBtn" class="s09-btn-amber">🔄 立即同步至 SYS_04</button>` : ''}
                    </div>
                </div>
                <div class="s09-sync-body" style="${on ? '' : 'display:none;'}" id="s09SyncBody">
                    <div class="s09-sync-grid">
                        <div class="s09-sync-box">
                            <div style="font-weight:800;color:#2d3e34;">1. 開關 B｜+180 天未來預估利息連續彈入</div>
                            <label style="display:flex;align-items:center;gap:7px;cursor:pointer;font-weight:700;color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;padding:6px 8px;border-radius:6px;">
                                <input type="checkbox" id="s09AutoForecast180Toggle" ${cfg.autoForecast180Enabled ? 'checked' : ''} style="width:15px;height:15px;accent-color:#c86f28;" />
                                <span>自動連續彈入全合約未來 +180 天預估利息</span>
                            </label>
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span style="font-size:11.5px;color:#475569;font-weight:700;">推估上限：</span>
                                <select id="s09ForecastHorizonSelect" style="flex:1;min-width:160px;border:1px solid #cbd5e1;border-radius:6px;padding:4px 7px;font-size:11.5px;background:#fff;" ${cfg.autoForecast180Enabled ? '' : 'disabled'}>
                                    <option value="contract" ${cfg.forecastHorizonMode === 'contract' ? 'selected' : ''}>跟隨各合約規劃年數</option>
                                    <option value="until_zero_99yr" ${cfg.forecastHorizonMode === 'until_zero_99yr' ? 'selected' : ''}>一路推估至本金歸零／SYS_04 99 年上限</option>
                                </select>
                            </div>
                            <div style="font-size:11px;color:#64748b;line-height:1.45;">
                                📅 日期規則 100% 統一跟隨合約設定：<strong>${escHtml(ruleLabel)}</strong>（不衝突、兩邊日期完全一致）
                            </div>
                        </div>

                        <div class="s09-sync-box">
                            <div style="font-weight:800;color:#2d3e34;">2. 已結帳保護、舊資料衝突與同步項目</div>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:700;color:#166534;">
                                <input type="checkbox" id="s09SkipClosedChk" ${cfg.skipClosedMonths ? 'checked' : ''} />
                                <span>🔒 自動略過 SYS_04 已標記「已結」的月份</span>
                            </label>
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span style="font-size:11.5px;color:#475569;">僅同步此日期之後 (選填)：</span>
                                <input type="date" id="s09SyncStartDateInput" value="${escHtml(cfg.syncStartDate || '')}" style="border:1px solid #cbd5e1;border-radius:5px;padding:2px 6px;font-family:monospace;font-size:11.5px;" />
                                ${cfg.syncStartDate ? `<button type="button" id="s09ClearStartDateBtn" style="font-size:11px;padding:2px 6px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;cursor:pointer;">清空(不限)</button>` : `<span style="font-size:10.5px;color:#64748b;">(留空＝不限日期)</span>`}
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:8px;padding-top:4px;border-top:1px dashed #e2e8f0;">
                                <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                                    <input type="checkbox" id="s09ChkInterest" ${cfg.syncInterest ? 'checked' : ''} />
                                    <span>利息(Cat11)</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                                    <input type="checkbox" id="s09ChkDrawdown" ${cfg.syncDrawdown ? 'checked' : ''} />
                                    <span>撥款(Cat12)</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                                    <input type="checkbox" id="s09ChkRepay" ${cfg.syncRepay ? 'checked' : ''} />
                                    <span>實質還本(Cat13)</span>
                                </label>
                            </div>
                        </div>

                        <div class="s09-sync-box">
                            <div style="font-weight:800;color:#2d3e34;">3. 衝突策略、同步節奏與狀態</div>
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span style="font-size:11.5px;color:#475569;font-weight:700;">舊手動衝突：</span>
                                <select id="s09ConflictPrefSelect" style="flex:1;min-width:140px;border:1px solid #cbd5e1;border-radius:6px;padding:3px 6px;font-size:11.5px;background:#fff;">
                                    <option value="ask" ${cfg.conflictStrategy === 'ask' ? 'selected' : ''}>每次於預覽視窗三選一</option>
                                    <option value="overwrite" ${cfg.conflictStrategy === 'overwrite' ? 'selected' : ''}>覆蓋替換舊手動預估</option>
                                    <option value="skip" ${cfg.conflictStrategy === 'skip' ? 'selected' : ''}>略過保留既有舊資料</option>
                                    <option value="append" ${cfg.conflictStrategy === 'append' ? 'selected' : ''}>保留舊資料並追加</option>
                                </select>
                            </div>
                            <div style="display:flex;gap:10px;flex-wrap:wrap;">
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                                    <input type="radio" name="s09SyncMode" value="preview" ${cfg.syncMode === 'preview' ? 'checked' : ''} />
                                    <span>差異預覽後寫入</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                                    <input type="radio" name="s09SyncMode" value="auto" ${cfg.syncMode === 'auto' ? 'checked' : ''} />
                                    <span>存檔自動同步</span>
                                </label>
                            </div>
                            <div style="margin-top:auto;padding-top:6px;border-top:1px dashed #e2e8f0;font-size:11px;color:#475569;line-height:1.5;display:flex;flex-direction:column;gap:4px;">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:5px 7px;">
                                    <span id="s09RepaySummaryText" style="color:#1e293b;"><strong>定期還本：</strong>${escHtml(repaySummaryText)}${cfg.readSys04Cat13Repays ? ' ＋ 連動 SYS_04 Cat13' : ''}</span>
                                    <button type="button" id="s09BodyEditRepayPlansBtn" style="padding:2px 7px;border-radius:5px;border:1px solid #3b5245;background:#eef5f0;color:#1f4732;font-size:10.5px;font-weight:700;cursor:pointer;white-space:nowrap;">💰 設定／編輯</button>
                                </div>
                                <div id="s09LastSyncStatusLine">最近同步：${cfg.lastSyncAt ? `${escHtml(cfg.lastSyncAt)}（${escHtml(cfg.lastSyncSummary)}）` : '尚未執行同步'}</div>
                                <div id="s09PendingConflictBanner" style="display:${cfg.pendingConflictCount > 0 ? 'block' : 'none'};background:#fffbeb;border:1px solid #fcd34d;color:#92400e;border-radius:5px;padding:4px 7px;font-weight:700;">
                                    ${cfg.pendingConflictCount > 0 ? `⚠ 背景自動同步偵測到 ${cfg.pendingConflictCount} 個月份有舊手動衝突已先安全略過，點擊「立即同步」可三選一處理。` : ''}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // 綁定事件
        const toggleEl = document.getElementById('s09SyncEnabledToggle');
        if (toggleEl) {
            toggleEl.addEventListener('change', async (e) => {
                if (e.target.checked) {
                    cfg.syncToSys04Enabled = true;
                    await persistSys09State(true);
                    renderSyncPanel();
                    notifyToast('✅ 已開啟 SYS_09 → SYS_04 串接（預設全期不限日期＋自動保護「🔒 已結」月份）', 'success');
                } else {
                    e.target.checked = true;
                    openDisableSyncModal();
                }
            });
        }

        const repayBtn = document.getElementById('s09OpenRepayPlansBtn');
        if (repayBtn) repayBtn.addEventListener('click', () => openRepayPlansModal());
        const bodyRepayBtn = document.getElementById('s09BodyEditRepayPlansBtn');
        if (bodyRepayBtn) bodyRepayBtn.addEventListener('click', () => openRepayPlansModal());

        const nowBtn = document.getElementById('s09SyncNowBtn');
        if (nowBtn) nowBtn.addEventListener('click', () => runSyncNow({ forcePreview: cfg.syncMode === 'preview' }));

        const fcToggle = document.getElementById('s09AutoForecast180Toggle');
        if (fcToggle) {
            fcToggle.addEventListener('change', async () => {
                cfg.autoForecast180Enabled = !!fcToggle.checked;
                await persistSys09State(true, { skipAutoSync: true });
                renderSyncPanel();
                rerenderActiveScheduleOnly();
                scheduleAutoSyncIfEnabled();
            });
        }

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
                if (cfg.conflictStrategy !== 'ask') cfg.pendingConflictCount = 0;
                await persistSys09State(true, { skipAutoSync: true });
                updateSyncPanelStatusOnly();
                if (cfg.syncMode === 'auto' && cfg.conflictStrategy !== 'ask') {
                    scheduleAutoSyncIfEnabled();
                }
            });
        }

        host.querySelectorAll('input[name="s09SyncMode"]').forEach(radio => {
            radio.addEventListener('change', async () => {
                cfg.syncMode = radio.value === 'auto' ? 'auto' : 'preview';
                await persistSys09State(true, { skipAutoSync: true });
                renderSyncPanel();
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

    // ==================== 還本排程設定視窗（定期定額＋跨合約順序＋連動讀取 SYS_04 Cat13） ====================
    function openRepayPlansModal() {
        injectStylesOnce();
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        const pledges = Array.isArray(st.pledges) ? st.pledges : [];
        const modal = ensureModalBackdrop('sys09RepayPlansModal');

        const renderBody = () => {
            const loanOpts = pledges.map(p => `<option value="${escHtml(p.id)}">${escHtml(p.title || p.id)} (${Number(p.rate || 0).toFixed(2)}%)</option>`).join('');
            const rowsHtml = (cfg.repayPlans || []).map((plan, idx) => `
                <div style="background:#fff;border:1px solid #dfd8cc;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <label style="display:inline-flex;align-items:center;gap:6px;font-weight:700;cursor:pointer;">
                            <input type="checkbox" data-rp-idx="${idx}" data-rp-field="enabled" ${plan.enabled ? 'checked' : ''} style="accent-color:#16a34a;" />
                            <input type="text" data-rp-idx="${idx}" data-rp-field="title" value="${escHtml(plan.title)}" style="border:1px solid #cbd5e1;border-radius:5px;padding:3px 7px;font-size:12px;font-weight:700;width:170px;" />
                        </label>
                        <button type="button" data-rp-del="${idx}" class="s09-btn-danger" style="padding:3px 8px;font-size:11px;">刪除</button>
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:7px;font-size:11.5px;">
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">還本頻率</label>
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
                            <label style="display:block;color:#64748b;margin-bottom:2px;">沖銷範圍</label>
                            <select data-rp-idx="${idx}" data-rp-field="targetScope" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                <option value="priority" ${plan.targetScope === 'priority' ? 'selected' : ''}>跨合約自動依序沖銷</option>
                                <option value="specific" ${plan.targetScope === 'specific' ? 'selected' : ''}>套用於指定合約</option>
                            </select>
                        </div>
                        <div>
                            <label style="display:block;color:#64748b;margin-bottom:2px;">${plan.targetScope === 'specific' ? '指定合約' : '跨合約優先順序'}</label>
                            ${plan.targetScope === 'specific' ? `
                                <select data-rp-idx="${idx}" data-rp-field="targetLoanId" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                    ${pledges.map(p => `<option value="${escHtml(p.id)}" ${String(plan.targetLoanId) === String(p.id) ? 'selected' : ''}>${escHtml(p.title || p.id)}</option>`).join('')}
                                </select>
                            ` : `
                                <select data-rp-idx="${idx}" data-rp-field="allocationOrder" style="width:100%;border:1px solid #cbd5e1;border-radius:5px;padding:4px 6px;">
                                    <option value="rate_desc" ${plan.allocationOrder === 'rate_desc' ? 'selected' : ''}>依利率高→低（最省息）</option>
                                    <option value="contract_order" ${plan.allocationOrder === 'contract_order' ? 'selected' : ''}>依合約建立順序</option>
                                    <option value="balance_asc" ${plan.allocationOrder === 'balance_asc' ? 'selected' : ''}>依餘額小→大（快速消單）</option>
                                </select>
                            `}
                        </div>
                    </div>
                </div>
            `).join('');

            modal.innerHTML = `
                <div class="s09-modal-card" role="dialog" aria-modal="true" aria-label="還本排程設定">
                    <div class="s09-modal-head">
                        <strong>💰 還本排程設定（本金遞減 → 未來 +180 天利息自動降息至歸零停息）</strong>
                        <button type="button" id="s09RpCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div class="s09-modal-body" style="display:flex;flex-direction:column;gap:12px;">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                            <span style="font-size:12px;color:#475569;">單筆不定期還本可於各合約頁籤內新增；定期定額還本於此統一排程並即時連動全部合約降息。</span>
                            <button type="button" id="s09RpAddBtn" class="s09-btn-amber">➕ 新增定期定額還本</button>
                        </div>

                        <div style="display:flex;flex-direction:column;gap:8px;">
                            ${rowsHtml || `<div style="padding:14px;text-align:center;background:#fff;border:1px dashed #cbd5e1;border-radius:8px;color:#64748b;">尚未設定定期定額還本排程，點擊右上「新增定期定額還本」即可自由建立。</div>`}
                        </div>

                        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
                            <label style="display:flex;align-items:center;gap:7px;font-weight:700;color:#166534;cursor:pointer;">
                                <input type="checkbox" id="s09RpReadCat13Chk" ${cfg.readSys04Cat13Repays ? 'checked' : ''} style="width:15px;height:15px;accent-color:#16a34a;" />
                                <span>連動讀取 SYS_04 Cat13（質押本金還款）既有的未來未結還本排程納入扣本金</span>
                            </label>
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:#15803d;">
                                <span>優先沖銷順序：</span>
                                <select id="s09RpCat13OrderSel" style="border:1px solid #86efac;border-radius:5px;padding:3px 7px;background:#fff;color:#1e293b;" ${cfg.readSys04Cat13Repays ? '' : 'disabled'}>
                                    <option value="rate_desc" ${cfg.sys04Cat13AllocationOrder === 'rate_desc' ? 'selected' : ''}>依利率高→低</option>
                                    <option value="contract_order" ${cfg.sys04Cat13AllocationOrder === 'contract_order' ? 'selected' : ''}>依合約順序</option>
                                    <option value="balance_asc" ${cfg.sys04Cat13AllocationOrder === 'balance_asc' ? 'selected' : ''}>依餘額小→大</option>
                                </select>
                                <span style="font-size:11px;color:#475569;">（讀取自 SYS_04 的項目絕不重複反向寫回，防止重複記帳）</span>
                            </div>
                        </div>
                    </div>
                    <div class="s09-modal-foot">
                        <button type="button" id="s09RpDoneBtn" class="s09-btn-primary">✅ 儲存排程並套用推估</button>
                    </div>
                </div>
            `;

            const closeAndApply = async () => {
                await persistSys09State(true);
                modal.classList.add('hidden');
                rerenderSys09UI();
                scheduleAutoSyncIfEnabled();
                notifyToast('✅ 還本排程已儲存，歷程表預估利息已即時重算', 'success');
            };

            document.getElementById('s09RpCloseX').onclick = closeAndApply;
            document.getElementById('s09RpDoneBtn').onclick = closeAndApply;
            document.getElementById('s09RpAddBtn').onclick = () => {
                cfg.repayPlans.push(normalizeRepayPlan({
                    title: '每季定期還本',
                    frequency: 'quarterly',
                    amount: 50000,
                    startDate: todayIso(),
                    targetScope: 'priority',
                    targetLoanId: pledges[0] ? pledges[0].id : '',
                    allocationOrder: 'rate_desc'
                }));
                renderBody();
            };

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
                    }
                };
                el.addEventListener('change', handler);
                if (el.tagName === 'INPUT' && (el.type === 'number' || el.type === 'text')) {
                    el.addEventListener('input', handler);
                }
            });

            const readCat13Chk = document.getElementById('s09RpReadCat13Chk');
            if (readCat13Chk) {
                readCat13Chk.onchange = () => {
                    cfg.readSys04Cat13Repays = !!readCat13Chk.checked;
                    renderBody();
                };
            }
            const cat13OrderSel = document.getElementById('s09RpCat13OrderSel');
            if (cat13OrderSel) {
                cat13OrderSel.onchange = () => {
                    cfg.sys04Cat13AllocationOrder = cat13OrderSel.value;
                };
            }
        };

        renderBody();
        modal.classList.remove('hidden');
    }

    function openDisableSyncModal() {
        injectStylesOnce();
        const modal = ensureModalBackdrop('sys09SyncDisableModal');
        modal.innerHTML = `
            <div class="s09-modal-card" style="max-width:480px;" role="dialog" aria-modal="true" aria-label="關閉 SYS_04 串接確認">
                <div class="s09-modal-head">
                    <strong>🔌 關閉 SYS_04 流水帳串接 — 安全退場選項</strong>
                    <button type="button" id="s09DisableCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s09-modal-body" style="line-height:1.6;">
                    <p style="margin:0 0 10px 0;">關閉總開關後，SYS_09 將停止同步新資料至 SYS_04。請選擇已匯入紀錄的處理方式：</p>
                    <ul style="margin:0;padding-left:18px;color:#475569;font-size:12px;">
                        <li><strong>僅停止未來同步</strong>：保留所有已寫入 SYS_04 的預估與實績紀錄。</li>
                        <li><strong>清除未修改之預估紀錄</strong>：僅移除 <code>SYS_09</code> 產生且尚未手動鎖定之 <code>forecast</code> 預估項目，<strong>完整保留所有實績（actual）與手動修改項目</strong>。</li>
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
            await persistSys09State(true);
            close();
            renderSyncPanel();
            notifyToast('已關閉 SYS_04 串接（完整保留既有已匯入紀錄）', 'info');
        };
        document.getElementById('s09DisablePurgeBtn').onclick = async () => {
            const st = getState();
            const cfg = ensureSyncConfig(st);
            const res = await purgeUnlockedForecastsFromSys04();
            cfg.syncToSys04Enabled = false;
            await persistSys09State(true);
            close();
            renderSyncPanel();
            notifyToast(`已關閉串接並清除 ${res.removed} 筆未鎖定預估（保留 ${res.keptProtected} 筆實績／手動鎖定）`, 'info');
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
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;"><span style="background:#fee2e2;color:#991b1b;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">清理歸零預估</span></td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.entry.date || '')}</td>
                <td style="padding:5px 7px;">質押預估清理</td>
                <td style="padding:5px 7px;">${escHtml(x.entry.item || '')}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;">${fmtMoney(x.entry.amount)}</td>
            </tr>`);
        });

        const conflictBoxHtml = hasConflicts ? `
            <div id="s09ConflictResolutionBox" style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                <div style="font-weight:800;color:#92400e;font-size:12px;">
                    ⚠️ 偵測到 ${plan.conflicts.length} 個目標月份格子已有「無 sourceRef 之舊手動紀錄」，請選擇衝突處理方式：
                </div>
                <div style="max-height:92px;overflow:auto;font-size:11px;color:#78350f;background:#fff;border:1px solid #fde68a;border-radius:6px;padding:6px 8px;line-height:1.5;">
                    ${plan.conflicts.map(c => `• <strong class="mono">${escHtml(c.billingMonth)}</strong> [${escHtml(c.catName)}]：既有 ${c.manualCount} 筆舊手動（合計 ${fmtMoney(c.manualAmount)}，如「${escHtml(c.sampleItem)}」）`).join('<br>')}
                </div>
                <div style="display:flex;flex-direction:column;gap:5px;font-size:12px;color:#1e293b;">
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s09PreviewConflictChoice" value="overwrite" ${defaultStrategy === 'overwrite' ? 'checked' : ''} />
                        <span><strong>覆蓋替換</strong>：清除該格無 sourceRef 之舊手動預估，改由 SYS_09 精準推估接管</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s09PreviewConflictChoice" value="skip" ${defaultStrategy === 'skip' ? 'checked' : ''} />
                        <span><strong>略過保留</strong>：不動該格既有舊資料</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s09PreviewConflictChoice" value="append" ${defaultStrategy === 'append' ? 'checked' : ''} />
                        <span><strong>保留並追加</strong>：保留原舊資料並同時寫入 SYS_09 紀錄供自行核對</span>
                    </label>
                </div>
                <label style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:#92400e;cursor:pointer;">
                    <input type="checkbox" id="s09SaveConflictPrefChk" />
                    <span>記住此選擇為日後預設偏好</span>
                </label>
            </div>
        ` : '';

        const totalDelta = plan.toAdd.length + plan.toUpdate.length + plan.toRemoveOrphan.length;

        modal.innerHTML = `
            <div class="s09-modal-card" role="dialog" aria-modal="true" aria-label="SYS_04 同步差異預覽">
                <div class="s09-modal-head">
                    <strong>🔍 SYS_09 → SYS_04 同步差異預覽</strong>
                    <button type="button" id="s09PrevCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s09-modal-body" style="display:flex;flex-direction:column;gap:10px;">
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
                        保護明細：🔒 已結帳月份保護 <strong>${plan.skipped.closedMonth}</strong> 筆 ｜ 已實績／手動鎖定保護 <strong>${plan.skipped.lockedOrActual}</strong> 筆 ｜ 早於選填起始日 (${escHtml(plan.effectiveStart || '不限日期')}) <strong>${plan.skipped.beforeStart}</strong> 筆 ｜ 無異動 <strong>${plan.skipped.unchanged}</strong> 筆
                    </div>
                    ${conflictBoxHtml}
                    ${rowsHtml.length > 0 ? `
                        <div style="max-height:240px;overflow:auto;border:1px solid #dfd8cc;border-radius:8px;background:#fff;">
                            <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
                                <thead>
                                    <tr style="background:#f1ede6;border-bottom:1px solid #dfd8cc;text-align:left;">
                                        <th style="padding:6px 7px;">動作</th>
                                        <th style="padding:6px 7px;">日期</th>
                                        <th style="padding:6px 7px;">SYS_04 科目</th>
                                        <th style="padding:6px 7px;">項目說明</th>
                                        <th style="padding:6px 7px;text-align:right;">金額</th>
                                    </tr>
                                </thead>
                                <tbody>${rowsHtml.join('')}</tbody>
                            </table>
                        </div>
                        ${totalDelta > 85 ? `<div style="font-size:11px;color:#64748b;">（僅預覽前 85 筆異動，確認後將寫入全部 ${totalDelta} 筆）</div>` : ''}
                    ` : `<div style="padding:14px;text-align:center;background:#fff;border:1px solid #e2e8f0;border-radius:8px;color:#475569;">目前無須新增或更新任何紀錄，SYS_04 已與 SYS_09 保持一致。</div>`}
                </div>
                <div class="s09-modal-foot">
                    <button type="button" id="s09PrevCancelBtn" class="s09-btn-ghost">取消</button>
                    <button type="button" id="s09PrevConfirmBtn" class="s09-btn-primary">${totalDelta > 0 ? `✅ 確認寫入 SYS_04（${totalDelta} 筆異動）` : '確定'}</button>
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
        const cycleNum = Math.max(1, targetPeriod - 1);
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
                    <strong>🧾 登記實繳／提前展延（${escHtml(pledge.title)} · 第 ${cycleNum} 期）</strong>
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
                            <span>同時展延下一期（以實際發生日起算新到期日，純換單不產生本金進出）</span>
                        </label>
                        <div id="s09ActNextPreview" style="margin-top:5px;font-size:11.5px;color:#15803d;"></div>
                    </div>

                    <div style="font-size:11px;color:#64748b;line-height:1.5;">
                        💡 確認後將以唯一追蹤碼 <code>SYS_09:${escHtml(pledge.id)}:interest:cycle_${cycleNum}</code> 於 SYS_04 執行<strong>原地搬移轉正</strong>（若跨月／跨年，原預估月份將自動清除不留幽靈預估），並鎖定為「SYS_09 實績」防止後續覆寫。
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
                nextPrevEl.textContent = `📅 下一期（第 ${cycleNum + 1} 期）將自 ${dVal} 起算，新預估扣息日：${nextDt}`;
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

    function init(hooks) {
        _hostHooks = hooks || {};
        renderSyncPanel();
    }

    global.Sys09Sys04Sync = {
        init,
        createDefaultSyncConfig,
        ensureSyncConfig,
        getEffectiveStartDate,
        renderSyncPanel,
        runSyncNow,
        scheduleAutoSyncIfEnabled,
        openRepayPlansModal,
        openActualRolloverModal,
        settleAndRolloverPeriod,
        purgeUnlockedForecastsFromSys04,
        computeAllContractsProjection,
        getContractSchedulePreview,
        planSync,
        applySyncPlan,
        loadSys04Payload,
        saveSys04Payload,
        calcNextDateBySys09Rule,
        CAT_PLE_INTEREST,
        CAT_PLE_BORROW,
        CAT_PLE_REPAY
    };
})(window);
