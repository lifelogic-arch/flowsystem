/**
 * sys04-dca-plans.js — SYS_04 變動支出「投資股票基金 (Cat14)」跨年度定期定額排程管理器 (v3.27)
 * 功能定位：
 *   - 純 SYS_04 內部現金流預估、記帳與累積股數追蹤（嚴禁讀取、寫入或異動任何 SYS_07 資料）。
 *   - 支援無限組定期定額計畫（每月／每季、自訂起始期數、3/5/10/20 年快捷鍵、期初既有股數、動態帶入 SYS_04 支付方式）。
 *   - 完整貫穿展開至 99 年流水帳，嚴格保護已結帳月（已結）與已登記實績期數（isDcaActual === true）。
 *   - 所有明細分類固定為「買股票基金」；高對比暖白彈窗，絕不使用 backdrop-filter: blur。
 */
(function (global) {
    'use strict';

    const CAT_INV_STOCK = 14;
    const BUILTIN_DCA_CATEGORY = '買股票基金';

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function fmtNum(val) {
        const n = Math.round(Number(val) || 0);
        return n.toLocaleString('zh-TW');
    }

    function fmtShares(val) {
        const num = Number(val);
        if (!isFinite(num) || num === 0) return '0';
        const rounded = Math.round(num * 10000) / 10000;
        const parts = String(rounded).split('.');
        const intStr = Number(parts[0]).toLocaleString('zh-TW');
        return parts.length > 1 ? `${intStr}.${parts[1]}` : intStr;
    }

    function clampInt(val, min, max, fallback) {
        const n = parseInt(val, 10);
        if (isNaN(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function nonNegNum(val, fallback = 0) {
        const n = Number(val);
        return (isFinite(n) && n >= 0) ? n : fallback;
    }

    function parseYm(ymStr) {
        const m = String(ymStr || '').trim().match(/^(\d{4})-(\d{2})$/);
        if (!m) return null;
        const y = parseInt(m[1], 10);
        const mo = parseInt(m[2], 10);
        if (mo < 1 || mo > 12) return null;
        return { y, m: mo };
    }

    function addMonthsToYm(ymStr, offsetMonths) {
        const p = parseYm(ymStr);
        if (!p) return null;
        const total = p.y * 12 + (p.m - 1) + offsetMonths;
        const y = Math.floor(total / 12);
        const m = (total % 12) + 1;
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    }

    function ymDayToIso(ymStr, day) {
        const p = parseYm(ymStr);
        if (!p) return '';
        const maxD = new Date(p.y, p.m, 0).getDate();
        const dd = Math.min(maxD, Math.max(1, clampInt(day, 1, 28, 1)));
        return `${String(p.y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }

    function getStepMonths(freq) {
        return freq === 'quarterly' ? 3 : 1;
    }

    function normalizeSkippedYMs(arr) {
        if (!Array.isArray(arr)) return [];
        const set = new Set();
        arr.forEach(v => {
            const s = String(v || '').trim();
            if (parseYm(s)) set.add(s);
        });
        return Array.from(set).sort();
    }

    /**
     * v3.31 動態期數排程計算：
     * - 自動略過 plan.skippedYMs 中的斷繳／刪除月份，後續所有期數保持嚴格連續（不跳號）
     * - extendEndOnSkip !== false（預設）：末尾自動順延補足原定總期數
     * - extendEndOnSkip === false：維持原定結束年月，減少有效總期數，期數仍連續重排
     */
    function computePlanSchedule(plan) {
        const step = getStepMonths(plan.frequency);
        const total = Math.max(1, clampInt(plan.totalPeriods, 1, 1188, 12));
        const startNo = Math.max(1, clampInt(plan.startPeriodNo, 1, 99999, 1));
        const skippedSet = new Set(normalizeSkippedYMs(plan.skippedYMs));
        const extendOnSkip = plan.extendEndOnSkip !== false;
        const entries = [];
        const byYm = new Map();
        let activeSkippedCount = 0;

        if (extendOnSkip) {
            const maxScan = total + skippedSet.size + 1200;
            for (let k = 0; k < maxScan && entries.length < total; k++) {
                const ym = addMonthsToYm(plan.startYm, k * step);
                if (!ym) break;
                if (skippedSet.has(ym)) {
                    activeSkippedCount++;
                    continue;
                }
                const periodNo = startNo + entries.length;
                entries.push({ ym, periodNo });
                byYm.set(ym, periodNo);
            }
        } else {
            for (let k = 0; k < total; k++) {
                const ym = addMonthsToYm(plan.startYm, k * step);
                if (!ym) break;
                if (skippedSet.has(ym)) {
                    activeSkippedCount++;
                    continue;
                }
                const periodNo = startNo + entries.length;
                entries.push({ ym, periodNo });
                byYm.set(ym, periodNo);
            }
        }

        const effectiveTotalPeriods = entries.length;
        const origEndYm = addMonthsToYm(plan.startYm, (total - 1) * step) || plan.startYm;
        const endYm = entries.length > 0 ? entries[entries.length - 1].ym : origEndYm;
        const endNo = entries.length > 0 ? (startNo + entries.length - 1) : startNo;
        return {
            entries,
            byYm,
            endYm,
            endNo,
            effectiveTotalPeriods,
            activeSkippedCount,
            extendOnSkip
        };
    }

    function computeEndYm(plan) {
        return computePlanSchedule(plan).endYm;
    }

    function computeEndPeriodNo(plan) {
        return computePlanSchedule(plan).endNo;
    }

    function normalizePlan(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const now = new Date();
        const defaultYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const startYm = parseYm(raw.startYm) ? String(raw.startYm).trim() : defaultYm;
        return {
            id: (raw.id && String(raw.id).trim()) ? String(raw.id).trim() : ('dca_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
            name: String(raw.name || '定期定額').trim().slice(0, 40),
            symbol: String(raw.symbol || '').trim().slice(0, 30),
            paymentVal: String(raw.paymentVal || 'cash').trim(),
            amount: Math.max(1, Math.round(nonNegNum(raw.amount, 0))),
            frequency: raw.frequency === 'quarterly' ? 'quarterly' : 'monthly',
            startYm,
            payDay: clampInt(raw.payDay, 1, 28, 1),
            startPeriodNo: Math.max(1, clampInt(raw.startPeriodNo, 1, 99999, 1)),
            totalPeriods: Math.max(1, clampInt(raw.totalPeriods, 1, 1188, 12)),
            initialShares: Math.round(nonNegNum(raw.initialShares, 0) * 10000) / 10000,
            estSharesPerPeriod: Math.round(nonNegNum(raw.estSharesPerPeriod, 0) * 10000) / 10000,
            skippedYMs: normalizeSkippedYMs(raw.skippedYMs),
            extendEndOnSkip: raw.extendEndOnSkip !== false,
            enabled: raw.enabled !== false,
            createdAt: raw.createdAt || new Date().toISOString().slice(0, 10)
        };
    }

    function buildForecastItemText(plan, periodNo, endNoOverride) {
        const endNo = (endNoOverride !== undefined && endNoOverride !== null) ? endNoOverride : computeEndPeriodNo(plan);
        const symPart = plan.symbol ? ` - ${plan.symbol}` : '';
        return `${plan.name}・第 ${periodNo}/${endNo} 期${symPart} (預估)`;
    }

    function buildActualItemText(plan, periodNo, actualShares, cumShares, fallbackName, fallbackSymbol, fallbackEndNo) {
        const name = plan ? plan.name : (fallbackName || '定期定額');
        const symbol = plan ? plan.symbol : (fallbackSymbol || '');
        const endNo = plan ? computeEndPeriodNo(plan) : (fallbackEndNo || periodNo);
        const symPart = symbol ? ` - ${symbol}` : '';
        return `${name}・第 ${periodNo}/${endNo} 期${symPart}｜本次 ${fmtShares(actualShares)} 股・累積 ${fmtShares(cumShares)} 股`;
    }

    function buildBonusItemText(symbol, shares, cumShares, note) {
        const symPart = symbol ? ` - ${symbol}` : '';
        let txt = `加碼${symPart}｜本次 ${fmtShares(shares)} 股`;
        if (cumShares !== null && cumShares !== undefined) txt += `・累積 ${fmtShares(cumShares)} 股`;
        const noteStr = String(note || '').trim();
        if (noteStr) txt += `｜${noteStr}`;
        return txt;
    }

    function todayLocalIso() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    const Sys04DcaPlans = {
        VERSION: '3.31',
        CAT_INV_STOCK,
        BUILTIN_DCA_CATEGORY,
        _hooks: null,
        _editingPlanId: null,

        init(hooks) {
            this._hooks = hooks || {};
        },

        _getPlans() {
            if (!this._hooks || typeof this._hooks.getDcaPlans !== 'function') return [];
            const arr = this._hooks.getDcaPlans();
            return Array.isArray(arr) ? arr : [];
        },

        _setPlans(nextArr) {
            if (this._hooks && typeof this._hooks.setDcaPlans === 'function') {
                this._hooks.setDcaPlans(Array.isArray(nextArr) ? nextArr : []);
            }
        },

        _getDetails() {
            return (this._hooks && typeof this._hooks.getDetailsData === 'function')
                ? (this._hooks.getDetailsData() || {})
                : {};
        },

        _isClosed(yIdx, mIdx) {
            return !!(this._hooks && typeof this._hooks.isMonthClosed === 'function' && this._hooks.isMonthClosed(yIdx, mIdx));
        },

        _ymToCoord(ymStr) {
            if (this._hooks && typeof this._hooks.billingYmToCellCoord === 'function') {
                return this._hooks.billingYmToCellCoord(ymStr);
            }
            const p = parseYm(ymStr);
            if (!p) return null;
            const sy = (this._hooks && typeof this._hooks.getStartYear === 'function')
                ? this._hooks.getStartYear()
                : new Date().getFullYear();
            const yIdx = p.y - sy + 1;
            if (yIdx < 1 || yIdx > 99) return null;
            return { yIdx, mIdx: p.m - 1 };
        },

        _parsePayment(pmVal) {
            if (this._hooks && typeof this._hooks.parsePaymentSelectValue === 'function') {
                return this._hooks.parsePaymentSelectValue(pmVal);
            }
            return { paymentMethod: 'cash', cardId: null, cardName: null, bankId: null, bankName: null };
        },

        _buildPaymentOptionsHtml() {
            if (this._hooks && typeof this._hooks.buildPaymentSelectHtmlOptions === 'function') {
                return this._hooks.buildPaymentSelectHtmlOptions();
            }
            return '<option value="cash">💵 現金（未指定）</option>';
        },

        _paymentLabelFromVal(pmVal) {
            const pObj = this._parsePayment(pmVal);
            if (pObj.paymentMethod === 'transfer') return pObj.bankName ? `🏦 ${pObj.bankName}` : '🏦 轉帳';
            if (pObj.paymentMethod === 'credit') return pObj.cardName ? `💳 ${pObj.cardName}` : '💳 信用卡';
            return pObj.bankName ? `💵 ${pObj.bankName}` : '💵 現金';
        },

        _toast(msg, type = 'info', dur = 2400) {
            if (this._hooks && typeof this._hooks.showToast === 'function') {
                this._hooks.showToast(msg, type, dur);
            }
        },

        _pushHistory() {
            if (this._hooks && typeof this._hooks.pushHistory === 'function') {
                this._hooks.pushHistory();
            }
        },

        async _commitAndRender(pushUndo = false) {
            if (this._hooks && typeof this._hooks.onAfterDcaChange === 'function') {
                await this._hooks.onAfterDcaChange(pushUndo);
            }
            this.updateDetailModalToolbarButton();
        },

        getEnabledPlansCount() {
            return this._getPlans().filter(p => p && p.enabled !== false).length;
        },

        /**
         * 更新 Cat14 #detailModal 上方「📅 跨年度定期定額排程」按鈕顯示狀態
         */
        updateDetailModalToolbarButton(currentActiveKey) {
            const btn = document.getElementById('btnCat14DcaSchedule');
            const bonusBtn = document.getElementById('btnCat14DcaBonus');
            const skippedBar = document.getElementById('cat14DcaSkippedBar');
            const activeKey = currentActiveKey !== undefined
                ? currentActiveKey
                : (this._hooks && typeof this._hooks.getCurrentActiveKey === 'function' ? this._hooks.getCurrentActiveKey() : '');
            const isCat14 = /_Cat14$/.test(String(activeKey || ''));
            if (!isCat14) {
                if (btn) btn.style.display = 'none';
                if (bonusBtn) bonusBtn.style.display = 'none';
                if (skippedBar) { skippedBar.style.display = 'none'; skippedBar.innerHTML = ''; }
                return;
            }
            const cm = String(activeKey).match(/^Y(\d+)_M(\d+)_/);
            const closedNow = !!(cm && this._isClosed(parseInt(cm[1], 10), parseInt(cm[2], 10)));
            if (bonusBtn) {
                bonusBtn.style.display = 'inline-flex';
                bonusBtn.disabled = closedNow;
                bonusBtn.title = closedNow
                    ? '本月已結帳，解除結帳後方可加碼入帳'
                    : '登記單筆加碼買進（不佔定期定額期數，自動併入累積股數時間軸）';
            }
            if (btn) {
                const activeCnt = this.getEnabledPlansCount();
                btn.style.display = 'inline-flex';
                btn.textContent = activeCnt > 0
                    ? `📅 定期定額排程 (${activeCnt} 組)`
                    : '📅 跨年度定期定額排程';
            }
            if (skippedBar) {
                const cellYm = this._cellKeyToYm(activeKey);
                const skippedPlans = cellYm
                    ? this._getPlans().filter(p => p && p.enabled !== false && normalizeSkippedYMs(p.skippedYMs).includes(cellYm))
                    : [];
                if (skippedPlans.length === 0) {
                    skippedBar.style.display = 'none';
                    skippedBar.innerHTML = '';
                } else {
                    const chipsHtml = skippedPlans.map(p => {
                        const safePid = String(p.id).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                        const safeYm = String(cellYm).replace(/'/g, "\\'");
                        const lbl = p.symbol ? `${p.name} (${p.symbol})` : p.name;
                        return `<button type="button" class="cat14-dca-restore-chip" ${closedNow ? 'disabled title="本月已結帳鎖定，解除結帳後方可恢復"' : `onclick="window.Sys04DcaPlans && Sys04DcaPlans.restoreSkippedMonth('${safePid}', '${safeYm}')" title="恢復本月定期定額並自動重排後續期數"`}>↩ 恢復「${escapeHtml(lbl)}」</button>`;
                    }).join('');
                    skippedBar.innerHTML = `<span class="cat14-dca-skipped-label">⏸ 本月已略過定期定額：</span><div class="cat14-dca-skipped-chips">${chipsHtml}</div>`;
                    skippedBar.style.display = 'flex';
                }
            }
        },

        /**
         * 產生 #detailModal 明細列中之定期定額徽章 HTML
         */
        renderDetailBadgesHtml(item) {
            if (item && item.isDcaBonus) {
                return `<span style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;">單筆加碼</span>`;
            }
            if (!item || !item.dcaPlanId) return '';
            if (item.isDcaActual) {
                return `<span style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#dcfce7;color:#166534;border:1px solid #86efac;">定期實績</span>`;
            }
            return `<span style="display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:700;background:#e0f2fe;color:#075985;border:1px solid #7dd3fc;">定期預估</span>`;
        },

        /**
         * 產生 #detailModal 明細列中之「✓ 登記實績／股數」或「✎ 實績／股數」按鈕 HTML
         */
        renderDetailActionButtonHtml(item, cellKey, idx) {
            if (!item || !/_Cat14$/.test(String(cellKey || ''))) return '';
            const safeKey = String(cellKey).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
            if (item.isDcaBonus) {
                return `<button type="button" class="btn-icon dca-bonus-edit-btn" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #fcd34d;background:#fffbeb;color:#92400e;font-weight:700;white-space:nowrap;" onclick="window.Sys04DcaPlans && Sys04DcaPlans.openBonusModal('${safeKey}', ${idx})" title="修改本筆加碼日期、金額與買進數量（自動重算累積股數）">✎ 加碼</button>`;
            }
            if (!item.dcaPlanId) return '';
            if (item.isDcaActual) {
                return `<button type="button" class="btn-icon" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #93c5fd;background:#eff6ff;color:#1e40af;font-weight:700;white-space:nowrap;" onclick="window.Sys04DcaPlans && Sys04DcaPlans.openRecordActualModal('${safeKey}', ${idx})" title="修改本期實際扣款日、金額與買進股數（自動重算累積股數）">✎ 實績／股數</button>`;
            }
            return `<button type="button" class="btn-icon" style="font-size:10.5px;padding:2px 6px;border-radius:4px;border:1px solid #86efac;background:#f0fdf4;color:#166534;font-weight:700;white-space:nowrap;" onclick="window.Sys04DcaPlans && Sys04DcaPlans.openRecordActualModal('${safeKey}', ${idx})" title="登記本期實際扣款金額與買進股數並自動累加總股數">✓ 登記實績／股數</button>`;
        },

        /**
         * 統計各組計畫之「已登實績期數 / 總期數」「累計實績金額」「最新累積總股數」
         */
        computePlanStats(plan) {
            const details = this._getDetails();
            let actualCount = 0;
            let actualAmountSum = 0;
            let actualSharesSum = 0;
            let bonusCount = 0;
            let bonusAmountSum = 0;
            let bonusSharesSum = 0;
            Object.keys(details).forEach(k => {
                if (!/_Cat14$/.test(k)) return;
                const arr = details[k];
                if (!Array.isArray(arr)) return;
                arr.forEach(it => {
                    if (!it || it.dcaPlanId !== plan.id) return;
                    if (it.isDcaBonus === true) {
                        bonusCount++;
                        bonusAmountSum += Math.max(0, Math.round(Number(it.amount) || 0));
                        bonusSharesSum += nonNegNum(it.bonusShares, 0);
                    } else if (it.isDcaActual === true) {
                        actualCount++;
                        actualAmountSum += Math.max(0, Math.round(Number(it.amount) || 0));
                        actualSharesSum += nonNegNum(it.actualShares, 0);
                    }
                });
            });
            const latestCumShares = Math.round((nonNegNum(plan.initialShares, 0) + actualSharesSum + bonusSharesSum) * 10000) / 10000;
            const sched = computePlanSchedule(plan);
            return {
                actualCount,
                bonusCount,
                bonusAmountSum,
                bonusSharesSum: Math.round(bonusSharesSum * 10000) / 10000,
                totalPeriods: plan.totalPeriods,
                effectiveTotalPeriods: sched.effectiveTotalPeriods,
                skippedCount: normalizeSkippedYMs(plan.skippedYMs).length,
                endYm: sched.endYm,
                endNo: sched.endNo,
                actualAmountSum,
                actualSharesSum: Math.round(actualSharesSum * 10000) / 10000,
                latestCumShares
            };
        },

        /**
         * 依時間順序重算指定計畫所有已登實績期數的「累積股數」（期初股數 + 歷次實際買進股數總和）
         */
        recomputePlanCumulativeShares(planId) {
            const plans = this._getPlans();
            const plan = plans.find(p => p && p.id === planId) || null;
            const details = this._getDetails();
            const actualNodes = [];

            Object.keys(details).forEach(k => {
                if (!/_Cat14$/.test(k)) return;
                const arr = details[k];
                if (!Array.isArray(arr)) return;
                arr.forEach((it, idx) => {
                    if (it && it.dcaPlanId === planId && (it.isDcaActual === true || it.isDcaBonus === true)) {
                        actualNodes.push({ key: k, idx, item: it });
                    }
                });
            });

            // 統一時間軸：依日期 → 同日定期實績先於單筆加碼 → 期數 → 建立時間
            actualNodes.sort((a, b) => {
                const da = String(a.item.date || '');
                const db = String(b.item.date || '');
                if (da !== db) return da.localeCompare(db);
                const ta = a.item.isDcaBonus ? 1 : 0;
                const tb = b.item.isDcaBonus ? 1 : 0;
                if (ta !== tb) return ta - tb;
                const pa = Number(a.item.dcaPeriodNo) || 0;
                const pb = Number(b.item.dcaPeriodNo) || 0;
                if (pa !== pb) return pa - pb;
                const ca = String(a.item.bonusCreatedAt || '');
                const cb = String(b.item.bonusCreatedAt || '');
                if (ca !== cb) return ca.localeCompare(cb);
                return a.key.localeCompare(b.key);
            });

            let runningShares = plan ? nonNegNum(plan.initialShares, 0) : 0;
            actualNodes.forEach(node => {
                if (node.item.isDcaBonus) {
                    const bsh = nonNegNum(node.item.bonusShares, 0);
                    runningShares = Math.round((runningShares + bsh) * 10000) / 10000;
                    node.item.cumShares = runningShares;
                    node.item.category = BUILTIN_DCA_CATEGORY;
                    if (plan) {
                        node.item.bonusSymbol = plan.symbol || plan.name;
                        node.item.dcaPlanName = plan.name;
                    }
                    node.item.item = buildBonusItemText(node.item.bonusSymbol, bsh, runningShares, node.item.bonusNote);
                    return;
                }
                const sh = nonNegNum(node.item.actualShares, 0);
                runningShares = Math.round((runningShares + sh) * 10000) / 10000;
                node.item.cumShares = runningShares;
                node.item.category = BUILTIN_DCA_CATEGORY;
                const pNo = Number(node.item.dcaPeriodNo) || 1;
                node.item.item = buildActualItemText(
                    plan,
                    pNo,
                    sh,
                    runningShares,
                    node.item.dcaPlanName,
                    node.item.dcaSymbol,
                    node.item.dcaEndPeriodNo
                );
            });

            return runningShares;
        },

        /**
         * 將所有定期定額計畫貫穿展開至 SYS_04 99 年流水帳 Cat14：
         *  - 已結帳月（已結）與已標記實績（isDcaActual === true）絕不覆寫或刪除
         *  - 未結帳且未轉實績之預估期數：新增／更新／自動清理縮短、暫停或刪除後之多餘期數
         */
        expandAllPlansToSys04() {
            const plans = this._getPlans();
            const details = this._getDetails();
            const planById = new Map();
            const scheduleByPlanId = new Map();
            plans.forEach(p => {
                if (p && p.id) {
                    planById.set(p.id, p);
                    scheduleByPlanId.set(p.id, computePlanSchedule(p));
                }
            });

            // 1. 先標記既有已登實績或已結帳月之 (planId::cellKey)，保護不被預估重複寫入或覆蓋；
            //    同時針對「未結帳之已登實績期數」動態同步最新連續期數編號（保留金額、股數與日期不動）
            const protectedPlanCells = new Set(); // `${planId}::${cellKey}`

            Object.keys(details).forEach(k => {
                const m = k.match(/^Y(\d+)_M(\d+)_Cat14$/);
                if (!m) return;
                const yIdx = parseInt(m[1], 10);
                const mIdx = parseInt(m[2], 10);
                const closed = this._isClosed(yIdx, mIdx);
                const cellYm = this._cellKeyToYm(k);
                const arr = details[k];
                if (!Array.isArray(arr)) return;
                arr.forEach(it => {
                    if (!it || !it.dcaPlanId || it.isDcaBonus === true) return;
                    if (it.isDcaActual === true || closed) {
                        protectedPlanCells.add(`${it.dcaPlanId}::${k}`);
                        if (!closed && it.isDcaActual === true && cellYm) {
                            const plan = planById.get(it.dcaPlanId);
                            const sched = scheduleByPlanId.get(it.dcaPlanId);
                            if (plan && sched && sched.byYm.has(cellYm)) {
                                it.dcaPeriodNo = sched.byYm.get(cellYm);
                                it.dcaEndPeriodNo = sched.endNo;
                                it.dcaPlanName = plan.name;
                                it.dcaSymbol = plan.symbol;
                            }
                        }
                    }
                });
            });

            // 2. 依動態排程產生所有啟用計畫應存在的預估期數清單（以 planId::cellKey 索引，期數重排時可原地平滑更新）
            const desiredByCell = new Map(); // `${planId}::${cellKey}` -> { cellKey, entry }
            plans.forEach(plan => {
                if (!plan || plan.enabled === false) return;
                const sched = scheduleByPlanId.get(plan.id);
                if (!sched) return;
                const payFields = this._parsePayment(plan.paymentVal);
                const endNo = sched.endNo;

                sched.entries.forEach(({ ym, periodNo }) => {
                    const coord = this._ymToCoord(ym);
                    if (!coord) return;
                    if (this._isClosed(coord.yIdx, coord.mIdx)) return;

                    const cellKey = `Y${coord.yIdx}_M${coord.mIdx}_Cat14`;
                    const cellSlot = `${plan.id}::${cellKey}`;
                    if (protectedPlanCells.has(cellSlot)) return;

                    const isoDate = ymDayToIso(ym, plan.payDay);
                    const entry = Object.assign({
                        date: isoDate,
                        billingMonth: ym,
                        category: BUILTIN_DCA_CATEGORY,
                        item: buildForecastItemText(plan, periodNo, endNo),
                        amount: Math.max(1, Math.round(Number(plan.amount) || 0)),
                        dcaPlanId: plan.id,
                        dcaPlanName: plan.name,
                        dcaSymbol: plan.symbol,
                        dcaPeriodNo: periodNo,
                        dcaEndPeriodNo: endNo,
                        isDcaActual: false,
                        actualShares: 0,
                        cumShares: 0
                    }, payFields);
                    if (plan.estSharesPerPeriod > 0) {
                        entry.estShares = plan.estSharesPerPeriod;
                    }
                    desiredByCell.set(cellSlot, { cellKey, entry });
                });
            });

            // 3. 掃描現有 Cat14：保留已結帳與已實績；原地更新同格預估（含新期數）；清除已略過／縮短／暫停／回縮的舊預估
            const matchedCells = new Set();
            let added = 0, updated = 0, removed = 0;

            Object.keys(details).forEach(k => {
                const m = k.match(/^Y(\d+)_M(\d+)_Cat14$/);
                if (!m) return;
                const yIdx = parseInt(m[1], 10);
                const mIdx = parseInt(m[2], 10);
                if (this._isClosed(yIdx, mIdx)) return;

                const arr = details[k];
                if (!Array.isArray(arr)) return;

                const nextArr = [];
                arr.forEach(it => {
                    // 單筆加碼紀錄（isDcaBonus）永不被排程同步覆寫或清除
                    if (!it || !it.dcaPlanId || it.isDcaBonus === true) {
                        nextArr.push(it);
                        return;
                    }
                    if (it.isDcaActual === true) {
                        nextArr.push(it);
                        return;
                    }
                    const cellSlot = `${it.dcaPlanId}::${k}`;
                    const desired = desiredByCell.get(cellSlot);
                    if (desired && !matchedCells.has(cellSlot)) {
                        matchedCells.add(cellSlot);
                        nextArr.push(desired.entry);
                        updated++;
                    } else {
                        removed++;
                    }
                });

                if (nextArr.length > 0) details[k] = nextArr;
                else delete details[k];
            });

            // 4. 寫入所有新展開（含略過後末尾順延）之預估期數
            desiredByCell.forEach((info, cellSlot) => {
                if (matchedCells.has(cellSlot)) return;
                if (!details[info.cellKey]) details[info.cellKey] = [];
                details[info.cellKey].push(info.entry);
                added++;
            });

            // 5. 針對每一組計畫重算既有實績與加碼之累積股數與文字（同步最新期數與總期數）
            plans.forEach(p => {
                if (p && p.id) this.recomputePlanCumulativeShares(p.id);
            });

            return { added, updated, removed };
        },

        /**
         * v3.31 單筆刪除定期定額明細時呼叫：將該月加入計畫 skippedYMs 並立即重排後續期數
         */
        handleDcaItemDeleted(deletedItem, cellKey) {
            if (!deletedItem || !deletedItem.dcaPlanId || deletedItem.isDcaBonus === true) {
                return { handled: false };
            }
            const ym = this._cellKeyToYm(cellKey) || (parseYm(deletedItem.billingMonth) ? deletedItem.billingMonth : null);
            if (!ym) return { handled: false };

            const list = this._getPlans().slice();
            const idx = list.findIndex(p => p && p.id === deletedItem.dcaPlanId);
            if (idx < 0) {
                // 計畫已刪除時僅重算殘留實績累積股數
                if (deletedItem.isDcaActual) this.recomputePlanCumulativeShares(deletedItem.dcaPlanId);
                return { handled: false };
            }

            const plan = Object.assign({}, list[idx]);
            const nextSkipped = normalizeSkippedYMs((plan.skippedYMs || []).concat([ym]));
            plan.skippedYMs = nextSkipped;
            list[idx] = plan;
            this._setPlans(list);
            this.expandAllPlansToSys04();
            this.updateDetailModalToolbarButton(cellKey);
            return {
                handled: true,
                planId: plan.id,
                planName: plan.name,
                ym,
                extendEndOnSkip: plan.extendEndOnSkip !== false
            };
        },

        /**
         * v3.31 批次清空工具（sys04-clear-tools.js）刪除 Cat14 明細後呼叫：
         * 批次記錄所有被刪除的定期定額月份至 skippedYMs 並一次重排所有期數與累積股數
         */
        handleBulkDcaItemsDeleted(records) {
            if (!Array.isArray(records) || records.length === 0) {
                return { skippedCount: 0, affectedPlanNames: [] };
            }
            const list = this._getPlans().slice();
            const planMap = new Map();
            list.forEach((p, i) => { if (p && p.id) planMap.set(p.id, i); });

            let skippedCount = 0;
            const affectedPlanIds = new Set();
            const bonusOnlyPlanIds = new Set();

            records.forEach(rec => {
                if (!rec || !rec.item || !rec.item.dcaPlanId) return;
                const it = rec.item;
                if (it.isDcaBonus === true) {
                    bonusOnlyPlanIds.add(it.dcaPlanId);
                    return;
                }
                const ym = this._cellKeyToYm(rec.cellKey) || (parseYm(it.billingMonth) ? it.billingMonth : null);
                if (!ym) return;
                const idx = planMap.get(it.dcaPlanId);
                if (idx === undefined) {
                    if (it.isDcaActual) bonusOnlyPlanIds.add(it.dcaPlanId);
                    return;
                }
                const cur = Object.assign({}, list[idx]);
                const prevLen = normalizeSkippedYMs(cur.skippedYMs).length;
                const nextSkipped = normalizeSkippedYMs((cur.skippedYMs || []).concat([ym]));
                cur.skippedYMs = nextSkipped;
                list[idx] = cur;
                if (nextSkipped.length > prevLen) skippedCount++;
                affectedPlanIds.add(cur.id);
            });

            if (affectedPlanIds.size > 0) {
                this._setPlans(list);
                this.expandAllPlansToSys04();
            }
            bonusOnlyPlanIds.forEach(pid => {
                if (!affectedPlanIds.has(pid)) this.recomputePlanCumulativeShares(pid);
            });

            const affectedPlanNames = Array.from(affectedPlanIds)
                .map(pid => list.find(p => p && p.id === pid)?.name)
                .filter(Boolean);
            return { skippedCount, affectedPlanNames };
        },

        /**
         * v3.31 單月一鍵恢復：從 plan.skippedYMs 移除指定月份並重排後續期數（末尾自動回縮）
         */
        async restoreSkippedMonth(planId, ym) {
            if (!planId || !parseYm(ym)) return false;
            const coord = this._ymToCoord(ym);
            if (coord && this._isClosed(coord.yIdx, coord.mIdx)) {
                this._toast(`🔒 ${ym} 已「結帳」鎖定，解除結帳後方可恢復定期定額！`, 'error', 2800);
                return false;
            }
            const list = this._getPlans().slice();
            const idx = list.findIndex(p => p && p.id === planId);
            if (idx < 0) return false;
            const curSkipped = normalizeSkippedYMs(list[idx].skippedYMs);
            if (!curSkipped.includes(ym)) return false;

            this._pushHistory();
            const plan = Object.assign({}, list[idx], {
                skippedYMs: curSkipped.filter(x => x !== ym)
            });
            list[idx] = plan;
            this._setPlans(list);
            this.expandAllPlansToSys04();
            await this._commitAndRender(false);

            const tailNote = plan.extendEndOnSkip !== false ? '（末尾已自動回縮 1 期）' : '（有效總期數已同步加回）';
            this._toast(`↩ 已恢復「${plan.name}」${ym}，後續期數已自動重排${tailNote}`, 'success', 3200);

            const mgr = document.getElementById('sys04DcaManagerModal');
            if (mgr && mgr.style.display === 'flex') {
                this._renderManagerModal(mgr);
            }
            return true;
        },

        /**
         * v3.31 一次恢復指定計畫全部未結帳之略過月份
         */
        async restoreAllSkippedMonths(planId) {
            if (!planId) return false;
            const list = this._getPlans().slice();
            const idx = list.findIndex(p => p && p.id === planId);
            if (idx < 0) return false;
            const curSkipped = normalizeSkippedYMs(list[idx].skippedYMs);
            if (curSkipped.length === 0) return false;

            const keptClosed = [];
            const restored = [];
            curSkipped.forEach(ym => {
                const coord = this._ymToCoord(ym);
                if (coord && this._isClosed(coord.yIdx, coord.mIdx)) {
                    keptClosed.push(ym);
                } else {
                    restored.push(ym);
                }
            });
            if (restored.length === 0) {
                this._toast('🔒 所有已略過月份皆已結帳鎖定，無法恢復！', 'error', 2800);
                return false;
            }

            this._pushHistory();
            const plan = Object.assign({}, list[idx], { skippedYMs: keptClosed });
            list[idx] = plan;
            this._setPlans(list);
            this.expandAllPlansToSys04();
            await this._commitAndRender(false);

            const closedNote = keptClosed.length > 0 ? `（略過 ${keptClosed.length} 個已結帳月）` : '';
            this._toast(`↩ 已恢復「${plan.name}」共 ${restored.length} 個略過月份，期數已全部重排${closedNote}`, 'success', 3200);

            const mgr = document.getElementById('sys04DcaManagerModal');
            if (mgr && mgr.style.display === 'flex') {
                this._renderManagerModal(mgr);
            }
            return true;
        },

        // ==================== 多筆定期定額排程管理器彈窗 ====================
        closeManagerModal() {
            const el = document.getElementById('sys04DcaManagerModal');
            if (el) el.style.display = 'none';
            this._editingPlanId = null;
        },

        openManagerModal() {
            let backdrop = document.getElementById('sys04DcaManagerModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04DcaManagerModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10070;background:rgba(15,23,18,0.58);display:flex;align-items:center;justify-content:center;padding:14px;';
                document.body.appendChild(backdrop);
            }
            this._editingPlanId = null;
            this._renderManagerModal(backdrop);
            backdrop.style.display = 'flex';
        },

        _renderManagerModal(backdrop) {
            const plans = this._getPlans();
            const activePlans = plans.filter(p => p && p.enabled !== false);
            const monthlyEstTotal = activePlans.reduce((sum, p) => {
                const amt = Math.round(Number(p.amount) || 0);
                return sum + (p.frequency === 'quarterly' ? Math.round(amt / 3) : amt);
            }, 0);
            const statsList = plans.map(p => ({ plan: p, stats: this.computePlanStats(p) }));
            const grandCumShares = Math.round(statsList.reduce((s, x) => s + x.stats.latestCumShares, 0) * 10000) / 10000;

            const editTarget = this._editingPlanId ? plans.find(p => p.id === this._editingPlanId) : null;
            const now = new Date();
            const defaultYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const formDef = editTarget || {
                name: `定期${plans.length + 1}`,
                symbol: '',
                paymentVal: 'cash',
                amount: 10000,
                frequency: 'monthly',
                startYm: defaultYm,
                payDay: 1,
                startPeriodNo: 1,
                totalPeriods: 36,
                initialShares: 0,
                estSharesPerPeriod: 0,
                skippedYMs: [],
                extendEndOnSkip: true,
                enabled: true
            };

            const cardsHtml = statsList.length === 0
                ? `<div style="padding:18px;text-align:center;color:#475569;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:8px;font-size:12.5px;">尚無定期定額計畫。請於下方表單建立您的第一組跨年度排程！</div>`
                : statsList.map(({ plan, stats }) => {
                    const isOn = plan.enabled !== false;
                    const endYm = computeEndYm(plan);
                    const endNo = computeEndPeriodNo(plan);
                    const freqText = plan.frequency === 'quarterly' ? '每季一次' : '每月一次';
                    const payText = this._paymentLabelFromVal(plan.paymentVal);
                    const safeId = escapeHtml(plan.id);
                    return `
                        <div data-dca-plan-card="${safeId}" style="padding:11px 13px;border-radius:9px;background:#ffffff;border:1.5px solid ${isOn ? '#7cae96' : '#cbd5e1'};opacity:${isOn ? '1' : '0.72'};display:flex;flex-direction:column;gap:7px;">
                            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <strong style="font-size:13.5px;color:#1f2937;">${escapeHtml(plan.name)}</strong>
                                    ${plan.symbol ? `<span style="font-family:monospace;font-size:11.5px;font-weight:800;padding:1px 7px;border-radius:999px;background:#eef2ef;color:#1f4d36;border:1px solid #86b59c;">${escapeHtml(plan.symbol)}</span>` : ''}
                                    <span style="font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;background:${isOn ? '#dcfce7' : '#f1f5f9'};color:${isOn ? '#166534' : '#475569'};border:1px solid ${isOn ? '#86efac' : '#cbd5e1'};">${isOn ? '● 啟用中' : '⏸ 已暫停'}</span>
                                    <span style="font-size:11px;color:#334155;font-weight:600;">${escapeHtml(payText)}</span>
                                </div>
                                <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                                    <button type="button" data-dca-action="edit" data-plan-id="${safeId}" style="padding:3px 9px;border-radius:6px;border:1px solid #cbd5e1;background:#ffffff;color:#1f2937;font-size:11.5px;font-weight:700;cursor:pointer;">✏️ 編輯</button>
                                    <button type="button" data-dca-action="toggle" data-plan-id="${safeId}" style="padding:3px 9px;border-radius:6px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-size:11.5px;font-weight:700;cursor:pointer;">${isOn ? '⏸ 暫停' : '▶ 啟用'}</button>
                                    <button type="button" data-dca-action="delete" data-plan-id="${safeId}" style="padding:3px 9px;border-radius:6px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;font-size:11.5px;font-weight:700;cursor:pointer;">🗑 刪除</button>
                                </div>
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:#334155;">
                                <span>每期 <strong class="mono" style="color:#1f2937;">$${fmtNum(plan.amount)}</strong>（${freqText}・${plan.payDay}日）</span>
                                <span>區間 <strong class="mono">${escapeHtml(plan.startYm)} ～ ${escapeHtml(endYm)}</strong>（第 ${plan.startPeriodNo}～${endNo} 期）</span>
                                ${plan.initialShares > 0 ? `<span>期初股數 <strong class="mono">${fmtShares(plan.initialShares)}</strong> 股</span>` : ''}
                            </div>
                            <div style="display:flex;flex-wrap:wrap;gap:12px;font-size:11.5px;background:#f4f7f5;border:1px solid #dce5df;border-radius:6px;padding:6px 10px;color:#1f4d36;font-weight:700;">
                                <span>已登實績：<span class="mono">${stats.actualCount} / ${stats.effectiveTotalPeriods}</span> 期</span>
                                <span>累計實績金額：<span class="mono">$${fmtNum(stats.actualAmountSum)}</span></span>
                                ${stats.bonusCount > 0 ? `<span>單筆加碼：<span class="mono">${stats.bonusCount} 筆・$${fmtNum(stats.bonusAmountSum)}・${fmtShares(stats.bonusSharesSum)} 股</span></span>` : ''}
                                <span>最新累積總股數：<span class="mono" style="color:#166534;">${fmtShares(stats.latestCumShares)}</span> 股</span>
                            </div>
                            ${(() => {
                                const sk = normalizeSkippedYMs(plan.skippedYMs);
                                if (sk.length === 0) return '';
                                const modeNote = plan.extendEndOnSkip !== false ? '末尾已順延' : '原結束日不延';
                                const chips = sk.map(ym => `<button type="button" data-dca-restore-ym="${escapeHtml(ym)}" data-plan-id="${safeId}" title="點擊恢復 ${escapeHtml(ym)} 並重排後續期數" style="padding:2px 8px;border-radius:999px;border:1px solid #d97706;background:#ffffff;color:#92400e;font-family:monospace;font-size:11px;font-weight:700;cursor:pointer;">${escapeHtml(ym)} ✕</button>`).join('');
                                return `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 9px;border-radius:6px;background:#fffbeb;border:1px solid #fcd34d;font-size:11.5px;color:#78350f;">
                                    <span style="font-weight:700;">⏸ 已略過 ${sk.length} 個月（${modeNote}）：</span>
                                    ${chips}
                                    <button type="button" data-dca-action="restore_all" data-plan-id="${safeId}" style="margin-left:auto;padding:2px 8px;border-radius:6px;border:1px solid #b45309;background:#fef3c7;color:#78350f;font-size:11px;font-weight:700;cursor:pointer;">↩ 全部恢復</button>
                                </div>`;
                            })()}
                        </div>
                    `;
                }).join('');

            backdrop.innerHTML = `
                <div style="width:min(820px,100%);max-height:90vh;background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 20px 44px rgba(15,23,18,0.32);display:flex;flex-direction:column;overflow:hidden;color:#1f2937;" role="dialog" aria-modal="true" aria-label="跨年度定期定額排程管理器">
                    <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
                        <strong style="font-size:14px;">📅 跨年度定期定額排程管理器（投資股票基金・純 SYS_04 現金流追蹤）</strong>
                        <button type="button" id="dcaMgrCloseX" style="background:none;border:none;color:#ffffff;font-size:20px;cursor:pointer;line-height:1;">&times;</button>
                    </div>

                    <div style="padding:12px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;">
                        <!-- 頂部摘要列 -->
                        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;">
                            <div style="padding:9px 12px;border-radius:8px;background:#eef2ef;border:1px solid #86b59c;">
                                <div style="font-size:11px;color:#3b5245;font-weight:700;">啟用中組數</div>
                                <div id="dcaSumActiveCount" class="mono" style="font-size:16px;font-weight:800;color:#1f4d36;margin-top:2px;">${activePlans.length} / ${plans.length} 組</div>
                            </div>
                            <div style="padding:9px 12px;border-radius:8px;background:#fcf3eb;border:1px solid #e6c4a4;">
                                <div style="font-size:11px;color:#9a3412;font-weight:700;">每月預估總投入</div>
                                <div id="dcaSumMonthlyAmt" class="mono" style="font-size:16px;font-weight:800;color:#9a3412;margin-top:2px;">$${fmtNum(monthlyEstTotal)}</div>
                            </div>
                            <div style="padding:9px 12px;border-radius:8px;background:#f0fdf4;border:1px solid #86efac;">
                                <div style="font-size:11px;color:#166534;font-weight:700;">跨計畫累計總股數</div>
                                <div id="dcaSumTotalShares" class="mono" style="font-size:16px;font-weight:800;color:#166534;margin-top:2px;">${fmtShares(grandCumShares)} 股</div>
                            </div>
                        </div>

                        <!-- 既有計畫清單 -->
                        <div style="display:flex;flex-direction:column;gap:8px;">
                            <div style="font-size:12.5px;font-weight:800;color:#222e27;">已建立之定期定額計畫（${plans.length} 組）</div>
                            <div id="dcaPlansListWrap" style="display:flex;flex-direction:column;gap:8px;">
                                ${cardsHtml}
                            </div>
                        </div>

                        <!-- 新增 / 編輯計畫表單 -->
                        <div style="padding:13px 14px;border-radius:9px;background:#f7f5ef;border:1.5px solid #d3ccc0;display:flex;flex-direction:column;gap:10px;">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                                <strong style="font-size:13px;color:#1f4d36;">${editTarget ? `✏️ 編輯計畫：${escapeHtml(editTarget.name)}` : '➕ 新增定期定額計畫'}</strong>
                                ${editTarget ? '<button type="button" id="dcaFormCancelEdit" style="padding:3px 9px;border-radius:6px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;font-size:11.5px;font-weight:700;cursor:pointer;">取消編輯，改為新增</button>' : ''}
                            </div>

                            <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;">
                                <div>
                                    <label for="dcaInpName" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">計畫名稱</label>
                                    <input type="text" id="dcaInpName" value="${escapeHtml(formDef.name)}" placeholder="例如：定期1" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;" />
                                </div>
                                <div>
                                    <label for="dcaInpSymbol" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">標的代號／名稱</label>
                                    <input type="text" id="dcaInpSymbol" value="${escapeHtml(formDef.symbol)}" placeholder="例如：009816" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;" />
                                </div>
                                <div>
                                    <label for="dcaInpPayment" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">扣款帳戶／支付方式</label>
                                    <select id="dcaInpPayment" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;font-weight:600;">
                                        ${this._buildPaymentOptionsHtml()}
                                    </select>
                                </div>
                                <div>
                                    <label for="dcaInpAmount" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">每期扣款金額 (元)</label>
                                    <input type="number" id="dcaInpAmount" value="${formDef.amount}" min="1" step="1" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                                </div>
                                <div>
                                    <label for="dcaInpFreq" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">扣款週期</label>
                                    <select id="dcaInpFreq" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;font-weight:600;">
                                        <option value="monthly" ${formDef.frequency !== 'quarterly' ? 'selected' : ''}>每月一次</option>
                                        <option value="quarterly" ${formDef.frequency === 'quarterly' ? 'selected' : ''}>每季一次</option>
                                    </select>
                                </div>
                                <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:6px;">
                                    <div>
                                        <label for="dcaInpStartYm" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">起始年月</label>
                                        <input type="month" id="dcaInpStartYm" value="${escapeHtml(formDef.startYm)}" style="width:100%;padding:6px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12px;" />
                                    </div>
                                    <div>
                                        <label for="dcaInpPayDay" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">扣款日</label>
                                        <input type="number" id="dcaInpPayDay" value="${formDef.payDay}" min="1" max="28" step="1" style="width:100%;padding:6px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12px;text-align:center;" />
                                    </div>
                                </div>
                                <div>
                                    <label for="dcaInpStartNo" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">起始期數編號</label>
                                    <input type="number" id="dcaInpStartNo" value="${formDef.startPeriodNo}" min="1" step="1" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                                </div>
                                <div>
                                    <label for="dcaInpTotalPeriods" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">總期數</label>
                                    <input type="number" id="dcaInpTotalPeriods" value="${formDef.totalPeriods}" min="1" max="1188" step="1" style="width:100%;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                                </div>
                                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                                    <div>
                                        <label for="dcaInpInitShares" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">期初累積股數</label>
                                        <input type="number" id="dcaInpInitShares" value="${formDef.initialShares}" min="0" step="any" style="width:100%;padding:6px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12px;text-align:right;" />
                                    </div>
                                    <div>
                                        <label for="dcaInpEstShares" style="display:block;font-size:11.5px;font-weight:700;color:#1f2937;margin-bottom:3px;">每期預估股數</label>
                                        <input type="number" id="dcaInpEstShares" value="${formDef.estSharesPerPeriod}" min="0" step="any" placeholder="選填" style="width:100%;padding:6px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12px;text-align:right;" />
                                    </div>
                                </div>
                            </div>

                            <!-- 快捷期數列 + 即時推算預覽 -->
                            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:2px;">
                                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <span style="font-size:11.5px;font-weight:700;color:#475569;">總期數快捷：</span>
                                    <button type="button" class="dca-preset-btn" data-periods="36" style="padding:3px 9px;border-radius:999px;border:1px solid #86b59c;background:#ffffff;color:#1f4d36;font-size:11.5px;font-weight:700;cursor:pointer;">3年(36期)</button>
                                    <button type="button" class="dca-preset-btn" data-periods="60" style="padding:3px 9px;border-radius:999px;border:1px solid #86b59c;background:#ffffff;color:#1f4d36;font-size:11.5px;font-weight:700;cursor:pointer;">5年(60期)</button>
                                    <button type="button" class="dca-preset-btn" data-periods="120" style="padding:3px 9px;border-radius:999px;border:1px solid #86b59c;background:#ffffff;color:#1f4d36;font-size:11.5px;font-weight:700;cursor:pointer;">10年(120期)</button>
                                    <button type="button" class="dca-preset-btn" data-periods="240" style="padding:3px 9px;border-radius:999px;border:1px solid #86b59c;background:#ffffff;color:#1f4d36;font-size:11.5px;font-weight:700;cursor:pointer;">20年(240期)</button>
                                </div>
                                <div id="dcaFormLivePreview" style="font-size:12px;font-weight:700;color:#1f4d36;"></div>
                            </div>

                            <label style="display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;color:#1f2937;background:#ffffff;border:1px solid #d3ccc0;border-radius:7px;padding:7px 10px;cursor:pointer;">
                                <input type="checkbox" id="dcaInpExtendOnSkip" ${formDef.extendEndOnSkip !== false ? 'checked' : ''} style="width:15px;height:15px;accent-color:#1f5c44;cursor:pointer;" />
                                <span>略過／刪除單月時，末尾自動順延補足總期數（取消勾選則維持原結束年月、減少有效總期數，期數皆連續重排）</span>
                            </label>

                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;border-top:1px solid #e2dcd0;">
                                <span style="font-size:11px;color:#475569;">🔒 自動保護已結帳月與已登實績期數；純 SYS_04 現金流追蹤，絕不異動 SYS_07。</span>
                                <button type="button" id="dcaFormSubmitBtn" style="padding:7px 16px;border-radius:7px;border:1px solid #164432;background:#1f5c44;color:#ffffff;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap;">
                                    ${editTarget ? '💾 儲存修改並重算展開' : '✅ 新增並跨年度展開至流水帳'}
                                </button>
                            </div>
                        </div>
                    </div>

                    <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;flex-shrink:0;">
                        <button type="button" id="dcaMgrDoneBtn" style="padding:6px 18px;border-radius:7px;border:1px solid #cbd5e1;background:#ffffff;color:#1f2937;font-size:12.5px;font-weight:700;cursor:pointer;">完成關閉</button>
                    </div>
                </div>
            `;

            // 還原支付方式下拉選中值
            const paySel = document.getElementById('dcaInpPayment');
            if (paySel && [...paySel.options].some(o => o.value === formDef.paymentVal)) {
                paySel.value = formDef.paymentVal;
            }

            const updateFormPreview = () => {
                const startYm = document.getElementById('dcaInpStartYm')?.value || defaultYm;
                const freq = document.getElementById('dcaInpFreq')?.value || 'monthly';
                const totalP = Math.max(1, clampInt(document.getElementById('dcaInpTotalPeriods')?.value, 1, 1188, 1));
                const startNo = Math.max(1, clampInt(document.getElementById('dcaInpStartNo')?.value, 1, 99999, 1));
                const amt = Math.max(0, Math.round(nonNegNum(document.getElementById('dcaInpAmount')?.value, 0)));
                const extendEndOnSkip = document.getElementById('dcaInpExtendOnSkip')?.checked !== false;
                const skippedYMs = editTarget ? normalizeSkippedYMs(editTarget.skippedYMs) : [];
                const sched = computePlanSchedule({ startYm, frequency: freq, totalPeriods: totalP, startPeriodNo: startNo, skippedYMs, extendEndOnSkip });
                const totalPrincipal = amt * sched.effectiveTotalPeriods;
                const prevEl = document.getElementById('dcaFormLivePreview');
                if (prevEl) {
                    const skipTxt = sched.activeSkippedCount > 0 ? `（含略過 ${sched.activeSkippedCount} 期）` : '';
                    prevEl.innerHTML = `預估結束：<span class="mono">${escapeHtml(sched.endYm)}</span>（第 ${startNo}～${sched.endNo} 期${skipTxt}）｜總投入本金：<span class="mono" style="color:#9a3412;">$${fmtNum(totalPrincipal)}</span>`;
                }
            };
            updateFormPreview();

            ['dcaInpStartYm', 'dcaInpFreq', 'dcaInpTotalPeriods', 'dcaInpStartNo', 'dcaInpAmount', 'dcaInpExtendOnSkip'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.addEventListener('input', updateFormPreview);
                if (el) el.addEventListener('change', updateFormPreview);
            });

            backdrop.querySelectorAll('.dca-preset-btn').forEach(btn => {
                btn.onclick = () => {
                    const pCnt = parseInt(btn.getAttribute('data-periods'), 10) || 36;
                    const inp = document.getElementById('dcaInpTotalPeriods');
                    if (inp) inp.value = pCnt;
                    updateFormPreview();
                };
            });

            document.getElementById('dcaMgrCloseX').onclick = () => this.closeManagerModal();
            document.getElementById('dcaMgrDoneBtn').onclick = () => this.closeManagerModal();
            backdrop.onclick = (e) => { if (e.target === backdrop) this.closeManagerModal(); };

            const cancelEditBtn = document.getElementById('dcaFormCancelEdit');
            if (cancelEditBtn) {
                cancelEditBtn.onclick = () => {
                    this._editingPlanId = null;
                    this._renderManagerModal(backdrop);
                };
            }

            // 綁定卡片動作（編輯 / 暫停啟用 / 刪除 / 全部恢復）
            backdrop.querySelectorAll('[data-dca-action]').forEach(btn => {
                btn.onclick = async () => {
                    const act = btn.getAttribute('data-dca-action');
                    const pid = btn.getAttribute('data-plan-id');
                    const list = this._getPlans().slice();
                    const idx = list.findIndex(p => p && p.id === pid);
                    if (idx < 0) return;

                    if (act === 'edit') {
                        this._editingPlanId = pid;
                        this._renderManagerModal(backdrop);
                        return;
                    }
                    if (act === 'restore_all') {
                        await this.restoreAllSkippedMonths(pid);
                        return;
                    }
                    if (act === 'toggle') {
                        this._pushHistory();
                        list[idx] = Object.assign({}, list[idx], { enabled: list[idx].enabled === false });
                        this._setPlans(list);
                        this.expandAllPlansToSys04();
                        await this._commitAndRender(false);
                        this._toast(list[idx].enabled ? `▶ 已啟用「${list[idx].name}」並展開未來預估` : `⏸ 已暫停「${list[idx].name}」並清理未實績預估`, 'info');
                        this._renderManagerModal(backdrop);
                        return;
                    }
                    if (act === 'delete') {
                        this._pushHistory();
                        const targetName = list[idx].name;
                        list.splice(idx, 1);
                        this._setPlans(list);
                        if (this._editingPlanId === pid) this._editingPlanId = null;
                        this.expandAllPlansToSys04();
                        await this._commitAndRender(false);
                        this._toast(`🗑 已刪除「${targetName}」（已結帳與已登實績紀錄完整保留）`, 'info', 2600);
                        this._renderManagerModal(backdrop);
                    }
                };
            });

            // 綁定單月略過恢復標籤點擊
            backdrop.querySelectorAll('[data-dca-restore-ym]').forEach(btn => {
                btn.onclick = async () => {
                    const pid = btn.getAttribute('data-plan-id');
                    const ym = btn.getAttribute('data-dca-restore-ym');
                    await this.restoreSkippedMonth(pid, ym);
                };
            });

            // 綁定新增 / 儲存修改
            document.getElementById('dcaFormSubmitBtn').onclick = async () => {
                const name = String(document.getElementById('dcaInpName')?.value || '').trim();
                const symbol = String(document.getElementById('dcaInpSymbol')?.value || '').trim();
                const paymentVal = String(document.getElementById('dcaInpPayment')?.value || 'cash').trim();
                const amount = Math.round(nonNegNum(document.getElementById('dcaInpAmount')?.value, 0));
                const frequency = document.getElementById('dcaInpFreq')?.value === 'quarterly' ? 'quarterly' : 'monthly';
                const startYm = String(document.getElementById('dcaInpStartYm')?.value || '').trim();
                const payDay = clampInt(document.getElementById('dcaInpPayDay')?.value, 1, 28, 1);
                const startPeriodNo = clampInt(document.getElementById('dcaInpStartNo')?.value, 1, 99999, 1);
                const totalPeriods = clampInt(document.getElementById('dcaInpTotalPeriods')?.value, 1, 1188, 12);
                const initialShares = nonNegNum(document.getElementById('dcaInpInitShares')?.value, 0);
                const estSharesPerPeriod = nonNegNum(document.getElementById('dcaInpEstShares')?.value, 0);
                const extendEndOnSkip = document.getElementById('dcaInpExtendOnSkip')?.checked !== false;

                if (!name) { this._toast('請填寫計畫名稱！', 'error'); return; }
                if (amount <= 0) { this._toast('每期扣款金額必須大於 0！', 'error'); return; }
                if (!parseYm(startYm)) { this._toast('請選擇有效的起始年月！', 'error'); return; }

                this._pushHistory();
                const list = this._getPlans().slice();
                if (this._editingPlanId) {
                    const idx = list.findIndex(p => p && p.id === this._editingPlanId);
                    if (idx >= 0) {
                        list[idx] = normalizePlan(Object.assign({}, list[idx], {
                            name, symbol, paymentVal, amount, frequency, startYm, payDay, startPeriodNo, totalPeriods, initialShares, estSharesPerPeriod, extendEndOnSkip
                        }));
                    }
                    this._editingPlanId = null;
                } else {
                    list.push(normalizePlan({
                        name, symbol, paymentVal, amount, frequency, startYm, payDay, startPeriodNo, totalPeriods, initialShares, estSharesPerPeriod, extendEndOnSkip, skippedYMs: [], enabled: true
                    }));
                }

                this._setPlans(list);
                const expRes = this.expandAllPlansToSys04();
                await this._commitAndRender(false);
                this._toast(`✅ 排程已儲存並同步至流水帳（新增 ${expRes.added} 期、更新 ${expRes.updated} 期、清理 ${expRes.removed} 期）`, 'success', 3000);
                this._renderManagerModal(backdrop);
            };
        },

        // ==================== 單期快速「✓ 登記實績／股數」子彈窗 ====================
        closeActualModal() {
            const el = document.getElementById('sys04DcaActualModal');
            if (el) el.style.display = 'none';
        },

        openRecordActualModal(cellKey, idx) {
            const details = this._getDetails();
            const arr = details[cellKey];
            if (!Array.isArray(arr) || !arr[idx]) return;
            const item = arr[idx];
            const m = String(cellKey).match(/^Y(\d+)_M(\d+)_Cat14$/);
            if (m && this._isClosed(parseInt(m[1], 10), parseInt(m[2], 10))) {
                this._toast('🔒 本月已「結帳」鎖定，無法異動！', 'error');
                return;
            }
            const plan = this._getPlans().find(p => p && p.id === item.dcaPlanId) || null;

            let backdrop = document.getElementById('sys04DcaActualModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04DcaActualModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10075;background:rgba(15,23,18,0.58);display:flex;align-items:center;justify-content:center;padding:14px;';
                document.body.appendChild(backdrop);
            }

            const defDate = item.date || new Date().toISOString().slice(0, 10);
            const defAmt = Math.max(1, Math.round(Number(item.amount) || 0));
            const defShares = item.isDcaActual
                ? nonNegNum(item.actualShares, 0)
                : nonNegNum(item.estShares || (plan ? plan.estSharesPerPeriod : 0), 0);
            const headerTitle = `${plan ? plan.name : (item.dcaPlanName || '定期定額')}・第 ${item.dcaPeriodNo || 1}/${plan ? computeEndPeriodNo(plan) : (item.dcaEndPeriodNo || 1)} 期${(plan && plan.symbol) || item.dcaSymbol ? ` - ${(plan && plan.symbol) || item.dcaSymbol}` : ''}`;

            backdrop.innerHTML = `
                <div style="width:min(440px,100%);background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 18px 40px rgba(15,23,18,0.3);overflow:hidden;color:#1f2937;" role="dialog" aria-modal="true" aria-label="登記定期定額實績與買進股數">
                    <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">✓ 登記定期定額實績／股數</strong>
                        <button type="button" id="dcaActCloseX" style="background:none;border:none;color:#ffffff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;font-size:12.5px;">
                        <div style="padding:8px 11px;border-radius:8px;background:#eef2ef;border:1px solid #86b59c;color:#1f4d36;font-weight:700;">
                            ${escapeHtml(headerTitle)}
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label for="dcaActDate" style="display:block;font-weight:700;margin-bottom:4px;color:#1f2937;">實際扣款日期</label>
                                <input type="date" id="dcaActDate" value="${escapeHtml(defDate)}" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;" />
                            </div>
                            <div>
                                <label for="dcaActAmt" style="display:block;font-weight:700;margin-bottom:4px;color:#1f2937;">實際扣款金額 (元)</label>
                                <input type="number" id="dcaActAmt" value="${defAmt}" min="1" step="1" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:12.5px;font-weight:700;text-align:right;" />
                            </div>
                        </div>
                        <div>
                            <label for="dcaActShares" style="display:block;font-weight:700;margin-bottom:4px;color:#1f2937;">本次實際買進股數 (股，支援零股小數)</label>
                            <input type="number" id="dcaActShares" value="${defShares > 0 ? defShares : ''}" min="0" step="any" placeholder="例如：520 或 520.5" style="width:100%;padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-family:monospace;font-size:13px;font-weight:700;text-align:right;" />
                        </div>
                        <div style="font-size:11.5px;color:#475569;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:7px 10px;line-height:1.5;">
                            ✓ 儲存後將標記為「定期實績」防止排程覆蓋，並立即依時間順序重算本計畫累積總股數（期初股數＋歷次實買股數）。
                        </div>
                    </div>
                    <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="dcaActCancel" style="padding:6px 14px;border-radius:7px;border:1px solid #cbd5e1;background:#ffffff;color:#1f2937;font-size:12px;font-weight:700;cursor:pointer;">取消</button>
                        <button type="button" id="dcaActConfirm" style="padding:6px 16px;border-radius:7px;border:1px solid #164432;background:#1f5c44;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">✅ 儲存實績並累計股數</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';

            const close = () => this.closeActualModal();
            document.getElementById('dcaActCloseX').onclick = close;
            document.getElementById('dcaActCancel').onclick = close;
            backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

            document.getElementById('dcaActConfirm').onclick = async () => {
                const actDate = String(document.getElementById('dcaActDate')?.value || '').trim();
                const actAmt = Math.round(nonNegNum(document.getElementById('dcaActAmt')?.value, 0));
                const actShares = Math.round(nonNegNum(document.getElementById('dcaActShares')?.value, 0) * 10000) / 10000;

                if (!/^\d{4}-\d{2}-\d{2}$/.test(actDate) || actAmt <= 0) {
                    this._toast('請填寫有效的實際扣款日期與大於 0 的金額！', 'error');
                    return;
                }
                const targetYm = actDate.slice(0, 7);
                const targetCoord = this._ymToCoord(targetYm);
                if (!targetCoord) {
                    this._toast('目標日期超出 SYS_04 99 年範圍！', 'error');
                    return;
                }
                if (this._isClosed(targetCoord.yIdx, targetCoord.mIdx)) {
                    this._toast('🔒 目標月份已「結帳」鎖定，無法移入！', 'error');
                    return;
                }

                const targetKey = `Y${targetCoord.yIdx}_M${targetCoord.mIdx}_Cat14`;
                const updatedItem = Object.assign({}, item, {
                    date: actDate,
                    billingMonth: targetYm,
                    category: BUILTIN_DCA_CATEGORY,
                    amount: actAmt,
                    isDcaActual: true,
                    actualShares: actShares
                });

                if (targetKey === cellKey) {
                    details[cellKey][idx] = updatedItem;
                } else {
                    details[cellKey].splice(idx, 1);
                    if (details[cellKey].length === 0) delete details[cellKey];
                    if (!details[targetKey]) details[targetKey] = [];
                    details[targetKey].push(updatedItem);
                }

                const latestCum = this.recomputePlanCumulativeShares(updatedItem.dcaPlanId);
                close();
                await this._commitAndRender(true);
                this._toast(`✅ 已登記定期實績（$${fmtNum(actAmt)}・本次 ${fmtShares(actShares)} 股・累積 ${fmtShares(latestCum)} 股）`, 'success', 3000);
            };
        },

        // ==================== v3.28「＋ 單筆加碼入帳」彈窗 ====================
        closeBonusModal() {
            const el = document.getElementById('sys04DcaBonusModal');
            if (el) el.style.display = 'none';
        },

        _cellKeyToYm(cellKey) {
            const m = String(cellKey || '').match(/^Y(\d+)_M(\d+)_/);
            if (!m) return null;
            const sy = (this._hooks && typeof this._hooks.getStartYear === 'function')
                ? this._hooks.getStartYear()
                : new Date().getFullYear();
            const y = sy + parseInt(m[1], 10) - 1;
            const mo = parseInt(m[2], 10) + 1;
            return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}`;
        },

        /**
         * 開啟單筆加碼彈窗。未帶參數＝新增模式；帶 (cellKey, idx) ＝二次編輯既有加碼紀錄。
         */
        openBonusModal(editCellKey, editIdx) {
            const details = this._getDetails();
            let editItem = null;
            const isEdit = (typeof editCellKey === 'string' && editCellKey !== '' && editIdx !== undefined && editIdx !== null);
            if (isEdit) {
                const arr = details[editCellKey];
                editItem = (Array.isArray(arr) && arr[editIdx] && arr[editIdx].isDcaBonus) ? arr[editIdx] : null;
                if (!editItem) return;
            }
            const activeKey = isEdit
                ? editCellKey
                : ((this._hooks && typeof this._hooks.getCurrentActiveKey === 'function') ? this._hooks.getCurrentActiveKey() : '');
            if (!/_Cat14$/.test(String(activeKey || ''))) {
                this._toast('單筆加碼僅限於「投資股票基金」欄位使用', 'error');
                return;
            }
            const am = String(activeKey).match(/^Y(\d+)_M(\d+)_/);
            if (am && this._isClosed(parseInt(am[1], 10), parseInt(am[2], 10))) {
                this._toast('🔒 本月已「結帳」鎖定，解除結帳後方可加碼入帳！', 'error');
                return;
            }

            const plans = this._getPlans().filter(p => p && p.id);
            const cellYm = this._cellKeyToYm(activeKey) || todayLocalIso().slice(0, 7);
            const todayIso = todayLocalIso();
            const defDate = editItem ? (editItem.date || `${cellYm}-01`) : (todayIso.slice(0, 7) === cellYm ? todayIso : `${cellYm}-01`);
            const defPlanId = editItem ? (editItem.dcaPlanId && plans.some(p => p.id === editItem.dcaPlanId) ? editItem.dcaPlanId : '__other__') : (plans[0] ? plans[0].id : '__other__');
            const defSymbol = editItem ? (editItem.bonusSymbol || '') : '';
            const defAmt = editItem ? Math.max(1, Math.round(Number(editItem.amount) || 0)) : '';
            const defUnit = editItem && editItem.bonusUnit === 'lot' ? 'lot' : 'share';
            const defQty = editItem
                ? (editItem.bonusQty !== undefined ? nonNegNum(editItem.bonusQty, 0) : nonNegNum(editItem.bonusShares, 0))
                : '';
            const defNote = editItem ? (editItem.bonusNote || '') : '';

            let backdrop = document.getElementById('sys04DcaBonusModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys04DcaBonusModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10078;background:rgba(15,23,18,0.58);display:flex;align-items:center;justify-content:center;padding:14px;';
                document.body.appendChild(backdrop);
            }

            const planOpts = plans.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}${p.symbol ? ' - ' + escapeHtml(p.symbol) : ''}${p.enabled === false ? '（已暫停）' : ''}</option>`).join('')
                + '<option value="__other__">其他獨立標的</option>';
            const inpStyle = 'width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;';
            const lblStyle = 'display:block;font-weight:700;margin-bottom:4px;color:#1f2937;font-size:12px;';

            backdrop.innerHTML = `
                <div style="width:min(480px,100%);max-height:92vh;overflow-y:auto;background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 18px 40px rgba(15,23,18,0.3);color:#1f2937;" role="dialog" aria-modal="true" aria-label="單筆加碼入帳">
                    <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">${editItem ? '✎ 修改單筆加碼' : '＋ 單筆加碼入帳'}</strong>
                        <button type="button" id="dcaBonusCloseX" style="background:none;border:none;color:#ffffff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;font-size:12.5px;">
                        <div style="padding:7px 10px;border-radius:7px;background:#fffbeb;border:1px solid #fcd34d;color:#78350f;font-size:11.5px;font-weight:600;line-height:1.5;">
                            單筆加碼不佔定期定額期數編號；歸屬計畫時自動併入該計畫累積股數時間軸。分類固定為「買股票基金」，純 SYS_04 記帳，不異動 SYS_07。
                        </div>
                        <div>
                            <label for="dcaBonusPlan" style="${lblStyle}">歸屬計畫／標的</label>
                            <select id="dcaBonusPlan" style="${inpStyle}font-weight:600;">${planOpts}</select>
                        </div>
                        <div id="dcaBonusSymbolRow" style="display:none;">
                            <label for="dcaBonusSymbol" style="${lblStyle}">標的代號／名稱</label>
                            <input type="text" id="dcaBonusSymbol" value="${escapeHtml(defSymbol)}" placeholder="例如：0050" style="${inpStyle}font-family:monospace;" />
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label for="dcaBonusDate" style="${lblStyle}">加碼日期</label>
                                <input type="date" id="dcaBonusDate" value="${escapeHtml(defDate)}" style="${inpStyle}font-family:monospace;" />
                            </div>
                            <div>
                                <label for="dcaBonusPayment" style="${lblStyle}">支付方式</label>
                                <select id="dcaBonusPayment" style="${inpStyle}font-weight:600;">${this._buildPaymentOptionsHtml()}</select>
                            </div>
                        </div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                            <div>
                                <label style="${lblStyle}">分類</label>
                                <div id="dcaBonusCategory" style="padding:7px 9px;border:1px solid #cbd5e1;border-radius:6px;background:#f1f5f9;color:#1f2937;font-weight:700;">🔒 ${BUILTIN_DCA_CATEGORY}</div>
                            </div>
                            <div>
                                <label for="dcaBonusAmt" style="${lblStyle}">加碼金額 (元)</label>
                                <input type="number" id="dcaBonusAmt" value="${defAmt}" min="1" step="1" placeholder="例如：9593" style="${inpStyle}font-family:monospace;font-weight:700;text-align:right;" />
                            </div>
                        </div>
                        <div>
                            <label for="dcaBonusQty" style="${lblStyle}">本次買進數量</label>
                            <div style="display:flex;align-items:center;gap:8px;">
                                <input type="number" id="dcaBonusQty" value="${defQty === '' ? '' : defQty}" min="0" step="any" placeholder="支援零股小數" style="${inpStyle}flex:1;font-family:monospace;font-weight:700;text-align:right;" />
                                <select id="dcaBonusUnit" style="padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#1f2937;font-size:12.5px;font-weight:700;">
                                    <option value="share" ${defUnit === 'share' ? 'selected' : ''}>股</option>
                                    <option value="lot" ${defUnit === 'lot' ? 'selected' : ''}>張</option>
                                </select>
                            </div>
                            <div id="dcaBonusConv" style="margin-top:4px;font-size:11.5px;font-weight:700;color:#1f4d36;"></div>
                        </div>
                        <div>
                            <label for="dcaBonusNote" style="${lblStyle}">備註（選填）</label>
                            <input type="text" id="dcaBonusNote" value="${escapeHtml(defNote)}" maxlength="40" placeholder="可留空" style="${inpStyle}" />
                        </div>
                    </div>
                    <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="dcaBonusCancel" style="padding:6px 14px;border-radius:7px;border:1px solid #cbd5e1;background:#ffffff;color:#1f2937;font-size:12px;font-weight:700;cursor:pointer;">取消</button>
                        <button type="button" id="dcaBonusConfirm" style="padding:6px 16px;border-radius:7px;border:1px solid #164432;background:#1f5c44;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">${editItem ? '💾 儲存修改並重算股數' : '✅ 加碼入帳並累計股數'}</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';

            const planSel = document.getElementById('dcaBonusPlan');
            const paySel = document.getElementById('dcaBonusPayment');
            const symRow = document.getElementById('dcaBonusSymbolRow');
            const qtyInp = document.getElementById('dcaBonusQty');
            const unitSel = document.getElementById('dcaBonusUnit');
            const convEl = document.getElementById('dcaBonusConv');
            const hasPayOpt = (v) => !!(paySel && v && [...paySel.options].some(o => o.value === v));

            planSel.value = defPlanId;
            if (editItem && hasPayOpt(editItem.bonusPaymentVal)) {
                paySel.value = editItem.bonusPaymentVal;
            }

            const computeShares = () => {
                const q = nonNegNum(qtyInp.value, 0);
                const sh = unitSel.value === 'lot' ? q * 1000 : q;
                return Math.round(sh * 10000) / 10000;
            };
            const refreshConv = () => {
                const sh = computeShares();
                convEl.textContent = unitSel.value === 'lot'
                    ? `＝ 換算 ${fmtShares(sh)} 股`
                    : (sh > 0 ? `＝ ${fmtShares(sh)} 股` : '');
            };
            const refreshPlan = (applyPayment) => {
                const pid = planSel.value;
                symRow.style.display = pid === '__other__' ? 'block' : 'none';
                if (applyPayment && pid !== '__other__') {
                    const p = plans.find(x => x.id === pid);
                    if (p && hasPayOpt(p.paymentVal)) paySel.value = p.paymentVal;
                }
            };
            refreshPlan(!editItem);
            refreshConv();
            planSel.addEventListener('change', () => refreshPlan(true));
            qtyInp.addEventListener('input', refreshConv);
            unitSel.addEventListener('change', refreshConv);

            const close = () => this.closeBonusModal();
            document.getElementById('dcaBonusCloseX').onclick = close;
            document.getElementById('dcaBonusCancel').onclick = close;
            backdrop.onclick = (e) => { if (e.target === backdrop) close(); };

            document.getElementById('dcaBonusConfirm').onclick = async () => {
                const pid = planSel.value;
                const plan = pid !== '__other__' ? (plans.find(x => x.id === pid) || null) : null;
                const date = String(document.getElementById('dcaBonusDate').value || '').trim();
                const amount = Math.round(nonNegNum(document.getElementById('dcaBonusAmt').value, 0));
                const shares = computeShares();
                const qty = nonNegNum(qtyInp.value, 0);
                const note = String(document.getElementById('dcaBonusNote').value || '').trim().slice(0, 40);
                const symbol = plan ? (plan.symbol || plan.name) : String(document.getElementById('dcaBonusSymbol').value || '').trim().slice(0, 30);
                const payVal = String(paySel.value || 'cash');

                if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { this._toast('請選擇有效的加碼日期！', 'error'); return; }
                if (amount <= 0) { this._toast('加碼金額必須大於 0！', 'error'); return; }
                if (shares <= 0) { this._toast('請輸入大於 0 的買進數量！', 'error'); return; }
                if (!plan && !symbol) { this._toast('請填寫獨立標的代號／名稱！', 'error'); return; }

                const ym = date.slice(0, 7);
                const coord = this._ymToCoord(ym);
                if (!coord) { this._toast('加碼日期超出 SYS_04 99 年範圍！', 'error'); return; }
                if (this._isClosed(coord.yIdx, coord.mIdx)) { this._toast('🔒 目標月份已「結帳」鎖定，無法入帳！', 'error'); return; }

                const liveDetails = this._getDetails();
                const oldPlanId = editItem ? (editItem.dcaPlanId || null) : null;
                if (editItem) {
                    const srcArr = liveDetails[editCellKey];
                    const curIdx = Array.isArray(srcArr) ? srcArr.indexOf(editItem) : -1;
                    if (curIdx >= 0) {
                        srcArr.splice(curIdx, 1);
                        if (srcArr.length === 0) delete liveDetails[editCellKey];
                    }
                }

                const entry = Object.assign({
                    date,
                    billingMonth: ym,
                    category: BUILTIN_DCA_CATEGORY,
                    item: buildBonusItemText(symbol, shares, null, note),
                    amount,
                    isDcaBonus: true,
                    bonusSymbol: symbol,
                    bonusShares: shares,
                    bonusQty: qty,
                    bonusUnit: unitSel.value === 'lot' ? 'lot' : 'share',
                    bonusNote: note,
                    bonusPaymentVal: payVal,
                    bonusCreatedAt: editItem && editItem.bonusCreatedAt ? editItem.bonusCreatedAt : new Date().toISOString()
                }, this._parsePayment(payVal));
                if (plan) {
                    entry.dcaPlanId = plan.id;
                    entry.dcaPlanName = plan.name;
                }

                const targetKey = `Y${coord.yIdx}_M${coord.mIdx}_Cat14`;
                if (!liveDetails[targetKey]) liveDetails[targetKey] = [];
                liveDetails[targetKey].push(entry);

                let latestCum = null;
                if (oldPlanId && (!plan || oldPlanId !== plan.id)) this.recomputePlanCumulativeShares(oldPlanId);
                if (plan) latestCum = this.recomputePlanCumulativeShares(plan.id);

                close();
                await this._commitAndRender(true);
                this._toast(
                    `✅ ${editItem ? '已更新' : '已登記'}單筆加碼 ${symbol}（$${fmtNum(amount)}・本次 ${fmtShares(shares)} 股${entry.cumShares !== undefined ? `・累積 ${fmtShares(entry.cumShares)} 股` : ''}）`,
                    'success',
                    3000
                );
                return latestCum;
            };
        }
    };

    global.Sys04DcaPlans = Sys04DcaPlans;
})(window);
