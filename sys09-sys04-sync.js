/**
 * sys09-sys04-sync.js — FlowSystem「SYS_09 股票質押 → SYS_04 99年個人現金流流水帳」單向自動化串接引擎
 *
 * 核心原則：
 * 1. 嚴守對 SYS_04 主畫面與既有資料結構「零破壞、無侵入」原則：
 *    - 精準寫入既有科目：Cat11 質押利息還款、Cat12 質押本金借出(現金流入)、Cat13 質押本金還款(現金流出)
 *    - 僅於單筆明細附加選填欄位：sourceRef, syncStatus ('forecast'|'actual'), manualLocked, estimatedDate, estimatedAmount
 * 2. 唯一追蹤碼以「合約＋期次」為 Key（嚴禁以 YYYY-MM 當 Key），徹底杜絕提前展延跨月重複記帳：
 *    - 利息期次：SYS_09:<loanId>:interest:cycle_<N>
 *    - 借款撥款：SYS_09:<loanId>:drawdown
 *    - 實質還本：SYS_09:<loanId>:repay:<repayId>
 * 3. 兩階段生命週期：預估掛帳 (forecast) → 登記實繳／提前展延跨月原地搬移轉正 (actual + manualLocked: true)
 * 4. 複用 FlowTwseCalendar 台股 2026–2027 休市表，提供週末／假日自動順延至次一營業日選項。
 * 5. 所有視窗遮罩不使用 backdrop-filter: blur。
 */
(function (global) {
    'use strict';

    if (global.Sys09Sys04Sync) return;

    const SYS04_STORAGE_KEY = 'cashflow_system_v4_2_catstats';
    const SYNC_CHANNEL_NAME = 'LIFESTYLE_SYNC_CHANNEL_V1';

    // SYS_04 既有科目索引（對應 sys04-core.js CATEGORIES）
    const CAT_PLE_INTEREST = 11; // 質押利息還款 (支出)
    const CAT_PLE_BORROW = 12;   // 質押本金借出(現金流入) (收入)
    const CAT_PLE_REPAY = 13;    // 質押本金還款(現金流出) (支出)

    // ==================== 台股休市日曆（與 index-core.js FlowTwseCalendar 100% 同步） ====================
    (function ensureFlowTwseCalendar() {
        const HOLIDAYS = new Set([
            // 2026 台股休市日
            '2026-01-01',
            '2026-02-12', '2026-02-13',
            '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20',
            '2026-02-27',
            '2026-04-03', '2026-04-06',
            '2026-05-01',
            '2026-06-19',
            '2026-09-25', '2026-09-28',
            '2026-10-09', '2026-10-26',
            '2026-12-25',
            // 2027 台股休市日
            '2027-01-01',
            '2027-02-02', '2027-02-03',
            '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10',
            '2027-03-01',
            '2027-04-05', '2027-04-06',
            '2027-04-30',
            '2027-06-09',
            '2027-09-15', '2027-09-28',
            '2027-10-11', '2027-10-25',
            '2027-12-24', '2027-12-31'
        ]);
        const FIXED_MD_FALLBACK = new Set([
            '01-01', '02-28', '04-04', '04-05', '05-01', '09-28', '10-10', '10-25', '12-25'
        ]);
        const fmtYmd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        const isTwseClosed = (dt) => {
            if (!dt || isNaN(dt.getTime())) return false;
            const dw = dt.getDay();
            if (dw === 0 || dw === 6) return true;
            const ymd = fmtYmd(dt);
            if (HOLIDAYS.has(ymd)) return true;
            if (dt.getFullYear() >= 2028 && FIXED_MD_FALLBACK.has(ymd.slice(5))) return true;
            return false;
        };
        const adjustToNextTradingDay = (dt) => {
            if (!dt || isNaN(dt.getTime())) return null;
            const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
            let guard = 0;
            while (isTwseClosed(d) && guard < 25) {
                d.setDate(d.getDate() + 1);
                guard++;
            }
            return d;
        };
        const adjustToPrevTradingDay = (dt) => {
            if (!dt || isNaN(dt.getTime())) return null;
            const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
            let guard = 0;
            while (isTwseClosed(d) && guard < 25) {
                d.setDate(d.getDate() - 1);
                guard++;
            }
            return d;
        };

        if (!global.FlowTwseCalendar) {
            global.FlowTwseCalendar = {
                HOLIDAYS,
                isTwseClosed,
                adjustToPrevTradingDay,
                adjustToNextTradingDay,
                getPrevTradingDay: (exDt) => {
                    if (!exDt || isNaN(exDt.getTime())) return null;
                    const d = new Date(exDt.getFullYear(), exDt.getMonth(), exDt.getDate() - 1);
                    return adjustToPrevTradingDay(d);
                },
                countTradingDaysBetween: (startDt, endDt) => {
                    if (!startDt || !endDt) return 0;
                    let cnt = 0;
                    const cur = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() + 1);
                    const end = new Date(endDt.getFullYear(), endDt.getMonth(), endDt.getDate());
                    let guard = 0;
                    while (cur <= end && guard < 120) {
                        if (!isTwseClosed(cur)) cnt++;
                        cur.setDate(cur.getDate() + 1);
                        guard++;
                    }
                    return cnt;
                }
            };
        } else if (typeof global.FlowTwseCalendar.adjustToNextTradingDay !== 'function') {
            global.FlowTwseCalendar.adjustToNextTradingDay = function (dt) {
                if (!dt || isNaN(dt.getTime())) return null;
                const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
                let guard = 0;
                while (global.FlowTwseCalendar.isTwseClosed(d) && guard < 25) {
                    d.setDate(d.getDate() + 1);
                    guard++;
                }
                return d;
            };
        }
    })();

    // ==================== 基礎工具 ====================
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

    function deferDateByHoliday(isoStr) {
        const p = parseIsoDate(isoStr);
        if (!p) return isoStr;
        if (global.FlowTwseCalendar && typeof global.FlowTwseCalendar.adjustToNextTradingDay === 'function') {
            const adj = global.FlowTwseCalendar.adjustToNextTradingDay(p.dt);
            if (adj) return formatIsoDate(adj);
        }
        return isoStr;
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

    // ==================== 串接設定預設與正規化 ====================
    function createDefaultSyncConfig() {
        return {
            syncToSys04Enabled: false,
            startMode: 'today',         // 'today' | 'custom' | 'all'
            syncStartDate: '',          // YYYY-MM-DD
            syncMode: 'preview',        // 'preview' | 'auto'
            syncInterest: true,
            syncDrawdown: true,
            syncRepay: true,
            deferHoliday: true,
            lastSyncAt: '',
            lastSyncSummary: ''
        };
    }

    function ensureSyncConfig(stateObj) {
        const def = createDefaultSyncConfig();
        if (!stateObj || typeof stateObj !== 'object') return def;
        if (!stateObj.sys04SyncConfig || typeof stateObj.sys04SyncConfig !== 'object') {
            stateObj.sys04SyncConfig = def;
        } else {
            const c = stateObj.sys04SyncConfig;
            c.syncToSys04Enabled = !!c.syncToSys04Enabled;
            if (!['today', 'custom', 'all'].includes(c.startMode)) c.startMode = 'today';
            if (typeof c.syncStartDate !== 'string') c.syncStartDate = '';
            if (!['preview', 'auto'].includes(c.syncMode)) c.syncMode = 'preview';
            if (typeof c.syncInterest !== 'boolean') c.syncInterest = true;
            if (typeof c.syncDrawdown !== 'boolean') c.syncDrawdown = true;
            if (typeof c.syncRepay !== 'boolean') c.syncRepay = true;
            if (typeof c.deferHoliday !== 'boolean') c.deferHoliday = true;
            if (typeof c.lastSyncAt !== 'string') c.lastSyncAt = '';
            if (typeof c.lastSyncSummary !== 'string') c.lastSyncSummary = '';
        }
        return stateObj.sys04SyncConfig;
    }

    function getEffectiveStartDate(cfg) {
        if (!cfg || cfg.startMode === 'all') return null;
        if (cfg.startMode === 'custom') {
            return parseIsoDate(cfg.syncStartDate) ? cfg.syncStartDate.trim() : todayIso();
        }
        // today 模式：以啟用時寫入之 syncStartDate 為準，若空則帶入今天
        return parseIsoDate(cfg.syncStartDate) ? cfg.syncStartDate.trim() : todayIso();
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

    function resolveSys04TargetBucket(sys04) {
        // 優先選擇啟用 syncToExternal 的帳本，否則回落主帳本 (default = 頂層 detailsData)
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
        // 廣播給已開啟的 SYS_04 與主控台即時刷新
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

    // ==================== 本金與參考利息計算 ====================
    function calcPledgePrincipalAsOf(pledge, asOfIso, prevScheduleRow) {
        if (prevScheduleRow && prevScheduleRow.actualBalance !== '' && prevScheduleRow.actualBalance !== null && prevScheduleRow.actualBalance !== undefined) {
            const explicitBal = Number(prevScheduleRow.actualBalance);
            if (!isNaN(explicitBal) && explicitBal >= 0) return explicitBal;
        }
        const borrow = Math.max(0, Number(pledge.borrow) || 0);
        const initRepay = Math.max(0, Number(pledge.repay) || 0);
        let repaySum = 0;
        if (Array.isArray(pledge.repayRecords)) {
            pledge.repayRecords.forEach(r => {
                const amt = Math.max(0, Number(r && r.amount) || 0);
                if (amt <= 0) return;
                if (!asOfIso || !r.date || String(r.date).trim() <= asOfIso) {
                    repaySum += amt;
                }
            });
        }
        return Math.max(0, borrow - initRepay - repaySum);
    }

    function calcReferenceInterest(principal, ratePct, days, dayBasis) {
        const p = Math.max(0, Number(principal) || 0);
        const r = Math.max(0, Number(ratePct) || 0);
        const d = Math.max(0, Number(days) || 0);
        const basis = (Number(dayBasis) === 365) ? 365 : 360;
        if (p <= 0 || r <= 0 || d <= 0) return 0;
        return Math.round(p * (r / 100) * (d / basis));
    }

    // ==================== 候選事件產生器（嚴格以合約＋期次／事件 ID 為 Key） ====================
    function buildCandidatesFromSys09State(stateObj, cfg) {
        const candidates = [];
        const pledges = Array.isArray(stateObj && stateObj.pledges) ? stateObj.pledges : [];
        const dayBasis = (Number(stateObj && stateObj.interestDayBasis) === 365) ? 365 : 360;
        const today = todayIso();

        pledges.forEach(pledge => {
            if (!pledge || !pledge.id) return;
            const loanId = String(pledge.id);
            const title = (pledge.title && String(pledge.title).trim()) ? String(pledge.title).trim() : loanId;
            const borrow = Math.max(0, Number(pledge.borrow) || 0);
            const rate = Math.max(0, Number(pledge.rate) || 0);
            const schedule = Array.isArray(pledge.schedule) ? pledge.schedule : [];

            // 1. 借款撥款入帳 (Cat12: 質押本金借出(現金流入))
            if (cfg.syncDrawdown && borrow > 0 && schedule.length > 0) {
                const startRow = schedule[0];
                const drawDate = (startRow && ((startRow.actualDate && String(startRow.actualDate).trim()) || (startRow.estDate && String(startRow.estDate).trim()))) || '';
                if (parseIsoDate(drawDate)) {
                    const status = drawDate <= today ? 'actual' : 'forecast';
                    candidates.push({
                        kind: 'drawdown',
                        loanId,
                        loanTitle: title,
                        catIdx: CAT_PLE_BORROW,
                        catName: '質押本金借出(現金流入)',
                        sourceRef: `SYS_09:${loanId}:drawdown`,
                        date: drawDate,
                        amount: Math.round(borrow),
                        item: `[質押撥款] ${title}`,
                        category: '借貸還款',
                        syncStatus: status,
                        estimatedDate: drawDate,
                        estimatedAmount: Math.round(borrow),
                        lockOnWrite: false
                    });
                }
            }

            // 2. 實質還本 (Cat13: 質押本金還款(現金流出)) — 純展期絕不產生本金進出
            if (cfg.syncRepay && Array.isArray(pledge.repayRecords)) {
                pledge.repayRecords.forEach(rec => {
                    if (!rec || !rec.id) return;
                    const amt = Math.round(Math.max(0, Number(rec.amount) || 0));
                    const rDate = rec.date ? String(rec.date).trim() : '';
                    if (amt <= 0 || !parseIsoDate(rDate)) return;
                    const noteSuffix = (rec.title && String(rec.title).trim()) ? ` · ${String(rec.title).trim()}` : '';
                    const status = rDate <= today ? 'actual' : 'forecast';
                    candidates.push({
                        kind: 'repay',
                        loanId,
                        loanTitle: title,
                        catIdx: CAT_PLE_REPAY,
                        catName: '質押本金還款(現金流出)',
                        sourceRef: `SYS_09:${loanId}:repay:${String(rec.id)}`,
                        date: rDate,
                        amount: amt,
                        item: `[質押還本] ${title}${noteSuffix}`,
                        category: '借貸還款',
                        syncStatus: status,
                        estimatedDate: rDate,
                        estimatedAmount: amt,
                        lockOnWrite: false
                    });
                });
            }

            // 3. 質押利息還款 (Cat11: 質押利息還款) — 兩階段生命週期 forecast → actual
            if (cfg.syncInterest && rate > 0 && schedule.length >= 2) {
                const closedAt = Number(pledge.closedAtPeriod) || 0;
                for (let idx = 1; idx < schedule.length; idx++) {
                    const row = schedule[idx];
                    const prevRow = schedule[idx - 1];
                    if (!row || !prevRow) continue;
                    const periodNum = Number(row.period) || (idx + 1);
                    if (closedAt > 0 && periodNum > closedAt) break;

                    const cycleNum = Math.max(1, periodNum - 1);
                    const prevDate = (prevRow.actualDate && String(prevRow.actualDate).trim()) || (prevRow.estDate && String(prevRow.estDate).trim()) || '';
                    const rawEstDate = (row.estDate && String(row.estDate).trim()) || '';
                    if (!parseIsoDate(rawEstDate)) continue;

                    const actualDateStr = row.actualDate ? String(row.actualDate).trim() : '';
                    const hasActualInterest = row.actualInterest !== '' && row.actualInterest !== null && row.actualInterest !== undefined && !isNaN(Number(row.actualInterest)) && Number(row.actualInterest) > 0;
                    const isActualRow = Boolean(row.settled || (parseIsoDate(actualDateStr) && hasActualInterest));

                    const principal = calcPledgePrincipalAsOf(pledge, prevDate, prevRow);
                    if (principal <= 0 && !isActualRow) break;

                    const estDisplayDate = cfg.deferHoliday ? deferDateByHoliday(rawEstDate) : rawEstDate;
                    const estDays = Math.max(1, diffDays(prevDate || rawEstDate, rawEstDate));
                    const estAmount = calcReferenceInterest(principal, rate, estDays, dayBasis);

                    const finalDate = isActualRow && parseIsoDate(actualDateStr) ? actualDateStr : estDisplayDate;
                    const finalAmount = isActualRow && hasActualInterest ? Math.round(Number(row.actualInterest)) : estAmount;
                    if (finalAmount <= 0) continue;

                    const status = isActualRow ? 'actual' : 'forecast';
                    candidates.push({
                        kind: 'interest',
                        loanId,
                        loanTitle: title,
                        period: periodNum,
                        cycleNum,
                        catIdx: CAT_PLE_INTEREST,
                        catName: '質押利息還款',
                        sourceRef: `SYS_09:${loanId}:interest:cycle_${cycleNum}`,
                        date: finalDate,
                        amount: finalAmount,
                        item: `[質押利息] ${title} · 第${cycleNum}期${isActualRow ? ' (實績)' : ' (預估)'}`,
                        category: '借貸還款',
                        syncStatus: status,
                        estimatedDate: row.origEstimatedDate || estDisplayDate,
                        estimatedAmount: Number(row.origEstimatedAmount) > 0 ? Math.round(Number(row.origEstimatedAmount)) : estAmount,
                        lockOnWrite: isActualRow
                    });
                }
            }
        });

        return candidates;
    }

    // ==================== 差異規劃引擎（支援預覽、防重複、跨月搬移、手動鎖定保護） ====================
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

    function planSync(stateObj, sys04, options = {}) {
        const cfg = ensureSyncConfig(stateObj);
        const bucket = resolveSys04TargetBucket(sys04);
        const sys04StartYear = parseInt(sys04.startYear, 10) || new Date().getFullYear();
        const effectiveStart = getEffectiveStartDate(cfg);
        const forceSettleRef = options.forceSettleRef || null;

        const candidates = buildCandidatesFromSys09State(stateObj, cfg);
        const existingMap = indexExistingSys09Entries(bucket.detailsData);
        const activeRefSet = new Set(candidates.map(c => c.sourceRef));

        const toAdd = [];
        const toUpdate = [];
        const toRemoveOrphan = [];
        const skipped = {
            beforeStart: 0,
            lockedOrActual: 0,
            closedMonth: 0,
            outOfRange: 0,
            unchanged: 0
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
                // 若已被手動鎖定或已為實績，除非本次是使用者明確執行「登記實繳／展延」同一筆，否則一律保護跳過
                if (!isForcedSettle && (exEntry.manualLocked === true || exEntry.syncStatus === 'actual')) {
                    skipped.lockedOrActual++;
                    return;
                }
                // 檢查原月份與目標月份是否已結帳
                const oldMonthKey = `Y${primaryExisting.yIdx}_M${primaryExisting.mIdx}`;
                if (bucket.closedMonths[oldMonthKey] || bucket.closedMonths[coord.monthKey]) {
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
                toUpdate.push({
                    candidate: cand,
                    fromKey: primaryExisting.key,
                    fromDate: exEntry.date || '',
                    fromAmount: Math.round(Number(exEntry.amount) || 0),
                    toKey: coord.key,
                    moved,
                    nextEntry,
                    allExistingLocations: existingList
                });
                return;
            }

            // 尚不存在於 SYS_04：檢查起始日保護
            if (effectiveStart && cand.date < effectiveStart && !isForcedSettle) {
                skipped.beforeStart++;
                return;
            }
            if (bucket.closedMonths[coord.monthKey]) {
                skipped.closedMonth++;
                return;
            }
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
                newEntry
            });
        });

        // 清理已結案（不再續延）或已刪除合約／還本所遺留之「未鎖定 forecast」孤兒預估（絕不動實績與手動鎖定）
        existingMap.forEach((locs, ref) => {
            if (activeRefSet.has(ref)) return;
            locs.forEach(loc => {
                const e = loc.entry;
                if (!e || e.manualLocked === true || e.syncStatus === 'actual') return;
                const mk = `Y${loc.yIdx}_M${loc.mIdx}`;
                if (bucket.closedMonths[mk]) return;
                // 若只關閉了某類別開關（例如關掉 syncInterest），先不強制刪舊紀錄；僅當同合約已存在且超過 closedAtPeriod 時才視為孤兒預估
                const parts = ref.split(':'); // SYS_09:<loanId>:<type>:<subId>
                const lid = parts[1];
                const kind = parts[2];
                const pledge = (stateObj.pledges || []).find(p => String(p.id) === lid);
                if (kind === 'interest' && pledge && cfg.syncInterest) {
                    const mCyc = (parts[3] || '').match(/^cycle_(\d+)$/);
                    const pNum = mCyc ? (parseInt(mCyc[1], 10) + 1) : 0;
                    if (pledge.closedAtPeriod && pNum > Number(pledge.closedAtPeriod)) {
                        toRemoveOrphan.push({ sourceRef: ref, fromKey: loc.key, entry: e });
                    }
                }
            });
        });

        return {
            ledgerId: bucket.ledgerId,
            effectiveStart,
            toAdd,
            toUpdate,
            toRemoveOrphan,
            skipped,
            totalSkipped: skipped.beforeStart + skipped.lockedOrActual + skipped.closedMonth + skipped.outOfRange + skipped.unchanged
        };
    }

    function applySyncPlan(plan, sys04) {
        const bucket = resolveSys04TargetBucket(sys04);
        const details = bucket.detailsData;

        // 輔助：依 sourceRef 移除舊位置所有未鎖定／目標紀錄（避免同 ref 殘留重複）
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

        // 1. 移除結案孤兒預估
        plan.toRemoveOrphan.forEach(item => {
            removeByRef(item.sourceRef, false);
        });

        // 2. 更新／跨月原地搬移
        plan.toUpdate.forEach(item => {
            removeByRef(item.nextEntry.sourceRef, true);
            if (!Array.isArray(details[item.toKey])) details[item.toKey] = [];
            details[item.toKey].push(item.nextEntry);
        });

        // 3. 新增
        plan.toAdd.forEach(item => {
            if (!Array.isArray(details[item.toKey])) details[item.toKey] = [];
            // 最終防重保護
            const dup = details[item.toKey].some(it => it && String(it.sourceRef) === item.newEntry.sourceRef);
            if (!dup) details[item.toKey].push(item.newEntry);
        });

        return {
            added: plan.toAdd.length,
            updated: plan.toUpdate.length,
            removed: plan.toRemoveOrphan.length,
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

    // ==================== 執行同步主入口（預覽 / 直接執行 / 單筆實繳展延） ====================
    let _hostHooks = null;
    let _autoSyncTimer = null;

    function getState() {
        return (_hostHooks && typeof _hostHooks.getState === 'function') ? _hostHooks.getState() : null;
    }

    function notifyToast(msg, type = 'info') {
        if (_hostHooks && typeof _hostHooks.showToast === 'function') {
            _hostHooks.showToast(msg, type);
        }
    }

    async function persistSys09State(immediate = true) {
        if (_hostHooks && typeof _hostHooks.saveState === 'function') {
            await _hostHooks.saveState(immediate);
        }
    }

    function rerenderSys09UI() {
        if (_hostHooks && typeof _hostHooks.rerender === 'function') {
            _hostHooks.rerender();
        }
        renderSyncPanel();
    }

    async function runSyncNow(options = {}) {
        const st = getState();
        if (!st) return null;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncToSys04Enabled && !options.ignoreDisabled) {
            if (!options.silent) notifyToast('請先開啟「串接至 SYS_04 流水帳」總開關', 'info');
            return null;
        }
        const sys04 = await loadSys04Payload();
        const plan = planSync(st, sys04, options);

        const shouldPreview = (options.forcePreview === true) || (options.skipPreview !== true && cfg.syncMode === 'preview');
        if (shouldPreview) {
            openPreviewModal(plan, sys04, options);
            return { previewing: true, plan };
        }
        return await commitSyncPlan(plan, sys04, options);
    }

    async function commitSyncPlan(plan, sys04, options = {}) {
        const st = getState();
        const cfg = ensureSyncConfig(st);
        const res = applySyncPlan(plan, sys04);
        const hasChanges = (res.added + res.updated + res.removed) > 0;
        if (hasChanges) {
            await saveSys04Payload(sys04);
        }
        const now = new Date();
        cfg.lastSyncAt = `${todayIso()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const skipTot = res.skipped.beforeStart + res.skipped.lockedOrActual + res.skipped.closedMonth;
        cfg.lastSyncSummary = `新增 ${res.added}・更新/搬移 ${res.updated}${res.removed ? `・清理 ${res.removed}` : ''}・略過 ${skipTot}`;
        await persistSys09State(true);
        renderSyncPanel();
        if (!options.silent) {
            if (hasChanges) {
                notifyToast(`✅ SYS_04 同步完成：新增 ${res.added} 筆、更新/搬移 ${res.updated} 筆（略過保護 ${skipTot} 筆）`, 'success');
            } else {
                notifyToast(`ℹ️ SYS_04 皆已為最新狀態（略過 ${skipTot} 筆保護/早於起始日，未異動 ${res.skipped.unchanged} 筆）`, 'info');
            }
        }
        return { committed: true, ...res };
    }

    function scheduleAutoSyncIfEnabled() {
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncToSys04Enabled || cfg.syncMode !== 'auto') return;
        if (_autoSyncTimer) clearTimeout(_autoSyncTimer);
        _autoSyncTimer = setTimeout(() => {
            _autoSyncTimer = null;
            runSyncNow({ skipPreview: true, silent: true }).catch(() => {});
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
        const dayBasis = (Number(st.interestDayBasis) === 365) ? 365 : 360;
        const prevDate = (prevRow.actualDate && String(prevRow.actualDate).trim()) || (prevRow.estDate && String(prevRow.estDate).trim()) || actualDate;
        const origEstRaw = row.estDate || actualDate;
        const origEstDisp = cfg.deferHoliday ? deferDateByHoliday(origEstRaw) : origEstRaw;
        const principal = calcPledgePrincipalAsOf(pledge, prevDate, prevRow);
        const origEstDays = Math.max(1, diffDays(prevDate, origEstRaw));
        const origEstAmt = calcReferenceInterest(principal, pledge.rate, origEstDays, dayBasis);

        if (!row.origEstimatedDate) row.origEstimatedDate = origEstDisp;
        if (!row.origEstimatedAmount) row.origEstimatedAmount = origEstAmt;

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
            // 若已是最後一期，自動擴充 1 年（2 期）確保下一期有排程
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
            syncRes = await commitSyncPlan(plan, sys04, { silent: true });
            const nextRow = rolloverNext ? pledge.schedule[idx + 1] : null;
            const nextDateTxt = nextRow ? (cfg.deferHoliday ? deferDateByHoliday(nextRow.estDate) : nextRow.estDate) : '';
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

    // ==================== UI：精簡無侵入串接控制面板 + 彈窗（無 backdrop-filter: blur） ====================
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
                grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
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
                width: min(640px, 100%);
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
        // 置於模組三之前或最上方，方便管理但不干擾試算表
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
        const effStart = getEffectiveStartDate(cfg);
        const on = !!cfg.syncToSys04Enabled;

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
                            <span>啟用串接</span>
                        </label>
                        ${on ? `<button type="button" id="s09SyncNowBtn" class="s09-btn-amber">🔄 立即同步至 SYS_04</button>` : ''}
                    </div>
                </div>
                <div class="s09-sync-body" style="${on ? '' : 'display:none;'}" id="s09SyncBody">
                    <div class="s09-sync-grid">
                        <div class="s09-sync-box">
                            <div style="font-weight:800;color:#2d3e34;">1. 起始日保護（不改動更早歷史帳）</div>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="radio" name="s09StartMode" value="today" ${cfg.startMode === 'today' ? 'checked' : ''} />
                                <span>自啟用日起（老用戶推薦：<strong>${escHtml(cfg.syncStartDate || todayIso())}</strong>）</span>
                            </label>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="radio" name="s09StartMode" value="custom" ${cfg.startMode === 'custom' ? 'checked' : ''} />
                                <span>自訂起始日：</span>
                                <input type="date" id="s09SyncStartDateInput" value="${escHtml(cfg.syncStartDate || todayIso())}" style="border:1px solid #cbd5e1;border-radius:5px;padding:2px 6px;font-family:monospace;font-size:11.5px;" ${cfg.startMode === 'custom' ? '' : 'disabled'} />
                            </label>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="radio" name="s09StartMode" value="all" ${cfg.startMode === 'all' ? 'checked' : ''} />
                                <span>全量同步（全新用戶：從最早一筆質押起）</span>
                            </label>
                        </div>

                        <div class="s09-sync-box">
                            <div style="font-weight:800;color:#2d3e34;">2. 同步項目與假日順延</div>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="checkbox" id="s09ChkInterest" ${cfg.syncInterest ? 'checked' : ''} />
                                <span>質押利息還款（含未來預估期數供損益預估 → Cat11）</span>
                            </label>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="checkbox" id="s09ChkDrawdown" ${cfg.syncDrawdown ? 'checked' : ''} />
                                <span>質押借款撥款入帳（現金流入 → Cat12）</span>
                            </label>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="checkbox" id="s09ChkRepay" ${cfg.syncRepay ? 'checked' : ''} />
                                <span>實質還本（純換單展期不產生本金進出 → Cat13）</span>
                            </label>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;padding-top:3px;border-top:1px dashed #e2e8f0;">
                                <input type="checkbox" id="s09ChkHoliday" ${cfg.deferHoliday ? 'checked' : ''} />
                                <span>預估扣息日遇週末／台股休市自動順延至次一營業日</span>
                            </label>
                        </div>

                        <div class="s09-sync-box">
                            <div style="font-weight:800;color:#2d3e34;">3. 同步節奏與狀態</div>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="radio" name="s09SyncMode" value="preview" ${cfg.syncMode === 'preview' ? 'checked' : ''} />
                                <span>差異預覽後寫入（預設，先核對新增／更新／略過筆數）</span>
                            </label>
                            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                                <input type="radio" name="s09SyncMode" value="auto" ${cfg.syncMode === 'auto' ? 'checked' : ''} />
                                <span>存檔時自動背景同步至 SYS_04</span>
                            </label>
                            <div style="margin-top:auto;padding-top:6px;border-top:1px dashed #e2e8f0;font-size:11px;color:#475569;line-height:1.45;">
                                <div>保護門檻：<strong>${effStart ? `${escHtml(effStart)} 起（更早不動）` : '全量同步（無日期下限）'}</strong></div>
                                <div>最近同步：${cfg.lastSyncAt ? `${escHtml(cfg.lastSyncAt)}（${escHtml(cfg.lastSyncSummary)}）` : '尚未執行同步'}</div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // 綁定面板事件
        const toggleEl = document.getElementById('s09SyncEnabledToggle');
        if (toggleEl) {
            toggleEl.addEventListener('change', async (e) => {
                const wantOn = !!e.target.checked;
                if (wantOn) {
                    cfg.syncToSys04Enabled = true;
                    if (!cfg.syncStartDate && cfg.startMode === 'today') {
                        cfg.syncStartDate = todayIso();
                    }
                    await persistSys09State(true);
                    renderSyncPanel();
                    notifyToast(`✅ 已啟用 SYS_04 串接（起始保護日：${getEffectiveStartDate(cfg) || '全量'}）`, 'success');
                } else {
                    // 先還原開關視覺，待使用者於安全退場視窗選擇
                    e.target.checked = true;
                    openDisableSyncModal();
                }
            });
        }

        const nowBtn = document.getElementById('s09SyncNowBtn');
        if (nowBtn) {
            nowBtn.addEventListener('click', () => runSyncNow({ forcePreview: cfg.syncMode === 'preview' }));
        }

        host.querySelectorAll('input[name="s09StartMode"]').forEach(radio => {
            radio.addEventListener('change', async () => {
                cfg.startMode = radio.value;
                if (cfg.startMode === 'today' && !cfg.syncStartDate) cfg.syncStartDate = todayIso();
                if (cfg.startMode === 'custom' && !cfg.syncStartDate) cfg.syncStartDate = todayIso();
                await persistSys09State(true);
                renderSyncPanel();
            });
        });

        const dateInput = document.getElementById('s09SyncStartDateInput');
        if (dateInput) {
            dateInput.addEventListener('change', async () => {
                cfg.syncStartDate = dateInput.value || todayIso();
                await persistSys09State(true);
                renderSyncPanel();
            });
        }

        host.querySelectorAll('input[name="s09SyncMode"]').forEach(radio => {
            radio.addEventListener('change', async () => {
                cfg.syncMode = radio.value;
                await persistSys09State(true);
                renderSyncPanel();
            });
        });

        [
            ['s09ChkInterest', 'syncInterest'],
            ['s09ChkDrawdown', 'syncDrawdown'],
            ['s09ChkRepay', 'syncRepay'],
            ['s09ChkHoliday', 'deferHoliday']
        ].forEach(([elId, field]) => {
            const el = document.getElementById(elId);
            if (el) {
                el.addEventListener('change', async () => {
                    cfg[field] = !!el.checked;
                    await persistSys09State(true);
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
        const modal = ensureModalBackdrop('sys09SyncPreviewModal');
        const skipProt = plan.skipped.beforeStart + plan.skipped.lockedOrActual + plan.skipped.closedMonth;

        const rowsHtml = [];
        plan.toAdd.slice(0, 30).forEach(x => {
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;"><span style="background:#dcfce7;color:#166534;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">新增</span></td>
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
                <td style="padding:5px 7px;"><span style="background:#fee2e2;color:#991b1b;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">清理結案預估</span></td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.entry.date || '')}</td>
                <td style="padding:5px 7px;">質押利息還款</td>
                <td style="padding:5px 7px;">${escHtml(x.entry.item || '')}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;">${fmtMoney(x.entry.amount)}</td>
            </tr>`);
        });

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
                        保護明細：早於起始日 (${escHtml(plan.effectiveStart || '無下限')}) 略過 <strong>${plan.skipped.beforeStart}</strong> 筆 ｜ 已實績／手動鎖定保護 <strong>${plan.skipped.lockedOrActual}</strong> 筆 ｜ 已結帳月份保護 <strong>${plan.skipped.closedMonth}</strong> 筆 ｜ 無異動 <strong>${plan.skipped.unchanged}</strong> 筆
                    </div>
                    ${rowsHtml.length > 0 ? `
                        <div style="max-height:260px;overflow:auto;border:1px solid #dfd8cc;border-radius:8px;background:#fff;">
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
                        ${totalDelta > 60 ? `<div style="font-size:11px;color:#64748b;">（僅預覽前 60 筆異動，確認後將寫入全部 ${totalDelta} 筆）</div>` : ''}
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
            close();
            await commitSyncPlan(plan, sys04, options);
        };
    }

    function openActualRolloverModal(pledgeId, periodNum) {
        injectStylesOnce();
        const st = getState();
        if (!st || !Array.isArray(st.pledges)) return;
        const pledge = st.pledges.find(p => String(p.id) === String(pledgeId));
        if (!pledge || !Array.isArray(pledge.schedule)) return;

        // 若未指定期數，自動選取第一個尚未結案實繳的繳息期（period >= 2）
        let targetPeriod = Number(periodNum) || 0;
        if (targetPeriod < 2) {
            const nextUnsettled = pledge.schedule.find((r, i) => i >= 1 && !r.settled && !(r.actualDate && Number(r.actualInterest) > 0));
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
        const cfg = ensureSyncConfig(st);
        const dayBasis = (Number(st.interestDayBasis) === 365) ? 365 : 360;
        const prevDate = (prevRow.actualDate && String(prevRow.actualDate).trim()) || (prevRow.estDate && String(prevRow.estDate).trim()) || todayIso();
        const estDate = cfg.deferHoliday ? deferDateByHoliday(row.estDate) : row.estDate;
        const principal = calcPledgePrincipalAsOf(pledge, prevDate, prevRow);
        const estDays = Math.max(1, diffDays(prevDate, row.estDate));
        const estAmt = calcReferenceInterest(principal, pledge.rate, estDays, dayBasis);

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
            if (rollChk.checked && _hostHooks && typeof _hostHooks.calcNextInterestDateStr === 'function' && parseIsoDate(dVal)) {
                const rawNext = _hostHooks.calcNextInterestDateStr(dVal);
                const dispNext = cfg.deferHoliday ? deferDateByHoliday(rawNext) : rawNext;
                nextPrevEl.textContent = `📅 下一期（第 ${cycleNum + 1} 期）將自 ${dVal} 起算，新預估扣息日：${dispNext}`;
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
        openActualRolloverModal,
        settleAndRolloverPeriod,
        purgeUnlockedForecastsFromSys04,
        planSync,
        applySyncPlan,
        loadSys04Payload,
        saveSys04Payload,
        deferDateByHoliday,
        CAT_PLE_INTEREST,
        CAT_PLE_BORROW,
        CAT_PLE_REPAY
    };
})(window);
