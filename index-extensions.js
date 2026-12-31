/* index-extensions.js — FlowSystem 主控台擴充模組（智慧匯入、拖曳視窗與輔助工具） */

/* --- Extension Block #6 --- */
/* =====================================================================
           HubCashflow：封面／工具列／棒狀列／側邊列 直連 SYS_04 快速記帳與全域搜尋引擎
           與 4.個人現金流流水帳系統.html 共用 cashflow_system_v4_2_catstats 與 BroadcastChannel
           ===================================================================== */
        window.HubCashflow = (() => {
            const SYS04_KEY = 'cashflow_system_v4_2_catstats';
            const SYNC_CHANNEL_NAME = 'LIFESTYLE_SYNC_CHANNEL_V1';
            const HUB_SENDER_ID = 'INDEX_HUB_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);

            const SYS04_CATEGORIES = [
                { id: "inc_main", name: "薪資主動收入", isExpense: false, groupName: "常規收入" },
                { id: "inc_interest", name: "儲蓄利息/回饋", isExpense: false, groupName: "常規收入" },
                { id: "inc_custom1", name: "自訂收入1", isCustomIncome: true, isExpense: false, groupName: "常規收入" },
                { id: "exp_fixed_monthly", name: "固定支出 月費", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_fixed_insurance", name: "固定支出 保險", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_fixed_loan", name: "固定支出 借貸", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_cc", name: "信用卡日常", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_cash", name: "提款轉帳現金", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_other", name: "其他支出", isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_backup1", name: "預扣支出", isBackup: true, backupIdx: 1, isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "exp_backup2", name: "備用欄2", isBackup: true, backupIdx: 2, isExpense: true, isDaily: true, groupName: "日常/固定支出" },
                { id: "ple_interest", name: "質押利息還款", isExpense: true, groupName: "質押調整" },
                { id: "ple_borrow", name: "質押本金借出 (現金流入)", isExpense: false, groupName: "質押調整" },
                { id: "ple_repay", name: "質押本金還款 (現金流出)", isExpense: true, groupName: "質押調整" },
                { id: "inv_stock", name: "投資股票基金", isExpense: true, groupName: "變動支出" },
                { id: "inv_other", name: "其他投資", isExpense: true, groupName: "變動支出" },
                { id: "inc_div", name: "賣股票基金股利", isExpense: false, groupName: "變動收入" },
                { id: "inc_other", name: "其他收入", isExpense: false, groupName: "變動收入" },
                { id: "adj_diff", name: "帳差調整 (15號後/可正負)", isExpense: false, allowNegative: true, groupName: "月結算" }
            ];

            function supportsPaymentMethod(catObj) {
                return !!(catObj && !catObj.allowNegative);
            }

            const DEFAULT_CAT_LIST = [
                "餐飲飲食", "居住水電", "交通運輸", "娛樂購物", "醫療保健",
                "固定訂閱", "保險稅捐", "借貸還款", "投資理財", "教育學習",
                "薪資主動收入", "股利投資收益", "股利收入", "其他綜合"
            ];

            let cachedData = null;
            let searchLimit = 120;
            let lastMatchedRows = [];
            let selectedRowIds = new Set();
            let searchSortKey = 'date';
            let searchSortDir = 'desc';
            let editingRef = null;
            let toastTimer = null;

            function escHtml(str) {
                return String(str ?? '')
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;');
            }

            function showToast(msg, isErr = false) {
                const el = document.getElementById('hubCashToast');
                if (!el) return;
                el.textContent = msg;
                el.classList.toggle('is-err', !!isErr);
                el.classList.add('is-show');
                if (toastTimer) clearTimeout(toastTimer);
                toastTimer = setTimeout(() => el.classList.remove('is-show'), 2800);
            }

            function ensureUnlocked() {
                if (typeof isSessionVerifiedUnlocked === 'function' && !isSessionVerifiedUnlocked()) {
                    showToast('請先解鎖或選擇操作身分，再進行記帳與查帳。', true);
                    if (typeof openProfileModal === 'function') openProfileModal();
                    return false;
                }
                return true;
            }

            function createDefaultSys04Data() {
                const nowYear = new Date().getFullYear();
                return {
                    schemaVersion: "4.6",
                    startYear: String(nowYear),
                    initialCash: "0",
                    viewYearSelect: 1,
                    viewRange: "3",
                    autoRollover: true,
                    autoWithhold: false,
                    monthWithholdOverrides: {},
                    customIncomeName1: "自訂收入1",
                    customBackupName1: "預扣支出",
                    customBackupName2: "備用欄2",
                    customCategoryList: [...DEFAULT_CAT_LIST],
                    creditCards: [],
                    transferBanks: [],
                    cashAccounts: [],
                    closedMonths: {},
                    detailsData: {},
                    dailyNotes: {}
                };
            }

            async function loadSys04Data() {
                let raw = null;
                try {
                    if (window.AppStorage && typeof AppStorage.getItem === 'function') {
                        raw = await AppStorage.getItem(SYS04_KEY);
                    }
                } catch (e) {}
                if (!raw) {
                    try { raw = localStorage.getItem(SYS04_KEY); } catch (e) {}
                }
                let parsed = null;
                if (raw) {
                    try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) {}
                }
                if (!parsed || typeof parsed !== 'object') {
                    parsed = createDefaultSys04Data();
                }
                if (!parsed.detailsData || typeof parsed.detailsData !== 'object') parsed.detailsData = {};
                if (!parsed.closedMonths || typeof parsed.closedMonths !== 'object') parsed.closedMonths = {};
                if (!Array.isArray(parsed.customCategoryList) || parsed.customCategoryList.length === 0) {
                    parsed.customCategoryList = [...DEFAULT_CAT_LIST];
                }
                if (!Array.isArray(parsed.creditCards)) parsed.creditCards = [];
                if (!Array.isArray(parsed.transferBanks)) parsed.transferBanks = [];
                if (!Array.isArray(parsed.cashAccounts)) parsed.cashAccounts = [];
                if (!parsed.startYear) parsed.startYear = String(new Date().getFullYear());
                cachedData = parsed;
                return parsed;
            }

            async function persistSys04Data(dataObj) {
                const serialized = JSON.stringify(dataObj);
                const dualWrite = !!(window.AppStorage && typeof AppStorage.getDualWriteMode === 'function' && AppStorage.getDualWriteMode());
                if (!dualWrite) {
                    try { localStorage.setItem(SYS04_KEY, serialized); } catch (e) {}
                }
                if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                    await AppStorage.setItem(SYS04_KEY, serialized);
                }
                cachedData = dataObj;
                try {
                    if (typeof BroadcastChannel !== 'undefined') {
                        const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
                        ch.postMessage({ type: 'DATA_UPDATED', source: 'SYS_04', senderId: HUB_SENDER_ID, timestamp: Date.now() });
                        ch.close();
                    }
                } catch (e) {}
                if (typeof refreshHubStatus === 'function') {
                    try { refreshHubStatus(); } catch (e) {}
                }
                if (typeof renderHealthQuickReport === 'function') {
                    try { if (typeof invalidateHealthReportCache === 'function') invalidateHealthReportCache(); renderHealthQuickReport(null, true); } catch (e) {}
                }
                if (typeof saveCurrentProfileSnapshot === 'function') {
                    try { saveCurrentProfileSnapshot(); } catch (e) {}
                }
            }

            function getCatDisplayName(data, catIdx) {
                const c = SYS04_CATEGORIES[catIdx];
                if (!c) return '其他支出';
                if (c.isCustomIncome) return data.customIncomeName1 || '自訂收入1';
                if (c.isBackup) return c.backupIdx === 1 ? (data.customBackupName1 || '預扣支出') : (data.customBackupName2 || '備用欄2');
                return c.name;
            }

            function buildPaymentOptionsHtml(data, includeAllOpt = false) {
                let html = includeAllOpt ? '<option value="all">全部支付方式</option>' : '';
                html += '<option value="cash">💵 現金（未指定）</option>';
                (data.cashAccounts || []).forEach(c => {
                    html += `<option value="cash:${escHtml(c.id)}">💵 ${escHtml(c.name)}</option>`;
                });
                html += '<option value="transfer">🏦 轉帳（未指定）</option>';
                (data.transferBanks || []).forEach(b => {
                    html += `<option value="bank:${escHtml(b.id)}">🏦 ${escHtml(b.name)}</option>`;
                });
                html += '<option value="credit">💳 信用卡（未指定）</option>';
                (data.creditCards || []).forEach(c => {
                    const offTxt = Number(c.billingOffset) === 1 ? '+1月' : '當月';
                    html += `<option value="card:${escHtml(c.id)}">💳 ${escHtml(c.name)} (${c.closingDay || 12}日結/${offTxt})</option>`;
                });
                return html;
            }

            function parsePaymentValue(data, val) {
                if (!val || val === 'cash') return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: null, bankName: null };
                if (val.startsWith('cash:')) {
                    const cid = val.slice(5);
                    const obj = (data.cashAccounts || []).find(c => c.id === cid);
                    return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: cid, bankName: obj ? obj.name : null };
                }
                if (val === 'transfer') return { paymentMethod: 'transfer', cardId: null, cardName: null, bankId: null, bankName: null };
                if (val.startsWith('bank:')) {
                    const bid = val.slice(5);
                    const obj = (data.transferBanks || []).find(b => b.id === bid);
                    return { paymentMethod: 'transfer', cardId: null, cardName: null, bankId: bid, bankName: obj ? obj.name : null };
                }
                if (val === 'credit') return { paymentMethod: 'credit', cardId: null, cardName: null, bankId: null, bankName: null };
                if (val.startsWith('card:')) {
                    const cid = val.slice(5);
                    const obj = (data.creditCards || []).find(c => c.id === cid);
                    return { paymentMethod: 'credit', cardId: cid, cardName: obj ? obj.name : null, bankId: null, bankName: null };
                }
                return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: null, bankName: null };
            }

            function getPaymentValueForRec(data, rec, catIdx) {
                const pm = (rec && (rec.paymentMethod === 'credit' || rec.paymentMethod === 'cash' || rec.paymentMethod === 'transfer'))
                    ? rec.paymentMethod
                    : (Number(catIdx) === 6 ? 'credit' : 'cash');
                if (pm === 'credit') {
                    if (rec.cardId && (data.creditCards || []).some(c => c.id === rec.cardId)) return `card:${rec.cardId}`;
                    return 'credit';
                }
                if (pm === 'transfer') {
                    if (rec.bankId && (data.transferBanks || []).some(b => b.id === rec.bankId)) return `bank:${rec.bankId}`;
                    return 'transfer';
                }
                if (rec.bankId && (data.cashAccounts || []).some(c => c.id === rec.bankId)) return `cash:${rec.bankId}`;
                return 'cash';
            }

            function getPaymentDisplayBadge(data, rec, catIdx) {
                const pm = (rec && (rec.paymentMethod === 'credit' || rec.paymentMethod === 'cash' || rec.paymentMethod === 'transfer'))
                    ? rec.paymentMethod
                    : (Number(catIdx) === 6 ? 'credit' : 'cash');
                if (pm === 'credit') {
                    const card = rec.cardId ? (data.creditCards || []).find(c => c.id === rec.cardId) : null;
                    return `💳 ${card ? card.name : (rec.cardName || '信用卡')}`;
                }
                if (pm === 'transfer') {
                    const bank = rec.bankId ? (data.transferBanks || []).find(b => b.id === rec.bankId) : null;
                    return `🏦 ${bank ? bank.name : (rec.bankName || '轉帳')}`;
                }
                const cashAcc = rec.bankId ? (data.cashAccounts || []).find(c => c.id === rec.bankId) : null;
                return `💵 ${cashAcc ? cashAcc.name : (rec.bankName || '現金')}`;
            }

            function shiftYm(ymStr, delta) {
                if (!ymStr || ymStr.length < 7) return ymStr;
                const [y, m] = ymStr.split('-').map(v => parseInt(v, 10));
                const d = new Date(y, (m - 1) + delta, 1);
                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            }

            function computeBillingYm(data, dateStr, payVal) {
                if (!dateStr || dateStr.length < 10) return '';
                const [y, m, d] = dateStr.split('-').map(v => parseInt(v, 10));
                const baseYm = `${y}-${String(m).padStart(2, '0')}`;
                if (!payVal || !payVal.startsWith('card:')) return baseYm;
                const cid = payVal.slice(5);
                const card = (data.creditCards || []).find(c => c.id === cid);
                if (!card) return baseYm;
                const maxDay = new Date(y, m, 0).getDate();
                const closingDay = Math.min(Math.max(1, parseInt(card.closingDay, 10) || 12), maxDay);
                const offset = parseInt(card.billingOffset, 10) || 0;
                const shift = (d > closingDay ? 1 : 0) + offset;
                return shiftYm(baseYm, shift);
            }

            function populateBillingSelect(selectId, data, targetYm) {
                const sel = document.getElementById(selectId);
                if (!sel) return;
                const startY = parseInt(data.startYear, 10) || new Date().getFullYear();
                const curY = targetYm ? parseInt(targetYm.slice(0, 4), 10) : new Date().getFullYear();
                const minY = Math.max(startY, curY - 2);
                const maxY = Math.min(startY + 98, curY + 3);
                let opts = '';
                for (let y = minY; y <= maxY; y++) {
                    for (let m = 1; m <= 12; m++) {
                        const ym = `${y}-${String(m).padStart(2, '0')}`;
                        opts += `<option value="${ym}">${y}年${String(m).padStart(2, '0')}月帳期</option>`;
                    }
                }
                sel.innerHTML = opts;
                if (targetYm) {
                    if (!Array.from(sel.options).some(o => o.value === targetYm)) {
                        const extra = document.createElement('option');
                        extra.value = targetYm;
                        extra.textContent = `${targetYm.replace('-', '年')}月帳期`;
                        sel.appendChild(extra);
                    }
                    sel.value = targetYm;
                }
            }

            function billingYmToCoord(data, ymStr) {
                if (!ymStr || ymStr.length < 7) return null;
                const startY = parseInt(data.startYear, 10) || new Date().getFullYear();
                const [y, m] = ymStr.split('-').map(v => parseInt(v, 10));
                const yIdx = y - startY + 1;
                if (yIdx < 1 || yIdx > 99 || m < 1 || m > 12) return null;
                return { yIdx, mIdx: m - 1 };
            }

            function isMonthLocked(data, yIdx, mIdx) {
                return !!(data.closedMonths && data.closedMonths[`Y${yIdx}_M${mIdx}`]);
            }

            function populateSystemCatSelect(selectId, data, defaultIdx) {
                const sel = document.getElementById(selectId);
                if (!sel) return;
                sel.innerHTML = SYS04_CATEGORIES.map((c, idx) =>
                    `<option value="${idx}">${c.isExpense ? '🔴 ' : '🟢 '}${escHtml(getCatDisplayName(data, idx))}</option>`
                ).join('');
                sel.value = String(defaultIdx);
            }

            function populateCategorySelect(selectId, data, defaultVal, includeAll = false) {
                const sel = document.getElementById(selectId);
                if (!sel) return;
                let html = includeAll ? '<option value="all">全部分類</option>' : '';
                html += (data.customCategoryList || DEFAULT_CAT_LIST).map(c =>
                    `<option value="${escHtml(c)}">${escHtml(c)}</option>`
                ).join('');
                sel.innerHTML = html;
                if (defaultVal && Array.from(sel.options).some(o => o.value === defaultVal)) {
                    sel.value = defaultVal;
                }
            }

            // ==================== ⚡ 快速記帳 ====================
            async function openQuickAdd() {
                if (!ensureUnlocked()) return;
                const data = await loadSys04Data();
                const lStrip = document.getElementById('hubQuickLedgerStrip');
                const lSel = document.getElementById('hubQuickTargetLedger');
                if (lSel) {
                    const ml = data && data.multiLedger;
                    const lList = (ml && Array.isArray(ml.ledgers) && ml.ledgers.length > 0)
                        ? ml.ledgers
                        : [{ id: 'default', name: '主帳本', icon: '🏠' }];
                    lSel.innerHTML = lList.map(l => `<option value="${escHtml(l.id)}">${escHtml(l.icon || '📒')} ${escHtml(l.name || '帳本')}</option>`).join('');
                    const prefId = (ml && ml.activeLedgerId && lList.some(l => l.id === ml.activeLedgerId)) ? ml.activeLedgerId : 'default';
                    lSel.value = prefId;
                    if (lStrip) lStrip.style.display = lList.length > 1 ? 'flex' : 'none';
                }

                populateSystemCatSelect('hubQuickSystemCat', data, 6);
                const now = new Date();
                const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                document.getElementById('hubQuickDate').value = todayStr;

                const pmSel = document.getElementById('hubQuickPaymentMethod');
                pmSel.innerHTML = buildPaymentOptionsHtml(data, false);
                if ((data.creditCards || []).length > 0) {
                    pmSel.value = `card:${data.creditCards[0].id}`;
                } else {
                    pmSel.value = 'credit';
                }

                const defaultCat = data.customCategoryList.includes('餐飲飲食') ? '餐飲飲食' : (data.customCategoryList[0] || '其他綜合');
                populateCategorySelect('hubQuickCategory', data, defaultCat, false);

                document.getElementById('hubQuickItem').value = '';
                document.getElementById('hubQuickAmount').value = '';
                document.getElementById('hubQuickInstallments').value = 1;

                onQuickSystemCatChange();
                document.getElementById('hubQuickAddModal').classList.add('is-open');
                setTimeout(() => document.getElementById('hubQuickItem')?.focus(), 80);
            }

            function closeQuickAdd() {
                if (window.HubSmartImport && typeof window.HubSmartImport.onModalClose === 'function') {
                    try { window.HubSmartImport.onModalClose(); } catch (e) {}
                }
                document.getElementById('hubQuickAddModal')?.classList.remove('is-open');
            }

            function onQuickSystemCatChange() {
                if (!cachedData) return;
                const idx = parseInt(document.getElementById('hubQuickSystemCat').value, 10);
                const catObj = SYS04_CATEGORIES[idx];
                const wrap = document.getElementById('hubQuickPaymentWrap');
                const pmSel = document.getElementById('hubQuickPaymentMethod');
                const instWrap = document.getElementById('hubQuickInstallmentsWrap');
                const instEl = document.getElementById('hubQuickInstallments');
                if (!supportsPaymentMethod(catObj)) {
                    wrap.style.display = 'none';
                    pmSel.value = 'cash';
                } else {
                    wrap.style.display = 'flex';
                    if (idx === 6 && !pmSel.value.startsWith('card:') && pmSel.value !== 'credit') {
                        pmSel.value = (cachedData.creditCards && cachedData.creditCards.length > 0)
                            ? `card:${cachedData.creditCards[0].id}` : 'credit';
                    } else if (idx === 7 && (pmSel.value.startsWith('card:') || pmSel.value === 'credit')) {
                        pmSel.value = 'cash';
                    }
                }
                if (instWrap) {
                    if (catObj && catObj.isExpense) {
                        instWrap.style.display = 'flex';
                    } else {
                        instWrap.style.display = 'none';
                        if (instEl) instEl.value = 1;
                    }
                }
                autoUpdateQuickBilling();
            }

            function autoUpdateQuickBilling() {
                if (!cachedData) return;
                const idx = parseInt(document.getElementById('hubQuickSystemCat').value, 10);
                const catObj = SYS04_CATEGORIES[idx];
                const dateStr = document.getElementById('hubQuickDate').value;
                const pmVal = document.getElementById('hubQuickPaymentMethod').value;
                const ym = (catObj && catObj.isExpense)
                    ? computeBillingYm(cachedData, dateStr, pmVal)
                    : (dateStr && dateStr.length >= 7 ? dateStr.slice(0, 7) : '');
                populateBillingSelect('hubQuickBillingMonth', cachedData, ym);
                updateQuickPreview();
            }

            function updateQuickPreview() {
                const prev = document.getElementById('hubQuickPreview');
                if (!prev) return;
                const n = Math.min(36, Math.max(1, parseInt(document.getElementById('hubQuickInstallments').value, 10) || 1));
                const amt = Math.round(parseFloat(document.getElementById('hubQuickAmount').value) || 0);
                const startYm = document.getElementById('hubQuickBillingMonth').value || '';
                if (!startYm) {
                    prev.textContent = '請選擇消費日期與帳期。';
                    return;
                }
                if (n <= 1) {
                    prev.textContent = `預計入帳：${startYm.replace('-', '/')} 帳期${amt ? `（$${Math.abs(amt).toLocaleString()}）` : ''}，存檔後即時同步至 SYS_04 / SYS_07 / SYS_10。`;
                } else {
                    const base = Math.floor(Math.abs(amt) / n);
                    const rem = Math.abs(amt) - base * n;
                    const endYm = shiftYm(startYm, n - 1);
                    prev.textContent = `分 ${n} 期拆帳：首期 $${(base + rem).toLocaleString()}，其餘每期 $${base.toLocaleString()}（${startYm.replace('-', '/')} ～ ${endYm.replace('-', '/')}）。`;
                }
            }

            async function saveQuickAdd() {
                if (!ensureUnlocked()) return;
                const data = await loadSys04Data();
                const catIdx = parseInt(document.getElementById('hubQuickSystemCat').value, 10);
                const date = document.getElementById('hubQuickDate').value;
                const billingMonth = document.getElementById('hubQuickBillingMonth').value;
                const category = document.getElementById('hubQuickCategory').value;
                const item = document.getElementById('hubQuickItem').value.trim();
                const rawAmt = parseFloat(document.getElementById('hubQuickAmount').value);
                const installments = Math.min(36, Math.max(1, parseInt(document.getElementById('hubQuickInstallments').value, 10) || 1));

                if (!item || isNaN(rawAmt) || !date || !billingMonth) {
                    if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('error');
                    showToast('請填寫完整的項目說明、日期與有效金額！', true);
                    return;
                }

                const catObj = SYS04_CATEGORIES[catIdx];
                const amount = (catObj && catObj.allowNegative) ? Math.round(rawAmt) : Math.abs(Math.round(rawAmt));
                const effectiveInstallments = (catObj && catObj.isExpense) ? installments : 1;
                const payObj = supportsPaymentMethod(catObj)
                    ? parsePaymentValue(data, document.getElementById('hubQuickPaymentMethod').value)
                    : null;

                const sign = amount < 0 ? -1 : 1;
                const absTotal = Math.abs(amount);
                const baseAmt = Math.floor(absTotal / effectiveInstallments);
                const remAmt = absTotal - baseAmt * effectiveInstallments;

                const targetLid = document.getElementById('hubQuickTargetLedger')?.value || 'default';
                let targetDetailsRef = data.detailsData;
                let targetClosedRef = data.closedMonths || {};
                if (targetLid !== 'default' && data.multiLedger && data.multiLedger.extraLedgersData) {
                    if (!data.multiLedger.extraLedgersData[targetLid]) {
                        data.multiLedger.extraLedgersData[targetLid] = { initialCash: 0, autoRollover: true, autoWithhold: true, closedMonths: {}, monthWithholdOverrides: {}, detailsData: {}, dailyNotes: {} };
                    }
                    const bRef = data.multiLedger.extraLedgersData[targetLid];
                    if (!bRef.detailsData) bRef.detailsData = {};
                    if (!bRef.closedMonths) bRef.closedMonths = {};
                    targetDetailsRef = bRef.detailsData;
                    targetClosedRef = bRef.closedMonths;
                }

                let written = 0;
                const skippedLocked = [];

                for (let k = 0; k < effectiveInstallments; k++) {
                    const targetYm = shiftYm(billingMonth, k);
                    const coord = billingYmToCoord(data, targetYm);
                    if (!coord) continue;
                    if (!!targetClosedRef[`Y${coord.yIdx}_M${coord.mIdx}`]) {
                        skippedLocked.push(targetYm.replace('-', '/'));
                        continue;
                    }
                    const key = `Y${coord.yIdx}_M${coord.mIdx}_Cat${catIdx}`;
                    if (!targetDetailsRef[key]) targetDetailsRef[key] = [];
                    const periodAmt = sign * (k === 0 ? (baseAmt + remAmt) : baseAmt);
                    const rec = {
                        date,
                        billingMonth: targetYm,
                        category,
                        item: effectiveInstallments > 1 ? `${item} (${k + 1}/${effectiveInstallments}期)` : item,
                        amount: periodAmt
                    };
                    if (payObj && payObj.paymentMethod) {
                        rec.paymentMethod = payObj.paymentMethod;
                        if (payObj.cardId) rec.cardId = payObj.cardId;
                        if (payObj.cardName) rec.cardName = payObj.cardName;
                        if (payObj.bankId) rec.bankId = payObj.bankId;
                        if (payObj.bankName) rec.bankName = payObj.bankName;
                    }
                    targetDetailsRef[key].push(rec);
                    written++;
                }

                if (written === 0) {
                    if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('error');
                    showToast(skippedLocked.length > 0 ? `目標帳期已結帳鎖定：${skippedLocked.join('、')}` : '帳期超出 99 年系統範圍！', true);
                    return;
                }

                await persistSys04Data(data);
                document.getElementById('hubQuickItem').value = '';
                document.getElementById('hubQuickAmount').value = '';
                document.getElementById('hubQuickInstallments').value = 1;
                if (typeof HubSmartImport !== 'undefined' && typeof HubSmartImport.clearVoiceInput === 'function') HubSmartImport.clearVoiceInput(false);
                updateQuickPreview();
                document.getElementById('hubQuickItem').focus();

                let msg = installments > 1
                    ? `已分 ${written} 期寫入：${item}（總額 $${absTotal.toLocaleString()}）`
                    : `已記帳：${item} ($${absTotal.toLocaleString()}) → ${billingMonth.replace('-', '/')}帳`;
                if (skippedLocked.length > 0) msg += `（已略過結帳月：${skippedLocked.join('、')}）`;
                if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx(!(catObj && catObj.isExpense) ? 'rpg_levelup' : 'coin');
                showToast(msg, false);
            }

            // ==================== 🔍 全域搜尋 ====================
            async function openGlobalSearch(opts = null) {
                if (!ensureUnlocked()) return;
                const data = await loadSys04Data();
                searchLimit = 120;

                const hubLSel = document.getElementById('hubSearchLedgerFilter');
                if (hubLSel) {
                    const ml = data && data.multiLedger;
                    const lList = (ml && Array.isArray(ml.ledgers) && ml.ledgers.length > 0) ? ml.ledgers : [{ id: 'default', name: '主帳本', icon: '🏠' }];
                    hubLSel.innerHTML = `<option value="all">📚 全部帳本 (${lList.length})</option>` + lList.map(l => `<option value="${escHtml(l.id)}">${escHtml(l.icon || '📒')} ${escHtml(l.name || '帳本')}</option>`).join('');
                    hubLSel.value = 'all';
                    hubLSel.style.display = lList.length > 1 ? '' : 'none';
                }
                populateCategorySelect('hubSearchCatFilter', data, 'all', true);
                document.getElementById('hubSearchPayFilter').innerHTML = buildPaymentOptionsHtml(data, true);
                selectedRowIds.clear();
                populateHubBatchSelectors(data);

                const kwEl = document.getElementById('hubSearchKeyword');
                const catEl = document.getElementById('hubSearchCatFilter');
                const payEl = document.getElementById('hubSearchPayFilter');
                const typeEl = document.getElementById('hubSearchTypeFilter');
                const sDateEl = document.getElementById('hubSearchStartDate');
                const eDateEl = document.getElementById('hubSearchEndDate');

                if (opts && typeof opts === 'object') {
                    if (kwEl) kwEl.value = opts.keyword || '';
                    if (catEl) catEl.value = opts.category || 'all';
                    if (payEl) payEl.value = opts.payment || 'all';
                    if (typeEl) typeEl.value = opts.type || 'all';
                    if (opts.preset === 'currentMonth') {
                        const now = new Date();
                        const y = now.getFullYear();
                        const m = now.getMonth() + 1;
                        const lastDay = new Date(y, m, 0).getDate();
                        const mm = String(m).padStart(2, '0');
                        if (sDateEl) sDateEl.value = `${y}-${mm}-01`;
                        if (eDateEl) eDateEl.value = `${y}-${mm}-${String(lastDay).padStart(2, '0')}`;
                    } else {
                        if (sDateEl && opts.startDate !== undefined) sDateEl.value = opts.startDate;
                        if (eDateEl && opts.endDate !== undefined) eDateEl.value = opts.endDate;
                    }
                }

                document.getElementById('hubGlobalSearchModal').classList.add('is-open');
                runSearch();
                setTimeout(() => kwEl?.focus(), 80);
            }

            function closeGlobalSearch() {
                document.getElementById('hubGlobalSearchModal')?.classList.remove('is-open');
            }

            function resetSearchFilters() {
                document.getElementById('hubSearchKeyword').value = '';
                document.getElementById('hubSearchCatFilter').value = 'all';
                document.getElementById('hubSearchPayFilter').value = 'all';
                document.getElementById('hubSearchTypeFilter').value = 'all';
                document.getElementById('hubSearchStartDate').value = '';
                document.getElementById('hubSearchEndDate').value = '';
                searchLimit = 120;
                runSearch();
            }

            function runSearch() {
                if (!cachedData) return;
                const data = cachedData;
                const kw = (document.getElementById('hubSearchKeyword').value || '').trim().toLowerCase();
                const catF = document.getElementById('hubSearchCatFilter').value || 'all';
                const payF = document.getElementById('hubSearchPayFilter').value || 'all';
                const typeF = document.getElementById('hubSearchTypeFilter').value || 'all';
                const startD = document.getElementById('hubSearchStartDate').value || '';
                const endD = document.getElementById('hubSearchEndDate').value || '';
                const startY = parseInt(data.startYear, 10) || new Date().getFullYear();

                const rows = [];
                const ml = data && data.multiLedger;
                const allLedgers = (ml && Array.isArray(ml.ledgers) && ml.ledgers.length > 0) ? ml.ledgers : [{ id: 'default', name: '主帳本', icon: '🏠', color: '#2d6a4f' }];
                const ledgerF = document.getElementById('hubSearchLedgerFilter')?.value || 'all';
                const targetLedgers = (ledgerF === 'all') ? allLedgers : allLedgers.filter(l => l.id === ledgerF);

                targetLedgers.forEach(lMeta => {
                    const lBucket = (lMeta.id === 'default')
                        ? data
                        : ((ml && ml.extraLedgersData && ml.extraLedgersData[lMeta.id]) || {});
                    const details = lBucket.detailsData || {};
                    const lClosed = lBucket.closedMonths || {};
                    Object.keys(details).forEach(key => {
                        const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                        if (!m) return;
                        const yIdx = parseInt(m[1], 10);
                        const mIdx = parseInt(m[2], 10);
                        const catIdx = parseInt(m[3], 10);
                        const catObj = SYS04_CATEGORIES[catIdx];
                        const isExp = !!(catObj && catObj.isExpense);
                        const locked = !!lClosed[`Y${yIdx}_M${mIdx}`];
                    const defaultYm = `${startY + yIdx - 1}-${String(mIdx + 1).padStart(2, '0')}`;
                    const arr = Array.isArray(details[key]) ? details[key] : [];

                    arr.forEach((rec, recIdx) => {
                        if (!rec) return;
                        if (typeF === 'expense' && !isExp) return;
                        if (typeF === 'income' && isExp) return;
                        if (catF !== 'all' && rec.category !== catF) return;

                        const hasPay = supportsPaymentMethod(catObj);
                        const recPayVal = hasPay ? getPaymentValueForRec(data, rec, catIdx) : '';
                        if (payF !== 'all' && (!hasPay || recPayVal !== payF)) return;

                        const recDate = rec.date || `${defaultYm}-01`;
                        if (startD && recDate < startD) return;
                        if (endD && recDate > endD) return;

                        const payBadge = hasPay ? getPaymentDisplayBadge(data, rec, catIdx) : '-';
                        const sysName = getCatDisplayName(data, catIdx);
                        if (kw) {
                            const hay = `${rec.item || ''} ${rec.category || ''} ${payBadge} ${sysName} ${recDate} ${rec.billingMonth || defaultYm}`.toLowerCase();
                            if (!hay.includes(kw)) return;
                        }

                        rows.push({
                            key, recIdx, yIdx, mIdx, catIdx, isExp, locked,
                            date: recDate,
                            billingMonth: rec.billingMonth || defaultYm,
                            category: rec.category || '其他綜合',
                            item: rec.item || '(未命名項目)',
                            amount: Number(rec.amount) || 0,
                            payBadge,
                            sysName
                        });
                    });
                });
                });

                const mult = searchSortDir === 'asc' ? 1 : -1;
                rows.sort((a, b) => {
                    let cmp = 0;
                    if (searchSortKey === 'amount') {
                        const va = a.isExp ? -Math.abs(a.amount) : a.amount;
                        const vb = b.isExp ? -Math.abs(b.amount) : b.amount;
                        cmp = va - vb;
                    } else if (searchSortKey === 'billingMonth') {
                        cmp = (a.billingMonth || '').localeCompare(b.billingMonth || '');
                    } else if (searchSortKey === 'category') {
                        cmp = (a.category || '').localeCompare(b.category || '', 'zh-Hant');
                    } else if (searchSortKey === 'payBadge') {
                        cmp = (a.payBadge || '').localeCompare(b.payBadge || '', 'zh-Hant');
                    } else if (searchSortKey === 'item') {
                        cmp = (a.item || '').localeCompare(b.item || '', 'zh-Hant');
                    } else {
                        cmp = (a.date || '').localeCompare(b.date || '');
                    }
                    if (cmp !== 0) return cmp * mult;
                    return (b.date || '').localeCompare(a.date || '') || (b.recIdx - a.recIdx);
                });
                lastMatchedRows = rows;
                const validIds = new Set(rows.filter(r => !r.locked).map(r => `${r.key}::${r.recIdx}`));
                selectedRowIds.forEach(id => { if (!validIds.has(id)) selectedRowIds.delete(id); });
                cancelBatchConfirm();

                let expTotal = 0, incTotal = 0;
                rows.forEach(r => {
                    if (r.isExp) expTotal += Math.abs(r.amount);
                    else incTotal += r.amount;
                });
                const net = incTotal - expTotal;

                document.getElementById('hubSearchCount').textContent = `${rows.length.toLocaleString()} 筆`;
                document.getElementById('hubSearchExpTotal').textContent = `$${expTotal.toLocaleString()}`;
                document.getElementById('hubSearchIncTotal').textContent = `$${incTotal.toLocaleString()}`;
                const netEl = document.getElementById('hubSearchNetTotal');
                netEl.textContent = `${net >= 0 ? '+' : '-'}$${Math.abs(net).toLocaleString()}`;
                netEl.style.color = net >= 0 ? '#21613e' : '#b8334a';

                renderSearchRows();
            }

            function renderSearchRows() {
                const listEl = document.getElementById('hubSearchResultsList');
                const moreWrap = document.getElementById('hubSearchMoreWrap');
                if (lastMatchedRows.length === 0) {
                    listEl.innerHTML = '<div style="text-align:center; padding:32px 12px; color:#5e7568; font-size:13px;">查無符合條件的流水帳明細，請調整篩選條件或先新增一筆記帳。</div>';
                    moreWrap.style.display = 'none';
                    return;
                }

                const slice = lastMatchedRows.slice(0, searchLimit);
                listEl.innerHTML = slice.map(r => {
                    const amtStr = r.isExp
                        ? `-$${Math.abs(r.amount).toLocaleString()}`
                        : `${r.amount >= 0 ? '+' : '-'}$${Math.abs(r.amount).toLocaleString()}`;
                    const amtColor = r.isExp ? '#b8334a' : '#21613e';
                    const safeKey = escHtml(r.key);
                    const rowId = `${r.key}::${r.recIdx}`;
                    const safeRowId = escHtml(rowId);
                    const isChecked = !r.locked && selectedRowIds.has(rowId);
                    const checkHtml = r.locked
                        ? '<div class="hub-row-check-wrap" title="已結帳月份不可批次修改"><i class="fa-solid fa-lock" style="color:#9aa89e; font-size:12px;"></i></div>'
                        : `<div class="hub-row-check-wrap"><input type="checkbox" class="hub-row-check" ${isChecked ? 'checked' : ''} onchange="HubCashflow.toggleRowSelect('${safeRowId}', this.checked)"></div>`;
                    const actionsHtml = r.locked
                        ? '<span class="hub-badge hub-badge-lock" title="該月份已在 SYS_04 結帳鎖定"><i class="fa-solid fa-lock"></i> 已結帳</span>'
                        : `<button type="button" class="hub-row-icon-btn" title="編輯此筆明細" onclick="HubCashflow.openEditModal('${safeKey}', ${r.recIdx})"><i class="fa-solid fa-pen"></i></button>
                           <button type="button" class="hub-row-icon-btn is-del" title="刪除此筆明細" onclick="HubCashflow.deleteRow('${safeKey}', ${r.recIdx})"><i class="fa-solid fa-trash-can"></i></button>`;

                    return `
                        <div class="hub-search-row${isChecked ? ' is-selected' : ''}">
                            ${checkHtml}
                            <div class="hub-search-row-main">
                                <div class="hub-search-row-top">
                                    <span class="hub-badge hub-badge-date">${escHtml(r.date)}</span>
                                    <span class="hub-badge hub-badge-bill">${escHtml(r.billingMonth.replace('-', '/'))}帳</span>
                                    <span class="hub-badge hub-badge-cat">${escHtml(r.category)}</span>
                                    <span class="hub-badge hub-badge-pay">${escHtml(r.payBadge)}</span>
                                </div>
                                <div class="hub-search-item-title" title="${escHtml(r.item)} (${escHtml(r.sysName)})">${escHtml(r.item)} <span style="font-size:11px; font-weight:500; color:#5e7568;">(${escHtml(r.sysName)})</span></div>
                            </div>
                            <div class="hub-search-row-right">
                                <span class="hub-search-amt" style="color:${amtColor};">${amtStr}</span>
                                <div style="display:flex; gap:5px; align-items:center;">${actionsHtml}</div>
                            </div>
                        </div>
                    `;
                }).join('');

                moreWrap.style.display = lastMatchedRows.length > searchLimit ? 'block' : 'none';
                updateHubBatchBarUi();
            }

            function updateSortBarUi() {
                document.querySelectorAll('#hubSearchSortBar .hub-sort-btn').forEach(btn => {
                    const k = btn.getAttribute('data-sort');
                    const isAct = (k === searchSortKey);
                    btn.classList.toggle('is-active', isAct);
                    const ind = btn.querySelector('.sort-ind');
                    if (ind) ind.textContent = isAct ? (searchSortDir === 'asc' ? '▲' : '▼') : '';
                });
            }

            function toggleSearchSort(key) {
                if (searchSortKey === key) {
                    searchSortDir = (searchSortDir === 'desc') ? 'asc' : 'desc';
                } else {
                    searchSortKey = key;
                    searchSortDir = (key === 'date' || key === 'billingMonth' || key === 'amount') ? 'desc' : 'asc';
                }
                updateSortBarUi();
                runSearch();
            }

            function loadMoreSearch() {
                searchLimit += 150;
                renderSearchRows();
            }

            // ==================== ✏️ 單筆明細原地編輯與刪除 ====================
            async function openEditModal(key, recIdx) {
                if (!ensureUnlocked()) return;
                const data = await loadSys04Data();
                const arr = data.detailsData[key];
                if (!Array.isArray(arr) || !arr[recIdx]) {
                    showToast('找不到該筆明細，可能已被刪除。', true);
                    runSearch();
                    return;
                }
                const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                if (!m) return;
                const yIdx = parseInt(m[1], 10);
                const mIdx = parseInt(m[2], 10);
                const catIdx = parseInt(m[3], 10);

                if (isMonthLocked(data, yIdx, mIdx)) {
                    showToast('該月份已在 SYS_04 結帳鎖定，無法編輯。', true);
                    return;
                }

                const rec = arr[recIdx];
                editingRef = { key, recIdx, yIdx, mIdx, catIdx };

                populateSystemCatSelect('hubEditSystemCat', data, catIdx);
                const startY = parseInt(data.startYear, 10) || new Date().getFullYear();
                const defaultYm = `${startY + yIdx - 1}-${String(mIdx + 1).padStart(2, '0')}`;
                document.getElementById('hubEditDate').value = rec.date || `${defaultYm}-01`;

                const pmSel = document.getElementById('hubEditPaymentMethod');
                pmSel.innerHTML = buildPaymentOptionsHtml(data, false);
                pmSel.value = getPaymentValueForRec(data, rec, catIdx);

                populateBillingSelect('hubEditBillingMonth', data, rec.billingMonth || defaultYm);
                populateCategorySelect('hubEditCategory', data, rec.category || '其他綜合', false);
                document.getElementById('hubEditItem').value = rec.item || '';
                document.getElementById('hubEditAmount').value = rec.amount ?? 0;

                onEditSystemCatChange(false);
                document.getElementById('hubEditDetailModal').classList.add('is-open');
            }

            function closeEditModal() {
                document.getElementById('hubEditDetailModal')?.classList.remove('is-open');
                editingRef = null;
            }

            function onEditSystemCatChange(recalcBill = true) {
                if (!cachedData) return;
                const idx = parseInt(document.getElementById('hubEditSystemCat').value, 10);
                const catObj = SYS04_CATEGORIES[idx];
                const wrap = document.getElementById('hubEditPaymentWrap');
                wrap.style.display = supportsPaymentMethod(catObj) ? 'flex' : 'none';
                if (recalcBill) autoUpdateEditBilling();
            }

            function autoUpdateEditBilling() {
                if (!cachedData) return;
                const idx = parseInt(document.getElementById('hubEditSystemCat').value, 10);
                const catObj = SYS04_CATEGORIES[idx];
                const dateStr = document.getElementById('hubEditDate').value;
                const pmVal = document.getElementById('hubEditPaymentMethod').value;
                const ym = (catObj && catObj.isExpense)
                    ? computeBillingYm(cachedData, dateStr, pmVal)
                    : (dateStr && dateStr.length >= 7 ? dateStr.slice(0, 7) : '');
                populateBillingSelect('hubEditBillingMonth', cachedData, ym);
            }

            async function saveEditDetail() {
                if (!editingRef || !ensureUnlocked()) return;
                const data = await loadSys04Data();
                const { key: oldKey, recIdx, yIdx: oldY, mIdx: oldM } = editingRef;

                if (isMonthLocked(data, oldY, oldM)) {
                    showToast('原月份已結帳鎖定，無法修改。', true);
                    return;
                }
                const oldArr = data.detailsData[oldKey];
                if (!Array.isArray(oldArr) || !oldArr[recIdx]) {
                    showToast('原明細已不存在。', true);
                    closeEditModal();
                    runSearch();
                    return;
                }

                const newCatIdx = parseInt(document.getElementById('hubEditSystemCat').value, 10);
                const date = document.getElementById('hubEditDate').value;
                const billingMonth = document.getElementById('hubEditBillingMonth').value;
                const category = document.getElementById('hubEditCategory').value;
                const item = document.getElementById('hubEditItem').value.trim();
                const rawAmt = parseFloat(document.getElementById('hubEditAmount').value);

                if (!item || isNaN(rawAmt) || !date || !billingMonth) {
                    showToast('請填寫完整的項目說明、日期與金額！', true);
                    return;
                }

                const newCoord = billingYmToCoord(data, billingMonth);
                if (!newCoord) {
                    showToast('目標帳期超出 99 年系統範圍！', true);
                    return;
                }
                if (isMonthLocked(data, newCoord.yIdx, newCoord.mIdx)) {
                    showToast(`目標帳期 ${billingMonth.replace('-', '/')} 已結帳鎖定，無法移入！`, true);
                    return;
                }

                const catObj = SYS04_CATEGORIES[newCatIdx];
                const amount = (catObj && catObj.allowNegative) ? Math.round(rawAmt) : Math.abs(Math.round(rawAmt));
                const payObj = supportsPaymentMethod(catObj)
                    ? parsePaymentValue(data, document.getElementById('hubEditPaymentMethod').value)
                    : null;

                const origRec = oldArr[recIdx];
                const updatedRec = { date, billingMonth, category, item, amount };
                if (origRec && origRec.sourceRef) {
                    updatedRec.sourceRef = origRec.sourceRef;
                    updatedRec.syncStatus = origRec.syncStatus || 'forecast';
                    updatedRec.manualLocked = true;
                    updatedRec.estimatedDate = origRec.estimatedDate || origRec.date || date;
                    if (origRec.estimatedAmount !== undefined && origRec.estimatedAmount !== null) {
                        updatedRec.estimatedAmount = origRec.estimatedAmount;
                    } else if (origRec.amount !== undefined) {
                        updatedRec.estimatedAmount = origRec.amount;
                    }
                }
                if (payObj && payObj.paymentMethod) {
                    updatedRec.paymentMethod = payObj.paymentMethod;
                    if (payObj.cardId) updatedRec.cardId = payObj.cardId;
                    if (payObj.cardName) updatedRec.cardName = payObj.cardName;
                    if (payObj.bankId) updatedRec.bankId = payObj.bankId;
                    if (payObj.bankName) updatedRec.bankName = payObj.bankName;
                }

                const newKey = `Y${newCoord.yIdx}_M${newCoord.mIdx}_Cat${newCatIdx}`;
                if (newKey === oldKey) {
                    oldArr[recIdx] = updatedRec;
                } else {
                    oldArr.splice(recIdx, 1);
                    if (oldArr.length === 0) delete data.detailsData[oldKey];
                    if (!data.detailsData[newKey]) data.detailsData[newKey] = [];
                    data.detailsData[newKey].push(updatedRec);
                }

                await persistSys04Data(data);
                closeEditModal();
                runSearch();
                if (window.HubRetroAudioEngine) { const _ec = SYS04_CATEGORIES[newCatIdx]; window.HubRetroAudioEngine.playSfx(!(_ec && _ec.isExpense) ? 'rpg_levelup' : 'coin'); }
                showToast(`已更新明細：${item} ($${Math.abs(amount).toLocaleString()})`, false);
            }

            async function deleteRow(key, recIdx) {
                if (!ensureUnlocked()) return;
                const data = await loadSys04Data();
                const arr = data.detailsData[key];
                if (!Array.isArray(arr) || !arr[recIdx]) return;

                const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                if (m && isMonthLocked(data, parseInt(m[1], 10), parseInt(m[2], 10))) {
                    if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('error');
                    showToast('該月份已在 SYS_04 結帳鎖定，無法刪除。', true);
                    return;
                }
                const target = arr[recIdx];
                const ok = typeof showConfirm === 'function'
                    ? await showConfirm(`確定要永久刪除「${target.item}（$${Math.abs(Number(target.amount) || 0).toLocaleString()}）」這筆明細嗎？`, '刪除明細確認')
                    : confirm(`確定要刪除「${target.item}」嗎？`);
                if (!ok) return;

                arr.splice(recIdx, 1);
                if (arr.length === 0) delete data.detailsData[key];

                await persistSys04Data(data);
                runSearch();
                if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('error');
                showToast(`已刪除明細：${target.item}`, false);
            }

            async function deleteEditingDetail() {
                if (!editingRef) return;
                const { key, recIdx } = editingRef;
                closeEditModal();
                await deleteRow(key, recIdx);
            }


            // ==================== ⚡ 批次修改邏輯 ====================
            function populateHubBatchSelectors(data) {
                const paySel = document.getElementById('hubBatchPay');
                if (paySel) {
                    paySel.innerHTML = '<option value="__KEEP__">支付／收付方式（不變更）</option>' + buildPaymentOptionsHtml(data, false);
                    paySel.value = '__KEEP__';
                }
                const catSel = document.getElementById('hubBatchCat');
                if (catSel) {
                    const list = (Array.isArray(data.customCategoryList) && data.customCategoryList.length > 0) ? data.customCategoryList : DEFAULT_CAT_LIST;
                    catSel.innerHTML = '<option value="__KEEP__">自訂分類（不變更）</option>' + list.map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('');
                    catSel.value = '__KEEP__';
                }
                const billSel = document.getElementById('hubBatchBilling');
                if (billSel) {
                    populateBillingSelect('hubBatchBilling', data, '');
                    const keepOpt = document.createElement('option');
                    keepOpt.value = '__KEEP__';
                    keepOpt.textContent = '歸屬帳期（不變更）';
                    billSel.insertBefore(keepOpt, billSel.firstChild);
                    billSel.value = '__KEEP__';
                }
                const dateEl = document.getElementById('hubBatchDate');
                if (dateEl) dateEl.value = '';
            }

            function updateHubBatchBarUi() {
                const selectable = lastMatchedRows.filter(r => !r.locked).length;
                const count = selectedRowIds.size;
                const totEl = document.getElementById('hubBatchSelectableTotal');
                const cntEl = document.getElementById('hubBatchSelectedCount');
                const appEl = document.getElementById('hubBatchApplyNum');
                const ctrls = document.getElementById('hubBatchControls');
                if (totEl) totEl.textContent = selectable;
                if (cntEl) cntEl.textContent = `已勾選 ${count} 筆`;
                if (appEl) appEl.textContent = count;
                if (ctrls) ctrls.classList.toggle('is-visible', count > 0);
                if (count === 0) cancelBatchConfirm();
            }

            function toggleRowSelect(rowId, checked) {
                if (checked) selectedRowIds.add(rowId);
                else selectedRowIds.delete(rowId);
                cancelBatchConfirm();
                renderSearchRows();
            }

            function selectAllMatched() {
                selectedRowIds.clear();
                lastMatchedRows.forEach(r => {
                    if (!r.locked) selectedRowIds.add(`${r.key}::${r.recIdx}`);
                });
                cancelBatchConfirm();
                renderSearchRows();
            }

            function clearBatchSelection() {
                selectedRowIds.clear();
                cancelBatchConfirm();
                renderSearchRows();
            }

            function cancelBatchConfirm() {
                const box = document.getElementById('hubBatchConfirmBox');
                if (box) box.classList.remove('is-visible');
            }

            function requestBatchConfirm() {
                if (selectedRowIds.size === 0) {
                    showToast('請先勾選至少一筆要修改的明細！', true);
                    return;
                }
                const paySel = document.getElementById('hubBatchPay');
                const catSel = document.getElementById('hubBatchCat');
                const billSel = document.getElementById('hubBatchBilling');
                const dateEl = document.getElementById('hubBatchDate');

                const changes = [];
                if (paySel && paySel.value !== '__KEEP__') changes.push(`支付方式 → ${paySel.options[paySel.selectedIndex].text}`);
                if (catSel && catSel.value !== '__KEEP__') changes.push(`分類 → ${catSel.value}`);
                if (billSel && billSel.value !== '__KEEP__') changes.push(`帳期 → ${billSel.value.replace('-', '/')}`);
                if (dateEl && dateEl.value) changes.push(`日期 → ${dateEl.value}`);

                if (changes.length === 0) {
                    showToast('請至少選擇一個要批次修改的欄位（目前皆為不變更）！', true);
                    return;
                }
                const txt = document.getElementById('hubBatchConfirmText');
                const box = document.getElementById('hubBatchConfirmBox');
                if (txt) txt.textContent = `即將批次更新 ${selectedRowIds.size} 筆明細：【${changes.join(' ｜ ')}】，確定執行？`;
                if (box) box.classList.add('is-visible');
            }

            async function executeBatchEdit() {
                if (!ensureUnlocked() || selectedRowIds.size === 0) return;
                const data = await loadSys04Data();
                const payVal = document.getElementById('hubBatchPay')?.value || '__KEEP__';
                const catVal = document.getElementById('hubBatchCat')?.value || '__KEEP__';
                const billVal = document.getElementById('hubBatchBilling')?.value || '__KEEP__';
                const dateVal = document.getElementById('hubBatchDate')?.value || '';

                const newCoord = billVal !== '__KEEP__' ? billingYmToCoord(data, billVal) : null;
                if (billVal !== '__KEEP__') {
                    if (!newCoord) {
                        showToast('目標歸屬帳期超出 99 年系統範圍！', true);
                        return;
                    }
                    if (isMonthLocked(data, newCoord.yIdx, newCoord.mIdx)) {
                        showToast(`目標帳期 ${billVal.replace('-', '/')} 已結帳鎖定，無法移入！`, true);
                        return;
                    }
                }

                const payObj = payVal !== '__KEEP__' ? parsePaymentValue(data, payVal) : null;

                // Sort descending by recIdx within each key to keep array splicing 100% safe
                const targets = Array.from(selectedRowIds).map(id => {
                    const sep = id.lastIndexOf('::');
                    return { key: id.slice(0, sep), recIdx: parseInt(id.slice(sep + 2), 10) };
                }).filter(t => !isNaN(t.recIdx)).sort((a, b) => {
                    if (a.key !== b.key) return a.key.localeCompare(b.key);
                    return b.recIdx - a.recIdx;
                });

                let updatedCount = 0;
                let skippedLocked = 0;
                let skippedAdjPay = 0;

                targets.forEach(({ key, recIdx }) => {
                    const m = key.match(/^Y(\d+)_M(\d+)_Cat(\d+)$/);
                    if (!m) return;
                    const oldY = parseInt(m[1], 10);
                    const oldM = parseInt(m[2], 10);
                    const catIdx = parseInt(m[3], 10);
                    if (isMonthLocked(data, oldY, oldM)) {
                        skippedLocked++;
                        return;
                    }
                    const arr = data.detailsData[key];
                    if (!Array.isArray(arr) || !arr[recIdx]) return;
                    const rec = Object.assign({}, arr[recIdx]);
                    const catObj = SYS04_CATEGORIES[catIdx];

                    if (payObj) {
                        if (supportsPaymentMethod(catObj)) {
                            rec.paymentMethod = payObj.paymentMethod;
                            if (payObj.cardId) rec.cardId = payObj.cardId; else delete rec.cardId;
                            if (payObj.cardName) rec.cardName = payObj.cardName; else delete rec.cardName;
                            if (payObj.bankId) rec.bankId = payObj.bankId; else delete rec.bankId;
                            if (payObj.bankName) rec.bankName = payObj.bankName; else delete rec.bankName;
                        } else {
                            skippedAdjPay++;
                        }
                    }
                    if (catVal !== '__KEEP__') rec.category = catVal;
                    if (dateVal) rec.date = dateVal;
                    if (billVal !== '__KEEP__' && newCoord) {
                        rec.billingMonth = billVal;
                        const newKey = `Y${newCoord.yIdx}_M${newCoord.mIdx}_Cat${catIdx}`;
                        if (newKey === key) {
                            arr[recIdx] = rec;
                        } else {
                            arr.splice(recIdx, 1);
                            if (arr.length === 0) delete data.detailsData[key];
                            if (!data.detailsData[newKey]) data.detailsData[newKey] = [];
                            data.detailsData[newKey].push(rec);
                        }
                    } else {
                        arr[recIdx] = rec;
                    }
                    updatedCount++;
                });

                await persistSys04Data(data);
                selectedRowIds.clear();
                cancelBatchConfirm();
                populateHubBatchSelectors(data);
                runSearch();

                let msg = `✅ 已批次更新 ${updatedCount} 筆明細並即時同步！`;
                if (skippedLocked > 0) msg += `（略過已結帳 ${skippedLocked} 筆）`;
                if (skippedAdjPay > 0) msg += `（${skippedAdjPay} 筆帳差調整維持原支付設定）`;
                showToast(msg, false);
            }

            return {
                loadSys04Data, persistSys04Data, billingYmToCoord, isMonthLocked, computeBillingYm,
                openQuickAdd, closeQuickAdd, onQuickSystemCatChange, autoUpdateQuickBilling, updateQuickPreview, saveQuickAdd,
                openGlobalSearch, closeGlobalSearch, resetSearchFilters, runSearch, loadMoreSearch, toggleSearchSort,
                toggleRowSelect, selectAllMatched, clearBatchSelection, requestBatchConfirm, cancelBatchConfirm, executeBatchEdit,
                openEditModal, closeEditModal, onEditSystemCatChange, autoUpdateEditBilling, saveEditDetail, deleteRow, deleteEditingDetail
            };
        })();
;

/* --- Extension Block #7 --- */
window.HubSmartImport = (() => {
            const MEM_KEY = 'SYS04_SMART_IMPORT_MERCHANT_MEM_V1';
            const TPL_KEY = 'SYS04_SMART_IMPORT_BANK_TPL_V1';

            let queue = [];
            let recognition = null;
            let isRecording = false;
            let finalTranscriptBuf = '';

            // QR state
            let qrScanner = null;
            let isQrRunning = false;
            let qrZoomed = false;
            let qrTorchOn = false;
            let qrJsQrTimer = null;
            let cachedSys04Data = null;
            let recentInvMap = new Map();
            let lastLeftQr = null;

            // File / PDF state
            let currentHeaders = [];
            let currentRawRows = [];
            let currentParsedRows = [];
            let pendingPdfBuffer = null;
            let currentFileName = '';

            function loadMem() {
                try { return JSON.parse(localStorage.getItem(MEM_KEY) || '{}') || {}; } catch (e) { return {}; }
            }
            function saveMem(obj) {
                try { localStorage.setItem(MEM_KEY, JSON.stringify(obj)); } catch (e) {}
            }
            function loadTpls() {
                try { return JSON.parse(localStorage.getItem(TPL_KEY) || '{}') || {}; } catch (e) { return {}; }
            }
            function saveTpls(obj) {
                try { localStorage.setItem(TPL_KEY, JSON.stringify(obj)); } catch (e) {}
            }

            function todayStr() {
                const d = new Date();
                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            }

            function esc(s) {
                return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            }

            function switchTab(tab) {
                document.querySelectorAll('.hqa-tab-btn').forEach(b => b.classList.toggle('is-active', b.dataset.hqaTab === tab));
                const map = { manual: 'hqaPaneManual', qr: 'hqaPaneQr', file: 'hqaPaneFile', mem: 'hqaPaneMem' };
                Object.entries(map).forEach(([k, id]) => {
                    const el = document.getElementById(id);
                    if (el) el.classList.toggle('is-active', k === tab);
                });
                if (tab !== 'qr' && isQrRunning) stopQrCamera();
                if (tab === 'qr' && typeof window.ensureHubImportLibs === 'function') {
                    window.ensureHubImportLibs(['html5qrcode', 'jsqr']).catch(() => {});
                }
                if (tab === 'mem') renderMemoryTab();
                if (tab === 'file') {
                    populateBankTplSelect();
                    if (typeof window.ensureHubImportLibs === 'function') {
                        window.ensureHubImportLibs(['xlsx', 'pdfjs']).catch(() => {});
                    }
                }
            }

            function onModalClose() {
                stopVoice();
                stopQrCamera();
            }

            // ===== Chinese Numerals & Voice Parsing =====
            function chineseNumToArabic(str) {
                const digitMap = { '零': 0, '〇': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
                return str.replace(/[一二兩三四五六七八九]?萬[一二兩三四五六七八九零〇]?千?[一二兩三四五六七八九零〇]?百?[一二兩三四五六七八九零〇]?十?[一二兩三四五六七八九]?|[一二兩三四五六七八九]千[一二兩三四五六七八九零〇]?百?[一二兩三四五六七八九零〇]?十?[一二兩三四五六七八九]?|[一二兩三四五六七八九]百[一二兩三四五六七八九零〇]?十?[一二兩三四五六七八九]?|[一二兩三四五六七八九]?十[一二兩三四五六七八九]?/g, (m) => {
                    if (m.length === 1 && m !== '十') return m;
                    let total = 0, num = 0, lastUnit = 1;
                    for (let i = 0; i < m.length; i++) {
                        const ch = m[i];
                        if (digitMap[ch] !== undefined) {
                            num = digitMap[ch];
                        } else if (ch === '萬') {
                            total += (num || 1) * 10000; num = 0; lastUnit = 10000;
                        } else if (ch === '千') {
                            total += (num || 1) * 1000; num = 0; lastUnit = 1000;
                        } else if (ch === '百') {
                            total += (num || 1) * 100; num = 0; lastUnit = 100;
                        } else if (ch === '十') {
                            total += (num || 1) * 10; num = 0; lastUnit = 10;
                        }
                    }
                    if (num > 0) {
                        // 處理口語簡稱：「三百五」-> 350、「兩千五」-> 2500
                        if (lastUnit >= 100 && !/[零〇]/.test(m.slice(-2))) {
                            total += num * (lastUnit / 10);
                        } else {
                            total += num;
                        }
                    }
                    return String(total);
                });
            }

            function guessCategory(text) {
                const t = (text || '').toLowerCase();
                if (/早|午|晚|餐|飯|麵|便當|咖啡|飲料|茶|火鍋|燒肉|壽司|拉麵|麥當勞|星巴克|手搖|小吃|全聯|超商|7-11|全家|家樂福|好市多|costco/.test(t)) return '飲食';
                if (/油|加油|停車|高鐵|台鐵|捷運|公車|uber|計程車|etag|保養|機油|洗車/.test(t)) return '交通';
                if (/電費|水費|瓦斯|網路|手機|電信|房租|管理費|日用品|寶雅|屈臣氏|ikea/.test(t)) return '居家';
                if (/看診|掛號|藥局|醫院|診所|牙醫|保健/.test(t)) return '醫療';
                if (/電影|netflix|spotify|遊戲|旅遊|飯店|住宿|ktv|運動|健身/.test(t)) return '娛樂';
                if (/衣|鞋|包|剪髮|美髮|服飾|uniqlo|net/.test(t)) return '治裝';
                return '';
            }

            function parseNaturalText(raw) {
                const cleaned = chineseNumToArabic(String(raw || '').replace(/[,，、;；。!！?？]/g, ' ').replace(/元|塊錢|塊|新台幣|台幣|\$/g, ' ')).trim();
                if (!cleaned) return [];
                const mem = loadMem();
                const dateStr = document.getElementById('hubQuickDate')?.value || todayStr();
                const results = [];
                // Match pairs of (item description) + (number)
                const re = /([^\d\s]+(?:\s+[^\d\s]+)*?)\s*(-?\d+(?:\.\d+)?)/g;
                let m;
                while ((m = re.exec(cleaned)) !== null) {
                    const rawItem = m[1].trim();
                    const amt = Math.round(parseFloat(m[2]));
                    if (!rawItem || !amt) continue;
                    const memHit = mem[rawItem] || null;
                    results.push({
                        date: dateStr,
                        item: memHit?.rename || rawItem,
                        rawKey: rawItem,
                        amount: amt,
                        category: memHit?.category || guessCategory(rawItem),
                        payment: memHit?.payment || ''
                    });
                }
                if (results.length === 0) {
                    const numMatch = cleaned.match(/(-?\d+(?:\.\d+)?)/);
                    if (numMatch) {
                        const amt = Math.round(parseFloat(numMatch[1]));
                        const item = cleaned.replace(numMatch[0], '').trim() || '語音快記項目';
                        results.push({ date: dateStr, item, rawKey: item, amount: amt, category: guessCategory(item), payment: '' });
                    }
                }
                return results;
            }

            function clearVoiceInput(shouldFocus = true) {
                const inp = document.getElementById('hqaVoiceInput');
                const st = document.getElementById('hqaVoiceStatus');
                if (inp) inp.value = '';
                finalTranscriptBuf = '';
                if (st) { st.classList.remove('is-live'); st.textContent = ''; }
                if (shouldFocus && inp) inp.focus();
            }

            function toggleVoice() {
                if (isRecording) {
                    stopVoice();
                    return;
                }
                const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
                if (!SR) {
                    alert('此瀏覽器不支援語音辨識（建議使用 Chrome / Edge / Safari），您仍可直接輸入一句話按「智慧解析帶入」。');
                    return;
                }
                const inp = document.getElementById('hqaVoiceInput');
                const btn = document.getElementById('hqaMicBtn');
                const st = document.getElementById('hqaVoiceStatus');
                if (inp) inp.value = '';
                finalTranscriptBuf = '';
                isRecording = true;
                if (btn) { btn.classList.add('is-recording'); btn.innerHTML = '<i class="fa-solid fa-stop"></i> 停止錄音'; }
                if (st) { st.classList.add('is-live'); st.textContent = '🔴 聆聽中...（講完按停止或自動解析）'; }

                const startSR = () => {
                    if (!isRecording) return;
                    recognition = new SR();
                    recognition.lang = 'zh-TW';
                    recognition.continuous = true;
                    recognition.interimResults = true;
                    recognition.onresult = (ev) => {
                        let interim = '';
                        for (let i = ev.resultIndex; i < ev.results.length; i++) {
                            const txt = ev.results[i][0].transcript;
                            if (ev.results[i].isFinal) {
                                finalTranscriptBuf = (finalTranscriptBuf ? finalTranscriptBuf + ' ' : '') + txt.trim();
                            } else {
                                interim += txt;
                            }
                        }
                        if (inp) inp.value = (finalTranscriptBuf + (interim ? ' ' + interim : '')).trim();
                    };
                    recognition.onerror = (ev) => {
                        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
                            if (st) st.textContent = '麥克風權限被拒，請檢查瀏覽器設定';
                            stopVoice();
                        }
                    };
                    recognition.onend = () => {
                        if (isRecording) {
                            setTimeout(() => { if (isRecording) try { startSR(); } catch (e) {} }, 180);
                        }
                    };
                    try { recognition.start(); } catch (e) {}
                };
                startSR();
            }

            function stopVoice() {
                if (!isRecording) return;
                isRecording = false;
                try { if (recognition) { recognition.onend = null; recognition.stop(); } } catch (e) {}
                recognition = null;
                const btn = document.getElementById('hqaMicBtn');
                const st = document.getElementById('hqaVoiceStatus');
                if (btn) { btn.classList.remove('is-recording'); btn.innerHTML = '<i class="fa-solid fa-microphone"></i> 語音輸入'; }
                if (st) { st.classList.remove('is-live'); st.textContent = '辨識完成'; }
                const val = (document.getElementById('hqaVoiceInput')?.value || '').trim();
                if (val) parseVoiceText();
            }

            function parseVoiceText() {
                const inp = document.getElementById('hqaVoiceInput');
                const raw = (inp?.value || '').trim();
                if (!raw) return;
                const items = parseNaturalText(raw);
                if (items.length === 0) {
                    const st = document.getElementById('hqaVoiceStatus');
                    if (st) st.textContent = '未偵測到金額，請說出項目與數字（如「午餐 150」）';
                    return;
                }
                if (items.length === 1) {
                    const it = items[0];
                    const itemEl = document.getElementById('hubQuickItem');
                    const amtEl = document.getElementById('hubQuickAmount');
                    const catEl = document.getElementById('hubQuickCategory');
                    const payEl = document.getElementById('hubQuickPaymentMethod');
                    if (itemEl) itemEl.value = it.item;
                    if (amtEl) amtEl.value = it.amount;
                    if (catEl && it.category) {
                        for (const opt of catEl.options) {
                            if (opt.value.includes(it.category) || opt.textContent.includes(it.category)) {
                                catEl.value = opt.value; break;
                            }
                        }
                    }
                    if (payEl && it.payment) {
                        for (const opt of payEl.options) {
                            if (opt.value === it.payment) { payEl.value = opt.value; break; }
                        }
                    }
                    if (typeof HubCashflow?.updateQuickPreview === 'function') HubCashflow.updateQuickPreview();
                    const st = document.getElementById('hqaVoiceStatus');
                    if (st) st.textContent = `✅ 已帶入「${it.item} $${it.amount}」`;
                    if (document.getElementById('hqaAutoSaveCheck')?.checked) {
                        if (inp) inp.value = '';
                        HubCashflow.saveQuickAdd();
                    }
                } else {
                    items.forEach(it => queue.push(it));
                    if (inp) inp.value = '';
                    renderQueue();
                    const st = document.getElementById('hqaVoiceStatus');
                    if (st) st.textContent = `✅ 已拆出 ${items.length} 筆加入下方待確認佇列`;
                }
            }

            // ===== Taiwan E-Invoice QR Parser & Dual-Engine Scanner =====
            function countReplacementChars(str) {
                const m = String(str || '').match(/\uFFFD/g);
                return m ? m.length : 0;
            }

            function extractTwInvoiceEncFlag(asciiOrText) {
                const s = String(asciiOrText || '').trim();
                const head = s.match(/([A-Za-z]{2}\d{8}\d{7})/);
                if (!head) return '';
                const body = s.slice(head.index);
                if (body.length <= 77) return '';
                const parts = body.slice(77).split(':');
                for (let i = 2; i <= Math.min(6, parts.length - 1); i++) {
                    const p = parts[i].trim();
                    if (/^[012]$/.test(p)) return p;
                }
                return '';
            }

            function decodeQrBytesToText(code) {
                if (!code) return '';
                if (code.binaryData && code.binaryData.length) {
                    const bytes = new Uint8Array(code.binaryData);
                    let utf8Text = '';
                    try {
                        utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
                    } catch (e) {
                        utf8Text = code.data || '';
                    }
                    const encFlag = extractTwInvoiceEncFlag(utf8Text);
                    const utf8Bad = countReplacementChars(utf8Text);
                    // 財政部規範編碼參數 0 = Big5；或 UTF-8 出現替代字元 () 時改以 Big5 解碼
                    if (encFlag === '0' || utf8Bad > 0) {
                        try {
                            const big5Text = new TextDecoder('big5', { fatal: false }).decode(bytes);
                            const big5Bad = countReplacementChars(big5Text);
                            if (encFlag === '0' || big5Bad < utf8Bad) {
                                return big5Text;
                            }
                        } catch (e) {}
                    }
                    return utf8Text || code.data || '';
                }
                return code.data || '';
            }

            function decodeBase64InvoiceField(b64) {
                const raw = String(b64 || '').trim();
                if (!raw || !/^[A-Za-z0-9+/=]{4,}$/.test(raw)) return raw;
                try {
                    const bin = atob(raw);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    const u8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
                    if (countReplacementChars(u8) === 0) return u8.trim();
                    try {
                        const b5 = new TextDecoder('big5', { fatal: false }).decode(bytes);
                        if (countReplacementChars(b5) < countReplacementChars(u8)) return b5.trim();
                    } catch (e) {}
                    return u8.trim();
                } catch (e) {
                    return raw;
                }
            }

            function isGarbledInvoiceText(str) {
                const s = String(str || '').trim();
                if (!s) return true;
                if (s.includes('\uFFFD')) return true;
                if (/[\x00-\x08\x0E-\x1F]/.test(s)) return true;
                // 半形片假名混雜生僻字常見於 Big5 誤當 Shift-JIS/UTF-8 解碼的亂碼
                if (/[\uFF61-\uFF9F]/.test(s) && s.length >= 2) return true;
                return false;
            }

            function tryRescanVideoFrameForBig5(videoSelector) {
                if (typeof jsQR !== 'function') return '';
                const video = document.querySelector(videoSelector);
                if (!video || video.readyState < 2 || !video.videoWidth) return '';
                const vw = video.videoWidth, vh = video.videoHeight;
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                const passes = [
                    { sx: Math.floor((vw - Math.min(vw, vh)) / 2), sy: Math.floor((vh - Math.min(vw, vh)) / 2), sw: Math.min(vw, vh), sh: Math.min(vw, vh), maxD: 900 },
                    { sx: 0, sy: 0, sw: vw, sh: vh, maxD: 1100 }
                ];
                for (const p of passes) {
                    const scale = Math.min(1, p.maxD / Math.max(p.sw, p.sh));
                    canvas.width = Math.max(1, Math.round(p.sw * scale));
                    canvas.height = Math.max(1, Math.round(p.sh * scale));
                    ctx.drawImage(video, p.sx, p.sy, p.sw, p.sh, 0, 0, canvas.width, canvas.height);
                    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    const c1 = jsQR(imgData.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
                    if (c1) {
                        const t1 = decodeQrBytesToText(c1);
                        if (t1 && countReplacementChars(t1) === 0) return t1;
                    }
                    const d = imgData.data;
                    for (let i = 0; i < d.length; i += 4) {
                        const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                        const v = g > 135 ? 255 : 0;
                        d[i] = d[i + 1] = d[i + 2] = v;
                    }
                    const c2 = jsQR(d, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
                    if (c2) {
                        const t2 = decodeQrBytesToText(c2);
                        if (t2 && countReplacementChars(t2) === 0) return t2;
                    }
                }
                return '';
            }

            function parseTwInvoiceQr(text) {
                const raw = String(text || '').replace(/[\r\n]+/g, '').trim();
                if (!raw) return null;
                // Left QR: 77+ chars, starts with 2 letters + 8 digits (invoice num) + 7 digits (ROC date)
                const headMatch = raw.match(/([A-Za-z]{2}\d{8}\d{7})/);
                if (headMatch) {
                    const s = raw.slice(headMatch.index);
                    if (s.length < 53) return null;
                    const invNo = s.slice(0, 10).toUpperCase();
                    const rocY = parseInt(s.slice(10, 13), 10) + 1911;
                    const mm = s.slice(13, 15);
                    const dd = s.slice(15, 17);
                    const date = `${rocY}-${mm}-${dd}`;
                    const salesHex = s.slice(21, 29);
                    const totalHex = s.slice(29, 37);
                    let totalAmt = parseInt(totalHex, 16);
                    if (!Number.isFinite(totalAmt) || totalAmt <= 0) totalAmt = parseInt(salesHex, 16) || 0;
                    const sellerTaxId = /^\d{8}$/.test(s.slice(45, 53)) ? s.slice(45, 53) : '';
                    let itemName = '';
                    let encFlag = '';
                    if (s.length > 77) {
                        const colonParts = s.slice(77).split(':');
                        const encIdx = colonParts.findIndex((p, idx) => idx >= 2 && idx <= 6 && /^[012]$/.test(p.trim()));
                        encFlag = encIdx >= 0 ? colonParts[encIdx].trim() : '';
                        const startIdx = encIdx >= 0 ? encIdx + 1 : 5;
                        const itemSegs = colonParts.slice(startIdx).map(x => x.trim()).filter(Boolean);
                        const names = [];
                        for (let i = 0; i < itemSegs.length; i += 3) {
                            let cand = itemSegs[i];
                            if (encFlag === '2') cand = decodeBase64InvoiceField(cand);
                            if (cand && !/^\d+(\.\d+)?$/.test(cand) && !isGarbledInvoiceText(cand)) {
                                names.push(cand);
                            }
                        }
                        if (names.length > 0) itemName = names.slice(0, 2).join('、');
                    }
                    const mem = loadMem();
                    const memHit = mem['TAX_' + sellerTaxId] || (itemName ? mem[itemName] : null);
                    const fallbackLabel = sellerTaxId ? `電子發票 ${invNo}（統編 ${sellerTaxId}）` : `電子發票 ${invNo}`;
                    return {
                        side: 'left',
                        invNo,
                        sellerTaxId,
                        encFlag,
                        date,
                        amount: totalAmt,
                        item: memHit?.rename || itemName || fallbackLabel,
                        rawKey: sellerTaxId ? ('TAX_' + sellerTaxId) : invNo,
                        category: memHit?.category || guessCategory(itemName),
                        payment: memHit?.payment || ''
                    };
                }
                // Right QR: starts with "**"
                if (raw.startsWith('**')) {
                    const parts = raw.slice(2).split(':').map(x => x.trim()).filter(Boolean);
                    const names = [];
                    for (let i = 0; i < parts.length; i += 3) {
                        let cand = parts[i];
                        if (/^[A-Za-z0-9+/=]{8,}$/.test(cand) && cand.includes('=')) {
                            cand = decodeBase64InvoiceField(cand);
                        }
                        if (cand && !/^\d+(\.\d+)?$/.test(cand) && !isGarbledInvoiceText(cand)) {
                            names.push(cand);
                        }
                    }
                    return { side: 'right', itemHint: names.slice(0, 2).join('、') };
                }
                return null;
            }

            function handleQrDecoded(rawText, fromRawBytes = false) {
                let effectiveText = String(rawText || '');
                // 若來自 Html5Qrcode 且含亂碼替代字元或 Big5 編碼旗標(0)，立即從即時影格以 jsQR 原始位元組重解 Big5
                if (!fromRawBytes) {
                    const flag = extractTwInvoiceEncFlag(effectiveText);
                    if (effectiveText.includes('\uFFFD') || flag === '0') {
                        const rescued = tryRescanVideoFrameForBig5('#hqaQrReader video');
                        if (rescued && countReplacementChars(rescued) <= countReplacementChars(effectiveText)) {
                            effectiveText = rescued;
                        }
                    }
                }
                const parsed = parseTwInvoiceQr(effectiveText);
                const st = document.getElementById('hqaQrStatus');
                if (!parsed) {
                    if (st) st.textContent = '偵測到非台灣電子發票格式 QR，請繼續對準左側發票 QR。';
                    return;
                }
                const now = Date.now();
                if (parsed.side === 'right') {
                    if (lastLeftQr && (now - lastLeftQr.ts) <= 12000 && parsed.itemHint) {
                        const target = queue.find(q => q._invNo === lastLeftQr.invNo);
                        if (target && target.item.startsWith('電子發票 ')) {
                            target.item = parsed.itemHint;
                            renderQueue();
                            if (st) st.textContent = `✅ 已自動合併右 QR 品名：「${parsed.itemHint}」`;
                        }
                    }
                    return;
                }
                // Left QR dedup within 8s
                if (recentInvMap.has(parsed.invNo) && (now - recentInvMap.get(parsed.invNo)) < 8000) return;
                recentInvMap.set(parsed.invNo, now);
                lastLeftQr = { invNo: parsed.invNo, ts: now };
                const usePay = parsed.payment || (document.getElementById('hubQuickPaymentMethod')?.value || '');
                const useSysCat = inferDefaultSysCatForPayment(usePay);
                queue.push({
                    date: parsed.date,
                    item: parsed.item,
                    rawKey: parsed.rawKey,
                    amount: parsed.amount,
                    category: parsed.category,
                    payment: usePay,
                    sysCatIdx: useSysCat,
                    billingMonth: calcQueueBillingYm(parsed.date, usePay),
                    billingAuto: true,
                    _invNo: parsed.invNo,
                    _sourceLabel: `📷 發票 ${parsed.invNo}`
                });
                renderQueue();
                if (st) st.textContent = `✅ 掃描成功：${parsed.invNo}｜${parsed.item} $${parsed.amount}（已加入佇列）`;
            }

            async function toggleQrCamera() {
                if (isQrRunning) {
                    await stopQrCamera();
                    return;
                }
                if (typeof Html5Qrcode === 'undefined' && typeof window.ensureHubImportLibs === 'function') {
                    const stLoad = document.getElementById('hqaQrStatus');
                    if (stLoad) stLoad.textContent = '⏳ 首次開啟，正在載入 QR 掃描引擎...';
                    await window.ensureHubImportLibs(['html5qrcode', 'jsqr']);
                }
                if (typeof Html5Qrcode === 'undefined') {
                    alert('QR 掃描引擎尚未載入完成（離線狀態請改用「原生相機微距拍發票」）。');
                    return;
                }
                const ph = document.getElementById('hqaQrPlaceholder');
                const btn = document.getElementById('hqaQrStartBtn');
                const st = document.getElementById('hqaQrStatus');
                if (ph) ph.style.display = 'none';
                try {
                    qrScanner = new Html5Qrcode('hqaQrReader');
                    await qrScanner.start(
                        { facingMode: 'environment' },
                        { fps: 12, qrbox: { width: 230, height: 230 }, aspectRatio: 1.333 },
                        (decodedText) => handleQrDecoded(decodedText, false),
                        () => {}
                    );
                    isQrRunning = true;
                    if (btn) btn.innerHTML = '<i class="fa-solid fa-stop"></i> 停止掃描';
                    document.getElementById('hqaQrZoomBtn').style.display = 'inline-flex';
                    document.getElementById('hqaQrTorchBtn').style.display = 'inline-flex';
                    if (st) st.textContent = '📷 鏡頭掃描中（支援 Big5 / UTF-8 / Base64 發票編碼），請對準發票左側 QR Code...';
                    // 同步啟動 jsQR 原始位元組雙引擎備援（Big5 傳統 POS 發票不亂碼）
                    if (typeof jsQR === 'function') {
                        if (qrJsQrTimer) clearInterval(qrJsQrTimer);
                        qrJsQrTimer = setInterval(() => {
                            if (!isQrRunning) return;
                            const hit = tryRescanVideoFrameForBig5('#hqaQrReader video');
                            if (hit) handleQrDecoded(hit, true);
                        }, 450);
                    }
                } catch (e) {
                    if (ph) ph.style.display = 'block';
                    if (st) st.textContent = '無法啟動鏡頭，建議直接改點「原生相機微距拍發票」。';
                }
            }

            async function stopQrCamera() {
                if (qrJsQrTimer) { clearInterval(qrJsQrTimer); qrJsQrTimer = null; }
                if (!isQrRunning || !qrScanner) return;
                try { await qrScanner.stop(); await qrScanner.clear(); } catch (e) {}
                isQrRunning = false;
                qrScanner = null;
                qrZoomed = false;
                qrTorchOn = false;
                const ph = document.getElementById('hqaQrPlaceholder');
                const btn = document.getElementById('hqaQrStartBtn');
                if (ph) ph.style.display = 'block';
                if (btn) btn.innerHTML = '<i class="fa-solid fa-camera"></i> 啟動鏡頭掃描';
                const zBtn = document.getElementById('hqaQrZoomBtn');
                const tBtn = document.getElementById('hqaQrTorchBtn');
                if (zBtn) zBtn.style.display = 'none';
                if (tBtn) tBtn.style.display = 'none';
            }

            async function toggleQrZoom() {
                if (!isQrRunning || !qrScanner) return;
                try {
                    qrZoomed = !qrZoomed;
                    await qrScanner.applyVideoConstraints({ advanced: [{ zoom: qrZoomed ? 2.0 : 1.0 }] });
                    const btn = document.getElementById('hqaQrZoomBtn');
                    if (btn) btn.textContent = qrZoomed ? '🔍 還原 1x' : '🔍 2x 放大';
                } catch (e) {}
            }

            async function toggleQrTorch() {
                if (!isQrRunning || !qrScanner) return;
                try {
                    qrTorchOn = !qrTorchOn;
                    await qrScanner.applyVideoConstraints({ advanced: [{ torch: qrTorchOn }] });
                } catch (e) {}
            }

            async function scanQrFromFile(inputEl) {
                const file = inputEl?.files?.[0];
                if (!file) return;
                const st = document.getElementById('hqaQrStatus');
                if (st) st.textContent = '🔍 正在以多層高對比引擎解析發票照片...';
                if (typeof jsQR !== 'function' && typeof window.ensureHubImportLibs === 'function') {
                    await window.ensureHubImportLibs(['jsqr']);
                }
                try {
                    const imgUrl = URL.createObjectURL(file);
                    const img = await new Promise((res, rej) => {
                        const im = new Image();
                        im.onload = () => res(im);
                        im.onerror = rej;
                        im.src = imgUrl;
                    });
                    let found = null;
                    if (typeof jsQR === 'function') {
                        const maxDims = [1200, 1800, 800];
                        const canvas = document.createElement('canvas');
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        for (const maxD of maxDims) {
                            const scale = Math.min(1, maxD / Math.max(img.width, img.height));
                            canvas.width = Math.round(img.width * scale);
                            canvas.height = Math.round(img.height * scale);
                            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                            const code = jsQR(imgData.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
                            if (code && (code.data || (code.binaryData && code.binaryData.length))) { found = decodeQrBytesToText(code); break; }
                            // High-contrast binarization pass
                            const d = imgData.data;
                            for (let i = 0; i < d.length; i += 4) {
                                const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                                const v = g > 135 ? 255 : 0;
                                d[i] = d[i + 1] = d[i + 2] = v;
                            }
                            const code2 = jsQR(d, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
                            if (code2 && (code2.data || (code2.binaryData && code2.binaryData.length))) { found = decodeQrBytesToText(code2); break; }
                        }
                    }
                    URL.revokeObjectURL(imgUrl);
                    if (found) {
                        handleQrDecoded(found, true);
                    } else if (st) {
                        st.textContent = '⚠️ 未能在照片中辨識出 QR Code，請拉近微距並保持光線均勻再試一次。';
                    }
                } catch (e) {
                    if (st) st.textContent = '照片解析失敗：' + e.message;
                } finally {
                    inputEl.value = '';
                }
            }

            // ===== Excel / CSV / PDF Bank Statement Import =====
            function normalizeDateStr(v) {
                if (!v) return todayStr();
                if (typeof v === 'number' && v > 25000 && v < 60000) {
                    const dt = new Date(Math.round((v - 25569) * 86400 * 1000));
                    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
                }
                const s = String(v).trim();
                const mRoc = s.match(/^(\d{3})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
                if (mRoc) return `${parseInt(mRoc[1], 10) + 1911}-${mRoc[2].padStart(2, '0')}-${mRoc[3].padStart(2, '0')}`;
                const mAd = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
                if (mAd) return `${mAd[1]}-${mAd[2].padStart(2, '0')}-${mAd[3].padStart(2, '0')}`;
                const mMd = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})$/);
                if (mMd) return `${new Date().getFullYear()}-${mMd[1].padStart(2, '0')}-${mMd[2].padStart(2, '0')}`;
                return todayStr();
            }

            function parseAmountNum(v) {
                if (typeof v === 'number') return Math.round(v);
                const s = String(v || '').replace(/[,\s\$NT元]/gi, '').replace(/\(([^)]+)\)/, '-$1');
                const n = parseFloat(s);
                return Number.isFinite(n) ? Math.round(n) : 0;
            }

            async function handleFileSelect(file) {
                if (!file) return;
                currentFileName = file.name;
                document.getElementById('hqaPdfPwdBox').style.display = 'none';
                const ext = file.name.split('.').pop().toLowerCase();
                if (ext === 'pdf') {
                    pendingPdfBuffer = await file.arrayBuffer();
                    await parsePdfBuffer(pendingPdfBuffer, '');
                    return;
                }
                if (typeof XLSX === 'undefined' && typeof window.ensureHubImportLibs === 'function') {
                    await window.ensureHubImportLibs(['xlsx']);
                }
                if (typeof XLSX === 'undefined') {
                    alert('Excel/CSV 解析引擎尚未載入完成，請確認網路連線後重試。');
                    return;
                }
                const buf = await file.arrayBuffer();
                const wb = XLSX.read(buf, { type: 'array' });
                const ws = wb.Sheets[wb.SheetNames[0]];
                const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }).filter(r => r.some(c => String(c).trim() !== ''));
                if (rows.length < 2) {
                    alert('檔案中找不到有效資料列。');
                    return;
                }
                // Find header row (first row with >= 2 non-empty cells)
                let hIdx = rows.findIndex(r => r.filter(c => String(c).trim() !== '').length >= 2);
                if (hIdx < 0) hIdx = 0;
                currentHeaders = rows[hIdx].map((c, i) => String(c || `欄位${i + 1}`).trim());
                currentRawRows = rows.slice(hIdx + 1);
                document.getElementById('hqaColMapControls').style.display = 'grid';
                setupColumnSelectors();
                populateBankTplSelect();
                document.getElementById('hqaFileNameLabel').textContent = `📄 ${file.name}（共 ${currentRawRows.length} 列）`;
                document.getElementById('hqaMappingBox').style.display = 'block';
                refreshFilePreview();
            }

            function setupColumnSelectors() {
                const opts = currentHeaders.map((h, i) => `<option value="${i}">${esc(h)}</option>`).join('');
                ['hqaMapDate', 'hqaMapItem', 'hqaMapAmt'].forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.innerHTML = opts;
                });
                const incEl = document.getElementById('hqaMapInc');
                if (incEl) incEl.innerHTML = `<option value="-1">（無）</option>` + opts;

                const pick = (re, fallback) => {
                    const idx = currentHeaders.findIndex(h => re.test(h));
                    return idx >= 0 ? idx : Math.min(fallback, currentHeaders.length - 1);
                };
                document.getElementById('hqaMapDate').value = pick(/日期|時間|date|消費日|交易日/i, 0);
                document.getElementById('hqaMapItem').value = pick(/摘要|說明|項目|商店|特店|備註|desc|merchant/i, 1);
                document.getElementById('hqaMapAmt').value = pick(/金額|支出|消費|扣款|台幣|amount|debit/i, 2);
                const incIdx = currentHeaders.findIndex(h => /存入|收入|貸方|credit/i.test(h));
                document.getElementById('hqaMapInc').value = incIdx >= 0 ? incIdx : -1;
            }

            function refreshFilePreview() {
                const dCol = parseInt(document.getElementById('hqaMapDate').value, 10);
                const iCol = parseInt(document.getElementById('hqaMapItem').value, 10);
                const aCol = parseInt(document.getElementById('hqaMapAmt').value, 10);
                const incCol = parseInt(document.getElementById('hqaMapInc').value, 10);
                const mem = loadMem();
                currentParsedRows = [];
                currentRawRows.forEach(r => {
                    const rawItem = String(r[iCol] || '').trim();
                    let amt = parseAmountNum(r[aCol]);
                    if (amt === 0 && incCol >= 0) amt = parseAmountNum(r[incCol]);
                    if (!rawItem || amt === 0) return;
                    const memHit = mem[rawItem] || null;
                    currentParsedRows.push({
                        checked: true,
                        date: normalizeDateStr(r[dCol]),
                        item: memHit?.rename || rawItem,
                        rawKey: rawItem,
                        amount: Math.abs(amt),
                        category: memHit?.category || guessCategory(rawItem),
                        payment: memHit?.payment || ''
                    });
                });
                renderPreviewTable();
            }

            async function parsePdfBuffer(buf, password) {
                if (typeof pdfjsLib === 'undefined' && typeof window.ensureHubImportLibs === 'function') {
                    await window.ensureHubImportLibs(['pdfjs']);
                }
                if (typeof pdfjsLib === 'undefined') {
                    alert('PDF 解析引擎尚未載入完成，請確認網路連線後重試。');
                    return;
                }
                pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                try {
                    const pdf = await pdfjsLib.getDocument({ data: buf.slice(0), password: password || undefined }).promise;
                    document.getElementById('hqaPdfPwdBox').style.display = 'none';
                    const lines = [];
                    for (let p = 1; p <= pdf.numPages; p++) {
                        const page = await pdf.getPage(p);
                        const content = await page.getTextContent();
                        const byY = new Map();
                        content.items.forEach(it => {
                            const y = Math.round(it.transform[5] / 3) * 3;
                            if (!byY.has(y)) byY.set(y, []);
                            byY.get(y).push({ x: it.transform[4], str: it.str });
                        });
                        [...byY.entries()].sort((a, b) => b[0] - a[0]).forEach(([, arr]) => {
                            arr.sort((a, b) => a.x - b.x);
                            const line = arr.map(a => a.str).join(' ').replace(/\s+/g, ' ').trim();
                            if (line) lines.push(line);
                        });
                    }
                    const mem = loadMem();
                    currentParsedRows = [];
                    const lineRe = /(\d{2,4}[\/\-]\d{1,2}[\/\-]\d{1,2}|\d{1,2}[\/\-]\d{1,2})\s+(.+?)\s+(-?[\d,]{2,}(?:\.\d{1,2})?)$/;
                    lines.forEach(ln => {
                        if (/小計|合計|總計|本期應繳|最低應繳|前期餘額|結餘/.test(ln)) return;
                        const m = ln.match(lineRe);
                        if (!m) return;
                        const amt = Math.abs(parseAmountNum(m[3]));
                        const rawItem = m[2].replace(/\d{2,4}[\/\-]\d{1,2}[\/\-]\d{1,2}/g, '').trim();
                        if (!rawItem || amt <= 0) return;
                        const memHit = mem[rawItem] || null;
                        currentParsedRows.push({
                            checked: true,
                            date: normalizeDateStr(m[1]),
                            item: memHit?.rename || rawItem,
                            rawKey: rawItem,
                            amount: amt,
                            category: memHit?.category || guessCategory(rawItem),
                            payment: memHit?.payment || ''
                        });
                    });
                    document.getElementById('hqaColMapControls').style.display = 'none';
                    document.getElementById('hqaFileNameLabel').textContent = `📕 PDF 帳單：${currentFileName}（擷取 ${currentParsedRows.length} 筆）`;
                    document.getElementById('hqaMappingBox').style.display = 'block';
                    renderPreviewTable();
                } catch (err) {
                    if (err && (err.name === 'PasswordException' || /password/i.test(err.message || ''))) {
                        document.getElementById('hqaPdfPwdBox').style.display = 'block';
                        setTimeout(() => document.getElementById('hqaPdfPwdInput')?.focus(), 60);
                    } else {
                        alert('PDF 讀取失敗：' + (err?.message || err));
                    }
                }
            }

            async function unlockPdf() {
                const pwd = document.getElementById('hqaPdfPwdInput')?.value || '';
                if (!pendingPdfBuffer) return;
                await parsePdfBuffer(pendingPdfBuffer, pwd);
            }

            function renderPreviewTable() {
                const tbody = document.getElementById('hqaPreviewTbody');
                if (!tbody) return;
                if (currentParsedRows.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#6b7280; padding:14px;">未解析出有效明細，請調整上方欄位對應。</td></tr>';
                    return;
                }
                tbody.innerHTML = currentParsedRows.map((r, i) => `
                    <tr>
                        <td><input type="checkbox" ${r.checked ? 'checked' : ''} onchange="HubSmartImport.togglePreviewRow(${i}, this.checked)"></td>
                        <td style="font-family:monospace;">${esc(r.date)}</td>
                        <td>${esc(r.item)}</td>
                        <td style="font-family:monospace; font-weight:700; color:#b8334a;">$${r.amount.toLocaleString()}</td>
                    </tr>
                `).join('');
            }

            function togglePreviewRow(i, checked) {
                if (currentParsedRows[i]) currentParsedRows[i].checked = !!checked;
            }

            function toggleAllPreviewRows(checked) {
                currentParsedRows.forEach(r => { r.checked = !!checked; });
                renderPreviewTable();
            }

            function addSelectedFileRowsToQueue() {
                const picked = currentParsedRows.filter(r => r.checked);
                if (picked.length === 0) { alert('請至少勾選一筆明細'); return; }
                picked.forEach(r => queue.push({ ...r }));
                renderQueue();
                document.getElementById('hqaQueueSection')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }

            function populateBankTplSelect() {
                const sel = document.getElementById('hqaBankTplSelect');
                if (!sel) return;
                const tpls = loadTpls();
                sel.innerHTML = '<option value="">套用已存銀行範本...</option>' +
                    Object.keys(tpls).map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
            }

            function saveCurrentBankTemplate() {
                const name = (document.getElementById('hqaSaveTplName')?.value || '').trim();
                if (!name) { alert('請先輸入範本名稱（例如：國泰世華卡）'); return; }
                const tpls = loadTpls();
                tpls[name] = {
                    dateCol: parseInt(document.getElementById('hqaMapDate').value, 10),
                    itemCol: parseInt(document.getElementById('hqaMapItem').value, 10),
                    amtCol: parseInt(document.getElementById('hqaMapAmt').value, 10),
                    incCol: parseInt(document.getElementById('hqaMapInc').value, 10)
                };
                saveTpls(tpls);
                populateBankTplSelect();
                document.getElementById('hqaSaveTplName').value = '';
                alert(`✅ 已儲存銀行範本「${name}」（與 SYS_04 共用）`);
            }

            function applyBankTemplate(name) {
                if (!name) return;
                const tpl = loadTpls()[name];
                if (!tpl) return;
                if (tpl.dateCol >= 0) document.getElementById('hqaMapDate').value = tpl.dateCol;
                if (tpl.itemCol >= 0) document.getElementById('hqaMapItem').value = tpl.itemCol;
                if (tpl.amtCol >= 0) document.getElementById('hqaMapAmt').value = tpl.amtCol;
                if (tpl.incCol !== undefined) document.getElementById('hqaMapInc').value = tpl.incCol;
                refreshFilePreview();
            }

            // ===== Shared Pending Queue =====
            function getCategoryOptionsHtml(selected) {
                const src = document.getElementById('hubQuickCategory');
                if (!src) return '<option value="其他">其他</option>';
                return [...src.options].map(o => `<option value="${esc(o.value)}" ${o.value === selected ? 'selected' : ''}>${esc(o.textContent)}</option>`).join('');
            }

            function getPaymentOptionsHtml(selected) {
                const src = document.getElementById('hubQuickPaymentMethod');
                if (!src) return '<option value="cash">現金</option>';
                return [...src.options].map(o => `<option value="${esc(o.value)}" ${o.value === selected ? 'selected' : ''}>${esc(o.textContent)}</option>`).join('');
            }

            function getSysCatOptionsHtml(selectedVal) {
                const sel = document.getElementById('hubQuickSystemCat');
                if (!sel || !sel.options.length) {
                    return '<option value="6">🔴 信用卡日常</option><option value="7">💵 提款轉帳現金</option>';
                }
                const targetStr = String(selectedVal);
                return Array.from(sel.options).map(o => `<option value="${esc(o.value)}" ${String(o.value) === targetStr ? 'selected' : ''}>${esc(o.textContent)}</option>`).join('');
            }

            function inferDefaultSysCatForPayment(payVal) {
                const sel = document.getElementById('hubQuickSystemCat');
                const opts = sel ? Array.from(sel.options) : [];
                if (String(payVal || '').startsWith('card:')) {
                    const ccOpt = opts.find(o => o.textContent.includes('信用卡'));
                    return ccOpt ? Number(ccOpt.value) : 6;
                }
                const cashOpt = opts.find(o => o.textContent.includes('提款') || o.textContent.includes('現金'));
                return cashOpt ? Number(cashOpt.value) : 7;
            }

            function ensureSys04Cache() {
                if (cachedSys04Data) return;
                if (typeof HubCashflow !== 'undefined' && typeof HubCashflow.loadSys04Data === 'function') {
                    HubCashflow.loadSys04Data().then(d => {
                        cachedSys04Data = d;
                        let changed = false;
                        queue.forEach(q => {
                            if (q.billingAuto !== false && typeof HubCashflow.computeBillingYm === 'function') {
                                const ym = HubCashflow.computeBillingYm(d, q.date || todayStr(), q.payment || '');
                                if (ym && ym !== q.billingMonth) { q.billingMonth = ym; changed = true; }
                            }
                        });
                        if (changed) renderQueue();
                    }).catch(() => {});
                }
            }

            function calcQueueBillingYm(dateStr, payVal) {
                const d = dateStr || todayStr();
                if (cachedSys04Data && typeof HubCashflow !== 'undefined' && typeof HubCashflow.computeBillingYm === 'function') {
                    return HubCashflow.computeBillingYm(cachedSys04Data, d, payVal || '') || d.slice(0, 7);
                }
                return d.slice(0, 7);
            }

            function renderQueue() {
                const sec = document.getElementById('hqaQueueSection');
                const cnt = document.getElementById('hqaQueueCount');
                const list = document.getElementById('hqaQueueList');
                const batchWrap = document.getElementById('hqaBatchBarWrap');
                if (!sec || !list) return;
                if (queue.length === 0) {
                    sec.style.display = 'none';
                    if (batchWrap) batchWrap.innerHTML = '';
                    return;
                }
                ensureSys04Cache();
                sec.style.display = 'block';
                if (cnt) cnt.textContent = String(queue.length);
                const defPay = document.getElementById('hubQuickPaymentMethod')?.value || '';
                const defCat = document.getElementById('hubQuickCategory')?.value || '';
                const defSysCatRaw = parseInt(document.getElementById('hubQuickSystemCat')?.value, 10);

                if (batchWrap) {
                    if (queue.length >= 2) {
                        const batchSysDefault = Number.isFinite(defSysCatRaw) ? defSysCatRaw : inferDefaultSysCatForPayment(defPay);
                        batchWrap.innerHTML = `
                            <div class="hqa-batch-bar">
                                <div class="hqa-batch-title"><i class="fa-solid fa-wand-magic-sparkles"></i> 批次統一套用至全部 ${queue.length} 筆待入帳明細</div>
                                <div class="hqa-batch-controls">
                                    <select id="hqaBatchSysCat" aria-label="批次套用系統帳務項目">
                                        <option value="">— 系統帳務項目（不變更）—</option>
                                        ${getSysCatOptionsHtml('__NONE__')}
                                    </select>
                                    <select id="hqaBatchPayment" aria-label="批次套用支付方式">
                                        <option value="">— 支付方式（不變更）—</option>
                                        ${getPaymentOptionsHtml('__NONE__')}
                                    </select>
                                    <button type="button" class="hqa-btn hqa-btn-primary" style="min-height:40px; padding:6px 12px; font-size:13px;" onclick="HubSmartImport.applyBatchToQueue()">套用全部</button>
                                </div>
                            </div>`;
                    } else {
                        batchWrap.innerHTML = '';
                    }
                }

                list.innerHTML = queue.map((q, i) => {
                    const useCat = q.category || defCat;
                    const usePay = q.payment || defPay;
                    const useDate = q.date || todayStr();
                    if (!Number.isFinite(Number(q.sysCatIdx))) {
                        q.sysCatIdx = Number.isFinite(defSysCatRaw) ? defSysCatRaw : inferDefaultSysCatForPayment(usePay);
                    }
                    if (!q.billingMonth) {
                        q.billingMonth = calcQueueBillingYm(useDate, usePay);
                        q.billingAuto = true;
                    }
                    q.category = useCat;
                    q.payment = usePay;
                    q.date = useDate;
                    const srcLabel = q._invNo ? `📷 發票 ${esc(q._invNo)}` : (q._sourceLabel || '✨ 智慧匯入');
                    const billHint = String(usePay).startsWith('card:')
                        ? (q.billingAuto !== false ? '<span class="hqa-q-hint-auto">✓ 結帳日自動</span>' : '<span class="hqa-q-hint-manual">✎ 手動指定</span>')
                        : '';
                    return `
                    <div class="hqa-q-card">
                        <div class="hqa-q-head">
                            <div class="hqa-q-badge-group">
                                <span class="hqa-q-index">#${i + 1} 待入帳明細</span>
                                <span class="hqa-q-src">${srcLabel}</span>
                            </div>
                            <button type="button" class="hqa-q-del" onclick="HubSmartImport.removeQueueItem(${i})" title="移除此筆">✕ 移除</button>
                        </div>
                        <div class="hqa-q-grid">
                            <div class="hqa-q-field">
                                <label>系統帳務項目</label>
                                <select onchange="HubSmartImport.updateQueueItem(${i}, 'sysCatIdx', this.value)">${getSysCatOptionsHtml(q.sysCatIdx)}</select>
                            </div>
                            <div class="hqa-q-field">
                                <label>消費 / 發生日期</label>
                                <input type="date" value="${esc(useDate)}" onchange="HubSmartImport.updateQueueItem(${i}, 'date', this.value)">
                            </div>
                            <div class="hqa-q-field">
                                <label>支付方式（現金／銀行／信用卡）</label>
                                <select onchange="HubSmartImport.updateQueueItem(${i}, 'payment', this.value)">${getPaymentOptionsHtml(usePay)}</select>
                            </div>
                            <div class="hqa-q-field">
                                <label><span>歸屬入帳帳期</span>${billHint}</label>
                                <input type="month" value="${esc(q.billingMonth)}" onchange="HubSmartImport.updateQueueItem(${i}, 'billingMonth', this.value)">
                            </div>
                            <div class="hqa-q-field">
                                <label>消費 / 收支分類</label>
                                <select onchange="HubSmartImport.updateQueueItem(${i}, 'category', this.value)">${getCategoryOptionsHtml(useCat)}</select>
                            </div>
                            <div class="hqa-q-field">
                                <label>金額（新台幣）</label>
                                <input type="number" class="hqa-q-amt" value="${q.amount}" oninput="HubSmartImport.updateQueueItem(${i}, 'amount', this.value)" inputmode="numeric" placeholder="請輸入金額">
                            </div>
                            <div class="hqa-q-field is-full">
                                <label>項目說明</label>
                                <input type="text" class="hqa-q-item" value="${esc(q.item)}" oninput="HubSmartImport.updateQueueItem(${i}, 'item', this.value)" placeholder="例如：午餐便當、全聯採買、加油...">
                            </div>
                        </div>
                    </div>`;
                }).join('');
            }

            function applyBatchToQueue() {
                const sysVal = document.getElementById('hqaBatchSysCat')?.value;
                const payVal = document.getElementById('hqaBatchPayment')?.value;
                if (!sysVal && !payVal) return;
                queue.forEach(q => {
                    if (payVal) {
                        q.payment = payVal;
                        q.billingMonth = calcQueueBillingYm(q.date, payVal);
                        q.billingAuto = true;
                        if (!sysVal) {
                            const cur = Number(q.sysCatIdx);
                            if (cur === 6 || cur === 7) q.sysCatIdx = inferDefaultSysCatForPayment(payVal);
                        }
                    }
                    if (sysVal !== '' && sysVal != null) {
                        q.sysCatIdx = parseInt(sysVal, 10);
                    }
                });
                renderQueue();
            }

            function updateQueueItem(idx, field, val) {
                const q = queue[idx];
                if (!q) return;
                if (field === 'amount') {
                    q.amount = parseFloat(val) || 0;
                    return;
                }
                if (field === 'sysCatIdx') {
                    q.sysCatIdx = parseInt(val, 10);
                    return;
                }
                if (field === 'billingMonth') {
                    q.billingMonth = val;
                    q.billingAuto = false;
                    renderQueue();
                    return;
                }
                q[field] = val;
                if (field === 'payment') {
                    q.billingMonth = calcQueueBillingYm(q.date, val);
                    q.billingAuto = true;
                    const cur = Number(q.sysCatIdx);
                    if (cur === 6 || cur === 7) {
                        q.sysCatIdx = inferDefaultSysCatForPayment(val);
                    }
                    renderQueue();
                    return;
                }
                if (field === 'date') {
                    if (q.billingAuto !== false) {
                        q.billingMonth = calcQueueBillingYm(val, q.payment);
                    }
                    renderQueue();
                }
            }

            function removeQueueItem(idx) {
                queue.splice(idx, 1);
                renderQueue();
            }

            function clearQueue() {
                queue = [];
                renderQueue();
            }

            async function commitQueue() {
                if (queue.length === 0) return;
                const data = await HubCashflow.loadSys04Data();
                cachedSys04Data = data;
                if (!data.detailsData) data.detailsData = {};
                const fallbackSysCat = parseInt(document.getElementById('hubQuickSystemCat')?.value, 10);
                const mem = loadMem();
                let savedCount = 0;
                const lockedMonths = [];

                for (const q of queue) {
                    const amt = Math.round(Number(q.amount) || 0);
                    if (!q.item || amt === 0) continue;
                    const dateStr = q.date || todayStr();
                    const payVal = q.payment || 'cash';
                    let payType = 'cash', cardName = '', bankName = '';
                    if (payVal.startsWith('card:')) { payType = 'credit'; cardName = payVal.slice(5); }
                    else if (payVal.startsWith('bank:')) { payType = 'bank'; bankName = payVal.slice(5); }
                    const catIdx = Number.isFinite(Number(q.sysCatIdx))
                        ? Number(q.sysCatIdx)
                        : (Number.isFinite(fallbackSysCat) ? fallbackSysCat : inferDefaultSysCatForPayment(payVal));
                    const billingYm = q.billingMonth || (typeof HubCashflow.computeBillingYm === 'function'
                        ? HubCashflow.computeBillingYm(data, dateStr, payVal)
                        : dateStr.slice(0, 7));
                    const coord = HubCashflow.billingYmToCoord(data, billingYm);
                    if (!coord) continue;
                    if (HubCashflow.isMonthLocked(data, coord.yIdx, coord.mIdx)) {
                        lockedMonths.push(billingYm);
                        continue;
                    }
                    const key = `Y${coord.yIdx}_M${coord.mIdx}_Cat${catIdx}`;
                    if (!Array.isArray(data.detailsData[key])) data.detailsData[key] = [];
                    data.detailsData[key].push({
                        date: dateStr,
                        item: q.item.trim(),
                        amount: amt,
                        category: q.category || '其他',
                        paymentType: payType,
                        cardName,
                        bankName,
                        billingMonth: billingYm
                    });
                    if (q.rawKey && (q.item !== q.rawKey || q.category)) {
                        mem[q.rawKey] = { rename: q.item.trim(), category: q.category || '', payment: payVal };
                    }
                    savedCount++;
                }

                if (savedCount > 0) {
                    const _hasInc = queue.some(it => Number(it.sysCat) === 0 || Number(it.sysCat) === 1 || String(it.sysCatName || '').includes('收入'));
                    saveMem(mem);
                    await HubCashflow.persistSys04Data(data);
                    if (window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx(_hasInc ? 'rpg_levelup' : 'coin');
                    queue = [];
                    renderQueue();
                    const preview = document.getElementById('hubQuickPreview');
                    if (preview) preview.textContent = `✅ 已成功批次寫入 ${savedCount} 筆明細至 SYS_04 並即時刷新首頁健康快報！`;
                    if (lockedMonths.length > 0) {
                        alert(`已寫入 ${savedCount} 筆；另有 ${lockedMonths.length} 筆因所屬帳期（${[...new Set(lockedMonths)].join(', ')}）已結帳鎖定而略過。`);
                    }
                } else if (lockedMonths.length > 0) {
                    alert(`所選帳期（${[...new Set(lockedMonths)].join(', ')}）已結帳鎖定，無法寫入。`);
                }
            }

            // ===== Memory & Templates Tab =====
            function renderMemoryTab() {
                const mem = loadMem();
                const memEntries = Object.entries(mem);
                const mc = document.getElementById('hqaMemCount');
                const ml = document.getElementById('hqaMemList');
                if (mc) mc.textContent = `${memEntries.length} 筆`;
                if (ml) {
                    ml.innerHTML = memEntries.length === 0
                        ? '<div style="font-size:12px; color:#6b7280; padding:6px 0;">尚無商家記憶，批次寫入後會自動記住您的改名與分類習慣。</div>'
                        : memEntries.map(([k, v]) => `
                            <div class="hqa-mem-row">
                                <span><strong>${esc(k)}</strong> ➔ ${esc(v.rename || k)} <small style="color:#6b7280;">(${esc(v.category || '未分類')})</small></span>
                                <button type="button" class="hqa-btn hqa-btn-danger" style="min-height:28px; padding:2px 8px; font-size:11px;" onclick="HubSmartImport.deleteMem('${esc(k)}')">刪除</button>
                            </div>`).join('');
                }
                const tpls = loadTpls();
                const tplEntries = Object.entries(tpls);
                const tc = document.getElementById('hqaTplCount');
                const tl = document.getElementById('hqaTplList');
                if (tc) tc.textContent = `${tplEntries.length} 個`;
                if (tl) {
                    tl.innerHTML = tplEntries.length === 0
                        ? '<div style="font-size:12px; color:#6b7280; padding:6px 0;">尚無已存銀行對帳單範本。</div>'
                        : tplEntries.map(([k]) => `
                            <div class="hqa-mem-row">
                                <span><strong>${esc(k)}</strong></span>
                                <button type="button" class="hqa-btn hqa-btn-danger" style="min-height:28px; padding:2px 8px; font-size:11px;" onclick="HubSmartImport.deleteTpl('${esc(k)}')">刪除</button>
                            </div>`).join('');
                }
            }

            function deleteMem(k) {
                const m = loadMem();
                delete m[k];
                saveMem(m);
                renderMemoryTab();
            }

            function deleteTpl(k) {
                const t = loadTpls();
                delete t[k];
                saveTpls(t);
                renderMemoryTab();
                populateBankTplSelect();
            }

            // Drag & drop binding
            document.addEventListener('DOMContentLoaded', () => {
                const dz = document.getElementById('hqaDropzone');
                if (dz) {
                    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
                    dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
                    dz.addEventListener('drop', (e) => {
                        e.preventDefault();
                        dz.classList.remove('is-dragover');
                        const f = e.dataTransfer?.files?.[0];
                        if (f) handleFileSelect(f);
                    });
                }
            });

            return {
                switchTab, onModalClose,
                toggleVoice, clearVoiceInput, parseVoiceText,
                toggleQrCamera, toggleQrZoom, toggleQrTorch, scanQrFromFile,
                handleFileSelect, refreshFilePreview, unlockPdf,
                togglePreviewRow, toggleAllPreviewRows, addSelectedFileRowsToQueue,
                saveCurrentBankTemplate, applyBankTemplate,
                applyBatchToQueue, updateQueueItem, removeQueueItem, clearQueue, commitQueue,
                deleteMem, deleteTpl
            };
        })();
;

/* --- Extension Block #8 --- */
(function() {
    'use strict';
    if (window.__FS_DRAGGABLE_MODALS_INIT__) return;
    window.__FS_DRAGGABLE_MODALS_INIT__ = true;

    const STORAGE_KEY = "INDEX_MODAL_POSITIONS_V1";
    const MODAL_SELECTORS = ["#themeSettingsModal", "#heroTypoModal", "#audioSettingsModal", "#storageDiagModal", "#profileModalBackdrop", "#editProfileModal", "#verifyPasswordModal", "#deleteProfileModal", "#fileDecryptModal", "#setupPasswordModal", "#mandatoryBackupLockModal", "#safeExitModal", "#assignAdminModal", "#transferAdminModal", "#systemMessageModal", "#sharedGasProxyModal", "#hubQuickAddModal", "#hubGlobalSearchModal", "#hubEditDetailModal"];
    const COMBINED_SELECTOR = MODAL_SELECTORS.join(", ");
    const INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, option, label, [contenteditable="true"], [role="button"], .close-btn, .modal-close-btn';

    let lastDragEndTime = 0;
    const boundBackdrops = new WeakSet();
    const visibleState = new WeakMap();
    const activeDialogs = new Map(); // backdrop -> { dialog, key }

    function loadPositions() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    }

    function savePosition(key, x, y) {
        try {
            const pos = loadPositions();
            pos[key] = { x: Math.round(x), y: Math.round(y) };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(pos));
        } catch (e) {}
    }

    function clearPosition(key) {
        try {
            const pos = loadPositions();
            if (Object.prototype.hasOwnProperty.call(pos, key)) {
                delete pos[key];
                localStorage.setItem(STORAGE_KEY, JSON.stringify(pos));
            }
        } catch (e) {}
    }

    function getModalKey(backdrop) {
        if (backdrop.id) return backdrop.id;
        const heading = backdrop.querySelector('h1, h2, h3, h4, .modal-title');
        if (heading && heading.textContent) {
            const clean = heading.textContent.trim().slice(0, 28);
            if (clean) return 'title_' + clean;
        }
        const all = Array.from(document.querySelectorAll(COMBINED_SELECTOR));
        const idx = all.indexOf(backdrop);
        return 'modal_idx_' + (idx >= 0 ? idx : 0);
    }

    function isBackdropVisible(backdrop) {
        if (!backdrop || !backdrop.isConnected) return false;
        const style = window.getComputedStyle(backdrop);
        if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
            return false;
        }
        const rect = backdrop.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    function findDragHandle(dialog) {
        if (!dialog) return null;
        const explicit = dialog.querySelector('.modal-header, .hub-cash-header, .formula-modal-header, .app-modal-header, [data-drag-handle]');
        if (explicit) return explicit;
        const first = dialog.firstElementChild;
        if (first && first.tagName) {
            const tag = first.tagName.toUpperCase();
            if (/^H[1-6]$/.test(tag) || tag === 'HEADER') return first;
            if (tag === 'DIV' && !first.matches('form, table, ul, ol') && !first.querySelector('input, textarea, select')) {
                return first;
            }
        }
        return dialog;
    }

    function clampOffset(dialog, targetX, targetY) {
        const curX = parseFloat(dialog.dataset.fsDragX || '0') || 0;
        const curY = parseFloat(dialog.dataset.fsDragY || '0') || 0;
        const rect = dialog.getBoundingClientRect();
        if (!rect.width || !rect.height) return { x: targetX, y: targetY };

        // Base (untranslated) bounding box
        const baseLeft = rect.left - curX;
        const baseTop = rect.top - curY;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const keepVisibleX = Math.min(80, rect.width * 0.5);
        const keepTopMin = 8;
        const keepBottomMargin = 48;

        const minX = keepVisibleX - rect.width - baseLeft;
        const maxX = vw - keepVisibleX - baseLeft;
        const minY = keepTopMin - baseTop;
        const maxY = Math.max(minY, vh - keepBottomMargin - baseTop);

        return {
            x: Math.min(Math.max(targetX, minX), maxX),
            y: Math.min(Math.max(targetY, minY), maxY)
        };
    }

    function applyOffset(dialog, x, y, shouldClamp) {
        let finalX = x;
        let finalY = y;
        if (shouldClamp) {
            const clamped = clampOffset(dialog, x, y);
            finalX = clamped.x;
            finalY = clamped.y;
        }
        dialog.dataset.fsDragX = String(finalX);
        dialog.dataset.fsDragY = String(finalY);
        dialog.style.transform = 'translate3d(' + Math.round(finalX) + 'px, ' + Math.round(finalY) + 'px, 0)';
        return { x: finalX, y: finalY };
    }

    function restoreModalPosition(backdrop) {
        const info = activeDialogs.get(backdrop);
        if (!info || !info.dialog) return;
        const key = getModalKey(backdrop);
        info.key = key;
        const saved = loadPositions()[key];
        if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
            requestAnimationFrame(function() {
                if (!isBackdropVisible(backdrop)) return;
                applyOffset(info.dialog, saved.x, saved.y, true);
            });
        } else {
            applyOffset(info.dialog, 0, 0, false);
        }
    }

    function bindModal(backdrop) {
        if (!backdrop || boundBackdrops.has(backdrop)) return;
        const dialog = backdrop.firstElementChild;
        if (!dialog || !(dialog instanceof HTMLElement)) return;

        boundBackdrops.add(backdrop);
        backdrop.setAttribute('data-fs-modal-backdrop', '1');
        dialog.setAttribute('data-fs-modal-dialog', '1');

        const handle = findDragHandle(dialog);
        if (!handle) return;
        handle.setAttribute('data-fs-drag-handle', '1');
        if (!handle.getAttribute('title')) {
            handle.setAttribute('title', '按住拖曳移動視窗，雙擊可回到畫面正中央');
        }

        const key = getModalKey(backdrop);
        activeDialogs.set(backdrop, { dialog: dialog, key: key });

        let dragging = false;
        let moved = false;
        let pointerId = null;
        let startPointerX = 0;
        let startPointerY = 0;
        let startOffsetX = 0;
        let startOffsetY = 0;

        handle.addEventListener('pointerdown', function(e) {
            if (e.button !== undefined && e.button !== 0) return;
            if (e.target && e.target.closest && e.target.closest(INTERACTIVE_SELECTOR)) {
                // Allow dragging if interactive element is the handle itself? No, ignore interactive controls
                if (e.target.closest(INTERACTIVE_SELECTOR) !== handle) return;
            }
            dragging = true;
            moved = false;
            pointerId = e.pointerId;
            startPointerX = e.clientX;
            startPointerY = e.clientY;
            startOffsetX = parseFloat(dialog.dataset.fsDragX || '0') || 0;
            startOffsetY = parseFloat(dialog.dataset.fsDragY || '0') || 0;
            handle.classList.add('fs-is-dragging');
            dialog.classList.add('fs-is-dragging');
            try {
                if (handle.setPointerCapture) handle.setPointerCapture(pointerId);
            } catch (err) {}
        });

        handle.addEventListener('pointermove', function(e) {
            if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
            const dx = e.clientX - startPointerX;
            const dy = e.clientY - startPointerY;
            if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
                moved = true;
            }
            if (moved) {
                e.preventDefault();
                applyOffset(dialog, startOffsetX + dx, startOffsetY + dy, true);
            }
        });

        function finishDrag(e) {
            if (!dragging) return;
            dragging = false;
            handle.classList.remove('fs-is-dragging');
            dialog.classList.remove('fs-is-dragging');
            try {
                if (pointerId !== null && handle.releasePointerCapture) {
                    handle.releasePointerCapture(pointerId);
                }
            } catch (err) {}
            pointerId = null;
            if (moved) {
                lastDragEndTime = Date.now();
                const currentKey = getModalKey(backdrop);
                const finalX = parseFloat(dialog.dataset.fsDragX || '0') || 0;
                const finalY = parseFloat(dialog.dataset.fsDragY || '0') || 0;
                savePosition(currentKey, finalX, finalY);
            }
            moved = false;
        }

        handle.addEventListener('pointerup', finishDrag);
        handle.addEventListener('pointercancel', finishDrag);

        handle.addEventListener('dblclick', function(e) {
            if (e.target && e.target.closest && e.target.closest(INTERACTIVE_SELECTOR)) {
                if (e.target.closest(INTERACTIVE_SELECTOR) !== handle) return;
            }
            applyOffset(dialog, 0, 0, false);
            clearPosition(getModalKey(backdrop));
        });

        const nowVis = isBackdropVisible(backdrop);
        visibleState.set(backdrop, nowVis);
        if (nowVis) {
            restoreModalPosition(backdrop);
        }
    }

    function scanModals() {
        const nodes = document.querySelectorAll(COMBINED_SELECTOR);
        for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            bindModal(el);
            const wasVis = !!visibleState.get(el);
            const nowVis = isBackdropVisible(el);
            if (nowVis !== wasVis) {
                visibleState.set(el, nowVis);
                if (nowVis) {
                    restoreModalPosition(el);
                }
            }
        }
    }

    // Capture-phase guard: prevent accidental backdrop close right after drag release
    document.addEventListener('click', function(e) {
        if (Date.now() - lastDragEndTime < 260) {
            e.stopPropagation();
            e.preventDefault();
        }
    }, true);

    window.addEventListener('resize', function() {
        activeDialogs.forEach(function(info, backdrop) {
            if (isBackdropVisible(backdrop) && info.dialog) {
                const curX = parseFloat(info.dialog.dataset.fsDragX || '0') || 0;
                const curY = parseFloat(info.dialog.dataset.fsDragY || '0') || 0;
                if (curX !== 0 || curY !== 0) {
                    applyOffset(info.dialog, curX, curY, true);
                }
            }
        });
    });

    let scanRafId = null;
    const observedModalEls = new WeakSet();
    let modalAttrObserver = null;

    function scheduleScanModals() {
        if (scanRafId !== null) return;
        scanRafId = requestAnimationFrame(function() {
            scanRafId = null;
            scanModals();
            attachModalObservers();
        });
    }

    function attachModalObservers() {
        if (!modalAttrObserver) return;
        const nodes = document.querySelectorAll(COMBINED_SELECTOR);
        for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            if (!observedModalEls.has(el)) {
                observedModalEls.add(el);
                modalAttrObserver.observe(el, {
                    attributes: true,
                    attributeFilter: ['style', 'class']
                });
            }
        }
    }

    function start() {
        scanModals();
        if (document.body) {
            modalAttrObserver = new MutationObserver(function() {
                scheduleScanModals();
            });
            attachModalObservers();
            const bodyObserver = new MutationObserver(function(mutations) {
                for (let i = 0; i < mutations.length; i++) {
                    if (mutations[i].addedNodes && mutations[i].addedNodes.length > 0) {
                        scheduleScanModals();
                        break;
                    }
                }
            });
            bodyObserver.observe(document.body, {
                subtree: false,
                childList: true
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
;

/* --- Extension Block #9 --- */
(function() {
    'use strict';
    if (window.HeroTickerEngine) return;

    function getStayMs() {
        const s = (typeof themeSettings === 'object' && themeSettings) ? Number(themeSettings.heroTickerStaySec) : 6.5;
        return ([3, 5, 6.5, 8].includes(s) ? s : 6.5) * 1000;
    }
    function isItemEnabled(key) {
        const map = (typeof themeSettings === 'object' && themeSettings && themeSettings.heroTickerItems) ? themeSettings.heroTickerItems : null;
        return !map || map[key] !== false;
    }
    function maskText(s) {
        return (typeof window.HeroTickerMaskMoney === 'function') ? window.HeroTickerMaskMoney(s) : s;
    }
    const CHAR_IN_STEP = 58;       // 逐字浮現：由左而右每字 58ms（更從容柔和）
    const CHAR_OUT_STEP = 40;      // 逐字收合：由右而左每字 40ms
    const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
    const VALID_TINTS = ['smoke', 'amber', 'sage', 'indigo'];
    const VALID_ANIMS = ['type', 'flip', 'glide', 'cube', 'depth'];

    let events = [];
    let prevAmtMap = {};
    let curIdx = 0;
    let stayTimer = null;
    let retractTimer = null;
    let isTransitioning = false;
    let hovered = false;
    let drawerOpen = false;
    let heroActive = !document.body.classList.contains('view-modules-active');
    let activeFilter = 'all';
    let curTint = 'smoke';
    let curAnim = 'type';

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function splitChars(str) {
        return Array.from(String(str == null ? '' : str));
    }

    function updateTodayLabel() {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        const w = WEEKDAYS[now.getDay()];
        const fullEl = document.getElementById('heroTickerTodayFull');
        const shortEl = document.getElementById('heroTickerTodayShort');
        if (fullEl) fullEl.textContent = `${y}/${m}/${d} (${w})`;
        if (shortEl) shortEl.textContent = `${m}/${d}(${w})`;
        return `${y}/${m}/${d}`;
    }

    function parseNextDueFromDay(dayOfMonth, addDays) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const y = today.getFullYear();
        const m = today.getMonth();
        const tryMonth = (yr, mo) => {
            const maxD = new Date(yr, mo + 1, 0).getDate();
            const d = Math.min(Math.max(1, dayOfMonth), maxD);
            const dt = new Date(yr, mo, d);
            if (addDays) dt.setDate(dt.getDate() + addDays);
            dt.setHours(0, 0, 0, 0);
            return dt;
        };
        let cand = tryMonth(y, m - 1);
        if (cand < today) cand = tryMonth(y, m);
        if (cand < today) cand = tryMonth(y, m + 1);
        const diffDays = Math.round((cand - today) / 86400000);
        const mm = String(cand.getMonth() + 1).padStart(2, '0');
        const dd = String(cand.getDate()).padStart(2, '0');
        return { dateStr: `${mm}/${dd}`, ymd: `${cand.getFullYear()}-${mm}-${dd}`, days: diffDays };
    }

    function collectCardEvents(sys04) {
        if (!sys04 || !Array.isArray(sys04.creditCards) || sys04.creditCards.length === 0) return [];
        const today = new Date();
        const curYm = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
        const spendByCard = {};
        if (sys04.detailsData && typeof sys04.detailsData === 'object') {
            const startYear = Number(sys04.startYear) || today.getFullYear();
            const yIdx = today.getFullYear() - startYear;
            const mIdx = today.getMonth();
            Object.entries(sys04.detailsData).forEach(([k, arr]) => {
                if (!Array.isArray(arr)) return;
                const matchMonth = k.startsWith(`Y${yIdx}_M${mIdx}_`);
                arr.forEach(rec => {
                    if (!rec) return;
                    const bm = rec.billingMonth || (rec.date ? String(rec.date).slice(0, 7) : '');
                    if (!matchMonth && bm !== curYm) return;
                    if (rec.paymentType === 'credit' || rec.cardName || rec.cardId) {
                        const cname = String(rec.cardName || '').trim();
                        const amt = Math.abs(Number(rec.amount) || 0);
                        if (amt > 0) {
                            if (rec.cardId) spendByCard[rec.cardId] = (spendByCard[rec.cardId] || 0) + amt;
                            if (cname) spendByCard['name:' + cname] = (spendByCard['name:' + cname] || 0) + amt;
                        }
                    }
                });
            });
        }

        const out = [];
        sys04.creditCards.forEach(c => {
            if (!c || !c.name) return;
            const closingDay = Math.min(31, Math.max(1, parseInt(c.closingDay, 10) || 12));
            const due = parseNextDueFromDay(closingDay, 15);
            const amt = Math.round(spendByCard[c.id] || spendByCard['name:' + c.name] || 0);
            if (due.days <= 31) {
                out.push({
                    cat: 'due',
                    sortDays: due.days,
                    key: `card_${c.id || c.name}`,
                    badge: due.days === 0 ? '今日' : `D-${due.days}`,
                    label: `${due.dateStr} 💳 ${c.name} 預估繳費`,
                    amt: amt > 0 ? `-$${amt.toLocaleString('zh-TW')}` : `${closingDay}日結+15天`,
                    delta: amt > 0 ? `${closingDay}日結+15天` : '本月尚無刷卡',
                    tone: due.days <= 7 ? 'urgent' : 'warn',
                    urgent: due.days <= 3,
                    calDateYmd: due.ymd,
                    calTitle: `💳 ${c.name} 信用卡繳費${amt > 0 ? ' ($' + amt.toLocaleString('zh-TW') + ')' : ''}`,
                    calDesc: `FlowSystem 財務提醒：${c.name} 預估繳費（${closingDay}日結帳+15天）`,
                    targetSys: 'SYS_04'
                });
            }
        });
        return out.sort((a, b) => a.sortDays - b.sortDays).slice(0, 2);
    }

    function collectDivEvent() {
        const snap = Array.isArray(window.__HUB_DIV_EVENTS_SNAPSHOT) ? window.__HUB_DIV_EVENTS_SNAPSHOT : [];
        if (snap.length > 0) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const parseYmd = (str) => {
                if (!str) return null;
                const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})/);
                if (!m) return null;
                return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
            };
            const getLastBuyDate = (exDt) => {
                if (window.FlowTwseCalendar) return window.FlowTwseCalendar.getPrevTradingDay(exDt);
                const lb = new Date(exDt.getTime() - 86400000);
                if (lb.getDay() === 0) lb.setDate(lb.getDate() - 2);
                else if (lb.getDay() === 6) lb.setDate(lb.getDate() - 1);
                return lb;
            };
            return snap.slice(0, 6).map(r => {
                const exDt = parseYmd(r.exDateStr);
                const payDt = parseYmd(r.payDateStr);
                const exDiff = exDt ? Math.round((exDt - today) / 86400000) : null;
                const payDiff = payDt ? Math.round((payDt - today) / 86400000) : null;
                const exMd = r.exDateStr ? String(r.exDateStr).slice(5).replace('-', '/') : '';
                const payMd = r.payDateStr ? String(r.payDateStr).slice(5).replace('-', '/') : '';

                let badge = '近期配息';
                let tone = 'pos';
                let sortDays = typeof r.primaryDiffDays === 'number' ? r.primaryDiffDays : 20;
                if (exDiff !== null && exDiff >= 0) {
                    sortDays = exDiff;
                    if (exDiff === 0) {
                        badge = '今日除息';
                        tone = 'warn';
                    } else {
                        const lbDt = getLastBuyDate(exDt);
                        const tdToEx = window.FlowTwseCalendar
                            ? window.FlowTwseCalendar.countTradingDaysBetween(today, exDt)
                            : (() => {
                                let c = 0;
                                for (let cur = new Date(today.getTime() + 86400000); cur <= exDt; cur.setDate(cur.getDate() + 1)) {
                                    const dw = cur.getDay();
                                    if (dw !== 0 && dw !== 6) c++;
                                }
                                return c;
                            })();
                        if (lbDt && today.getTime() === lbDt.getTime()) {
                            badge = `今日末買 D-${exDiff}`;
                            tone = 'urgent';
                        } else if (lbDt && today.getTime() > lbDt.getTime()) {
                            badge = `休市待除息 D-${exDiff}`;
                            tone = 'warn';
                        } else if (tdToEx >= 2 && tdToEx <= 5) {
                            badge = `最後買進 D-${exDiff}`;
                            tone = 'warn';
                        } else {
                            badge = `除息 D-${exDiff}`;
                            tone = 'pos';
                        }
                    }
                } else if (payDiff !== null && payDiff >= 0) {
                    badge = payDiff === 0 ? '今日領息' : `領息 D-${payDiff}`;
                    tone = 'pos';
                    sortDays = payDiff;
                }

                const datePart = (exMd && payMd)
                    ? `除${exMd} · 領${payMd}`
                    : (exMd ? `除息 ${exMd}` : (payMd ? `領息 ${payMd}` : '近期配息'));
                const amtVal = Math.round(Number(r.netAmt) || 0);
                const fmtPerDiv = (v) => { const n = Math.abs(Number(v)); const s4 = n.toFixed(4); return (Number(v) < 0 ? '-$' : '$') + (s4.endsWith('0') ? n.toFixed(3) : s4); };
                const amtStr = amtVal > 0
                    ? `+$${amtVal.toLocaleString('zh-TW')}`
                    : (Number(r.perDiv) > 0 ? `${fmtPerDiv(r.perDiv)}/股` : '待公告');
                const deltaStr = Number(r.annualYield) > 0
                    ? `年化${Number(r.annualYield).toFixed(1)}%`
                    : (r.isEstDiv ? '依上期預估' : '預估實領');

                return {
                    cat: 'due',
                    sortDays,
                    key: `div_${r.code}_${r.exDateStr || r.payDateStr || ''}`,
                    badge,
                    label: `💰 ${r.code} ${datePart}`,
                    amt: amtStr,
                    delta: deltaStr,
                    tone,
                    urgent: (exDiff !== null && exDiff >= 0 && exDiff <= 3),
                    calDateYmd: (exDiff !== null && exDiff >= 0) ? r.exDateStr : (r.payDateStr || r.exDateStr || ''),
                    calTitle: `💰 ${r.code} ${(exDiff !== null && exDiff >= 0) ? '除息日' : '領息入帳'} ${amtStr}`,
                    calDesc: `FlowSystem ETF 配息提醒：${r.code} ${datePart}｜預估 ${amtStr}（${deltaStr}）`,
                    targetSys: 'SYS_08'
                };
            });
        }
        // Fallback：尚未載入詳細事件陣列時，若標題列已有總額膠囊則先呈現摘要
        const netTotEl = document.getElementById('kpiDivCalNetTotal');
        const sumLblEl = document.getElementById('kpiDivCalSumLbl');
        if (netTotEl && netTotEl.textContent && netTotEl.textContent.includes('$') && !netTotEl.textContent.includes('$0')) {
            const raw = netTotEl.textContent.trim();
            return [{
                cat: 'due',
                sortDays: 20,
                key: 'div_summary',
                badge: '近期配息',
                label: `💰 ${sumLblEl ? sumLblEl.textContent.trim() : '既有持股預估實領'}`,
                amt: raw.startsWith('+') ? raw : `+${raw}`,
                delta: 'SYS_07',
                tone: 'pos',
                targetSys: 'SYS_07'
            }];
        }
        return [];
    }

    function collectPledgeEvents() {
        const snap = window.__HUB_PLEDGE_SNAPSHOT;
        if (!snap || !Array.isArray(snap.activeContracts) || snap.activeContracts.length === 0) return [];
        const byDate = {};
        snap.activeContracts.forEach(c => {
            if (!c || !c.nextDateStr || c.remainDays === null || c.remainDays === undefined) return;
            const k = c.nextDateStr;
            if (!byDate[k]) byDate[k] = { dateStr: k, days: c.remainDays, titles: [], halfInt: 0 };
            byDate[k].titles.push(String(c.title || '質押').split('(')[0].trim());
            byDate[k].halfInt += Math.round((c.daily || 0) * 180);
        });
        const sorted = Object.values(byDate).sort((a, b) => a.days - b.days);
        if (!sorted.length) return [];
        const top = sorted[0];
        const mmdd = top.dateStr.length >= 10 ? top.dateStr.slice(5).replace('-', '/') : top.dateStr;
        const titleStr = top.titles.length > 2 ? `${top.titles.slice(0, 2).join('·')}等${top.titles.length}筆` : top.titles.join('·');
        return [{
            cat: 'due',
            sortDays: top.days,
            key: `pledge_${top.dateStr}`,
            badge: top.days < 0 ? `逾期${Math.abs(top.days)}天` : (top.days === 0 ? '今日' : `D-${top.days}`),
            label: `${mmdd} 🛡️ ${titleStr} 換約繳息`,
            amt: `-$${top.halfInt.toLocaleString('zh-TW')}`,
            delta: top.titles.length > 1 ? `半年息·${top.titles.length}筆` : '預估半年息',
            tone: top.days <= 15 ? 'urgent' : 'warn',
            urgent: top.days <= 3,
            calDateYmd: top.dateStr,
            calTitle: `🛡️ ${titleStr} 質押換約繳息 (-$${top.halfInt.toLocaleString('zh-TW')})`,
            calDesc: `FlowSystem 質押提醒：${titleStr} 換約／繳息日，預估半年息 $${top.halfInt.toLocaleString('zh-TW')}`,
            targetSys: 'SYS_09'
        }];
    }

    function collectDomText(id) {
        const el = document.getElementById(id);
        return el ? String(el.textContent || '').trim() : '';
    }

    function fmtCompactCash(n) {
        const abs = Math.abs(n);
        const sign = n < 0 ? '-' : '';
        if (abs >= 10000) return `${sign}$${(abs / 10000).toFixed(1)}萬`;
        return `${sign}$${Math.round(abs).toLocaleString('zh-TW')}`;
    }

    function collectFillGapEvents() {
        if (!isItemEnabled('fill')) return [];
        if (!window.EtfFillGapMonitor || typeof window.EtfFillGapMonitor.getLatestItems !== 'function') return [];
        const items = window.EtfFillGapMonitor.getLatestItems();
        if (!Array.isArray(items) || !items.length) return [];
        const active = items.filter(it => it && it.preExClose > 0 && it.divAmt > 0 && it.pct !== null && it.pct !== undefined && !isNaN(Number(it.pct)));
        if (!active.length) return [];
        // 未填息優先（依填息率高→低，最接近填息的排最前面），若全部皆已填息則顯示已填息清單
        const pending = active.filter(it => it.status !== 'filled').sort((a, b) => (Number(b.pct) || -9999) - (Number(a.pct) || -9999));
        const filled = active.filter(it => it.status === 'filled').sort((a, b) => (Number(b.pct) || 0) - (Number(a.pct) || 0));
        const pick = (pending.length ? [...pending, ...filled] : filled).slice(0, 4);
        return pick.map(it => {
            const rawPct = Number(it.pct);
            const pctStr = `${rawPct >= 0 ? '+' : ''}${rawPct.toFixed(1)}%`;
            const isFilled = it.status === 'filled' || rawPct >= 100;
            const isNeg = !isFilled && (it.status === 'neg' || rawPct < 0);
            const livePx = Number(it.livePrice) || 0;
            const diffToFill = (it.diffToFill !== null && it.diffToFill !== undefined && !isNaN(Number(it.diffToFill)))
                ? Number(it.diffToFill)
                : (livePx > 0 ? (Number(it.preExClose) || 0) - livePx : 0);
            const days = Number(it.tradingDays) || 0;
            const amtText = isFilled
                ? (diffToFill < -0.005 ? `超填 +$${Math.abs(diffToFill).toFixed(2)}` : '完成填息')
                : `差 $${Math.max(0, diffToFill).toFixed(2)}`;
            return {
                cat: 'asset',
                key: `fill_${it.code}`,
                badge: isFilled ? '已填息' : (isNeg ? '貼息中' : '填息中'),
                label: isNeg ? `📉 ${it.code} 貼息 ${pctStr}` : `🎯 ${it.code} 填息 ${pctStr}`,
                amt: amtText,
                delta: days > 0 ? `第 ${days} 日 · 財務看板` : '財務看板 ETF 配息',
                tone: isFilled ? 'pos' : (rawPct >= 70 ? 'info' : 'warn'),
                targetSys: 'ETF_FILL_MONITOR'
            };
        });
    }

    function collectMultiLedgerCashEvents(sys04) {
        if (!isItemEnabled('cash') || !sys04 || typeof resolveSys04SyncLedgersForHub !== 'function') return [];
        const synced = resolveSys04SyncLedgersForHub(sys04);
        if (!synced || !synced.length) return [];
        const startYear = parseInt(sys04.startYear, 10) || 2026;
        const now = new Date();
        const curY = now.getFullYear(), curM = now.getMonth();
        const targetY = Math.max(1, Math.min(99, curY - startYear + 1));
        const targetM = (curY >= startYear && curY < startYear + 99) ? curM : 0;

        const ledgerCashList = synced.map(item => {
            const b = item.bucket || {};
            const details = b.detailsData || {};
            const closedMap = b.closedMonths || {};
            const withholdOv = b.monthWithholdOverrides || {};
            const autoWhGlobal = b.autoWithhold !== false;
            const getSum = (k) => Array.isArray(details[k]) ? details[k].reduce((s, r) => s + Math.round(Number(r.amount) || 0), 0) : 0;
            const hasKey = (k) => Array.isArray(details[k]) && details[k].length > 0;
            let cash = Math.round(Number(b.initialCash) || 0);
            for (let y = 1; y <= targetY; y++) {
                const maxM = (y === targetY) ? targetM : 11;
                for (let m = 0; m <= maxM; m++) {
                    const c = (idx) => getSum(`Y${y}_M${m}_Cat${idx}`);
                    const hasLim = hasKey(`Y${y}_M${m}_BudgetLimit`);
                    const lim = hasLim ? getSum(`Y${y}_M${m}_BudgetLimit`) : 0;
                    const otherExp = Math.abs(c(3)) + Math.abs(c(4)) + Math.abs(c(5)) + Math.abs(c(6)) + Math.abs(c(7)) + Math.abs(c(8)) + Math.abs(c(10));
                    let isAutoWh = false;
                    if (autoWhGlobal && !closedMap[`Y${y}_M${m}`]) {
                        const ov = withholdOv[`Y${y}_M${m}`];
                        if (ov === 'auto') isAutoWh = true;
                        else if (ov !== 'manual') {
                            const yr = startYear + (y - 1);
                            isAutoWh = (yr > curY) || (yr === curY && m > curM);
                        }
                    }
                    const whExp = isAutoWh ? (hasLim ? Math.max(0, lim - otherExp) : 0) : Math.abs(c(9));
                    const inc = c(0) + c(1) + c(2) + c(12) + c(16) + c(17);
                    const exp = otherExp + whExp + Math.abs(c(11)) + Math.abs(c(13)) + Math.abs(c(14)) + Math.abs(c(15));
                    cash += (inc - exp + c(18));
                }
            }
            return { name: item.name || '主帳本', cash };
        });

        const totalCash = ledgerCashList.reduce((s, x) => s + x.cash, 0);
        if (ledgerCashList.length === 1) {
            return [{
                cat: 'flow',
                key: 'cash_waterline',
                badge: '現金水位',
                label: `💧 ${ledgerCashList[0].name} 本月期末現金`,
                amt: fmtCompactCash(totalCash),
                delta: 'SYS_04',
                tone: totalCash < 0 ? 'urgent' : 'pos',
                urgent: totalCash < 0,
                targetSys: 'SYS_04'
            }];
        }
        const parts = ledgerCashList.slice(0, 3).map(x => `${x.name} ${fmtCompactCash(x.cash)}`).join(' · ');
        const suffix = ledgerCashList.length > 3 ? ` 等${ledgerCashList.length}本` : '';
        return [{
            cat: 'flow',
            key: 'cash_waterline',
            badge: '多帳本水位',
            label: `💧 ${parts}${suffix}`,
            amt: `總 ${fmtCompactCash(totalCash)}`,
            delta: `共 ${ledgerCashList.length} 帳本`,
            tone: totalCash < 0 ? 'urgent' : 'pos',
            urgent: totalCash < 0,
            targetSys: 'SYS_04'
        }];
    }

    function collectMonthlyPaceEvent(sys04) {
        if (!isItemEnabled('pace') || !sys04 || typeof resolveSys04SyncLedgersForHub !== 'function') return [];
        const synced = resolveSys04SyncLedgersForHub(sys04);
        if (!synced || !synced.length) return [];
        const startYear = parseInt(sys04.startYear, 10) || 2026;
        const now = new Date();
        const curY = now.getFullYear(), curM = now.getMonth(), todayDay = now.getDate();
        const daysInMonth = new Date(curY, curM + 1, 0).getDate();
        const targetY = curY - startYear + 1;
        if (targetY < 1 || targetY > 99) return [];

        const curYmPrefix = `${curY}-${String(curM + 1).padStart(2, '0')}-`;
        const spendDays = new Set();
        let totalBudget = 0, totalDailySpend = 0;
        const expCats = [3, 4, 5, 6, 7, 8, 10];
        synced.forEach(({ bucket }) => {
            const details = (bucket && bucket.detailsData) || {};
            const limArr = details[`Y${targetY}_M${curM}_BudgetLimit`];
            if (Array.isArray(limArr)) {
                totalBudget += limArr.reduce((s, r) => s + Math.round(Number(r.amount) || 0), 0);
            }
            expCats.forEach(catIdx => {
                const arr = details[`Y${targetY}_M${curM}_Cat${catIdx}`];
                if (!Array.isArray(arr)) return;
                arr.forEach(r => {
                    const a = Math.abs(Math.round(Number(r.amount) || 0));
                    if (a <= 0) return;
                    totalDailySpend += a;
                    const ds = String(r.date || '');
                    if (ds.startsWith(curYmPrefix)) {
                        const dNum = parseInt(ds.slice(8, 10), 10);
                        if (dNum >= 1 && dNum <= todayDay) spendDays.add(dNum);
                    }
                });
            });
        });

        const timePct = Math.round((todayDay / daysInMonth) * 100);
        const noSpendDays = Math.max(0, todayDay - spendDays.size);
        const hasBudget = totalBudget > 0;
        const budPct = hasBudget ? Math.round((totalDailySpend / totalBudget) * 100) : 0;
        const isOver = hasBudget && budPct >= 100;
        const isFast = hasBudget && budPct > timePct + 12;

        return [{
            cat: 'flow',
            key: 'flow_pace',
            badge: '消費節奏',
            label: `🗓️ 本月過 ${timePct}% · 無消費 ${noSpendDays} 天`,
            amt: hasBudget ? `預算已用 ${budPct}%` : `已支 ${fmtCompactCash(totalDailySpend)}`,
            delta: isOver ? '已超支' : (isFast ? '節奏偏快' : '節奏穩健'),
            tone: isOver ? 'urgent' : (isFast ? 'warn' : 'pos'),
            urgent: isOver,
            targetSys: 'SYS_04'
        }];
    }

    function collectCustomQuoteEvents() {
        if (!isItemEnabled('custom')) return [];
        const raw = (typeof themeSettings === 'object' && themeSettings) ? String(themeSettings.heroTickerCustomQuotes || '') : '';
        const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 3);
        return lines.map((line, i) => ({
            cat: 'asset',
            key: `custom_quote_${i}`,
            badge: '備忘',
            label: `✨ ${line}`,
            amt: '',
            delta: '',
            tone: 'info',
            targetSys: 'SYS_13'
        }));
    }

    function buildEvents(preloadedValues) {
        const sys04 = preloadedValues && preloadedValues.sys04 ? preloadedValues.sys04 : null;
        const dueList = isItemEnabled('due') ? [
            ...collectCardEvents(sys04),
            ...collectDivEvent(),
            ...collectPledgeEvents()
        ].sort((a, b) => (a.sortDays ?? 999) - (b.sortDays ?? 999)) : [];

        const flowList = [
            ...collectMultiLedgerCashEvents(sys04),
            ...collectMonthlyPaceEvent(sys04)
        ];
        if (isItemEnabled('flow')) {
            const budVal = collectDomText('kpiBudgetRemainVal');
            const budSub = collectDomText('kpiBudgetRemainSub');
            if (budVal && budVal !== '--' && budVal !== '尚未設定') {
                const isOver = budVal.includes('-');
                const fmtBud = (!isOver && budVal.startsWith('$')) ? `+${budVal}` : budVal;
                flowList.push({
                    cat: 'flow',
                    key: 'flow_budget',
                    badge: '本月預算',
                    label: isOver ? '當月支出已超支' : '當月支出預算餘額',
                    amt: fmtBud,
                    delta: budSub.slice(0, 14) || 'SYS_04',
                    tone: isOver ? 'urgent' : 'pos',
                    urgent: isOver,
                    targetSys: 'SYS_04'
                });
            }
            const covVal = collectDomText('kpiCoverageVal');
            const covSub = collectDomText('kpiCoverageSub');
            if (covVal && covVal !== '--') {
                flowList.push({
                    cat: 'flow',
                    key: 'flow_cover',
                    badge: '股息覆蓋',
                    label: '當月支出覆蓋率（SYS_08）',
                    amt: covVal,
                    delta: covSub.slice(0, 16) || '',
                    tone: parseFloat(covVal) >= 100 ? 'pos' : 'warn',
                    targetSys: 'SYS_08'
                });
            }
            const invVal = collectDomText('kpiMonthlyInvestVal');
            if (invVal && invVal !== '--' && invVal !== '$0') {
                flowList.push({
                    cat: 'flow',
                    key: 'flow_invest',
                    badge: '當月投資',
                    label: '本月累積投入（SYS_04）',
                    amt: invVal,
                    delta: '持續累積',
                    tone: 'info',
                    targetSys: 'SYS_04'
                });
            }
        }

        const assetList = [...collectFillGapEvents()];
        if (isItemEnabled('asset')) {
            const totAsset = collectDomText('kpiTotalAssetVal');
            const netWorth = collectDomText('kpiNetWorthVal');
            if ((totAsset && totAsset !== '--') || (netWorth && netWorth !== '--')) {
                assetList.push({
                    cat: 'asset',
                    key: 'asset_nw',
                    badge: '資產淨值',
                    label: totAsset && totAsset !== '--' ? `總資產 ${totAsset} · 實際淨資產` : '實際淨資產',
                    amt: netWorth && netWorth !== '--' ? netWorth : totAsset,
                    delta: '即時快照',
                    tone: 'pos',
                    targetSys: 'SYS_04'
                });
            }
            const pledgeSnap = window.__HUB_PLEDGE_SNAPSHOT;
            const pledgeVal = collectDomText('kpiPledgeVal');
            if (pledgeSnap && pledgeSnap.realtimeDebt > 0 && pledgeVal && pledgeVal !== '--') {
                const curRatio = (pledgeSnap.sumMarketVal / pledgeSnap.realtimeDebt) * 100;
                const dangerRatio = Number(pledgeSnap.thresholds && pledgeSnap.thresholds.danger) || 130;
                const warnRatio = Number(pledgeSnap.thresholds && pledgeSnap.thresholds.warning) || 160;
                const buf = (1 - dangerRatio / curRatio) * 100;
                const isLow = curRatio < warnRatio;
                assetList.push({
                    cat: 'asset',
                    key: 'asset_pledge',
                    badge: '質押安全',
                    label: '整戶即時維持率（SYS_09）',
                    amt: pledgeVal,
                    delta: buf > 0 ? `追繳緩衝 -${buf.toFixed(1)}%` : '注意維持率',
                    tone: isLow ? 'urgent' : 'pos',
                    urgent: isLow,
                    targetSys: 'SYS_09'
                });
            }
            const goalVal = collectDomText('kpiGoalVal');
            const taxVal = collectDomText('kpiTaxVal');
            if ((goalVal && goalVal !== '--') || (taxVal && taxVal !== '--')) {
                assetList.push({
                    cat: 'asset',
                    key: 'asset_goal_tax',
                    badge: '目標×稅務',
                    label: goalVal && goalVal !== '--' ? `年度目標 ${goalVal} · 綜所稅預估` : '綜所稅預估',
                    amt: taxVal && taxVal !== '--' ? taxVal : goalVal,
                    delta: 'SYS_13 / 05',
                    tone: 'info',
                    targetSys: 'SYS_13'
                });
            }
        }

        const gcalList = collectGoogleCalEvents();
        const fxList = (function() {
            try {
                const raw = localStorage.getItem('FLOWSYSTEM_FX_CACHE_V1');
                if (!raw) return [];
                const p = JSON.parse(raw);
                const r = p && p.rates;
                if (!r || !r.USD || !r.JPY) return [];
                const usd = (1 / r.USD).toFixed(2);
                const jpy = (1 / r.JPY).toFixed(4);
                const eur = r.EUR ? (1 / r.EUR).toFixed(2) : '';
                let alertHit = '';
                try {
                    const aRaw = localStorage.getItem('FLOWSYSTEM_FX_ALERTS_V1');
                    const alerts = aRaw ? JSON.parse(aRaw) : {};
                    Object.keys(alerts || {}).forEach(cur => {
                        const tgt = Number(alerts[cur]);
                        if (tgt > 0 && r[cur]) {
                            const curTwd = 1 / r[cur];
                            if (curTwd <= tgt) {
                                alertHit += (alertHit ? ' · ' : '') + `${cur}≤${tgt}`;
                            }
                        }
                    });
                } catch (_) {}
                return [{
                    cat: 'asset',
                    key: 'live_fx_rates',
                    badge: alertHit ? '🎯 匯率到價' : '💱 即時匯率',
                    label: alertHit ? `到價提醒 ${alertHit}｜USD ${usd} · JPY ${jpy}` : `🇺🇸 USD ${usd} · 🇯🇵 JPY ${jpy}${eur ? ' · 🇪🇺 EUR ' + eur : ''}`,
                    amt: '',
                    delta: '點↗換算',
                    tone: alertHit ? 'pos' : 'info',
                    urgent: !!alertHit,
                    targetSys: 'TOOL_FX'
                }];
            } catch (_) { return []; }
        })();
        const customList = collectCustomQuoteEvents();
        const combined = [...gcalList, ...fxList, ...dueList, ...flowList, ...assetList, ...customList];
        const urgentFirst = combined.filter(e => e && e.urgent);
        const normalRest = combined.filter(e => !e || !e.urgent);
        return [...urgentFirst, ...normalRest];
    }

    function buildTypeItemHtml(ev, i, isActive, isFlash) {
        const lChars = splitChars(maskText(ev.label));
        const aChars = splitChars(maskText(ev.amt));
        const dChars = splitChars(maskText(ev.delta || ''));
        const total = lChars.length + aChars.length + dChars.length;
        let pos = 0;
        const wrap = (chars) => chars.map(ch => {
            const myIdx = pos++;
            const inD = 70 + myIdx * CHAR_IN_STEP;
            const outD = Math.max(0, (total - 1 - myIdx) * CHAR_OUT_STEP);
            const isSp = ch === ' ';
            return `<span class="ht-ch ${isSp ? 'is-sp' : ''}" style="--in-d:${inD}ms;--out-d:${outD}ms">${isSp ? '&nbsp;' : esc(ch)}</span>`;
        }).join('');
        const badgeOutD = total * CHAR_OUT_STEP + 60;
        const retractTotalMs = Math.min(2600, total * CHAR_OUT_STEP + 420);
        const revealTotalMs = Math.min(3400, 70 + total * CHAR_IN_STEP + 440);
        return `
            <div class="hero-ticker-item ${isActive ? 'is-active' : ''}" data-idx="${i}" data-retract-ms="${retractTotalMs}" data-reveal-ms="${revealTotalMs}" style="--badge-out-d:${badgeOutD}ms">
                <span class="ht-badge mono tone-${ev.tone}">${esc(ev.badge)}</span>
                <span class="ht-text">${wrap(lChars)}</span>
                <span class="ht-amt mono tone-${ev.tone} ${isFlash ? 'is-num-flash' : ''}">${wrap(aChars)}</span>
                ${dChars.length ? `<span class="ht-delta mono">${wrap(dChars)}</span>` : ''}
            </div>`;
    }

    function renderViewport(changedKeys) {
        const vp = document.getElementById('heroTickerViewport');
        if (!vp) return;
        if (!events.length) {
            vp.innerHTML = '';
            return;
        }
        if (curIdx >= events.length) curIdx = 0;
        vp.innerHTML = events.map((ev, i) => {
            const isActive = i === curIdx;
            const isFlash = !!(changedKeys && changedKeys.has(ev.key));
            if (curAnim === 'type') {
                return buildTypeItemHtml(ev, i, isActive, isFlash);
            }
            return `
                <div class="hero-ticker-item ${isActive ? 'is-active' : ''}" data-idx="${i}">
                    <span class="ht-badge mono tone-${ev.tone}">${esc(ev.badge)}</span>
                    <span class="ht-text">${esc(maskText(ev.label))}</span>
                    ${ev.amt ? `<span class="ht-amt mono tone-${ev.tone} ${isFlash ? 'is-num-flash' : ''}">${esc(maskText(ev.amt))}</span>` : ''}
                    ${ev.delta ? `<span class="ht-delta mono">${esc(maskText(ev.delta))}</span>` : ''}
                </div>`;
        }).join('');
        syncUrgentGlow();
    }

    function syncUrgentGlow() {
        const bar = document.getElementById('heroTickerBar');
        if (!bar) return;
        const cur = events[curIdx];
        bar.classList.toggle('is-urgent-glow', !!(cur && cur.urgent));
    }

    function renderDrawer() {
        const listEl = document.getElementById('heroTickerDrawerList');
        const titleEl = document.getElementById('heroTickerDrawerTitle');
        if (!listEl) return;
        const todayStr = updateTodayLabel();
        if (titleEl) titleEl.textContent = `📅 ${todayStr} 即時財務節點與核心指標（共 ${events.length} 則）`;
        const filtered = activeFilter === 'all' ? events : events.filter(e => e.cat === activeFilter);
        if (!filtered.length) {
            listEl.innerHTML = '<div style="font-size:12px;color:#78716c;padding:8px;text-align:center;">此分類目前無資料</div>';
            return;
        }
        listEl.innerHTML = filtered.map(ev => `
            <div class="ht-drawer-row">
                <div class="ht-drawer-row-l">
                    <span class="ht-drawer-tag mono tone-${ev.tone}">${esc(ev.badge)}</span>
                    <span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(maskText(ev.label))}</span>
                </div>
                <div style="display:flex;align-items:center;flex-shrink:0;">
                    <span class="ht-drawer-amt mono">${esc(maskText(ev.amt))}${ev.delta ? ` <small style="color:#78716c;font-weight:600;">${esc(maskText(ev.delta))}</small>` : ''}</span>
                    ${ev.calDateYmd ? `<button type="button" class="ht-row-cal-btn" title="加入 Apple 行事曆（下載 .ics）" onclick="event.stopPropagation(); window.HeroTickerEngine && window.HeroTickerEngine.exportSingleEventIcs('${esc(ev.key)}')"> .ics</button><button type="button" class="ht-row-cal-btn is-gcal" title="加入 Google 行事曆" onclick="event.stopPropagation(); window.HeroTickerEngine && window.HeroTickerEngine.openGoogleCalEvent('${esc(ev.key)}')">G+</button>` : ''}
                    ${ev.gcalUrl ? `<button type="button" class="ht-drawer-jump-btn" title="在 Google 行事曆檢視此行程" onclick="event.stopPropagation(); window.open('${esc(ev.gcalUrl)}', '_blank', 'noopener')">↗</button>` : (ev.targetSys ? `<button type="button" class="ht-drawer-jump-btn" title="前往 ${esc(ev.targetSys)}" onclick="event.stopPropagation(); if('${esc(ev.targetSys)}'==='TOOL_FX'){ window.FlowTodoSticky && window.FlowTodoSticky.openTool && window.FlowTodoSticky.openTool('fx'); } else { window.HeroTickerJumpToSystem && window.HeroTickerJumpToSystem('${esc(ev.targetSys)}'); }">↗</button>` : '')}
                </div>
            </div>
        `).join('');
    }

    function clearTimers() {
        if (stayTimer) { clearTimeout(stayTimer); stayTimer = null; }
        if (retractTimer) { clearTimeout(retractTimer); retractTimer = null; }
        isTransitioning = false;
    }

    function scheduleNextCycle() {
        clearTimers();
        if (!heroActive || hovered || drawerOpen || document.hidden || events.length <= 1) return;
        const stayMs = getStayMs();
        let waitMs = stayMs;
        if (curAnim === 'type') {
            const vp = document.getElementById('heroTickerViewport');
            const activeEl = vp ? vp.querySelector('.hero-ticker-item.is-active') : null;
            const revealMs = activeEl ? (parseInt(activeEl.getAttribute('data-reveal-ms'), 10) || 1400) : 1400;
            waitMs = stayMs + revealMs;
        }
        stayTimer = setTimeout(() => stepNext(false), waitMs);
    }

    function stepBy(delta, instant) {
        const vp = document.getElementById('heroTickerViewport');
        if (!vp || events.length <= 1) return;
        const items = vp.querySelectorAll('.hero-ticker-item');
        if (items.length <= 1) return;
        if (instant) clearTimers();
        else if (isTransitioning) return;

        const nextIdx = (curIdx + delta + items.length) % items.length;
        if (curAnim === 'type' && !instant) {
            isTransitioning = true;
            const prev = items[curIdx];
            const next = items[nextIdx];
            const retractMs = prev ? (parseInt(prev.getAttribute('data-retract-ms'), 10) || 1200) : 1200;
            if (prev) {
                prev.classList.remove('is-active');
                prev.classList.add('is-retracting');
            }
            retractTimer = setTimeout(() => {
                if (prev) prev.classList.remove('is-retracting');
                curIdx = nextIdx;
                if (next) {
                    void next.offsetWidth;
                    next.classList.add('is-active');
                }
                syncUrgentGlow();
                isTransitioning = false;
                scheduleNextCycle();
            }, retractMs);
            return;
        }

        const prev = items[curIdx];
        curIdx = nextIdx;
        const next = items[curIdx];
        items.forEach(el => el.classList.remove('is-exit', 'is-retracting', 'is-active'));
        if (prev && prev !== next && !instant) {
            prev.classList.add('is-exit');
        }
        void next.offsetWidth;
        next.classList.add('is-active');
        syncUrgentGlow();
        scheduleNextCycle();
    }

    function stepNext(instant) { stepBy(1, !!instant); }
    function stepPrev() { stepBy(-1, true); }

    function applyAppearance(tint, anim) {
        const nextTint = VALID_TINTS.includes(tint) ? tint : curTint;
        const nextAnim = VALID_ANIMS.includes(anim) ? anim : curAnim;
        const animChanged = nextAnim !== curAnim;
        curTint = nextTint;
        curAnim = nextAnim;

        const bar = document.getElementById('heroTickerBar');
        if (bar) {
            VALID_TINTS.forEach(t => bar.classList.remove(`ht-tint-${t}`));
            VALID_ANIMS.forEach(a => bar.classList.remove(`ht-anim-${a}`));
            bar.classList.add(`ht-tint-${curTint}`, `ht-anim-${curAnim}`);
        }
        if (animChanged && events.length > 0) {
            clearTimers();
            renderViewport(null);
            scheduleNextCycle();
        }
    }

    function syncAppearanceFromTheme() {
        if (typeof themeSettings === 'object' && themeSettings) {
            applyAppearance(themeSettings.heroTickerTint || 'smoke', themeSettings.heroTickerAnim || 'type');
        }
    }

    function refresh(preloadedValues) {
        const wrap = document.getElementById('heroTickerWrap');
        if (!wrap) return;
        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
        if (!unlocked) {
            wrap.classList.remove('is-ready');
            events = [];
            clearTimers();
            return;
        }
        syncAppearanceFromTheme();
        updateTodayLabel();
        const nextEvents = buildEvents(preloadedValues || {});
        const changedKeys = new Set();
        let jumpIdx = -1;
        nextEvents.forEach((ev, idx) => {
            if (prevAmtMap[ev.key] !== undefined && prevAmtMap[ev.key] !== ev.amt) {
                changedKeys.add(ev.key);
                if (jumpIdx === -1 && (ev.key === 'flow_budget' || ev.key.startsWith('card_'))) {
                    jumpIdx = idx;
                }
            }
            prevAmtMap[ev.key] = ev.amt;
        });
        events = nextEvents;
        if (jumpIdx >= 0) curIdx = jumpIdx;
        if (events.length > 0) {
            wrap.classList.add('is-ready');
            clearTimers();
            renderViewport(changedKeys);
            if (drawerOpen) renderDrawer();
            scheduleNextCycle();
        } else {
            wrap.classList.remove('is-ready');
            clearTimers();
        }
    }

    function toggleDrawer() {
        const drawer = document.getElementById('heroTickerDrawer');
        if (!drawer) return;
        drawerOpen = !drawerOpen;
        if (drawerOpen && window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.closeDrawer === 'function') {
            window.HeroMarketTickerEngine.closeDrawer();
        }
        drawer.classList.toggle('is-open', drawerOpen);
        if (drawerOpen) renderDrawer();
        scheduleNextCycle();
    }
    function closeDrawer() {
        if (!drawerOpen) return;
        drawerOpen = false;
        const drawer = document.getElementById('heroTickerDrawer');
        if (drawer) drawer.classList.remove('is-open');
        scheduleNextCycle();
    }

    function setFilter(cat, btn) {
        activeFilter = cat;
        const drawer = document.getElementById('heroTickerDrawer');
        if (drawer) {
            drawer.querySelectorAll('.ht-df-pill').forEach(b => b.classList.remove('is-active'));
        }
        if (btn) btn.classList.add('is-active');
        renderDrawer();
    }

    function setHeroActive(isActive) {
        heroActive = !!isActive;
        if (typeof applyHeroTickerV4Prefs === 'function') applyHeroTickerV4Prefs();
        if (!heroActive && drawerOpen) {
            drawerOpen = false;
            const drawer = document.getElementById('heroTickerDrawer');
            if (drawer) drawer.classList.remove('is-open');
        }
        scheduleNextCycle();
        if (window.HeroMarketTickerEngine && typeof window.HeroMarketTickerEngine.setHeroActive === 'function') {
            window.HeroMarketTickerEngine.setHeroActive(heroActive);
        }
    }

    function bindEvents() {
        syncAppearanceFromTheme();
        const wrap = document.getElementById('heroTickerWrap');
        if (wrap) {
            wrap.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; hovered = true; clearTimers(); });
            wrap.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; hovered = false; scheduleNextCycle(); });
            let _wheelLock = 0;
            const bar = document.getElementById('heroTickerBar');
            if (bar) {
                bar.addEventListener('wheel', (e) => {
                    if (drawerOpen || events.length <= 1) return;
                    const now = Date.now();
                    if (now - _wheelLock < 220) { e.preventDefault(); return; }
                    _wheelLock = now;
                    e.preventDefault();
                    if (e.deltaY > 0) stepNext(true);
                    else stepPrev();
                }, { passive: false });
            }
        }
        const heroCover = document.getElementById('hero-cover');
        if (heroCover) {
            heroCover.addEventListener('click', (e) => {
                if (!document.body.classList.contains('hero-ambient-mode')) return;
                if (e.target.closest('#heroTopDualBar, #edgeDock, #edgeDockTrigger, .modal-backdrop, #heroAmbientCornerBtn, #flowsystem-floating-theme-pill')) return;
                if (typeof setHeroAmbientMode === 'function') setHeroAmbientMode(false, true);
            });
        }
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && document.body.classList.contains('hero-ambient-mode')) {
                if (typeof setHeroAmbientMode === 'function') setHeroAmbientMode(false, true);
            }
        });
        document.addEventListener('click', (e) => {
            if (!drawerOpen) return;
            const w = document.getElementById('heroTickerWrap');
            if (w && !w.contains(e.target)) {
                drawerOpen = false;
                const d = document.getElementById('heroTickerDrawer');
                if (d) d.classList.remove('is-open');
                scheduleNextCycle();
            }
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) clearTimers();
            else scheduleNextCycle();
        });
    }


    // ====== 方案 1 + 3 混搭：Apple (.ics) / Google 行事曆雙向整合 ======
    const GCAL_CFG_KEY = 'FLOWSYSTEM_GCAL_CFG_V1';
    const GCAL_CACHE_KEY = 'FLOWSYSTEM_GCAL_CACHE_V1';
    let gcalSyncInFlight = false;

    function loadGcalConfig() {
        try {
            const raw = localStorage.getItem(GCAL_CFG_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    return {
                        gasUrl: String(parsed.gasUrl || '').trim(),
                        secretKey: String(parsed.secretKey || '').trim(),
                        days: Math.max(1, Math.min(60, parseInt(parsed.days, 10) || 14)),
                        autoSync: parsed.autoSync !== false
                    };
                }
            }
        } catch (e) {}
        return { gasUrl: '', secretKey: '', days: 14, autoSync: true };
    }

    // 隱私隔離：行事曆絕不回退到公開共用報價 GAS，僅使用該使用者自己設定的個人網址
    function getEffectiveGcalGasUrl() {
        const cfg = loadGcalConfig();
        return (cfg.gasUrl && /^https:\/\//.test(cfg.gasUrl)) ? cfg.gasUrl : '';
    }

    function loadGcalCache() {
        if (!getEffectiveGcalGasUrl()) {
            try { localStorage.removeItem(GCAL_CACHE_KEY); } catch (e) {}
            return { fetchedAt: 0, events: [] };
        }
        try {
            const raw = localStorage.getItem(GCAL_CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.events)) return parsed;
            }
        } catch (e) {}
        return { fetchedAt: 0, events: [] };
    }

    function updateGcalStatusLabel(customText) {
        const el = document.getElementById('heroGcalSyncStatus');
        if (!el) return;
        if (customText) { el.textContent = customText; return; }
        const cache = loadGcalCache();
        if (cache.fetchedAt > 0) {
            const dt = new Date(cache.fetchedAt);
            const hh = String(dt.getHours()).padStart(2, '0');
            const mm = String(dt.getMinutes()).padStart(2, '0');
            el.textContent = `Google 行程 ${cache.events.length} 筆 · ${hh}:${mm} 已同步`;
        } else {
            el.textContent = '支援 Apple (.ics) × Google 行事曆';
        }
    }

    function collectGoogleCalEvents() {
        const cache = loadGcalCache();
        if (!cache.events || !cache.events.length) return [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const out = [];
        cache.events.forEach((ev, idx) => {
            if (!ev || !ev.start) return;
            const startDt = new Date(ev.start);
            if (isNaN(startDt.getTime())) return;
            const dayOnly = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate());
            const diffDays = Math.round((dayOnly - today) / 86400000);
            if (diffDays < 0 || diffDays > 60) return;

            const mm = String(dayOnly.getMonth() + 1).padStart(2, '0');
            const dd = String(dayOnly.getDate()).padStart(2, '0');
            const hh = String(startDt.getHours()).padStart(2, '0');
            const mi = String(startDt.getMinutes()).padStart(2, '0');
            const timeStr = ev.allDay ? '全天' : `${hh}:${mi}`;

            let badge = diffDays === 0 ? `今日 ${timeStr}` : (diffDays === 1 ? `明天 ${timeStr}` : `D-${diffDays}`);
            const titleTxt = String(ev.title || '未命名行程').trim();
            out.push({
                cat: 'cal',
                sortDays: diffDays,
                key: `gcal_${ev.id || idx}_${mm}${dd}`,
                badge,
                label: diffDays === 0 ? `📅 ${titleTxt}` : `${mm}/${dd} 📅 ${titleTxt}`,
                amt: ev.allDay ? '全天' : timeStr,
                delta: ev.location ? String(ev.location).slice(0, 12) : (ev.calendarName || 'Google 行事曆'),
                tone: diffDays === 0 ? 'urgent' : 'info',
                urgent: diffDays === 0,
                gcalUrl: ev.htmlLink || ''
            });
        });
        return out.sort((a, b) => a.sortDays - b.sortDays).slice(0, 8);
    }

    async function syncGoogleCalendar(manual = false) {
        if (gcalSyncInFlight) return;
        const cfg = loadGcalConfig();
        const url = getEffectiveGcalGasUrl();
        if (!url) {
            if (manual) {
                updateGcalStatusLabel('尚未設定 Google 行事曆 GAS 網址');
                openGcalModal();
            }
            return;
        }
        gcalSyncInFlight = true;
        updateGcalStatusLabel('同步 Google 行程中...');
        try {
            const sep = url.includes('?') ? '&' : '?';
            const keyParam = cfg.secretKey ? `&key=${encodeURIComponent(cfg.secretKey)}` : '';
            const reqUrl = `${url}${sep}action=gcal_events&days=${cfg.days}${keyParam}&_t=${Date.now()}`;
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 9000) : null;
            const res = await fetch(reqUrl, ctrl ? { signal: ctrl.signal } : undefined);
            if (timer) clearTimeout(timer);
            const data = await res.json();
            if (data && data.ok && Array.isArray(data.events)) {
                localStorage.setItem(GCAL_CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), events: data.events }));
                updateGcalStatusLabel();
                refresh({});
                if (window.FlowTodoSticky && typeof window.FlowTodoSticky.refresh === 'function') window.FlowTodoSticky.refresh();
            } else {
                const msg = (data && data.error) ? data.error : 'GAS 尚未加入 gcal_events 端點';
                updateGcalStatusLabel(`同步未啟用：${msg}`);
                if (manual) openGcalModal();
            }
        } catch (err) {
            updateGcalStatusLabel(manual ? '連線失敗，請檢查 GAS 網址與部署權限' : '離線使用快取行程');
        } finally {
            gcalSyncInFlight = false;
        }
    }

    function formatIcsDateParts(ymd) {
        const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!m) return null;
        const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const next = new Date(dt.getTime() + 86400000);
        const fmt = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        return { start: fmt(dt), end: fmt(next) };
    }

    function escapeIcsText(str) {
        return String(str || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    }

    function buildIcsFileContent(evList) {
        const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//FlowSystem//FinancialCalendar//ZH-TW',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH'
        ];
        evList.forEach((ev, idx) => {
            const dp = formatIcsDateParts(ev.calDateYmd);
            if (!dp) return;
            const title = ev.calTitle || `${ev.label} ${ev.amt || ''}`.trim();
            const desc = ev.calDesc || `${ev.badge}｜${ev.label} ${ev.amt || ''} ${ev.delta || ''}`.trim();
            lines.push(
                'BEGIN:VEVENT',
                `UID:flowsystem-${escapeIcsText(ev.key || idx)}-${dp.start}@flowsystem.local`,
                `DTSTAMP:${nowStamp}`,
                `DTSTART;VALUE=DATE:${dp.start}`,
                `DTEND;VALUE=DATE:${dp.end}`,
                `SUMMARY:${escapeIcsText(title)}`,
                `DESCRIPTION:${escapeIcsText(desc)}`,
                'BEGIN:VALARM',
                'ACTION:DISPLAY',
                `DESCRIPTION:${escapeIcsText(title)}`,
                'TRIGGER:-PT15H',
                'END:VALARM',
                'END:VEVENT'
            );
        });
        lines.push('END:VCALENDAR');
        return lines.join('\r\n');
    }

    function downloadIcsFile(content, filename) {
        const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            URL.revokeObjectURL(url);
            if (a.parentNode) a.parentNode.removeChild(a);
        }, 1200);
    }

    function exportSingleEventIcs(evKey) {
        const ev = events.find(e => e && e.key === evKey && e.calDateYmd);
        if (!ev) return;
        const ics = buildIcsFileContent([ev]);
        downloadIcsFile(ics, `FlowSystem_${ev.calDateYmd}.ics`);
        updateGcalStatusLabel('已產生 .ics（點開即可加入 Apple 行事曆）');
    }

    function exportAllDueEventsIcs() {
        const dated = events.filter(e => e && e.calDateYmd);
        if (!dated.length) {
            updateGcalStatusLabel('目前沒有可匯出的到期財務事件');
            return;
        }
        const ics = buildIcsFileContent(dated);
        const ym = new Date().toISOString().slice(0, 7);
        downloadIcsFile(ics, `FlowSystem_財務提醒_${ym}.ics`);
        updateGcalStatusLabel(`已匯出 ${dated.length} 筆財務提醒 (.ics)`);
    }

    function openGoogleCalEvent(evKey) {
        const ev = events.find(e => e && e.key === evKey && e.calDateYmd);
        if (!ev) return;
        const dp = formatIcsDateParts(ev.calDateYmd);
        if (!dp) return;
        const title = ev.calTitle || `${ev.label} ${ev.amt || ''}`.trim();
        const desc = ev.calDesc || `${ev.badge}｜${ev.label} ${ev.amt || ''} ${ev.delta || ''}`.trim();
        const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${dp.start}/${dp.end}&details=${encodeURIComponent(desc)}`;
        window.open(url, '_blank', 'noopener');
    }

    function openGcalModal() {
        const modal = document.getElementById('heroGcalModal');
        if (!modal) return;
        const cfg = loadGcalConfig();
        const urlEl = document.getElementById('heroGcalGasUrlInput');
        const keyEl = document.getElementById('heroGcalSecretInput');
        const daysEl = document.getElementById('heroGcalDaysSelect');
        const autoEl = document.getElementById('heroGcalAutoSyncCheck');
        if (urlEl) urlEl.value = cfg.gasUrl || '';
        if (keyEl) keyEl.value = cfg.secretKey || '';
        if (daysEl) daysEl.value = String(cfg.days || 14);
        if (autoEl) autoEl.checked = cfg.autoSync !== false;
        modal.classList.add('is-open');
    }

    function closeGcalModal() {
        const modal = document.getElementById('heroGcalModal');
        if (modal) modal.classList.remove('is-open');
    }

    async function saveGcalModalAndSync() {
        const urlEl = document.getElementById('heroGcalGasUrlInput');
        const keyEl = document.getElementById('heroGcalSecretInput');
        const daysEl = document.getElementById('heroGcalDaysSelect');
        const autoEl = document.getElementById('heroGcalAutoSyncCheck');
        const nextCfg = {
            gasUrl: urlEl ? urlEl.value.trim() : '',
            secretKey: keyEl ? keyEl.value.trim() : '',
            days: daysEl ? (parseInt(daysEl.value, 10) || 14) : 14,
            autoSync: autoEl ? !!autoEl.checked : true
        };
        try {
            localStorage.setItem(GCAL_CFG_KEY, JSON.stringify(nextCfg));
            if (window.AppStorage && typeof AppStorage.setItem === 'function') {
                await AppStorage.setItem(GCAL_CFG_KEY, JSON.stringify(nextCfg)).catch(() => {});
            }
        } catch (e) {}
        closeGcalModal();
        await syncGoogleCalendar(true);
    }

    function copyGcalGasSnippet() {
        const codeEl = document.getElementById('heroGcalGasSnippet');
        const btnEl = document.getElementById('btnCopyGcalGasCode');
        if (!codeEl) return;
        try {
            navigator.clipboard.writeText(codeEl.value);
            if (btnEl) {
                const orig = btnEl.textContent;
                btnEl.textContent = '✅ 已複製程式碼';
                setTimeout(() => { btnEl.textContent = orig; }, 2000);
            }
        } catch (e) {
            codeEl.select();
            document.execCommand('copy');
        }
    }

    function maybeAutoSyncGcal() {
        const cfg = loadGcalConfig();
        updateGcalStatusLabel();
        if (!cfg.autoSync || !getEffectiveGcalGasUrl()) return;
        const cache = loadGcalCache();
        if (Date.now() - (cache.fetchedAt || 0) > 15 * 60 * 1000) {
            setTimeout(() => syncGoogleCalendar(false), 1800);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { bindEvents(); maybeAutoSyncGcal(); });
    } else {
        bindEvents();
        maybeAutoSyncGcal();
    }

    window.HeroTickerEngine = {
        refresh, toggleDrawer, closeDrawer, setFilter, setHeroActive, applyAppearance, stepNext, stepPrev,
        exportSingleEventIcs, exportAllDueEventsIcs, openGoogleCalEvent,
        syncGoogleCalendar, openGcalModal, closeGcalModal, saveGcalModalAndSync, copyGcalGasSnippet
    };
})();
;

/* --- Extension Block #10 --- */
(function() {
    'use strict';
    if (window.HeroMarketTickerEngine) return;

    const CACHE_KEY = 'HUB_HERO_MARKET_QUOTE_CACHE_V1';
    function getStayMs() {
        const s = (typeof themeSettings === 'object' && themeSettings) ? Number(themeSettings.heroTickerStaySec) : 6.5;
        return ([3, 5, 6.5, 8].includes(s) ? s : 6.5) * 1000;
    }
    function isTopMoverEnabled() {
        const map = (typeof themeSettings === 'object' && themeSettings && themeSettings.heroTickerItems) ? themeSettings.heroTickerItems : null;
        return !map || map.topMover !== false;
    }
    function maskText(s) {
        return (typeof window.HeroTickerMaskMoney === 'function') ? window.HeroTickerMaskMoney(s) : s;
    }
    const STAGGER_OFFSET_MS = 2500;
    const VALID_TINTS = ['smoke', 'amber', 'sage', 'indigo'];

    let enabled = true;
    let pollSec = 30;
    let curTint = 'smoke';
    let heroActive = !document.body.classList.contains('view-modules-active');
    let hovered = false;
    let drawerOpen = false;
    let pollInFlight = false;

    let liveCache = { prices: {}, prevCloses: {}, updatedAt: '', liveDay: '', liveFlags: {}, liveSources: {} };
    let holdings = [];
    let slides = [];
    let curIdx = 0;
    let slideTimer = null;
    let pollTimer = null;
    let drawerLiveTimer = null;
    let lastPollEndMs = 0;
    let lastCheckedClock = '';
    let prevPriceSnapshot = {};
    let lastTickDir = {};

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function loadCache() {
        try {
            const raw = localStorage.getItem(CACHE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    liveCache = {
                        prices: (parsed.prices && typeof parsed.prices === 'object') ? parsed.prices : {},
                        prevCloses: (parsed.prevCloses && typeof parsed.prevCloses === 'object') ? parsed.prevCloses : {},
                        updatedAt: String(parsed.updatedAt || ''),
                        liveDay: String(parsed.liveDay || ''),
                        liveFlags: (parsed.liveFlags && typeof parsed.liveFlags === 'object') ? parsed.liveFlags : {},
                        liveSources: (parsed.liveSources && typeof parsed.liveSources === 'object') ? parsed.liveSources : {}
                    };
                }
            }
        } catch (e) {}
    }

    function saveCache() {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(liveCache)); } catch (e) {}
    }

    // 判斷台股是否處於開盤時段（台灣時間 UTC+8 平日 09:00–13:35）
    function getTaiwanNow() {
        const now = new Date();
        const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
        return new Date(utcMs + 8 * 3600000);
    }

    function getTaiwanDateKey() {
        const tw = getTaiwanNow();
        return `${tw.getFullYear()}-${String(tw.getMonth() + 1).padStart(2, '0')}-${String(tw.getDate()).padStart(2, '0')}`;
    }

    function isEodSource(src) {
        return /盤後|FinMind|收盤|前收|參考價/i.test(String(src || ''));
    }

    function isTwMarketSymbol(code) {
        const c = String(code || '').trim().toUpperCase();
        return c === 'TAIEX' || /^\d{4,6}[A-Z]?$/.test(c);
    }

    function isOfficialTwLiveSource(src) {
        return /TWSE_MIS|TPEx_MIS|MIS_即時|TWSE_即時/i.test(String(src || ''));
    }

    function isYahooFallbackSource(src) {
        return /Yahoo/i.test(String(src || ''));
    }

    function isTaiwanMarketOpen() {
        const tw = getTaiwanNow();
        const day = tw.getDay();
        if (day === 0 || day === 6) return false;
        const hm = tw.getHours() * 60 + tw.getMinutes();
        return hm >= 9 * 60 && hm <= 13 * 60 + 35;
    }

    function fmtWan(n) {
        const abs = Math.abs(n);
        const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
        if (abs >= 100000) return `${sign}$${(abs / 10000).toFixed(1)}萬`;
        return `${sign}$${Math.round(abs).toLocaleString('zh-TW')}`;
    }

    function fmtSignedMoney(n) {
        const sign = n > 0 ? '+' : (n < 0 ? '-' : '');
        return `${sign}$${Math.round(Math.abs(n)).toLocaleString('zh-TW')}`;
    }

    // 完全對齊 SYS_07 綜合評價表預估賣出成本：手續費折扣 + ETF 0.1% / 一般個股 0.3% 證交稅
    function calcEstimatedSellCost(code, mktVal, sys07Ui) {
        if (!isFinite(mktVal) || mktVal <= 0) return 0;
        const ui = (sys07Ui && typeof sys07Ui === 'object') ? sys07Ui : {};
        if (ui.deductSellFees === false) return 0;
        const discRaw = parseFloat(ui.sellFeeDiscount);
        const validDiscount = isFinite(discRaw) ? discRaw : 2.8;
        const minFeeRaw = parseFloat(ui.sellMinFee);
        const validMinFee = isFinite(minFeeRaw) ? minFeeRaw : 1;
        const etfTaxRaw = parseFloat(ui.sellTaxRate);
        const etfTaxRate = isFinite(etfTaxRaw) ? etfTaxRaw : 0.1;
        const cUp = String(code || '').trim().toUpperCase();
        const taxRate = /^00/.test(cUp) ? etfTaxRate : 0.3;
        const sellFee = validDiscount > 0 ? Math.max(validMinFee, Math.floor(mktVal * 0.001425 * (validDiscount / 10))) : 0;
        const sellTax = Math.floor(mktVal * (taxRate / 100));
        return sellFee + sellTax;
    }

    function parseHoldingsFromSys07(sys07, sys07Ui) {
        if (!sys07 || !sys07.accounts || typeof sys07.accounts !== 'object') return [];
        const map = {};
        Object.values(sys07.accounts).forEach(acc => {
            if (!acc || !acc.symbols || typeof acc.symbols !== 'object') return;
            Object.entries(acc.symbols).forEach(([rawCode, symObj]) => {
                if (!symObj || typeof symObj !== 'object') return;
                const code = (typeof HubAutoQuoteEngine !== 'undefined' && HubAutoQuoteEngine.extractStockCode)
                    ? (HubAutoQuoteEngine.extractStockCode(rawCode) || String(rawCode).trim().toUpperCase())
                    : String(rawCode).trim().toUpperCase();
                if (!code) return;
                const trades = [...(symObj.trades || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
                let shares = 0;
                let grossCost = 0;
                trades.forEach(t => {
                    const s = parseFloat(t.shares) || 0;
                    const p = parseFloat(t.price) || 0;
                    const fee = parseFloat(t.fee) || 0;
                    if (t.type === 'BUY' && s > 0) {
                        shares += s;
                        grossCost += s * p + fee;
                    } else if (t.type === 'SELL' && s > 0 && shares > 0) {
                        const avg = grossCost / shares;
                        const sold = Math.min(shares, s);
                        shares = Math.max(0, shares - sold);
                        grossCost = Math.max(0, grossCost - avg * sold);
                    }
                });
                let divTotal = 0;
                (symObj.dividends || []).forEach(d => {
                    const gross = (parseFloat(d.amountPerShare) || 0) * (parseFloat(d.shares) || 0);
                    const fees = (parseFloat(d.wireFee) || 0) + (parseFloat(d.nhidFee) || 0);
                    divTotal += Math.max(0, gross - fees);
                });
                if (shares <= 0) return;
                if (!map[code]) {
                    map[code] = {
                        code,
                        name: symObj.name || '',
                        shares: 0,
                        grossCost: 0,
                        divTotal: 0,
                        storedPrice: parseFloat(symObj.currentPrice) || 0
                    };
                }
                map[code].shares += shares;
                map[code].grossCost += Math.max(0, grossCost);
                map[code].divTotal += divTotal;
                if ((!map[code].name || map[code].name.toUpperCase() === code) && symObj.name) {
                    map[code].name = symObj.name;
                }
                if (parseFloat(symObj.currentPrice) > 0) {
                    map[code].storedPrice = parseFloat(symObj.currentPrice);
                }
            });
        });

        return Object.values(map).map(h => {
            const livePx = Number(liveCache.prices[h.code]) > 0 ? Number(liveCache.prices[h.code]) : h.storedPrice;
            const prevPx = Number(liveCache.prevCloses[h.code]) > 0 ? Number(liveCache.prevCloses[h.code]) : 0;
            const mktVal = livePx > 0 ? h.shares * livePx : 0;
            const dayDiff = (livePx > 0 && prevPx > 0) ? (livePx - prevPx) : 0;
            const dayPct = (prevPx > 0) ? (dayDiff / prevPx) * 100 : 0;
            const todayPnl = (livePx > 0 && prevPx > 0) ? h.shares * dayDiff : 0;
            const netCost = h.grossCost - h.divTotal;
            const avgNetCost = h.shares > 0 ? (netCost / h.shares) : 0;
            const estSellCost = calcEstimatedSellCost(h.code, mktVal, sys07Ui);
            const totalPnl = (mktVal > 0 && h.grossCost > 0) ? (mktVal - netCost - estSellCost) : 0;
            const totalRetPct = (h.grossCost > 0 && mktVal > 0) ? (totalPnl / h.grossCost) * 100 : 0;
            return {
                ...h,
                price: livePx,
                prevClose: prevPx,
                mktVal,
                dayDiff,
                dayPct,
                todayPnl,
                netCost,
                avgNetCost,
                estSellCost,
                totalPnl,
                totalRetPct
            };
        }).sort((a, b) => b.mktVal - a.mktVal);
    }

    function isTaiwanNightSession() {
        const d = new Date();
        const day = d.getDay();
        const hm = d.getHours() * 100 + d.getMinutes();
        if (day >= 1 && day <= 5 && hm >= 1500) return true;
        if (day >= 2 && day <= 6 && hm <= 505) return true;
        return false;
    }

    function isGlobalMarketActive() {
        if (isTaiwanMarketOpen() || isTaiwanNightSession()) return true;
        const enabledSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
        if (enabledSyms.includes('BTC-USD')) return true;
        const hasIntl = enabledSyms.some(s => s !== 'TAIEX' && s !== 'TXF');
        if (!hasIntl) return false;
        const d = new Date();
        const day = d.getDay();
        const hm = d.getHours() * 100 + d.getMinutes();
        // 週一 06:00 至 週六 09:05 涵蓋美股 23/5 + 迷你期貨 + 亞歐股市
        if (day === 0) return false;
        if (day === 1 && hm < 600) return false;
        if (day === 6 && hm > 905) return false;
        return true;
    }

    function getGlobalDef(symId) {
        if (typeof HERO_GLOBAL_MARKET_DEFS !== 'undefined') {
            return HERO_GLOBAL_MARKET_DEFS.find(d => d.id === symId) || { id: symId, short: symId, label: symId, decimals: 2 };
        }
        return { id: symId, short: symId === 'TAIEX' ? '加權' : symId, label: symId, decimals: 0 };
    }

    function fmtMarketNum(val, dec) {
        if (!(val > 0)) return '--';
        if (dec === 0) return Math.round(val).toLocaleString('zh-TW');
        return Number(val).toLocaleString('zh-TW', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function resolveAnchorSymbol() {
        const enabledSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
        const pref = (typeof themeSettings === 'object' && themeSettings && themeSettings.heroMarketAnchorSymbol) ? themeSettings.heroMarketAnchorSymbol : 'AUTO';
        if (pref !== 'AUTO' && enabledSyms.includes(pref)) return pref;
        const autoNight = !(typeof themeSettings === 'object' && themeSettings && themeSettings.heroMarketAutoNightSwitch === false);
        if (isTaiwanMarketOpen() && enabledSyms.includes('TAIEX')) return 'TAIEX';
        if (autoNight && isTaiwanNightSession() && enabledSyms.includes('TXF') && Number(liveCache.prices['TXF']) > 0) return 'TXF';
        if (isTaiwanNightSession() && enabledSyms.includes('NQ=F') && Number(liveCache.prices['NQ=F']) > 0 && !(Number(liveCache.prices['TXF']) > 0)) return 'NQ=F';
        return enabledSyms.includes('TAIEX') ? 'TAIEX' : enabledSyms[0];
    }

    function cycleAnchor() {
        const enabledSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
        const seq = ['AUTO', ...enabledSyms];
        const cur = (typeof themeSettings === 'object' && themeSettings && themeSettings.heroMarketAnchorSymbol) ? themeSettings.heroMarketAnchorSymbol : 'AUTO';
        const next = seq[(seq.indexOf(cur) + 1) % seq.length];
        if (typeof themeSettings === 'object' && themeSettings) {
            themeSettings.heroMarketAnchorSymbol = next;
            if (typeof saveThemeSettings === 'function') saveThemeSettings();
        }
        renderAnchor();
    }

    function renderAnchor() {
        const livePill = document.getElementById('heroMarketLivePill');
        const liveTxt = document.getElementById('heroMarketLiveText');
        const taiexValEl = document.getElementById('heroMarketTaiexVal');
        const taiexChgEl = document.getElementById('heroMarketTaiexChg');
        const sym = resolveAnchorSymbol();
        const def = getGlobalDef(sym);
        const twDay = isTaiwanMarketOpen();
        const twNight = isTaiwanNightSession();
        const anyActive = isGlobalMarketActive();

        let statusText = '休市';
        let isLive = false;
        if (sym === 'TAIEX') {
            isLive = twDay;
            statusText = twDay ? '盤中' : '收盤';
        } else if (sym === 'TXF') {
            isLive = twDay || twNight;
            statusText = twNight ? '夜盤' : (twDay ? '日盤' : '休市');
        } else {
            isLive = anyActive;
            statusText = anyActive ? (sym === 'BTC-USD' ? '24/7' : '23H') : '休市';
        }

        if (livePill) {
            livePill.classList.toggle('is-live', isLive);
            livePill.classList.toggle('is-closed', !isLive);
        }
        if (liveTxt) liveTxt.textContent = statusText;

        const tPx = Number(liveCache.prices[sym]) || 0;
        const tPrev = Number(liveCache.prevCloses[sym]) || 0;
        const shortName = (sym === 'TXF' && twNight) ? '台指夜' : def.short;
        if (taiexValEl) {
            taiexValEl.textContent = tPx > 0 ? `${shortName} ${fmtMarketNum(tPx, def.decimals)}` : `${shortName} --`;
        }
        if (taiexChgEl) {
            if (tPx > 0 && tPrev > 0) {
                const diff = tPx - tPrev;
                const pct = (diff / tPrev) * 100;
                const cls = diff > 0 ? 'hm-up' : (diff < 0 ? 'hm-down' : 'hm-flat');
                const arrow = diff > 0 ? '▲+' : (diff < 0 ? '▼' : '');
                const diffStr = def.decimals === 0 ? Math.round(diff).toLocaleString('zh-TW') : Number(diff).toFixed(def.decimals);
                taiexChgEl.className = cls;
                taiexChgEl.textContent = `${arrow}${diffStr} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
            } else {
                taiexChgEl.className = 'hm-flat';
                taiexChgEl.textContent = '';
            }
        }
        renderPinnedGrid();
    }

    function getPinnedSymbols() {
        const raw = (typeof themeSettings === 'object' && themeSettings && Array.isArray(themeSettings.heroMarketPinnedSymbols))
            ? themeSettings.heroMarketPinnedSymbols
            : [];
        const enabledSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
        return raw.filter(s => enabledSyms.includes(s)).slice(0, 8);
    }

    function isAutoDayHoldingsEnabled() {
        return !(typeof themeSettings === 'object' && themeSettings && themeSettings.heroMarketAutoDayHoldings === false);
    }

    function isPinnedDisplayActive() {
        const pinned = getPinnedSymbols();
        if (!pinned.length) return false;
        if (typeof themeSettings === 'object' && themeSettings && themeSettings.heroMarketForceHoldingsMode) return false;
        if (isAutoDayHoldingsEnabled() && isTaiwanMarketOpen()) return false;
        return true;
    }

    function togglePinnedSymbol(sym) {
        if (typeof themeSettings !== 'object' || !themeSettings) return;
        const cur = getPinnedSymbols();
        const idx = cur.indexOf(sym);
        if (idx >= 0) {
            cur.splice(idx, 1);
        } else {
            if (cur.length >= 8) {
                if (typeof showToast === 'function') showToast('加上台股主位最多可同時釘選 9 個指數（1+8），請先取消一個再加入', 'info');
                return;
            }
            cur.push(sym);
            // 使用者主動新釘選指數時，立即切換回釘選顯示模式，所見即所得
            themeSettings.heroMarketForceHoldingsMode = false;
        }
        themeSettings.heroMarketPinnedSymbols = cur;
        if (typeof saveThemeSettings === 'function') saveThemeSettings();
        renderAnchor();
        slides = buildSlides();
        renderViewport();
        if (isPinnedDisplayActive()) clearSlideTimer();
        else scheduleNextSlide(getStayMs());
        if (drawerOpen) renderDrawer();
    }

    function clearPinnedSymbols() {
        if (typeof themeSettings !== 'object' || !themeSettings) return;
        themeSettings.heroMarketPinnedSymbols = [];
        themeSettings.heroMarketForceHoldingsMode = false;
        if (typeof saveThemeSettings === 'function') saveThemeSettings();
        renderAnchor();
        slides = buildSlides();
        renderViewport();
        scheduleNextSlide(getStayMs());
        if (drawerOpen) renderDrawer();
    }

    function setAutoDayHoldings(val) {
        if (typeof themeSettings !== 'object' || !themeSettings) return;
        themeSettings.heroMarketAutoDayHoldings = !!val;
        if (typeof saveThemeSettings === 'function') saveThemeSettings();
        renderAnchor();
        slides = buildSlides();
        renderViewport();
        if (isPinnedDisplayActive()) clearSlideTimer();
        else scheduleNextSlide(getStayMs());
        if (drawerOpen) renderDrawer();
    }

    function toggleForceHoldingsMode() {
        if (typeof themeSettings !== 'object' || !themeSettings) return;
        themeSettings.heroMarketForceHoldingsMode = !themeSettings.heroMarketForceHoldingsMode;
        if (typeof saveThemeSettings === 'function') saveThemeSettings();
        renderAnchor();
        slides = buildSlides();
        renderViewport();
        if (isPinnedDisplayActive()) clearSlideTimer();
        else scheduleNextSlide(getStayMs());
        if (drawerOpen) renderDrawer();
    }

    function renderPinnedGrid() {
        const bar = document.getElementById('heroMarketBar');
        const wrap = document.getElementById('heroMarketWrap');
        const mainPinnedEl = document.getElementById('heroMarketMainPinned');
        const grid = document.getElementById('heroMarketPinnedGrid');
        const hgTrack = document.getElementById('heroMarketHourglassTrack');
        const hgProg = document.getElementById('heroMarketHourglassProg');
        if (!bar || !grid) return;

        const pinnedActive = isPinnedDisplayActive();
        const pinned = pinnedActive ? getPinnedSymbols() : [];
        const mainSlots = pinned.slice(0, 2);   // 第 1 列大字固定（加左側台股＝共 3 個）
        const extSlots = pinned.slice(2, 8);    // 第 2～3 列延伸網格（最多 6 個，共 9 個）

        const hasMain = mainSlots.length > 0;
        const hasExt = extSlots.length > 0;
        bar.classList.toggle('has-pinned-main', hasMain);
        bar.classList.toggle('has-pinned-grid', hasExt);
        if (wrap) {
            wrap.classList.toggle('has-pinned-main', hasMain);
            wrap.classList.toggle('has-pinned-grid', hasExt);
        }
        const rxVal = hasExt ? '18' : '25';
        if (hgTrack) { hgTrack.setAttribute('rx', rxVal); hgTrack.setAttribute('ry', rxVal); }
        if (hgProg) { hgProg.setAttribute('rx', rxVal); hgProg.setAttribute('ry', rxVal); }

        const twNight = isTaiwanNightSession();

        // 渲染第 1 列右側 2 個大字固定重點指數
        if (mainPinnedEl) {
            if (!hasMain) {
                mainPinnedEl.innerHTML = '';
            } else {
                mainPinnedEl.innerHTML = mainSlots.map(sym => {
                    const def = getGlobalDef(sym);
                    const px = Number(liveCache.prices[sym]) || 0;
                    const prev = Number(liveCache.prevCloses[sym]) || 0;
                    const diff = (px > 0 && prev > 0) ? (px - prev) : 0;
                    const pct = (px > 0 && prev > 0) ? (diff / prev) * 100 : 0;
                    const cls = diff > 0 ? 'hm-up' : (diff < 0 ? 'hm-down' : 'hm-flat');
                    const arrow = diff > 0 ? '▲+' : (diff < 0 ? '▼' : '');
                    const label = (sym === 'TXF' && twNight) ? '台指夜' : def.short;
                    const diffStr = def.decimals === 0 ? Math.round(diff).toLocaleString('zh-TW') : Number(diff).toFixed(def.decimals);
                    const chgText = (px > 0 && prev > 0) ? `${arrow}${diffStr} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)` : '--';
                    return `<div class="hm-main-slot" title="${esc(def.label || label)}（第一列固定顯示）">
                        <span class="hm-main-slot-name">${esc(label)}</span>
                        <span class="hm-main-slot-px">${esc(fmtMarketNum(px, def.decimals))}</span>
                        <span class="${cls}">${esc(chgText)}</span>
                    </div>`;
                }).join('');
            }
        }

        // 渲染下方延伸列（第 2～3 列）
        if (!hasExt) {
            grid.innerHTML = '';
            return;
        }
        const cols = extSlots.length <= 2 ? extSlots.length : 3;
        grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        grid.innerHTML = extSlots.map(sym => {
            const def = getGlobalDef(sym);
            const px = Number(liveCache.prices[sym]) || 0;
            const prev = Number(liveCache.prevCloses[sym]) || 0;
            const diff = (px > 0 && prev > 0) ? (px - prev) : 0;
            const pct = (px > 0 && prev > 0) ? (diff / prev) * 100 : 0;
            const cls = diff > 0 ? 'hm-up' : (diff < 0 ? 'hm-down' : 'hm-flat');
            const arrow = diff > 0 ? '▲+' : (diff < 0 ? '▼' : '');
            const label = (sym === 'TXF' && twNight) ? '台指夜' : def.short;
            const pctStr = (px > 0 && prev > 0) ? `${arrow}${pct.toFixed(2)}%` : '--';
            return `<div class="hm-pin-chip mono" title="${esc(def.label || label)}（延伸列固定）">
                <span class="hm-pin-chip-l">
                    <span class="hm-pin-name">${esc(label)}</span>
                    <span class="hm-pin-px">${esc(fmtMarketNum(px, def.decimals))}</span>
                </span>
                <span class="hm-pin-chip-r">
                    <span class="${cls}">${esc(pctStr)}</span>
                    <button type="button" class="hm-pin-unpin" title="從跑馬燈移除" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.togglePinnedSymbol('${sym}')">×</button>
                </span>
            </div>`;
        }).join('');
    }

    function buildSlides() {
        const out = [];
        const totalMktVal = holdings.reduce((s, h) => s + h.mktVal, 0);
        const totalGrossCost = holdings.reduce((s, h) => s + h.grossCost, 0);
        const totalTodayPnl = holdings.reduce((s, h) => s + h.todayPnl, 0);
        const hasPrev = holdings.some(h => h.prevClose > 0);
        const prevTotalVal = holdings.reduce((s, h) => s + (h.prevClose > 0 ? h.shares * h.prevClose : h.mktVal), 0);
        const todayPct = (hasPrev && prevTotalVal > 0) ? (totalTodayPnl / prevTotalVal) * 100 : 0;
        const totalPnl = holdings.reduce((s, h) => s + h.totalPnl, 0);
        const totalRetPct = totalGrossCost > 0 ? (totalPnl / totalGrossCost) * 100 : 0;

        // 整理全球即時市場項目（台股盤中自動持股模式時改排於持股之後，優先播報投組與個股損益）
        const globalSlides = [];
        const activeAnchorSym = resolveAnchorSymbol();
        const pinnedSyms = getPinnedSymbols();
        const enabledGlobalSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
        enabledGlobalSyms.forEach(sym => {
            if (sym === activeAnchorSym || pinnedSyms.includes(sym)) return; // 左側錨點或已釘選至多列跑馬燈則不重複輪播
            const px = Number(liveCache.prices[sym]) || 0;
            if (!(px > 0)) return;
            const prev = Number(liveCache.prevCloses[sym]) || 0;
            const def = getGlobalDef(sym);
            const diff = prev > 0 ? (px - prev) : 0;
            const pct = prev > 0 ? (diff / prev) * 100 : 0;
            const cls = diff > 0 ? 'hm-up' : (diff < 0 ? 'hm-down' : 'hm-flat');
            const arrow = diff > 0 ? '▲+' : (diff < 0 ? '▼' : '');
            const diffStr = def.decimals === 0 ? Math.round(diff).toLocaleString('zh-TW') : Number(diff).toFixed(def.decimals);
            const tagLabel = sym === 'TXF' ? (isTaiwanNightSession() ? '台指夜盤' : '台指期') : (def.group === '美股' ? '美股盤' : (def.group === '台灣' ? '台股大盤' : '國際盤'));
            globalSlides.push({
                tag: tagLabel,
                code: def.short,
                text: '',
                val: fmtMarketNum(px, def.decimals),
                cls: prev > 0 ? cls : 'hm-flat',
                sub: prev > 0 ? `${arrow}${diffStr} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)` : ''
            });
        });
        const holdingsFirst = isTaiwanMarketOpen() && isAutoDayHoldingsEnabled();
        if (!holdingsFirst) {
            out.push(...globalSlides);
        }

        // 方案 A：投組拆成兩則輪播（每則留白充足、完全對齊 SYS_07 含息口徑且零裁字）
        if (totalMktVal > 0) {
            const todayCls = totalTodayPnl > 0 ? 'hm-up' : (totalTodayPnl < 0 ? 'hm-down' : 'hm-flat');
            const totCls = totalPnl > 0 ? 'hm-up' : (totalPnl < 0 ? 'hm-down' : 'hm-flat');
            out.push({
                tag: '投組今日',
                code: '',
                text: '',
                val: hasPrev ? `${fmtSignedMoney(totalTodayPnl)} (${todayPct >= 0 ? '+' : ''}${todayPct.toFixed(2)}%)` : `$${(totalMktVal / 10000).toFixed(1)}萬`,
                cls: hasPrev ? todayCls : 'hm-flat',
                sub: `· 總市值 $${(totalMktVal / 10000).toFixed(1)}萬`
            });
            if (totalGrossCost > 0) {
                out.push({
                    tag: '投組含息',
                    code: '',
                    text: '',
                    val: `${fmtWan(totalPnl)} (${totalRetPct >= 0 ? '+' : ''}${totalRetPct.toFixed(1)}%)`,
                    cls: totCls,
                    sub: '· 含息稅後 (對齊SYS_07)'
                });
            }
        }

        if (isTopMoverEnabled()) {
            const withPrev = holdings.filter(h => h.price > 0 && h.prevClose > 0);
            if (withPrev.length >= 2) {
                const sortedByPct = [...withPrev].sort((a, b) => b.dayPct - a.dayPct);
                const best = sortedByPct[0];
                const worst = sortedByPct[sortedByPct.length - 1];
                const bestPct = `${best.dayPct >= 0 ? '+' : ''}${best.dayPct.toFixed(2)}%`;
                const worstPct = `${worst.dayPct >= 0 ? '+' : ''}${worst.dayPct.toFixed(2)}%`;
                const isShock = worst.dayPct <= -3;
                out.push({
                    tag: '今日焦點',
                    code: '',
                    text: '',
                    val: `▲ ${best.code} ${bestPct} ｜ ▼ ${worst.code} ${worstPct}`,
                    cls: isShock ? 'hm-down' : (best.dayPct > 0 ? 'hm-up' : 'hm-flat'),
                    sub: isShock ? '單檔跌逾3%' : '盤面強弱',
                    urgent: isShock
                });
            }
        }

        holdings.slice(0, 12).forEach(h => {
            if (!(h.price > 0)) return;
            const cls = h.dayDiff > 0 ? 'hm-up' : (h.dayDiff < 0 ? 'hm-down' : 'hm-flat');
            const arrow = h.dayDiff > 0 ? '▲+' : (h.dayDiff < 0 ? '▼' : '');
            const diffStr = `${arrow}${h.dayDiff.toFixed(2)}`;
            const pctStr = `${h.dayPct >= 0 ? '+' : ''}${h.dayPct.toFixed(2)}%`;
            const valStr = h.prevClose > 0
                ? `昨$${h.prevClose.toFixed(2)} → 現$${h.price.toFixed(2)} ${diffStr} (${pctStr})`
                : `現$${h.price.toFixed(2)}`;
            out.push({
                tag: '持股',
                code: h.code,
                text: '',
                val: valStr,
                cls,
                sub: h.prevClose > 0 ? `今 ${fmtSignedMoney(h.todayPnl)}` : `含息 ${fmtWan(h.totalPnl)}`,
                urgent: h.prevClose > 0 && h.dayPct <= -3
            });
        });

        if (holdingsFirst && globalSlides.length) {
            // 台股盤中僅附帶台指期於持股輪播尾端，避免被一堆美股/國際休市指數洗版
            const txfOnly = globalSlides.filter(s => s.code === '台指期' || s.tag === '台指期');
            out.push(...(txfOnly.length ? txfOnly : globalSlides.slice(0, 2)));
        }

        return out;
    }

    function renderViewport() {
        const vp = document.getElementById('heroMarketViewport');
        if (!vp) return;
        if (!slides.length) {
            vp.innerHTML = '<div class="hm-item is-active"><span class="hm-tag">股市行情</span><span>點擊立即同步最新大盤與持股現價</span></div>';
            return;
        }
        if (curIdx >= slides.length) curIdx = 0;
        vp.innerHTML = slides.map((s, i) => `
            <div class="hm-item ${i === curIdx ? 'is-active' : ''}">
                <span class="hm-tag">${esc(s.tag)}</span>
                ${s.code ? `<span class="hm-code mono">${esc(s.code)}</span>` : ''}
                ${s.text ? `<span class="hm-text">${esc(maskText(s.text))}</span>` : ''}
                <span class="hm-val mono ${s.cls}">${esc(maskText(s.val))}</span>
                ${s.sub ? `<span class="hm-sub mono">${esc(maskText(s.sub))}</span>` : ''}
            </div>
        `).join('');
        syncMarketUrgentGlow();
        if (window.innerWidth > 980 && window.innerHeight > 540) {
            requestAnimationFrame(() => {
                let maxW = 0;
                vp.querySelectorAll('.hm-item').forEach((it) => {
                    if (it.scrollWidth > maxW) maxW = it.scrollWidth;
                });
                const cap = Math.max(320, Math.min(window.innerWidth - 320, 740));
                if (maxW > 0) vp.style.minWidth = `${Math.min(maxW + 14, cap)}px`;
            });
        } else {
            vp.style.minWidth = '';
        }
    }

    function renderDrawer() {
        const globalsEl = document.getElementById('heroMarketDrawerGlobals');
        const kpisEl = document.getElementById('heroMarketDrawerKpis');
        const listEl = document.getElementById('heroMarketDrawerList');
        const updEl = document.getElementById('heroMarketUpdatedAt');
        if (!kpisEl || !listEl) return;

        const isOpen = isGlobalMarketActive();
        const pinBarEl = document.getElementById('heroMarketDrawerPinBar');
        const pinnedSyms = getPinnedSymbols();
        const pinnedActive = isPinnedDisplayActive();
        const autoDayHoldings = isAutoDayHoldingsEnabled();
        const anchorSym = resolveAnchorSymbol();
        const anchorDef = getGlobalDef(anchorSym);
        const anchorTitle = (anchorSym === 'TXF' && isTaiwanNightSession()) ? '台指夜' : anchorDef.short;
        if (pinBarEl) {
            const slot2Sym = pinnedSyms[0] || '';
            const slot3Sym = pinnedSyms[1] || '';
            const slot2Name = slot2Sym ? ((slot2Sym === 'TXF' && isTaiwanNightSession()) ? '台指夜' : getGlobalDef(slot2Sym).short) : '';
            const slot3Name = slot3Sym ? ((slot3Sym === 'TXF' && isTaiwanNightSession()) ? '台指夜' : getGlobalDef(slot3Sym).short) : '';
            const extCount = Math.max(0, pinnedSyms.length - 2);
            const modeBadge = pinnedActive
                ? `<span style="color:#b45309;font-weight:800;">● 目前：📌 鎖定指數看盤（已暫停個股跑馬燈）</span>`
                : (pinnedSyms.length && autoDayHoldings && isTaiwanMarketOpen()
                    ? `<span style="color:#15803d;font-weight:800;">● 目前：☀️ 台股開盤自動切回持股跑馬燈</span>`
                    : `<span style="color:#15803d;font-weight:800;">● 目前：📈 持股損益輪播模式</span>`);
            pinBarEl.innerHTML = `
                <div class="hm-d-pin-slots">
                    <span style="font-weight:800;color:#1e293b;">頂部主列：</span>
                    <span class="hm-d-slot-pill is-tw" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.cycleAnchor()" title="點擊切換左側台股大盤">主1: ${esc(anchorTitle)} ↻</span>
                    ${slot2Sym
                        ? `<span class="hm-d-slot-pill is-filled">★ 主2: ${esc(slot2Name)} <button type="button" class="hm-d-slot-x" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.togglePinnedSymbol('${slot2Sym}')">×</button></span>`
                        : `<span class="hm-d-slot-pill is-empty">主2: 點下方卡片加入</span>`}
                    ${slot3Sym
                        ? `<span class="hm-d-slot-pill is-filled">★ 主3: ${esc(slot3Name)} <button type="button" class="hm-d-slot-x" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.togglePinnedSymbol('${slot3Sym}')">×</button></span>`
                        : `<span class="hm-d-slot-pill is-empty">主3: 點下方卡片加入</span>`}
                    ${extCount > 0 ? `<span style="font-size:10.5px;color:#047857;font-weight:800;">＋ 延伸列 ${extCount} 個</span>` : ''}
                </div>
                <div class="hm-d-pin-controls">
                    <div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px;">
                        ${modeBadge}
                        <label class="hm-d-auto-chk" onclick="event.stopPropagation()">
                            <input type="checkbox" ${autoDayHoldings ? 'checked' : ''} onchange="window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.setAutoDayHoldings(this.checked)" />
                            <span>☀️ 台股開盤 (09:00–13:30) 自動切回持股跑馬燈</span>
                        </label>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        ${pinnedSyms.length ? `<button type="button" class="hm-d-mode-btn" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.toggleForceHoldingsMode()">${pinnedActive ? '🔄 切回持股輪播' : '📌 恢復釘選指數'}</button>` : ''}
                        ${pinnedSyms.length ? `<button type="button" class="hm-d-pin-clear" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.clearPinnedSymbols()">清空釘選</button>` : ''}
                    </div>
                </div>
            `;
        }
        if (globalsEl) {
            const enabledSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
            globalsEl.innerHTML = enabledSyms.map(sym => {
                const def = getGlobalDef(sym);
                const px = Number(liveCache.prices[sym]) || 0;
                const prev = Number(liveCache.prevCloses[sym]) || 0;
                const diff = (px > 0 && prev > 0) ? (px - prev) : 0;
                const pct = (px > 0 && prev > 0) ? (diff / prev) * 100 : 0;
                const cls = diff > 0 ? 'hm-d-up' : (diff < 0 ? 'hm-d-down' : '');
                const arrow = diff > 0 ? '▲+' : (diff < 0 ? '▼' : '');
                const pctStr = (px > 0 && prev > 0) ? `${arrow}${pct.toFixed(2)}%` : (sym === 'TXF' ? '待刷新' : '待刷新');
                const titleLbl = (sym === 'TXF' && isTaiwanNightSession()) ? '台指期(夜)' : def.short;
                const pinIdx = pinnedSyms.indexOf(sym);
                const isMain = (pinIdx === 0 || pinIdx === 1);
                const isExt = (pinIdx >= 2);
                const tickDir = lastTickDir[sym] || 0;
                const tickCls = tickDir > 0 ? ' hm-tick-up' : (tickDir < 0 ? ' hm-tick-down' : '');
                const cardCls = (isMain ? ' is-pinned-main' : (isExt ? ' is-pinned-ext' : '')) + tickCls;
                const badgeHtml = isMain
                    ? `<span class="hm-d-pin-badge-main">★ 主列${pinIdx + 2}</span>`
                    : (isExt ? `<span class="hm-d-pin-badge-ext">📌 延伸列</span>` : `<span style="opacity:0.65;">${esc(def.group || '')}</span>`);
                return `<div class="hm-d-kpi${cardCls}" style="padding:6px 8px; cursor:pointer;" onclick="event.stopPropagation(); window.HeroMarketTickerEngine && window.HeroMarketTickerEngine.togglePinnedSymbol('${sym}')" title="${pinIdx >= 0 ? '點擊取消釘選' : '點擊加入頂部主列（前2個固定第一列，第3個起排延伸列）'}">
                    <div class="hm-d-kpi-lbl" style="display:flex; justify-content:space-between; align-items:center; gap:4px;"><span>${esc(titleLbl)}</span>${badgeHtml}</div>
                    <div class="hm-d-kpi-val mono" style="font-size:12.5px;">${esc(fmtMarketNum(px, def.decimals))}</div>
                    <div class="mono ${cls}" style="font-size:10.5px;">${esc(pctStr)}</div>
                </div>`;
            }).join('');
        }
        if (updEl) {
            const baseStamp = liveCache.updatedAt
                ? `${liveCache.updatedAt}${isOpen ? '' : ' · 休市靜止'}`
                : (isOpen ? '盤中即時' : '休市快照');
            if (drawerOpen && isOpen) {
                const effSec = getDrawerPollSec();
                const elapsed = lastPollEndMs ? Math.floor((Date.now() - lastPollEndMs) / 1000) : 0;
                const remain = Math.max(0, effSec - elapsed);
                const cdTxt = pollInFlight ? '更新中...' : (remain > 0 ? `${remain}s後更新` : '即將更新');
                const chkTxt = lastCheckedClock ? ` · 檢核 ${lastCheckedClock}` : '';
                updEl.innerHTML = `<span class="hm-live-dot"></span>${esc(baseStamp)}${esc(chkTxt)} · <b style="color:#15803d;">${cdTxt}</b>`;
            } else {
                updEl.textContent = baseStamp;
            }
        }

        const totalMktVal = holdings.reduce((s, h) => s + h.mktVal, 0);
        const totalGrossCost = holdings.reduce((s, h) => s + h.grossCost, 0);
        const totalTodayPnl = holdings.reduce((s, h) => s + h.todayPnl, 0);
        const hasPrev = holdings.some(h => h.prevClose > 0);
        const prevTotalVal = holdings.reduce((s, h) => s + (h.prevClose > 0 ? h.shares * h.prevClose : h.mktVal), 0);
        const todayPct = (hasPrev && prevTotalVal > 0) ? (totalTodayPnl / prevTotalVal) * 100 : 0;
        const totalPnl = holdings.reduce((s, h) => s + h.totalPnl, 0);
        const totalRetPct = totalGrossCost > 0 ? (totalPnl / totalGrossCost) * 100 : 0;

        const dayCls = totalTodayPnl > 0 ? 'hm-d-up' : (totalTodayPnl < 0 ? 'hm-d-down' : '');
        const totCls = totalPnl > 0 ? 'hm-d-up' : (totalPnl < 0 ? 'hm-d-down' : '');

        kpisEl.innerHTML = `
            <div class="hm-d-kpi">
                <div class="hm-d-kpi-lbl">投資組合總市值</div>
                <div class="hm-d-kpi-val mono">${esc(maskText(`$${Math.round(totalMktVal).toLocaleString('zh-TW')}`))}</div>
            </div>
            <div class="hm-d-kpi">
                <div class="hm-d-kpi-lbl">今日預估損益</div>
                <div class="hm-d-kpi-val mono ${dayCls}">${esc(hasPrev ? maskText(`${fmtSignedMoney(totalTodayPnl)} (${todayPct >= 0 ? '+' : ''}${todayPct.toFixed(2)}%)`) : '待刷新報價')}</div>
            </div>
            <div class="hm-d-kpi">
                <div class="hm-d-kpi-lbl">含息稅後總損益 (SYS_07)</div>
                <div class="hm-d-kpi-val mono ${totCls}">${esc(totalGrossCost > 0 ? maskText(`${fmtSignedMoney(totalPnl)} (${totalRetPct >= 0 ? '+' : ''}${totalRetPct.toFixed(1)}%)`) : '--')}</div>
            </div>
        `;

        if (!holdings.length) {
            listEl.innerHTML = '<div style="font-size:12px;color:#78716c;padding:8px;text-align:center;">尚無 SYS_07 既有持股資料</div>';
            return;
        }
        listEl.innerHTML = holdings.map(h => {
            const dCls = h.dayDiff > 0 ? 'hm-d-up' : (h.dayDiff < 0 ? 'hm-d-down' : '');
            const tCls = h.totalPnl > 0 ? 'hm-d-up' : (h.totalPnl < 0 ? 'hm-d-down' : '');
            const arrow = h.dayDiff > 0 ? '▲+' : (h.dayDiff < 0 ? '▼' : '');
            const hTick = lastTickDir[h.code] || 0;
            const hTickCls = hTick > 0 ? ' hm-tick-up' : (hTick < 0 ? ' hm-tick-down' : '');
            return `
                <div class="hm-d-row${hTickCls}">
                    <div class="hm-d-row-l">
                        <div class="hm-d-row-l-main">
                            <span class="hm-d-code mono">${esc(h.code)}</span>
                            <span class="mono" style="color:#475569;font-size:10.5px;white-space:nowrap;">${Math.round(h.shares).toLocaleString('zh-TW')}股</span>
                            <span class="mono" style="color:#64748b;font-size:10px;white-space:nowrap;">均$${h.avgNetCost.toFixed(2)}</span>
                        </div>
                        <button type="button" class="ht-drawer-jump-btn" title="前往 SYS_07 持股明細" onclick="event.stopPropagation(); window.HeroTickerJumpToSystem && window.HeroTickerJumpToSystem('SYS_07')">↗</button>
                    </div>
                    <div class="hm-d-row-mid mono">
                        <span style="color:#0f172a;font-size:12.5px;">現$${h.price > 0 ? h.price.toFixed(2) : '--'}${h.prevClose > 0 ? `<span style="color:#94a3b8;font-size:10px;font-weight:600;margin-left:4px;">昨$${h.prevClose.toFixed(2)}</span>` : ''}</span>
                        ${h.prevClose > 0 ? `<span class="${dCls}" style="font-size:11px;">${arrow}${h.dayDiff.toFixed(2)} (${h.dayPct >= 0 ? '+' : ''}${h.dayPct.toFixed(2)}%)</span>` : ''}
                    </div>
                    <div class="hm-d-row-r mono">
                        <span class="${h.prevClose > 0 ? dCls : tCls}">${esc(maskText(h.prevClose > 0 ? `今 ${fmtSignedMoney(h.todayPnl)}` : `含息 ${fmtWan(h.totalPnl)}`))}</span>
                        <span class="${tCls}" style="opacity:0.95;">${esc(maskText(`含息 ${fmtWan(h.totalPnl)}`))}</span>
                    </div>
                </div>
            `;
        }).join('');
    }

    function clearSlideTimer() {
        if (slideTimer) { clearTimeout(slideTimer); slideTimer = null; }
    }

    function syncMarketUrgentGlow() {
        const bar = document.getElementById('heroMarketBar');
        if (!bar) return;
        const cur = slides[curIdx];
        bar.classList.toggle('is-urgent-glow', !!(cur && cur.urgent));
    }

    function stepSlide(delta) {
        const vp = document.getElementById('heroMarketViewport');
        if (!vp || slides.length <= 1) return;
        const items = vp.querySelectorAll('.hm-item');
        if (items.length <= 1) return;
        clearSlideTimer();
        const prev = items[curIdx];
        curIdx = (curIdx + (delta || 1) + items.length) % items.length;
        const next = items[curIdx];
        items.forEach(el => el.classList.remove('is-exit', 'is-active'));
        if (prev && prev !== next) prev.classList.add('is-exit');
        void next.offsetWidth;
        next.classList.add('is-active');
        syncMarketUrgentGlow();
        scheduleNextSlide(getStayMs());
    }

    function scheduleNextSlide(initialDelay) {
        clearSlideTimer();
        if (!enabled || !heroActive || hovered || document.hidden || isPinnedDisplayActive() || slides.length <= 1) return;
        const stayMs = getStayMs();
        slideTimer = setTimeout(() => {
            stepSlide(1);
        }, typeof initialDelay === 'number' ? initialDelay : stayMs);
    }

    function syncHourglassBorder(restartFlash) {
        const bar = document.getElementById('heroMarketBar');
        const prog = document.getElementById('heroMarketHourglassProg');
        if (!bar || !prog) return;
        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
        const shouldRun = enabled && heroActive && unlocked && !document.hidden && pollSec > 0 && isGlobalMarketActive();
        if (!shouldRun) {
            bar.classList.remove('is-hg-active', 'is-hg-flash');
            prog.style.animation = 'none';
            return;
        }
        const dur = Math.max(30, pollSec);
        bar.style.setProperty('--hm-poll-dur', dur + 's');
        bar.classList.add('is-hg-active');
        if (restartFlash || !prog.style.animation || prog.style.animation === 'none') {
            prog.style.animation = 'none';
            void prog.getBoundingClientRect();
            prog.style.animation = `hmBorderDrain ${dur}s linear infinite`;
        }
        if (restartFlash) {
            bar.classList.remove('is-hg-flash');
            void bar.offsetWidth;
            bar.classList.add('is-hg-flash');
            setTimeout(() => bar.classList.remove('is-hg-flash'), 480);
        }
    }

    function getDrawerPollSec() {
        const base = (pollSec && pollSec > 0) ? pollSec : 30;
        return Math.max(15, Math.min(30, base));
    }

    function stopDrawerLiveLoop() {
        if (drawerLiveTimer) { clearInterval(drawerLiveTimer); drawerLiveTimer = null; }
    }

    function startDrawerLiveLoop() {
        stopDrawerLiveLoop();
        if (!drawerOpen || !enabled || !heroActive || document.hidden) return;
        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
        if (!unlocked) return;
        // 展開即時看板時，若距離上次更新已逾 15 秒則立即靜默刷新一次
        if (isGlobalMarketActive() && (!lastPollEndMs || (Date.now() - lastPollEndMs) >= 15000)) {
            pollNow(false);
        }
        drawerLiveTimer = setInterval(() => {
            if (!drawerOpen || document.hidden || !heroActive) {
                stopDrawerLiveLoop();
                return;
            }
            const isOpenNow = isGlobalMarketActive();
            const updEl = document.getElementById('heroMarketUpdatedAt');
            if (updEl && isOpenNow) {
                const effSec = getDrawerPollSec();
                const elapsed = lastPollEndMs ? Math.floor((Date.now() - lastPollEndMs) / 1000) : effSec;
                const remain = Math.max(0, effSec - elapsed);
                const baseStamp = liveCache.updatedAt || '盤中即時';
                const cdTxt = pollInFlight ? '更新中...' : (remain > 0 ? `${remain}s後更新` : '即將更新');
                const chkTxt = lastCheckedClock ? ` · 檢核 ${lastCheckedClock}` : '';
                updEl.innerHTML = `<span class="hm-live-dot"></span>${esc(baseStamp)}${esc(chkTxt)} · <b style="color:#15803d;">${cdTxt}</b>`;
                if (!pollInFlight && remain <= 0) {
                    pollNow(false);
                }
            }
        }, 1000);
    }

    function syncPollTimer() {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
        syncHourglassBorder(false);
        if (!enabled || !heroActive || document.hidden || pollSec <= 0) return;
        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
        if (!unlocked) return;
        if (isGlobalMarketActive() && !liveCache._intradayBootPolled) {
            liveCache._intradayBootPolled = true;
            setTimeout(() => pollNow(false), 1200);
        }
        pollTimer = setInterval(() => {
            renderAnchor();
            if (isGlobalMarketActive()) {
                pollNow(false);
            } else {
                syncHourglassBorder(false);
            }
        }, Math.max(30, pollSec) * 1000);
    }

    async function resolveSharedGasUrl(sys07, sys09) {
        let url = '';
        try {
            if (typeof readModuleDataFromStorage === 'function' && typeof MODULE_STORAGE_KEYS === 'object') {
                const raw = await readModuleDataFromStorage('shared_gas_proxy_url', MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                if (typeof raw === 'string') url = raw.trim();
                else if (raw && typeof raw.url === 'string') url = raw.url.trim();
            }
        } catch (e) {}
        if (!url) {
            try {
                const ls = localStorage.getItem(MODULE_STORAGE_KEYS.shared_gas_proxy_url);
                if (ls && ls.trim().startsWith('http')) url = ls.trim();
            } catch (e) {}
        }
        return url ||
            (sys07 && typeof sys07.customQuoteProxyUrl === 'string' && sys07.customQuoteProxyUrl.trim()) ||
            (sys09 && typeof sys09.customQuoteProxyUrl === 'string' && sys09.customQuoteProxyUrl.trim()) ||
            (typeof DEFAULT_SHARED_GAS_PROXY_URL === 'string' ? DEFAULT_SHARED_GAS_PROXY_URL : '');
    }

    async function pollNow(manual) {
        if (pollInFlight || typeof HubAutoQuoteEngine === 'undefined') return;
        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
        if (!unlocked) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

        pollInFlight = true;
        const updEl = document.getElementById('heroMarketUpdatedAt');
        if (manual && updEl) updEl.textContent = '即時報價連線中...';
        try {
            const pre = window.__HUB_LAST_PRELOADED_VALUES || {};
            const enabledGlobalSyms = (typeof getEnabledHeroGlobalMarkets === 'function') ? getEnabledHeroGlobalMarkets() : ['TAIEX'];
            const codes = [...enabledGlobalSyms, ...holdings.map(h => h.code).filter(Boolean)];
            const uniqCodes = Array.from(new Set(codes));
            const gasUrl = await resolveSharedGasUrl(pre.sys07, pre.sys09);
            const isOpen = isTaiwanMarketOpen();

            const priceMap = {};
            const prevCloseMap = {};
            const sourceMap = {};

            // 1. 與 SYS_07 共用同一個 GAS 代理優先抓取（含 &includeIndex=1 直取 TWSE_MIS 大盤＋個股）
            if (gasUrl && gasUrl.startsWith('http') && typeof HubAutoQuoteEngine.fetchBatchFromCustomGas === 'function') {
                try {
                    const gasRes = await HubAutoQuoteEngine.fetchBatchFromCustomGas(gasUrl, uniqCodes, 12500);
                    if (gasRes && gasRes.prices) Object.assign(priceMap, gasRes.prices);
                    if (gasRes && gasRes.prevCloses) Object.assign(prevCloseMap, gasRes.prevCloses);
                    if (gasRes && gasRes.sources) Object.assign(sourceMap, gasRes.sources);
                } catch (e) {}
            }

            // 2. 盤中若仍有缺漏標的或來源為盤後，補查 Yahoo 即時；但今日已握有 TWSE_MIS 即時價的台股標的，絕不退回延遲的 Yahoo 補位
            const todayKeyPre = getTaiwanDateKey();
            const needLiveCodes = uniqCodes.filter(c => {
                const alreadyMisToday = (liveCache.liveDay === todayKeyPre && liveCache.liveSources && liveCache.liveSources[c] === 'MIS' && Number(liveCache.prices[c]) > 0);
                if (isOpen && isTwMarketSymbol(c) && alreadyMisToday && !(priceMap[c] > 0)) return false;
                if (!(priceMap[c] > 0)) return true;
                if (isOpen && /盤後|FinMind/i.test(String(sourceMap[c] || '')) && !alreadyMisToday) return true;
                return false;
            });
            if (needLiveCodes.length > 0 && typeof HubAutoQuoteEngine.fetchPriceFromYahooStaggered === 'function') {
                await Promise.all(needLiveCodes.map(async (code, idx) => {
                    if (idx > 0) await new Promise(r => setTimeout(r, idx * 140));
                    try {
                        const yh = await HubAutoQuoteEngine.fetchPriceFromYahooStaggered(code, 5500);
                        if (yh && yh.price > 0) {
                            priceMap[code] = yh.price;
                            if (yh.prevClose > 0) prevCloseMap[code] = yh.prevClose;
                            sourceMap[code] = yh.source || 'Yahoo即時';
                        }
                    } catch (e) {}
                }));
            }

            // 3. 防降級保護：盤中若今日已有即時報價，絕不退回 FinMind/TWSE 昨收覆寫；僅對尚無任何快取的標的補抓盤後
            const todayKey = getTaiwanDateKey();
            const stillMissing = uniqCodes.filter(c => {
                if (priceMap[c] > 0) return false;
                const hasTodayLive = (liveCache.liveDay === todayKey && liveCache.liveFlags && liveCache.liveFlags[c] && Number(liveCache.prices[c]) > 0);
                if (isOpen && hasTodayLive) return false;
                return !(Number(liveCache.prices[c]) > 0);
            });
            if (stillMissing.length > 0) {
                try {
                    const fb = await HubAutoQuoteEngine.fetchBatch(stillMissing, '');
                    if (fb && fb.priceMap) Object.assign(priceMap, fb.priceMap);
                    if (fb && fb.prevCloseMap) Object.assign(prevCloseMap, fb.prevCloseMap);
                    if (fb && fb.sourceMap) Object.assign(sourceMap, fb.sourceMap);
                } catch (e) {}
            }

            if (Object.keys(priceMap).length > 0) {
                const now = new Date();
                const hhmmss = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
                const liveSrc = Object.values(sourceMap).find(s => s && !isEodSource(s));
                const srcTag = (sourceMap['TAIEX'] && !isEodSource(sourceMap['TAIEX'])) ? sourceMap['TAIEX'] : (liveSrc || sourceMap['TAIEX'] || Object.values(sourceMap)[0] || '即時報價');
                ingestQuotes(priceMap, prevCloseMap, `${now.getMonth() + 1}/${now.getDate()} ${hhmmss} · ${srcTag}`, sourceMap);
                if (manual && window.HubRetroAudioEngine) window.HubRetroAudioEngine.playSfx('refresh');
            } else if (manual && updEl) {
                updEl.textContent = liveCache.updatedAt ? `${liveCache.updatedAt}（保留盤中快取）` : '本次未能取得新報價，請稍後重試';
            }
        } catch (e) {
            console.warn('[HeroMarketTickerEngine] 輕量報價更新略過:', e);
        } finally {
            pollInFlight = false;
            lastPollEndMs = Date.now();
            const _chkNow = new Date();
            lastCheckedClock = `${String(_chkNow.getHours()).padStart(2, '0')}:${String(_chkNow.getMinutes()).padStart(2, '0')}:${String(_chkNow.getSeconds()).padStart(2, '0')}`;
            syncHourglassBorder(true);
            if (drawerOpen) renderDrawer();
            setTimeout(() => { lastTickDir = {}; }, 1300);
        }
    }

    function ingestQuotes(priceMap, prevCloseMap, stamp, sourceMap) {
        const todayKey = getTaiwanDateKey();
        if (liveCache.liveDay !== todayKey) {
            liveCache.liveDay = todayKey;
            liveCache.liveFlags = {};
            liveCache.liveSources = {};
        }
        if (!liveCache.liveSources || typeof liveCache.liveSources !== 'object') liveCache.liveSources = {};
        const isOpen = isTaiwanMarketOpen();
        const srcObj = (sourceMap && typeof sourceMap === 'object') ? sourceMap : {};
        let acceptedCount = 0;
        let twBlockedByMisGuard = false;
        let twOfficialAccepted = false;

        if (priceMap && typeof priceMap === 'object') {
            Object.entries(priceMap).forEach(([k, v]) => {
                const num = Number(v);
                if (!(num > 0)) return;
                const src = srcObj[k] || '';
                const incomingIsEod = src ? isEodSource(src) : false;
                const incomingIsOfficialTw = isOfficialTwLiveSource(src);
                const incomingIsYahoo = isYahooFallbackSource(src);
                const isTwSym = isTwMarketSymbol(k);
                const alreadyLiveToday = !!(liveCache.liveFlags[k] && Number(liveCache.prices[k]) > 0);
                const alreadyMisToday = !!(liveCache.liveSources[k] === 'MIS' && Number(liveCache.prices[k]) > 0);

                // 防降級 1：盤中已抓到今日即時價時，禁止盤後/昨收資料覆蓋
                if (isOpen && incomingIsEod && alreadyLiveToday) return;
                // 防降級 2：盤中台股標的若已取得官方 TWSE_MIS / TPEx_MIS 即時價，嚴禁延遲或昨收的 Yahoo_補位 覆蓋
                if (isOpen && isTwSym && alreadyMisToday && !incomingIsOfficialTw) {
                    twBlockedByMisGuard = true;
                    return;
                }
                // 防降級 3：若 Yahoo 傳回的現價恰好等於既有昨收價（開盤前 20 分鐘延遲昨收特徵），且今日已有即時價，直接拒收
                if (isOpen && isTwSym && incomingIsYahoo && alreadyLiveToday && Number(liveCache.prevCloses[k]) > 0 && Math.abs(num - Number(liveCache.prevCloses[k])) < 0.005) {
                    twBlockedByMisGuard = true;
                    return;
                }

                const _oldPx = Number(liveCache.prices[k]) || 0;
                if (_oldPx > 0 && Math.abs(num - _oldPx) > 1e-6) {
                    lastTickDir[k] = num > _oldPx ? 1 : -1;
                }
                liveCache.prices[k] = num;
                if (prevCloseMap && Number(prevCloseMap[k]) > 0) {
                    liveCache.prevCloses[k] = Number(prevCloseMap[k]);
                }
                if (!incomingIsEod && isOpen) {
                    liveCache.liveFlags[k] = true;
                    if (incomingIsOfficialTw && isTwSym) {
                        liveCache.liveSources[k] = 'MIS';
                        twOfficialAccepted = true;
                    }
                }
                acceptedCount++;
            });
        }
        if (stamp && acceptedCount > 0) {
            // 若本次台股被 MIS 鎖定保護（僅更新國際指數），保留 TWSE_MIS 標記不顯示誤導性的 Yahoo_補位
            if (twBlockedByMisGuard && !twOfficialAccepted && /Yahoo/i.test(stamp)) {
                liveCache.updatedAt = stamp.replace(/Yahoo[^·]*/i, 'TWSE_MIS_鎖定(國際已更)');
            } else {
                liveCache.updatedAt = stamp;
            }
        }
        saveCache();
        refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
    }

    function applySettings(tint, isEnabled, nextPollSec) {
        curTint = VALID_TINTS.includes(tint) ? tint : curTint;
        enabled = isEnabled !== false;
        const p = parseInt(nextPollSec, 10);
        pollSec = [0, 30, 60, 180, 300].includes(p) ? p : 30;
        const bar = document.getElementById('heroMarketBar');
        if (bar) {
            VALID_TINTS.forEach(t => bar.classList.remove(`ht-tint-${t}`));
            bar.classList.add(`ht-tint-${curTint}`);
        }
        refresh(window.__HUB_LAST_PRELOADED_VALUES || {});
    }

    function refresh(preloadedValues) {
        const wrap = document.getElementById('heroMarketWrap');
        if (!wrap) return;
        if (typeof themeSettings === 'object' && themeSettings) {
            enabled = themeSettings.heroMarketTickerEnabled !== false;
            const p = parseInt(themeSettings.heroMarketPollSec, 10);
            pollSec = [0, 30, 60, 180, 300].includes(p) ? p : 30;
            const t = themeSettings.heroTickerTint || 'smoke';
            if (VALID_TINTS.includes(t)) {
                curTint = t;
                const bar = document.getElementById('heroMarketBar');
                if (bar) {
                    VALID_TINTS.forEach(k => bar.classList.remove(`ht-tint-${k}`));
                    bar.classList.add(`ht-tint-${curTint}`);
                }
            }
        }
        const unlocked = (typeof isSessionVerifiedUnlocked === 'function') ? isSessionVerifiedUnlocked() : true;
        if (!unlocked || !enabled) {
            wrap.classList.remove('is-ready');
            clearSlideTimer();
            if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            return;
        }
        const pre = preloadedValues || window.__HUB_LAST_PRELOADED_VALUES || {};
        holdings = parseHoldingsFromSys07(pre.sys07, pre.sys07_ui);
        renderAnchor();
        slides = buildSlides();
        wrap.classList.add('is-ready');
        renderViewport();
        if (drawerOpen) renderDrawer();
        scheduleNextSlide(getStayMs() + STAGGER_OFFSET_MS);
        syncPollTimer();
    }

    function toggleDrawer() {
        const d = document.getElementById('heroMarketDrawer');
        if (!d) return;
        drawerOpen = !drawerOpen;
        if (drawerOpen && window.HeroTickerEngine && typeof window.HeroTickerEngine.closeDrawer === 'function') {
            window.HeroTickerEngine.closeDrawer();
        }
        d.classList.toggle('is-open', drawerOpen);
        if (drawerOpen) {
            renderDrawer();
            startDrawerLiveLoop();
            scheduleNextSlide(getStayMs());
        } else {
            stopDrawerLiveLoop();
            scheduleNextSlide(getStayMs());
        }
    }

    function closeDrawer() {
        if (!drawerOpen) return;
        drawerOpen = false;
        stopDrawerLiveLoop();
        const d = document.getElementById('heroMarketDrawer');
        if (d) d.classList.remove('is-open');
        scheduleNextSlide(getStayMs());
    }

    function setHeroActive(isActive) {
        heroActive = !!isActive;
        if (!heroActive) closeDrawer();
        scheduleNextSlide(getStayMs() + STAGGER_OFFSET_MS);
        syncPollTimer();
    }

    function bindEvents() {
        loadCache();
        const wrap = document.getElementById('heroMarketWrap');
        if (wrap) {
            wrap.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; hovered = true; clearSlideTimer(); });
            wrap.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; hovered = false; scheduleNextSlide(getStayMs()); });
            let _mktWheelLock = 0;
            const bar = document.getElementById('heroMarketBar');
            if (bar) {
                bar.addEventListener('wheel', (e) => {
                    if (drawerOpen || slides.length <= 1) return;
                    const now = Date.now();
                    if (now - _mktWheelLock < 220) { e.preventDefault(); return; }
                    _mktWheelLock = now;
                    e.preventDefault();
                    stepSlide(e.deltaY > 0 ? 1 : -1);
                }, { passive: false });
            }
        }
        document.addEventListener('click', (e) => {
            if (!drawerOpen) return;
            const w = document.getElementById('heroMarketWrap');
            if (w && !w.contains(e.target)) closeDrawer();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                clearSlideTimer();
                stopDrawerLiveLoop();
                if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
            } else {
                renderAnchor();
                scheduleNextSlide(getStayMs() + STAGGER_OFFSET_MS);
                syncPollTimer();
                if (drawerOpen) startDrawerLiveLoop();
            }
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents);
    else bindEvents();

    window.HeroMarketTickerEngine = { refresh, toggleDrawer, closeDrawer, setHeroActive, applySettings, ingestQuotes, pollNow, stepSlide, cycleAnchor, togglePinnedSymbol, clearPinnedSymbols, setAutoDayHoldings, toggleForceHoldingsMode };
})();
;

/* --- Extension Block #11 --- */
(function() {
    'use strict';
    if (window.HeroTopDragManager) return;

    const TARGET_MAP = {
        heroTickerWrap: { desk: 'heroTickerPos', mob: 'heroTickerMobY' },
        heroMarketWrap: { desk: 'heroMarketPos', mob: 'heroMarketMobY' }
    };

    function applyPosToEl(elId) {
        const el = document.getElementById(elId);
        const keys = TARGET_MAP[elId];
        if (!el || !keys || typeof themeSettings !== 'object' || !themeSettings) return;

        if (window.innerWidth <= 640) {
            const mobVal = themeSettings[keys.mob];
            const vw = Math.max(320, window.innerWidth);
            const vh = Math.max(420, window.innerHeight);
            const rect = el.getBoundingClientRect();
            const w = rect.width || Math.round(vw * 0.92);
            const h = rect.height || 44;
            if (mobVal && typeof mobVal === 'object' && typeof mobVal.yPct === 'number') {
                el.classList.add('is-free-drag');
                const pxX = Math.max(4, Math.min(vw - Math.min(w, vw - 8) - 4, ((mobVal.xPct || 0) / 100) * vw));
                const pxY = Math.max(44, Math.min(vh - h - 14, (mobVal.yPct / 100) * vh));
                el.style.left = `${Math.round(pxX)}px`;
                el.style.top = `${Math.round(pxY)}px`;
            } else if (typeof mobVal === 'number' && isFinite(mobVal)) {
                el.classList.add('is-free-drag');
                const pxY = Math.max(44, Math.min(vh - h - 14, (mobVal / 100) * vh));
                el.style.left = '6px';
                el.style.top = `${Math.round(pxY)}px`;
            } else {
                el.classList.remove('is-free-drag');
                el.style.left = '';
                el.style.top = '';
            }
            return;
        }

        const posObj = themeSettings[keys.desk];
        if (!posObj || typeof posObj.xPct !== 'number' || typeof posObj.yPct !== 'number') {
            el.classList.remove('is-free-drag');
            el.style.left = '';
            el.style.top = '';
            return;
        }
        el.classList.add('is-free-drag');
        const vw = Math.max(320, window.innerWidth);
        const vh = Math.max(320, window.innerHeight);
        const rect = el.getBoundingClientRect();
        const w = rect.width || 560;
        const h = rect.height || 38;
        const pxX = Math.max(8, Math.min(vw - w - 8, (posObj.xPct / 100) * vw));
        const pxY = Math.max(8, Math.min(vh - h - 8, (posObj.yPct / 100) * vh));
        el.style.left = `${Math.round(pxX)}px`;
        el.style.top = `${Math.round(pxY)}px`;
    }

    function applySavedPositions() {
        Object.keys(TARGET_MAP).forEach(applyPosToEl);
    }

    function resetOne(elId) {
        const keys = TARGET_MAP[elId];
        if (!keys || typeof themeSettings !== 'object' || !themeSettings) return;
        if (window.innerWidth <= 640) themeSettings[keys.mob] = null;
        else themeSettings[keys.desk] = null;
        if (typeof saveThemeSettings === 'function') saveThemeSettings();
        applyPosToEl(elId);
    }

    function bindDrag(elId) {
        const el = document.getElementById(elId);
        if (!el) return;
        const handle = el.querySelector('.ht-drag-handle');
        if (!handle) return;

        let lastTapMs = 0;
        handle.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            resetOne(elId);
        });

        let dragging = false;
        let moved = false;
        let isMob = false;
        let activePointerId = null;
        let startX = 0, startY = 0, origLeft = 0, origTop = 0, boxW = 0, boxH = 0;
        let lastClientX = 0, lastClientY = 0, lastScreenX = 0, lastScreenY = 0;
        let pendingDropPeer = null;

        const onMove = (e) => {
            if (!dragging) return;
            lastClientX = e.clientX;
            lastClientY = e.clientY;
            if (typeof e.screenX === 'number') lastScreenX = e.screenX;
            if (typeof e.screenY === 'number') lastScreenY = e.screenY;

            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!moved && Math.hypot(dx, dy) < 5) return;
            if (!moved) {
                moved = true;
                el.classList.add('is-free-drag');
                el.style.left = `${Math.round(origLeft)}px`;
                el.style.top = `${Math.round(origTop)}px`;
            }
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const curW = Math.min(boxW, vw - 8);
            if (isMob) {
                const nx = Math.max(4, Math.min(vw - curW - 4, origLeft + dx));
                const ny = Math.max(44, Math.min(vh - boxH - 14, origTop + dy));
                el.style.left = `${Math.round(nx)}px`;
                el.style.top = `${Math.round(ny)}px`;
            } else {
                // v2.58：允許桌機拖至視窗邊界並觸發發光跨屏感應區
                const ms = window.FlowMultiScreenEngine;
                let edgeSide = null;
                if (e.clientX <= 46) edgeSide = 'left';
                else if (e.clientX >= vw - 46) edgeSide = 'right';
                pendingDropPeer = null;
                if (ms && typeof ms.findAdjacentScreen === 'function') {
                    if (edgeSide) {
                        const adj = ms.findAdjacentScreen(edgeSide);
                        if (adj) {
                            pendingDropPeer = adj;
                            if (typeof ms.showEdgeDropHint === 'function') ms.showEdgeDropHint(edgeSide, adj);
                        } else if (typeof ms.hideEdgeDropHint === 'function') {
                            ms.hideEdgeDropHint();
                        }
                    } else if (typeof ms.hideEdgeDropHint === 'function') {
                        ms.hideEdgeDropHint();
                    }
                }
                const minL = pendingDropPeer ? -Math.round(curW * 0.35) : 8;
                const maxL = pendingDropPeer ? vw - Math.round(curW * 0.65) : Math.max(8, vw - curW - 8);
                const nx = Math.max(minL, Math.min(maxL, origLeft + dx));
                const ny = Math.max(8, Math.min(Math.max(8, vh - boxH - 8), origTop + dy));
                el.style.left = `${Math.round(nx)}px`;
                el.style.top = `${Math.round(ny)}px`;
            }
        };

        const onUp = (e) => {
            if (!dragging) return;
            dragging = false;
            handle.classList.remove('is-dragging');
            if (activePointerId !== null) {
                try { handle.releasePointerCapture(activePointerId); } catch (_) {}
                activePointerId = null;
            }
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);
            const ms = window.FlowMultiScreenEngine;
            if (ms && typeof ms.hideEdgeDropHint === 'function') ms.hideEdgeDropHint();

            if (moved) {
                window.__HERO_TK_JUST_DRAGGED = true;
                setTimeout(() => { window.__HERO_TK_JUST_DRAGGED = false; }, 180);
                const cx = (e && typeof e.clientX === 'number') ? e.clientX : lastClientX;
                const cy = (e && typeof e.clientY === 'number') ? e.clientY : lastClientY;
                const sx = (e && typeof e.screenX === 'number') ? e.screenX : lastScreenX;
                const sy = (e && typeof e.screenY === 'number') ? e.screenY : lastScreenY;

                // v2.58：放開在發光跨屏感應區或其他螢幕範圍內，立即穩定傳送！
                if (!isMob && ms && typeof ms.transferTickerToScreen === 'function') {
                    const edgeHint = cx <= 46 ? 'left' : (cx >= window.innerWidth - 46 ? 'right' : null);
                    const myId = typeof ms.getMyScreenId === 'function' ? ms.getMyScreenId() : 'center';
                    const hit = pendingDropPeer || (typeof ms.findTargetScreenByPoint === 'function' ? ms.findTargetScreenByPoint(sx, sy, edgeHint) : null);
                    pendingDropPeer = null;
                    if (hit && hit.screenId && hit.screenId !== myId) {
                        const tkKey = (elId === 'heroTickerWrap') ? 'fin' : 'mkt';
                        const yPct = Math.max(3, Math.min(86, (cy / Math.max(200, window.innerHeight)) * 100));
                        ms.transferTickerToScreen(tkKey, hit.screenId, yPct);
                        return;
                    }
                }
                pendingDropPeer = null;
                const rect = el.getBoundingClientRect();
                const xPct = Number(((rect.left / Math.max(1, window.innerWidth)) * 100).toFixed(2));
                const yPct = Number(((rect.top / Math.max(1, window.innerHeight)) * 100).toFixed(2));
                if (document.body.classList.contains('fs-ms-companion') && ms && typeof ms.saveCompanionTickerPos === 'function') {
                    const tkKey = (elId === 'heroTickerWrap') ? 'fin' : 'mkt';
                    ms.saveCompanionTickerPos(tkKey, xPct, yPct);
                    return;
                }
                const keys = TARGET_MAP[elId];
                if (keys && typeof themeSettings === 'object' && themeSettings) {
                    if (isMob) {
                        themeSettings[keys.mob] = { xPct, yPct };
                    } else {
                        themeSettings[keys.desk] = { xPct, yPct };
                    }
                    if (typeof saveThemeSettings === 'function') saveThemeSettings();
                }
            } else if (isMob) {
                const now = Date.now();
                if (now - lastTapMs < 320) {
                    resetOne(elId);
                    lastTapMs = 0;
                } else {
                    lastTapMs = now;
                }
            }
        };

        const startDragAt = (cx, cy, sx, sy) => {
            const rect = el.getBoundingClientRect();
            isMob = window.innerWidth <= 640;
            dragging = true;
            moved = false;
            pendingDropPeer = null;
            startX = cx;
            startY = cy;
            lastClientX = cx;
            lastClientY = cy;
            lastScreenX = typeof sx === 'number' ? sx : 0;
            lastScreenY = typeof sy === 'number' ? sy : 0;
            origLeft = rect.left;
            origTop = rect.top;
            boxW = rect.width || 560;
            boxH = rect.height || 38;
            handle.classList.add('is-dragging');
        };
        const moveDragTo = (cx, cy, ev) => {
            if (!dragging) return;
            if (ev && ev.cancelable) ev.preventDefault();
            const dx = cx - startX;
            const dy = cy - startY;
            if (!moved && Math.hypot(dx, dy) < 4) return;
            onMove({ clientX: cx, clientY: cy, screenX: ev ? ev.screenX : lastScreenX, screenY: ev ? ev.screenY : lastScreenY });
        };
        const endDragAll = (ev) => {
            handle.classList.remove('is-dragging');
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', endDragAll);
            window.removeEventListener('touchmove', onTouchMove);
            window.removeEventListener('touchend', endDragAll);
            window.removeEventListener('touchcancel', endDragAll);
            onUp(ev);
        };
        const onPointerMove = (e) => moveDragTo(e.clientX, e.clientY, e);
        const onPointerUp = (e) => onUp(e);
        const onMouseMove = (e) => moveDragTo(e.clientX, e.clientY, e);
        const onTouchMove = (e) => {
            if (!dragging || !e.touches || !e.touches[0]) return;
            moveDragTo(e.touches[0].clientX, e.touches[0].clientY, e);
        };

        handle.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'touch') return;
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            activePointerId = e.pointerId;
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
            startDragAt(e.clientX, e.clientY, e.screenX, e.screenY);
            window.addEventListener('pointermove', onPointerMove, { passive: false });
            window.addEventListener('pointerup', onPointerUp);
            window.addEventListener('pointercancel', onPointerUp);
        });
        handle.addEventListener('touchstart', (e) => {
            if (!e.touches || !e.touches[0]) return;
            e.preventDefault();
            e.stopPropagation();
            startDragAt(e.touches[0].clientX, e.touches[0].clientY);
            window.addEventListener('touchmove', onTouchMove, { passive: false });
            window.addEventListener('touchend', endDragAll);
            window.addEventListener('touchcancel', endDragAll);
        }, { passive: false });
    }

    function setMobileTab(tab) {
        // M1 雙行並排模式下兩條跑馬燈同時顯示，此函式保留相容
        const finWrap = document.getElementById('heroTickerWrap');
        const mktWrap = document.getElementById('heroMarketWrap');
        if (finWrap) finWrap.classList.add('is-mob-active');
        if (mktWrap) mktWrap.classList.add('is-mob-active');
    }

    function init() {
        bindDrag('heroTickerWrap');
        bindDrag('heroMarketWrap');

    // === 跑馬燈右緣自由拉寬／縮短引擎（桌機 / 手機橫式 / 手機直式獨立記憶，雙擊歸位） ===
    const WIDTH_STORE_KEY = 'FLOWSYSTEM_HERO_TK_WIDTH_V1';
    function getViewportBucket() {
        const w = window.innerWidth, h = window.innerHeight;
        if (w <= 640) return 'mobP';
        if (w <= 980 && h <= 540) return 'mobL';
        return 'desk';
    }
    function loadWidthMap() {
        try {
            const raw = localStorage.getItem(WIDTH_STORE_KEY);
            const obj = raw ? JSON.parse(raw) : {};
            return (obj && typeof obj === 'object') ? obj : {};
        } catch (e) { return {}; }
    }
    function saveWidthMap(map) {
        try { localStorage.setItem(WIDTH_STORE_KEY, JSON.stringify(map || {})); } catch (e) {}
    }
    function applySavedWidths() {
        const map = loadWidthMap();
        const bucket = getViewportBucket();
        const vw = Math.max(320, window.innerWidth);
        ['heroTickerWrap', 'heroMarketWrap'].forEach(elId => {
            const el = document.getElementById(elId);
            if (!el) return;
            const savedPx = map[elId] && map[elId][bucket];
            if (typeof savedPx === 'number' && isFinite(savedPx) && savedPx >= 210) {
                const clamped = Math.min(Math.round(vw * 0.98), Math.max(210, Math.round(savedPx)));
                el.style.setProperty('--ht-custom-w', `${clamped}px`);
                el.classList.add('is-custom-width');
            } else {
                el.classList.remove('is-custom-width');
                el.style.removeProperty('--ht-custom-w');
            }
        });
    }
    function ensureResizeHud() {
        let hud = document.getElementById('htResizeHud');
        if (!hud) {
            hud = document.createElement('div');
            hud.id = 'htResizeHud';
            hud.className = 'ht-resize-hud';
            document.body.appendChild(hud);
        }
        return hud;
    }
    function bindResize(elId) {
        const wrap = document.getElementById(elId);
        if (!wrap) return;
        const handle = wrap.querySelector(`.ht-resize-handle[data-resize-target="${elId}"]`);
        if (!handle || handle.dataset.resizeBound === '1') return;
        handle.dataset.resizeBound = '1';

        let lastTapTs = 0;
        let active = false, startX = 0, startW = 0, lastW = 0;

        const resetWidth = () => {
            const map = loadWidthMap();
            const bucket = getViewportBucket();
            if (map[elId]) delete map[elId][bucket];
            saveWidthMap(map);
            applySavedWidths();
            if (typeof showToast === 'function') showToast('↔ 已恢復跑馬燈預設寬度', 'info', 1600);
        };

        handle.addEventListener('dblclick', (e) => {
            e.preventDefault();
            e.stopPropagation();
            resetWidth();
        });

        const beginResize = (cx, cy) => {
            const now = Date.now();
            if (now - lastTapTs < 320) {
                lastTapTs = 0;
                resetWidth();
                return false;
            }
            lastTapTs = now;
            active = true;
            startX = cx;
            startW = Math.round(wrap.getBoundingClientRect().width);
            lastW = startW;
            handle.classList.add('is-resizing');
            const hud = ensureResizeHud();
            hud.textContent = `寬度 ${startW}px`;
            hud.style.display = 'block';
            hud.style.left = `${Math.min(window.innerWidth - 120, Math.max(10, cx - 50))}px`;
            hud.style.top = `${Math.max(10, cy - 38)}px`;
            return true;
        };
        const stepResize = (cx, cy, ev) => {
            if (!active) return;
            if (ev && ev.cancelable) ev.preventDefault();
            const dx = cx - startX;
            const maxW = Math.round(window.innerWidth * 0.98);
            const nextW = Math.min(maxW, Math.max(190, Math.round(startW + dx)));
            lastW = nextW;
            wrap.style.setProperty('--ht-custom-w', `${nextW}px`);
            wrap.classList.add('is-custom-width');
            const hud = ensureResizeHud();
            hud.textContent = `寬度 ${nextW}px（連點復原）`;
            hud.style.left = `${Math.min(window.innerWidth - 165, Math.max(10, cx - 70))}px`;
            hud.style.top = `${Math.max(10, cy - 38)}px`;
        };
        const finishResize = () => {
            if (!active) return;
            active = false;
            handle.classList.remove('is-resizing');
            window.removeEventListener('mousemove', onRMouseMove);
            window.removeEventListener('mouseup', finishResize);
            window.removeEventListener('touchmove', onRTouchMove);
            window.removeEventListener('touchend', finishResize);
            window.removeEventListener('touchcancel', finishResize);
            const hud = document.getElementById('htResizeHud');
            if (hud) hud.style.display = 'none';
            if (Math.abs(lastW - startW) >= 4) {
                window.__HERO_TK_JUST_DRAGGED = true;
                setTimeout(() => { window.__HERO_TK_JUST_DRAGGED = false; }, 240);
                const map = loadWidthMap();
                const bucket = getViewportBucket();
                if (!map[elId]) map[elId] = {};
                map[elId][bucket] = lastW;
                saveWidthMap(map);
            }
        };
        const onRMouseMove = (e) => stepResize(e.clientX, e.clientY, e);
        const onRTouchMove = (e) => {
            if (!active || !e.touches || !e.touches[0]) return;
            stepResize(e.touches[0].clientX, e.touches[0].clientY, e);
        };

        handle.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            if (!beginResize(e.clientX, e.clientY)) return;
            window.addEventListener('mousemove', onRMouseMove, { passive: false });
            window.addEventListener('mouseup', finishResize);
        });
        handle.addEventListener('touchstart', (e) => {
            if (!e.touches || !e.touches[0]) return;
            e.preventDefault();
            e.stopPropagation();
            if (!beginResize(e.touches[0].clientX, e.touches[0].clientY)) return;
            window.addEventListener('touchmove', onRTouchMove, { passive: false });
            window.addEventListener('touchend', finishResize);
            window.addEventListener('touchcancel', finishResize);
        }, { passive: false });
    }

    bindResize('heroTickerWrap');
    bindResize('heroMarketWrap');
    applySavedWidths();
    window.addEventListener('resize', applySavedWidths);
        applySavedPositions();
        window.addEventListener('resize', applySavedPositions, { passive: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.HeroTopDragManager = { applySavedPositions, resetOne, setMobileTab };
})();
;

/* --- Extension Block #12 --- */
(function() {
        'use strict';
        if (window.HubResizableModalManager) return;

        const STORAGE_PREFIX = 'HUB_RESIZABLE_MODAL_RECT_V1_';
        const CONFIGS = [
            { id: 'hubGlobalSearchModal', minW: 520, minH: 340 },
            { id: 'hubQuickAddModal', minW: 420, minH: 320 }
        ];

        function isMobile() {
            return window.innerWidth <= 768;
        }

        function loadRect(id) {
            try {
                const raw = localStorage.getItem(STORAGE_PREFIX + id);
                if (!raw) return null;
                const obj = JSON.parse(raw);
                if (obj && Number(obj.w) > 0 && Number(obj.h) > 0) return obj;
            } catch (e) {}
            return null;
        }

        function saveRect(id, rect) {
            try {
                if (!rect) localStorage.removeItem(STORAGE_PREFIX + id);
                else localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(rect));
            } catch (e) {}
        }

        function attachModal(cfg) {
            const backdrop = document.getElementById(cfg.id);
            if (!backdrop) return;
            const modal = backdrop.querySelector('.hub-cash-modal');
            const header = modal ? modal.querySelector('.hub-cash-header') : null;
            const closeBtn = header ? header.querySelector('.hub-cash-close') : null;
            if (!modal || !header || modal.dataset.rzBound === '1') return;
            modal.dataset.rzBound = '1';

            const ctrl = document.createElement('div');
            ctrl.className = 'hcm-win-ctrl';
            const dimEl = document.createElement('span');
            dimEl.className = 'hcm-win-dim';
            const resetBtn = document.createElement('button');
            resetBtn.type = 'button';
            resetBtn.className = 'hcm-win-btn';
            resetBtn.title = '還原預設大小與置中';
            resetBtn.textContent = '↺ 預設';
            const maxBtn = document.createElement('button');
            maxBtn.type = 'button';
            maxBtn.className = 'hcm-win-btn';
            maxBtn.title = '最大化或還原視窗';
            maxBtn.textContent = '⤢ 最大化';

            ctrl.appendChild(dimEl);
            ctrl.appendChild(resetBtn);
            ctrl.appendChild(maxBtn);
            if (closeBtn) header.insertBefore(ctrl, closeBtn);
            else header.appendChild(ctrl);

            ['e', 's', 'se'].forEach(dir => {
                const h = document.createElement('div');
                h.className = 'hcm-rz-' + dir;
                h.dataset.rzDir = dir;
                h.title = dir === 'e' ? '拖曳調整寬度' : (dir === 's' ? '拖曳調整高度' : '拖曳調整視窗大小');
                modal.appendChild(h);
            });

            let dimHideTimer = null;
            let isMax = false;
            let customRect = null;

            function flashDim(w, h) {
                dimEl.textContent = `${Math.round(w)} × ${Math.round(h)}`;
                dimEl.classList.add('is-show');
                if (dimHideTimer) clearTimeout(dimHideTimer);
                dimHideTimer = setTimeout(() => dimEl.classList.remove('is-show'), 1400);
            }

            function clampAndApply(l, t, w, h, persist) {
                if (isMobile()) return;
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                const topMin = document.body.classList.contains('view-modules-active') ? 14 : 58;
                const maxW = Math.max(cfg.minW, vw - 24);
                const maxH = Math.max(cfg.minH, vh - topMin - 14);
                const cw = Math.min(maxW, Math.max(cfg.minW, w));
                const ch = Math.min(maxH, Math.max(cfg.minH, h));
                const cl = Math.min(vw - cw - 12, Math.max(12, l));
                const ct = Math.min(vh - ch - 12, Math.max(topMin, t));

                modal.classList.remove('is-maximized-win');
                modal.classList.add('is-custom-win');
                modal.style.left = cl + 'px';
                modal.style.top = ct + 'px';
                modal.style.width = cw + 'px';
                modal.style.height = ch + 'px';
                customRect = { l: cl, t: ct, w: cw, h: ch };
                if (persist) saveRect(cfg.id, customRect);
                flashDim(cw, ch);
            }

            function resetToDefault() {
                isMax = false;
                customRect = null;
                modal.classList.remove('is-custom-win', 'is-maximized-win');
                modal.style.left = '';
                modal.style.top = '';
                modal.style.width = '';
                modal.style.height = '';
                maxBtn.textContent = '⤢ 最大化';
                saveRect(cfg.id, null);
            }

            function toggleMax() {
                if (isMobile()) return;
                isMax = !isMax;
                if (isMax) {
                    modal.classList.remove('is-custom-win');
                    modal.classList.add('is-maximized-win');
                    maxBtn.textContent = '❐ 還原';
                } else {
                    modal.classList.remove('is-maximized-win');
                    maxBtn.textContent = '⤢ 最大化';
                    if (customRect) clampAndApply(customRect.l, customRect.t, customRect.w, customRect.h, false);
                }
            }

            resetBtn.addEventListener('click', (e) => { e.stopPropagation(); resetToDefault(); });
            maxBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMax(); });
            header.addEventListener('dblclick', (e) => {
                if (e.target.closest('button')) return;
                toggleMax();
            });

            const obs = new MutationObserver(() => {
                if (backdrop.classList.contains('is-open') && !isMobile()) {
                    const saved = loadRect(cfg.id);
                    if (saved) {
                        isMax = false;
                        maxBtn.textContent = '⤢ 最大化';
                        clampAndApply(saved.l, saved.t, saved.w, saved.h, false);
                    }
                }
            });
            obs.observe(backdrop, { attributes: true, attributeFilter: ['class'] });

            let op = null;
            let rafId = 0;
            let lastEv = null;

            function beginOp(e, type, dir) {
                if (isMobile() || isMax) return;
                if (e.button !== undefined && e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const r = modal.getBoundingClientRect();
                op = {
                    type, dir,
                    sx: e.clientX, sy: e.clientY,
                    l: r.left, t: r.top, w: r.width, h: r.height
                };
            }

            header.addEventListener('pointerdown', (e) => {
                if (e.target.closest('button')) return;
                beginOp(e, 'move', '');
            });
            modal.querySelectorAll('.hcm-rz-e, .hcm-rz-s, .hcm-rz-se').forEach(el => {
                el.addEventListener('pointerdown', (e) => beginOp(e, 'resize', el.dataset.rzDir));
            });

            window.addEventListener('pointermove', (e) => {
                if (!op) return;
                lastEv = e;
                if (!rafId) {
                    rafId = requestAnimationFrame(() => {
                        rafId = 0;
                        if (!op || !lastEv) return;
                        const dx = lastEv.clientX - op.sx;
                        const dy = lastEv.clientY - op.sy;
                        if (op.type === 'move') {
                            clampAndApply(op.l + dx, op.t + dy, op.w, op.h, false);
                        } else {
                            const nw = (op.dir === 'e' || op.dir === 'se') ? op.w + dx : op.w;
                            const nh = (op.dir === 's' || op.dir === 'se') ? op.h + dy : op.h;
                            clampAndApply(op.l, op.t, nw, nh, false);
                        }
                    });
                }
            });

            window.addEventListener('pointerup', () => {
                if (!op) return;
                op = null;
                if (customRect) saveRect(cfg.id, customRect);
            });
        }

        function init() {
            CONFIGS.forEach(attachModal);
        }

        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
        else init();

        window.HubResizableModalManager = { init };
    })();
;