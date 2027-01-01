/**
 * sys14-loans.js — SYS_14 房貸與信貸現金流管理系統「信貸與其他借貸管理」獨立模組 (v3.20)
 * 功能：多筆借貸管理、一段式／兩段式利率、三種還款方式（本息平均／本金平均／按月付息到期還本）、
 * 含開辦費總費用年百分率 (APR) 估算、提前部分還本（降月付／縮期數）省息重算、逐月攤還表與全負債合計連動。
 * 規範：純前端獨立運作（不串接 SYS_04）、無 backdrop-filter: blur、支援全站主題高對比、100% 相容既有 SYS_14 備份結構。
 */
(function (global) {
    'use strict';

    const LOAN_CATEGORIES = {
        credit:  { label: '信用貸款',     badgeBg: '#eef2ef', badgeText: '#1f4d36', badgeBorder: '#86b59c' },
        auto:    { label: '汽車貸款',     badgeBg: '#eff6ff', badgeText: '#1e40af', badgeBorder: '#93c5fd' },
        policy:  { label: '保單借款',     badgeBg: '#fdf2f8', badgeText: '#9d174d', badgeBorder: '#f9a8d4' },
        student: { label: '就學貸款',     badgeBg: '#f5f3ff', badgeText: '#5b21b6', badgeBorder: '#c4b5fd' },
        other:   { label: '親友／其他借貸', badgeBg: '#fff7ed', badgeText: '#9a3412', badgeBorder: '#fdba74' }
    };

    const REPAY_METHODS = {
        equal_payment:   '本息平均攤還（等額本息）',
        equal_principal: '本金平均攤還（等額本金）',
        interest_only:   '按月付息到期還本'
    };

    const PREPAY_MODES = {
        reduce_payment: '維持期數降月付',
        reduce_term:    '維持月付縮期數'
    };

    function todayIso() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, s => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[s]));
    }

    function parseNum(v) {
        const n = parseFloat(String(v ?? '').replace(/[^0-9.-]/g, ''));
        return isFinite(n) ? n : 0;
    }

    function fmtMoney(v) {
        const n = Math.round(Number(v) || 0);
        return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString();
    }

    function fmtWan(v) {
        const n = Number(v) || 0;
        const sign = n < 0 ? '-' : '';
        const abs = Math.abs(n);
        if (abs >= 1e8) return `${sign}$${(abs / 1e8).toFixed(2)} 億`;
        if (abs >= 1e4) return `${sign}$${(abs / 1e4).toFixed(abs % 1e4 === 0 ? 0 : 1)} 萬`;
        return `${sign}$${Math.round(abs).toLocaleString()}`;
    }

    function isValidDateStr(s) {
        return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
    }

    function addMonthsWithPayDay(startDateIso, offsetMonths, payDay) {
        const base = isValidDateStr(startDateIso) ? startDateIso.trim() : todayIso();
        const parts = base.split('-').map(n => parseInt(n, 10));
        const totalM = parts[0] * 12 + (parts[1] - 1) + offsetMonths;
        const y = Math.floor(totalM / 12);
        const m = (totalM % 12) + 1;
        const day = Math.min(28, Math.max(1, parseInt(payDay, 10) || parts[2] || 15));
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    function calcPmt(bal, monthlyRate, remMonths) {
        if (remMonths <= 0 || bal <= 0) return 0;
        if (monthlyRate <= 0) return bal / remMonths;
        const f = Math.pow(1 + monthlyRate, remMonths);
        return (bal * monthlyRate * f) / (f - 1);
    }

    function normalizeLoan(raw) {
        const l = raw && typeof raw === 'object' ? raw : {};
        const validCat = LOAN_CATEGORIES[l.category] ? l.category : 'credit';
        const validMethod = REPAY_METHODS[l.repayMethod] ? l.repayMethod : 'equal_payment';
        const term = Math.max(1, Math.min(480, parseInt(l.termMonths, 10) || 60));
        const t1m = Math.max(1, Math.min(term, parseInt(l.tier1Months, 10) || 12));
        const preps = Array.isArray(l.prepayments) ? l.prepayments.map(p => ({
            id: String((p && p.id) || ('prep_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6))),
            date: isValidDateStr(p && p.date) ? p.date.trim() : todayIso(),
            amount: Math.max(0, Math.round(Number(p && p.amount) || 0)),
            mode: (p && p.mode === 'reduce_term') ? 'reduce_term' : 'reduce_payment',
            note: String((p && p.note) || '').trim()
        })).filter(p => p.amount > 0) : [];

        return {
            id: String(l.id || ('loan_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6))),
            name: String(l.name || '未命名借貸').trim(),
            category: validCat,
            lender: String(l.lender || '').trim(),
            status: l.status === 'settled' ? 'settled' : 'active',
            principal: Math.max(0, Math.round(Number(l.principal) || 0)),
            termMonths: term,
            startDate: isValidDateStr(l.startDate) ? l.startDate.trim() : todayIso(),
            payDay: Math.min(28, Math.max(1, parseInt(l.payDay, 10) || 15)),
            originationFee: Math.max(0, Math.round(Number(l.originationFee) || 0)),
            rateMode: l.rateMode === 'two_tier' ? 'two_tier' : 'fixed',
            rateFixed: Math.max(0, Number(l.rateFixed) || 0),
            rateTier1: Math.max(0, Number(l.rateTier1) || 0),
            tier1Months: t1m,
            rateTier2: Math.max(0, Number(l.rateTier2) || 0),
            repayMethod: validMethod,
            prepayments: preps
        };
    }

    function getRateForPeriod(loan, periodNum) {
        if (loan.rateMode === 'two_tier') {
            return periodNum <= loan.tier1Months ? loan.rateTier1 : loan.rateTier2;
        }
        return loan.rateFixed;
    }

    /**
     * 核心單筆借貸逐月攤還計算引擎
     * 保證每期嚴格勾稽：期初餘額 - 償還本金 - 提前還本 === 期末剩餘本金，末期精準歸 $0
     */
    function simulateScheduleCore(loan, prepaymentsList, refDateIso) {
        const P = Math.max(0, Math.round(Number(loan.principal) || 0));
        const N = Math.max(1, parseInt(loan.termMonths, 10) || 60);
        const refDate = isValidDateStr(refDateIso) ? refDateIso : todayIso();
        const refYm = refDate.slice(0, 7);

        if (P <= 0) {
            return {
                rows: [],
                totalInterest: 0,
                totalPrincipalPaid: 0,
                totalPrepaid: 0,
                currentBalance: 0,
                currentMonthlyPayment: 0,
                currentAnnualRate: getRateForPeriod(loan, 1),
                remainingInterest: 0,
                payoffDate: '',
                payoffYearMonth: ''
            };
        }

        // 建立每期繳款日（第 1 期 = 撥款日 + 1 個月之繳款日）
        const periodDates = [];
        for (let k = 1; k <= N; k++) {
            periodDates.push(addMonthsWithPayDay(loan.startDate, k, loan.payDay));
        }

        // 將提前部分還本分配到對應期數
        const prepByPeriod = new Map();
        const sortedPreps = (Array.isArray(prepaymentsList) ? prepaymentsList : [])
            .filter(p => p && p.amount > 0 && isValidDateStr(p.date))
            .slice()
            .sort((a, b) => a.date.localeCompare(b.date));

        sortedPreps.forEach(p => {
            let assignedPeriod = N;
            for (let k = 1; k <= N; k++) {
                if (p.date <= periodDates[k - 1]) {
                    assignedPeriod = k;
                    break;
                }
            }
            if (!prepByPeriod.has(assignedPeriod)) prepByPeriod.set(assignedPeriod, []);
            prepByPeriod.get(assignedPeriod).push(p);
        });

        let bal = P;
        let fixedPmt = 0;
        let fixedPrinSlice = P / N;
        let prevRate = null;
        let lockedReduceTermPmt = null;

        const rows = [];
        let totalInterest = 0;
        let totalPrincipalPaid = 0;
        let totalPrepaid = 0;

        for (let k = 1; k <= N; k++) {
            if (bal <= 0) break;
            const remMonths = N - k + 1;
            const payDate = periodDates[k - 1];
            const annualRate = Math.max(0, getRateForPeriod(loan, k));
            const r = annualRate / 100 / 12;

            if (k === 1 || annualRate !== prevRate) {
                if (loan.repayMethod === 'equal_payment') {
                    const freshPmt = calcPmt(bal, r, remMonths);
                    if (lockedReduceTermPmt !== null) {
                        fixedPmt = Math.max(freshPmt, lockedReduceTermPmt);
                    } else {
                        fixedPmt = freshPmt;
                    }
                } else if (loan.repayMethod === 'equal_principal') {
                    if (k === 1) fixedPrinSlice = P / N;
                }
            }

            const startBal = bal;
            const interest = Math.round(startBal * r);
            let prinPaid = 0;

            if (loan.repayMethod === 'equal_payment') {
                if (remMonths === 1) {
                    prinPaid = startBal;
                } else {
                    const targetPmt = Math.round(fixedPmt);
                    prinPaid = Math.min(startBal, Math.max(0, targetPmt - interest));
                }
            } else if (loan.repayMethod === 'equal_principal') {
                if (remMonths === 1) {
                    prinPaid = startBal;
                } else {
                    prinPaid = Math.min(startBal, Math.max(1, Math.round(fixedPrinSlice)));
                }
            } else {
                // interest_only: 按月付息到期還本
                prinPaid = (remMonths === 1) ? startBal : 0;
            }

            const monthlyPay = prinPaid + interest;
            bal = Math.max(0, startBal - prinPaid);

            // 套用當期提前部分還本
            let prepayApplied = 0;
            const periodPreps = prepByPeriod.get(k) || [];
            let lastPrepMode = null;
            periodPreps.forEach(pr => {
                if (bal <= 0) return;
                const applied = Math.min(bal, Math.round(pr.amount));
                if (applied > 0) {
                    bal = Math.max(0, bal - applied);
                    prepayApplied += applied;
                    lastPrepMode = pr.mode;
                }
            });

            if (prepayApplied > 0 && bal > 0) {
                const nextRem = N - k;
                const nextAnnualRate = k < N ? Math.max(0, getRateForPeriod(loan, k + 1)) : annualRate;
                const nextR = nextAnnualRate / 100 / 12;
                if (lastPrepMode === 'reduce_payment') {
                    lockedReduceTermPmt = null;
                    if (loan.repayMethod === 'equal_payment' && nextRem > 0) {
                        fixedPmt = calcPmt(bal, nextR, nextRem);
                    } else if (loan.repayMethod === 'equal_principal' && nextRem > 0) {
                        fixedPrinSlice = bal / nextRem;
                    }
                } else if (lastPrepMode === 'reduce_term') {
                    if (loan.repayMethod === 'equal_payment') {
                        lockedReduceTermPmt = fixedPmt;
                    }
                    // equal_principal 維持原固定本金攤還額，期數自然縮短
                }
            }

            const ym = payDate.slice(0, 7);
            const status = (loan.status === 'settled')
                ? 'paid'
                : (ym < refYm ? 'paid' : (ym === refYm ? 'current' : 'future'));

            rows.push({
                period: k,
                payDate,
                annualRate,
                monthlyPay,
                prinPaid,
                interest,
                prepayAmt: prepayApplied,
                startBal,
                endBal: bal,
                status
            });

            totalInterest += interest;
            totalPrincipalPaid += prinPaid;
            totalPrepaid += prepayApplied;
            prevRate = annualRate;

            if (bal <= 0) break;
        }

        const lastRow = rows[rows.length - 1] || null;
        const payoffDate = lastRow ? lastRow.payDate : '';
        const payoffYearMonth = payoffDate ? payoffDate.slice(0, 7) : '';

        // 計算當期剩餘本金、本月應繳與剩餘總利息
        let currentBalance = P;
        let currentMonthlyPayment = 0;
        let currentAnnualRate = getRateForPeriod(loan, 1);
        let remainingInterest = 0;

        if (loan.status === 'settled') {
            currentBalance = 0;
            currentMonthlyPayment = 0;
            remainingInterest = 0;
        } else {
            let foundCurrentOrFuture = false;
            rows.forEach(row => {
                if (row.status === 'paid') {
                    currentBalance = row.endBal;
                } else {
                    remainingInterest += row.interest;
                    if (!foundCurrentOrFuture) {
                        foundCurrentOrFuture = true;
                        currentMonthlyPayment = row.monthlyPay;
                        currentAnnualRate = row.annualRate;
                    }
                }
            });
            if (!foundCurrentOrFuture && rows.length > 0) {
                // 所有期數皆已過期且繳清
                currentBalance = rows[rows.length - 1].endBal;
                currentMonthlyPayment = 0;
                currentAnnualRate = rows[rows.length - 1].annualRate;
            }
        }

        return {
            rows,
            totalInterest,
            totalPrincipalPaid,
            totalPrepaid,
            currentBalance,
            currentMonthlyPayment,
            currentAnnualRate,
            remainingInterest,
            payoffDate,
            payoffYearMonth
        };
    }

    /**
     * 含開辦費之總費用年百分率 (APR) 估算：以二分法求解月 IRR × 12
     */
    function calcEffectiveApr(loan, baselineRows) {
        const P = Math.max(0, Number(loan.principal) || 0);
        const fee = Math.max(0, Number(loan.originationFee) || 0);
        const netProceeds = P - fee;
        if (netProceeds <= 0 || !Array.isArray(baselineRows) || baselineRows.length === 0) {
            return getRateForPeriod(loan, 1);
        }
        const cashFlows = baselineRows.map(r => (Number(r.monthlyPay) || 0));
        const sumCf = cashFlows.reduce((a, b) => a + b, 0);
        if (sumCf <= netProceeds) return 0;

        let lo = 0;
        let hi = 0.25; // 月利率 25% (= 年率 300%) 上界
        for (let iter = 0; iter < 64; iter++) {
            const mid = (lo + hi) / 2;
            let pv = 0;
            let disc = 1;
            const factor = 1 + mid;
            for (let i = 0; i < cashFlows.length; i++) {
                disc *= factor;
                pv += cashFlows[i] / disc;
            }
            if (pv > netProceeds) lo = mid;
            else hi = mid;
        }
        return ((lo + hi) / 2) * 12 * 100;
    }

    function computeLoanSchedule(rawLoan, refDateIso) {
        const loan = normalizeLoan(rawLoan);
        const actual = simulateScheduleCore(loan, loan.prepayments, refDateIso);
        const baseline = simulateScheduleCore(loan, [], refDateIso);
        const apr = calcEffectiveApr(loan, baseline.rows);
        const savedInterest = Math.max(0, baseline.totalInterest - actual.totalInterest);
        const savedMonths = Math.max(0, baseline.rows.length - actual.rows.length);

        return Object.assign({}, actual, {
            loan,
            apr,
            baselineTotalInterest: baseline.totalInterest,
            baselinePeriods: baseline.rows.length,
            baselinePayoffYearMonth: baseline.payoffYearMonth,
            savedInterest,
            savedMonths
        });
    }

    function computeLoansAggregate(loansList, refDateIso) {
        const list = Array.isArray(loansList) ? loansList.map(normalizeLoan) : [];
        let totalOrigPrincipal = 0;
        let totalRemainingBal = 0;
        let totalMonthlyPay = 0;
        let weightedRateNumer = 0;
        let totalRemainingInterest = 0;
        let latestPayoffYm = '';
        let activeCount = 0;
        let settledCount = 0;

        const details = list.map(loan => {
            const res = computeLoanSchedule(loan, refDateIso);
            if (loan.status === 'settled') {
                settledCount++;
            } else {
                activeCount++;
                totalOrigPrincipal += loan.principal;
                totalRemainingBal += res.currentBalance;
                totalMonthlyPay += res.currentMonthlyPayment;
                weightedRateNumer += res.currentBalance * res.currentAnnualRate;
                totalRemainingInterest += res.remainingInterest;
                if (res.currentBalance > 0 && res.payoffYearMonth && res.payoffYearMonth > latestPayoffYm) {
                    latestPayoffYm = res.payoffYearMonth;
                }
            }
            return res;
        });

        const weightedAvgRate = totalRemainingBal > 0 ? (weightedRateNumer / totalRemainingBal) : 0;

        return {
            details,
            activeCount,
            settledCount,
            totalCount: list.length,
            totalOrigPrincipal,
            totalRemainingBal,
            totalMonthlyPay,
            weightedAvgRate,
            totalRemainingInterest,
            latestPayoffYm: latestPayoffYm || '--'
        };
    }

    // ==================== 互動介面與控制器 ====================
    const Sys14Loans = {
        _host: null,
        _selectedLoanId: '',
        _showAllRows: false,
        _confirmCallback: null,

        init(hostHooks) {
            this._host = hostHooks || null;
            this.ensureLoansArray();
            this.render();
        },

        ensureLoansArray() {
            const data = this._getData();
            if (!data) return [];
            if (!Array.isArray(data.personalLoans)) data.personalLoans = [];
            return data.personalLoans;
        },

        _getData() {
            return (this._host && typeof this._host.getData === 'function')
                ? this._host.getData()
                : (global.AppRealEstate ? global.AppRealEstate.data : null);
        },

        _saveAndNotify(msg) {
            if (this._host && typeof this._host.saveData === 'function') this._host.saveData();
            else if (global.AppRealEstate && typeof global.AppRealEstate.saveData === 'function') global.AppRealEstate.saveData();

            if (this._host && typeof this._host.onLoansChanged === 'function') this._host.onLoansChanged();
            else if (global.AppRealEstate && typeof global.AppRealEstate.updateTotalDebtBanner === 'function') global.AppRealEstate.updateTotalDebtBanner();

            if (msg) this._toast(msg);
        },

        _toast(msg) {
            if (this._host && typeof this._host.toast === 'function') this._host.toast(msg);
            else if (global.AppRealEstate && typeof global.AppRealEstate.toast === 'function') global.AppRealEstate.toast(msg);
        },

        getAggregate(refDateIso) {
            return computeLoansAggregate(this.ensureLoansArray(), refDateIso);
        },

        computeLoanSchedule,
        computeLoansAggregate,

        addNewLoan(preset) {
            const loans = this.ensureLoansArray();
            const seq = loans.length + 1;
            const newLoan = normalizeLoan(Object.assign({
                id: 'loan_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                name: `個人信貸 #${seq}`,
                category: 'credit',
                lender: '',
                status: 'active',
                principal: 500000,
                termMonths: 60,
                startDate: todayIso(),
                payDay: 15,
                originationFee: 3000,
                rateMode: 'fixed',
                rateFixed: 2.88,
                rateTier1: 1.98,
                tier1Months: 12,
                rateTier2: 3.18,
                repayMethod: 'equal_payment',
                prepayments: []
            }, preset || {}));
            loans.push(newLoan);
            this._selectedLoanId = newLoan.id;
            this._showAllRows = false;
            this._saveAndNotify(`✅ 已新增借貸「${newLoan.name}」`);
            this.render();
            return newLoan;
        },

        selectLoan(loanId) {
            this._selectedLoanId = String(loanId || '');
            this._showAllRows = false;
            this.render();
        },

        duplicateLoan(loanId) {
            const loans = this.ensureLoansArray();
            const src = loans.find(l => String(l.id) === String(loanId));
            if (!src) return;
            const copy = normalizeLoan(Object.assign({}, JSON.parse(JSON.stringify(src)), {
                id: 'loan_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                name: `${src.name} (複製)`,
                status: 'active',
                prepayments: (src.prepayments || []).map((p, idx) => Object.assign({}, p, {
                    id: 'prep_' + Date.now() + '_' + idx
                }))
            }));
            loans.push(copy);
            this._selectedLoanId = copy.id;
            this._saveAndNotify(`✅ 已複製借貸「${copy.name}」`);
            this.render();
        },

        toggleLoanStatus(loanId) {
            const loans = this.ensureLoansArray();
            const loan = loans.find(l => String(l.id) === String(loanId));
            if (!loan) return;
            loan.status = (loan.status === 'settled') ? 'active' : 'settled';
            this._saveAndNotify(loan.status === 'settled' ? `✅ 已標記「${loan.name}」為已結清` : `✅ 已重新啟用「${loan.name}」`);
            this.render();
        },

        openDeleteConfirmModal(loanId) {
            const loans = this.ensureLoansArray();
            const loan = loans.find(l => String(l.id) === String(loanId));
            if (!loan) return;
            let backdrop = document.getElementById('sys14LoanConfirmModal');
            if (!backdrop) {
                backdrop = document.createElement('div');
                backdrop.id = 'sys14LoanConfirmModal';
                backdrop.style.cssText = 'position:fixed;inset:0;z-index:10060;background:rgba(15,23,18,0.58);display:flex;align-items:center;justify-content:center;padding:16px;';
                document.body.appendChild(backdrop);
            }
            backdrop.innerHTML = `
                <div style="width:min(420px,100%);background:#fffdf9;border:1.5px solid #d3ccc0;border-radius:12px;box-shadow:0 18px 40px rgba(15,23,18,0.3);overflow:hidden;color:#1f2937;" role="dialog" aria-modal="true" aria-label="確認刪除借貸">
                    <div style="padding:12px 16px;background:#222e27;color:#ffffff;display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;">🗑 確認刪除借貸項目</strong>
                        <button type="button" id="s14DelCloseX" style="background:none;border:none;color:#ffffff;font-size:18px;cursor:pointer;">&times;</button>
                    </div>
                    <div style="padding:16px;font-size:12.5px;line-height:1.6;color:#1f2937;">
                        確定要刪除借貸「<strong>${escapeHtml(loan.name)}</strong>」（原始本金 ${fmtMoney(loan.principal)}）及其所有提前還本紀錄嗎？此動作無法復原。
                    </div>
                    <div style="padding:10px 16px;background:#f4f1ea;border-top:1px solid #dfd8cc;display:flex;justify-content:flex-end;gap:8px;">
                        <button type="button" id="s14DelCancelBtn" style="padding:6px 14px;border-radius:7px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;font-size:12px;font-weight:700;cursor:pointer;">取消</button>
                        <button type="button" id="s14DelConfirmBtn" style="padding:6px 14px;border-radius:7px;border:none;background:#b8334a;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">確認刪除</button>
                    </div>
                </div>
            `;
            backdrop.style.display = 'flex';
            const close = () => { backdrop.style.display = 'none'; };
            document.getElementById('s14DelCloseX').onclick = close;
            document.getElementById('s14DelCancelBtn').onclick = close;
            backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
            document.getElementById('s14DelConfirmBtn').onclick = () => {
                close();
                const arr = this.ensureLoansArray();
                const idx = arr.findIndex(l => String(l.id) === String(loanId));
                if (idx >= 0) arr.splice(idx, 1);
                if (this._selectedLoanId === String(loanId)) {
                    this._selectedLoanId = arr[0] ? arr[0].id : '';
                }
                this._saveAndNotify(`已刪除借貸「${loan.name}」`);
                this.render();
            };
        },

        updateLoanField(loanId, field, rawVal) {
            const loans = this.ensureLoansArray();
            const idx = loans.findIndex(l => String(l.id) === String(loanId));
            if (idx < 0) return;
            const loan = loans[idx];

            if (['principal', 'originationFee'].includes(field)) {
                loan[field] = Math.max(0, Math.round(parseNum(rawVal)));
            } else if (field === 'termMonths') {
                loan.termMonths = Math.max(1, Math.min(480, parseInt(rawVal, 10) || 12));
                if (loan.tier1Months > loan.termMonths) loan.tier1Months = loan.termMonths;
            } else if (field === 'tier1Months') {
                loan.tier1Months = Math.max(1, Math.min(loan.termMonths || 480, parseInt(rawVal, 10) || 1));
            } else if (field === 'payDay') {
                loan.payDay = Math.min(28, Math.max(1, parseInt(rawVal, 10) || 15));
            } else if (['rateFixed', 'rateTier1', 'rateTier2'].includes(field)) {
                loan[field] = Math.max(0, parseFloat(rawVal) || 0);
            } else {
                loan[field] = String(rawVal ?? '').trim();
            }

            loans[idx] = normalizeLoan(loan);
            this._saveAndNotify('');
            clearTimeout(this._renderTimer);
            this._renderTimer = setTimeout(() => this.render(), 0);
        },

        addPrepaymentFromForm(loanId) {
            const loans = this.ensureLoansArray();
            const loan = loans.find(l => String(l.id) === String(loanId));
            if (!loan) return;
            const dateEl = document.getElementById('s14PrepDate');
            const amtEl = document.getElementById('s14PrepAmount');
            const modeEl = document.getElementById('s14PrepMode');
            const noteEl = document.getElementById('s14PrepNote');

            const dateStr = String((dateEl && dateEl.value) || '').trim();
            const amt = Math.round(parseNum(amtEl && amtEl.value));
            const mode = (modeEl && modeEl.value === 'reduce_term') ? 'reduce_term' : 'reduce_payment';
            const note = String((noteEl && noteEl.value) || '').trim();

            if (!isValidDateStr(dateStr) || amt <= 0) {
                this._toast('⚠️ 請填寫有效的還本日期與大於 0 的還本金額');
                return;
            }
            if (!Array.isArray(loan.prepayments)) loan.prepayments = [];
            loan.prepayments.push({
                id: 'prep_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                date: dateStr,
                amount: amt,
                mode,
                note
            });
            loan.prepayments.sort((a, b) => a.date.localeCompare(b.date));
            this._saveAndNotify(`✅ 已新增提前還本 ${fmtMoney(amt)}（${PREPAY_MODES[mode]}）`);
            this.render();
        },

        deletePrepayment(loanId, prepId) {
            const loans = this.ensureLoansArray();
            const loan = loans.find(l => String(l.id) === String(loanId));
            if (!loan || !Array.isArray(loan.prepayments)) return;
            loan.prepayments = loan.prepayments.filter(p => String(p.id) !== String(prepId));
            this._saveAndNotify('已刪除提前還本紀錄並重新試算');
            this.render();
        },

        toggleShowAllRows() {
            this._showAllRows = !this._showAllRows;
            this.render();
        },

        render() {
            const container = document.getElementById('sys14LoansRoot');
            if (!container) return;

            const loans = this.ensureLoansArray();
            const agg = computeLoansAggregate(loans);

            if (loans.length > 0 && !loans.some(l => String(l.id) === String(this._selectedLoanId))) {
                this._selectedLoanId = loans[0].id;
            } else if (loans.length === 0) {
                this._selectedLoanId = '';
            }

            const selectedRes = agg.details.find(d => String(d.loan.id) === String(this._selectedLoanId)) || null;

            // 1. 6 大多筆總和 KPI 看板
            const kpiHtml = `
                <section class="rounded-xl p-4 shadow-sm" style="background:var(--card-surface,#faf8f5);border:1px solid var(--border-soft,#d3ccc0);">
                    <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <div class="flex items-center gap-2">
                            <span class="text-sm font-bold" style="color:var(--text-title,#222e27);">📊 信貸與其他借貸多筆總和看板</span>
                            <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full" style="background:#eef2ef;color:#1f4d36;border:1px solid #86b59c;">進行中 ${agg.activeCount} 筆${agg.settledCount > 0 ? ` · 已結清 ${agg.settledCount} 筆` : ''}</span>
                        </div>
                        <button type="button" id="btnAddPersonalLoan" onclick="Sys14Loans.addNewLoan()" class="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg shadow-sm transition cursor-pointer" style="background:#222e27;color:#ffffff;border:1px solid #16201a;">
                            <i class="fa-solid fa-plus"></i> 新增借貸
                        </button>
                    </div>
                    <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                        <div class="p-3 rounded-lg" style="background:#f5f7f5;border:1px solid #d3ccc0;">
                            <div class="text-[11px] font-semibold" style="color:#475569;">原始總本金</div>
                            <div id="loansKpiOrigPrincipal" class="text-base font-mono font-black mt-1 tabular-nums" style="color:#1f2937;">${fmtMoney(agg.totalOrigPrincipal)}</div>
                            <div class="text-[10px] mt-0.5" style="color:#64748b;">進行中借貸合計</div>
                        </div>
                        <div class="p-3 rounded-lg" style="background:#fef2f2;border:1px solid #fecaca;">
                            <div class="text-[11px] font-semibold" style="color:#991b1b;">目前剩餘總本金</div>
                            <div id="loansKpiRemBal" class="text-base font-mono font-black mt-1 tabular-nums" style="color:#b8334a;">${fmtMoney(agg.totalRemainingBal)}</div>
                            <div class="text-[10px] mt-0.5" style="color:#7f1d1d;">已還本 ${fmtMoney(Math.max(0, agg.totalOrigPrincipal - agg.totalRemainingBal))}</div>
                        </div>
                        <div class="p-3 rounded-lg" style="background:#fff7ed;border:1px solid #fdba74;">
                            <div class="text-[11px] font-semibold" style="color:#9a3412;">本月應繳總月付金</div>
                            <div id="loansKpiMonthlyPay" class="text-base font-mono font-black mt-1 tabular-nums" style="color:#c86f32;">${fmtMoney(agg.totalMonthlyPay)}</div>
                            <div class="text-[10px] mt-0.5" style="color:#7c2d12;">年繳約 ${fmtWan(agg.totalMonthlyPay * 12)}</div>
                        </div>
                        <div class="p-3 rounded-lg" style="background:#eef2ef;border:1px solid #86b59c;">
                            <div class="text-[11px] font-semibold" style="color:#1f4d36;">加權平均年利率</div>
                            <div id="loansKpiWeightedRate" class="text-base font-mono font-black mt-1 tabular-nums" style="color:#14532d;">${agg.weightedAvgRate.toFixed(2)}%</div>
                            <div class="text-[10px] mt-0.5" style="color:#3b5245;">依剩餘本金加權</div>
                        </div>
                        <div class="p-3 rounded-lg" style="background:#f8fafc;border:1px solid #cbd5e1;">
                            <div class="text-[11px] font-semibold" style="color:#475569;">剩餘預估總利息</div>
                            <div id="loansKpiRemInterest" class="text-base font-mono font-black mt-1 tabular-nums" style="color:#334155;">${fmtMoney(agg.totalRemainingInterest)}</div>
                            <div class="text-[10px] mt-0.5" style="color:#64748b;">當期及未來合計</div>
                        </div>
                        <div class="p-3 rounded-lg" style="background:#ecfdf5;border:1px solid #86efac;">
                            <div class="text-[11px] font-semibold" style="color:#166534;">預估全數結清日</div>
                            <div id="loansKpiLatestPayoff" class="text-base font-mono font-black mt-1 tabular-nums" style="color:#14532d;">${escapeHtml(agg.latestPayoffYm)}</div>
                            <div class="text-[10px] mt-0.5" style="color:#166534;">最晚清償年月</div>
                        </div>
                    </div>
                </section>
            `;

            // 2. 多筆借貸切換清單
            const cardsHtml = agg.details.length === 0
                ? `<div class="rounded-xl p-8 text-center" style="background:#fffdf9;border:1.5px dashed #cbd5e1;color:#475569;">
                       <div class="text-sm font-bold mb-1" style="color:#1f2937;">尚未建立任何信貸或其他借貸</div>
                       <p class="text-xs mb-3">支援信用貸款、汽車貸款、保單借款、就學貸款與親友借貸；可多筆同時追蹤、設定兩段式利率與提前部分還本省息試算。</p>
                       <button type="button" onclick="Sys14Loans.addNewLoan()" class="inline-flex items-center gap-1.5 text-xs font-bold px-4 py-2 rounded-lg cursor-pointer" style="background:#222e27;color:#ffffff;">
                           <i class="fa-solid fa-plus"></i> 建立第一筆借貸
                       </button>
                   </div>`
                : `<section class="rounded-xl p-4 shadow-sm" style="background:var(--card-surface,#faf8f5);border:1px solid var(--border-soft,#d3ccc0);">
                       <div class="text-xs font-bold mb-2.5 flex items-center justify-between" style="color:var(--text-title,#222e27);">
                           <span>🗂 多筆借貸管理清單（點擊卡片切換編輯與攤還表）</span>
                           <span class="text-[11px]" style="color:#64748b;">共 ${agg.totalCount} 筆</span>
                       </div>
                       <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5" id="sys14LoanCardsGrid">
                           ${agg.details.map(res => {
                               const l = res.loan;
                               const isSel = String(l.id) === String(this._selectedLoanId);
                               const catMeta = LOAN_CATEGORIES[l.category] || LOAN_CATEGORIES.credit;
                               const isSettled = l.status === 'settled';
                               return `
                                   <div data-loan-card="${escapeHtml(l.id)}" onclick="Sys14Loans.selectLoan('${escapeHtml(l.id)}')" class="rounded-xl p-3 cursor-pointer transition" style="background:${isSel ? '#ffffff' : '#f8f6f1'};border:${isSel ? '2px solid #222e27' : '1px solid #d3ccc0'};opacity:${isSettled ? '0.78' : '1'};">
                                       <div class="flex items-start justify-between gap-2">
                                           <div class="min-w-0">
                                               <div class="flex items-center gap-1.5 flex-wrap">
                                                   <span class="text-[10px] font-bold px-1.5 py-0.5 rounded" style="background:${catMeta.badgeBg};color:${catMeta.badgeText};border:1px solid ${catMeta.badgeBorder};">${escapeHtml(catMeta.label)}</span>
                                                   <span class="text-[10px] font-bold px-1.5 py-0.5 rounded" style="background:${isSettled ? '#e2e8f0' : '#dcfce7'};color:${isSettled ? '#475569' : '#166534'};">${isSettled ? '已結清' : '進行中'}</span>
                                               </div>
                                               <div class="font-bold text-sm mt-1 truncate" style="color:#1f2937;">${escapeHtml(l.name)}</div>
                                               <div class="text-[11px]" style="color:#64748b;">${escapeHtml(l.lender || '未填寫核貸機構')} · ${l.termMonths} 期 · ${res.currentAnnualRate.toFixed(2)}%</div>
                                           </div>
                                           <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
                                               <button type="button" onclick="Sys14Loans.duplicateLoan('${escapeHtml(l.id)}')" title="複製借貸" class="px-1.5 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;"><i class="fa-regular fa-copy"></i></button>
                                               <button type="button" onclick="Sys14Loans.toggleLoanStatus('${escapeHtml(l.id)}')" title="${isSettled ? '重新啟用' : '標記已結清'}" class="px-1.5 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:${isSettled ? '#ecfdf5' : '#fff7ed'};color:${isSettled ? '#166534' : '#9a3412'};border:1px solid ${isSettled ? '#86efac' : '#fdba74'};">${isSettled ? '啟用' : '結清'}</button>
                                               <button type="button" onclick="Sys14Loans.openDeleteConfirmModal('${escapeHtml(l.id)}')" title="刪除" class="px-1.5 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:#fef2f2;color:#b8334a;border:1px solid #fecaca;"><i class="fa-solid fa-trash"></i></button>
                                           </div>
                                       </div>
                                       <div class="grid grid-cols-3 gap-2 mt-2.5 pt-2 text-xs" style="border-top:1px dashed #d3ccc0;">
                                           <div>
                                               <div class="text-[10px]" style="color:#64748b;">剩餘本金</div>
                                               <div class="font-mono font-bold" style="color:#b8334a;">${fmtMoney(res.currentBalance)}</div>
                                           </div>
                                           <div>
                                               <div class="text-[10px]" style="color:#64748b;">當期月付</div>
                                               <div class="font-mono font-bold" style="color:#c86f32;">${fmtMoney(res.currentMonthlyPayment)}</div>
                                           </div>
                                           <div class="text-right">
                                               <div class="text-[10px]" style="color:#64748b;">預估結清</div>
                                               <div class="font-mono font-bold" style="color:#166534;">${escapeHtml(res.payoffYearMonth || '--')}</div>
                                           </div>
                                       </div>
                                   </div>
                               `;
                           }).join('')}
                       </div>
                   </section>`;

            // 3. 單筆參數編輯＋提前部分還本＋逐月攤還表
            let detailHtml = '';
            if (selectedRes) {
                const l = selectedRes.loan;
                const rows = selectedRes.rows || [];
                let displayRows = rows;
                let hiddenBeforeCount = 0;
                if (!this._showAllRows && rows.length > 18) {
                    const firstNonPaidIdx = rows.findIndex(r => r.status !== 'paid');
                    const startSlice = firstNonPaidIdx >= 0 ? Math.max(0, firstNonPaidIdx - 3) : Math.max(0, rows.length - 12);
                    hiddenBeforeCount = startSlice;
                    displayRows = rows.slice(startSlice);
                }

                detailHtml = `
                    <!-- 單筆參數與彈性試算 -->
                    <section class="rounded-xl p-4 shadow-sm space-y-4" style="background:#ffffff;border:1px solid var(--border-soft,#d3ccc0);">
                        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5" style="border-bottom:1px solid #e2e8f0;">
                            <div class="flex items-center gap-2 flex-wrap">
                                <h2 class="text-sm font-bold" style="color:#1f2937;">⚙️ 單筆借貸參數與試算：${escapeHtml(l.name)}</h2>
                                <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded" style="background:#ecfdf5;color:#14532d;border:1px solid #86efac;">含開辦費 APR 參考：${selectedRes.apr.toFixed(2)}%</span>
                                ${selectedRes.savedInterest > 0 ? `<span id="s14SavedInterestBadge" class="text-[11px] font-mono font-bold px-2 py-0.5 rounded" style="background:#fff7ed;color:#9a3412;border:1px solid #fdba74;">🔥 提前還本已省息 ${fmtMoney(selectedRes.savedInterest)}${selectedRes.savedMonths > 0 ? `（縮短 ${selectedRes.savedMonths} 期）` : ''}</span>` : ''}
                            </div>
                            <div class="text-xs font-mono font-bold" style="color:#166534;">
                                總利息 ${fmtMoney(selectedRes.totalInterest)} ｜ 預估結清 ${escapeHtml(selectedRes.payoffYearMonth || '--')}
                            </div>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">借貸名稱</label>
                                <input type="text" id="s14LoanName" value="${escapeHtml(l.name)}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','name',this.value)" class="w-full input-natural rounded-lg px-2.5 py-1.5 font-bold" />
                            </div>
                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">借貸分類</label>
                                <select id="s14LoanCat" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','category',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-bold text-[#1f2937]">
                                    ${Object.keys(LOAN_CATEGORIES).map(k => `<option value="${k}" ${l.category === k ? 'selected' : ''}>${LOAN_CATEGORIES[k].label}</option>`).join('')}
                                </select>
                            </div>
                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">核貸銀行／機構</label>
                                <input type="text" id="s14LoanLender" value="${escapeHtml(l.lender)}" placeholder="如：玉山銀行、Line Bank" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','lender',this.value)" class="w-full input-natural rounded-lg px-2.5 py-1.5 font-semibold" />
                            </div>
                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">借貸狀態</label>
                                <select id="s14LoanStatus" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','status',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-bold text-[#1f2937]">
                                    <option value="active" ${l.status === 'active' ? 'selected' : ''}>進行中（計入總負債）</option>
                                    <option value="settled" ${l.status === 'settled' ? 'selected' : ''}>已結清（不計入進行中負債）</option>
                                </select>
                            </div>

                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">原始貸款本金 (元)</label>
                                <input type="number" id="s14LoanPrincipal" min="0" step="10000" value="${l.principal}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','principal',this.value)" class="w-full input-natural rounded-lg px-2.5 py-1.5 font-mono font-bold text-right" />
                            </div>
                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">總期數 (月)</label>
                                <input type="number" id="s14LoanTerm" min="1" max="480" value="${l.termMonths}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','termMonths',this.value)" class="w-full input-natural rounded-lg px-2.5 py-1.5 font-mono font-bold text-center" />
                            </div>
                            <div>
                                <label class="block font-bold mb-1" style="color:#475569;">撥款日期</label>
                                <input type="date" id="s14LoanStartDate" value="${escapeHtml(l.startDate)}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','startDate',this.value)" class="w-full input-natural rounded-lg px-2.5 py-1.5 font-mono font-bold" />
                            </div>
                            <div class="grid grid-cols-2 gap-2">
                                <div>
                                    <label class="block font-bold mb-1" style="color:#475569;">每月繳款日</label>
                                    <input type="number" id="s14LoanPayDay" min="1" max="28" value="${l.payDay}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','payDay',this.value)" class="w-full input-natural rounded-lg px-2 py-1.5 font-mono font-bold text-center" />
                                </div>
                                <div>
                                    <label class="block font-bold mb-1" style="color:#475569;">開辦費 (元)</label>
                                    <input type="number" id="s14LoanFee" min="0" step="500" value="${l.originationFee}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','originationFee',this.value)" class="w-full input-natural rounded-lg px-2 py-1.5 font-mono font-bold text-right" />
                                </div>
                            </div>
                        </div>

                        <!-- 利率模式與還款方式 -->
                        <div class="rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs" style="background:#f5f7f5;border:1px solid #d3ccc0;">
                            <div>
                                <label class="block font-bold mb-1" style="color:#1f4d36;">利率模式</label>
                                <select id="s14LoanRateMode" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','rateMode',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-bold text-[#1f2937]">
                                    <option value="fixed" ${l.rateMode === 'fixed' ? 'selected' : ''}>一段式固定利率</option>
                                    <option value="two_tier" ${l.rateMode === 'two_tier' ? 'selected' : ''}>兩段式階梯利率</option>
                                </select>
                            </div>
                            ${l.rateMode === 'fixed' ? `
                                <div>
                                    <label class="block font-bold mb-1" style="color:#c86f32;">固定年利率 (%)</label>
                                    <input type="number" id="s14LoanRateFixed" min="0" max="30" step="0.01" value="${l.rateFixed}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','rateFixed',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-mono font-bold text-right text-[#1f2937]" />
                                </div>
                                <div class="hidden lg:block"></div>
                                <div class="hidden lg:block"></div>
                            ` : `
                                <div>
                                    <label class="block font-bold mb-1" style="color:#166534;">前 N 期優惠月數</label>
                                    <input type="number" id="s14LoanTier1Months" min="1" max="${l.termMonths}" value="${l.tier1Months}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','tier1Months',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-mono font-bold text-center text-[#1f2937]" />
                                </div>
                                <div>
                                    <label class="block font-bold mb-1" style="color:#166534;">前 ${l.tier1Months} 期利率 (%)</label>
                                    <input type="number" id="s14LoanRateTier1" min="0" max="30" step="0.01" value="${l.rateTier1}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','rateTier1',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-mono font-bold text-right text-[#1f2937]" />
                                </div>
                                <div>
                                    <label class="block font-bold mb-1" style="color:#c86f32;">第 ${l.tier1Months + 1} 期起利率 (%)</label>
                                    <input type="number" id="s14LoanRateTier2" min="0" max="30" step="0.01" value="${l.rateTier2}" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','rateTier2',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-mono font-bold text-right text-[#1f2937]" />
                                </div>
                            `}
                            <div>
                                <label class="block font-bold mb-1" style="color:#1f4d36;">還款方式</label>
                                <select id="s14LoanRepayMethod" onchange="Sys14Loans.updateLoanField('${escapeHtml(l.id)}','repayMethod',this.value)" class="w-full bg-white border border-[#d3ccc0] rounded-lg px-2.5 py-1.5 font-bold text-[#1f2937]">
                                    ${Object.keys(REPAY_METHODS).map(k => `<option value="${k}" ${l.repayMethod === k ? 'selected' : ''}>${REPAY_METHODS[k]}</option>`).join('')}
                                </select>
                            </div>
                        </div>

                        <!-- 提前部分還本紀錄區 -->
                        <div class="rounded-xl p-3.5 space-y-3" style="background:#fffdf9;border:1px solid #dfd8cc;">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <div class="text-xs font-bold" style="color:#1f2937;">💸 提前部分還本／實際還款紀錄</div>
                                <div class="text-[11px] font-mono font-bold" style="color:#166534;">
                                    累計提前還本：${fmtMoney(selectedRes.totalPrepaid)} ｜ 累計省息：${fmtMoney(selectedRes.savedInterest)}
                                </div>
                            </div>
                            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs items-end">
                                <div>
                                    <label class="block font-semibold mb-1" style="color:#475569;">還本日期</label>
                                    <input type="date" id="s14PrepDate" value="${escapeHtml(todayIso())}" class="w-full bg-white border border-[#cbd5e1] rounded-lg px-2 py-1.5 font-mono text-[#1f2937]" />
                                </div>
                                <div>
                                    <label class="block font-semibold mb-1" style="color:#475569;">提前還本金額 (元)</label>
                                    <input type="number" id="s14PrepAmount" min="1000" step="10000" placeholder="例如 100000" class="w-full bg-white border border-[#cbd5e1] rounded-lg px-2 py-1.5 font-mono font-bold text-right text-[#1f2937]" />
                                </div>
                                <div>
                                    <label class="block font-semibold mb-1" style="color:#475569;">重算方式</label>
                                    <select id="s14PrepMode" class="w-full bg-white border border-[#cbd5e1] rounded-lg px-2 py-1.5 font-bold text-[#1f2937]">
                                        <option value="reduce_payment">維持期數降月付</option>
                                        <option value="reduce_term">維持月付縮期數</option>
                                    </select>
                                </div>
                                <div>
                                    <label class="block font-semibold mb-1" style="color:#475569;">備註 (選填)</label>
                                    <input type="text" id="s14PrepNote" placeholder="如：年終獎金還本" class="w-full bg-white border border-[#cbd5e1] rounded-lg px-2 py-1.5 text-[#1f2937]" />
                                </div>
                                <button type="button" id="s14AddPrepBtn" onclick="Sys14Loans.addPrepaymentFromForm('${escapeHtml(l.id)}')" class="w-full py-1.5 px-3 rounded-lg font-bold text-xs cursor-pointer" style="background:#1f5c44;color:#ffffff;border:1px solid #164432;">
                                    ＋ 新增還本紀錄
                                </button>
                            </div>
                            ${l.prepayments.length === 0
                                ? `<div class="text-[11px] py-1" style="color:#64748b;">尚無提前還本紀錄；新增後將即時重算剩餘本金、省下總利息、新結清日與下方攤還表。</div>`
                                : `<div class="overflow-x-auto">
                                       <table class="w-full text-xs border-collapse">
                                           <thead>
                                               <tr style="background:#eef2ef;color:#1f2937;">
                                                   <th class="p-2 border border-[#d3ccc0] text-left">日期</th>
                                                   <th class="p-2 border border-[#d3ccc0] text-right">還本金額</th>
                                                   <th class="p-2 border border-[#d3ccc0] text-left">重算方式</th>
                                                   <th class="p-2 border border-[#d3ccc0] text-left">備註</th>
                                                   <th class="p-2 border border-[#d3ccc0] text-center">操作</th>
                                               </tr>
                                           </thead>
                                           <tbody>
                                               ${l.prepayments.map(pr => `
                                                   <tr>
                                                       <td class="p-2 border border-[#e2e8f0] font-mono">${escapeHtml(pr.date)}</td>
                                                       <td class="p-2 border border-[#e2e8f0] font-mono font-bold text-right" style="color:#166534;">${fmtMoney(pr.amount)}</td>
                                                       <td class="p-2 border border-[#e2e8f0] font-semibold">${escapeHtml(PREPAY_MODES[pr.mode] || PREPAY_MODES.reduce_payment)}</td>
                                                       <td class="p-2 border border-[#e2e8f0]" style="color:#475569;">${escapeHtml(pr.note || '-')}</td>
                                                       <td class="p-2 border border-[#e2e8f0] text-center">
                                                           <button type="button" onclick="Sys14Loans.deletePrepayment('${escapeHtml(l.id)}','${escapeHtml(pr.id)}')" class="px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer" style="background:#fef2f2;color:#b8334a;border:1px solid #fecaca;">刪除</button>
                                                       </td>
                                                   </tr>
                                               `).join('')}
                                           </tbody>
                                       </table>
                                   </div>`
                            }
                        </div>

                        <!-- 逐月攤還明細表 -->
                        <div class="space-y-2">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <div class="text-xs font-bold" style="color:#1f2937;">
                                    📅 逐月攤還明細表（共 ${rows.length} 期${hiddenBeforeCount > 0 ? `，已隱藏前 ${hiddenBeforeCount} 期已繳紀錄` : ''}）
                                </div>
                                ${rows.length > 18 ? `
                                    <button type="button" id="s14ToggleAllRowsBtn" onclick="Sys14Loans.toggleShowAllRows()" class="px-3 py-1 rounded-lg text-xs font-bold cursor-pointer" style="background:#eef2ef;color:#1f4d36;border:1px solid #86b59c;">
                                        ${this._showAllRows ? '僅顯示近期與未來' : `展開全部 ${rows.length} 期`}
                                    </button>
                                ` : ''}
                            </div>
                            <div class="overflow-x-auto max-h-[420px] max-h-scroll rounded-lg" style="border:1px solid #d3ccc0;">
                                <table class="w-full text-xs border-collapse" id="sys14LoanAmortTable">
                                    <thead class="sticky top-0 z-10" style="background:#eef2ef;color:#1f2937;">
                                        <tr>
                                            <th class="p-2 border border-[#d3ccc0] text-center">期數</th>
                                            <th class="p-2 border border-[#d3ccc0] text-center">繳款日</th>
                                            <th class="p-2 border border-[#d3ccc0] text-right">適用利率</th>
                                            <th class="p-2 border border-[#d3ccc0] text-right">當期月付金</th>
                                            <th class="p-2 border border-[#d3ccc0] text-right">償還本金</th>
                                            <th class="p-2 border border-[#d3ccc0] text-right">支付利息</th>
                                            <th class="p-2 border border-[#d3ccc0] text-right">提前還本</th>
                                            <th class="p-2 border border-[#d3ccc0] text-right">期末剩餘本金</th>
                                            <th class="p-2 border border-[#d3ccc0] text-center">狀態</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${displayRows.map(r => {
                                            const stBadge = r.status === 'paid'
                                                ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold" style="background:#e2e8f0;color:#475569;">已繳</span>`
                                                : (r.status === 'current'
                                                    ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold" style="background:#fff7ed;color:#9a3412;border:1px solid #fdba74;">當期</span>`
                                                    : `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold" style="background:#ecfdf5;color:#166534;">未來</span>`);
                                            const rowBg = r.status === 'current' ? '#fffbeb' : (r.prepayAmt > 0 ? '#f0fdf4' : '#ffffff');
                                            return `
                                                <tr style="background:${rowBg};color:#1f2937;">
                                                    <td class="p-1.5 border border-[#e2e8f0] text-center font-mono font-bold">${r.period}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-center font-mono">${escapeHtml(r.payDate)}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-right font-mono">${r.annualRate.toFixed(2)}%</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-right font-mono font-bold" style="color:#c86f32;">${fmtMoney(r.monthlyPay)}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-right font-mono" style="color:#166534;">${fmtMoney(r.prinPaid)}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-right font-mono" style="color:#64748b;">${fmtMoney(r.interest)}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-right font-mono font-bold" style="color:${r.prepayAmt > 0 ? '#15803d' : '#94a3b8'};">${r.prepayAmt > 0 ? fmtMoney(r.prepayAmt) : '-'}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-right font-mono font-bold" style="color:${r.endBal > 0 ? '#b8334a' : '#166534'};">${fmtMoney(r.endBal)}</td>
                                                    <td class="p-1.5 border border-[#e2e8f0] text-center">${stBadge}</td>
                                                </tr>
                                            `;
                                        }).join('')}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </section>
                `;
            }

            container.innerHTML = `<div class="space-y-4">${kpiHtml}${cardsHtml}${detailHtml}</div>`;
        }
    };

    global.Sys14Loans = Sys14Loans;
})(window);
