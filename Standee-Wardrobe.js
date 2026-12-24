/* standee-wardrobe.js — FlowSystem 立繪衣櫃外掛 (v1.0)
 * 路線 A（5~10秒動態影片 / 半身與全身混搭套裝）＋ 路線 B（7層微動態分層紙娃娃）
 * ＋ 共通光環特效 / 頭側動態表情貼紙 / 情境自動觸發 / Google Drive 增量同步 / 路線 C Live2D 插槽
 */
(function () {
    'use strict';
    if (window.FlowSystemWardrobe) return;

    const CFG_KEY = 'flowsystem_wardrobe_cfg_v1';
    const IDB_NAME = 'FlowSystemWardrobeDB';
    const IDB_VER = 1;
    const IDB_STORE = 'assets';

    const DOLL_SLOTS = [
        { key: 'base', label: '1. 人物素體', hint: '建議去背全身立繪底圖' },
        { key: 'shoes', label: '2. 鞋子／襪子', hint: '對齊素體腳部透明圖' },
        { key: 'outfit', label: '3. 衣服／洋裝', hint: '上衣、洋裝或套裝透明圖' },
        { key: 'gloves', label: '4. 手套／袖飾', hint: '手部配件透明圖' },
        { key: 'scarf', label: '5. 圍巾／披肩', hint: '頸部或肩部配件透明圖' },
        { key: 'hair_acc', label: '6. 髮飾／耳飾', hint: '蝴蝶結、帽子或髮夾' },
        { key: 'expression', label: '7. 臉部表情層', hint: '眨眼、微笑或害羞覆蓋層' }
    ];

    const AURAS = [
        { id: 'none', label: '無光環', particles: [] },
        { id: 'sakura', label: '🌸 柔霧櫻花', particles: ['🌸', '✿', '🌸', '✨'] },
        { id: 'gold', label: '✨ 配息金星', particles: ['✨', '⭐', '💫', '✨'] },
        { id: 'magic', label: '🔮 魔力法陣', particles: ['✦', '✧', '✦', '✨'] },
        { id: 'snow', label: '❄️ 冬日飄雪', particles: ['❄️', '❅', '❄️', '✨'] }
    ];

    const STICKERS = [
        { id: 'none', label: '無貼紙', icon: '' },
        { id: 'heart', label: '💕 冒愛心', icon: '💕' },
        { id: 'sparkle', label: '✨ 閃亮開心', icon: '✨' },
        { id: 'sweat', label: '💧 貼息流汗', icon: '💧' },
        { id: 'angry', label: '💢 生氣井字', icon: '💢' },
        { id: 'question', label: '❓ 問號困惑', icon: '❓' },
        { id: 'music', label: '🎵 好心情', icon: '🎵' },
        { id: 'zzz', label: '💤 夜盤打盹', icon: '💤' }
    ];

    const DEFAULT_CFG = {
        enabled: false,          // 啟用後接管便利貼上方立繪舞台（不影響原 avatar-live.js 資料）
        mode: 'video',           // 'video' (路線A 動態套裝) | 'doll' (路線B 紙娃娃) | 'live2d' (路線C 預留)
        activeOutfitId: '',
        aura: 'sakura',
        sticker: 'none',
        tapInteract: true,
        hideOnMobile: false,
        expandedMode: 'auto_fit', // 'auto_fit' | 'keep' | 'hide'
        pillPlatform: true,
        autoTriggers: {
            enabled: false,
            nightStartHour: 21,
            nightEndHour: 6,
            nightOutfitId: '',
            happyOutfitId: '',
            alertOutfitId: ''
        },
        outfits: [],
        // outfit: { id, name, bodyType:'half'|'full', assetId, mime, size, sig, height, width, offsetX, offsetY, flipX, chromaMode:'none'|'green'|'white', threshold:42 }
        doll: {
            height: 320,
            width: 240,
            offsetX: 0,
            offsetY: 16,
            flipX: false,
            animBreathe: true,
            animSway: true,
            activeParts: { base: '', shoes: '', outfit: '', gloves: '', scarf: '', hair_acc: '', expression: '' },
            parts: { base: [], shoes: [], outfit: [], gloves: [], scarf: [], hair_acc: [], expression: [] },
            // part: { id, name, assetId, mime, size, sig, dx:0, dy:0, scale:100 }
            presets: []
            // preset: { id, name, activeParts:{...}, aura, sticker }
        }
    };

    const state = {
        cfg: loadCfg(),
        db: null,
        objectUrls: new Map(),
        thumbCache: new Map(),      // cacheKey -> PNG dataURL
        thumbRenderToken: 0,
        processedCanvases: new Map(), // key -> HTMLCanvasElement
        dom: {
            stage: null,
            modal: null,
            stageVideo: null,
            previewVideo: null,
            stageCanvas: null,
            previewCanvas: null
        },
        activeTab: 'video',         // 'video' | 'doll' | 'effects' | 'live2d'
        videoRafId: 0,
        posRafId: 0,
        lastVideoDrawTs: 0,
        lastTransformKey: '',
        bubbleTimer: null,
        tempStickerTimer: null,
        tempSticker: '',
        customRenderers: {}         // Route C plug-in adapters: { live2d: adapter }
    };

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function deepMergeCfg(raw) {
        const base = clone(DEFAULT_CFG);
        if (!raw || typeof raw !== 'object') return base;
        Object.assign(base, raw);
        base.autoTriggers = Object.assign(clone(DEFAULT_CFG.autoTriggers), raw.autoTriggers || {});
        base.outfits = Array.isArray(raw.outfits) ? raw.outfits : [];
        const rawDoll = raw.doll || {};
        base.doll = Object.assign(clone(DEFAULT_CFG.doll), rawDoll);
        base.doll.activeParts = Object.assign(clone(DEFAULT_CFG.doll.activeParts), rawDoll.activeParts || {});
        base.doll.parts = Object.assign(clone(DEFAULT_CFG.doll.parts), rawDoll.parts || {});
        DOLL_SLOTS.forEach((s) => {
            if (!Array.isArray(base.doll.parts[s.key])) base.doll.parts[s.key] = [];
        });
        base.doll.presets = Array.isArray(rawDoll.presets) ? rawDoll.presets : [];
        return base;
    }

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            return raw ? deepMergeCfg(JSON.parse(raw)) : clone(DEFAULT_CFG);
        } catch (_) {
            return clone(DEFAULT_CFG);
        }
    }

    function saveCfg() {
        try {
            localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg));
        } catch (e) {
            console.warn('[Wardrobe] saveCfg failed:', e);
        }
    }

    function uid(prefix) {
        return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    }

    function formatSize(bytes) {
        const b = Number(bytes) || 0;
        if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
        if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
        return b + ' B';
    }

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    }

    // ==================== IndexedDB 二進位資產庫 ====================
    function openDB() {
        if (state.db) return Promise.resolve(state.db);
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error('IndexedDB 不可用'));
            const req = window.indexedDB.open(IDB_NAME, IDB_VER);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: 'id' });
                }
            };
            req.onsuccess = () => { state.db = req.result; resolve(state.db); };
            req.onerror = () => reject(req.error || new Error('開啟衣櫃資料庫失敗'));
        });
    }

    async function putAssetBlob(id, blob, meta = {}) {
        const db = await openDB();
        const prevUrl = state.objectUrls.get(id);
        if (prevUrl) {
            try { URL.revokeObjectURL(prevUrl); } catch (_) {}
            state.objectUrls.delete(id);
        }
        if (state.thumbCache) state.thumbCache.delete(id);
        deletePersistedThumb(id);
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).put({
                id,
                blob,
                mime: meta.mime || blob.type || 'application/octet-stream',
                name: meta.name || id,
                size: blob.size || 0,
                updatedAt: Date.now()
            });
            tx.oncomplete = () => resolve(id);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function getAssetRecord(id) {
        if (!id) return null;
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
    }

    async function listAllAssetIds() {
        const db = await openDB();
        return new Promise((resolve) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const store = tx.objectStore(IDB_STORE);
            if (typeof store.getAllKeys === 'function') {
                const req = store.getAllKeys();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = () => resolve([]);
            } else {
                const keys = [];
                const req = store.openCursor();
                req.onsuccess = (ev) => {
                    const cursor = ev.target.result;
                    if (cursor) { keys.push(cursor.key); cursor.continue(); }
                    else resolve(keys);
                };
                req.onerror = () => resolve(keys);
            }
        });
    }

    async function deleteAssetBlob(id) {
        if (!id) return;
        const prevUrl = state.objectUrls.get(id);
        if (prevUrl) {
            try { URL.revokeObjectURL(prevUrl); } catch (_) {}
            state.objectUrls.delete(id);
        }
        if (state.thumbCache) state.thumbCache.delete(id);
        deletePersistedThumb(id);
        const db = await openDB();
        return new Promise((resolve) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    }

    async function getAssetUrl(id) {
        if (!id) return '';
        if (state.objectUrls.has(id)) return state.objectUrls.get(id);
        const rec = await getAssetRecord(id);
        if (!rec || !rec.blob) return '';
        const url = URL.createObjectURL(rec.blob);
        state.objectUrls.set(id, url);
        return url;
    }

    // ==================== 無縫綠幕去背（同便利貼立繪 Smoothstep 抗鋸齒）＋ 白底 BFS 去背 ====================
    const THUMB_STORE_KEY = 'flowsystem_wardrobe_thumbs_v1';
    let persistedThumbsCache = null;

    function loadPersistedThumbs() {
        if (persistedThumbsCache) return persistedThumbsCache;
        try {
            const raw = localStorage.getItem(THUMB_STORE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            persistedThumbsCache = (parsed && typeof parsed === 'object') ? parsed : {};
        } catch (_) {
            persistedThumbsCache = {};
        }
        return persistedThumbsCache;
    }

    function getPersistedThumb(assetId) {
        if (!assetId) return '';
        const map = loadPersistedThumbs();
        return typeof map[assetId] === 'string' ? map[assetId] : '';
    }

    function savePersistedThumb(assetId, dataUrl) {
        if (!assetId || !dataUrl) return;
        const map = loadPersistedThumbs();
        map[assetId] = dataUrl;
        // 清理已刪除套裝的舊縮圖，節省 localStorage 空間
        try {
            const validIds = new Set((state.cfg.outfits || []).map((o) => o && o.assetId).filter(Boolean));
            Object.keys(map).forEach((k) => { if (!validIds.has(k)) delete map[k]; });
            localStorage.setItem(THUMB_STORE_KEY, JSON.stringify(map));
        } catch (_) {}
    }

    function deletePersistedThumb(assetId) {
        if (!assetId) return;
        const map = loadPersistedThumbs();
        if (assetId in map) {
            delete map[assetId];
            try { localStorage.setItem(THUMB_STORE_KEY, JSON.stringify(map)); } catch (_) {}
        }
    }

    function canvasToSafeThumbUrl(srcCanvas, maxSide = 180) {
        const sw = srcCanvas.width || 0;
        const sh = srcCanvas.height || 0;
        if (sw <= 0 || sh <= 0) return '';
        const scale = Math.min(1, maxSide / Math.max(sw, sh));
        const cw = Math.max(16, Math.round(sw * scale));
        const ch = Math.max(16, Math.round(sh * scale));
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(srcCanvas, 0, 0, cw, ch);
        const d = ctx.getImageData(0, 0, cw, ch).data;
        let opaqueCount = 0;
        const totalSamples = Math.max(1, Math.floor(d.length / 16));
        for (let i = 3; i < d.length; i += 16) {
            if (d[i] > 30) opaqueCount++;
        }
        // 去背後至少須保留 0.8% 不透明像素，絕不快取全透明空白圖
        if (opaqueCount / totalSamples < 0.008) return '';
        return c.toDataURL('image/png');
    }

    function applyLiveThumbToDom(assetId, dataUrl) {
        if (!assetId || !dataUrl || !state.dom.modal) return;
        state.dom.modal.querySelectorAll(`[data-thumb-asset="${CSS.escape(assetId)}"]`).forEach((el) => {
            el.innerHTML = `<img src="${dataUrl}" alt="">`;
        });
    }

    function applyEdgeChromaKey(imgData, mode, threshold) {
        if (mode !== 'green' && mode !== 'white') return;
        const { data, width, height } = imgData;
        const total = width * height;
        const thr = Math.max(12, Math.min(115, Number(threshold) || 42));

        // 1. 綠幕模式：採用與 avatar-live.js 同級的全域 Smoothstep 去綠幕＋去綠邊溢色＋1px 邊緣平滑
        //    可 100% 清除法杖內圈、雙馬尾與手臂間的封閉綠幕空洞，同時保留自然瞳孔與髮絲細節
        if (mode === 'green') {
            const highCut = Math.max(20, Math.round((115 - thr) * 0.65));
            const lowCut = Math.max(8, Math.round(highCut * 0.36));
            const span = Math.max(1, highCut - lowCut);
            for (let idx = 0; idx < total; idx++) {
                const o = idx * 4;
                if (data[o + 3] < 10) continue;
                const r = data[o], g = data[o + 1], b = data[o + 2];
                const rbMax = r > b ? r : b;
                const gDom = g - rbMax;
                if (g >= 92 && gDom >= highCut) {
                    data[o + 3] = 0;
                } else if (g >= 76 && gDom > lowCut) {
                    const t = Math.max(0, Math.min(1, (highCut - gDom) / span));
                    const smooth = t * t * (3 - 2 * t);
                    data[o + 3] = Math.round(data[o + 3] * smooth);
                    const neutralG = Math.round((r + b) * 0.52 + 6);
                    data[o + 1] = Math.min(g, Math.max(rbMax, neutralG));
                }
            }
            // 1px 邊緣柔化消除鋸齒
            const alphaCopy = new Uint8Array(total);
            for (let i = 0; i < total; i++) alphaCopy[i] = data[i * 4 + 3];
            for (let y = 1; y < height - 1; y++) {
                const row = y * width;
                for (let x = 1; x < width - 1; x++) {
                    const idx = row + x;
                    const a = alphaCopy[idx];
                    if (a > 0 && a < 250) {
                        const avg = (
                            alphaCopy[idx - 1] + alphaCopy[idx + 1] +
                            alphaCopy[idx - width] + alphaCopy[idx + width] + a * 2
                        ) / 6;
                        data[idx * 4 + 3] = Math.round(avg);
                    }
                }
            }
            return;
        }

        // 2. 白底模式：四邊連通 BFS 去背
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0, tail = 0;
        const isBgWhite = (idx4) => {
            const r = data[idx4], g = data[idx4 + 1], b = data[idx4 + 2], a = data[idx4 + 3];
            if (a < 15) return true;
            const minC = Math.min(r, g, b);
            const maxC = Math.max(r, g, b);
            return minC >= (255 - thr) && (maxC - minC) <= Math.max(22, thr * 0.65);
        };
        const enqueue = (x, y) => {
            const p = y * width + x;
            if (visited[p]) return;
            if (isBgWhite(p * 4)) {
                visited[p] = 1;
                queue[tail++] = p;
            }
        };
        for (let x = 0; x < width; x++) { enqueue(x, 0); enqueue(x, height - 1); }
        for (let y = 1; y < height - 1; y++) { enqueue(0, y); enqueue(width - 1, y); }
        while (head < tail) {
            const p = queue[head++];
            data[p * 4 + 3] = 0;
            const x = p % width;
            const y = (p - x) / width;
            if (x > 0) enqueue(x - 1, y);
            if (x + 1 < width) enqueue(x + 1, y);
            if (y > 0) enqueue(x, y - 1);
            if (y + 1 < height) enqueue(x, y + 1);
        }
    }

    async function processImageBlobToTransparentWebP(fileBlob, chromaMode, threshold) {
        if (chromaMode === 'none') return { blob: fileBlob, mime: fileBlob.type || 'image/png' };
        const imgUrl = URL.createObjectURL(fileBlob);
        try {
            const img = await new Promise((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = reject;
                el.src = imgUrl;
            });
            const maxDim = 960;
            let w = img.naturalWidth || 512;
            let h = img.naturalHeight || 512;
            if (w > maxDim || h > maxDim) {
                const r = Math.min(maxDim / w, maxDim / h);
                w = Math.round(w * r);
                h = Math.round(h * r);
            }
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            applyEdgeChromaKey(imgData, chromaMode, threshold);
            ctx.putImageData(imgData, 0, 0);
            const outBlob = await new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/webp', 0.92));
            return { blob: outBlob || fileBlob, mime: outBlob ? 'image/webp' : (fileBlob.type || 'image/png') };
        } finally {
            URL.revokeObjectURL(imgUrl);
        }
    }

    // ==================== 懸浮舞台 DOM 與渲染引擎 ====================
    function getActiveOutfit() {
        if (!state.cfg.outfits.length) return null;
        return state.cfg.outfits.find((o) => o.id === state.cfg.activeOutfitId) || state.cfg.outfits[0];
    }

    function ensureStageDOM() {
        if (state.dom.stage) return state.dom.stage;
        const stage = document.createElement('div');
        stage.id = 'fswWardrobeStage';
        stage.innerHTML = `
            <div class="fsw-stage-inner" id="fswStageInner">
                <div class="fsw-aura-layer" id="fswAuraLayer" data-aura="none"></div>
                <div class="fsw-media-wrap" id="fswMediaWrap"></div>
                <div class="fsw-sticker-badge is-hidden" id="fswStickerBadge"></div>
                <div class="fsw-speech-bubble" id="fswSpeechBubble"></div>
            </div>
        `;
        document.body.appendChild(stage);
        state.dom.stage = stage;

        const mediaWrap = stage.querySelector('#fswMediaWrap');
        mediaWrap.addEventListener('click', (e) => {
            if (!state.cfg.tapInteract) return;
            e.stopPropagation();
            triggerTapReaction();
        });
        return stage;
    }

    function renderAuraAndSticker(container) {
        if (!container) return;
        const auraEl = container.querySelector('.fsw-aura-layer');
        const stickerEl = container.querySelector('.fsw-sticker-badge');
        const auraObj = AURAS.find((a) => a.id === state.cfg.aura) || AURAS[0];
        if (auraEl) {
            auraEl.dataset.aura = auraObj.id;
            auraEl.innerHTML = auraObj.particles.map((p) => `<span class="fsw-aura-particle">${p}</span>`).join('');
        }
        const activeStickerId = state.tempSticker || state.cfg.sticker;
        const stickerObj = STICKERS.find((s) => s.id === activeStickerId) || STICKERS[0];
        if (stickerEl) {
            if (stickerObj.id === 'none' || !stickerObj.icon) {
                stickerEl.classList.add('is-hidden');
                stickerEl.textContent = '';
            } else {
                stickerEl.classList.remove('is-hidden');
                stickerEl.textContent = stickerObj.icon;
            }
        }
    }

    function showSpeechBubble(text, ms = 2600) {
        const bubble = state.dom.stage && state.dom.stage.querySelector('#fswSpeechBubble');
        if (!bubble) return;
        bubble.textContent = text;
        bubble.classList.add('is-shown');
        if (state.bubbleTimer) clearTimeout(state.bubbleTimer);
        state.bubbleTimer = setTimeout(() => {
            bubble.classList.remove('is-shown');
        }, ms);
    }

    function triggerTapReaction() {
        const lines = [
            '今天的財務進度也要穩穩推進喔 ✨',
            '喵～要記得檢查一下配息日曆嗎？',
            '需要換一套衣服轉換心情嗎？ 👗',
            '我在這裡陪你顧著資產看板喔 💕'
        ];
        const msg = lines[Math.floor(Math.random() * lines.length)];
        const wraps = [
            state.dom.stage && state.dom.stage.querySelector('#fswMediaWrap'),
            state.dom.modal && state.dom.modal.querySelector('#fswPreviewMediaWrap')
        ].filter(Boolean);
        wraps.forEach((w) => {
            w.classList.remove('fsw-tap-bounce');
            void w.offsetWidth;
            w.classList.add('fsw-tap-bounce');
        });
        state.tempSticker = 'heart';
        renderAuraAndSticker(state.dom.stage);
        if (state.dom.modal) renderAuraAndSticker(state.dom.modal.querySelector('#fswPreviewStage'));
        if (state.tempStickerTimer) clearTimeout(state.tempStickerTimer);
        state.tempStickerTimer = setTimeout(() => {
            state.tempSticker = '';
            renderAuraAndSticker(state.dom.stage);
            if (state.dom.modal) renderAuraAndSticker(state.dom.modal.querySelector('#fswPreviewStage'));
        }, 2200);
        showSpeechBubble(msg, 2400);
    }

    function stopVideoLoop(clearCanvasRefs = true) {
        if (state.videoRafId) {
            cancelAnimationFrame(state.videoRafId);
            state.videoRafId = 0;
        }
        if (state.dom.stageVideo) {
            try { state.dom.stageVideo.pause(); } catch (_) {}
            state.dom.stageVideo.src = '';
            state.dom.stageVideo = null;
        }
        if (clearCanvasRefs) {
            state.dom.stageCanvas = null;
            state.dom.previewCanvas = null;
        }
    }

    function startChromaVideoLoop(url, chromaMode, threshold, assetId) {
        stopVideoLoop(false);
        const vid = document.createElement('video');
        vid.src = url;
        vid.muted = true;
        vid.loop = true;
        vid.playsInline = true;
        vid.autoplay = true;
        vid.setAttribute('playsinline', '');
        vid.setAttribute('muted', '');
        state.dom.stageVideo = vid;

        const work = document.createElement('canvas');
        const wCtx = work.getContext('2d', { willReadFrequently: true });

        const tick = (ts) => {
            if (state.dom.stageVideo !== vid) return;
            state.videoRafId = requestAnimationFrame(tick);
            if (document.hidden) return;
            const stageVisible = !!(state.dom.stage && state.dom.stage.classList.contains('is-visible'));
            const modalOpen = !!(state.dom.modal && state.dom.modal.classList.contains('is-open'));
            if (!stageVisible && !modalOpen) return;
            if (vid.readyState < 2 || !vid.videoWidth || !vid.videoHeight) return;
            if (ts - state.lastVideoDrawTs < 33) return; // ~30fps 省電鎖定
            state.lastVideoDrawTs = ts;

            const maxH = 480;
            const scale = Math.min(1, maxH / vid.videoHeight);
            const tw = Math.max(2, Math.round(vid.videoWidth * scale));
            const th = Math.max(2, Math.round(vid.videoHeight * scale));
            if (work.width !== tw || work.height !== th) {
                work.width = tw;
                work.height = th;
            }
            wCtx.drawImage(vid, 0, 0, tw, th);
            const imgData = wCtx.getImageData(0, 0, tw, th);
            applyEdgeChromaKey(imgData, chromaMode, threshold);
            wCtx.putImageData(imgData, 0, 0);
            if (assetId && !vid._fswThumbSaved) {
                try {
                    const liveThumb = canvasToSafeThumbUrl(work, 180);
                    if (liveThumb) {
                        vid._fswThumbSaved = true;
                        savePersistedThumb(assetId, liveThumb);
                        applyLiveThumbToDom(assetId, liveThumb);
                    }
                } catch (_) {}
            }

            [state.dom.stageCanvas, state.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== tw || target.height !== th) {
                    target.width = tw;
                    target.height = th;
                }
                const tCtx = target.getContext('2d');
                tCtx.clearRect(0, 0, tw, th);
                tCtx.drawImage(work, 0, 0);
            });
        };
        vid.play().catch(() => {});
        state.videoRafId = requestAnimationFrame(tick);
    }

    async function mountContentIntoWrap(wrapEl, isPreview) {
        if (!wrapEl) return;
        wrapEl.innerHTML = '';
        wrapEl.classList.toggle('is-interactive', !!state.cfg.tapInteract && !isPreview);

        const mode = state.cfg.mode;
        if (mode === 'live2d') {
            const adapter = state.customRenderers.live2d;
            if (adapter && typeof adapter.mount === 'function') {
                adapter.mount(wrapEl, { isPreview, cfg: state.cfg });
            } else {
                wrapEl.innerHTML = `<div style="font-size:12px;color:#64748b;background:rgba(255,255,255,0.88);padding:8px 12px;border-radius:12px;text-align:center;">🔮 路線 C Live2D 插槽已就緒<br>待掛載模型外掛</div>`;
            }
            return;
        }

        if (mode === 'doll') {
            const stack = document.createElement('div');
            stack.className = 'fsw-doll-stack'
                + (state.cfg.doll.animBreathe ? ' anim-breathe' : '')
                + (state.cfg.doll.animSway ? ' anim-sway' : '');
            let hasAny = false;
            for (const slot of DOLL_SLOTS) {
                const partId = state.cfg.doll.activeParts[slot.key];
                if (!partId) continue;
                const part = (state.cfg.doll.parts[slot.key] || []).find((p) => p.id === partId);
                if (!part) continue;
                const url = await getAssetUrl(part.assetId);
                if (!url) continue;
                hasAny = true;
                const img = document.createElement('img');
                img.className = 'fsw-doll-layer';
                img.dataset.slot = slot.key;
                img.src = url;
                img.alt = part.name || slot.label;
                const dx = Number(part.dx) || 0;
                const dy = Number(part.dy) || 0;
                const sc = (Number(part.scale) || 100) / 100;
                if (dx || dy || sc !== 1) {
                    img.style.transform = `translate(${dx}px, ${dy}px) scale(${sc})`;
                }
                stack.appendChild(img);
            }
            if (!hasAny) {
                stack.innerHTML = `<div style="font-size:12px;color:#64748b;background:rgba(255,255,255,0.88);padding:8px 12px;border-radius:12px;text-align:center;">🧸 紙娃娃尚未放入素體<br>請在右側上傳透明圖層</div>`;
            }
            wrapEl.appendChild(stack);
            return;
        }

        // Mode A: 動態套裝 (video / image)
        const outfit = getActiveOutfit();
        if (!outfit) {
            wrapEl.innerHTML = `<div style="font-size:12px;color:#64748b;background:rgba(255,255,255,0.88);padding:8px 12px;border-radius:12px;text-align:center;">👗 衣櫃尚無套裝<br>可一鍵匯入原便利貼立繪</div>`;
            return;
        }
        const url = await getAssetUrl(outfit.assetId);
        if (!url) return;

        const isVideo = String(outfit.mime || '').startsWith('video/');
        const needChroma = outfit.chromaMode === 'green' || outfit.chromaMode === 'white';

        if (isVideo) {
            if (needChroma) {
                const c = document.createElement('canvas');
                c.className = 'fsw-outfit-media';
                wrapEl.appendChild(c);
                if (isPreview) state.dom.previewCanvas = c;
                else state.dom.stageCanvas = c;
            } else {
                const v = document.createElement('video');
                v.className = 'fsw-outfit-media';
                v.src = url;
                v.muted = true;
                v.loop = true;
                v.playsInline = true;
                v.autoplay = true;
                v.play().catch(() => {});
                wrapEl.appendChild(v);
            }
        } else {
            const img = document.createElement('img');
            img.className = 'fsw-outfit-media';
            img.src = url;
            img.alt = outfit.name || '立繪套裝';
            wrapEl.appendChild(img);
        }
    }

    async function renderStageAll() {
        ensureStageDOM();
        document.body.classList.toggle('fsw-wardrobe-active', !!state.cfg.enabled);

        const stageInner = state.dom.stage.querySelector('#fswStageInner');
        const activeGeom = getActiveGeometry();
        stageInner.classList.toggle('is-flipped', !!activeGeom.flipX);

        stopVideoLoop();
        await mountContentIntoWrap(state.dom.stage.querySelector('#fswMediaWrap'), false);
        renderAuraAndSticker(state.dom.stage);

        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) {
            const pStage = state.dom.modal.querySelector('#fswPreviewStage');
            const pInner = state.dom.modal.querySelector('#fswPreviewInner');
            if (pInner) pInner.classList.toggle('is-flipped', !!activeGeom.flipX);
            await mountContentIntoWrap(state.dom.modal.querySelector('#fswPreviewMediaWrap'), true);
            renderAuraAndSticker(pStage);
            syncPreviewGeometry();
            updatePreviewMeta();
        }

        // 若為需要即時去背的影片，啟動單一共享去背迴圈（主舞台＋預覽同步繪製）
        if (state.cfg.mode === 'video') {
            const outfit = getActiveOutfit();
            if (outfit && String(outfit.mime || '').startsWith('video/') && (outfit.chromaMode === 'green' || outfit.chromaMode === 'white')) {
                const url = await getAssetUrl(outfit.assetId);
                if (url) startChromaVideoLoop(url, outfit.chromaMode, outfit.threshold, outfit.assetId);
            }
        }

        state.lastTransformKey = '';
        syncPositionLoop();
    }

    function getActiveGeometry() {
        if (state.cfg.mode === 'doll') {
            return {
                height: state.cfg.doll.height || 320,
                width: state.cfg.doll.width || 240,
                offsetX: state.cfg.doll.offsetX || 0,
                offsetY: state.cfg.doll.offsetY || 16,
                flipX: !!state.cfg.doll.flipX
            };
        }
        const o = getActiveOutfit();
        if (o) {
            return {
                height: o.height || (o.bodyType === 'full' ? 340 : 250),
                width: o.width || (o.bodyType === 'full' ? 240 : 280),
                offsetX: o.offsetX || 0,
                offsetY: o.offsetY != null ? o.offsetY : 18,
                flipX: !!o.flipX
            };
        }
        return { height: 260, width: 260, offsetX: 0, offsetY: 18, flipX: false };
    }

    function syncPreviewGeometry() {
        if (!state.dom.modal) return;
        const pStage = state.dom.modal.querySelector('#fswPreviewStage');
        const pHud = state.dom.modal.querySelector('#fswPreviewHud');
        const g = getActiveGeometry();
        // 預覽框高 320px，採 0.56 比例縮放，完整對應高度(120~540px)、寬度與相對「今日待辦」的 X/Y 位移
        const scale = window.innerWidth <= 760 ? 0.44 : 0.56;
        const pw = Math.max(60, Math.round((parseInt(g.width, 10) || 240) * scale));
        const ph = Math.max(60, Math.round((parseInt(g.height, 10) || 260) * scale));
        const px = Math.round((parseInt(g.offsetX, 10) || 0) * scale);
        const py = Math.round((parseInt(g.offsetY, 10) || 0) * scale);
        if (pStage) {
            pStage.style.width = `${pw}px`;
            pStage.style.height = `${ph}px`;
            pStage.style.transform = `translate(calc(-50% + ${px}px), ${py}px)`;
        }
        if (pHud) {
            pHud.textContent = `高 ${g.height} × 寬 ${g.width} ｜ X:${g.offsetX} Y:${g.offsetY}`;
        }
    }

    function hasRenderableContent() {
        if (state.cfg.mode === 'video') return state.cfg.outfits.length > 0;
        if (state.cfg.mode === 'doll') {
            return DOLL_SLOTS.some((s) => !!state.cfg.doll.activeParts[s.key]);
        }
        return !!state.customRenderers.live2d;
    }

    function syncPositionLoop() {
        if (state.posRafId) return;
        const tick = () => {
            state.posRafId = requestAnimationFrame(tick);
            const stage = state.dom.stage;
            if (!stage) return;

            const pill = document.getElementById('fsTodoPill');
            const dock = document.getElementById('fsTodoDock');
            const card = document.getElementById('fsTodoCard');
            const isMobile = window.innerWidth <= 640;

            const active = !!(state.cfg.enabled && hasRenderableContent() && !(isMobile && state.cfg.hideOnMobile));
            if (pill && state.cfg.enabled) {
                pill.classList.toggle('avl-pill-stage-mode', !!(active && state.cfg.pillPlatform));
            }
            if (!active) {
                if (stage.classList.contains('is-visible')) stage.classList.remove('is-visible');
                return;
            }

            let targetRect = null;
            let isExpanded = false;

            if (pill && !pill.classList.contains('is-hidden')) {
                const r = pill.getBoundingClientRect();
                if (r.width > 10 && r.height > 10) targetRect = r;
            } else if (dock && !dock.classList.contains('is-hidden')) {
                if (dock.classList.contains('is-mobile-full-wing') || state.cfg.expandedMode === 'hide') {
                    stage.classList.remove('is-visible');
                    return;
                }
                isExpanded = true;
                const anchorEl = (card && card.offsetWidth > 20) ? card : dock;
                const r = anchorEl.getBoundingClientRect();
                if (r.width > 20 && r.height > 20) targetRect = r;
            }

            if (!targetRect) {
                stage.classList.remove('is-visible');
                return;
            }

            const g = getActiveGeometry();
            const baseH = Math.max(120, Math.min(580, parseInt(g.height, 10) || 260));
            const baseW = Math.max(120, Math.min(580, parseInt(g.width, 10) || 260));
            const mobileFactor = isMobile ? 0.62 : 1;
            let effH = baseH * mobileFactor;
            let effW = baseW * mobileFactor;

            if (isExpanded && state.cfg.expandedMode === 'auto_fit') {
                const headroom = Math.max(72, targetRect.top - 6);
                if (effH > headroom) {
                    const ratio = headroom / effH;
                    effH = headroom;
                    effW = effW * ratio;
                }
            }

            const wRound = Math.round(effW);
            const hRound = Math.round(effH);
            const ox = (parseInt(g.offsetX, 10) || 0) * mobileFactor;
            const oy = (parseInt(g.offsetY, 10) || 0) * mobileFactor;
            const left = Math.round(targetRect.left + targetRect.width / 2 - wRound / 2 + ox);
            const top = Math.round(targetRect.top - hRound + oy);

            const key = `${left}_${top}_${wRound}_${hRound}`;
            if (state.lastTransformKey !== key) {
                state.lastTransformKey = key;
                stage.style.width = `${wRound}px`;
                stage.style.height = `${hRound}px`;
                stage.style.transform = `translate3d(${left}px, ${top}px, 0)`;
            }
            if (!stage.classList.contains('is-visible')) stage.classList.add('is-visible');
        };
        state.posRafId = requestAnimationFrame(tick);
    }

    // ==================== 一鍵匯入原便利貼立繪 ====================
    async function importFromExistingAvatarLive() {
        if (!window.FlowSystemAvatarLive || typeof window.FlowSystemAvatarLive.exportMediaSyncBundle !== 'function') {
            alert('尚未偵測到原本的便利貼立繪模組，請確認頁面已載入完成。');
            return;
        }
        const bundle = await window.FlowSystemAvatarLive.exportMediaSyncBundle();
        if (!bundle || !bundle.standee || !bundle.standee.blob) {
            alert('原本的「便利貼立繪」尚未上傳檔案，請直接在此上傳你的芙莉蓮 MP4／WebM／圖片即可！');
            return;
        }
        const s = bundle.standee;
        const scfg = bundle.standeeCfg || {};
        const assetId = uid('asset');
        await putAssetBlob(assetId, s.blob, { mime: s.mime, name: s.name });
        const outfit = {
            id: uid('outfit'),
            name: (s.name || '原版立繪').replace(/\.[^.]+$/, '').slice(0, 22),
            bodyType: 'half',
            assetId,
            mime: s.mime || s.blob.type || 'video/mp4',
            size: s.size || s.blob.size,
            sig: s.sig || `${s.blob.size}|${s.mime}|${s.name}`,
            height: parseInt(scfg.height, 10) || 260,
            width: parseInt(scfg.width, 10) || 280,
            offsetX: parseInt(scfg.offsetX, 10) || 0,
            offsetY: parseInt(scfg.offsetY, 10) || 18,
            flipX: false,
            chromaMode: scfg.autoRemoveBg ? 'white' : 'none',
            threshold: parseInt(scfg.threshold, 10) || 42
        };
        state.cfg.outfits.push(outfit);
        state.cfg.activeOutfitId = outfit.id;
        state.cfg.mode = 'video';
        state.cfg.enabled = true;
        saveCfg();
        await renderStageAll();
        renderModalPanel();
    }

    // ==================== 情境自動觸發引擎 ====================
    function triggerScenario(type) {
        if (type === 'happy') {
            state.cfg.aura = 'gold';
            state.cfg.sticker = 'sparkle';
            if (state.cfg.autoTriggers.happyOutfitId) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.happyOutfitId;
            }
            saveCfg();
            renderStageAll();
            showSpeechBubble('太棒了！配息／填息目標達標 ✨', 3200);
        } else if (type === 'alert') {
            state.cfg.aura = 'none';
            state.cfg.sticker = 'sweat';
            if (state.cfg.autoTriggers.alertOutfitId) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.alertOutfitId;
            }
            saveCfg();
            renderStageAll();
            showSpeechBubble('大盤震盪中，深呼吸穩住現金流 💧', 3200);
        } else if (type === 'night') {
            state.cfg.aura = 'magic';
            state.cfg.sticker = 'zzz';
            if (state.cfg.autoTriggers.nightOutfitId) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.nightOutfitId;
            }
            saveCfg();
            renderStageAll();
            showSpeechBubble('夜深了，切換夜盤待機模式 🌙', 3200);
        }
        renderModalPanel();
    }

    function evaluateAutoTriggersOnBoot() {
        if (!state.cfg.enabled || !state.cfg.autoTriggers.enabled) return;
        const h = new Date().getHours();
        const ns = parseInt(state.cfg.autoTriggers.nightStartHour, 10) || 21;
        const ne = parseInt(state.cfg.autoTriggers.nightEndHour, 10) || 6;
        const isNight = ns > ne ? (h >= ns || h < ne) : (h >= ns && h < ne);
        if (isNight && state.cfg.autoTriggers.nightOutfitId) {
            const exists = state.cfg.outfits.some((o) => o.id === state.cfg.autoTriggers.nightOutfitId);
            if (exists) {
                state.cfg.mode = 'video';
                state.cfg.activeOutfitId = state.cfg.autoTriggers.nightOutfitId;
                state.cfg.aura = 'magic';
                saveCfg();
            }
        }
    }

    // ==================== Google Drive 增量同步介面 ====================
    async function exportWardrobeSyncBundle() {
        const assetIds = new Set();
        state.cfg.outfits.forEach((o) => { if (o.assetId) assetIds.add(o.assetId); });
        DOLL_SLOTS.forEach((s) => {
            (state.cfg.doll.parts[s.key] || []).forEach((p) => { if (p.assetId) assetIds.add(p.assetId); });
        });

        const assets = [];
        for (const id of assetIds) {
            const rec = await getAssetRecord(id);
            if (rec && rec.blob && rec.blob.size > 0) {
                const sig = `${rec.blob.size}|${rec.mime}|${rec.name}`;
                assets.push({
                    id,
                    blob: rec.blob,
                    mime: rec.mime || rec.blob.type || 'application/octet-stream',
                    name: rec.name || id,
                    size: rec.blob.size,
                    sig
                });
            }
        }
        return {
            version: 1,
            cfg: clone(state.cfg),
            assets
        };
    }

    async function importWardrobeSyncBundle(bundle) {
        if (!bundle || typeof bundle !== 'object') return { restoredAssets: 0, cfgUpdated: false };
        let restoredAssets = 0;
        if (Array.isArray(bundle.assets)) {
            for (const item of bundle.assets) {
                if (item && item.id && item.blob) {
                    await putAssetBlob(item.id, item.blob, { mime: item.mime, name: item.name });
                    restoredAssets++;
                }
            }
        }
        let cfgUpdated = false;
        if (bundle.cfg && typeof bundle.cfg === 'object') {
            state.cfg = deepMergeCfg(bundle.cfg);
            saveCfg();
            cfgUpdated = true;
            // 同步清理本機 IndexedDB 中已不在最新雲端清單內的孤兒素材
            try {
                const keepIds = new Set();
                (state.cfg.outfits || []).forEach((o) => { if (o && o.assetId) keepIds.add(o.assetId); });
                DOLL_SLOTS.forEach((s) => {
                    ((state.cfg.doll && state.cfg.doll.parts && state.cfg.doll.parts[s.key]) || []).forEach((p) => {
                        if (p && p.assetId) keepIds.add(p.assetId);
                    });
                });
                const allLocalIds = await listAllAssetIds();
                for (const localId of allLocalIds) {
                    if (!keepIds.has(localId)) {
                        await deleteAssetBlob(localId);
                    }
                }
            } catch (_) {}
        }
        await renderStageAll();
        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) {
            renderModalPanel();
        }
        return { restoredAssets, cfgUpdated };
    }

    // ==================== 衣櫃管理彈窗 UI ====================
    function ensureModalDOM() {
        if (state.dom.modal) return state.dom.modal;
        const backdrop = document.createElement('div');
        backdrop.id = 'fswModalBackdrop';
        backdrop.innerHTML = `
            <div class="fsw-modal" role="dialog" aria-label="立繪衣櫃外掛">
                <div class="fsw-modal-header">
                    <div class="fsw-modal-title">
                        <span>👗 立繪專屬衣櫃</span>
                        <span class="fsw-badge">路線 A＋B · v1.7</span>
                    </div>
                    <div class="fsw-header-actions">
                        <label class="fsw-switch-label" title="開啟後由衣櫃接管便利貼上方立繪">
                            <input type="checkbox" id="fswMasterToggle">
                            <span>啟用衣櫃立繪</span>
                        </label>
                        <button type="button" class="fsw-close-btn" id="fswCloseBtn" aria-label="關閉">✕</button>
                    </div>
                </div>
                <div class="fsw-modal-body">
                    <div class="fsw-preview-col">
                        <div class="fsw-preview-box">
                            <div class="fsw-preview-hud" id="fswPreviewHud">即時預覽</div>
                            <div class="fsw-preview-stage" id="fswPreviewStage">
                                <div class="fsw-stage-inner" id="fswPreviewInner">
                                    <div class="fsw-aura-layer" data-aura="none"></div>
                                    <div class="fsw-media-wrap" id="fswPreviewMediaWrap"></div>
                                    <div class="fsw-sticker-badge is-hidden"></div>
                                </div>
                            </div>
                            <div class="fsw-preview-pill">📝 今日待辦 0</div>
                        </div>
                        <div class="fsw-preview-meta" id="fswPreviewMeta"></div>
                        <div class="fsw-card" style="margin-bottom:0;">
                            <div class="fsw-section-title" style="margin-bottom:6px;">
                                <span>舞台顯示模式</span>
                            </div>
                            <div class="fsw-btn-row">
                                <button type="button" class="fsw-btn fsw-btn-sm" data-switch-mode="video">🎬 動態套裝 (A)</button>
                                <button type="button" class="fsw-btn fsw-btn-sm" data-switch-mode="doll">🧸 紙娃娃 (B)</button>
                                <button type="button" class="fsw-btn fsw-btn-sm" data-switch-mode="live2d">🔮 骨骼 (C)</button>
                            </div>
                        </div>
                    </div>
                    <div class="fsw-control-col">
                        <div class="fsw-tabs" id="fswTabs">
                            <button type="button" class="fsw-tab-btn is-active" data-tab="video">🎬 動態套裝 (路線A)</button>
                            <button type="button" class="fsw-tab-btn" data-tab="doll">🧸 紙娃娃混搭 (路線B)</button>
                            <button type="button" class="fsw-tab-btn" data-tab="effects">✨ 特效／貼紙／情境</button>
                            <button type="button" class="fsw-tab-btn" data-tab="live2d">🔮 骨骼插槽 (路線C)</button>
                        </div>
                        <div class="fsw-panel-scroll" id="fswPanelScroll"></div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);
        state.dom.modal = backdrop;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeModal();
        });
        backdrop.querySelector('#fswCloseBtn').addEventListener('click', closeModal);
        backdrop.querySelector('#fswMasterToggle').addEventListener('change', (e) => {
            state.cfg.enabled = !!e.target.checked;
            saveCfg();
            renderStageAll();
            updatePreviewMeta();
        });
        backdrop.querySelectorAll('[data-switch-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.cfg.mode = btn.dataset.switchMode;
                state.activeTab = state.cfg.mode;
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });
        backdrop.querySelectorAll('.fsw-tab-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.activeTab = btn.dataset.tab;
                renderModalPanel();
            });
        });
        return backdrop;
    }

    function updatePreviewMeta() {
        if (!state.dom.modal) return;
        const meta = state.dom.modal.querySelector('#fswPreviewMeta');
        const toggle = state.dom.modal.querySelector('#fswMasterToggle');
        if (toggle) toggle.checked = !!state.cfg.enabled;
        state.dom.modal.querySelectorAll('[data-switch-mode]').forEach((b) => {
            b.classList.toggle('fsw-btn-primary', b.dataset.switchMode === state.cfg.mode);
        });
        if (!meta) return;

        const modeName = state.cfg.mode === 'video' ? '路線 A：動態套裝' : state.cfg.mode === 'doll' ? '路線 B：微動態紙娃娃' : '路線 C：Live2D 插槽';
        const o = getActiveOutfit();
        const totalBytes = state.cfg.outfits.reduce((s, x) => s + (Number(x.size) || 0), 0)
            + DOLL_SLOTS.reduce((s, sl) => s + (state.cfg.doll.parts[sl.key] || []).reduce((a, p) => a + (Number(p.size) || 0), 0), 0);
        meta.innerHTML = `
            <div><strong>目前模式：</strong>${esc(modeName)}</div>
            <div><strong>目前套裝：</strong>${state.cfg.mode === 'video' ? esc(o ? `${o.name} (${o.bodyType === 'full' ? '全身' : '半身'})` : '尚未新增') : '7 層自由混搭中'}</div>
            <div><strong>衣櫃總容量：</strong>${formatSize(totalBytes)}（支援 Google Drive 增量同步）</div>
        `;
    }

    function renderModalPanel() {
        if (!state.dom.modal) return;
        state.dom.modal.querySelectorAll('.fsw-tab-btn').forEach((b) => {
            b.classList.toggle('is-active', b.dataset.tab === state.activeTab);
        });
        updatePreviewMeta();

        const panel = state.dom.modal.querySelector('#fswPanelScroll');
        if (state.activeTab === 'video') renderTabVideo(panel);
        else if (state.activeTab === 'doll') renderTabDoll(panel);
        else if (state.activeTab === 'effects') renderTabEffects(panel);
        else renderTabLive2D(panel);
    }

    function renderTabVideo(panel) {
        const active = getActiveOutfit();
        const cardsHtml = state.cfg.outfits.map((o) => `
            <div class="fsw-outfit-card ${active && active.id === o.id ? 'is-active' : ''}" data-outfit-id="${esc(o.id)}">
                <div class="fsw-outfit-thumb" data-thumb-asset="${esc(o.assetId)}" data-thumb-mime="${esc(o.mime)}">
                    ${getPersistedThumb(o.assetId)
                        ? `<img src="${getPersistedThumb(o.assetId)}" alt="">`
                        : `<span>${String(o.mime || '').startsWith('video/') ? '🎬' : '🖼️'}</span>`}
                </div>
                <div class="fsw-outfit-name">${esc(o.name)}</div>
                <div class="fsw-outfit-tags">
                    <span>${o.bodyType === 'full' ? '全身' : '半身'} · ${formatSize(o.size)}</span>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-btn-danger" data-del-outfit="${esc(o.id)}" title="刪除">✕</button>
                </div>
            </div>
        `).join('');

        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>新增 5～10 秒動態套裝（半身／全身皆可共存）</span>
                </div>
                <div class="fsw-btn-row">
                    <label class="fsw-btn fsw-btn-primary">
                        ＋ 上傳動態影片／立繪 (MP4/WebM/WebP/PNG)
                        <input type="file" id="fswUploadOutfitInput" accept="video/mp4,video/webm,image/webp,image/png,image/gif,image/jpeg" style="display:none;">
                    </label>
                    <button type="button" class="fsw-btn" id="fswImportLegacyBtn">📥 一鍵匯入原便利貼立繪</button>
                </div>
                <div class="fsw-hint" style="margin-top:8px;">
                    建議使用 5～10 秒循環動作短片（MP4/WebM）或去背 WebP，支援每套獨立記憶高度、位置與綠幕／白底即時去背。
                </div>
                <div class="fsw-outfit-grid">${cardsHtml || '<div class="fsw-hint" style="grid-column:1/-1;padding:12px 0;">尚無套裝，請點擊上方按鈕匯入原版立繪或上傳新造型。</div>'}</div>
            </div>
            ${active ? `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>目前套裝微調（獨立記憶，切換不跑位）</span>
                </div>
                <div class="fsw-form-grid">
                    <div class="fsw-field">
                        <label>套裝名稱</label>
                        <input type="text" id="fswOutfitName" value="${esc(active.name)}">
                    </div>
                    <div class="fsw-field">
                        <label>構圖比例</label>
                        <select id="fswOutfitBodyType">
                            <option value="half" ${active.bodyType === 'half' ? 'selected' : ''}>半身立繪（較貼近便利貼）</option>
                            <option value="full" ${active.bodyType === 'full' ? 'selected' : ''}>全身立繪（較高挑）</option>
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label><span>顯示高度</span><span id="fswValH">${active.height}px</span></label>
                        <input type="range" id="fswRangeH" min="120" max="540" step="4" value="${active.height}">
                    </div>
                    <div class="fsw-field">
                        <label><span>容器寬度</span><span id="fswValW">${active.width}px</span></label>
                        <input type="range" id="fswRangeW" min="120" max="540" step="4" value="${active.width}">
                    </div>
                    <div class="fsw-field">
                        <label><span>左右微調 (X)</span><span id="fswValX">${active.offsetX}px</span></label>
                        <input type="range" id="fswRangeX" min="-150" max="150" step="2" value="${active.offsetX}">
                    </div>
                    <div class="fsw-field">
                        <label><span>上下微調 (Y)</span><span id="fswValY">${active.offsetY}px</span></label>
                        <input type="range" id="fswRangeY" min="-80" max="120" step="2" value="${active.offsetY}">
                    </div>
                    <div class="fsw-field">
                        <label>即時去背模式</label>
                        <select id="fswChromaMode">
                            <option value="none" ${active.chromaMode === 'none' ? 'selected' : ''}>不去背（已透明 WebM/PNG）</option>
                            <option value="green" ${active.chromaMode === 'green' ? 'selected' : ''}>綠幕去背（保留翠綠瞳孔）</option>
                            <option value="white" ${active.chromaMode === 'white' ? 'selected' : ''}>白底去背（邊緣連通）</option>
                        </select>
                    </div>
                    <div class="fsw-field">
                        <label><span>去背容許度</span><span id="fswValThr">${active.threshold}</span></label>
                        <input type="range" id="fswRangeThr" min="15" max="110" step="1" value="${active.threshold}">
                    </div>
                </div>
                <div style="margin-top:10px;">
                    <label class="fsw-switch-label">
                        <input type="checkbox" id="fswOutfitFlipX" ${active.flipX ? 'checked' : ''}>
                        <span>水平鏡像翻轉</span>
                    </label>
                </div>
            </div>` : ''}
        `;

        // 載入縮圖（iOS/iPadOS v1.6：比照主舞台模式，DOM 掛載 + 單執行緒排隊解碼 + 像素非空檢查 + 邊緣去背，確保手機縮圖 100% 顯示）
        function renderVideoFrameToThumbUrl(videoEl, chromaMode, threshold) {
            const vw = videoEl.videoWidth || 0;
            const vh = videoEl.videoHeight || 0;
            if (vw <= 0 || vh <= 0) return '';
            const maxSide = 220;
            const scale = Math.min(1, maxSide / Math.max(vw, vh));
            const cw = Math.max(16, Math.round(vw * scale));
            const ch = Math.max(16, Math.round(vh * scale));
            const c = document.createElement('canvas');
            c.width = cw;
            c.height = ch;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(videoEl, 0, 0, cw, ch);
            const imgData = ctx.getImageData(0, 0, cw, ch);
            const d = imgData.data;
            // 檢查畫面是否真的已解碼出像素（避免 iOS 抓到全黑或全透明未就緒影格）
            let hasPixel = false;
            const step = Math.max(4, Math.floor(d.length / 600) * 4);
            for (let i = 0; i < d.length; i += step) {
                if (d[i + 3] > 10 && (d[i] + d[i + 1] + d[i + 2]) > 15) {
                    hasPixel = true;
                    break;
                }
            }
            if (!hasPixel) return '';
            if (chromaMode && chromaMode !== 'none') {
                applyEdgeChromaKey(imgData, chromaMode, threshold);
                ctx.putImageData(imgData, 0, 0);
            }
            return canvasToSafeThumbUrl(c, 180);
        }

        async function captureVideoThumbDataUrl(assetId, url, chromaMode, threshold, token) {
            const mode = chromaMode || 'green';
            const thr = Number(threshold) || 52;
            const cacheKey = `${assetId}|${mode}|${thr}`;
            if (state.thumbCache && state.thumbCache.has(cacheKey)) {
                return state.thumbCache.get(cacheKey);
            }
            // 若正好是目前主舞台播放中的套裝，直接從 stageVideo 零延遲擷取
            const curOutfit = getActiveOutfit();
            if (curOutfit && curOutfit.assetId === assetId && state.dom.stageVideo &&
                state.dom.stageVideo.readyState >= 2 && state.dom.stageVideo.videoWidth > 0) {
                try {
                    const quickUrl = renderVideoFrameToThumbUrl(state.dom.stageVideo, mode, thr);
                    if (quickUrl) {
                        state.thumbCache.set(cacheKey, quickUrl);
                        return quickUrl;
                    }
                } catch (_) {}
            }
            return new Promise((resolve) => {
                let settled = false;
                let rafId = 0;
                const v = document.createElement('video');
                v.muted = true;
                v.defaultMuted = true;
                v.loop = true;
                v.playsInline = true;
                v.autoplay = true;
                v.setAttribute('muted', '');
                v.setAttribute('playsinline', '');
                v.setAttribute('webkit-playsinline', '');
                v.preload = 'auto';
                // 掛載到文件內（2px 透明），避免 iOS Safari 拒絕解碼未掛載 DOM 的 <video>
                v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
                document.body.appendChild(v);

                const finish = (dataUrl) => {
                    if (settled) return;
                    settled = true;
                    if (rafId) cancelAnimationFrame(rafId);
                    clearTimeout(timer);
                    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (_) {}
                    try { v.remove(); } catch (_) {}
                    if (dataUrl && state.thumbCache) state.thumbCache.set(cacheKey, dataUrl);
                    resolve(dataUrl || '');
                };

                const timer = setTimeout(() => finish(''), 4500);
                v.addEventListener('error', () => finish(''), { once: true });

                let frameChecks = 0;
                const pollFrame = () => {
                    if (settled) return;
                    if (token !== state.thumbRenderToken) {
                        finish('');
                        return;
                    }
                    if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
                        frameChecks++;
                        try {
                            const dataUrl = renderVideoFrameToThumbUrl(v, mode, thr);
                            if (dataUrl) {
                                finish(dataUrl);
                                return;
                            }
                        } catch (_) {}
                        if (frameChecks > 40) {
                            finish('');
                            return;
                        }
                    }
                    rafId = requestAnimationFrame(pollFrame);
                };

                v.src = url;
                try { v.load(); } catch (_) {}
                try {
                    const p = v.play();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
                rafId = requestAnimationFrame(pollFrame);
            });
        }

        const outfitMapByAsset = {};
        state.cfg.outfits.forEach((o) => { if (o && o.assetId) outfitMapByAsset[o.assetId] = o; });
        const myThumbToken = ++state.thumbRenderToken;
        const thumbEls = Array.from(panel.querySelectorAll('[data-thumb-asset]'));

        // 單執行緒依序解碼（一次只開 1 個影片解碼器，徹底避開 iOS Safari 硬體解碼上限）
        (async () => {
            for (const el of thumbEls) {
                if (myThumbToken !== state.thumbRenderToken || !document.body.contains(el)) break;
                const aid = el.dataset.thumbAsset;
                const url = await getAssetUrl(aid);
                if (!url || myThumbToken !== state.thumbRenderToken || !document.body.contains(el)) continue;
                if (String(el.dataset.thumbMime || '').startsWith('video/')) {
                    const persisted = getPersistedThumb(aid);
                    if (persisted) {
                        el.innerHTML = `<img src="${persisted}" alt="">`;
                        continue;
                    }
                    const oCfg = outfitMapByAsset[aid] || {};
                    const thumbUrl = await captureVideoThumbDataUrl(
                        aid,
                        url,
                        oCfg.chromaMode || 'green',
                        oCfg.threshold || 52,
                        myThumbToken
                    );
                    if (myThumbToken !== state.thumbRenderToken || !document.body.contains(el)) break;
                    if (thumbUrl) {
                        savePersistedThumb(aid, thumbUrl);
                        el.innerHTML = `<img src="${thumbUrl}" alt="">`;
                    }
                } else {
                    el.innerHTML = `<img src="${url}" alt="">`;
                }
            }
        })();

        panel.querySelector('#fswImportLegacyBtn').addEventListener('click', importFromExistingAvatarLive);
        panel.querySelector('#fswUploadOutfitInput').addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const assetId = uid('asset');
            await putAssetBlob(assetId, file, { mime: file.type, name: file.name });
            const isVideo = String(file.type || '').startsWith('video/');
            const outfit = {
                id: uid('outfit'),
                name: file.name.replace(/\.[^.]+$/, '').slice(0, 22) || '新套裝',
                bodyType: 'full',
                assetId,
                mime: file.type || 'application/octet-stream',
                size: file.size,
                sig: `${file.size}|${file.type}|${file.name}`,
                height: 320,
                width: 240,
                offsetX: 0,
                offsetY: 16,
                flipX: false,
                chromaMode: isVideo ? 'green' : 'none',
                threshold: 42
            };
            state.cfg.outfits.push(outfit);
            state.cfg.activeOutfitId = outfit.id;
            state.cfg.mode = 'video';
            state.cfg.enabled = true;
            saveCfg();
            await renderStageAll();
            renderModalPanel();
        });

        panel.querySelectorAll('.fsw-outfit-card').forEach((card) => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('[data-del-outfit]')) return;
                state.cfg.activeOutfitId = card.dataset.outfitId;
                state.cfg.mode = 'video';
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('[data-del-outfit]').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const id = btn.dataset.delOutfit;
                const idx = state.cfg.outfits.findIndex((o) => o.id === id);
                if (idx === -1) return;
                const [removed] = state.cfg.outfits.splice(idx, 1);
                await deleteAssetBlob(removed.assetId);
                if (state.cfg.activeOutfitId === id) {
                    state.cfg.activeOutfitId = state.cfg.outfits[0] ? state.cfg.outfits[0].id : '';
                }
                saveCfg();
                await renderStageAll();
                renderModalPanel();
            });
        });

        if (active) {
            const bind = (sel, evt, fn) => {
                const el = panel.querySelector(sel);
                if (el) el.addEventListener(evt, fn);
            };
            bind('#fswOutfitName', 'change', (e) => { active.name = e.target.value.trim() || '未命名套裝'; saveCfg(); renderModalPanel(); });
            bind('#fswOutfitBodyType', 'change', (e) => {
                active.bodyType = e.target.value;
                if (active.bodyType === 'full' && active.height < 280) { active.height = 330; active.width = 240; }
                saveCfg(); renderStageAll(); renderModalPanel();
            });
            bind('#fswRangeH', 'input', (e) => { active.height = parseInt(e.target.value, 10); panel.querySelector('#fswValH').textContent = `${active.height}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswRangeW', 'input', (e) => { active.width = parseInt(e.target.value, 10); panel.querySelector('#fswValW').textContent = `${active.width}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswRangeX', 'input', (e) => { active.offsetX = parseInt(e.target.value, 10); panel.querySelector('#fswValX').textContent = `${active.offsetX}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswRangeY', 'input', (e) => { active.offsetY = parseInt(e.target.value, 10); panel.querySelector('#fswValY').textContent = `${active.offsetY}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
            bind('#fswChromaMode', 'change', (e) => { active.chromaMode = e.target.value; saveCfg(); renderStageAll(); });
            bind('#fswRangeThr', 'input', (e) => { active.threshold = parseInt(e.target.value, 10); panel.querySelector('#fswValThr').textContent = `${active.threshold}`; saveCfg(); renderStageAll(); });
            bind('#fswOutfitFlipX', 'change', (e) => { active.flipX = !!e.target.checked; saveCfg(); renderStageAll(); });
        }
    }

    function renderTabDoll(panel) {
        const slotsHtml = DOLL_SLOTS.map((s) => {
            const list = state.cfg.doll.parts[s.key] || [];
            const activeId = state.cfg.doll.activeParts[s.key] || '';
            const opts = `<option value="">（無／隱藏）</option>` + list.map((p) => `<option value="${esc(p.id)}" ${p.id === activeId ? 'selected' : ''}>${esc(p.name)} (${formatSize(p.size)})</option>`).join('');
            return `
                <div class="fsw-slot-row">
                    <div class="fsw-slot-label">${esc(s.label)}</div>
                    <select class="fsw-doll-select" data-slot="${s.key}" style="flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:5px 7px;font-size:12px;">
                        ${opts}
                    </select>
                    <label class="fsw-btn fsw-btn-sm">
                        ＋上傳
                        <input type="file" class="fsw-doll-upload" data-slot="${s.key}" accept="image/png,image/webp,image/jpeg" style="display:none;">
                    </label>
                    ${activeId ? `<button type="button" class="fsw-btn fsw-btn-sm fsw-btn-danger fsw-doll-del" data-slot="${s.key}" data-part-id="${esc(activeId)}" title="刪除目前單品">✕</button>` : ''}
                </div>
            `;
        }).join('');

        const presetsHtml = (state.cfg.doll.presets || []).map((pr) => `
            <span class="fsw-chip" data-apply-preset="${esc(pr.id)}" style="display:inline-flex;align-items:center;gap:6px;">
                ${esc(pr.name)}
                <b data-del-preset="${esc(pr.id)}" style="color:#dc2626;cursor:pointer;">×</b>
            </span>
        `).join('');

        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>7 層分層紙娃娃自由搭配</span>
                    <div class="fsw-btn-row">
                        <select id="fswDollAutoKey" style="font-size:11.5px;border:1px solid #cbd5e1;border-radius:8px;padding:3px 6px;">
                            <option value="none">上傳不去背（已透明 PNG/WebP）</option>
                            <option value="green">上傳自動去綠幕</option>
                            <option value="white">上傳自動去白底</option>
                        </select>
                    </div>
                </div>
                ${slotsHtml}
                <div class="fsw-btn-row" style="margin-top:10px;align-items:center;">
                    <label class="fsw-switch-label"><input type="checkbox" id="fswDollBreathe" ${state.cfg.doll.animBreathe ? 'checked' : ''}><span>柔和呼吸微動</span></label>
                    <label class="fsw-switch-label"><input type="checkbox" id="fswDollSway" ${state.cfg.doll.animSway ? 'checked' : ''}><span>輕微擺動</span></label>
                    <button type="button" class="fsw-btn fsw-btn-sm fsw-btn-primary" id="fswSavePresetBtn">💾 存成穿搭組合</button>
                </div>
                ${presetsHtml ? `<div style="margin-top:10px;"><div class="fsw-hint" style="margin-bottom:4px;">已儲存穿搭組合（點擊一鍵換裝）：</div><div class="fsw-chip-group">${presetsHtml}</div></div>` : ''}
            </div>
            <div class="fsw-card">
                <div class="fsw-section-title"><span>紙娃娃整體尺寸與位置</span></div>
                <div class="fsw-form-grid">
                    <div class="fsw-field">
                        <label><span>顯示高度</span><span id="fswDollValH">${state.cfg.doll.height}px</span></label>
                        <input type="range" id="fswDollRangeH" min="140" max="540" step="4" value="${state.cfg.doll.height}">
                    </div>
                    <div class="fsw-field">
                        <label><span>上下微調 (Y)</span><span id="fswDollValY">${state.cfg.doll.offsetY}px</span></label>
                        <input type="range" id="fswDollRangeY" min="-80" max="120" step="2" value="${state.cfg.doll.offsetY}">
                    </div>
                    <div class="fsw-field">
                        <label><span>左右微調 (X)</span><span id="fswDollValX">${state.cfg.doll.offsetX}px</span></label>
                        <input type="range" id="fswDollRangeX" min="-150" max="150" step="2" value="${state.cfg.doll.offsetX}">
                    </div>
                    <div class="fsw-field" style="justify-content:center;">
                        <label class="fsw-switch-label"><input type="checkbox" id="fswDollFlipX" ${state.cfg.doll.flipX ? 'checked' : ''}><span>水平鏡像翻轉</span></label>
                    </div>
                </div>
            </div>
        `;

        panel.querySelectorAll('.fsw-doll-select').forEach((sel) => {
            sel.addEventListener('change', () => {
                state.cfg.doll.activeParts[sel.dataset.slot] = sel.value;
                state.cfg.mode = 'doll';
                state.cfg.enabled = true;
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('.fsw-doll-upload').forEach((inp) => {
            inp.addEventListener('change', async (e) => {
                const file = e.target.files && e.target.files[0];
                if (!file) return;
                const slotKey = inp.dataset.slot;
                const autoKeyMode = panel.querySelector('#fswDollAutoKey').value || 'none';
                const processed = await processImageBlobToTransparentWebP(file, autoKeyMode, 42);
                const assetId = uid('doll');
                await putAssetBlob(assetId, processed.blob, { mime: processed.mime, name: file.name });
                const part = {
                    id: uid('part'),
                    name: file.name.replace(/\.[^.]+$/, '').slice(0, 18) || '單品',
                    assetId,
                    mime: processed.mime,
                    size: processed.blob.size,
                    sig: `${processed.blob.size}|${processed.mime}|${file.name}`,
                    dx: 0,
                    dy: 0,
                    scale: 100
                };
                state.cfg.doll.parts[slotKey].push(part);
                state.cfg.doll.activeParts[slotKey] = part.id;
                state.cfg.mode = 'doll';
                state.cfg.enabled = true;
                saveCfg();
                await renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelectorAll('.fsw-doll-del').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const slotKey = btn.dataset.slot;
                const partId = btn.dataset.partId;
                const list = state.cfg.doll.parts[slotKey] || [];
                const idx = list.findIndex((p) => p.id === partId);
                if (idx === -1) return;
                const [removed] = list.splice(idx, 1);
                await deleteAssetBlob(removed.assetId);
                state.cfg.doll.activeParts[slotKey] = list[0] ? list[0].id : '';
                saveCfg();
                await renderStageAll();
                renderModalPanel();
            });
        });

        panel.querySelector('#fswDollBreathe').addEventListener('change', (e) => { state.cfg.doll.animBreathe = !!e.target.checked; saveCfg(); renderStageAll(); });
        panel.querySelector('#fswDollSway').addEventListener('change', (e) => { state.cfg.doll.animSway = !!e.target.checked; saveCfg(); renderStageAll(); });
        panel.querySelector('#fswDollRangeH').addEventListener('input', (e) => { state.cfg.doll.height = parseInt(e.target.value, 10); state.cfg.doll.width = Math.round(state.cfg.doll.height * 0.78); panel.querySelector('#fswDollValH').textContent = `${state.cfg.doll.height}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
        panel.querySelector('#fswDollRangeY').addEventListener('input', (e) => { state.cfg.doll.offsetY = parseInt(e.target.value, 10); panel.querySelector('#fswDollValY').textContent = `${state.cfg.doll.offsetY}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
        panel.querySelector('#fswDollRangeX').addEventListener('input', (e) => { state.cfg.doll.offsetX = parseInt(e.target.value, 10); panel.querySelector('#fswDollValX').textContent = `${state.cfg.doll.offsetX}px`; saveCfg(); state.lastTransformKey = ''; syncPreviewGeometry(); });
        panel.querySelector('#fswDollFlipX').addEventListener('change', (e) => { state.cfg.doll.flipX = !!e.target.checked; saveCfg(); renderStageAll(); });

        panel.querySelector('#fswSavePresetBtn').addEventListener('click', () => {
            const name = prompt('請輸入這套紙娃娃穿搭組合名稱：', `穿搭組合 ${(state.cfg.doll.presets.length || 0) + 1}`);
            if (!name) return;
            state.cfg.doll.presets.push({
                id: uid('preset'),
                name: name.trim().slice(0, 18),
                activeParts: clone(state.cfg.doll.activeParts),
                aura: state.cfg.aura,
                sticker: state.cfg.sticker
            });
            saveCfg();
            renderModalPanel();
        });

        panel.querySelectorAll('[data-apply-preset]').forEach((chip) => {
            chip.addEventListener('click', (e) => {
                if (e.target.dataset.delPreset) {
                    const pid = e.target.dataset.delPreset;
                    state.cfg.doll.presets = state.cfg.doll.presets.filter((p) => p.id !== pid);
                    saveCfg();
                    renderModalPanel();
                    return;
                }
                const pr = state.cfg.doll.presets.find((p) => p.id === chip.dataset.applyPreset);
                if (!pr) return;
                state.cfg.doll.activeParts = clone(pr.activeParts);
                if (pr.aura) state.cfg.aura = pr.aura;
                if (pr.sticker) state.cfg.sticker = pr.sticker;
                state.cfg.mode = 'doll';
                saveCfg();
                renderStageAll();
                renderModalPanel();
            });
        });
    }

    function renderTabEffects(panel) {
        const auraChips = AURAS.map((a) => `<button type="button" class="fsw-chip ${state.cfg.aura === a.id ? 'is-active' : ''}" data-aura-pick="${a.id}">${a.label}</button>`).join('');
        const stickerChips = STICKERS.map((s) => `<button type="button" class="fsw-chip ${state.cfg.sticker === s.id ? 'is-active' : ''}" data-sticker-pick="${s.id}">${s.label}</button>`).join('');
        const outfitOpts = `<option value="">（不自動切換套裝）</option>` + state.cfg.outfits.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('');

        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title"><span>✨ 零裁切光環特效</span></div>
                <div class="fsw-chip-group">${auraChips}</div>
            </div>
            <div class="fsw-card">
                <div class="fsw-section-title"><span>💬 頭側動態表情貼紙包</span></div>
                <div class="fsw-chip-group">${stickerChips}</div>
            </div>
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>⚡ 情境自動觸發與互動測試</span>
                    <label class="fsw-switch-label"><input type="checkbox" id="fswAutoTrigToggle" ${state.cfg.autoTriggers.enabled ? 'checked' : ''}><span>啟用夜間自動切換</span></label>
                </div>
                <div class="fsw-form-grid" style="margin-bottom:10px;">
                    <div class="fsw-field">
                        <label>領息／填息開心套裝</label>
                        <select id="fswTrigHappy">${outfitOpts}</select>
                    </div>
                    <div class="fsw-field">
                        <label>大盤震盪／貼息套裝</label>
                        <select id="fswTrigAlert">${outfitOpts}</select>
                    </div>
                    <div class="fsw-field">
                        <label>夜間 21:00–06:00 待機套裝</label>
                        <select id="fswTrigNight">${outfitOpts}</select>
                    </div>
                    <div class="fsw-field">
                        <label>便利貼展開時立繪處理</label>
                        <select id="fswExpandedMode">
                            <option value="auto_fit" ${state.cfg.expandedMode === 'auto_fit' ? 'selected' : ''}>智慧縮放（保留在上方）</option>
                            <option value="keep" ${state.cfg.expandedMode === 'keep' ? 'selected' : ''}>維持原尺寸</option>
                            <option value="hide" ${state.cfg.expandedMode === 'hide' ? 'selected' : ''}>展開時暫時隱藏</option>
                        </select>
                    </div>
                </div>
                <div class="fsw-btn-row" style="margin-bottom:10px;">
                    <button type="button" class="fsw-btn fsw-btn-sm" data-test-scen="happy">✨ 試播：配息達標</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" data-test-scen="alert">💧 試播：震盪提醒</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" data-test-scen="night">🌙 試播：夜盤待機</button>
                    <button type="button" class="fsw-btn fsw-btn-sm" id="fswTestTapBtn">💕 試播：點擊摸頭互動</button>
                </div>
                <div class="fsw-btn-row">
                    <label class="fsw-switch-label"><input type="checkbox" id="fswTapToggle" ${state.cfg.tapInteract ? 'checked' : ''}><span>允許點擊立繪觸發互動反應</span></label>
                    <label class="fsw-switch-label"><input type="checkbox" id="fswHideMobileToggle" ${state.cfg.hideOnMobile ? 'checked' : ''}><span>手機窄螢幕自動隱藏</span></label>
                </div>
            </div>
        `;

        panel.querySelector('#fswTrigHappy').value = state.cfg.autoTriggers.happyOutfitId || '';
        panel.querySelector('#fswTrigAlert').value = state.cfg.autoTriggers.alertOutfitId || '';
        panel.querySelector('#fswTrigNight').value = state.cfg.autoTriggers.nightOutfitId || '';

        panel.querySelectorAll('[data-aura-pick]').forEach((b) => {
            b.addEventListener('click', () => { state.cfg.aura = b.dataset.auraPick; saveCfg(); renderStageAll(); renderModalPanel(); });
        });
        panel.querySelectorAll('[data-sticker-pick]').forEach((b) => {
            b.addEventListener('click', () => { state.cfg.sticker = b.dataset.stickerPick; saveCfg(); renderStageAll(); renderModalPanel(); });
        });
        panel.querySelectorAll('[data-test-scen]').forEach((b) => {
            b.addEventListener('click', () => triggerScenario(b.dataset.testScen));
        });
        panel.querySelector('#fswTestTapBtn').addEventListener('click', triggerTapReaction);
        panel.querySelector('#fswAutoTrigToggle').addEventListener('change', (e) => { state.cfg.autoTriggers.enabled = !!e.target.checked; saveCfg(); });
        panel.querySelector('#fswTrigHappy').addEventListener('change', (e) => { state.cfg.autoTriggers.happyOutfitId = e.target.value; saveCfg(); });
        panel.querySelector('#fswTrigAlert').addEventListener('change', (e) => { state.cfg.autoTriggers.alertOutfitId = e.target.value; saveCfg(); });
        panel.querySelector('#fswTrigNight').addEventListener('change', (e) => { state.cfg.autoTriggers.nightOutfitId = e.target.value; saveCfg(); });
        panel.querySelector('#fswExpandedMode').addEventListener('change', (e) => { state.cfg.expandedMode = e.target.value; saveCfg(); state.lastTransformKey = ''; });
        panel.querySelector('#fswTapToggle').addEventListener('change', (e) => { state.cfg.tapInteract = !!e.target.checked; saveCfg(); renderStageAll(); });
        panel.querySelector('#fswHideMobileToggle').addEventListener('change', (e) => { state.cfg.hideOnMobile = !!e.target.checked; saveCfg(); state.lastTransformKey = ''; });
    }

    function renderTabLive2D(panel) {
        const hasAdapter = !!state.customRenderers.live2d;
        panel.innerHTML = `
            <div class="fsw-card">
                <div class="fsw-section-title">
                    <span>🔮 路線 C：Live2D / Spine 2D 骨骼渲染插槽</span>
                    <span class="fsw-badge" style="background:${hasAdapter ? '#10b981' : '#64748b'};">${hasAdapter ? '已掛載外掛' : '待擴充預留'}</span>
                </div>
                <p class="fsw-hint" style="margin:0 0 10px;">
                    本衣櫃外掛已在底層預留標準渲染器介面 <code>window.FlowSystemWardrobe.registerRenderer('live2d', adapter)</code>。
                    未來若你取得或委外製作完成芙莉蓮的 Live2D (<code>.moc3</code>) 或 Spine (<code>.skel</code>) 模型檔，
                    只需掛載對應 WebGL 轉接外掛，即可直接沿用現有的便利貼定位、光環特效、頭側貼紙、情境觸發與 Google Drive 雲端同步，完全不需要重寫衣櫃介面。
                </p>
                <div class="fsw-hint">
                    目前建議先使用 <strong>「🎬 動態套裝 (路線 A)」</strong> 搭配 <strong>「🧸 紙娃娃混搭 (路線 B)」</strong> 立即體驗半身／全身動態與自由換裝。
                </div>
            </div>
        `;
    }

    function openModal() {
        ensureModalDOM();
        state.dom.modal.classList.add('is-open');
        state.activeTab = state.cfg.mode === 'doll' ? 'doll' : state.cfg.mode === 'live2d' ? 'live2d' : 'video';
        renderModalPanel();
        renderStageAll();
    }

    function closeModal() {
        if (state.dom.modal) state.dom.modal.classList.remove('is-open');
        state.dom.previewCanvas = null;
    }

    // ==================== 注入快捷列按鈕 ====================
    function injectEdgeDockWardrobeButton() {
        const grid = document.querySelector('#edgeDockPanel .edge-dock-btn-grid');
        if (!grid || document.getElementById('edgeDockWardrobeBtn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'edgeDockWardrobeBtn';
        btn.className = 'edge-dock-btn';
        btn.title = '開啟立繪專屬衣櫃（動態套裝＋紙娃娃混搭）';
        btn.innerHTML = '<i class="fa-solid fa-shirt"></i> 立繪衣櫃';
        btn.addEventListener('click', () => {
            if (typeof window.closeEdgeDockPanel === 'function') window.closeEdgeDockPanel();
            openModal();
        });
        const themeBtn = grid.querySelector('[onclick*="openThemeModal"]');
        if (themeBtn) themeBtn.insertAdjacentElement('afterend', btn);
        else grid.appendChild(btn);
    }

    // ==================== 初始化與公開 API ====================
    async function init() {
        try { await openDB(); } catch (e) { console.warn('[Wardrobe] IDB init:', e); }
        evaluateAutoTriggersOnBoot();
        injectEdgeDockWardrobeButton();
        // 若 avatar-live.js 晚一點注入 #edgeDockStandeeBtn，補觀察一次
        setTimeout(injectEdgeDockWardrobeButton, 600);
        await renderStageAll();

        window.FlowSystemWardrobe = {
            version: '1.0.0',
            openModal,
            closeModal,
            setMode: (mode) => {
                if (['video', 'doll', 'live2d'].includes(mode)) {
                    state.cfg.mode = mode;
                    saveCfg();
                    renderStageAll();
                }
            },
            switchOutfit: (outfitId) => {
                if (state.cfg.outfits.some((o) => o.id === outfitId)) {
                    state.cfg.mode = 'video';
                    state.cfg.activeOutfitId = outfitId;
                    saveCfg();
                    renderStageAll();
                }
            },
            setAura: (auraId) => { state.cfg.aura = auraId; saveCfg(); renderStageAll(); },
            setSticker: (stickerId) => { state.cfg.sticker = stickerId; saveCfg(); renderStageAll(); },
            triggerScenario,
            triggerTapReaction,
            exportWardrobeSyncBundle,
            importWardrobeSyncBundle,
            registerRenderer: (type, adapter) => {
                state.customRenderers[type] = adapter;
                if (state.cfg.mode === type) renderStageAll();
            }
        };
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 140);
    }
})();