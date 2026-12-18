/**
 * service-worker.js — 生活型態 × 財務邏輯規劃系統 PWA 離線快取核心
 * 策略設計：
 * 1. Network-First（網路優先）：有網路時優先抓取 GitHub 最新版網頁與腳本並同步更新快取；
 *    離線（飛機上、地下室、無訊號環境）時自動無縫切換為本地快取版本。
 * 2. BGM 音檔離線快取 + HTTP Range (206) 支援：預先快取 bgm/ 音檔並於首次播放新曲目時自動快取，
 *    同時完整處理瀏覽器與 iOS Safari PWA 的分段讀取（Range）請求，確保斷網也能無縫循環播放。
 * 3. 跨網域 CDN 自動快取：自動攔截並快取 Tailwind CSS、Chart.js、Font Awesome、Google Fonts 與 localForage，
 *    確保離線狀態下所有圖表與排版皆可完整渲染。
 */
const CACHE_NAME = 'lifestyle-financial-pwa-v1.8';

const CORE_ASSETS = [
    './',
    './index.html',
    './manifest.json',
    './favicon.png',
    './localforage.min.js',
    './storage-core.js',
    './flowsystem-theme.js',
    './1.lifestyle_生活型態軌跡評估表.html',
    './2.勞保老年給付試算表.html',
    './3.勞工退休金個人專戶金額試算與紀錄表.html',
    './4.個人現金流流水帳系統.html',
    './5.綜合所得稅預估與試算系統.html',
    './6.現金流量收支平衡表.html',
    './7.ETF 投資組合與單筆明細追蹤系統.html',
    './8.ETF 未來配息與收益試算系統.html',
    './9.股票質押試算與動態管理系統.html',
    './10.年度資產明細整合試算系統.html',
    './11.年度財務規劃甘特圖.html',
    './12.資產配置比例調整與年化報酬試算.html',
    './13.年度目標記錄規劃系統.html',
    './14.不動產與房貸現金流管理系統.html',
    './15.保險保障缺口與保費現金流系統.html',
    './16.個人財務規劃系統完整使用說明書.html',
    // 自動生成的 BGM 多系列曲庫清單（音檔本身由背景自動預載與首次播放動態快取，免再手動編輯）
    './bgm/tracks.json',
    './sfx/sfx.json'
];

function isAudioAssetRequest(url) {
    // 僅針對真實音檔套用 Cache-First + Range (206)，確保 bgm/tracks.json 走 Network-First 即時更新
    return /\.(m4a|mp3|ogg|opus|wav)$/i.test(url.pathname);
}

function guessAudioMimeType(pathname) {
    const lower = String(pathname || '').toLowerCase();
    if (lower.endsWith('.m4a')) return 'audio/mp4';
    if (lower.endsWith('.mp3')) return 'audio/mpeg';
    if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
    if (lower.endsWith('.wav')) return 'audio/wav';
    return 'application/octet-stream';
}

async function buildRangeResponseFromFull(fullResponse, rangeHeader, pathname) {
    const arrayBuffer = await fullResponse.arrayBuffer();
    const totalLength = arrayBuffer.byteLength;
    const contentType = fullResponse.headers.get('Content-Type') || guessAudioMimeType(pathname);

    const match = /^bytes=(\d*)-(\d*)$/i.exec((rangeHeader || '').trim());
    if (!match || totalLength === 0) {
        return new Response(arrayBuffer, {
            status: 200,
            statusText: 'OK',
            headers: {
                'Content-Type': contentType,
                'Content-Length': String(totalLength),
                'Accept-Ranges': 'bytes'
            }
        });
    }

    let start = match[1] ? parseInt(match[1], 10) : 0;
    let end = match[2] ? parseInt(match[2], 10) : totalLength - 1;

    if (!match[1] && match[2]) {
        const suffixLen = parseInt(match[2], 10);
        start = Math.max(0, totalLength - suffixLen);
        end = totalLength - 1;
    }
    if (isNaN(start) || start < 0) start = 0;
    if (isNaN(end) || end >= totalLength) end = totalLength - 1;

    if (start > end || start >= totalLength) {
        return new Response(null, {
            status: 416,
            statusText: 'Range Not Satisfiable',
            headers: {
                'Content-Range': `bytes */${totalLength}`
            }
        });
    }

    const sliced = arrayBuffer.slice(start, end + 1);
    return new Response(sliced, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${totalLength}`,
            'Content-Length': String(sliced.byteLength),
            'Accept-Ranges': 'bytes'
        }
    });
}

async function handleAudioRequest(req, url) {
    const rangeHeader = req.headers.get('range');
    const cleanUrl = url.origin + url.pathname;
    const cache = await caches.open(CACHE_NAME);

    // 1. 優先讀取已快取的完整音檔（離線／秒開零延遲）
    let cachedFull = await cache.match(cleanUrl, { ignoreSearch: true });
    if (cachedFull) {
        if (rangeHeader) {
            return buildRangeResponseFromFull(cachedFull.clone(), rangeHeader, url.pathname);
        }
        return cachedFull;
    }

    // 2. 尚未快取時，抓取完整 200 OK 寫入快取（避免 206 無法寫入 Cache API）
    try {
        const fullNetResp = await fetch(new Request(cleanUrl, { method: 'GET' }));
        if (fullNetResp && fullNetResp.status === 200) {
            await cache.put(cleanUrl, fullNetResp.clone()).catch(() => {});
            if (rangeHeader) {
                return buildRangeResponseFromFull(fullNetResp, rangeHeader, url.pathname);
            }
            return fullNetResp;
        }
        return fullNetResp;
    } catch (err) {
        // 網路失敗時再嘗試以原始 req 查詢快取
        const fallbackCached = await caches.match(req, { ignoreSearch: true });
        if (fallbackCached) {
            if (rangeHeader && fallbackCached.status === 200) {
                return buildRangeResponseFromFull(fallbackCached.clone(), rangeHeader, url.pathname);
            }
            return fallbackCached;
        }
        return new Response('目前處於離線狀態，且此音檔尚未快取。', {
            status: 503,
            statusText: 'Offline'
        });
    }
}

// 安裝階段：預先快取核心檔案與 BGM 音檔（單一檔案失敗不阻斷整體安裝）
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            await Promise.allSettled(
                CORE_ASSETS.map((url) =>
                    cache.add(encodeURI(url)).catch((err) => {
                        console.warn('[SW] 預快取略過:', url, err);
                    })
                )
            );
        })
    );
    self.skipWaiting();
});

// 啟用階段：清理舊版本快取
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((name) => {
                    if (name !== CACHE_NAME) {
                        return caches.delete(name);
                    }
                })
            );
        })
    );
    self.clients.claim();
});

// 請求攔截：音檔採 Cache-First + Range 支援；其餘採 Network-First 網路優先 + 離線快取備援
self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    if (isAudioAssetRequest(url)) {
        event.respondWith(handleAudioRequest(req, url));
        return;
    }

    event.respondWith(
        fetch(req)
            .then((networkResponse) => {
                if (networkResponse && (networkResponse.status === 200 || networkResponse.type === 'opaque')) {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(req, responseClone).catch(() => {});
                    });
                }
                return networkResponse;
            })
            .catch(async () => {
                const cachedResponse = await caches.match(req, { ignoreSearch: true });
                if (cachedResponse) {
                    return cachedResponse;
                }
                if (req.mode === 'navigate') {
                    const fallbackIndex = await caches.match('./index.html');
                    if (fallbackIndex) return fallbackIndex;
                }
                return new Response('目前處於離線狀態，且此資源尚未快取。', {
                    status: 503,
                    statusText: 'Offline'
                });
            })
    );
});

// 接收前端傳入的最新 BGM 音檔清單，於背景自動預載尚未快取的音檔（免手動修改 service-worker.js）
self.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.type !== 'CACHE_BGM_URLS' || !Array.isArray(data.urls)) return;
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            for (const rawUrl of data.urls) {
                try {
                    const resolved = new URL(rawUrl, self.location.href);
                    const cleanUrl = resolved.origin + resolved.pathname;
                    const existing = await cache.match(cleanUrl, { ignoreSearch: true });
                    if (existing) continue;
                    const resp = await fetch(new Request(cleanUrl, { method: 'GET' }));
                    if (resp && resp.status === 200) {
                        await cache.put(cleanUrl, resp.clone()).catch(() => {});
                    }
                } catch (e) {}
            }
        })
    );
});