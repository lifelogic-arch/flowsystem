/* ============================================================================
   FlowSystem 3D Pop-Out Animated Avatar Plugin (avatar-live.js v3.0)
   Clean 2-column profile split + Enlarged Pastel Medallion + 3D Pop-Out GIF
   With 4-corner BFS flood-fill white-background removal for animated GIFs
   ============================================================================ */
(function () {
    'use strict';

    const CFG_KEY = 'flowsystem_avatar_popout_cfg_v2';
    const IDB_NAME = 'FlowSystemAvatarLiveDB';
    const IDB_STORE = 'media_slots';
    const SLOT_KEY = 'main_avatar';
    const MAX_FILE_BYTES = 15 * 1024 * 1024;
    const WARN_FILE_BYTES = 6 * 1024 * 1024;

    const BACKDROP_PRESETS = [
        {
            key: 'warm_apricot',
            label: '柔霧暖杏',
            dot: '#f0d5c4',
            css: 'radial-gradient(circle at 32% 28%, #fff4ec 0%, #f4dfd2 68%, #e8cbb9 100%)'
        },
        {
            key: 'misty_blush',
            label: '柔霧櫻粉',
            dot: '#f1cfd6',
            css: 'radial-gradient(circle at 32% 28%, #fff3f5 0%, #f5dce0 68%, #e9c2ca 100%)'
        },
        {
            key: 'misty_sage',
            label: '晨霧鼠尾草',
            dot: '#cde0d4',
            css: 'radial-gradient(circle at 32% 28%, #f2f7f4 0%, #dbe8e0 68%, #c3d8cb 100%)'
        },
        {
            key: 'misty_blue',
            label: '柔霧晴藍',
            dot: '#cbdced',
            css: 'radial-gradient(circle at 32% 28%, #f1f6fc 0%, #d8e5f3 68%, #c0d4ea 100%)'
        },
        {
            key: 'warm_champagne',
            label: '暖沙香檳',
            dot: '#e6d7b9',
            css: 'radial-gradient(circle at 32% 28%, #fbf6ea 0%, #eee2c9 68%, #dfd0b0 100%)'
        }
    ];

    const DEFAULT_CFG = {
        popoutEnabled: true,
        showMedallion: true,
        bottomFade: true,
        autoRemoveWhite: true,
        whiteThreshold: 234, // 200..252 (higher = stricter white removal)
        backdropKey: 'warm_apricot',
        avatarSize: 110, // desktop px (84..128)
        scale: 1.18,     // 0.85..2.40
        offsetX: 0,      // -40..40 px
        offsetY: -8      // -70..30 px (negative = pop higher out of top rim)
    };

    const state = {
        cfg: loadCfg(),
        media: null, // { dataUrl, mime, name, size }
        decodedFrames: null, // [{ canvas, delayMs }] when GIF white-keyed via ImageDecoder
        decodedKey: '',
        frameIdx: 0,
        animTimer: null,
        videoEl: null,
        videoWorkCanvas: null,
        videoRafId: null,
        lastVideoDrawTs: 0,
        headerVisible: true,
        dom: {
            mainCanvas: null,
            previewCanvas: null,
            modal: null
        }
    };

    function loadCfg() {
        try {
            const raw = localStorage.getItem(CFG_KEY);
            return raw ? { ...DEFAULT_CFG, ...JSON.parse(raw) } : { ...DEFAULT_CFG };
        } catch (e) {
            return { ...DEFAULT_CFG };
        }
    }

    function saveCfg() {
        try {
            localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg));
        } catch (e) {}
    }

    function getBackdropCss(key) {
        const found = BACKDROP_PRESETS.find((b) => b.key === key) || BACKDROP_PRESETS[0];
        return found.css;
    }

    // ------------------------------------------------------------------------
    // 1. IndexedDB Persistence (Never bloats localStorage)
    // ------------------------------------------------------------------------
    function openMediaDB() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error('IndexedDB unavailable'));
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = (ev) => {
                const db = ev.target.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: 'slot' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async function loadSavedMedia() {
        try {
            const db = await openMediaDB();
            return await new Promise((resolve) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const store = tx.objectStore(IDB_STORE);
                const req = store.get(SLOT_KEY);
                req.onsuccess = () => {
                    if (req.result && req.result.dataUrl) {
                        state.media = req.result;
                        return resolve();
                    }
                    // Migrate from v1 'normal' slot if user already uploaded one
                    const legacyReq = store.get('normal');
                    legacyReq.onsuccess = () => {
                        if (legacyReq.result && legacyReq.result.dataUrl) {
                            state.media = legacyReq.result;
                        }
                        resolve();
                    };
                    legacyReq.onerror = () => resolve();
                };
                req.onerror = () => resolve();
            });
        } catch (e) {
            return;
        }
    }

    async function saveMedia(payload) {
        const db = await openMediaDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            const store = tx.objectStore(IDB_STORE);
            if (payload) {
                store.put({ slot: SLOT_KEY, ...payload });
            } else {
                store.delete(SLOT_KEY);
                store.delete('normal');
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    // ------------------------------------------------------------------------
    // 2. Inject Reusable SVG Pop-Out Arch ClipPath (Bottom Semicircle + Open Top)
    // ------------------------------------------------------------------------
    function ensureClipPathSvg() {
        if (document.getElementById('avlPopoutClipSvg')) return;
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('id', 'avlPopoutClipSvg');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.position = 'absolute';
        svg.style.pointerEvents = 'none';

        const defs = document.createElementNS(svgNS, 'defs');
        const cp = document.createElementNS(svgNS, 'clipPath');
        cp.setAttribute('id', 'avlPopoutArchClip');
        cp.setAttribute('clipPathUnits', 'objectBoundingBox');

        // Matches .avl-popout-stage (132% width, 136% height, left -16%, bottom 0):
        // Top 0..0.63235 is 100% open; bottom 0.63235..1.0 clips precisely to inner medallion circle
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', 'M 0,0 L 1,0 L 1,0.772727 L 0.727273,0.772727 A 0.227273,0.227273 0 0,1 0.272727,0.772727 L 0,0.772727 Z');

        cp.appendChild(path);
        defs.appendChild(cp);
        svg.appendChild(defs);
        document.body.appendChild(svg);
    }

    // ------------------------------------------------------------------------
    // 3. Smart 4-Corner BFS Flood-Fill White Background Remover
    //    Removes ONLY connected outer white pixels -> preserves white shirts/eyes!
    // ------------------------------------------------------------------------
    function removeOuterWhitePixels(imageData, threshold) {
        const w = imageData.width;
        const h = imageData.height;
        const d = imageData.data;

        // 1. Auto-detect Chroma-Key Green background from corners (removes 100% of hair-strand gaps!)
        const corners = [0, (w - 1) * 4, ((h - 1) * w) * 4, (h * w - 1) * 4];
        let greenHits = 0;
        for (let i = 0; i < corners.length; i++) {
            const o = corners[i];
            if (d[o + 3] > 20 && d[o + 1] >= 150 && d[o + 1] - Math.max(d[o], d[o + 2]) >= 45) {
                greenHits++;
            }
        }

        if (greenHits >= 2) {
            // Smoothstep anti-aliased chroma-key green removal + spill suppression
            const highCut = Math.max(24, Math.round((255 - threshold) * 1.7));
            const lowCut = Math.max(8, Math.round(highCut * 0.36));
            const span = Math.max(1, highCut - lowCut);
            for (let idx = 0; idx < w * h; idx++) {
                const o = idx * 4;
                if (d[o + 3] < 10) continue;
                const r = d[o], g = d[o + 1], b = d[o + 2];
                const rbMax = r > b ? r : b;
                const gDom = g - rbMax;
                if (g >= 92 && gDom >= highCut) {
                    d[o + 3] = 0;
                } else if (g >= 76 && gDom > lowCut) {
                    const t = Math.max(0, Math.min(1, (highCut - gDom) / span));
                    const smooth = t * t * (3 - 2 * t);
                    d[o + 3] = Math.round(d[o + 3] * smooth);
                    // Suppress green reflection spill along delicate anime hair edges
                    const neutralG = Math.round((r + b) * 0.52 + 6);
                    d[o + 1] = Math.min(g, Math.max(rbMax, neutralG));
                }
            }
            // Fast 1px edge alpha smoothing to eliminate stair-stepping on scaled GIFs/MP4s
            const alphaCopy = new Uint8Array(w * h);
            for (let i = 0; i < w * h; i++) alphaCopy[i] = d[i * 4 + 3];
            for (let y = 1; y < h - 1; y++) {
                const row = y * w;
                for (let x = 1; x < w - 1; x++) {
                    const idx = row + x;
                    const a = alphaCopy[idx];
                    if (a > 0 && a < 250) {
                        const avg = (
                            alphaCopy[idx - 1] + alphaCopy[idx + 1] +
                            alphaCopy[idx - w] + alphaCopy[idx + w] + a * 2
                        ) / 6;
                        d[idx * 4 + 3] = Math.round(avg);
                    }
                }
            }
            return;
        }

        // 2. White-background mode: 4-corner BFS flood-fill + enclosed hair-gap pure-white cleanup
        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        let qHead = 0, qTail = 0;

        const isBgWhite = (idx) => {
            const o = idx * 4;
            if (d[o + 3] < 20) return true;
            const r = d[o], g = d[o + 1], b = d[o + 2];
            const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
            const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
            return minC >= threshold && (maxC - minC) <= 24;
        };

        const enqueueIfWhite = (x, y) => {
            const idx = y * w + x;
            if (visited[idx]) return;
            if (isBgWhite(idx)) {
                visited[idx] = 1;
                queue[qTail++] = idx;
            }
        };

        for (let x = 0; x < w; x++) {
            enqueueIfWhite(x, 0);
            enqueueIfWhite(x, h - 1);
        }
        for (let y = 1; y < h - 1; y++) {
            enqueueIfWhite(0, y);
            enqueueIfWhite(w - 1, y);
        }

        while (qHead < qTail) {
            const idx = queue[qHead++];
            d[idx * 4 + 3] = 0;
            const x = idx % w;
            const y = (idx - x) / w;
            if (x > 0) enqueueIfWhite(x - 1, y);
            if (x < w - 1) enqueueIfWhite(x + 1, y);
            if (y > 0) enqueueIfWhite(x, y - 1);
            if (y < h - 1) enqueueIfWhite(x, y + 1);
        }

        // Secondary pass: clear enclosed pure-white hair gaps outside central face/chest core
        const pureWhiteMin = Math.min(252, threshold + 8);
        for (let y = 2; y < h - 2; y++) {
            const ry = y / h;
            for (let x = 2; x < w - 2; x++) {
                const idx = y * w + x;
                if (visited[idx]) continue;
                const rx = x / w;
                // Protect central eyes/face & center shirt area
                const inFaceProtect = rx > 0.36 && rx < 0.64 && ry > 0.22 && ry < 0.54;
                if (inFaceProtect) continue;
                const o = idx * 4;
                const r = d[o], g = d[o + 1], b = d[o + 2];
                const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
                const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
                if (minC >= pureWhiteMin && (maxC - minC) <= 10) {
                    visited[idx] = 1;
                    d[o + 3] = 0;
                }
            }
        }

        // Soft 1px edge anti-aliasing feather against remaining near-white fringe
        const featherMin = Math.max(185, threshold - 26);
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const idx = y * w + x;
                if (visited[idx]) continue;
                if (visited[idx - 1] || visited[idx + 1] || visited[idx - w] || visited[idx + w]) {
                    const o = idx * 4;
                    const r = d[o], g = d[o + 1], b = d[o + 2];
                    const lum = (r + g + b) / 3;
                    if (lum >= featherMin) {
                        const alphaRatio = Math.max(0, Math.min(1, (255 - lum) / Math.max(1, 255 - featherMin)));
                        d[o + 3] = Math.round(d[o + 3] * alphaRatio);
                    }
                }
            }
        }
    }

    async function dataUrlToArrayBuffer(dataUrl) {
        const res = await fetch(dataUrl);
        return await res.arrayBuffer();
    }

    async function decodeAnimatedFramesIfNeeded(media, threshold) {
        if (!media || !media.dataUrl || !state.cfg.autoRemoveWhite) {
            state.decodedFrames = null;
            state.decodedKey = '';
            return null;
        }
        const mime = (media.mime || '').toLowerCase();
        const key = `${media.size || media.dataUrl.length}_${threshold}_${mime}`;
        if (state.decodedKey === key && state.decodedFrames) {
            return state.decodedFrames;
        }

        // Path A: Native ImageDecoder for animated GIF / WebP
        if (typeof window.ImageDecoder === 'function' && (mime.includes('gif') || mime.includes('webp') || media.dataUrl.startsWith('data:image/gif'))) {
            try {
                const type = mime.includes('webp') ? 'image/webp' : 'image/gif';
                const supported = await window.ImageDecoder.isTypeSupported(type);
                if (supported) {
                    const buf = await dataUrlToArrayBuffer(media.dataUrl);
                    const decoder = new window.ImageDecoder({ data: buf, type });
                    await decoder.tracks.ready;
                    const track = decoder.tracks.selectedTrack;
                    const frameCount = Math.min(track ? track.frameCount : 1, 90);
                    const frames = [];

                    for (let i = 0; i < frameCount; i++) {
                        const { image } = await decoder.decode({ frameIndex: i });
                        const maxDim = 640;
                        const scale = Math.min(1, maxDim / Math.max(image.displayWidth, image.displayHeight));
                        const cw = Math.max(1, Math.round(image.displayWidth * scale));
                        const ch = Math.max(1, Math.round(image.displayHeight * scale));
                        const c = document.createElement('canvas');
                        c.width = cw;
                        c.height = ch;
                        const ctx = c.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(image, 0, 0, cw, ch);
                        const imgData = ctx.getImageData(0, 0, cw, ch);
                        removeOuterWhitePixels(imgData, threshold);
                        ctx.putImageData(imgData, 0, 0);
                        const delayMs = Math.max(35, Math.min(400, Math.round((image.duration || 80000) / 1000)));
                        image.close();
                        frames.push({ canvas: c, delayMs });
                    }
                    decoder.close();
                    if (frames.length > 0) {
                        state.decodedFrames = frames;
                        state.decodedKey = key;
                        return frames;
                    }
                }
            } catch (err) {
                console.warn('[avatar-live] ImageDecoder fallback:', err);
            }
        }

        // Path B: Static image (PNG / JPEG) single-frame flood-fill
        if (!mime.includes('gif') && !mime.includes('video')) {
            try {
                const img = await new Promise((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = reject;
                    el.src = media.dataUrl;
                });
                const maxDim = 640;
                const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                const cw = Math.max(1, Math.round((img.naturalWidth || 200) * scale));
                const ch = Math.max(1, Math.round((img.naturalHeight || 200) * scale));
                const c = document.createElement('canvas');
                c.width = cw;
                c.height = ch;
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, cw, ch);
                const imgData = ctx.getImageData(0, 0, cw, ch);
                removeOuterWhitePixels(imgData, threshold);
                ctx.putImageData(imgData, 0, 0);
                state.decodedFrames = [{ canvas: c, delayMs: 1000 }];
                state.decodedKey = key;
                return state.decodedFrames;
            } catch (err) {}
        }

        state.decodedFrames = null;
        state.decodedKey = '';
        return null;
    }

    function isVideoMedia(media) {
        return !!(media && media.dataUrl && ((media.mime || '').startsWith('video/') || media.dataUrl.startsWith('data:video/')));
    }

    function stopCanvasPlayback() {
        if (state.animTimer) {
            clearTimeout(state.animTimer);
            state.animTimer = null;
        }
        if (state.videoRafId) {
            cancelAnimationFrame(state.videoRafId);
            state.videoRafId = null;
        }
        if (state.videoEl) {
            try { state.videoEl.pause(); } catch (e) {}
            state.videoEl.src = '';
            state.videoEl = null;
        }
    }

    function startVideoChromaLoop(media) {
        stopCanvasPlayback();
        if (!isVideoMedia(media)) return;

        const vid = document.createElement('video');
        vid.src = media.dataUrl;
        vid.autoplay = true;
        vid.loop = true;
        vid.muted = true;
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.setAttribute('muted', '');
        state.videoEl = vid;

        const work = document.createElement('canvas');
        state.videoWorkCanvas = work;
        const workCtx = work.getContext('2d', { willReadFrequently: true });

        const tick = (ts) => {
            if (state.videoEl !== vid) return;
            state.videoRafId = requestAnimationFrame(tick);
            const modalOpen = !!(state.dom.modal && state.dom.modal.classList.contains('is-open'));
            if (document.hidden || (!state.headerVisible && !modalOpen) || vid.readyState < 2 || !vid.videoWidth) return;
            if (ts - state.lastVideoDrawTs < 32) return; // Smooth ~30fps cap
            state.lastVideoDrawTs = ts;

            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
            const cw = Math.max(1, Math.round(vid.videoWidth * scale));
            const ch = Math.max(1, Math.round(vid.videoHeight * scale));
            if (work.width !== cw || work.height !== ch) {
                work.width = cw;
                work.height = ch;
            }
            workCtx.imageSmoothingEnabled = true;
            workCtx.imageSmoothingQuality = 'high';
            workCtx.drawImage(vid, 0, 0, cw, ch);
            const imgData = workCtx.getImageData(0, 0, cw, ch);
            removeOuterWhitePixels(imgData, state.cfg.whiteThreshold);
            workCtx.putImageData(imgData, 0, 0);

            [state.dom.mainCanvas, state.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== cw || target.height !== ch) {
                    target.width = cw;
                    target.height = ch;
                }
                const ctx = target.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.clearRect(0, 0, cw, ch);
                ctx.drawImage(work, 0, 0);
            });
        };

        vid.play().catch(() => {});
        state.videoRafId = requestAnimationFrame(tick);
    }

    function startCanvasPlayback() {
        stopCanvasPlayback();
        const frames = state.decodedFrames;
        if (!frames || frames.length === 0) return;

        const drawFrame = () => {
            const modalOpen = !!(state.dom.modal && state.dom.modal.classList.contains('is-open'));
            if (document.hidden || (!state.headerVisible && !modalOpen)) {
                state.animTimer = setTimeout(drawFrame, 300);
                return;
            }
            const f = frames[state.frameIdx % frames.length];
            [state.dom.mainCanvas, state.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== f.canvas.width || target.height !== f.canvas.height) {
                    target.width = f.canvas.width;
                    target.height = f.canvas.height;
                }
                const ctx = target.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.clearRect(0, 0, target.width, target.height);
                ctx.drawImage(f.canvas, 0, 0);
            });

            if (frames.length > 1) {
                state.frameIdx = (state.frameIdx + 1) % frames.length;
                state.animTimer = setTimeout(drawFrame, f.delayMs || 80);
            }
        };
        drawFrame();
    }

    // ------------------------------------------------------------------------
    // 4. Clean 2-Column Split Layout for .profile-bar
    // ------------------------------------------------------------------------
    function applyProfileSplitLayout() {
        const bar = document.querySelector('.profile-bar');
        const avatarCircle = document.getElementById('profileAvatarCircle');
        const barMain = bar ? bar.querySelector('.profile-bar-main') : null;
        const mottoBar = document.getElementById('profileMottoBar');
        const bioDrawer = document.getElementById('profileBioDrawer');
        if (!bar || !avatarCircle || !barMain) return;

        if (!bar.classList.contains('avl-split-layout')) {
            const leftCol = document.createElement('div');
            leftCol.className = 'avl-avatar-col';
            leftCol.appendChild(avatarCircle);

            const rightCol = document.createElement('div');
            rightCol.className = 'avl-right-col';
            rightCol.appendChild(barMain);
            if (mottoBar) rightCol.appendChild(mottoBar);
            if (bioDrawer) rightCol.appendChild(bioDrawer);

            bar.innerHTML = '';
            bar.appendChild(leftCol);
            bar.appendChild(rightCol);
            bar.classList.add('avl-split-layout');
        }

        // Inject one tidy button inside .profile-btn-group
        const btnGroup = bar.querySelector('.profile-btn-group');
        if (btnGroup && !document.getElementById('btnAvatarLiveStudio')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'btnAvatarLiveStudio';
            btn.className = 'btn-profile-action btn-avl-studio';
            btn.title = '統一設定靜態／動態頭像、身分代表色與 15 種圓環外框';
            btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> 頭像設定';
            btn.addEventListener('click', openStudioModal);
            const secBtn = document.getElementById('btnSecurityProfile');
            if (secBtn && secBtn.parentNode === btnGroup) {
                secBtn.insertAdjacentElement('afterend', btn);
            } else {
                btnGroup.appendChild(btn);
            }
        }
    }

    // ------------------------------------------------------------------------
    // 5. Render Enlarged Pastel Medallion + 3D Pop-Out Media
    // ------------------------------------------------------------------------
    function applyCssVars(el) {
        if (!el) return;
        const sz = Math.max(82, Math.min(136, parseInt(state.cfg.avatarSize, 10) || 110));
        const mobileSz = Math.round(sz * 0.78);
        el.style.setProperty('--avl-avatar-size', `${sz}px`);
        el.style.setProperty('--avl-avatar-size-mobile', `${mobileSz}px`);
        el.style.setProperty('--avl-backdrop', getBackdropCss(state.cfg.backdropKey));
        el.style.setProperty('--avl-scale', String(state.cfg.scale || 1.08));
        el.style.setProperty('--avl-ox', `${state.cfg.offsetX || 0}px`);
        el.style.setProperty('--avl-oy', `${state.cfg.offsetY || -4}px`);
    }

    function getFallbackProfileImgSrc() {
        const img = document.querySelector('#profileAvatarCircle .avatar-inner-clip img');
        return img && img.src ? img.src : null;
    }

    function mountPopoutStage(containerEl, isPreview = false) {
        const oldStage = containerEl.querySelector('.avl-popout-stage');
        if (oldStage) oldStage.remove();

        const media = state.media;
        const fallbackSrc = !media ? getFallbackProfileImgSrc() : null;
        const hasAnyMedia = !!(media && media.dataUrl) || !!fallbackSrc;

        if (!isPreview) {
            containerEl.classList.add('avl-enlarged');
        }
        containerEl.classList.toggle('avl-popout-on', !!(state.cfg.popoutEnabled && hasAnyMedia));
        containerEl.classList.toggle('avl-no-medallion', !!(state.cfg.popoutEnabled && hasAnyMedia && state.cfg.showMedallion === false));
        applyCssVars(containerEl);

        if (!hasAnyMedia) {
            if (isPreview) state.dom.previewCanvas = null;
            else state.dom.mainCanvas = null;
            return;
        }

        // If Pop-Out is OFF, still show uploaded GIF inside the circle cleanly
        if (!state.cfg.popoutEnabled && !isPreview) {
            const clip = containerEl.querySelector('.avatar-inner-clip');
            if (clip && media && media.dataUrl) {
                const overlay = clip.querySelector('.avatar-hover-overlay');
                const old = clip.querySelector('img, video');
                if (!old || old.src !== media.dataUrl) {
                    if (old) old.remove();
                    const span = clip.querySelector('span');
                    if (span) span.remove();
                    const img = document.createElement('img');
                    img.src = media.dataUrl;
                    img.alt = '動態頭像';
                    clip.insertBefore(img, overlay || null);
                }
            }
            state.dom.mainCanvas = null;
            return;
        }

        const stage = document.createElement('div');
        stage.className = 'avl-popout-stage';

        if ((media && state.decodedFrames && state.decodedFrames.length > 0) || (isVideoMedia(media) && state.cfg.autoRemoveWhite)) {
            const canvas = document.createElement('canvas');
            canvas.className = 'avl-popout-media' + (state.cfg.bottomFade !== false ? ' avl-bottom-fade' : '');
            stage.appendChild(canvas);
            if (isPreview) state.dom.previewCanvas = canvas;
            else state.dom.mainCanvas = canvas;
        } else if (isVideoMedia(media)) {
            const vid = document.createElement('video');
            vid.className = 'avl-popout-media' + (state.cfg.bottomFade !== false ? ' avl-bottom-fade' : '');
            vid.src = media.dataUrl;
            vid.autoplay = true;
            vid.loop = true;
            vid.muted = true;
            vid.playsInline = true;
            stage.appendChild(vid);
            if (isPreview) state.dom.previewCanvas = null;
            else state.dom.mainCanvas = null;
        } else {
            const img = document.createElement('img');
            img.className = 'avl-popout-media' + (state.cfg.bottomFade !== false ? ' avl-bottom-fade' : '') + (media && state.cfg.autoRemoveWhite ? ' avl-blend-multiply' : '');
            img.src = media ? media.dataUrl : fallbackSrc;
            img.alt = '立體動態頭像';
            stage.appendChild(img);
            if (isPreview) state.dom.previewCanvas = null;
            else state.dom.mainCanvas = null;
        }

        containerEl.appendChild(stage);
    }

    function syncMiniNavbarAvatar() {
        const mini = document.getElementById('gmbAvatarCircle');
        if (!mini || !state.media || !state.media.dataUrl) return;
        mini.classList.add('avl-live-mini');
        const clip = mini.querySelector('.avatar-inner-clip');
        if (!clip) return;
        const existing = clip.querySelector('img');
        if (!existing || existing.src !== state.media.dataUrl) {
            clip.innerHTML = '';
            const img = document.createElement('img');
            img.src = state.media.dataUrl;
            img.alt = '動態頭像';
            clip.appendChild(img);
        }
    }

    async function renderAll() {
        ensureClipPathSvg();
        applyProfileSplitLayout();
        await decodeAnimatedFramesIfNeeded(state.media, state.cfg.whiteThreshold);

        const mainCircle = document.getElementById('profileAvatarCircle');
        if (mainCircle) mountPopoutStage(mainCircle, false);

        if (state.dom.modal && state.dom.modal.classList.contains('is-open')) {
            const prevMed = state.dom.modal.querySelector('#avlPreviewMedallion');
            if (prevMed) {
                const bridge = window.FlowSystemProfileAvatarBridge;
                if (bridge && typeof bridge.renderPreview === 'function') {
                    bridge.renderPreview(prevMed);
                }
                mountPopoutStage(prevMed, true);
            }
        }

        syncMiniNavbarAvatar();
        if (isVideoMedia(state.media) && state.cfg.autoRemoveWhite && state.cfg.popoutEnabled) {
            startVideoChromaLoop(state.media);
        } else if (state.decodedFrames && state.decodedFrames.length > 0) {
            startCanvasPlayback();
        } else {
            stopCanvasPlayback();
        }
    }

    // ------------------------------------------------------------------------
    // 6. Clean Settings Modal (Upload GIF + Backdrop + Pop-Out Sliders)
    // ------------------------------------------------------------------------
    function ensureModalDOM() {
        if (state.dom.modal) return;
        const backdrop = document.createElement('div');
        backdrop.className = 'avl-modal-backdrop';
        backdrop.id = 'avlStudioBackdrop';

        const swatchHtml = BACKDROP_PRESETS.map((p) => `
            <button type="button" class="avl-swatch-btn" data-backdrop="${p.key}">
                <span class="avl-swatch-dot" style="background:${p.dot};"></span>${p.label}
            </button>
        `).join('');

        backdrop.innerHTML = `
            <div class="avl-modal-card avl-unified-card" role="dialog" aria-label="頭像與外觀整合設定">
                <div class="avl-modal-head">
                    <div class="avl-modal-title">✨ 頭像與外觀設定（立繪 × 圓環 × 代表色）</div>
                    <button type="button" class="avl-modal-close" id="avlCloseBtn" aria-label="關閉">&times;</button>
                </div>

                <div class="avl-preview-stage">
                    <div class="avl-preview-medallion" id="avlPreviewMedallion"></div>
                    <div class="avl-preview-actions">
                        <label class="avl-btn is-primary">
                            <i class="fa-solid fa-upload"></i> 上傳頭像（MP4 / GIF / 圖片）
                            <input type="file" id="avlFileInput" accept="image/gif,image/webp,image/png,image/jpeg,video/mp4,video/webm" style="display:none;">
                        </label>
                        <button type="button" class="avl-btn is-danger" id="avlClearBtn">還原預設文字頭像</button>
                    </div>
                </div>

                <div class="avl-section-label" id="avlAccentSectionLabel">🎨 身分代表色（頭像外框、引言飾條與第二層卡片連動色）</div>
                <div class="color-swatch-group avl-accent-row" id="avlAccentSwatchGroup"></div>

                <div class="avl-section-label" id="avlFrameSectionLabel">🖼️ 頭像外框與圓環樣式（幾何相框、動態光環與台灣節慶）</div>
                <div class="avatar-frame-picker-grid avl-frame-grid" id="avlFramePickerGrid"></div>

                <div class="avl-section-label">🌫️ 圓框柔霧底色（避免純白突兀）</div>
                <div class="avl-swatch-row" id="avlSwatchRow">${swatchHtml}</div>

                <div class="avl-toggle-list">
                    <label class="avl-toggle-row">
                        <span>啟用自由立繪模式（不裁切人物輪廓、零切線）</span>
                        <input type="checkbox" id="avlPopoutChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>顯示背後柔霧圓盤與外框（關閉即為純立繪無框懸浮）</span>
                        <input type="checkbox" id="avlMedallionChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>底部腰線柔和羽化淡出（自然融入卡片）</span>
                        <input type="checkbox" id="avlBottomFadeChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>自動去背（支援綠幕零白洞＋純白底去髮絲縫隙）</span>
                        <input type="checkbox" id="avlRemoveWhiteChk">
                    </label>
                </div>

                <div class="avl-sliders-box">
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>圓框尺寸</span><span id="avlValSize">110px</span></span>
                        <input type="range" id="avlRangeSize" min="84" max="136" step="2">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>角色縮放（超大破框）</span><span id="avlValScale">118%</span></span>
                        <input type="range" id="avlRangeScale" min="0.85" max="2.40" step="0.02">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>上下破框位移</span><span id="avlValY">-8px</span></span>
                        <input type="range" id="avlRangeY" min="-70" max="30" step="1">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>左右重心微調</span><span id="avlValX">0px</span></span>
                        <input type="range" id="avlRangeX" min="-40" max="40" step="1">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>去白靈敏度</span><span id="avlValThresh">234</span></span>
                        <input type="range" id="avlRangeThresh" min="200" max="250" step="2">
                    </label>
                    <div class="avl-slider-item" style="justify-content:flex-end;">
                        <button type="button" class="avl-btn" id="avlResetPosBtn" style="justify-content:center;">↺ 重設縮放與位移</button>
                    </div>
                </div>

                <div class="avl-hint" style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                    <span style="flex:1; min-width:220px;">提示：身分代表色、15 種圓環外框與靜態縮圖皆會隨加密備份檔儲存；動態 MP4／GIF 則儲存在本機 IndexedDB，切換即即時生效。</span>
                    <button type="button" class="avl-btn" id="avlJumpProfileTextBtn" style="white-space:nowrap;">編輯姓名與自述 ➔</button>
                </div>
            </div>
        `;

        document.body.appendChild(backdrop);
        state.dom.modal = backdrop;

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeStudioModal();
        });
        backdrop.querySelector('#avlCloseBtn').addEventListener('click', closeStudioModal);

        backdrop.querySelector('#avlFileInput').addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (file.size > MAX_FILE_BYTES) {
                alert('檔案超過 15MB 上限，請壓縮後再上傳以維持最佳流暢度。');
                return;
            }
            if (file.size > WARN_FILE_BYTES) {
                alert('提醒：此檔案超過 6MB，建議控制在 5MB 內在手機與平板上最流暢。');
            }
            const reader = new FileReader();
            reader.onload = async () => {
                state.media = {
                    dataUrl: reader.result,
                    mime: file.type || 'image/gif',
                    name: file.name || 'avatar.gif',
                    size: file.size || 0
                };
                state.decodedKey = '';
                await saveMedia(state.media);
                // If static image (JPG/PNG/WebP), also sync 256x256 thumbnail into profile backup
                const bridge = window.FlowSystemProfileAvatarBridge;
                if (bridge && /^image\/(jpeg|png|webp)$/i.test(file.type || '')) {
                    try {
                        const thumb = await bridge.compressStaticFile(file);
                        if (thumb) await bridge.updateAppearance({ avatarDataUrl: thumb });
                    } catch (err) {}
                }
                await renderAll();
            };
            reader.readAsDataURL(file);
            e.target.value = '';
        });

        backdrop.querySelector('#avlClearBtn').addEventListener('click', async () => {
            state.media = null;
            state.decodedFrames = null;
            state.decodedKey = '';
            await saveMedia(null);
            const bridge = window.FlowSystemProfileAvatarBridge;
            if (bridge && typeof bridge.updateAppearance === 'function') {
                await bridge.updateAppearance({ clearStaticAvatar: true });
            }
            await renderAll();
        });

        const jumpBtn = backdrop.querySelector('#avlJumpProfileTextBtn');
        if (jumpBtn) {
            jumpBtn.addEventListener('click', () => {
                closeStudioModal();
                const bridge = window.FlowSystemProfileAvatarBridge;
                if (bridge && typeof bridge.openProfileTextModal === 'function') bridge.openProfileTextModal();
            });
        }

        backdrop.querySelector('#avlSwatchRow').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-backdrop]');
            if (!btn) return;
            state.cfg.backdropKey = btn.getAttribute('data-backdrop');
            saveCfg();
            syncModalControls();
            renderAll();
        });

        backdrop.querySelector('#avlPopoutChk').addEventListener('change', (e) => {
            state.cfg.popoutEnabled = e.target.checked;
            saveCfg();
            renderAll();
        });
        backdrop.querySelector('#avlMedallionChk').addEventListener('change', (e) => {
            state.cfg.showMedallion = e.target.checked;
            saveCfg();
            renderAll();
        });
        backdrop.querySelector('#avlBottomFadeChk').addEventListener('change', (e) => {
            state.cfg.bottomFade = e.target.checked;
            saveCfg();
            renderAll();
        });

        backdrop.querySelector('#avlRemoveWhiteChk').addEventListener('change', (e) => {
            state.cfg.autoRemoveWhite = e.target.checked;
            state.decodedKey = '';
            saveCfg();
            renderAll();
        });

        const bindSlider = (id, key, labelId, fmt, needsRedecode = false) => {
            const el = backdrop.querySelector(id);
            let t = null;
            el.addEventListener('input', (e) => {
                const v = key === 'scale' ? parseFloat(e.target.value) : parseInt(e.target.value, 10);
                state.cfg[key] = v;
                backdrop.querySelector(labelId).textContent = fmt(v);
                saveCfg();
                if (needsRedecode) {
                    clearTimeout(t);
                    t = setTimeout(() => {
                        state.decodedKey = '';
                        renderAll();
                    }, 180);
                } else {
                    const mainC = document.getElementById('profileAvatarCircle');
                    const prevC = backdrop.querySelector('#avlPreviewMedallion');
                    applyCssVars(mainC);
                    applyCssVars(prevC);
                }
            });
        };

        bindSlider('#avlRangeSize', 'avatarSize', '#avlValSize', (v) => `${v}px`, false);
        bindSlider('#avlRangeScale', 'scale', '#avlValScale', (v) => `${Math.round(v * 100)}%`, false);
        bindSlider('#avlRangeY', 'offsetY', '#avlValY', (v) => `${v}px`, false);
        bindSlider('#avlRangeX', 'offsetX', '#avlValX', (v) => `${v}px`, false);
        bindSlider('#avlRangeThresh', 'whiteThreshold', '#avlValThresh', (v) => String(v), true);

        backdrop.querySelector('#avlResetPosBtn').addEventListener('click', () => {
            state.cfg.avatarSize = DEFAULT_CFG.avatarSize;
            state.cfg.scale = DEFAULT_CFG.scale;
            state.cfg.offsetX = DEFAULT_CFG.offsetX;
            state.cfg.offsetY = DEFAULT_CFG.offsetY;
            saveCfg();
            syncModalControls();
            const mainC = document.getElementById('profileAvatarCircle');
            const prevC = backdrop.querySelector('#avlPreviewMedallion');
            applyCssVars(mainC);
            applyCssVars(prevC);
        });
    }

    function syncModalControls() {
        const m = state.dom.modal;
        if (!m) return;
        m.querySelector('#avlPopoutChk').checked = !!state.cfg.popoutEnabled;
        m.querySelector('#avlMedallionChk').checked = state.cfg.showMedallion !== false;
        m.querySelector('#avlBottomFadeChk').checked = state.cfg.bottomFade !== false;
        m.querySelector('#avlRemoveWhiteChk').checked = !!state.cfg.autoRemoveWhite;
        m.querySelector('#avlRangeSize').value = String(state.cfg.avatarSize);
        m.querySelector('#avlValSize').textContent = `${state.cfg.avatarSize}px`;
        m.querySelector('#avlRangeScale').value = String(state.cfg.scale);
        m.querySelector('#avlValScale').textContent = `${Math.round(state.cfg.scale * 100)}%`;
        m.querySelector('#avlRangeY').value = String(state.cfg.offsetY);
        m.querySelector('#avlValY').textContent = `${state.cfg.offsetY}px`;
        m.querySelector('#avlRangeX').value = String(state.cfg.offsetX || 0);
        m.querySelector('#avlValX').textContent = `${state.cfg.offsetX || 0}px`;
        m.querySelector('#avlRangeThresh').value = String(state.cfg.whiteThreshold);
        m.querySelector('#avlValThresh').textContent = String(state.cfg.whiteThreshold);

        m.querySelectorAll('[data-backdrop]').forEach((btn) => {
            btn.classList.toggle('is-active', btn.getAttribute('data-backdrop') === state.cfg.backdropKey);
        });

        const bridge = window.FlowSystemProfileAvatarBridge;
        const accentGroup = m.querySelector('#avlAccentSwatchGroup');
        const frameGrid = m.querySelector('#avlFramePickerGrid');
        const accentLbl = m.querySelector('#avlAccentSectionLabel');
        const frameLbl = m.querySelector('#avlFrameSectionLabel');
        if (bridge && accentGroup && frameGrid) {
            const cur = bridge.getCurrent();
            const swatches = bridge.getSwatches() || [];
            const frames = bridge.getFrames() || [];
            const hasProfile = !!cur;
            accentGroup.style.display = hasProfile ? '' : 'none';
            frameGrid.style.display = hasProfile ? '' : 'none';
            if (accentLbl) accentLbl.style.display = hasProfile ? '' : 'none';
            if (frameLbl) frameLbl.style.display = hasProfile ? '' : 'none';

            if (hasProfile) {
                accentGroup.innerHTML = '';
                swatches.forEach((sw) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'color-swatch-btn' + (cur.accentColor === sw.color ? ' selected' : '');
                    btn.style.backgroundColor = sw.color;
                    btn.title = sw.name;
                    btn.innerHTML = cur.accentColor === sw.color ? '<i class="fa-solid fa-check"></i>' : '';
                    btn.addEventListener('click', async () => {
                        await bridge.updateAppearance({ accentColor: sw.color });
                        syncModalControls();
                        renderAll();
                    });
                    accentGroup.appendChild(btn);
                });

                frameGrid.innerHTML = '';
                frames.forEach((def) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'avatar-frame-opt' + (cur.avatarFrame === def.id ? ' selected' : '');
                    btn.innerHTML = `<span>${def.icon}</span><span>${def.label}</span>`;
                    btn.addEventListener('click', async () => {
                        await bridge.updateAppearance({ avatarFrame: def.id });
                        syncModalControls();
                        renderAll();
                    });
                    frameGrid.appendChild(btn);
                });
            }
        }
    }

    function openStudioModal() {
        ensureModalDOM();
        syncModalControls();
        state.dom.modal.classList.add('is-open');
        renderAll();
    }

    function closeStudioModal() {
        if (state.dom.modal) state.dom.modal.classList.remove('is-open');
        state.dom.previewCanvas = null;
    }

    // ------------------------------------------------------------------------
    // 7. Bootstrap & Profile Re-render Observer
    // ------------------------------------------------------------------------
    function observeProfileAvatar() {
        const circle = document.getElementById('profileAvatarCircle');
        if (!circle || !window.MutationObserver) return;
        let t = null;
        const obs = new MutationObserver((muts) => {
            const touchedOurStage = muts.every((m) =>
                Array.from(m.addedNodes).every((n) => n.classList && n.classList.contains('avl-popout-stage')) &&
                Array.from(m.removedNodes).every((n) => n.classList && n.classList.contains('avl-popout-stage'))
            );
            if (touchedOurStage) return;
            clearTimeout(t);
            t = setTimeout(() => renderAll(), 100);
        });
        obs.observe(circle, { childList: true });
    }


    // ========================================================================
    // 8. v3.0 Sticky-Note Full-Body Standee Stage (Cover + Wallpaper + Dock)
    // ========================================================================
    const STANDEE_CFG_KEY = 'flowsystem_standee_cfg_v3';
    const STANDEE_SLOT = 'sticky_standee';
    const DEFAULT_STANDEE_CFG = {
        enabled: true,
        autoRemoveBg: true,
        threshold: 234,
        height: 260,          // 120..600 px
        width: 300,           // 120..600 px
        offsetY: 8,           // -180..120 px
        offsetX: 0,           // -200..200 px
        expandedMode: 'auto_fit', // 'auto_fit' | 'hide' | 'keep'
        pillPlatform: true,
        bottomFade: false,
        hideOnMobile: false
    };

    const standee = {
        cfg: loadStandeeCfg(),
        media: null,
        decodedFrames: null,
        decodedKey: '',
        frameIdx: 0,
        animTimer: null,
        videoEl: null,
        videoWorkCanvas: null,
        videoRafId: null,
        lastVideoDrawTs: 0,
        posRafId: null,
        lastTransformKey: '',
        dom: {
            stage: null,
            canvas: null,
            previewCanvas: null,
            modal: null
        }
    };

    function loadStandeeCfg() {
        try {
            const raw = localStorage.getItem(STANDEE_CFG_KEY);
            return raw ? { ...DEFAULT_STANDEE_CFG, ...JSON.parse(raw) } : { ...DEFAULT_STANDEE_CFG };
        } catch (e) {
            return { ...DEFAULT_STANDEE_CFG };
        }
    }

    function saveStandeeCfg() {
        try {
            localStorage.setItem(STANDEE_CFG_KEY, JSON.stringify(standee.cfg));
        } catch (e) {}
    }

    async function loadStandeeMedia() {
        try {
            const db = await openMediaDB();
            return await new Promise((resolve) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const req = tx.objectStore(IDB_STORE).get(STANDEE_SLOT);
                req.onsuccess = () => {
                    if (req.result && req.result.dataUrl) standee.media = req.result;
                    resolve();
                };
                req.onerror = () => resolve();
            });
        } catch (e) {
            return;
        }
    }

    async function saveStandeeMedia(payload) {
        const db = await openMediaDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            const store = tx.objectStore(IDB_STORE);
            if (payload) store.put({ slot: STANDEE_SLOT, ...payload });
            else store.delete(STANDEE_SLOT);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    }

    async function decodeStandeeFrames(media, threshold) {
        if (!media || !media.dataUrl || !standee.cfg.autoRemoveBg || isVideoMedia(media)) {
            standee.decodedFrames = null;
            standee.decodedKey = '';
            return null;
        }
        const mime = (media.mime || '').toLowerCase();
        const key = `st_${media.size || media.dataUrl.length}_${threshold}_${mime}`;
        if (standee.decodedKey === key && standee.decodedFrames) return standee.decodedFrames;

        if (typeof window.ImageDecoder === 'function' && (mime.includes('gif') || mime.includes('webp') || media.dataUrl.startsWith('data:image/gif'))) {
            try {
                const type = mime.includes('webp') ? 'image/webp' : 'image/gif';
                if (await window.ImageDecoder.isTypeSupported(type)) {
                    const buf = await dataUrlToArrayBuffer(media.dataUrl);
                    const decoder = new window.ImageDecoder({ data: buf, type });
                    await decoder.tracks.ready;
                    const track = decoder.tracks.selectedTrack;
                    const frameCount = Math.min(track ? track.frameCount : 1, 90);
                    const frames = [];
                    for (let i = 0; i < frameCount; i++) {
                        const { image } = await decoder.decode({ frameIndex: i });
                        const maxDim = 640;
                        const scale = Math.min(1, maxDim / Math.max(image.displayWidth, image.displayHeight));
                        const cw = Math.max(1, Math.round(image.displayWidth * scale));
                        const ch = Math.max(1, Math.round(image.displayHeight * scale));
                        const c = document.createElement('canvas');
                        c.width = cw;
                        c.height = ch;
                        const ctx = c.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(image, 0, 0, cw, ch);
                        const imgData = ctx.getImageData(0, 0, cw, ch);
                        removeOuterWhitePixels(imgData, threshold);
                        ctx.putImageData(imgData, 0, 0);
                        const delayMs = Math.max(35, Math.min(400, Math.round((image.duration || 80000) / 1000)));
                        image.close();
                        frames.push({ canvas: c, delayMs });
                    }
                    decoder.close();
                    if (frames.length > 0) {
                        standee.decodedFrames = frames;
                        standee.decodedKey = key;
                        return frames;
                    }
                }
            } catch (err) {}
        }

        if (!mime.includes('gif')) {
            try {
                const img = await new Promise((resolve, reject) => {
                    const el = new Image();
                    el.onload = () => resolve(el);
                    el.onerror = reject;
                    el.src = media.dataUrl;
                });
                const maxDim = 640;
                const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                const cw = Math.max(1, Math.round((img.naturalWidth || 300) * scale));
                const ch = Math.max(1, Math.round((img.naturalHeight || 300) * scale));
                const c = document.createElement('canvas');
                c.width = cw;
                c.height = ch;
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, cw, ch);
                const imgData = ctx.getImageData(0, 0, cw, ch);
                removeOuterWhitePixels(imgData, threshold);
                ctx.putImageData(imgData, 0, 0);
                standee.decodedFrames = [{ canvas: c, delayMs: 1000 }];
                standee.decodedKey = key;
                return standee.decodedFrames;
            } catch (err) {}
        }

        standee.decodedFrames = null;
        standee.decodedKey = '';
        return null;
    }

    function stopStandeePlayback() {
        if (standee.animTimer) { clearTimeout(standee.animTimer); standee.animTimer = null; }
        if (standee.videoRafId) { cancelAnimationFrame(standee.videoRafId); standee.videoRafId = null; }
        if (standee.videoEl) {
            try { standee.videoEl.pause(); } catch (e) {}
            standee.videoEl.src = '';
            standee.videoEl = null;
        }
    }

    function startStandeeVideoLoop(media) {
        stopStandeePlayback();
        if (!isVideoMedia(media)) return;
        const vid = document.createElement('video');
        vid.src = media.dataUrl;
        vid.autoplay = true;
        vid.loop = true;
        vid.muted = true;
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.setAttribute('muted', '');
        standee.videoEl = vid;

        const work = document.createElement('canvas');
        standee.videoWorkCanvas = work;
        const workCtx = work.getContext('2d', { willReadFrequently: true });

        const tick = (ts) => {
            if (standee.videoEl !== vid) return;
            standee.videoRafId = requestAnimationFrame(tick);
            const stageVisible = !!(standee.dom.stage && standee.dom.stage.classList.contains('is-visible'));
            const modalOpen = !!(standee.dom.modal && standee.dom.modal.classList.contains('is-open'));
            if (document.hidden || (!stageVisible && !modalOpen) || vid.readyState < 2 || !vid.videoWidth) return;
            if (ts - standee.lastVideoDrawTs < 32) return;
            standee.lastVideoDrawTs = ts;

            const maxDim = 560;
            const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
            const cw = Math.max(1, Math.round(vid.videoWidth * scale));
            const ch = Math.max(1, Math.round(vid.videoHeight * scale));
            if (work.width !== cw || work.height !== ch) {
                work.width = cw;
                work.height = ch;
            }
            workCtx.imageSmoothingEnabled = true;
            workCtx.imageSmoothingQuality = 'high';
            workCtx.drawImage(vid, 0, 0, cw, ch);
            const imgData = workCtx.getImageData(0, 0, cw, ch);
            removeOuterWhitePixels(imgData, standee.cfg.threshold);
            workCtx.putImageData(imgData, 0, 0);

            [standee.dom.canvas, standee.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== cw || target.height !== ch) {
                    target.width = cw;
                    target.height = ch;
                }
                const ctx = target.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.clearRect(0, 0, cw, ch);
                ctx.drawImage(work, 0, 0);
            });
        };
        vid.play().catch(() => {});
        standee.videoRafId = requestAnimationFrame(tick);
    }

    function startStandeeCanvasLoop() {
        stopStandeePlayback();
        const frames = standee.decodedFrames;
        if (!frames || frames.length === 0) return;

        const drawFrame = () => {
            const stageVisible = !!(standee.dom.stage && standee.dom.stage.classList.contains('is-visible'));
            const modalOpen = !!(standee.dom.modal && standee.dom.modal.classList.contains('is-open'));
            if (document.hidden || (!stageVisible && !modalOpen)) {
                standee.animTimer = setTimeout(drawFrame, 300);
                return;
            }
            const f = frames[standee.frameIdx % frames.length];
            [standee.dom.canvas, standee.dom.previewCanvas].forEach((target) => {
                if (!target || !target.isConnected) return;
                if (target.width !== f.canvas.width || target.height !== f.canvas.height) {
                    target.width = f.canvas.width;
                    target.height = f.canvas.height;
                }
                const ctx = target.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.clearRect(0, 0, target.width, target.height);
                ctx.drawImage(f.canvas, 0, 0);
            });
            if (frames.length > 1) {
                standee.frameIdx = (standee.frameIdx + 1) % frames.length;
                standee.animTimer = setTimeout(drawFrame, f.delayMs || 80);
            }
        };
        drawFrame();
    }

    function ensureStandeeStageDOM() {
        if (standee.dom.stage) return;
        const stage = document.createElement('div');
        stage.id = 'avlStickyStandeeStage';
        stage.setAttribute('aria-hidden', 'true');
        document.body.appendChild(stage);
        standee.dom.stage = stage;
    }

    function mountStandeeMedia(containerEl, isPreview = false) {
        if (!containerEl) return;
        containerEl.innerHTML = '';
        const media = standee.media;
        if (!media || !media.dataUrl) {
            if (isPreview) {
                standee.dom.previewCanvas = null;
                containerEl.innerHTML = '<span style="font-size:12px; color:#8b7b70;">尚未上傳全身立繪</span>';
            } else {
                standee.dom.canvas = null;
            }
            return;
        }

        const fadeCls = standee.cfg.bottomFade ? ' avl-bottom-fade' : '';
        if ((standee.decodedFrames && standee.decodedFrames.length > 0) || (isVideoMedia(media) && standee.cfg.autoRemoveBg)) {
            const c = document.createElement('canvas');
            c.className = 'avl-standee-media' + fadeCls;
            containerEl.appendChild(c);
            if (isPreview) standee.dom.previewCanvas = c;
            else standee.dom.canvas = c;
        } else if (isVideoMedia(media)) {
            const v = document.createElement('video');
            v.className = 'avl-standee-media' + fadeCls;
            v.src = media.dataUrl;
            v.autoplay = true;
            v.loop = true;
            v.muted = true;
            v.playsInline = true;
            containerEl.appendChild(v);
            if (isPreview) standee.dom.previewCanvas = null;
            else standee.dom.canvas = null;
        } else {
            const img = document.createElement('img');
            img.className = 'avl-standee-media' + fadeCls + (standee.cfg.autoRemoveBg ? ' avl-blend-multiply' : '');
            img.src = media.dataUrl;
            img.alt = '便利貼全身立繪';
            containerEl.appendChild(img);
            if (isPreview) standee.dom.previewCanvas = null;
            else standee.dom.canvas = null;
        }
    }

    function syncStandeePositionLoop() {
        const tick = () => {
            standee.posRafId = requestAnimationFrame(tick);
            const stage = standee.dom.stage;
            if (!stage) return;

            const pill = document.getElementById('fsTodoPill');
            const dock = document.getElementById('fsTodoDock');
            const card = document.getElementById('fsTodoCard');
            const isMobile = window.innerWidth <= 640;

            const active = !!(standee.cfg.enabled && standee.media && standee.media.dataUrl && !(isMobile && standee.cfg.hideOnMobile));
            if (pill) {
                pill.classList.toggle('avl-pill-stage-mode', !!(active && standee.cfg.pillPlatform));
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
                if (dock.classList.contains('is-mobile-full-wing')) {
                    stage.classList.remove('is-visible');
                    return;
                }
                isExpanded = true;
                if (standee.cfg.expandedMode === 'hide') {
                    stage.classList.remove('is-visible');
                    return;
                }
                const anchorEl = (card && card.offsetWidth > 20) ? card : dock;
                const r = anchorEl.getBoundingClientRect();
                if (r.width > 20 && r.height > 20) targetRect = r;
            }

            if (!targetRect) {
                stage.classList.remove('is-visible');
                return;
            }

            const baseH = Math.max(120, Math.min(600, parseInt(standee.cfg.height, 10) || 260));
            const baseW = Math.max(120, Math.min(600, parseInt(standee.cfg.width, 10) || Math.min(600, Math.round(baseH * 1.15))));
            const mobileFactor = isMobile ? 0.62 : 1;
            let effH = baseH * mobileFactor;
            let effWFloat = baseW * mobileFactor;

            // Smart headroom auto-fit when sticky note is expanded
            if (isExpanded && standee.cfg.expandedMode === 'auto_fit') {
                const headroom = Math.max(72, targetRect.top - 6);
                if (effH > headroom) {
                    const ratio = Math.max(72, headroom) / effH;
                    effH = Math.max(72, headroom);
                    effWFloat = effWFloat * ratio;
                }
            }

            const effW = Math.round(effWFloat);
            const effHRound = Math.round(effH);
            const ox = (parseInt(standee.cfg.offsetX, 10) || 0) * mobileFactor;
            const oy = (parseInt(standee.cfg.offsetY, 10) || 0) * mobileFactor;

            const left = Math.round(targetRect.left + targetRect.width / 2 - effW / 2 + ox);
            const top = Math.round(targetRect.top - effHRound + oy);

            const key = `${left}_${top}_${effW}_${effHRound}`;
            if (standee.lastTransformKey !== key) {
                standee.lastTransformKey = key;
                stage.style.width = `${effW}px`;
                stage.style.height = `${effHRound}px`;
                stage.style.transform = `translate3d(${left}px, ${top}px, 0)`;
            }
            if (!stage.classList.contains('is-visible')) stage.classList.add('is-visible');
        };
        if (!standee.posRafId) standee.posRafId = requestAnimationFrame(tick);
    }

    async function renderStandeeAll() {
        ensureStandeeStageDOM();
        await decodeStandeeFrames(standee.media, standee.cfg.threshold);
        mountStandeeMedia(standee.dom.stage, false);
        if (standee.dom.modal && standee.dom.modal.classList.contains('is-open')) {
            mountStandeeMedia(standee.dom.modal.querySelector('#avlStandeePreviewWrap'), true);
        }
        standee.lastTransformKey = '';
        if (isVideoMedia(standee.media) && standee.cfg.autoRemoveBg && standee.cfg.enabled) {
            startStandeeVideoLoop(standee.media);
        } else if (standee.decodedFrames && standee.decodedFrames.length > 0 && standee.cfg.enabled) {
            startStandeeCanvasLoop();
        } else {
            stopStandeePlayback();
        }
        syncStandeePositionLoop();
    }

    function injectEdgeDockStandeeButton() {
        // 已由 standee-wardrobe.js「立繪衣櫃」全面取代，移除重複的便利貼立繪按鈕
        const existing = document.getElementById('edgeDockStandeeBtn');
        if (existing) existing.remove();
        return;
        const grid = document.querySelector('#edgeDockPanel .edge-dock-btn-grid');
        if (!grid || document.getElementById('edgeDockStandeeBtn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'edgeDockStandeeBtn';
        btn.className = 'edge-dock-btn';
        btn.title = '設定待辦便利貼上方的全身動態立繪';
        btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> 便利貼立繪';
        btn.addEventListener('click', () => {
            if (typeof window.closeEdgeDockPanel === 'function') window.closeEdgeDockPanel();
            openStandeeStudioModal();
        });
        const themeBtn = grid.querySelector('[onclick*="openThemeModal"]');
        if (themeBtn) themeBtn.insertAdjacentElement('afterend', btn);
        else grid.appendChild(btn);
    }

    function ensureStandeeModalDOM() {
        if (standee.dom.modal) return;
        const backdrop = document.createElement('div');
        backdrop.className = 'avl-modal-backdrop';
        backdrop.id = 'avlStandeeBackdrop';
        backdrop.innerHTML = `
            <div class="avl-modal-card" role="dialog" aria-label="便利貼全身立繪設定">
                <div class="avl-modal-head">
                    <div class="avl-modal-title">✨ 便利貼全身動態立繪舞台設定</div>
                    <button type="button" class="avl-modal-close" id="avlStandeeCloseBtn" aria-label="關閉">&times;</button>
                </div>

                <div class="avl-standee-preview-box">
                    <div class="avl-standee-preview-canvas-wrap" id="avlStandeePreviewWrap"></div>
                    <div class="avl-standee-preview-pill">📝 今日 <span style="background:#d9534f; color:#fff; border-radius:999px; padding:0 6px; font-size:10px;">1</span></div>
                    <div class="avl-preview-actions" style="margin-top:6px;">
                        <label class="avl-btn is-primary">
                            <i class="fa-solid fa-upload"></i> 上傳全身 MP4 / GIF / 圖片
                            <input type="file" id="avlStandeeFileInput" accept="image/gif,image/webp,image/png,image/jpeg,video/mp4,video/webm" style="display:none;">
                        </label>
                        <button type="button" class="avl-btn is-danger" id="avlStandeeClearBtn">清除立繪</button>
                    </div>
                </div>

                <div class="avl-toggle-list">
                    <label class="avl-toggle-row">
                        <span>啟用便利貼全身立繪（同步支援封面與桌布模式）</span>
                        <input type="checkbox" id="avlStEnabledChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>自動去背（支援綠幕無縫去背＋純白底）</span>
                        <input type="checkbox" id="avlStRemoveBgChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>「今日」按鈕加寬扁平化為小舞台平台</span>
                        <input type="checkbox" id="avlStPillPlatChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>底部柔和羽化淡出（全身露出雙腳建議關閉）</span>
                        <input type="checkbox" id="avlStFadeChk">
                    </label>
                    <label class="avl-toggle-row">
                        <span>手機直式小螢幕自動隱藏</span>
                        <input type="checkbox" id="avlStMobileHideChk">
                    </label>
                    <label class="avl-select-row">
                        <span>便利貼展開時行為</span>
                        <select id="avlStExpandedSel">
                            <option value="auto_fit">自動縮放避頂（不切頭）</option>
                            <option value="hide">展開時暫時隱身（零遮擋）</option>
                            <option value="keep">維持原尺寸站於頂端</option>
                        </select>
                    </label>
                </div>

                <div class="avl-sliders-box">
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>全身立繪高度</span><span id="avlStValH">260px</span></span>
                        <input type="range" id="avlStRangeH" min="120" max="600" step="4">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>全身立繪寬度</span><span id="avlStValW">300px</span></span>
                        <input type="range" id="avlStRangeW" min="120" max="600" step="4">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>上下貼地微調</span><span id="avlStValY">8px</span></span>
                        <input type="range" id="avlStRangeY" min="-180" max="120" step="2">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>左右站位微調</span><span id="avlStValX">0px</span></span>
                        <input type="range" id="avlStRangeX" min="-200" max="200" step="2">
                    </label>
                    <label class="avl-slider-item">
                        <span class="avl-slider-head"><span>去背靈敏度</span><span id="avlStValThresh">234</span></span>
                        <input type="range" id="avlStRangeThresh" min="200" max="250" step="2">
                    </label>
                    <div class="avl-slider-item" style="grid-column: 1 / -1;">
                        <button type="button" class="avl-btn" id="avlStResetBtn" style="justify-content:center;">↺ 重設全身立繪尺寸與站位</button>
                    </div>
                </div>

                <div class="avl-hint">
                    提示：便利貼立繪與內頁頭像完全獨立儲存於 IndexedDB；切到封面或桌布模式時內頁頭像會自動休眠，常駐流暢不耗效能。
                </div>
            </div>
        `;
        document.body.appendChild(backdrop);
        standee.dom.modal = backdrop;

        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeStandeeStudioModal(); });
        backdrop.querySelector('#avlStandeeCloseBtn').addEventListener('click', closeStandeeStudioModal);

        backdrop.querySelector('#avlStandeeFileInput').addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            if (file.size > MAX_FILE_BYTES) {
                alert('檔案超過 15MB 上限，請壓縮後再上傳以維持最佳流暢度。');
                return;
            }
            const reader = new FileReader();
            reader.onload = async () => {
                standee.media = {
                    dataUrl: reader.result,
                    mime: file.type || 'video/mp4',
                    name: file.name || 'standee',
                    size: file.size || 0
                };
                standee.decodedKey = '';
                await saveStandeeMedia(standee.media);
                await renderStandeeAll();
            };
            reader.readAsDataURL(file);
            e.target.value = '';
        });

        backdrop.querySelector('#avlStandeeClearBtn').addEventListener('click', async () => {
            standee.media = null;
            standee.decodedFrames = null;
            standee.decodedKey = '';
            await saveStandeeMedia(null);
            await renderStandeeAll();
        });

        const bindChk = (sel, key, redecode = false) => {
            backdrop.querySelector(sel).addEventListener('change', (e) => {
                standee.cfg[key] = e.target.checked;
                if (redecode) standee.decodedKey = '';
                saveStandeeCfg();
                renderStandeeAll();
            });
        };
        bindChk('#avlStEnabledChk', 'enabled');
        bindChk('#avlStRemoveBgChk', 'autoRemoveBg', true);
        bindChk('#avlStPillPlatChk', 'pillPlatform');
        bindChk('#avlStFadeChk', 'bottomFade');
        bindChk('#avlStMobileHideChk', 'hideOnMobile');

        backdrop.querySelector('#avlStExpandedSel').addEventListener('change', (e) => {
            standee.cfg.expandedMode = e.target.value;
            saveStandeeCfg();
            standee.lastTransformKey = '';
        });

        const bindStSlider = (sel, key, valSel, suffix, redecode = false) => {
            let t = null;
            backdrop.querySelector(sel).addEventListener('input', (e) => {
                const v = parseInt(e.target.value, 10);
                standee.cfg[key] = v;
                backdrop.querySelector(valSel).textContent = `${v}${suffix}`;
                saveStandeeCfg();
                standee.lastTransformKey = '';
                if (redecode) {
                    clearTimeout(t);
                    t = setTimeout(() => { standee.decodedKey = ''; renderStandeeAll(); }, 180);
                }
            });
        };
        bindStSlider('#avlStRangeH', 'height', '#avlStValH', 'px');
        bindStSlider('#avlStRangeW', 'width', '#avlStValW', 'px');
        bindStSlider('#avlStRangeY', 'offsetY', '#avlStValY', 'px');
        bindStSlider('#avlStRangeX', 'offsetX', '#avlStValX', 'px');
        bindStSlider('#avlStRangeThresh', 'threshold', '#avlStValThresh', '', true);

        backdrop.querySelector('#avlStResetBtn').addEventListener('click', () => {
            standee.cfg.height = DEFAULT_STANDEE_CFG.height;
            standee.cfg.width = DEFAULT_STANDEE_CFG.width;
            standee.cfg.offsetY = DEFAULT_STANDEE_CFG.offsetY;
            standee.cfg.offsetX = DEFAULT_STANDEE_CFG.offsetX;
            saveStandeeCfg();
            syncStandeeModalControls();
            standee.lastTransformKey = '';
        });
    }

    function syncStandeeModalControls() {
        const m = standee.dom.modal;
        if (!m) return;
        m.querySelector('#avlStEnabledChk').checked = !!standee.cfg.enabled;
        m.querySelector('#avlStRemoveBgChk').checked = !!standee.cfg.autoRemoveBg;
        m.querySelector('#avlStPillPlatChk').checked = !!standee.cfg.pillPlatform;
        m.querySelector('#avlStFadeChk').checked = !!standee.cfg.bottomFade;
        m.querySelector('#avlStMobileHideChk').checked = !!standee.cfg.hideOnMobile;
        m.querySelector('#avlStExpandedSel').value = standee.cfg.expandedMode || 'auto_fit';
        m.querySelector('#avlStRangeH').value = String(standee.cfg.height);
        m.querySelector('#avlStValH').textContent = `${standee.cfg.height}px`;
        const curW = standee.cfg.width || DEFAULT_STANDEE_CFG.width;
        m.querySelector('#avlStRangeW').value = String(curW);
        m.querySelector('#avlStValW').textContent = `${curW}px`;
        m.querySelector('#avlStRangeY').value = String(standee.cfg.offsetY);
        m.querySelector('#avlStValY').textContent = `${standee.cfg.offsetY}px`;
        m.querySelector('#avlStRangeX').value = String(standee.cfg.offsetX);
        m.querySelector('#avlStValX').textContent = `${standee.cfg.offsetX}px`;
        m.querySelector('#avlStRangeThresh').value = String(standee.cfg.threshold);
        m.querySelector('#avlStValThresh').textContent = String(standee.cfg.threshold);
    }

    function openStandeeStudioModal() {
        ensureStandeeModalDOM();
        syncStandeeModalControls();
        standee.dom.modal.classList.add('is-open');
        renderStandeeAll();
    }

    function closeStandeeStudioModal() {
        if (standee.dom.modal) standee.dom.modal.classList.remove('is-open');
        standee.dom.previewCanvas = null;
    }

    function observeHeaderVisibility() {
        const el = document.getElementById('profileAvatarCircle');
        if (!el || typeof window.IntersectionObserver !== 'function') return;
        const io = new IntersectionObserver((entries) => {
            if (entries[0]) state.headerVisible = entries[0].isIntersecting;
        }, { threshold: 0.01 });
        io.observe(el);
    }

    function dataUrlToBlob(dataUrl, fallbackMime) {
        if (!dataUrl || typeof dataUrl !== 'string') return null;
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx < 0) return null;
        const header = dataUrl.slice(0, commaIdx);
        const b64 = dataUrl.slice(commaIdx + 1);
        const mimeMatch = header.match(/data:([^;]+)/i);
        const mime = (mimeMatch && mimeMatch[1]) ? mimeMatch[1] : (fallbackMime || 'application/octet-stream');
        const binStr = atob(b64);
        const len = binStr.length;
        const u8 = new Uint8Array(len);
        for (let i = 0; i < len; i++) u8[i] = binStr.charCodeAt(i);
        return new Blob([u8], { type: mime });
    }

    function blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
            reader.readAsDataURL(blob);
        });
    }

    async function exportMediaSyncBundle() {
        if (!state.media) await loadSavedMedia();
        if (!standee.media) await loadStandeeMedia();
        const packMedia = (m, defaultName) => {
            if (!m || !m.dataUrl) return null;
            const blob = dataUrlToBlob(m.dataUrl, m.mime);
            if (!blob || !blob.size) return null;
            const name = m.name || defaultName;
            const mime = m.mime || blob.type || 'application/octet-stream';
            const size = blob.size;
            return { name, mime, size, blob, sig: `${size}|${mime}|${name}` };
        };
        return {
            avatarCfg: { ...state.cfg },
            standeeCfg: { ...standee.cfg },
            avatar: packMedia(state.media, 'avatar.bin'),
            standee: packMedia(standee.media, 'standee.bin')
        };
    }

    async function importMediaSyncBundle(bundle) {
        if (!bundle || typeof bundle !== 'object') return { avatarRestored: false, standeeRestored: false };
        let avatarRestored = false;
        let standeeRestored = false;

        if (bundle.avatarCfg && typeof bundle.avatarCfg === 'object') {
            state.cfg = { ...DEFAULT_CFG, ...bundle.avatarCfg };
            saveCfg();
        }
        if (bundle.standeeCfg && typeof bundle.standeeCfg === 'object') {
            standee.cfg = { ...DEFAULT_STANDEE_CFG, ...bundle.standeeCfg };
            saveStandeeCfg();
        }
        if (bundle.avatar && bundle.avatar.blob) {
            const dataUrl = await blobToDataUrl(bundle.avatar.blob);
            if (dataUrl) {
                const payload = {
                    dataUrl,
                    mime: bundle.avatar.mime || bundle.avatar.blob.type || 'application/octet-stream',
                    name: bundle.avatar.name || 'avatar',
                    size: bundle.avatar.size || bundle.avatar.blob.size
                };
                await saveMedia(payload);
                state.media = { slot: SLOT_KEY, ...payload };
                state.decodedFrames = null;
                state.decodedKey = '';
                avatarRestored = true;
            }
        }
        if (bundle.standee && bundle.standee.blob) {
            const dataUrl = await blobToDataUrl(bundle.standee.blob);
            if (dataUrl) {
                const payload = {
                    dataUrl,
                    mime: bundle.standee.mime || bundle.standee.blob.type || 'application/octet-stream',
                    name: bundle.standee.name || 'standee',
                    size: bundle.standee.size || bundle.standee.blob.size
                };
                await saveStandeeMedia(payload);
                standee.media = { slot: STANDEE_SLOT, ...payload };
                standee.decodedFrames = null;
                standee.decodedKey = '';
                standeeRestored = true;
            }
        }
        await renderAll();
        await renderStandeeAll();
        return { avatarRestored, standeeRestored };
    }

    async function initStandeeSystem() {
        await loadStandeeMedia();
        injectEdgeDockStandeeButton();
        observeHeaderVisibility();
        await renderStandeeAll();
        if (window.FlowSystemAvatarLive) {
            window.FlowSystemAvatarLive.openStandeeSettings = openStandeeStudioModal;
            window.FlowSystemAvatarLive.refreshStandee = renderStandeeAll;
        }
    }

    async function init() {
        await loadSavedMedia();
        await renderAll();
        observeProfileAvatar();
        window.FlowSystemAvatarLive = {
            openSettings: openStudioModal,
            refresh: renderAll,
            openStandeeSettings: openStandeeStudioModal,
            refreshStandee: renderStandeeAll,
            exportMediaSyncBundle,
            importMediaSyncBundle
        };
        await initStandeeSystem();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        setTimeout(init, 100);
    }
})();