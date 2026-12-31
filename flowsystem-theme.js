/**
 * flowsystem-theme.js — FlowSystem 全站 16 系統一致化主題與柔霧護眼引擎 (v2.5)
 * 設計規範：
 *  1. 精選 8 款純淨色調主題（鼠尾草綠／麥穗黃／玫瑰紅／琥珀橘／櫻花粉／螢光綠／暮霧茶褐／微嵐青石）
 *  2. 內建「背景與卡片明暗微調器 (-15% ~ +30%，每階 3%)」，採 HSL 動態明度重算，不影響紅綠數字與圖表色彩
 *  3. 圖表區塊與卡片同步護眼色階，並與外層背景保留柔和層次感
 *  4. 全面統一 16 系統頂部標頭、墨綠/紫色標題條、thead 表格頭為 SYS_07 淡霧實框 + 清晰黑字
 *  5. index.html 首頁「全方位模組系統一覽」採大字級圓角毛玻璃卡片設計
 *  6. 含 index.html 與全站 16 系統皆採用右下角極簡隱藏式浮動膠囊切換，跨分頁即時同步
 */
(function (global) {
    'use strict';

    var STORAGE_KEY = 'flowsystem_ambient_theme_v1';
    var CHANNEL_NAME = 'LIFESTYLE_SYNC_CHANNEL_V1';
    var STYLE_ID = 'flowsystem-ambient-theme-style';
    var PILL_ID = 'flowsystem-floating-theme-pill';
    var MIN_BRIGHTNESS = -15;
    var MAX_BRIGHTNESS = 30;
    var BRIGHTNESS_STEP = 3;

    var THEMES = [
        {
            id: 'mist_sage',
            name: '柔霧鼠尾草',
            en: 'Mist Sage',
            group: 'green',
            groupLabel: '經典鼠尾草綠',
            icon: '🌿',
            desc: 'SYS_07 經典鼠尾草綠・溫潤通透不刺眼、長時間看盤首選',
            vars: {
                bg: '#89a391',
                bg2: '#7d9785',
                card: '#dde6df',
                cardSoft: '#d0ddd4',
                border: '#98b0a0',
                borderStrong: '#627d6b',
                text: '#16221a',
                textMuted: '#3b5143',
                accent: '#274232',
                accentHover: '#1a2f23',
                accentSoft: 'rgba(39, 66, 50, 0.13)',
                headerBg: 'rgba(39, 66, 50, 0.10)',
                headerBorder: '#375845',
                headerText: '#142018',
                gridLine: 'rgba(22, 34, 26, 0.08)',
                chartText: '#19261d',
                chartGrid: 'rgba(22, 34, 26, 0.15)',
                swatch: ['#89a391', '#dde6df', '#274232']
            }
        },
        {
            id: 'mist_neon_lime',
            name: '柔霧螢光綠',
            en: 'Mist Neon Lime',
            group: 'neon_green',
            groupLabel: '活力螢光綠',
            icon: '⚡',
            desc: '鮮明螢光萊姆綠基底・保留清新電競活力與清晰深色字體對比',
            vars: {
                bg: '#7fb86a',
                bg2: '#71ab5c',
                card: '#e1f0da',
                cardSoft: '#d2e6c9',
                border: '#8fc27c',
                borderStrong: '#4e8a38',
                text: '#13240d',
                textMuted: '#345428',
                accent: '#2c7513',
                accentHover: '#1f570b',
                accentSoft: 'rgba(64, 176, 26, 0.16)',
                headerBg: 'rgba(64, 176, 26, 0.12)',
                headerBorder: '#3c991c',
                headerText: '#11210c',
                gridLine: 'rgba(19, 36, 13, 0.08)',
                chartText: '#162910',
                chartGrid: 'rgba(19, 36, 13, 0.15)',
                swatch: ['#7fb86a', '#e1f0da', '#2c7513']
            }
        },
        {
            id: 'mist_sakura',
            name: '柔霧櫻花粉',
            en: 'Mist Sakura Pink',
            group: 'pink',
            groupLabel: '柔美櫻花粉',
            icon: '🌸',
            desc: '溫柔粉紅櫻花基底・輕盈柔和且兼顧報表數字可讀性',
            vars: {
                bg: '#b88c99',
                bg2: '#ab7e8b',
                card: '#f0e1e6',
                cardSoft: '#e5d1d8',
                border: '#c7a0ac',
                borderStrong: '#8f5d6d',
                text: '#26151b',
                textMuted: '#5c3c47',
                accent: '#8a3554',
                accentHover: '#69243d',
                accentSoft: 'rgba(138, 53, 84, 0.13)',
                headerBg: 'rgba(138, 53, 84, 0.10)',
                headerBorder: '#9e4364',
                headerText: '#241319',
                gridLine: 'rgba(38, 21, 27, 0.08)',
                chartText: '#2b181f',
                chartGrid: 'rgba(38, 21, 27, 0.15)',
                swatch: ['#b88c99', '#f0e1e6', '#8a3554']
            }
        },
        {
            id: 'mist_rosewood',
            name: '柔霧玫瑰紅',
            en: 'Mist Rosewood',
            group: 'red',
            groupLabel: '典雅玫瑰紅',
            icon: '🌹',
            desc: '低飽和柔霧玫瑰紅・溫潤沉穩不刺眼，具典雅質感',
            vars: {
                bg: '#967378',
                bg2: '#88666b',
                card: '#e5d8da',
                cardSoft: '#d9c9cc',
                border: '#ad8e93',
                borderStrong: '#7a565b',
                text: '#231618',
                textMuted: '#533b3f',
                accent: '#6b2c35',
                accentHover: '#4f1e25',
                accentSoft: 'rgba(107, 44, 53, 0.13)',
                headerBg: 'rgba(107, 44, 53, 0.10)',
                headerBorder: '#7c3842',
                headerText: '#211416',
                gridLine: 'rgba(35, 22, 24, 0.08)',
                chartText: '#28191b',
                chartGrid: 'rgba(35, 22, 24, 0.15)',
                swatch: ['#967378', '#e5d8da', '#6b2c35']
            }
        },
        {
            id: 'mist_terracotta',
            name: '暖霧琥珀橘',
            en: 'Mist Terracotta',
            group: 'orange',
            groupLabel: '溫潤琥珀橘',
            icon: '🍊',
            desc: '柔和陶橘琥珀調・大幅過濾藍光，兼具溫暖活力與閱讀清晰度',
            vars: {
                bg: '#a38268',
                bg2: '#94745b',
                card: '#e8ddd2',
                cardSoft: '#dcd0c3',
                border: '#b89b84',
                borderStrong: '#82644e',
                text: '#241a12',
                textMuted: '#564334',
                accent: '#7a431d',
                accentHover: '#5c3113',
                accentSoft: 'rgba(122, 67, 29, 0.13)',
                headerBg: 'rgba(122, 67, 29, 0.10)',
                headerBorder: '#8d5026',
                headerText: '#211710',
                gridLine: 'rgba(36, 26, 18, 0.08)',
                chartText: '#291e15',
                chartGrid: 'rgba(36, 26, 18, 0.15)',
                swatch: ['#a38268', '#e8ddd2', '#7a431d']
            }
        },
        {
            id: 'mist_honey',
            name: '暖霧麥穗黃',
            en: 'Mist Honey',
            group: 'yellow',
            groupLabel: '柔和麥穗黃',
            icon: '🌻',
            desc: '溫潤麥穗暖黃・低眩光不刺眼，明亮愉悅且具極佳閱讀對比',
            vars: {
                bg: '#a89a6c',
                bg2: '#9a8c5f',
                card: '#e9e4cf',
                cardSoft: '#ded8be',
                border: '#b8ac82',
                borderStrong: '#877a4d',
                text: '#242012',
                textMuted: '#574f32',
                accent: '#6e5716',
                accentHover: '#52400d',
                accentSoft: 'rgba(110, 87, 22, 0.14)',
                headerBg: 'rgba(110, 87, 22, 0.11)',
                headerBorder: '#7d641d',
                headerText: '#211d10',
                gridLine: 'rgba(36, 32, 18, 0.08)',
                chartText: '#292414',
                chartGrid: 'rgba(36, 32, 18, 0.15)',
                swatch: ['#a89a6c', '#e9e4cf', '#6e5716']
            }
        },
        {
            id: 'dusk_taupe',
            name: '暮霧茶褐',
            en: 'Dusk Taupe',
            group: 'brown',
            groupLabel: '沉穩茶褐',
            icon: '🌇',
            desc: '低藍光暖茶紙感・柔和減緩螢幕強光反差',
            vars: {
                bg: '#9c9284',
                bg2: '#8f8577',
                card: '#e5dfd4',
                cardSoft: '#d9d1c4',
                border: '#aa9f90',
                borderStrong: '#756b5d',
                text: '#201b16',
                textMuted: '#4e463d',
                accent: '#543e2b',
                accentHover: '#3d2c1e',
                accentSoft: 'rgba(84, 62, 43, 0.13)',
                headerBg: 'rgba(84, 62, 43, 0.10)',
                headerBorder: '#654b35',
                headerText: '#1d1813',
                gridLine: 'rgba(32, 27, 22, 0.08)',
                chartText: '#25201a',
                chartGrid: 'rgba(32, 27, 22, 0.15)',
                swatch: ['#9c9284', '#e5dfd4', '#543e2b']
            }
        },
        {
            id: 'mist_blue',
            name: '微嵐青石',
            en: 'Mist Blue',
            group: 'blue',
            groupLabel: '沉靜青石藍',
            icon: '🌊',
            desc: '沉靜青嵐降噪・圖表與表格邊框對比俐落',
            vars: {
                bg: '#8096a6',
                bg2: '#738999',
                card: '#dce5ec',
                cardSoft: '#cedae3',
                border: '#94a8b8',
                borderStrong: '#5b7285',
                text: '#152029',
                textMuted: '#3b4f5e',
                accent: '#20425c',
                accentHover: '#152f44',
                accentSoft: 'rgba(32, 66, 92, 0.13)',
                headerBg: 'rgba(32, 66, 92, 0.10)',
                headerBorder: '#2c5575',
                headerText: '#131d26',
                gridLine: 'rgba(21, 32, 41, 0.08)',
                chartText: '#182530',
                chartGrid: 'rgba(21, 32, 41, 0.15)',
                swatch: ['#8096a6', '#dce5ec', '#20425c']
            }
        }
    ];

    var THEME_MAP = {};
    THEMES.forEach(function (t) { THEME_MAP[t.id] = t; });

    var LEGACY_ALIAS = {
        sage_deep: 'mist_sage',
        oat_linen: 'dusk_taupe',
        slate_mist: 'mist_blue',
        morning_dew: 'mist_sage',
        mist_slate_blue: 'mist_blue',
        night_forest: 'mist_sage',
        night_reading_sage: 'mist_sage',
        midnight_slate: 'mist_blue',
        night_reading_slate: 'mist_blue',
        night_reading_mocha: 'dusk_taupe',
        night_reading_plum: 'mist_rosewood'
    };

    var listeners = [];
    var bc = null;
    try {
        if (typeof BroadcastChannel !== 'undefined') {
            bc = new BroadcastChannel(CHANNEL_NAME);
            bc.onmessage = function (ev) {
                if (ev && ev.data && ev.data.type === 'FLOWSYSTEM_THEME_CHANGE') {
                    applyCurrentTheme(false);
                }
            };
        }
    } catch (e) {}

    // ================= HSL 動態明度安全重算工具 =================
    function clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    function hexToHsl(hex) {
        var h = String(hex || '').replace('#', '').trim();
        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        if (!/^[0-9a-f]{6}$/i.test(h)) return null;
        var r = parseInt(h.slice(0, 2), 16) / 255;
        var g = parseInt(h.slice(2, 4), 16) / 255;
        var b = parseInt(h.slice(4, 6), 16) / 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b);
        var d = max - min;
        var hue = 0, sat = 0, lit = (max + min) / 2;
        if (d !== 0) {
            sat = d / (1 - Math.abs(2 * lit - 1));
            switch (max) {
                case r: hue = ((g - b) / d) % 6; break;
                case g: hue = (b - r) / d + 2; break;
                case b: hue = (r - g) / d + 4; break;
            }
            hue = Math.round(hue * 60);
            if (hue < 0) hue += 360;
        }
        return { h: hue, s: sat * 100, l: lit * 100 };
    }

    function hslToHex(h, s, l) {
        s /= 100;
        l /= 100;
        var c = (1 - Math.abs(2 * l - 1)) * s;
        var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        var m = l - c / 2;
        var r = 0, g = 0, b = 0;
        if (h < 60) { r = c; g = x; b = 0; }
        else if (h < 120) { r = x; g = c; b = 0; }
        else if (h < 180) { r = 0; g = c; b = x; }
        else if (h < 240) { r = 0; g = x; b = c; }
        else if (h < 300) { r = x; g = 0; b = c; }
        else { r = c; g = 0; b = x; }
        var toHex = function (n) {
            var v = Math.round(clamp((n + m) * 255, 0, 255)).toString(16);
            return v.length === 1 ? '0' + v : v;
        };
        return '#' + toHex(r) + toHex(g) + toHex(b);
    }

    function shiftLightness(hex, deltaPct, minL, maxL) {
        if (!deltaPct) return hex;
        var hsl = hexToHsl(hex);
        if (!hsl) return hex;
        var nextL = clamp(hsl.l + deltaPct, minL, maxL);
        return hslToHex(hsl.h, hsl.s, nextL);
    }

    function getAutoThemeId() {
        var h = new Date().getHours();
        if (h >= 6 && h < 17) return 'mist_sage';
        if (h >= 17 && h < 19.5) return 'mist_terracotta';
        return 'mist_blue';
    }

    function normalizeBrightness(val) {
        var n = Number(val);
        if (!isFinite(n)) return 0;
        return clamp(Math.round(n), MIN_BRIGHTNESS, MAX_BRIGHTNESS);
    }

    function getSetting() {
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                var parsed = JSON.parse(raw);
                if (parsed && parsed.mode) {
                    if (LEGACY_ALIAS[parsed.mode]) parsed.mode = LEGACY_ALIAS[parsed.mode];
                    if (parsed.mode === 'auto' || THEME_MAP[parsed.mode]) {
                        return {
                            mode: parsed.mode,
                            brightness: normalizeBrightness(parsed.brightness || 0),
                            updatedAt: parsed.updatedAt || 0
                        };
                    }
                }
            }
        } catch (e) {}
        return { mode: 'mist_sage', brightness: 0, updatedAt: 0 };
    }

    function getActiveTheme() {
        var setting = getSetting();
        var id = setting.mode === 'auto' ? getAutoThemeId() : setting.mode;
        return THEME_MAP[id] || THEMES[0];
    }

    function saveSetting(nextMode, nextBrightness) {
        var cur = getSetting();
        var mode = nextMode != null ? nextMode : cur.mode;
        if (LEGACY_ALIAS[mode]) mode = LEGACY_ALIAS[mode];
        if (mode !== 'auto' && !THEME_MAP[mode]) mode = cur.mode;
        var brightness = nextBrightness != null ? normalizeBrightness(nextBrightness) : cur.brightness;
        var payload = { mode: mode, brightness: brightness, updatedAt: Date.now() };
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        } catch (e) {}
        if (bc) {
            try { bc.postMessage({ type: 'FLOWSYSTEM_THEME_CHANGE', payload: payload }); } catch (e) {}
        }
        applyCurrentTheme(true);
    }

    function setTheme(mode) {
        saveSetting(mode, null);
    }

    function setBrightness(val) {
        saveSetting(null, val);
    }

    function stepBrightness(delta) {
        var cur = getSetting();
        saveSetting(null, cur.brightness + delta);
    }

    function buildCSS() {
        return [
            '/* FlowSystem Global Soft Eye-Care Theme & SYS_07 Misty Standard (v2.5) */',
            ':root {',
            '  --fs-bg: #89a391;',
            '  --fs-bg2: #7d9785;',
            '  --fs-card: #dde6df;',
            '  --fs-card-soft: #d0ddd4;',
            '  --fs-border: #98b0a0;',
            '  --fs-border-strong: #627d6b;',
            '  --fs-text: #16221a;',
            '  --fs-text-muted: #3b5143;',
            '  --fs-accent: #274232;',
            '  --fs-accent-hover: #1a2f23;',
            '  --fs-accent-soft: rgba(39, 66, 50, 0.13);',
            '  --fs-header-bg: rgba(39, 66, 50, 0.10);',
            '  --fs-header-border: #375845;',
            '  --fs-header-text: #142018;',
            '  --fs-grid-line: rgba(22, 34, 26, 0.08);',
            '}',
            'html[data-fs-theme] body {',
            '  background-color: var(--fs-bg) !important;',
            '  background-image: none !important;',
            '  color: var(--fs-text) !important;',
            '  transition: background-color 0.2s ease, color 0.2s ease;',
            '}',
            '',
            '/* 1. 外層畫布、所有卡片與白底容器同步柔亮護眼 */',
            'html[data-fs-theme] .main-content,',
            'html[data-fs-theme] .app-shell,',
            'html[data-fs-theme] .page-container { background-color: var(--fs-bg) !important; }',
            'html[data-fs-theme] .hero-section { background-color: var(--fs-bg2) !important; }',
            'html[data-fs-theme] .module-card,',
            'html[data-fs-theme] .hub-card,',
            'html[data-fs-theme] .health-kpi-card,',
            'html[data-fs-theme] .card,',
            'html[data-fs-theme] .kpi-card,',
            'html[data-fs-theme] .track-card,',
            'html[data-fs-theme] .control-card,',
            'html[data-fs-theme] .journal-card,',
            'html[data-fs-theme] .stat-card,',
            'html[data-fs-theme] .tree-node,',
            'html[data-fs-theme] .val-box,',
            'html[data-fs-theme] .summary-card,',
            'html[data-fs-theme] .bg-blueprint-card,',
            'html[data-fs-theme] .modal-content,',
            'html[data-fs-theme] .modal-box,',
            'html[data-fs-theme] .bg-white,',
            'html[data-fs-theme] .bg-\\[\\#faf8f5\\],',
            'html[data-fs-theme] .bg-\\[\\#fdfcf9\\],',
            'html[data-fs-theme] .bg-\\[\\#f6f4ef\\],',
            'html[data-fs-theme] .bg-\\[\\#f5f2eb\\],',
            'html[data-fs-theme] .bg-\\[\\#f4f2ec\\] {',
            '  background-color: var(--fs-card) !important;',
            '  border-color: var(--fs-border) !important;',
            '  color: var(--fs-text) !important;',
            '}',
            'html[data-fs-theme] .bg-\\[\\#ece7dd\\],',
            'html[data-fs-theme] .bg-\\[\\#eae5db\\],',
            'html[data-fs-theme] .bg-\\[\\#eae4d9\\],',
            'html[data-fs-theme] .bg-\\[\\#eef2ef\\],',
            'html[data-fs-theme] .bg-slate-50,',
            'html[data-fs-theme] .bg-stone-50,',
            'html[data-fs-theme] .bg-gray-50,',
            'html[data-fs-theme] .bg-slate-100,',
            'html[data-fs-theme] .bg-stone-100,',
            'html[data-fs-theme] .bg-gray-100 {',
            '  background-color: var(--fs-card-soft) !important;',
            '  border-color: var(--fs-border) !important;',
            '}',
            '',
            '/* 1a. index.html 頂部方案 B 單一指揮艙大卡：薄霧淡色半透明底 ＋ 實色外框 */',
            'html[data-fs-theme] #modules-overview .hub-cockpit-card {',
            '  background: rgba(250, 248, 245, 0.78) !important;',
            '  background: color-mix(in srgb, var(--fs-card) 82%, transparent) !important;',
            '  backdrop-filter: blur(12px) saturate(115%);',
            '  -webkit-backdrop-filter: blur(12px) saturate(115%);',
            '  border: 1px solid var(--fs-border) !important;',
            '  border-radius: 13px !important;',
            '  box-shadow: 0 5px 18px rgba(20, 28, 24, 0.08) !important;',
            '}',
            'html[data-fs-theme] #modules-overview .hub-cockpit-card .cockpit-band-nav {',
            '  background: color-mix(in srgb, var(--fs-accent) 10%, transparent) !important;',
            '  border-bottom: 1px solid var(--fs-border) !important;',
            '}',
            'html[data-fs-theme] #modules-overview .hub-cockpit-card .cockpit-brand-title {',
            '  color: var(--fs-text) !important;',
            '}',
            'html[data-fs-theme] #modules-overview .hub-cockpit-card .profile-bar {',
            '  background: transparent !important;',
            '  border: none !important;',
            '  box-shadow: none !important;',
            '}',
            'html[data-fs-theme] #modules-overview .hub-cockpit-card .global-hub-card {',
            '  background: rgba(120, 110, 96, 0.075) !important;',
            '  border: none !important;',
            '  border-top: 1px solid var(--fs-border) !important;',
            '  box-shadow: none !important;',
            '}',
            '',
            '/* 1b. index.html 首頁「全方位模組系統一覽」緊湊左右橫幅毛玻璃設計 */',
            'html[data-fs-theme] #modules-overview .section-header {',
            '  background: rgba(250, 248, 245, 0.78) !important;',
            '  background: color-mix(in srgb, var(--fs-card) 82%, transparent) !important;',
            '  backdrop-filter: blur(12px) saturate(115%);',
            '  -webkit-backdrop-filter: blur(12px) saturate(115%);',
            '  border: 1px solid var(--fs-border) !important;',
            '  border-left: 4px solid var(--fs-accent) !important;',
            '  border-radius: 12px !important;',
            '  padding: 13px 20px !important;',
            '  margin: 0 auto 14px auto !important;',
            '  box-shadow: 0 4px 16px rgba(20, 28, 24, 0.07) !important;',
            '  text-align: left !important;',
            '}',
            'html[data-fs-theme] #modules-overview .section-header .section-tag {',
            '  font-size: 10.5px !important;',
            '  letter-spacing: 1.4px !important;',
            '  color: var(--fs-accent) !important;',
            '  margin: 0 !important;',
            '}',
            'html[data-fs-theme] #modules-overview .section-header h2 {',
            '  font-size: 20px !important;',
            '  font-weight: 800 !important;',
            '  letter-spacing: 0.6px !important;',
            '  line-height: 1.25 !important;',
            '  color: var(--fs-text) !important;',
            '  margin: 0 !important;',
            '}',
            'html[data-fs-theme] #modules-overview .section-header .section-header-accent-line {',
            '  display: none !important;',
            '}',
            'html[data-fs-theme] #modules-overview .section-header p {',
            '  font-size: 12.5px !important;',
            '  line-height: 1.45 !important;',
            '  color: var(--fs-text-muted) !important;',
            '  max-width: none !important;',
            '  margin: 0 !important;',
            '}',
            '',
            '/* 2. 圖表區塊與圖表本身同步護眼色階，並與外層卡片保留柔和層次感 */',
            'html[data-fs-theme] .chart-card,',
            'html[data-fs-theme] .chart-box,',
            'html[data-fs-theme] .chart-container,',
            'html[data-fs-theme] .chart-wrapper,',
            'html[data-fs-theme] [class*="chart-panel"] {',
            '  background-color: var(--fs-card-soft) !important;',
            '  border: 1px solid var(--fs-border) !important;',
            '  color: var(--fs-text) !important;',
            '}',
            'html[data-fs-theme] canvas {',
            '  background-color: transparent !important;',
            '}',
            'html[data-fs-theme] input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),',
            'html[data-fs-theme] select,',
            'html[data-fs-theme] textarea {',
            '  background-color: var(--fs-card-soft) !important;',
            '  color: var(--fs-text) !important;',
            '  border-color: var(--fs-border-strong) !important;',
            '}',
            '',
            '/* 3. 全面消除所有子系統頂部標頭與殘留墨綠/紫色標題條 -> 統一 SYS_07 淡霧實框 + 清晰黑字 */',
            'html[data-fs-theme] .blueprint-header,',
            'html[data-fs-theme] .mist-header,',
            'html[data-fs-theme] header:not(#hero-cover),',
            'html[data-fs-theme] .mist-section-bar,',
            'html[data-fs-theme] :not(#modules-overview) > .section-header,',
            'html[data-fs-theme] .sub-panel-header,',
            'html[data-fs-theme] [class*="from-[#222e27]"],',
            'html[data-fs-theme] [class*="from-[#2a3b31]"],',
            'html[data-fs-theme] [class*="from-[#2f4538]"],',
            'html[data-fs-theme] [class*="from-[#3b5245]"],',
            'html[data-fs-theme] [class*="from-[#5b3b8c]"],',
            'html[data-fs-theme] .bg-\\[\\#222e27\\],',
            'html[data-fs-theme] .bg-\\[\\#2a3b31\\],',
            'html[data-fs-theme] .bg-\\[\\#2f4538\\],',
            'html[data-fs-theme] .bg-\\[\\#3b5245\\],',
            'html[data-fs-theme] .bg-\\[\\#17241e\\],',
            'html[data-fs-theme] .bg-\\[\\#5b3b8c\\],',
            'html[data-fs-theme] .bg-emerald-800,',
            'html[data-fs-theme] .bg-emerald-900,',
            'html[data-fs-theme] .bg-purple-700,',
            'html[data-fs-theme] .bg-purple-800 {',
            '  background: var(--fs-header-bg) !important;',
            '  background-color: var(--fs-card) !important;',
            '  background-image: none !important;',
            '  border: 1.5px solid var(--fs-header-border) !important;',
            '  color: var(--fs-header-text) !important;',
            '  box-shadow: 0 2px 10px rgba(18, 26, 22, 0.08) !important;',
            '}',
            'html[data-fs-theme] thead,',
            'html[data-fs-theme] thead tr,',
            'html[data-fs-theme] thead th {',
            '  background: var(--fs-card-soft) !important;',
            '  background-color: var(--fs-card-soft) !important;',
            '  background-image: none !important;',
            '  color: var(--fs-text) !important;',
            '  border-color: var(--fs-border-strong) !important;',
            '}',
            '',
            '/* 4. 強制所有標題條 / 標頭 / 按鈕內的白色與過淺字體改為清晰黑字 */',
            'html[data-fs-theme] header:not(#hero-cover) *,',
            'html[data-fs-theme] .blueprint-header *,',
            'html[data-fs-theme] .mist-section-bar *,',
            'html[data-fs-theme] [class*="from-[#222e27]"] *,',
            'html[data-fs-theme] [class*="from-[#2a3b31]"] *,',
            'html[data-fs-theme] [class*="from-[#2f4538]"] *,',
            'html[data-fs-theme] [class*="from-[#3b5245]"] *,',
            'html[data-fs-theme] [class*="from-[#5b3b8c]"] *,',
            'html[data-fs-theme] .bg-\\[\\#222e27\\] *,',
            'html[data-fs-theme] .bg-\\[\\#3b5245\\] *,',
            'html[data-fs-theme] .bg-\\[\\#5b3b8c\\] *,',
            'html[data-fs-theme] thead .text-white,',
            'html[data-fs-theme] .text-white,',
            'html[data-fs-theme] .text-\\[\\#FAF8F5\\],',
            'html[data-fs-theme] .text-\\[\\#f4f7f5\\],',
            'html[data-fs-theme] .text-\\[\\#eef3f0\\],',
            'html[data-fs-theme] .text-stone-100,',
            'html[data-fs-theme] .text-stone-200,',
            'html[data-fs-theme] .text-slate-100,',
            'html[data-fs-theme] .text-emerald-100,',
            'html[data-fs-theme] .text-emerald-200,',
            'html[data-fs-theme] .text-amber-200,',
            'html[data-fs-theme] .text-amber-300 {',
            '  color: var(--fs-text) !important;',
            '}',
            'html[data-fs-theme] .text-emerald-600, html[data-fs-theme] .text-emerald-700 { color: #065f46 !important; }',
            'html[data-fs-theme] .text-rose-600, html[data-fs-theme] .text-rose-700, html[data-fs-theme] .text-red-600 { color: #9f1239 !important; }',
            'html[data-fs-theme] .blueprint-header .header-subtitle,',
            'html[data-fs-theme] .blueprint-header .subtitle,',
            'html[data-fs-theme] .blueprint-header .header-meta,',
            'html[data-fs-theme] header:not(#hero-cover) .subtitle { color: var(--fs-text-muted) !important; }',
            '',
            'html[data-fs-theme] header:not(#hero-cover) button:not(.sys07-main-tab):not(.sys07-tab-inner):not(.sys07-clone-tab-btn):not(.nav-tab-btn):not(.tab-btn):not(.btn-search-top):not(.btn-quick-top),',
            'html[data-fs-theme] header:not(#hero-cover) a:not(.nav-tab-btn):not(.tab-btn),',
            'html[data-fs-theme] .blueprint-header .header-btn {',
            '  background: var(--fs-card-soft) !important;',
            '  color: var(--fs-text) !important;',
            '  border: 1px solid var(--fs-border-strong) !important;',
            '}',
            'html[data-fs-theme] header:not(#hero-cover) button:not(.sys07-main-tab):not(.sys07-tab-inner):not(.sys07-clone-tab-btn):not(.nav-tab-btn):not(.tab-btn):not(.btn-search-top):not(.btn-quick-top):hover,',
            'html[data-fs-theme] header:not(#hero-cover) a:not(.nav-tab-btn):not(.tab-btn):hover,',
            'html[data-fs-theme] .blueprint-header .header-btn:hover {',
            '  background: var(--fs-accent-soft) !important;',
            '  border-color: var(--fs-accent) !important;',
            '}',
            '',
            '/* 4b. 全站所有表格格線清晰化（直接畫在 td/th 上確保橫線與直線不被底色吃掉，任何亮度皆清晰分段） */',
            'html[data-fs-theme] table {',
            '  border-color: var(--fs-table-grid, var(--fs-border-strong)) !important;',
            '}',
            'html[data-fs-theme] table thead th {',
            '  border-bottom: 1.5px solid var(--fs-table-grid-strong, var(--fs-border-strong)) !important;',
            '  border-right: 1px solid var(--fs-table-grid, var(--fs-border-strong)) !important;',
            '}',
            'html[data-fs-theme] table thead th:last-child {',
            '  border-right: none !important;',
            '}',
            'html[data-fs-theme] table tbody td {',
            '  border-bottom: 1px solid var(--fs-table-grid, var(--fs-border-strong)) !important;',
            '  border-right: 1px solid var(--fs-table-grid-col, var(--fs-table-grid)) !important;',
            '}',
            'html[data-fs-theme] table tbody td:last-child {',
            '  border-right: none !important;',
            '}',
            'html[data-fs-theme] table tbody tr:nth-child(even) > td:not([class*="bg-[#fefaf2]"]):not([class*="bg-[#fdfaf4]"]):not([class*="bg-[#f4f1ea]"]) {',
            '  background-image: linear-gradient(rgba(20, 32, 26, 0.032), rgba(20, 32, 26, 0.032));',
            '}',
            'html[data-fs-theme] .divide-y > :not([hidden]) ~ :not([hidden]),',
            'html[data-fs-theme] .border-\[\#e6e1d8\],',
            'html[data-fs-theme] .border-\[\#eee9df\],',
            'html[data-fs-theme] .border-\[\#d3ccc0\],',
            'html[data-fs-theme] .border-slate-200,',
            'html[data-fs-theme] .border-stone-200,',
            'html[data-fs-theme] .border-gray-200 {',
            '  border-color: var(--fs-table-grid, var(--fs-border-strong)) !important;',
            '}',
            '',
            '/* 5. 導覽分頁列 & 實心彩按鈕統一轉為 SYS_07 淡霧半透明 + 實色框 */',
            'html[data-fs-theme] .main-nav-bar {',
            '  background: var(--fs-card-soft) !important;',
            '  border: 1px solid var(--fs-border) !important;',
            '}',
            'html[data-fs-theme] .nav-tab-btn,',
            'html[data-fs-theme] .tab-btn {',
            '  background: var(--fs-card) !important;',
            '  color: var(--fs-text-muted) !important;',
            '  border: 1px solid var(--fs-border) !important;',
            '}',
            'html[data-fs-theme] .nav-tab-btn.active,',
            'html[data-fs-theme] .tab-btn.active {',
            '  background: var(--fs-accent-soft) !important;',
            '  border: 1.5px solid var(--fs-accent) !important;',
            '  color: var(--fs-text) !important;',
            '  font-weight: 800 !important;',
            '}',
            'html[data-fs-theme] button.bg-emerald-600, html[data-fs-theme] a.bg-emerald-600 {',
            '  background-color: rgba(16, 185, 129, 0.16) !important;',
            '  border: 1.5px solid #047857 !important;',
            '  color: #064e3b !important;',
            '}',
            'html[data-fs-theme] button.bg-sky-600, html[data-fs-theme] a.bg-sky-600 {',
            '  background-color: rgba(14, 165, 233, 0.16) !important;',
            '  border: 1.5px solid #0369a1 !important;',
            '  color: #0c4a6e !important;',
            '}',
            'html[data-fs-theme] button.bg-indigo-600, html[data-fs-theme] a.bg-indigo-600,',
            'html[data-fs-theme] button.bg-purple-600, html[data-fs-theme] a.bg-purple-600 {',
            '  background-color: rgba(79, 70, 229, 0.15) !important;',
            '  border: 1.5px solid #4338ca !important;',
            '  color: #1e1b4b !important;',
            '}',
            'html[data-fs-theme] button.bg-amber-600, html[data-fs-theme] a.bg-amber-600 {',
            '  background-color: rgba(217, 119, 6, 0.16) !important;',
            '  border: 1.5px solid #b45309 !important;',
            '  color: #451a03 !important;',
            '}',
            'html[data-fs-theme] button.bg-teal-600, html[data-fs-theme] a.bg-teal-600 {',
            '  background-color: rgba(13, 148, 136, 0.16) !important;',
            '  border: 1.5px solid #0f766e !important;',
            '  color: #134e4a !important;',
            '}',
            '',
            '/* 6. 全站高對比暖白卡片式 Toast / 浮動警示通知強制鎖定 (WCAG >= 14:1，免疫任何主題覆寫，零 backdrop-filter) */',
            'html[data-fs-theme] .fs-toast-card,',
            'html[data-fs-theme] .toast-item,',
            'html[data-fs-theme] .toast-msg,',
            'html[data-fs-theme] .toast-banner,',
            'html[data-fs-theme] .app-toast,',
            'html[data-fs-theme] .hub-cash-toast,',
            'html[data-fs-theme] #toastBanner,',
            'html[data-fs-theme] #toast-banner,',
            'html[data-fs-theme] #toastBox,',
            'html[data-fs-theme] #sys18Toast,',
            'html[data-fs-theme] #sys13Toast,',
            'html[data-fs-theme] #toastContainer > div,',
            'html[data-fs-theme] #toast-container > div,',
            'html[data-fs-theme] #globalToastContainer > div {',
            '  background: #fffdf9 !important;',
            '  background-color: #fffdf9 !important;',
            '  background-image: none !important;',
            '  color: #1f2937 !important;',
            '  border: 1px solid #d6cfc2 !important;',
            '  border-left: 4px solid #2f6f55 !important;',
            '  border-radius: 10px !important;',
            '  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16) !important;',
            '  backdrop-filter: none !important;',
            '  -webkit-backdrop-filter: none !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="success"],',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="ok"],',
            'html[data-fs-theme] #toastContainer > div[data-toast-type="success"],',
            'html[data-fs-theme] #toast-container > div[data-toast-type="success"],',
            'html[data-fs-theme] #globalToastContainer > div[data-toast-type="success"],',
            'html[data-fs-theme] #toastContainer > div.toast-success,',
            'html[data-fs-theme] #toastContainer > div.success,',
            'html[data-fs-theme] #toast-container > div.toast-success,',
            'html[data-fs-theme] .toast-item.toast-success,',
            'html[data-fs-theme] .toast-msg.success,',
            'html[data-fs-theme] #toastBanner[data-toast-type="success"],',
            'html[data-fs-theme] #toast-banner[data-toast-type="success"],',
            'html[data-fs-theme] #sys18Toast[data-toast-type="ok"],',
            'html[data-fs-theme] #sys18Toast[data-toast-type="success"],',
            'html[data-fs-theme] #sys13Toast[data-toast-type="success"],',
            'html[data-fs-theme] .app-toast:not(.error) {',
            '  border-left: 4px solid #15803d !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="warning"],',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="warn"],',
            'html[data-fs-theme] #toastContainer > div[data-toast-type="warning"],',
            'html[data-fs-theme] #toastContainer > div[data-toast-type="warn"],',
            'html[data-fs-theme] #toast-container > div[data-toast-type="warning"],',
            'html[data-fs-theme] #toast-container > div[data-toast-type="warn"],',
            'html[data-fs-theme] #globalToastContainer > div[data-toast-type="warning"],',
            'html[data-fs-theme] #globalToastContainer > div[data-toast-type="warn"],',
            'html[data-fs-theme] #toastContainer > div.warn,',
            'html[data-fs-theme] #toastContainer > div.toast-warning,',
            'html[data-fs-theme] .toast-item.toast-warning,',
            'html[data-fs-theme] .toast-msg.warn,',
            'html[data-fs-theme] #toastBanner[data-toast-type="warning"],',
            'html[data-fs-theme] #toast-banner[data-toast-type="warn"],',
            'html[data-fs-theme] #sys18Toast[data-toast-type="warn"],',
            'html[data-fs-theme] #sys13Toast[data-toast-type="warning"] {',
            '  border-left: 4px solid #d97706 !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="error"],',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="err"],',
            'html[data-fs-theme] .fs-toast-card[data-toast-type="danger"],',
            'html[data-fs-theme] #toastContainer > div[data-toast-type="error"],',
            'html[data-fs-theme] #toast-container > div[data-toast-type="error"],',
            'html[data-fs-theme] #globalToastContainer > div[data-toast-type="error"],',
            'html[data-fs-theme] #toastContainer > div.toast-error,',
            'html[data-fs-theme] #toast-container > div.toast-error,',
            'html[data-fs-theme] .toast-item.toast-error,',
            'html[data-fs-theme] .toast-msg.error,',
            'html[data-fs-theme] .app-toast.error,',
            'html[data-fs-theme] .hub-cash-toast.is-err,',
            'html[data-fs-theme] #toastBanner[data-toast-type="error"],',
            'html[data-fs-theme] #toast-banner[data-toast-type="error"],',
            'html[data-fs-theme] #sys18Toast[data-toast-type="err"],',
            'html[data-fs-theme] #sys13Toast[data-toast-type="error"] {',
            '  border-left: 4px solid #dc2626 !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card span,',
            'html[data-fs-theme] .fs-toast-card div,',
            'html[data-fs-theme] .fs-toast-card p,',
            'html[data-fs-theme] .fs-toast-card strong,',
            'html[data-fs-theme] .toast-item span,',
            'html[data-fs-theme] .toast-item div,',
            'html[data-fs-theme] .toast-msg span,',
            'html[data-fs-theme] .toast-banner span,',
            'html[data-fs-theme] #toastContainer > div span,',
            'html[data-fs-theme] #toastContainer > div div,',
            'html[data-fs-theme] #toast-container > div span,',
            'html[data-fs-theme] #toast-container > div div,',
            'html[data-fs-theme] #globalToastContainer > div span,',
            'html[data-fs-theme] #globalToastContainer > div div,',
            'html[data-fs-theme] #toastBanner span,',
            'html[data-fs-theme] #toast-banner span,',
            'html[data-fs-theme] #sys13Toast span {',
            '  color: #1f2937 !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card button,',
            'html[data-fs-theme] .toast-item button,',
            'html[data-fs-theme] #toastContainer > div button,',
            'html[data-fs-theme] #toast-container > div button,',
            'html[data-fs-theme] #globalToastContainer > div button {',
            '  color: #64748b !important;',
            '  background: transparent !important;',
            '  border: none !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card button:hover,',
            'html[data-fs-theme] .toast-item button:hover,',
            'html[data-fs-theme] #toastContainer > div button:hover,',
            'html[data-fs-theme] #toast-container > div button:hover,',
            'html[data-fs-theme] #globalToastContainer > div button:hover {',
            '  color: #1f2937 !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card button i,',
            'html[data-fs-theme] .toast-item button i,',
            'html[data-fs-theme] #toast-container > div button i,',
            'html[data-fs-theme] #globalToastContainer > div button i {',
            '  color: inherit !important;',
            '}',
            'html[data-fs-theme] .fs-toast-card i.fa-circle-check,',
            'html[data-fs-theme] .toast-item i.fa-circle-check,',
            'html[data-fs-theme] .toast-msg i.fa-circle-check,',
            'html[data-fs-theme] #toastContainer > div i.fa-circle-check,',
            'html[data-fs-theme] #toast-container > div i.fa-circle-check,',
            'html[data-fs-theme] #globalToastContainer > div i.fa-circle-check { color: #15803d !important; }',
            'html[data-fs-theme] .fs-toast-card i.fa-triangle-exclamation,',
            'html[data-fs-theme] .toast-item i.fa-triangle-exclamation,',
            'html[data-fs-theme] .toast-msg.warn i.fa-circle-exclamation,',
            'html[data-fs-theme] #toastContainer > div i.fa-triangle-exclamation,',
            'html[data-fs-theme] #toast-container > div i.fa-triangle-exclamation,',
            'html[data-fs-theme] #globalToastContainer > div i.fa-triangle-exclamation { color: #d97706 !important; }',
            'html[data-fs-theme] .fs-toast-card i.fa-circle-xmark,',
            'html[data-fs-theme] .toast-item.toast-error i.fa-circle-exclamation,',
            'html[data-fs-theme] #toastContainer > div i.fa-circle-xmark,',
            'html[data-fs-theme] #toast-container > div i.fa-circle-xmark,',
            'html[data-fs-theme] #globalToastContainer > div i.fa-circle-xmark { color: #dc2626 !important; }',
            'html[data-fs-theme] .fs-toast-card i.fa-circle-info,',
            'html[data-fs-theme] .toast-item i.fa-circle-info,',
            'html[data-fs-theme] .toast-msg i.fa-circle-info,',
            'html[data-fs-theme] .toast-banner i.fa-circle-info,',
            'html[data-fs-theme] #toastContainer > div i.fa-circle-info,',
            'html[data-fs-theme] #toast-container > div i.fa-circle-info,',
            'html[data-fs-theme] #globalToastContainer > div i.fa-circle-info { color: #2f6f55 !important; }',
            '',
            '/* Floating Collapsible Quick-Theme Pill & Brightness Tuner */',
            '#' + PILL_ID + ' {',
            '  position: fixed;',
            '  right: 16px;',
            '  bottom: 16px;',
            '  z-index: 9998;',
            '  font-family: "Noto Sans TC", sans-serif;',
            '}',
            '#' + PILL_ID + ' .fs-pill-btn {',
            '  display: inline-flex;',
            '  align-items: center;',
            '  gap: 7px;',
            '  padding: 6px 11px;',
            '  border-radius: 999px;',
            '  background: var(--fs-card);',
            '  color: var(--fs-text);',
            '  border: 1.5px solid var(--fs-border-strong);',
            '  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);',
            '  font-size: 11.5px;',
            '  font-weight: 700;',
            '  cursor: pointer;',
            '  opacity: 0.84;',
            '  transition: opacity 0.18s ease, transform 0.15s ease;',
            '}',
            '#' + PILL_ID + ' .fs-pill-btn:hover, #' + PILL_ID + '.open .fs-pill-btn {',
            '  opacity: 1;',
            '  transform: translateY(-1px);',
            '}',
            '#' + PILL_ID + ' .fs-pill-dot {',
            '  width: 10px; height: 10px; border-radius: 50%;',
            '  border: 1.5px solid var(--fs-accent);',
            '  background: var(--fs-bg);',
            '  flex-shrink: 0;',
            '}',
            '#' + PILL_ID + ' .fs-pill-popover {',
            '  position: absolute;',
            '  right: 0;',
            '  bottom: 42px;',
            '  width: 312px;',
            '  background: var(--fs-card);',
            '  color: var(--fs-text);',
            '  border: 1.5px solid var(--fs-border-strong);',
            '  border-radius: 12px;',
            '  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.24);',
            '  padding: 12px;',
            '  display: none;',
            '}',
            '#' + PILL_ID + '.open .fs-pill-popover { display: block; }',
            '#' + PILL_ID + ' .fs-pop-title {',
            '  font-size: 12px; font-weight: 800; margin-bottom: 9px;',
            '  display: flex; align-items: center; justify-content: space-between;',
            '}',
            '#' + PILL_ID + ' .fs-bright-box {',
            '  background: var(--fs-card-soft);',
            '  border: 1px solid var(--fs-border);',
            '  border-radius: 9px;',
            '  padding: 8px 9px;',
            '  margin-bottom: 9px;',
            '}',
            '#' + PILL_ID + ' .fs-bright-head {',
            '  display: flex; align-items: center; justify-content: space-between;',
            '  font-size: 11px; font-weight: 700; margin-bottom: 6px;',
            '}',
            '#' + PILL_ID + ' .fs-bright-val {',
            '  font-family: "Space Mono", monospace;',
            '  font-size: 11px; font-weight: 800;',
            '  color: var(--fs-accent);',
            '}',
            '#' + PILL_ID + ' .fs-bright-row {',
            '  display: flex; align-items: center; gap: 6px;',
            '}',
            '#' + PILL_ID + ' .fs-bright-btn {',
            '  padding: 3px 8px; border-radius: 6px;',
            '  border: 1px solid var(--fs-border-strong);',
            '  background: var(--fs-card);',
            '  color: var(--fs-text);',
            '  font-size: 11px; font-weight: 800; cursor: pointer;',
            '  white-space: nowrap;',
            '}',
            '#' + PILL_ID + ' .fs-bright-btn:hover {',
            '  background: var(--fs-accent-soft);',
            '  border-color: var(--fs-accent);',
            '}',
            '#' + PILL_ID + ' .fs-bright-slider {',
            '  flex: 1; accent-color: var(--fs-accent); cursor: pointer; height: 4px;',
            '}',
            '#' + PILL_ID + ' .fs-pop-grid {',
            '  display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px;',
            '}',
            '#' + PILL_ID + ' .fs-pop-item {',
            '  display: flex; align-items: center; gap: 6px;',
            '  padding: 6px 8px; border-radius: 8px;',
            '  border: 1.5px solid var(--fs-border);',
            '  background: var(--fs-card-soft);',
            '  color: var(--fs-text);',
            '  font-size: 11px; font-weight: 700; cursor: pointer; text-align: left;',
            '}',
            '#' + PILL_ID + ' .fs-pop-item.active {',
            '  border-color: var(--fs-accent);',
            '  background: var(--fs-accent-soft);',
            '}',
            '#' + PILL_ID + ' .fs-pop-swatch {',
            '  width: 14px; height: 14px; border-radius: 4px; flex-shrink: 0;',
            '  border: 1px solid rgba(0,0,0,0.22);',
            '}',
            '@media print {',
            '  #' + PILL_ID + ' { display: none !important; }',
            '  html[data-fs-theme] body, html[data-fs-theme] .main-content { background: #ffffff !important; color: #111827 !important; }',
            '}'
        ].join('\n');
    }

    function ensureStyleTag() {
        if (!document.head) return;
        var el = document.getElementById(STYLE_ID);
        if (!el) {
            el = document.createElement('style');
            el.id = STYLE_ID;
            el.textContent = buildCSS();
            document.head.appendChild(el);
        }
    }

    function applyCssVars(theme, brightness) {
        var root = document.documentElement;
        var v = theme.vars;
        var b = normalizeBrightness(brightness);

        var bg = shiftLightness(v.bg, b, 28, 88);
        var bg2 = shiftLightness(v.bg2, b, 24, 84);
        var card = shiftLightness(v.card, b * 0.65, 68, 97);
        var cardSoft = shiftLightness(v.cardSoft, b * 0.7, 62, 94);
        var border = shiftLightness(v.border, b * 0.7, 42, 88);
        var borderStrong = shiftLightness(v.borderStrong, b * 0.55, 26, 74);

        root.setAttribute('data-fs-theme', theme.id);
        root.setAttribute('data-fs-theme-mode', 'light');
        root.setAttribute('data-fs-brightness', String(b));

        root.style.setProperty('--fs-bg', bg);
        root.style.setProperty('--fs-bg2', bg2);
        root.style.setProperty('--fs-card', card);
        root.style.setProperty('--fs-card-soft', cardSoft);
        // 表格格線改以各主題深色主框(borderStrong)為基底，鎖定高對比明度區間，0% 平衡亮度下橫線與直線皆清晰俐落
        var tableGrid = shiftLightness(v.borderStrong, (b * 0.30) + 6, 26, 56);
        var tableGridCol = shiftLightness(v.borderStrong, (b * 0.30) + 12, 32, 62);
        var tableGridStrong = shiftLightness(v.borderStrong, (b * 0.25) - 4, 18, 46);
        root.style.setProperty('--fs-border', border);
        root.style.setProperty('--fs-border-strong', borderStrong);
        root.style.setProperty('--fs-table-grid', tableGrid);
        root.style.setProperty('--fs-table-grid-col', tableGridCol);
        root.style.setProperty('--fs-table-grid-strong', tableGridStrong);
        root.style.setProperty('--fs-text', v.text);
        root.style.setProperty('--fs-text-muted', v.textMuted);
        root.style.setProperty('--fs-accent', v.accent);
        root.style.setProperty('--fs-accent-hover', v.accentHover);
        root.style.setProperty('--fs-accent-soft', v.accentSoft);
        root.style.setProperty('--fs-header-bg', v.headerBg);
        root.style.setProperty('--fs-header-border', v.headerBorder);
        root.style.setProperty('--fs-header-text', v.headerText);
        root.style.setProperty('--fs-grid-line', v.gridLine);

        root.style.setProperty('--bg-paper', bg);
        root.style.setProperty('--bg-cream', cardSoft);
        root.style.setProperty('--bg-blueprint', bg2);
        root.style.setProperty('--bg-cards-section', bg);
        root.style.setProperty('--card-surface', card);
        root.style.setProperty('--sage-dark', v.accent);
        root.style.setProperty('--sage-muted', v.textMuted);
        root.style.setProperty('--text-title', v.text);
        root.style.setProperty('--text-body', v.textMuted);
        root.style.setProperty('--border-soft', border);
        root.style.setProperty('--grid-line', v.gridLine);
    }

    function setupChartPlugin(theme) {
        if (typeof global.Chart === 'undefined') return;
        var Chart = global.Chart;
        try {
            Chart.defaults.color = theme.vars.chartText;
            Chart.defaults.borderColor = theme.vars.chartGrid;

            var already = Chart.registry && Chart.registry.plugins && Chart.registry.plugins.get('mistGlassChartPlugin');
            if (!already && typeof Chart.register === 'function') {
                var toMistRgba = function (c, alpha) {
                    if (typeof c !== 'string') return c;
                    var s = c.trim();
                    if (/^rgba?\(/i.test(s)) {
                        var m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
                        return m ? 'rgba(' + m[1] + ',' + m[2] + ',' + m[3] + ',' + alpha + ')' : s;
                    }
                    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) {
                        var h = s.slice(1);
                        if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
                        var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
                        return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
                    }
                    return s;
                };
                var toCrispRgb = function (c) {
                    if (typeof c !== 'string') return c;
                    var s = c.trim();
                    var m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
                    return m ? 'rgb(' + m[1] + ',' + m[2] + ',' + m[3] + ')' : s;
                };
                Chart.register({
                    id: 'mistGlassChartPlugin',
                    beforeUpdate: function (chart) {
                        var type = chart.config && chart.config.type;
                        if (!chart.data || !chart.data.datasets) return;
                        chart.data.datasets.forEach(function (ds) {
                            if (ds._noMistGlass) return;
                            if (type === 'bar' || type === 'pie' || type === 'doughnut' || type === 'polarArea') {
                                if (Array.isArray(ds.backgroundColor)) {
                                    ds.backgroundColor = ds.backgroundColor.map(function (c) { return toMistRgba(c, 0.26); });
                                    if (!ds.borderColor || Array.isArray(ds.borderColor)) {
                                        ds.borderColor = ds.backgroundColor.map(toCrispRgb);
                                    }
                                } else if (typeof ds.backgroundColor === 'string') {
                                    var orig = ds.backgroundColor;
                                    ds.backgroundColor = toMistRgba(orig, 0.26);
                                    if (!ds.borderColor) ds.borderColor = toCrispRgb(orig);
                                }
                                if (ds.borderWidth == null) ds.borderWidth = 1.5;
                            } else if (type === 'radar') {
                                if (typeof ds.backgroundColor === 'string') ds.backgroundColor = toMistRgba(ds.backgroundColor, 0.18);
                                if (ds.borderWidth == null) ds.borderWidth = 2;
                            }
                        });
                    }
                });
            }
            if (Chart.instances) {
                var list = typeof Chart.instances.forEach === 'function'
                    ? Array.from(Chart.instances.values ? Chart.instances.values() : [])
                    : Object.keys(Chart.instances).map(function (k) { return Chart.instances[k]; });
                list.forEach(function (inst) {
                    if (!inst || !inst.options) return;
                    if (inst.options.scales) {
                        Object.keys(inst.options.scales).forEach(function (k) {
                            var sc = inst.options.scales[k];
                            if (sc && sc.ticks) sc.ticks.color = theme.vars.chartText;
                            if (sc && sc.grid) sc.grid.color = theme.vars.chartGrid;
                        });
                    }
                    if (inst.options.plugins && inst.options.plugins.legend && inst.options.plugins.legend.labels) {
                        inst.options.plugins.legend.labels.color = theme.vars.chartText;
                    }
                    try { inst.update('none'); } catch (e) {}
                });
            }
        } catch (e) {}
    }

    function updateFloatingPill() {
        var wrap = document.getElementById(PILL_ID);
        if (!wrap) return;
        var setting = getSetting();
        var active = getActiveTheme();
        var bText = (setting.brightness > 0 ? '+' : '') + setting.brightness + '%';
        var labelEl = wrap.querySelector('.fs-pill-label');
        if (labelEl) {
            labelEl.textContent = (setting.mode === 'auto' ? '自動 · ' : '') + active.name + (setting.brightness !== 0 ? ' (' + bText + ')' : '');
        }
        var valEl = wrap.querySelector('.fs-bright-val');
        if (valEl) valEl.textContent = bText;
        var sliderEl = wrap.querySelector('.fs-bright-slider');
        if (sliderEl && Number(sliderEl.value) !== setting.brightness) {
            sliderEl.value = String(setting.brightness);
        }
        var items = wrap.querySelectorAll('.fs-pop-item');
        items.forEach(function (btn) {
            var id = btn.getAttribute('data-theme-id');
            btn.classList.toggle('active', id === setting.mode);
        });
    }

    function isEmbeddedInIframe() {
        try { return window.self !== window.top; } catch (e) { return true; }
    }


    function hideDuplicateNavInIframe() {
        if (!isEmbeddedInIframe()) return;
        try {
            // 僅在大廳工作區 iframe 內生效（多螢幕副屏 ?msRole= 不受影響）
            if (window.location && /msRole=/.test(window.location.search || '')) return;
            var candidates = document.querySelectorAll('a, button');
            candidates.forEach(function(el) {
                var txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
                var href = (el.getAttribute('href') || '').trim();
                var onclickAttr = (el.getAttribute('onclick') || '').trim();
                var isBackPrev = txt.indexOf('返回上一頁') !== -1 || txt === '上一頁' || onclickAttr.indexOf('history.back') !== -1;
                var isHomeCover = (txt === '封面' || txt.indexOf('🏠 封面') !== -1 || txt === '返回首頁' || txt === '返回大廳') && (href.indexOf('index.html') !== -1 || onclickAttr.indexOf('index.html') !== -1 || el.tagName === 'A');
                if (isBackPrev || isHomeCover) {
                    el.setAttribute('data-fs-iframe-hidden', '1');
                    el.style.setProperty('display', 'none', 'important');
                    // 隱藏緊鄰的麵包屑斜線分隔符「/」
                    var next = el.nextElementSibling;
                    if (next && (next.textContent || '').trim() === '/') {
                        next.style.setProperty('display', 'none', 'important');
                    }
                    // 防呆：即使透過其他腳本觸發，也直接呼叫外層關閉工作區
                    el.addEventListener('click', function(ev) {
                        ev.preventDefault();
                        ev.stopPropagation();
                        try {
                            if (window.parent && typeof window.parent.closeModuleWorkspace === 'function') {
                                window.parent.closeModuleWorkspace();
                            }
                        } catch (err) {}
                    }, true);
                }
            });
        } catch (e) {}
    }

    function mountFloatingPill() {
        if (!document.body) return;
        if (isEmbeddedInIframe()) {
            var dupPill = document.getElementById(PILL_ID);
            if (dupPill) dupPill.remove();
            hideDuplicateNavInIframe();
            setTimeout(hideDuplicateNavInIframe, 350);
            return;
        }
        if (document.getElementById(PILL_ID)) {
            updateFloatingPill();
            return;
        }

        var wrap = document.createElement('div');
        wrap.id = PILL_ID;

        var html = '<div class="fs-pill-popover" role="dialog" aria-label="全站柔霧護眼主題與明暗微調">';
        html += '<div class="fs-pop-title"><span>🎨 全站護眼主題 (8 色・01~16 同步)</span><button type="button" class="fs-pop-close" style="background:none;border:none;color:inherit;cursor:pointer;font-size:14px;">✕</button></div>';
        html += '<div class="fs-bright-box">';
        html += '  <div class="fs-bright-head"><span>🔆 背景明暗微調 (-15% ~ +30%)</span><span class="fs-bright-val">0%</span></div>';
        html += '  <div class="fs-bright-row">';
        html += '    <button type="button" class="fs-bright-btn" data-fs-step="-' + BRIGHTNESS_STEP + '" title="背景與卡片調暗 3%">－ 暗</button>';
        html += '    <input type="range" class="fs-bright-slider" min="' + MIN_BRIGHTNESS + '" max="' + MAX_BRIGHTNESS + '" step="' + BRIGHTNESS_STEP + '" value="0" aria-label="背景明暗微調">';
        html += '    <button type="button" class="fs-bright-btn" data-fs-step="' + BRIGHTNESS_STEP + '" title="背景與卡片調亮 3%">＋ 亮</button>';
        html += '    <button type="button" class="fs-bright-btn" data-fs-reset="1" title="還原預設亮度 0%">↺</button>';
        html += '  </div>';
        html += '</div>';
        html += '<div class="fs-pop-grid">';
        html += '<button type="button" class="fs-pop-item" data-theme-id="auto" style="grid-column:span 2;"><span class="fs-pop-swatch" style="background:linear-gradient(135deg,#89a391 33%,#a38268 66%,#8096a6 100%);"></span><span>🌓 日夜自動切換 (06/17/19:30)</span></button>';
        THEMES.forEach(function (t) {
            html += '<button type="button" class="fs-pop-item" data-theme-id="' + t.id + '">' +
                '<span class="fs-pop-swatch" style="background:' + t.vars.bg + ';"></span>' +
                '<span>' + t.icon + ' ' + t.name + '</span></button>';
        });
        html += '</div></div>';
        html += '<button type="button" class="fs-pill-btn" title="切換全站 16 系統主題與背景明暗"><span class="fs-pill-dot"></span><span class="fs-pill-label"></span></button>';

        wrap.innerHTML = html;
        document.body.appendChild(wrap);

        wrap.querySelector('.fs-pill-btn').addEventListener('click', function (e) {
            e.stopPropagation();
            wrap.classList.toggle('open');
        });
        wrap.querySelector('.fs-pop-close').addEventListener('click', function () {
            wrap.classList.remove('open');
        });
        wrap.querySelectorAll('[data-fs-step]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                stepBrightness(Number(btn.getAttribute('data-fs-step')));
            });
        });
        wrap.querySelector('[data-fs-reset]').addEventListener('click', function () {
            setBrightness(0);
        });
        wrap.querySelector('.fs-bright-slider').addEventListener('input', function (e) {
            setBrightness(Number(e.target.value));
        });
        wrap.querySelectorAll('.fs-pop-item').forEach(function (btn) {
            btn.addEventListener('click', function () {
                setTheme(btn.getAttribute('data-theme-id'));
            });
        });
        document.addEventListener('click', function (e) {
            if (!wrap.contains(e.target)) wrap.classList.remove('open');
        });
        updateFloatingPill();
    }

    function openPicker() {
        var wrap = document.getElementById(PILL_ID);
        if (!wrap) {
            mountFloatingPill();
            wrap = document.getElementById(PILL_ID);
        }
        if (wrap) wrap.classList.toggle('open');
    }

    function applyCurrentTheme(notify) {
        var setting = getSetting();
        var theme = getActiveTheme();
        ensureStyleTag();
        applyCssVars(theme, setting.brightness);
        setupChartPlugin(theme);
        updateFloatingPill();
        if (notify !== false) {
            listeners.forEach(function (fn) {
                try { fn(theme, setting); } catch (e) {}
            });
        }
    }

    try {
        var initSet = getSetting();
        applyCssVars(getActiveTheme(), initSet.brightness);
    } catch (e) {}

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            applyCurrentTheme(true);
            mountFloatingPill();
        });
    } else {
        applyCurrentTheme(true);
        mountFloatingPill();
    }

    global.addEventListener('storage', function (ev) {
        if (ev && ev.key === STORAGE_KEY) {
            applyCurrentTheme(true);
        }
    });

    // 返回首頁（bfcache pageshow）或切回分頁時立即重套目前護眼主題與亮度，避免短暫跳回白底
    global.addEventListener('pageshow', function () {
        applyCurrentTheme(false);
    });
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') {
            applyCurrentTheme(false);
        }
    });
    global.addEventListener('load', function () {
        applyCurrentTheme(false);
    });

    setInterval(function () {
        if (getSetting().mode === 'auto') {
            applyCurrentTheme(true);
        }
    }, 60000);

    global.FlowSystemTheme = {
        THEMES: THEMES,
        STORAGE_KEY: STORAGE_KEY,
        getSetting: getSetting,
        getActiveTheme: getActiveTheme,
        setTheme: setTheme,
        setBrightness: setBrightness,
        stepBrightness: stepBrightness,
        openPicker: openPicker,
        applyCurrentTheme: applyCurrentTheme,
        subscribe: function (fn) {
            if (typeof fn === 'function') listeners.push(fn);
        }
    };
})(window);