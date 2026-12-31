/**
 * sys08-sys04-sync.js — FlowSystem「SYS_08 ETF 配息試算 → SYS_04 個人現金流流水帳」單向自動化串接引擎 (v3.14)
 *
 * 核心原則：
 * 1. 嚴格鎖定「既有持股／主組合」(isPrimary === true || id === 'main')，所有模擬組合絕不混入、不寫入 SYS_04。
 * 2. 動態相容任意檔數與全配息屬性（月配/雙月配/季配/半年配/年配/自訂月）；累積型／無配息月／預估與實績皆 0 自動略過；僅同步實際存在於 target.years 的年度。
 * 3. 精準寫入 SYS_04 的 Cat16（變動收入 → 賣股票基金股利），分類標籤「股利收入」，同月多檔拆列，sourceRef = SYS_08:<CODE>:<YEAR>:M<PAYMONTH>。
 * 4. 支援雙軌實績處理：「預估優先，實績入帳後於 SYS_04 提醒切換（預設）」與「已有實績時直接覆寫為實績」。
 * 5. 嚴格保護已結帳月份 (closedMonths) 與手動鎖定 (manualLocked)；孤兒清理僅限 SYS_08: 前綴；透過 BroadcastChannel 即時重載 SYS_04；無 backdrop-filter: blur。
 */
(function (global) {
    'use strict';

    const SYS04_STORAGE_KEY = 'cashflow_system_v4_2_catstats';
    const SYNC_CHANNEL_NAME = 'LIFESTYLE_SYNC_CHANNEL_V1';
    const CAT_INC_DIV = 16; // SYS_04 CATEGORIES[16]: inc_div 賣股票基金股利（變動收入）

    // ==================== 基礎工具 ====================
    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtMoney(n) {
        const num = Math.round(Number(n) || 0);
        return (num < 0 ? '-$' : '$') + Math.abs(num).toLocaleString('en-US');
    }

    function parseIsoDate(str) {
        if (!str || typeof str !== 'string') return null;
        const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const y = parseInt(m[1], 10);
        const mo = parseInt(m[2], 10);
        const d = parseInt(m[3], 10);
        const dt = new Date(y, mo - 1, d);
        if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
        return { y, m: mo, d };
    }

    function buildPayDateIso(year, month, payDay) {
        const y = parseInt(year, 10);
        const m = parseInt(month, 10);
        const lastDay = new Date(y, m, 0).getDate();
        const d = Math.max(1, Math.min(lastDay, Math.min(28, parseInt(payDay, 10) || 15)));
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    function nowStampStr() {
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    function dateToSys04CellKey(year, month, sys04StartYear, catIdx) {
        const y = parseInt(year, 10);
        const m = parseInt(month, 10);
        if (isNaN(y) || isNaN(m) || m < 1 || m > 12) return null;
        const yIdx = y - sys04StartYear + 1;
        if (yIdx < 1 || yIdx > 99) return null;
        const mIdx = m - 1;
        return {
            key: `Y${yIdx}_M${mIdx}_Cat${catIdx}`,
            yIdx,
            mIdx,
            monthKey: `Y${yIdx}_M${mIdx}`,
            billingMonth: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`
        };
    }

    // ==================== 預設與標準化設定 ====================
    function createDefaultSyncConfig() {
        return {
            schemaVer: 1,
            syncEnabled: false,
            actualHandlingMode: 'forecast_first_alert', // 'forecast_first_alert' | 'overwrite_actual'
            skipClosedMonths: true,
            syncStartDate: '',
            autoSyncOnSave: false,
            conflictStrategy: 'skip', // 'skip' | 'append' | 'overwrite'
            defaultPayDay: 15,
            targetAccountKey: '', // '' | 'bank:<id>' | 'cash:<id>'
            lastSyncAt: '',
            lastSyncSummary: '',
            skippedConflictCount: 0,
            skippedConflictMonths: []
        };
    }

    function ensureSyncConfig(stateObj) {
        if (!stateObj || typeof stateObj !== 'object') return createDefaultSyncConfig();
        const base = createDefaultSyncConfig();
        const cur = (stateObj.sys04SyncConfig && typeof stateObj.sys04SyncConfig === 'object')
            ? stateObj.sys04SyncConfig
            : {};
        const merged = Object.assign({}, base, cur);
        merged.syncEnabled = !!merged.syncEnabled;
        if (!['forecast_first_alert', 'overwrite_actual'].includes(merged.actualHandlingMode)) {
            merged.actualHandlingMode = 'forecast_first_alert';
        }
        merged.skipClosedMonths = merged.skipClosedMonths !== false;
        merged.syncStartDate = (typeof merged.syncStartDate === 'string' && parseIsoDate(merged.syncStartDate))
            ? merged.syncStartDate.trim()
            : '';
        merged.autoSyncOnSave = !!merged.autoSyncOnSave;
        if (!['skip', 'append', 'overwrite'].includes(merged.conflictStrategy)) {
            merged.conflictStrategy = 'skip';
        }
        const pd = parseInt(merged.defaultPayDay, 10);
        merged.defaultPayDay = (!isNaN(pd) && pd >= 1 && pd <= 28) ? pd : 15;
        merged.targetAccountKey = typeof merged.targetAccountKey === 'string' ? merged.targetAccountKey.trim() : '';
        merged.lastSyncAt = typeof merged.lastSyncAt === 'string' ? merged.lastSyncAt : '';
        merged.lastSyncSummary = typeof merged.lastSyncSummary === 'string' ? merged.lastSyncSummary : '';
        merged.skippedConflictCount = Math.max(0, Number(merged.skippedConflictCount) || 0);
        merged.skippedConflictMonths = Array.isArray(merged.skippedConflictMonths) ? merged.skippedConflictMonths : [];
        stateObj.sys04SyncConfig = merged;
        return merged;
    }

    // ==================== 嚴格鎖定「既有持股／主組合」讀取器 ====================
    function resolvePrimaryPortfolioInfo(stateObj) {
        if (!stateObj || typeof stateObj !== 'object') {
            return { primary: null, targets: [], isViewingPrimary: true, activePortfolioName: '' };
        }
        try {
            if (typeof global.ensurePortfoliosInitialized === 'function') {
                global.ensurePortfoliosInitialized();
            }
        } catch (e) {}

        const portfolios = Array.isArray(stateObj.portfolios) ? stateObj.portfolios : [];
        if (portfolios.length === 0) {
            const fallbackTargets = Array.isArray(stateObj.targets) ? stateObj.targets : [];
            return {
                primary: { id: 'main', name: '既有持股／主組合', isPrimary: true, targets: fallbackTargets },
                targets: fallbackTargets,
                isViewingPrimary: true,
                activePortfolioName: '既有持股／主組合'
            };
        }

        const primary = portfolios.find(p => p && p.isPrimary === true)
            || portfolios.find(p => p && p.id === 'main')
            || portfolios[0];

        const activeId = stateObj.activePortfolioId || primary.id;
        const isViewingPrimary = String(activeId) === String(primary.id);
        const activePort = portfolios.find(p => p && String(p.id) === String(activeId)) || primary;

        // 若當下畫面在主組合，直接讀 appState.targets；若在模擬組合，嚴格讀 primary.targets，絕不混入模擬組合
        const targets = isViewingPrimary
            ? (Array.isArray(stateObj.targets) ? stateObj.targets : (Array.isArray(primary.targets) ? primary.targets : []))
            : (Array.isArray(primary.targets) ? primary.targets : []);

        return {
            primary,
            targets,
            isViewingPrimary,
            activePortfolioName: (activePort && activePort.name) ? activePort.name : '既有持股／主組合'
        };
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
        sys04._lastExternalSyncSource = 'SYS_08_SYNC';
        if (Array.isArray(sys04.customCategoryList) && !sys04.customCategoryList.includes('股利收入')) {
            const idx = sys04.customCategoryList.indexOf('股利投資收益');
            if (idx >= 0) sys04.customCategoryList.splice(idx + 1, 0, '股利收入');
            else sys04.customCategoryList.push('股利收入');
        }
        const serialized = JSON.stringify(sys04);
        try {
            if (global.AppStorage && typeof global.AppStorage.setItem === 'function') {
                await global.AppStorage.setItem(SYS04_STORAGE_KEY, serialized);
            }
        } catch (e) {}
        try {
            localStorage.setItem(SYS04_STORAGE_KEY, serialized);
        } catch (e) {}
        try {
            if (typeof BroadcastChannel !== 'undefined') {
                const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_08_SYNC', syncAt, timestamp: syncAt });
                ch.close();
            }
        } catch (e) {}
    }

    function listSys04Accounts(sys04) {
        const opts = [{ key: '', label: '現金 (未指定 · 沿用 SYS_04 預設)' }];
        if (!sys04 || typeof sys04 !== 'object') return opts;
        if (Array.isArray(sys04.transferBanks)) {
            sys04.transferBanks.forEach(b => {
                if (b && b.id) {
                    opts.push({ key: `bank:${b.id}`, label: `🏦 ${b.name || b.id}`, type: 'bank', id: b.id, name: b.name || b.id });
                }
            });
        }
        if (Array.isArray(sys04.cashAccounts)) {
            sys04.cashAccounts.forEach(c => {
                if (c && c.id) {
                    opts.push({ key: `cash:${c.id}`, label: `💵 ${c.name || c.id}`, type: 'cash', id: c.id, name: c.name || c.id });
                }
            });
        }
        return opts;
    }

    function applyAccountToEntry(entry, accountKey, sys04) {
        if (!entry || !accountKey) return;
        const opts = listSys04Accounts(sys04);
        const found = opts.find(o => o.key === accountKey);
        if (!found) return;
        if (found.type === 'bank') {
            entry.paymentMethod = 'transfer';
            entry.bankId = found.id;
            entry.bankName = found.name;
        } else if (found.type === 'cash') {
            entry.paymentMethod = 'cash';
            entry.cashAccountId = found.id;
            entry.cashAccountName = found.name;
        }
    }

    // ==================== 候選配息事件提取器（僅主組合 × 既有年度卡片） ====================
    function isAccumulatingOrNonDistributingTarget(target) {
        if (!target || typeof target !== 'object') return true;
        if (target.frequency === 'none') return true;
        const rawPay = Array.isArray(target.payMonths)
            ? target.payMonths.map(Number).filter(m => Number.isInteger(m) && m >= 1 && m <= 12)
            : [];
        if (rawPay.length === 0) return true;
        const fullName = String(target.fullName || target.name || '');
        const codeUpper = String(target.code || '').trim().toUpperCase();
        // 已知純累積型或不配息 ETF（除非使用者手動填入有效配息月與實際金額）
        const knownNoDiv = new Set(['009816', '009826', '00646', '00662', '00757', '00924']);
        if (knownNoDiv.has(codeUpper) && target.frequency === 'custom' && rawPay.length <= 1) {
            // 仍允許使用者手動填過 actualAmount 或明確設過配息率時透過下方 estNet/actualAmt 判斷
            return false;
        }
        if (/累積型|不配息/.test(fullName) && rawPay.length === 0) return true;
        return false;
    }

    function resolveTargetShortName(target) {
        const codeUpper = String((target && target.code) || '').trim().toUpperCase();
        const codeEsc = codeUpper.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const stripCode = (s) => {
            const txt = String(s || '').trim();
            if (!txt) return '';
            const cleaned = txt.replace(new RegExp(`^${codeEsc}[\\s\\-·:：]*`, 'i'), '').trim();
            if (!cleaned || cleaned.toUpperCase() === codeUpper) return '';
            return cleaned;
        };

        const candidates = [
            target && target.shortName,
            target && target.name,
            global.SYS08_ETF_PRESET_DB && global.SYS08_ETF_PRESET_DB[codeUpper] && global.SYS08_ETF_PRESET_DB[codeUpper].shortName,
            global.__SYS08_SCALE_CATALOG && global.__SYS08_SCALE_CATALOG[codeUpper] && global.__SYS08_SCALE_CATALOG[codeUpper].name,
            global.__SYS08_NAV_COMP_DB && global.__SYS08_NAV_COMP_DB[codeUpper] && global.__SYS08_NAV_COMP_DB[codeUpper].name
        ];
        for (let i = 0; i < candidates.length; i++) {
            const resolved = stripCode(candidates[i]);
            if (resolved) return resolved;
        }
        return '';
    }

    function resolvePeriodLabel(target, periodIdx, payMonth, totalLen, qObj) {
        if (qObj && qObj.q && String(qObj.q).trim()) {
            return String(qObj.q).trim();
        }
        try {
            if (typeof global.formatPeriodLabelWithEx === 'function') {
                return global.formatPeriodLabelWithEx(periodIdx, totalLen, payMonth, target.exMonths);
            }
        } catch (e) {}
        if (totalLen === 12) return `${payMonth}月發`;
        if (totalLen === 4) return `Q${periodIdx + 1} (${payMonth}月發)`;
        if (totalLen === 2) return `H${periodIdx + 1} (${payMonth}月發)`;
        if (totalLen === 1) return `全年 (${payMonth}月發)`;
        return `第${periodIdx + 1}期 (${payMonth}月發)`;
    }

    function buildCandidatesFromPrimary(stateObj) {
        const cfg = ensureSyncConfig(stateObj);
        const portInfo = resolvePrimaryPortfolioInfo(stateObj);
        const targets = portInfo.targets;
        const candidates = [];
        const skippedStats = {
            nonDistributingTargets: 0,
            zeroPeriods: 0
        };
        const seenRef = new Set();

        targets.forEach(target => {
            if (!target || !target.code) return;
            const codeUpper = String(target.code).trim().toUpperCase();
            if (!codeUpper) return;

            if (isAccumulatingOrNonDistributingTarget(target)) {
                skippedStats.nonDistributingTargets++;
                return;
            }

            const payMonths = Array.isArray(target.payMonths)
                ? target.payMonths.map(Number).filter(m => Number.isInteger(m) && m >= 1 && m <= 12)
                : [];
            if (payMonths.length === 0) {
                skippedStats.nonDistributingTargets++;
                return;
            }

            const years = Array.isArray(target.years) ? target.years : [];
            if (years.length === 0) return;

            const shortName = resolveTargetShortName(target);
            const getRateFn = typeof global.getPeriodEstPayoutRate === 'function' ? global.getPeriodEstPayoutRate : null;
            const calcNetFn = typeof global.calcQuarterNetPayoutByRate === 'function' ? global.calcQuarterNetPayoutByRate : null;

            years.forEach((yObj, yIdx) => {
                if (!yObj || !yObj.year) return;
                const yearNum = parseInt(yObj.year, 10);
                if (isNaN(yearNum) || yearNum < 1900 || yearNum > 2200) return;
                const quarters = Array.isArray(yObj.quarters) ? yObj.quarters : [];

                payMonths.forEach((pm, pIdx) => {
                    const q = quarters[pIdx];
                    if (!q) return;
                    const payMonth = (Number(q.payMonth) >= 1 && Number(q.payMonth) <= 12) ? Number(q.payMonth) : pm;
                    const payoutRate = getRateFn ? (Number(getRateFn(target, yIdx, pIdx)) || 0) : 0;
                    const netRes = calcNetFn
                        ? calcNetFn(Number(q.shares) || 0, payoutRate, target)
                        : { net: Math.max(0, Math.round((Number(q.shares) || 0) * payoutRate)) };

                    const estNet = Math.max(0, Math.round(Number(netRes && netRes.net) || 0));
                    const actualAmt = Math.max(0, Math.round(Number(q.actualAmount) || 0));

                    if (estNet <= 0 && actualAmt <= 0) {
                        skippedStats.zeroPeriods++;
                        return;
                    }

                    const sourceRef = `SYS_08:${codeUpper}:${yearNum}:M${payMonth}`;
                    if (seenRef.has(sourceRef)) return;
                    seenRef.add(sourceRef);

                    const periodLabel = resolvePeriodLabel(target, pIdx, payMonth, payMonths.length, q);
                    const dateIso = buildPayDateIso(yearNum, payMonth, cfg.defaultPayDay);
                    const titlePart = (shortName && shortName.toUpperCase() !== codeUpper)
                        ? `${codeUpper} ${shortName}`
                        : codeUpper;
                    const descText = `【ETF配息】${titlePart} · ${periodLabel}`;

                    candidates.push({
                        code: codeUpper,
                        shortName,
                        year: yearNum,
                        payMonth,
                        periodLabel,
                        date: dateIso,
                        billingMonth: `${String(yearNum).padStart(4, '0')}-${String(payMonth).padStart(2, '0')}`,
                        item: descText,
                        estAmount: estNet,
                        sys08ActualAmount: actualAmt,
                        sourceRef
                    });
                });
            });
        });

        candidates.sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code));
        return {
            portInfo,
            candidates,
            skippedStats
        };
    }

    // ==================== 差異比對引擎 (planSync) ====================
    function indexExistingSys08Entries(detailsData) {
        const byRef = new Map();
        Object.keys(detailsData || {}).forEach(key => {
            const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
            if (!m) return;
            const yIdx = parseInt(m[1], 10);
            const mIdx = parseInt(m[2], 10);
            const catIdx = parseInt(m[3], 10);
            const arr = detailsData[key];
            if (!Array.isArray(arr)) return;
            arr.forEach((entry, idx) => {
                if (!entry || typeof entry.sourceRef !== 'string' || !entry.sourceRef.startsWith('SYS_08:')) return;
                if (!byRef.has(entry.sourceRef)) byRef.set(entry.sourceRef, []);
                byRef.get(entry.sourceRef).push({ key, yIdx, mIdx, catIdx, idx, entry });
            });
        });
        return byRef;
    }

    function getManualEntriesInCell(detailsData, cellKey) {
        const arr = detailsData && detailsData[cellKey];
        if (!Array.isArray(arr)) return [];
        return arr.filter(it => it && !it.sourceRef);
    }

    function isPendingActualSwitch(entry) {
        if (!entry || typeof entry.sourceRef !== 'string' || !entry.sourceRef.startsWith('SYS_08:')) return false;
        if (entry.manualLocked === true) return false;
        const act = Math.round(Number(entry.sys08ActualAmount) || 0);
        const cur = Math.round(Number(entry.amount) || 0);
        if (act <= 0 || act === cur) return false;
        if (entry.actualSwitchDismissedFor !== null && entry.actualSwitchDismissedFor !== undefined
            && Math.round(Number(entry.actualSwitchDismissedFor)) === act) {
            return false;
        }
        return true;
    }

    function planSync(stateObj, sys04) {
        const cfg = ensureSyncConfig(stateObj);
        const bucket = resolveSys04TargetBucket(sys04);
        const sys04StartYear = parseInt(sys04 && sys04.startYear, 10) || new Date().getFullYear();
        const protectClosed = cfg.skipClosedMonths !== false;
        const effectiveStart = cfg.syncStartDate || '';
        const mode = cfg.actualHandlingMode; // 'forecast_first_alert' | 'overwrite_actual'

        const { portInfo, candidates, skippedStats } = buildCandidatesFromPrimary(stateObj);
        const existingMap = indexExistingSys08Entries(bucket.detailsData);
        const activeRefSet = new Set(candidates.map(c => c.sourceRef));

        const toAdd = [];
        const toUpdate = [];
        const toRemoveOrphan = [];
        const pendingActualAlerts = [];
        const conflictCellsMap = new Map();
        const skipped = {
            beforeStart: 0,
            manualLocked: 0,
            closedMonth: 0,
            outOfRange: 0,
            unchanged: 0,
            nonDistributingTargets: skippedStats.nonDistributingTargets,
            zeroPeriods: skippedStats.zeroPeriods
        };

        const recordConflict = (coord, cand) => {
            const manuals = getManualEntriesInCell(bucket.detailsData, coord.key);
            if (manuals.length === 0) return false;
            if (!conflictCellsMap.has(coord.key)) {
                const manualAmount = manuals.reduce((s, it) => s + Math.abs(Math.round(Number(it.amount) || 0)), 0);
                conflictCellsMap.set(coord.key, {
                    key: coord.key,
                    billingMonth: coord.billingMonth,
                    catIdx: CAT_INC_DIV,
                    catName: '賣股票基金股利',
                    manualCount: manuals.length,
                    manualAmount,
                    sampleItem: manuals[0] ? (manuals[0].item || '舊手動股利') : ''
                });
            }
            return true;
        };

        candidates.forEach(cand => {
            const coord = dateToSys04CellKey(cand.year, cand.payMonth, sys04StartYear, CAT_INC_DIV);
            if (!coord) {
                skipped.outOfRange++;
                return;
            }
            if (effectiveStart && cand.date < effectiveStart) {
                skipped.beforeStart++;
                return;
            }

            const existingList = existingMap.get(cand.sourceRef) || [];
            const primaryExisting = existingList[0] || null;

            if (primaryExisting) {
                const ex = primaryExisting.entry;
                if (ex.manualLocked === true) {
                    skipped.manualLocked++;
                    return;
                }
                const oldMonthKey = `Y${primaryExisting.yIdx}_M${primaryExisting.mIdx}`;
                if (protectClosed && (bucket.closedMonths[oldMonthKey] || bucket.closedMonths[coord.monthKey])) {
                    skipped.closedMonth++;
                    return;
                }

                let nextAmount;
                let nextSyncStatus;
                let nextDismissed = (ex.actualSwitchDismissedFor !== undefined) ? ex.actualSwitchDismissedFor : null;

                if (mode === 'overwrite_actual' && cand.sys08ActualAmount > 0) {
                    nextAmount = cand.sys08ActualAmount;
                    nextSyncStatus = 'actual';
                    nextDismissed = null;
                } else if (mode === 'overwrite_actual' && cand.sys08ActualAmount <= 0) {
                    nextAmount = cand.estAmount;
                    nextSyncStatus = 'forecast';
                    nextDismissed = null;
                } else {
                    // 模式 1（預估優先 + 實績切換提醒）
                    if (ex.syncStatus === 'actual') {
                        // 使用者已在 SYS_04 切為實績：保留目前金額與 actual 狀態，只更新 sys08ActualAmount 讓 SYS_04 自行跳出差異提醒
                        nextAmount = Math.round(Number(ex.amount) || 0);
                        nextSyncStatus = 'actual';
                    } else {
                        // 仍為預估狀態：以最新稅後預估金額為主，絕不強制覆蓋為實績，交由 SYS_04 提醒切換
                        nextAmount = cand.estAmount;
                        nextSyncStatus = 'forecast';
                    }
                }

                const nextEntry = {
                    date: cand.date,
                    billingMonth: coord.billingMonth,
                    category: '股利收入',
                    tag: '股利收入',
                    item: cand.item,
                    amount: nextAmount,
                    sourceRef: cand.sourceRef,
                    sourceModule: 'SYS_08',
                    syncStatus: nextSyncStatus,
                    estAmount: cand.estAmount,
                    sys08ActualAmount: cand.sys08ActualAmount,
                    actualSwitchDismissedFor: nextDismissed,
                    manualLocked: false
                };

                // 保留既有帳戶設定（或套用目前選擇）
                if (cfg.targetAccountKey) {
                    applyAccountToEntry(nextEntry, cfg.targetAccountKey, sys04);
                } else if (ex.paymentMethod) {
                    nextEntry.paymentMethod = ex.paymentMethod;
                    if (ex.bankId) nextEntry.bankId = ex.bankId;
                    if (ex.bankName) nextEntry.bankName = ex.bankName;
                    if (ex.cashAccountId) nextEntry.cashAccountId = ex.cashAccountId;
                    if (ex.cashAccountName) nextEntry.cashAccountName = ex.cashAccountName;
                }

                const moved = primaryExisting.key !== coord.key;
                const changed = moved
                    || ex.date !== nextEntry.date
                    || ex.billingMonth !== nextEntry.billingMonth
                    || ex.item !== nextEntry.item
                    || Math.round(Number(ex.amount) || 0) !== nextEntry.amount
                    || (ex.syncStatus || 'forecast') !== nextEntry.syncStatus
                    || Math.round(Number(ex.estAmount) || 0) !== nextEntry.estAmount
                    || Math.round(Number(ex.sys08ActualAmount) || 0) !== nextEntry.sys08ActualAmount
                    || (ex.tag || '') !== nextEntry.tag
                    || (ex.category || '') !== nextEntry.category
                    || existingList.length > 1;

                if (isPendingActualSwitch(nextEntry)) {
                    pendingActualAlerts.push({
                        code: cand.code,
                        shortName: cand.shortName,
                        billingMonth: coord.billingMonth,
                        currentAmount: nextEntry.amount,
                        actualAmount: nextEntry.sys08ActualAmount,
                        sourceRef: cand.sourceRef
                    });
                }

                if (!changed) {
                    skipped.unchanged++;
                    return;
                }

                const hasManualConflict = recordConflict(coord, cand);
                toUpdate.push({
                    candidate: cand,
                    fromKey: primaryExisting.key,
                    toKey: coord.key,
                    moved,
                    hasManualConflict,
                    fromAmount: Math.round(Number(ex.amount) || 0),
                    nextEntry
                });
                return;
            }

            if (protectClosed && bucket.closedMonths[coord.monthKey]) {
                skipped.closedMonth++;
                return;
            }

            const hasManualConflict = recordConflict(coord, cand);
            const useActualDirect = (mode === 'overwrite_actual' && cand.sys08ActualAmount > 0);
            const initAmount = useActualDirect ? cand.sys08ActualAmount : cand.estAmount;
            const initStatus = useActualDirect ? 'actual' : 'forecast';

            const newEntry = {
                date: cand.date,
                billingMonth: coord.billingMonth,
                category: '股利收入',
                tag: '股利收入',
                item: cand.item,
                amount: initAmount,
                sourceRef: cand.sourceRef,
                sourceModule: 'SYS_08',
                syncStatus: initStatus,
                estAmount: cand.estAmount,
                sys08ActualAmount: cand.sys08ActualAmount,
                actualSwitchDismissedFor: null,
                manualLocked: false
            };
            if (cfg.targetAccountKey) {
                applyAccountToEntry(newEntry, cfg.targetAccountKey, sys04);
            }

            if (isPendingActualSwitch(newEntry)) {
                pendingActualAlerts.push({
                    code: cand.code,
                    shortName: cand.shortName,
                    billingMonth: coord.billingMonth,
                    currentAmount: newEntry.amount,
                    actualAmount: newEntry.sys08ActualAmount,
                    sourceRef: cand.sourceRef
                });
            }

            toAdd.push({
                candidate: cand,
                toKey: coord.key,
                hasManualConflict,
                newEntry
            });
        });

        // 孤兒清理：嚴格僅清理前綴為 SYS_08: 且未結帳、未手動鎖定的已移除標的／期別
        existingMap.forEach((locs, ref) => {
            if (!ref.startsWith('SYS_08:')) return;
            if (activeRefSet.has(ref)) return;
            locs.forEach(loc => {
                const e = loc.entry;
                if (!e || e.manualLocked === true) return;
                const mk = `Y${loc.yIdx}_M${loc.mIdx}`;
                if (protectClosed && bucket.closedMonths[mk]) return;
                // 若有 syncStartDate 保護，不誤清早於起始日的既有紀錄
                if (effectiveStart && e.date && e.date < effectiveStart) return;
                toRemoveOrphan.push({
                    sourceRef: ref,
                    fromKey: loc.key,
                    entry: e,
                    reason: '清理已移除標的／歸零期別'
                });
            });
        });

        const conflicts = Array.from(conflictCellsMap.values()).sort((a, b) => a.billingMonth.localeCompare(b.billingMonth));

        return {
            portInfo,
            ledgerId: bucket.ledgerId,
            sys04StartYear,
            effectiveStart,
            protectClosed,
            mode,
            toAdd,
            toUpdate,
            toRemoveOrphan,
            pendingActualAlerts,
            conflicts,
            skipped,
            totalSkipped: skipped.beforeStart + skipped.manualLocked + skipped.closedMonth + skipped.outOfRange + skipped.unchanged
        };
    }

    function applySyncPlan(plan, sys04, conflictStrategyOverride = null) {
        const bucket = resolveSys04TargetBucket(sys04);
        const details = bucket.detailsData;
        const strategy = ['overwrite', 'skip', 'append'].includes(conflictStrategyOverride)
            ? conflictStrategyOverride
            : 'skip';

        const conflictByKey = new Map((plan.conflicts || []).map(c => [c.key, c]));
        const purgedManualKeys = new Set();
        const skippedConflictMonthsSet = new Set();

        const removeByRef = (ref) => {
            if (!ref || !String(ref).startsWith('SYS_08:')) return;
            Object.keys(details).forEach(k => {
                const arr = details[k];
                if (!Array.isArray(arr)) return;
                const next = arr.filter(it => {
                    if (!it || String(it.sourceRef) !== ref) return true;
                    if (it.manualLocked === true) return true;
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
                    // 僅移除無 sourceRef 的舊手動股利，絕不碰 SYS_09: / SYS_18: 或已鎖定項目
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
            removeByRef(item.sourceRef);
            removed++;
        });

        plan.toUpdate.forEach(item => {
            if (!handleManualConflictBeforeWrite(item.toKey)) {
                skippedConflict++;
                return;
            }
            removeByRef(item.nextEntry.sourceRef);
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
            pendingActualCount: (plan.pendingActualAlerts || []).length,
            conflictStrategyUsed: strategy,
            skipped: plan.skipped
        };
    }

    // ==================== 控制器與防重入鎖 ====================
    let _hostHooks = null;
    let _autoSyncTimer = null;
    let _isSyncRunning = false;
    let _suppressAutoSyncCount = 0;
    let _advancedExpanded = false;
    let _cachedAccounts = [{ key: '', label: '現金 (未指定 · 沿用 SYS_04 預設)' }];

    function getState() {
        return (_hostHooks && typeof _hostHooks.getState === 'function') ? _hostHooks.getState() : (global.appState || null);
    }

    function notifyToast(msg, type = 'info') {
        if (_hostHooks && typeof _hostHooks.showToast === 'function') {
            _hostHooks.showToast(msg, type);
        } else if (typeof global.showToast === 'function') {
            global.showToast(msg, type);
        }
    }

    async function persistSys08State(opts = {}) {
        const skipAuto = opts.skipAutoSync !== false;
        if (skipAuto) _suppressAutoSyncCount++;
        try {
            if (_hostHooks && typeof _hostHooks.saveState === 'function') {
                await _hostHooks.saveState();
            } else if (typeof global.saveToLocalStorage === 'function') {
                await global.saveToLocalStorage();
            }
        } finally {
            if (skipAuto) {
                setTimeout(() => {
                    _suppressAutoSyncCount = Math.max(0, _suppressAutoSyncCount - 1);
                }, 0);
            }
        }
    }

    function updatePanelStatusOnly() {
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        const lastEl = document.getElementById('s08LastSyncStatusLine');
        if (lastEl) {
            lastEl.innerHTML = `最近同步：${cfg.lastSyncAt ? `${escHtml(cfg.lastSyncAt)}（${escHtml(cfg.lastSyncSummary)}）` : '尚未執行同步'}`;
        }
        const skipBanner = document.getElementById('s08SkippedConflictBanner');
        if (skipBanner) {
            if (cfg.skippedConflictCount > 0) {
                const sample = (cfg.skippedConflictMonths || []).slice(0, 4).join('、');
                const more = (cfg.skippedConflictMonths || []).length > 4 ? '…' : '';
                skipBanner.style.display = 'flex';
                const txtEl = document.getElementById('s08SkippedConflictText');
                if (txtEl) {
                    txtEl.textContent = `⚠ 偵測到 ${cfg.skippedConflictCount} 個月份已有舊手動股利紀錄被略過${sample ? `（${sample}${more}）` : ''}`;
                }
            } else {
                skipBanner.style.display = 'none';
            }
        }
    }

    async function commitSyncPlan(plan, sys04, options = {}) {
        const st = getState();
        if (!st) return null;
        const cfg = ensureSyncConfig(st);
        const strategy = ['overwrite', 'skip', 'append'].includes(options.conflictStrategy)
            ? options.conflictStrategy
            : cfg.conflictStrategy;

        const res = applySyncPlan(plan, sys04, strategy);
        const hasWrite = (res.added + res.updated + res.removed) > 0;
        if (hasWrite) {
            await saveSys04Payload(sys04);
        }

        const stamp = nowStampStr();
        const parts = [`新增 ${res.added}`, `更新 ${res.updated}`];
        if (res.removed > 0) parts.push(`清理 ${res.removed}`);
        if (res.pendingActualCount > 0) parts.push(`待切換實績 ${res.pendingActualCount}`);
        if (res.skippedConflict > 0) parts.push(`略過衝突 ${res.skippedConflict}`);
        if (plan.skipped.closedMonth > 0) parts.push(`保護已結 ${plan.skipped.closedMonth}`);
        if (plan.skipped.manualLocked > 0) parts.push(`手動鎖定 ${plan.skipped.manualLocked}`);

        cfg.lastSyncAt = stamp;
        cfg.lastSyncSummary = parts.join(' · ');
        cfg.skippedConflictCount = res.skippedConflictMonths.length;
        cfg.skippedConflictMonths = res.skippedConflictMonths;

        await persistSys08State({ skipAutoSync: true });
        if (options.preservePanelDom) {
            updatePanelStatusOnly();
        } else {
            renderSyncPanel();
        }

        if (!options.silent) {
            notifyToast(`✅ ETF 配息已同步至流水帳（${cfg.lastSyncSummary}）`, 'success');
        }
        return res;
    }

    async function runSyncNow(options = {}) {
        if (_isSyncRunning && options.isBackgroundAuto) return null;
        const st = getState();
        if (!st) return null;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncEnabled && !options.ignoreDisabled) {
            if (!options.silent) notifyToast('請先開啟「啟動同步至現金流流水帳」總開關', 'info');
            return null;
        }
        _isSyncRunning = true;
        try {
            const sys04 = await loadSys04Payload();
            _cachedAccounts = listSys04Accounts(sys04);
            const plan = planSync(st, sys04);
            const skipPreview = !!options.skipPreview;
            if (!skipPreview) {
                openPreviewModal(plan, sys04, options);
                return { previewOpened: true, plan };
            }
            return await commitSyncPlan(plan, sys04, options);
        } finally {
            _isSyncRunning = false;
        }
    }

    function scheduleAutoSyncIfEnabled() {
        if (_suppressAutoSyncCount > 0 || _isSyncRunning) return;
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        if (!cfg.syncEnabled || !cfg.autoSyncOnSave) return;
        if (_autoSyncTimer) clearTimeout(_autoSyncTimer);
        _autoSyncTimer = setTimeout(async () => {
            _autoSyncTimer = null;
            if (_suppressAutoSyncCount > 0 || _isSyncRunning) return;
            await runSyncNow({
                skipPreview: true,
                silent: true,
                isBackgroundAuto: true,
                preservePanelDom: true
            });
        }, 450);
    }

    // ==================== UI：暖紙色＋森林綠同步控制面板與彈窗（零 backdrop-filter: blur） ====================
    function injectStylesOnce() {
        if (document.getElementById('sys08-sys04-sync-styles')) return;
        const style = document.createElement('style');
        style.id = 'sys08-sys04-sync-styles';
        style.textContent = `
            .s08-sync-panel {
                border: 1.5px solid #d3ccc0;
                border-radius: 10px;
                background: #faf8f5;
                overflow: hidden;
                box-shadow: 0 1px 3px rgba(34, 46, 39, 0.06);
            }
            .s08-sync-head {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 10px 15px;
                background: linear-gradient(135deg, #222e27 0%, #3b5245 100%);
                color: #faf8f5;
            }
            .s08-sync-body {
                padding: 13px 15px;
                display: flex;
                flex-direction: column;
                gap: 10px;
                font-size: 12.5px;
                color: #222e27;
            }
            .s08-sync-cards {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
                gap: 12px;
            }
            .s08-sync-box {
                background: #ffffff;
                border: 1px solid #dfd8cc;
                border-radius: 9px;
                padding: 11px 13px;
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .s08-adv-drawer {
                background: #f5f1ea;
                border: 1px solid #dfd8cc;
                border-radius: 9px;
                padding: 11px 13px;
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
                gap: 10px;
                font-size: 12px;
            }
            .s08-sync-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 2px 9px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 700;
            }
            .s08-sync-pill.is-on { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
            .s08-sync-pill.is-off { background: rgba(255,255,255,0.16); color: #e2e8f0; border: 1px solid rgba(255,255,255,0.28); }
            .s08-lock-pill {
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 2px 9px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 700;
                background: rgba(200, 111, 50, 0.22);
                color: #fde68a;
                border: 1px solid rgba(253, 230, 138, 0.45);
            }
            .s08-switch {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                cursor: pointer;
                font-weight: 700;
                font-size: 12.5px;
                user-select: none;
            }
            .s08-switch input { width: 15px; height: 15px; accent-color: #c86f32; cursor: pointer; }
            .s08-btn-primary {
                background: #3b5245; color: #fff; border: none;
                padding: 6px 13px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s08-btn-primary:hover { background: #222e27; }
            .s08-btn-amber {
                background: #c86f32; color: #fff; border: none;
                padding: 6px 13px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s08-btn-amber:hover { background: #a85921; }
            .s08-btn-ghost {
                background: #fff; color: #334155; border: 1px solid #cbd5e1;
                padding: 5px 11px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s08-btn-ghost:hover { background: #f8fafc; }
            .s08-btn-danger {
                background: #fef2f2; color: #b91c1c; border: 1px solid #fca5a5;
                padding: 6px 12px; border-radius: 7px; font-size: 12px; font-weight: 700; cursor: pointer;
            }
            .s08-btn-danger:hover { background: #fee2e2; }
            .s08-modal-backdrop {
                position: fixed;
                inset: 0;
                z-index: 9990;
                background: rgba(15, 23, 18, 0.56);
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            .s08-modal-backdrop.hidden { display: none !important; }
            .s08-modal-card {
                width: min(740px, 100%);
                max-height: 86vh;
                overflow-y: auto;
                background: #faf8f5;
                border: 1.5px solid #cfc7ba;
                border-radius: 12px;
                box-shadow: 0 18px 42px rgba(15, 23, 18, 0.28);
                color: #222e27;
            }
            .s08-modal-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 12px 16px;
                background: #222e27;
                color: #fff;
                border-bottom: 1px solid #d3ccc0;
            }
            .s08-modal-body { padding: 14px 16px; font-size: 12.5px; }
            .s08-modal-foot {
                padding: 11px 16px;
                background: #f1ede6;
                border-top: 1px solid #dfd8cc;
                display: flex;
                flex-wrap: wrap;
                justify-content: flex-end;
                gap: 8px;
            }
        `;
        document.head.appendChild(style);
    }

    function ensureSyncPanelContainer() {
        let host = document.getElementById('sys08-sys04-sync-panel-host');
        if (host) return host;
        const catalogView = document.getElementById('catalogView');
        if (!catalogView || !catalogView.parentNode) return null;
        host = document.createElement('div');
        host.id = 'sys08-sys04-sync-panel-host';
        host.className = 'no-print';
        catalogView.parentNode.insertBefore(host, catalogView);
        return host;
    }

    function ensureModalBackdrop(id) {
        let el = document.getElementById(id);
        if (!el) {
            el = document.createElement('div');
            el.id = id;
            el.className = 's08-modal-backdrop hidden';
            document.body.appendChild(el);
        }
        return el;
    }

    function renderSyncPanel() {
        injectStylesOnce();
        const host = ensureSyncPanelContainer();
        const st = getState();
        if (!host || !st) return;

        const cfg = ensureSyncConfig(st);
        const portInfo = resolvePrimaryPortfolioInfo(st);
        const primaryCount = portInfo.targets.length;
        const on = !!cfg.syncEnabled;
        const skipMonthsTxt = (cfg.skippedConflictMonths || []).slice(0, 4).join('、')
            + ((cfg.skippedConflictMonths || []).length > 4 ? '…' : '');

        const accountOptionsHtml = _cachedAccounts.map(a =>
            `<option value="${escHtml(a.key)}" ${cfg.targetAccountKey === a.key ? 'selected' : ''}>${escHtml(a.label)}</option>`
        ).join('');

        host.innerHTML = `
            <div class="s08-sync-panel" id="sys08Sys04SyncPanel">
                <div class="s08-sync-head">
                    <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;">
                        <strong style="font-size:13px;">🔗 ETF 配息同步至現金流流水帳</strong>
                        <label class="s08-switch" style="color:#fff;">
                            <input type="checkbox" id="s08SyncEnabledToggle" ${on ? 'checked' : ''} />
                            <span>啟動串接</span>
                        </label>
                        <span class="s08-sync-pill ${on ? 'is-on' : 'is-off'}" id="s08SyncStatusPill">${on ? '已開啟' : '未開啟'}</span>
                        <span class="s08-lock-pill" id="s08PrimaryLockBadge" title="同步引擎嚴格鎖定既有持股／主組合，所有模擬組合絕不混入或寫入流水帳">
                            🔒 鎖定來源：既有持股／主組合（共 ${primaryCount} 檔）
                        </span>
                        ${!portInfo.isViewingPrimary ? `<span style="font-size:11px;color:#fcd34d;font-weight:700;">（目前瀏覽模擬組合，同步仍僅抓主組合）</span>` : ''}
                    </div>
                    <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                        ${on ? `<button type="button" id="s08SyncPreviewBtn" class="s08-btn-amber">🔍 預覽並同步至流水帳</button>` : ''}
                        ${on ? `<button type="button" id="s08AdvancedToggleBtn" class="s08-btn-ghost" style="padding:5px 10px;font-size:11.5px;">⚙️ 進階設定 ${_advancedExpanded ? '▲' : '▼'}</button>` : ''}
                    </div>
                </div>

                <div class="s08-sync-body" id="s08SyncBody" style="${on ? '' : 'display:none;'}">
                    <div class="s08-sync-cards">
                        <!-- 左卡：實績處理模式 -->
                        <div class="s08-sync-box">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                                <strong style="color:#222e27;font-size:12.5px;">📌 實績處理模式</strong>
                                <span style="font-size:11px;color:#5e7568;">寫入變動收入 → 賣股票基金股利（股利收入）</span>
                            </div>
                            <label style="display:flex;align-items:flex-start;gap:6px;cursor:pointer;line-height:1.45;">
                                <input type="radio" name="s08ActualMode" value="forecast_first_alert" ${cfg.actualHandlingMode === 'forecast_first_alert' ? 'checked' : ''} style="margin-top:3px;accent-color:#3b5245;" />
                                <span><strong>預估優先，實績入帳後於 SYS_04 提醒切換（預設）</strong><br><span style="font-size:11px;color:#5e7568;">一律先寫入稅後預估金額，SYS_08 填入實績後在流水帳跳出 🔔 提醒由你決定切換。</span></span>
                            </label>
                            <label style="display:flex;align-items:flex-start;gap:6px;cursor:pointer;line-height:1.45;">
                                <input type="radio" name="s08ActualMode" value="overwrite_actual" ${cfg.actualHandlingMode === 'overwrite_actual' ? 'checked' : ''} style="margin-top:3px;accent-color:#c86f32;" />
                                <span><strong>已有實績時直接覆寫為實績</strong><br><span style="font-size:11px;color:#5e7568;">當期有實際入帳金額即直接以實績寫入（仍受已結帳與手動鎖定保護）。</span></span>
                            </label>
                        </div>

                        <!-- 右卡：入帳日期、帳戶與自動同步 -->
                        <div class="s08-sync-box">
                            <strong style="color:#222e27;font-size:12.5px;">🗓️ 入帳設定與保護</strong>
                            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:center;">
                                <label style="display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:#475569;font-weight:700;">
                                    <span>預設發放入帳日（1~28號）</span>
                                    <input type="number" id="s08DefaultPayDayInput" min="1" max="28" value="${cfg.defaultPayDay}" style="border:1px solid #cbd5e1;border-radius:6px;padding:4px 7px;font-size:12px;font-family:monospace;font-weight:700;background:#fff;color:#222e27;" />
                                </label>
                                <label style="display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:#475569;font-weight:700;">
                                    <span>入帳帳戶</span>
                                    <select id="s08TargetAccountSelect" style="border:1px solid #cbd5e1;border-radius:6px;padding:4px 7px;font-size:12px;background:#fff;color:#222e27;">
                                        ${accountOptionsHtml}
                                    </select>
                                </label>
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:12px;padding-top:3px;border-top:1px dashed #e5dfd5;">
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-weight:700;color:#166534;font-size:12px;">
                                    <input type="checkbox" id="s08SkipClosedChk" ${cfg.skipClosedMonths ? 'checked' : ''} style="accent-color:#15803d;" />
                                    <span>自動略過 SYS_04 已結帳月份</span>
                                </label>
                                <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-weight:700;color:#222e27;font-size:12px;">
                                    <input type="checkbox" id="s08AutoSyncOnSaveChk" ${cfg.autoSyncOnSave ? 'checked' : ''} style="accent-color:#c86f32;" />
                                    <span>存檔自動同步</span>
                                </label>
                            </div>
                        </div>
                    </div>

                    <!-- 折疊區：進階設定 -->
                    <div id="s08AdvancedDrawer" class="s08-adv-drawer" style="display:${_advancedExpanded ? 'grid' : 'none'};">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <span style="color:#475569;font-weight:700;">僅同步此日期之後（選填，留空＝全部已建年度）：</span>
                            <input type="date" id="s08SyncStartDateInput" value="${escHtml(cfg.syncStartDate || '')}" style="border:1px solid #cbd5e1;border-radius:5px;padding:3px 6px;font-family:monospace;font-size:11.5px;background:#fff;" />
                            ${cfg.syncStartDate ? `<button type="button" id="s08ClearStartDateBtn" class="s08-btn-ghost" style="padding:2px 7px;font-size:11px;">清空</button>` : ''}
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                            <label for="s08ConflictPrefSelect" style="color:#475569;font-weight:700;">遇舊手動股利衝突時：</label>
                            <select id="s08ConflictPrefSelect" style="flex:1;min-width:150px;border:1px solid #cbd5e1;border-radius:6px;padding:4px 7px;font-size:12px;background:#fff;">
                                <option value="skip" ${cfg.conflictStrategy === 'skip' ? 'selected' : ''}>略過保留舊資料（預設）</option>
                                <option value="append" ${cfg.conflictStrategy === 'append' ? 'selected' : ''}>保留舊資料並併存新增</option>
                                <option value="overwrite" ${cfg.conflictStrategy === 'overwrite' ? 'selected' : ''}>覆蓋接管未結舊手動股利</option>
                            </select>
                        </div>
                    </div>

                    <!-- 底部狀態列與衝突接管提示 -->
                    <div style="display:flex;flex-direction:column;gap:6px;">
                        <div id="s08SkippedConflictBanner" style="display:${cfg.skippedConflictCount > 0 ? 'flex' : 'none'};align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:#fff7ed;border:1.5px solid #fb923c;border-radius:8px;padding:7px 12px;color:#9a3412;font-size:12px;font-weight:700;">
                            <span id="s08SkippedConflictText">⚠ 偵測到 ${cfg.skippedConflictCount} 個月份已有舊手動股利紀錄被略過${skipMonthsTxt ? `（${escHtml(skipMonthsTxt)}）` : ''}</span>
                            <button type="button" id="s08OneClickTakeoverBtn" class="s08-btn-amber" style="padding:4px 10px;font-size:11.5px;">⚡ 一鍵接管未結舊手動股利</button>
                        </div>
                        <div id="s08LastSyncStatusLine" style="font-size:11.5px;color:#5e7568;">
                            最近同步：${cfg.lastSyncAt ? `${escHtml(cfg.lastSyncAt)}（${escHtml(cfg.lastSyncSummary)}）` : '尚未執行同步'}
                        </div>
                    </div>
                </div>
            </div>
        `;

        bindPanelEvents(cfg);
    }

    function bindPanelEvents(cfg) {
        const toggleEl = document.getElementById('s08SyncEnabledToggle');
        if (toggleEl) {
            toggleEl.addEventListener('change', async (e) => {
                cfg.syncEnabled = !!e.target.checked;
                await persistSys08State({ skipAutoSync: true });
                if (cfg.syncEnabled) {
                    const sys04 = await loadSys04Payload();
                    _cachedAccounts = listSys04Accounts(sys04);
                }
                renderSyncPanel();
                notifyToast(cfg.syncEnabled ? '✅ 已開啟 ETF 配息同步至流水帳（僅同步主組合既有年度）' : '已關閉 ETF 配息同步（已寫入紀錄完整保留）', 'info');
            });
        }

        const previewBtn = document.getElementById('s08SyncPreviewBtn');
        if (previewBtn) {
            previewBtn.addEventListener('click', () => runSyncNow({ skipPreview: false }));
        }

        const advBtn = document.getElementById('s08AdvancedToggleBtn');
        if (advBtn) {
            advBtn.addEventListener('click', () => {
                _advancedExpanded = !_advancedExpanded;
                const d = document.getElementById('s08AdvancedDrawer');
                if (d) d.style.display = _advancedExpanded ? 'grid' : 'none';
                advBtn.textContent = `⚙️ 進階設定 ${_advancedExpanded ? '▲' : '▼'}`;
            });
        }

        document.querySelectorAll('input[name="s08ActualMode"]').forEach(r => {
            r.addEventListener('change', async () => {
                if (!r.checked) return;
                cfg.actualHandlingMode = r.value === 'overwrite_actual' ? 'overwrite_actual' : 'forecast_first_alert';
                await persistSys08State({ skipAutoSync: true });
            });
        });

        const payDayEl = document.getElementById('s08DefaultPayDayInput');
        if (payDayEl) {
            payDayEl.addEventListener('change', async () => {
                const v = Math.max(1, Math.min(28, parseInt(payDayEl.value, 10) || 15));
                cfg.defaultPayDay = v;
                payDayEl.value = String(v);
                await persistSys08State({ skipAutoSync: true });
            });
        }

        const accSel = document.getElementById('s08TargetAccountSelect');
        if (accSel) {
            accSel.addEventListener('change', async () => {
                cfg.targetAccountKey = accSel.value || '';
                await persistSys08State({ skipAutoSync: true });
            });
        }

        const skipClosedEl = document.getElementById('s08SkipClosedChk');
        if (skipClosedEl) {
            skipClosedEl.addEventListener('change', async () => {
                cfg.skipClosedMonths = !!skipClosedEl.checked;
                await persistSys08State({ skipAutoSync: true });
            });
        }

        const autoSyncEl = document.getElementById('s08AutoSyncOnSaveChk');
        if (autoSyncEl) {
            autoSyncEl.addEventListener('change', async () => {
                cfg.autoSyncOnSave = !!autoSyncEl.checked;
                await persistSys08State({ skipAutoSync: true });
            });
        }

        const startDateEl = document.getElementById('s08SyncStartDateInput');
        if (startDateEl) {
            startDateEl.addEventListener('change', async () => {
                cfg.syncStartDate = parseIsoDate(startDateEl.value) ? startDateEl.value.trim() : '';
                await persistSys08State({ skipAutoSync: true });
                renderSyncPanel();
            });
        }

        const clearDateBtn = document.getElementById('s08ClearStartDateBtn');
        if (clearDateBtn) {
            clearDateBtn.addEventListener('click', async () => {
                cfg.syncStartDate = '';
                await persistSys08State({ skipAutoSync: true });
                renderSyncPanel();
            });
        }

        const conflictSel = document.getElementById('s08ConflictPrefSelect');
        if (conflictSel) {
            conflictSel.addEventListener('change', async () => {
                if (['skip', 'append', 'overwrite'].includes(conflictSel.value)) {
                    cfg.conflictStrategy = conflictSel.value;
                    await persistSys08State({ skipAutoSync: true });
                }
            });
        }

        const takeoverBtn = document.getElementById('s08OneClickTakeoverBtn');
        if (takeoverBtn) {
            takeoverBtn.addEventListener('click', () => openTakeoverModal());
        }
    }

    function openTakeoverModal() {
        injectStylesOnce();
        const st = getState();
        if (!st) return;
        const cfg = ensureSyncConfig(st);
        const months = cfg.skippedConflictMonths || [];
        const modal = ensureModalBackdrop('sys08TakeoverModal');

        modal.innerHTML = `
            <div class="s08-modal-card" style="max-width:490px;" role="dialog" aria-modal="true" aria-label="一鍵接管未結舊手動股利確認">
                <div class="s08-modal-head">
                    <strong>⚡ 一鍵接管未結舊手動股利</strong>
                    <button type="button" id="s08TakeoverCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s08-modal-body" style="line-height:1.6;">
                    <p style="margin:0 0 8px 0;">確定要由 SYS_08 主組合配息接管以下 <strong>${months.length} 個未結帳月份</strong> 的舊手動股利紀錄嗎？</p>
                    ${months.length > 0 ? `<div style="background:#fff;border:1px solid #fed7aa;border-radius:7px;padding:8px 10px;font-family:monospace;font-size:11.5px;color:#9a3412;margin-bottom:10px;">受影響月份：${escHtml(months.join('、'))}</div>` : ''}
                    <label style="display:flex;align-items:flex-start;gap:7px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:7px;padding:8px 10px;margin-bottom:10px;cursor:pointer;font-size:12px;color:#166534;font-weight:700;">
                        <input type="checkbox" id="s08TakeoverRememberChk" checked style="margin-top:2px;accent-color:#15803d;" />
                        <span>同時將衝突策略設為「覆蓋接管未結舊手動股利」</span>
                    </label>
                    <div style="font-size:11.5px;color:#5e7568;">
                        • 僅替換未結帳月份中無追蹤標記之舊手動股利；已結帳月份、手動鎖定與 SYS_09 紀錄絕不受影響。
                    </div>
                </div>
                <div class="s08-modal-foot">
                    <button type="button" id="s08TakeoverCancelBtn" class="s08-btn-ghost">取消</button>
                    <button type="button" id="s08TakeoverConfirmBtn" class="s08-btn-amber">✅ 確認接管並同步</button>
                </div>
            </div>
        `;
        modal.classList.remove('hidden');

        const close = () => modal.classList.add('hidden');
        document.getElementById('s08TakeoverCloseX').onclick = close;
        document.getElementById('s08TakeoverCancelBtn').onclick = close;
        document.getElementById('s08TakeoverConfirmBtn').onclick = async () => {
            const remember = !!(document.getElementById('s08TakeoverRememberChk') && document.getElementById('s08TakeoverRememberChk').checked);
            close();
            if (remember) {
                cfg.conflictStrategy = 'overwrite';
                await persistSys08State({ skipAutoSync: true });
            }
            await runSyncNow({ skipPreview: true, conflictStrategy: 'overwrite' });
        };
    }

    function openPreviewModal(plan, sys04, options = {}) {
        injectStylesOnce();
        const st = getState();
        const cfg = ensureSyncConfig(st);
        const modal = ensureModalBackdrop('sys08SyncPreviewModal');
        const hasConflicts = Array.isArray(plan.conflicts) && plan.conflicts.length > 0;
        const defaultStrategy = ['overwrite', 'skip', 'append'].includes(options.conflictStrategy)
            ? options.conflictStrategy
            : cfg.conflictStrategy;

        const rowsHtml = [];
        plan.toAdd.slice(0, 45).forEach(x => {
            const hasPending = isPendingActualSwitch(x.newEntry);
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;white-space:nowrap;"><span style="background:#dcfce7;color:#166534;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">新增</span>${hasPending ? ' <span style="background:#ffedd5;color:#9a3412;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;">🔔實績</span>' : ''}${x.hasManualConflict ? ' <span style="color:#b45309;font-size:10.5px;">⚠衝突</span>' : ''}</td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.newEntry.date)}</td>
                <td style="padding:5px 7px;">${escHtml(x.newEntry.item)}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;font-weight:700;">${fmtMoney(x.newEntry.amount)}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;color:#5e7568;">${x.newEntry.sys08ActualAmount > 0 ? fmtMoney(x.newEntry.sys08ActualAmount) : '—'}</td>
            </tr>`);
        });
        plan.toUpdate.slice(0, 35).forEach(x => {
            const hasPending = isPendingActualSwitch(x.nextEntry);
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;white-space:nowrap;"><span style="background:#fef3c7;color:#92400e;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">更新</span>${hasPending ? ' <span style="background:#ffedd5;color:#9a3412;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;">🔔實績</span>' : ''}</td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.nextEntry.date)}</td>
                <td style="padding:5px 7px;">${escHtml(x.nextEntry.item)}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;font-weight:700;">${fmtMoney(x.nextEntry.amount)}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;color:#5e7568;">${x.nextEntry.sys08ActualAmount > 0 ? fmtMoney(x.nextEntry.sys08ActualAmount) : '—'}</td>
            </tr>`);
        });
        plan.toRemoveOrphan.slice(0, 15).forEach(x => {
            rowsHtml.push(`<tr>
                <td style="padding:5px 7px;white-space:nowrap;"><span style="background:#fee2e2;color:#991b1b;padding:1px 6px;border-radius:4px;font-weight:700;font-size:11px;">清理孤兒</span></td>
                <td style="padding:5px 7px;font-family:monospace;">${escHtml(x.entry.date || '')}</td>
                <td style="padding:5px 7px;">${escHtml(x.entry.item || '')}</td>
                <td style="padding:5px 7px;text-align:right;font-family:monospace;">${fmtMoney(x.entry.amount)}</td>
                <td style="padding:5px 7px;text-align:right;color:#991b1b;font-size:11px;">${escHtml(x.reason || '')}</td>
            </tr>`);
        });

        const conflictBoxHtml = hasConflicts ? `
            <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:7px;">
                <div style="font-weight:800;color:#92400e;font-size:12px;">
                    ⚠️ 偵測到 ${plan.conflicts.length} 個目標月份已有既有手動股利紀錄，請選擇處理方式：
                </div>
                <div style="max-height:86px;overflow:auto;font-size:11px;color:#78350f;background:#fff;border:1px solid #fde68a;border-radius:6px;padding:6px 8px;line-height:1.5;">
                    ${plan.conflicts.map(c => `• <strong class="mono">${escHtml(c.billingMonth)}</strong>：既有 ${c.manualCount} 筆手動（合計 ${fmtMoney(c.manualAmount)}，如「${escHtml(c.sampleItem)}」）`).join('<br>')}
                </div>
                <div style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#1e293b;">
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s08PrevConflictChoice" value="skip" ${defaultStrategy === 'skip' ? 'checked' : ''} />
                        <span><strong>略過保留舊資料</strong>（不動該月既有舊手動股利）</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s08PrevConflictChoice" value="append" ${defaultStrategy === 'append' ? 'checked' : ''} />
                        <span><strong>併存新增</strong>（保留舊資料並同時寫入 SYS_08 配息明細）</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                        <input type="radio" name="s08PrevConflictChoice" value="overwrite" ${defaultStrategy === 'overwrite' ? 'checked' : ''} />
                        <span><strong>一鍵接管未結舊手動股利</strong>（清除該月無追蹤標記之舊手動股利，改由 SYS_08 接管）</span>
                    </label>
                </div>
            </div>
        ` : '';

        const totalDelta = plan.toAdd.length + plan.toUpdate.length + plan.toRemoveOrphan.length;

        modal.innerHTML = `
            <div class="s08-modal-card" role="dialog" aria-modal="true" aria-label="ETF 配息同步差異預覽">
                <div class="s08-modal-head">
                    <strong>🔍 ETF 配息同步至現金流流水帳 — 差異預覽</strong>
                    <button type="button" id="s08PrevCloseX" style="background:none;border:none;color:#fff;font-size:18px;cursor:pointer;">&times;</button>
                </div>
                <div class="s08-modal-body" style="display:flex;flex-direction:column;gap:10px;">
                    <div style="font-size:11.5px;color:#3b5245;background:#eef5f0;border:1px solid #b7d3c2;border-radius:7px;padding:7px 10px;">
                        🔒 來源組合：<strong>既有持股／主組合（共 ${plan.portInfo.targets.length} 檔）</strong> ｜ 目標科目：<strong>變動收入 → 賣股票基金股利（股利收入）</strong> ｜ 帳本年度範圍：<strong>${plan.sys04StartYear} ~ ${plan.sys04StartYear + 98}</strong>
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;">
                        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:7px 9px;">
                            <div style="font-size:11px;color:#166534;">將新增</div>
                            <div style="font-size:17px;font-weight:800;color:#15803d;font-family:monospace;">${plan.toAdd.length} 筆</div>
                        </div>
                        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:7px 9px;">
                            <div style="font-size:11px;color:#92400e;">將更新</div>
                            <div style="font-size:17px;font-weight:800;color:#b45309;font-family:monospace;">${plan.toUpdate.length} 筆</div>
                        </div>
                        <div style="background:#fff7ed;border:1px solid #fdba74;border-radius:8px;padding:7px 9px;">
                            <div style="font-size:11px;color:#9a3412;">🔔 實績待切換</div>
                            <div style="font-size:17px;font-weight:800;color:#c2410c;font-family:monospace;">${plan.pendingActualAlerts.length} 筆</div>
                        </div>
                        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:7px 9px;">
                            <div style="font-size:11px;color:#991b1b;">清理孤兒</div>
                            <div style="font-size:17px;font-weight:800;color:#b91c1c;font-family:monospace;">${plan.toRemoveOrphan.length} 筆</div>
                        </div>
                        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:7px 9px;">
                            <div style="font-size:11px;color:#475569;">略過／受保護</div>
                            <div style="font-size:17px;font-weight:800;color:#334155;font-family:monospace;">${plan.totalSkipped} 筆</div>
                        </div>
                    </div>
                    <div style="font-size:11px;color:#5e7568;line-height:1.5;">
                        保護與略過明細：已結帳月份 ${plan.skipped.closedMonth} 筆｜手動鎖定 ${plan.skipped.manualLocked} 筆｜早於起始日 ${plan.skipped.beforeStart} 筆｜超出帳本年度 ${plan.skipped.outOfRange} 筆｜無變動 ${plan.skipped.unchanged} 筆｜不配息標的 ${plan.skipped.nonDistributingTargets} 檔
                    </div>
                    ${conflictBoxHtml}
                    ${rowsHtml.length > 0 ? `
                        <div style="max-height:240px;overflow:auto;border:1px solid #dfd8cc;border-radius:8px;background:#fff;">
                            <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
                                <thead style="background:#f1ede6;position:sticky;top:0;">
                                    <tr>
                                        <th style="padding:6px 7px;text-align:left;">動作</th>
                                        <th style="padding:6px 7px;text-align:left;">入帳日</th>
                                        <th style="padding:6px 7px;text-align:left;">明細說明</th>
                                        <th style="padding:6px 7px;text-align:right;">寫入金額</th>
                                        <th style="padding:6px 7px;text-align:right;">SYS_08 實績</th>
                                    </tr>
                                </thead>
                                <tbody style="border-top:1px solid #e2e8f0;">${rowsHtml.join('')}</tbody>
                            </table>
                        </div>
                    ` : `<div style="padding:14px;text-align:center;background:#fff;border:1px dashed #cbd5e1;border-radius:8px;color:#5e7568;">目前所有配息紀錄已與流水帳完全同步，無須寫入新異動。</div>`}
                </div>
                <div class="s08-modal-foot">
                    <button type="button" id="s08PrevCancelBtn" class="s08-btn-ghost">取消</button>
                    <button type="button" id="s08PrevConfirmBtn" class="s08-btn-primary">${totalDelta > 0 ? `✅ 確認寫入流水帳（共 ${totalDelta} 筆異動）` : '確定'}</button>
                </div>
            </div>
        `;
        modal.classList.remove('hidden');

        const close = () => modal.classList.add('hidden');
        document.getElementById('s08PrevCloseX').onclick = close;
        document.getElementById('s08PrevCancelBtn').onclick = close;
        document.getElementById('s08PrevConfirmBtn').onclick = async () => {
            let chosenStrategy = defaultStrategy;
            const checked = modal.querySelector('input[name="s08PrevConflictChoice"]:checked');
            if (checked && ['skip', 'append', 'overwrite'].includes(checked.value)) {
                chosenStrategy = checked.value;
            }
            close();
            if (totalDelta > 0 || hasConflicts) {
                await commitSyncPlan(plan, sys04, { conflictStrategy: chosenStrategy });
            }
        };
    }

    // ==================== 初始化掛鉤 ====================
    async function init(hooks = {}) {
        _hostHooks = hooks;
        try {
            const sys04 = await loadSys04Payload();
            _cachedAccounts = listSys04Accounts(sys04);
        } catch (e) {}
        renderSyncPanel();
    }

    global.Sys08Sys04Sync = {
        VERSION: '3.15',
        init,
        createDefaultSyncConfig,
        ensureSyncConfig,
        resolvePrimaryPortfolioInfo,
        buildCandidatesFromPrimary,
        planSync,
        applySyncPlan,
        runSyncNow,
        renderSyncPanel,
        scheduleAutoSyncIfEnabled,
        isPendingActualSwitch
    };
})(window);
