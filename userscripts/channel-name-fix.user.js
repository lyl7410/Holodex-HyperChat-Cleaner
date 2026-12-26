// ==UserScript==
// @name         Holodex Channel Name Fix
// @namespace    https://github.com/lyl7410/Holodex-HyperChat-Cleaner
// @version      2.6.9
// @description  安全补全 Holodex 频道资料与头像（补充 youtube.com/m.youtube.com 连接权限与回退、缩短失败重试点并记录请求状态诊断）。
// @match        https://holodex.net/*
// @match        https://www.holodex.net/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      www.youtube.com
// @connect      youtube.com
// @connect      m.youtube.com
// @connect      holodex.net
// @updateURL    https://raw.githubusercontent.com/lyl7410/Holodex-HyperChat-Cleaner/main/userscripts/channel-name-fix.user.js
// @downloadURL  https://raw.githubusercontent.com/lyl7410/Holodex-HyperChat-Cleaner/main/userscripts/channel-name-fix.user.js
// ==/UserScript==

(() => {
    'use strict';

    const V = '2.6.9';
    const VIDEO = /^[\w-]{11}$/;
    const CHANNEL = /^UC[\w-]{22}$/;
    const KEY = 'hcnf_video_metadata_v25';
    const CHANNEL_KEY = 'hcnf_channel_metadata_v25';
    const AVATAR_KEY = 'hcnf_avatar_by_channel_v26';
    const CACHE_AGE = 14 * 86400000;
    const INCOMPLETE_AGE = 86400000;
    const doc = (typeof unsafeWindow !== 'undefined' ? unsafeWindow.document : document);
    const videoCache = GM_getValue(KEY, {}) || {};
    const channelCache = GM_getValue(CHANNEL_KEY, {}) || {};
    // Persistent channel -> avatar URL index; decoded image data stays in the current tab.
    const avatarByChannel = GM_getValue(AVATAR_KEY, {}) || {};
    const avatarAssets = new Map();
    const AVATAR_MEMORY_LIMIT = 80;
    const pending = new Map(), channelPending = new Map(), failures = new Map();
    const queue = [];
    let running = 0, storeCache = null, storeOwner = null, debounce = null;

    const isVideo = id => typeof id === 'string' && VIDEO.test(id);
    const isChannel = id => typeof id === 'string' && CHANNEL.test(id);
    const validName = s => typeof s === 'string' && !!s.trim() &&
        s.length < 180 && !isVideo(s.trim()) && !isChannel(s.trim()) && s.trim() !== 'YouTube';
    const validTitle = (s,id) => typeof s === 'string' && !!s.trim() &&
        s.length < 300 && s.trim() !== id && s.trim() !== 'YouTube';

    function imageUrl(raw) {
        if (!raw || typeof raw !== 'string') return null;
        try {
            const normalized = raw.replace(/&amp;/g, '&').trim();
            const u = new URL(normalized.startsWith('//') ? 'https:' + normalized : normalized);
            return u.protocol === 'https:' &&
                ['yt3.googleusercontent.com','yt3.ggpht.com','yt3.google.com','lh3.googleusercontent.com'].includes(u.hostname)
                ? u.href : null;
        } catch { return null; }
    }
    function channelUrl(raw) {
        if (!raw || typeof raw !== 'string') return null;
        try {
            const u = new URL(raw, 'https://www.youtube.com');
            if (!['youtube.com','www.youtube.com'].includes(u.hostname)) return null;
            if (!/^\/(?:channel\/UC[\w-]{22}|@[^/?#]+|c\/[^/?#]+|user\/[^/?#]+)/.test(u.pathname)) return null;
            return 'https://www.youtube.com' + u.pathname;
        } catch { return null; }
    }
    function readString(s) {
        try { return JSON.parse('"' + s + '"'); }
        catch { return s.replace(/\\\//g, '/'); }
    }
    function field(html, re) {
        const m = html && html.match(re);
        return m ? readString(m[1]) : null;
    }
    // Only parse JSON data; never evaluate remote webpage scripts.
    function jsonObject(html, marker) {
        const startMarker = html.indexOf(marker);
        if (startMarker < 0) return null;
        const start = html.indexOf('{', startMarker + marker.length);
        if (start < 0 || start - startMarker > 25) return null;
        let depth = 0, string = false, escape = false;
        for (let i = start; i < Math.min(html.length, start + 250000); i++) {
            const c = html[i];
            if (string) {
                if (escape) escape = false;
                else if (c === '\\') escape = true;
                else if (c === '"') string = false;
            } else if (c === '"') string = true;
            else if (c === '{') depth++;
            else if (c === '}' && --depth === 0) {
                try { return JSON.parse(html.slice(start, i + 1)); }
                catch { return null; }
            }
        }
        return null;
    }
    function parseWatch(html, id) {
        const out = {};
        const details = jsonObject(html, '"videoDetails"');
        if (details && details.videoId === id) {
            if (validTitle(details.title,id)) out.title = details.title.trim();
            if (validName(details.author)) out.name = details.author.trim();
            if (isChannel(details.channelId)) out.channelId = details.channelId;
        }
        if (!out.channelId) {
            const meta = field(html, /<meta\b[^>]*itemprop=["']channelId["'][^>]*content=["'](UC[\w-]{22})["']/i);
            if (isChannel(meta)) out.channelId = meta;
        }
        if (!out.name) {
            const owner = field(html, /"ownerChannelName"\s*:\s*"((?:\\.|[^"\\])*)"/);
            if (validName(owner)) out.name = owner.trim();
        }
        // Restrict image lookup to the video owner, not random chat/comment avatars.
        const firstThumb = obj => {
            const thumbs = obj?.thumbnail?.thumbnails || obj?.avatar?.thumbnails;
            if (!Array.isArray(thumbs)) return null;
            for (const item of thumbs) {
                const avatar = imageUrl(item?.url);
                if (avatar) return avatar;
            }
            return null;
        };
        const ownerObj = jsonObject(html, '"videoOwnerRenderer"') ||
            jsonObject(html, '"slimOwnerRenderer"');
        out.avatar = firstThumb(ownerObj);
        if (!out.avatar) {
            const metaObj = jsonObject(html, '"channelMetadataRenderer"');
            if (!out.channelId && isChannel(metaObj?.externalId)) out.channelId = metaObj.externalId;
            if (!out.channelId || metaObj?.externalId === out.channelId)
                out.avatar = firstThumb(metaObj);
        }
        if (!out.avatar) {
            for (const marker of ['"videoOwnerRenderer"', '"slimOwnerRenderer"']) {
                const ownerAt = html.indexOf(marker);
                if (ownerAt < 0) continue;
                const section = html.slice(ownerAt, ownerAt + 32000);
                for (const m of section.matchAll(/"url"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
                    const avatar = imageUrl(readString(m[1]));
                    if (avatar) { out.avatar = avatar; break; }
                }
                if (out.avatar) break;
            }
        }
        if (!out.avatar) delete out.avatar;
        return out;
    }
    function parseChannel(html) {
        const result = {};
        const id = field(html, /<meta\b[^>]*itemprop=["']channelId["'][^>]*content=["'](UC[\w-]{22})["']/i) ||
            field(html, /"externalId"\s*:\s*"(UC[\w-]{22})"/);
        if (isChannel(id)) result.channelId = id;
        for (const meta of html.match(/<meta\b[^>]*>/gi) || []) {
            if (!/(?:name|property)=["'](?:og:image|twitter:image)["']/i.test(meta)) continue;
            const avatar = imageUrl(field(meta, /content=["']([^"']+)["']/i));
            if (avatar) { result.avatar = avatar; break; }
        }
        if (!result.avatar) {
            for (const link of html.match(/<link\b[^>]*>/gi) || []) {
                if (!/rel=["']image_src["']/i.test(link)) continue;
                const avatar = imageUrl(field(link, /href=["']([^"']+)["']/i));
                if (avatar) { result.avatar = avatar; break; }
            }
        }
        if (!result.avatar) {
            const metaObj = jsonObject(html, '"channelMetadataRenderer"');
            const thumbs = metaObj?.avatar?.thumbnails;
            if (Array.isArray(thumbs)) {
                for (const item of thumbs) {
                    const avatar = imageUrl(item?.url);
                    if (avatar) { result.avatar = avatar; break; }
                }
            }
        }
        return result;
    }
    const lastFetchLog = [];
    function noteFetch(url, status, extra = '') {
        let label = 'req';
        try {
            const u = new URL(url, location.href);
            const path = u.pathname.includes('/oembed') ? 'oembed' :
                u.pathname.includes('/api/v2/channels/') ? 'hd-ch' :
                u.pathname.includes('/channel/') ? 'ch' :
                u.pathname.includes('/watch') ? 'watch' : 'other';
            label = u.hostname.replace(/^www\./, '').split('.')[0] + ':' + path;
        } catch {}
        lastFetchLog.push(label + '=' + status + (extra ? '(' + extra + ')' : ''));
        if (lastFetchLog.length > 6) lastFetchLog.shift();
    }
    function fetchText(url) {
        return new Promise(resolve => {
            const finish = (text, status, extra) => {
                noteFetch(url, status, extra);
                resolve(text);
            };
            const tryOembedFetch = () => {
                if (!url.includes('/oembed') || typeof fetch !== 'function') {
                    finish(null, 'err');
                    return;
                }
                fetch(url).then(res => res.ok ? res.text().then(t => finish(t, 'fetch:' + res.status, 'len=' + t.length)) :
                    finish(null, 'fetch:' + res.status)).catch(() => finish(null, 'err'));
            };
            if (typeof GM_xmlhttpRequest !== 'function') {
                tryOembedFetch();
                return;
            }
            try {
                GM_xmlhttpRequest({
                    method:'GET',url,timeout:15000,
                    onload:r=>{
                        const ok = r.status >= 200 && r.status < 300;
                        const text = ok ? (r.responseText || '') : '';
                        const consent = ok && /consent\.youtube\.com|Before you continue to YouTube/i.test(text);
                        if (ok && text) finish(text, r.status, consent ? 'consent' : 'len=' + text.length);
                        else finish(null, r.status, text ? 'empty' : '');
                    },
                    onerror:()=>tryOembedFetch(),
                    ontimeout:()=>finish(null, 'timeout')
                });
            } catch {
                tryOembedFetch();
            }
        });
    }
    function rememberAvatar(channelId, url, updated = Date.now()) {
        const avatar = imageUrl(url);
        if (!isChannel(channelId) || !avatar) return;
        const previous = avatarByChannel[channelId];
        if (previous?.url === avatar || (previous?.updated || 0) > updated) return;
        avatarByChannel[channelId] = { url: avatar, updated };
        GM_setValue(AVATAR_KEY, avatarByChannel);
    }
    function avatarFor(video) {
        if (!isVideo(video?.id)) return null;
        const metadata = videoCache[video.id] || {};
        const channelId = isChannel(video.channel?.id) ? video.channel.id : metadata.channelId;
        // Prefer the newest channel-level avatar across multiple streams.
        return (isChannel(channelId) ? imageUrl(avatarByChannel[channelId]?.url) : null) ||
            (!isChannel(metadata.channelId) || metadata.channelId===channelId ? imageUrl(metadata.avatar) : null);
    }
    function saveVideo(id, data) {
        videoCache[id] = { ...data, updated: Date.now() };
        GM_setValue(KEY,videoCache);
        rememberAvatar(data.channelId, data.avatar, videoCache[id].updated);
        preloadAvatar(avatarByChannel[data.channelId]?.url || data.avatar);
    }
    function saveChannel(url, data) {
        // Channel entries may be shared by live and archived videos. Never
        // put a per-video title, status, or chat state into that shared record.
        channelCache[url] = { name:data.name, channelId:data.channelId,
            avatar:data.avatar, updated: Date.now() };
        GM_setValue(CHANNEL_KEY,channelCache);
        rememberAvatar(data.channelId, data.avatar, channelCache[url].updated);
    }
    function legacyName(id) {
        for (const k of ['hcc_channel_names_v24','holodex_channel_name_v24',
            'holodex_channel_name_v23','hyperchat_video_cache_v21',
            'hyperchat_name_fix_v22_cache']) {
            const item = (GM_getValue(k,{}) || {})[id];
            const name = typeof item === 'string' ? item : (item?.name || item?.channelName);
            if (validName(name)) return name.trim();
        }
        return null;
    }
    async function readHolodexChannel(channelId) {
        if (!isChannel(channelId) || typeof fetch !== 'function') return null;
        try {
            const res = await fetch('/api/v2/channels/' + encodeURIComponent(channelId));
            noteFetch('https://holodex.net/api/v2/channels/' + channelId, res.status);
            if (!res.ok) return null;
            const data = await res.json();
            const avatar = imageUrl(data?.photo);
            return avatar ? { channelId, name: validName(data?.name) ? data.name.trim() : undefined, avatar } : null;
        } catch {
            noteFetch('https://holodex.net/api/v2/channels/' + channelId, 'err');
            return null;
        }
    }
    function readChannel(url) {
        if (!url) return Promise.resolve({});
        if (channelCache[url]?.avatar && Date.now() - channelCache[url].updated < CACHE_AGE)
            return Promise.resolve(channelCache[url]);
        if (channelPending.has(url)) return channelPending.get(url);
        const task = (async () => {
            const urlChannel = url.match(/\/channel\/(UC[\w-]{22})/)?.[1];
            if (isChannel(urlChannel)) {
                const hd = await readHolodexChannel(urlChannel);
                if (hd?.avatar) { saveChannel(url, hd); return hd; }
            }
            const urls = [url];
            if (url.startsWith('https://www.youtube.com/'))
                urls.push(url.replace('https://www.youtube.com/', 'https://m.youtube.com/'));
            let best = {};
            for (const targetUrl of urls) {
                const html = await fetchText(targetUrl);
                if (!html) continue;
                const parsed = parseChannel(html);
                if (!isChannel(parsed.channelId) && isChannel(urlChannel)) parsed.channelId = urlChannel;
                if (parsed.avatar || parsed.channelId) best = { ...best, ...parsed };
                if (best.avatar && isChannel(best.channelId)) break;
            }
            if (best.avatar || best.channelId) saveChannel(url, best);
            return best;
        })().finally(()=>channelPending.delete(url));
        channelPending.set(url,task);
        return task;
    }
    async function download(id, video) {
        const out = { ...(videoCache[id] || {}) };
        if (!validName(out.name)) out.name = legacyName(id);
        if (!validTitle(out.title,id) && validTitle(video?.title,id) &&
            video.title !== video?.channel?.name) out.title = video.title;
        if (!isChannel(out.channelId) && isChannel(video?.channel?.id))
            out.channelId = video.channel.id;
        for (const watchUrl of [
            'https://www.youtube.com/watch?v=' + id,
            'https://m.youtube.com/watch?v=' + id
        ]) {
            const watch = await fetchText(watchUrl);
            if (watch) Object.assign(out, parseWatch(watch, id));
            if (isChannel(out.channelId) && imageUrl(out.avatar)) break;
        }

        if (!validTitle(out.title,id) || !validName(out.name) ||
            (!out.channelId && !out.avatar)) {
            const url = 'https://www.youtube.com/oembed?format=json&url=' +
                encodeURIComponent('https://www.youtube.com/watch?v=' + id);
            const response = await fetchText(url);
            if (response) {
                try {
                    const data = JSON.parse(response);
                    if (validTitle(data.title,id)) out.title = data.title.trim();
                    if (validName(data.author_name)) out.name = data.author_name.trim();
                    out.channelUrl = channelUrl(data.author_url) || out.channelUrl;
                } catch {}
            }
        }

        if (!out.avatar || !isChannel(out.channelId)) {
            const url = isChannel(out.channelId)
                ? 'https://www.youtube.com/channel/' + out.channelId : out.channelUrl;
            const channel = await readChannel(url);
            if (channel.avatar) out.avatar = channel.avatar;
            if (!isChannel(out.channelId) && isChannel(channel.channelId))
                out.channelId = channel.channelId;
        }
        if (!validTitle(out.title,id)) delete out.title;
        if (!validName(out.name)) delete out.name;
        if (!isChannel(out.channelId)) delete out.channelId;
        out.avatar = imageUrl(out.avatar);
        if (!out.title && !out.name && !out.channelId && !out.avatar) return null;
        saveVideo(id,out);
        return out;
    }
    function advanceQueue() {
        while (running < 2 && queue.length) {
            const task = queue.shift();
            running++;
            Promise.resolve().then(task.run)
                .then(task.resolve,task.reject)
                .finally(()=>{running--;advanceQueue();});
        }
    }
    function requestVideo(id,video) {
        const cached = videoCache[id];
        const complete = cached && validTitle(cached.title,id) &&
            validName(cached.name) && isChannel(cached.channelId) && imageUrl(cached.avatar);
        const hasAvatarOrChannel = cached && (imageUrl(cached.avatar) || isChannel(cached.channelId));
        if (cached && Date.now() - cached.updated < (complete ? CACHE_AGE : (hasAvatarOrChannel ? INCOMPLETE_AGE : 120000)))
            return Promise.resolve(cached);
        if (pending.has(id)) return pending.get(id);
        if (failures.has(id) && Date.now() - failures.get(id) < 600000)
            return Promise.resolve(cached || null);
        const task = new Promise((resolve,reject)=>{
            queue.push({run:()=>download(id,video),resolve,reject});
            advanceQueue();
        }).then(info=>{
            if (info) failures.delete(id); else failures.set(id,Date.now());
            return info || cached || null;
        }).catch(()=>{
            failures.set(id,Date.now());return cached || null;
        }).finally(()=>pending.delete(id));
        pending.set(id,task);
        return task;
    }

    // Holodex Vue 2/Vuex state is shared by the chat, video and both dialogs.
    function findVue(el,name) {
        for (let depth=0;el && depth<12;el=el.parentElement,depth++) {
            let vm=el.__vue__;
            for (let i=0;vm && i<30;vm=vm.$parent,i++)
                if ((!name || vm.$options?.name===name) && vm.$store) return vm;
        }
        return null;
    }
    function store() {
        if (storeCache?.state?.multiview?.layoutContent &&
            storeOwner?.$store===storeCache && !storeOwner._isDestroyed) return storeCache;
        storeCache=null;storeOwner=null;
        for (const selector of ['#app','.multiview','.tabbed-chat-select',
            '.layout-preview','.media-controls-list','.mv-cell']) {
            const el=doc.querySelector(selector);
            const vm=el && findVue(el);
            if (!vm?._isDestroyed && vm?.$store?.state?.multiview?.layoutContent) {
                storeCache=vm.$store;storeOwner=vm;return storeCache;
            }
        }
        return null;
    }
    function writeStore(s,id,info) {
        const owner=storeOwner;
        // Do not invoke Holodex's bulk setVideoData mutation: it replaces video
        // objects and marks OTHER incomplete videos noData. A reactive setter
        // from this store's live Vue component can fill only the allowed fields.
        if (!s || !isVideo(id) || !info || owner?.$store!==s || owner._isDestroyed ||
            typeof owner.$set!=='function' || s.strict===true) return;
        const values=Object.values(s.state.multiview.layoutContent||{});
        // Resolve current objects when the request finishes, never write back
        // the captured snapshot from before a chat switch or native refresh.
        const videos=new Set(values.filter(x=>x?.type==='video' && x.video?.id===id).map(x=>x.video));
        for (const video of videos) {
            const channel=video.channel;
            if (channel!=null && (typeof channel!=='object' || Array.isArray(channel))) continue;
            const oldName=channel?.name, updates=[];
            if (!validName(oldName) && validName(info.name)) updates.push(['name',info.name.trim()]);
            if (!isChannel(channel?.id) && isChannel(info.channelId)) updates.push(['id',info.channelId]);
            const preference=s.state.settings?.nameProperty;
            if (['english_name','native_name'].includes(preference) &&
                !validName(channel?.[preference]) && validName(info.name)) {
                updates.push([preference,info.name.trim()]);
            }
            const needsTitle=(!validTitle(video.title,id) || video.title===oldName) && validTitle(info.title,id);
            if (!updates.length && !needsTitle) continue;
            try {
                if (updates.length && !channel) owner.$set(video,'channel',{});
                for (const [key,value] of updates) owner.$set(video.channel,key,value);
                if (needsTitle && video.title!==info.title.trim()) owner.$set(video,'title',info.title.trim());
            } catch (e) { console.warn('[Holodex Metadata Fix] Reactive update skipped',e); }
        }
    }

    // Vuex may expose a stale/cloned active video while layoutContent holds a
    // different object for the same ID. ChatCell's strict identity lookup then
    // makes currentTime throw, aborting render before WatchLiveChat can switch.
    const guardedChats=new WeakSet();
    function resolveChatVideoCell(chat) {
        const video=chat.currentVideo,layout=chat.layoutContent||{};
        if (!video) return undefined;
        const keys=Object.keys(layout).filter(key=>layout[key]?.type==='video');
        return keys.find(key=>layout[key].video===video) ??
            (isVideo(video.id)?keys.find(key=>layout[key].video?.id===video.id):undefined);
    }
    function guardChatProgress(chat) {
        if (!chat || chat._isDestroyed || guardedChats.has(chat) ||
            chat.$options?.name!=='ChatCell') return false;
        const watchers=chat._computedWatchers;
        const cell=watchers?.videoCellId,time=watchers?.currentTime;
        if (typeof cell?.getter!=='function' || typeof time?.getter!=='function' ||
            typeof cell.update!=='function' || typeof time.update!=='function' ||
            typeof chat.$forceUpdate!=='function') return false;
        let broken=false;
        try {
            const key=chat.videoCellId;
            broken=!!chat.currentVideo && !chat.layoutContent?.[key];
            void chat.currentTime;
        } catch { broken=true; }
        if (!broken) return false;
        // Patch only this affected Vue 2 instance's two read-only computed
        // getters. Never replace videos, selection, status, or iframe URLs.
        const nativeCell=cell.getter,nativeTime=time.getter;
        cell.getter=function() {
            try {
                const key=nativeCell.call(this,this);
                const row=this.layoutContent?.[key],video=this.currentVideo;
                if (row?.type==='video' && video && row.video?.id===video.id) return key;
            } catch {}
            return resolveChatVideoCell(this);
        };
        time.getter=function() {
            // Establish dependencies even when the native lookup used to throw.
            const key=this.videoCellId,row=this.layoutContent?.[key];
            if (!row || !this.currentVideo) return 0;
            try { return nativeTime.call(this,this); }
            catch { return typeof row.currentTime==='number'&&Number.isFinite(row.currentTime)?row.currentTime:0; }
        };
        guardedChats.add(chat);cell.update();time.update();chat.$forceUpdate();
        return true;
    }
    function guardChatCells() {
        for (const node of doc.querySelectorAll('.tabbed-chat-select')) {
            const chat=findVue(node,'ChatCell');
            if (chat) guardChatProgress(chat);
        }
    }

    // Official Holodex ChannelImg assumes /statics/channelImg/UC.../50.png exists.
    // For unindexed channels overlay the ACTUAL YouTube channel portrait.
    GM_addStyle(
        '.layout-preview .grabbable{position:relative!important}' +
        '.layout-preview .hcnf-avatar{position:absolute;top:50%;left:50%;' +
        'transform:translate(-50%,-50%);width:40px;height:40px;z-index:4;' +
        'border-radius:50%;object-fit:cover;pointer-events:none}' +
        '.media-controls-list .v-list-item__avatar,.media-controls-list .v-avatar{position:relative}' +
        '.media-controls-list .hcnf-avatar{position:absolute;inset:0;width:100%;' +
        'height:100%;z-index:4;border-radius:50%;object-fit:cover;pointer-events:none}' +
        '.hcnf-avatar:not(.loaded){visibility:hidden}'
    );
    // Keep one decoded image in memory per unique URL (shared across videos of a channel).
    // This avoids recreating a network request on each dialog opening in the same tab.
    function preloadAvatar(url) {
        const avatar = imageUrl(url);
        if (!avatar) return null;
        let asset = avatarAssets.get(avatar);
        if (asset && !(asset.state === 'error' && Date.now() - asset.failedAt > 600000)) {
            asset.used = Date.now();
            return asset;
        }
        if (asset) avatarAssets.delete(avatar);
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.decoding = 'async';
        asset = { img, state: 'loading', used: Date.now(), failedAt: 0 };
        avatarAssets.set(avatar, asset);
        img.onload = async () => {
            if (asset.state !== 'loading') return;
            if (typeof img.decode === 'function') {
                try {
                    await Promise.race([
                        img.decode(),
                        new Promise(resolve => setTimeout(resolve, 1500))
                    ]);
                } catch {}
            }
            if (img.naturalWidth > 0) {
                asset.state = 'ready';
                schedule(20);
            } else {
                asset.state = 'error';
                asset.failedAt = Date.now();
            }
        };
        img.onerror = () => {
            asset.state = 'error';
            asset.failedAt = Date.now();
        };
        img.src = avatar;
        if (avatarAssets.size > AVATAR_MEMORY_LIMIT) {
            const oldest = [...avatarAssets.entries()]
                .filter(([key, value]) => key !== avatar && value.state !== 'loading')
                .sort((a, b) => a[1].used - b[1].used);
            for (const [key] of oldest.slice(0, avatarAssets.size - AVATAR_MEMORY_LIMIT))
                avatarAssets.delete(key);
        }
        return asset;
    }
    function showAvatar(target,id,url) {
        if (!target || (!isVideo(id) && !isChannel(id))) return;
        const avatar = imageUrl(url);
        const existing = [...target.querySelectorAll(':scope > img.hcnf-avatar')];
        // The row can be recycled for a DIFFERENT channel. Never leave its old avatar visible.
        for (const el of existing) if (el.dataset.videoId !== id) el.remove();
        if (!avatar) return;
        const already = existing.find(el => el.isConnected &&
            el.dataset.videoId === id && el.dataset.avatarUrl === avatar);
        if (already) return;
        const asset = preloadAvatar(avatar);
        // Keep the old image from the SAME video visible until the replacement is decoded.
        if (asset?.state !== 'ready') return;
        const img = doc.createElement('img');
        img.className = 'hcnf-avatar';
        img.alt = '频道头像';
        img.decoding = 'async';
        img.loading = 'eager';
        img.referrerPolicy = 'no-referrer';
        img.dataset.videoId = id;
        img.dataset.avatarUrl = avatar;
        const finish = () => {
            if (!img.isConnected) return;
            img.classList.add('loaded');
            for (const old of target.querySelectorAll(':scope > img.hcnf-avatar'))
                if (old !== img) old.remove();
        };
        img.onload = finish;
        img.onerror = () => img.remove();
        img.src = avatar;
        target.appendChild(img);
        if (img.complete && img.naturalWidth > 0) finish();
    }
    function fixLayout(s) {
        const layout=s?.state.multiview.layout||[];
        const contents=s?.state.multiview.layoutContent||{};
        for (const preview of doc.querySelectorAll('.layout-preview')) {
            if (!preview.getClientRects().length) continue;
            const cells=[...preview.querySelectorAll(':scope > .layout-preview-cell')];
            if (cells.length!==layout.length) continue;
            layout.forEach((item,i)=>{
                const record=contents[item.i];
                const video=record?.type==='video' && record.video;
                if (isVideo(video?.id))
                    showAvatar(cells[i].querySelector('.grabbable'), video.id, avatarFor(video));
            });
        }
    }
    function rowIdentity(row) {
        const avatarWrap = row.querySelector?.('.v-list-item__avatar') ||
            row.querySelector?.('.v-avatar');
        let channelId = null, videoId = null;
        if (avatarWrap) {
            const cVue = findVue(avatarWrap, 'ChannelImg');
            if (isChannel(cVue?.channel?.id)) channelId = cVue.channel.id;
            if (!channelId && isChannel(cVue?.$props?.channel?.id)) channelId = cVue.$props.channel.id;
            if (!channelId && isChannel(cVue?.channelId)) channelId = cVue.channelId;
            if (!channelId) {
                for (const el of [avatarWrap, ...(avatarWrap.querySelectorAll?.('a[href],img[src],[style]') || [])]) {
                    const attr = (el.getAttribute?.('href') || '') + ' ' +
                        (el.getAttribute?.('src') || '') + ' ' +
                        (el.getAttribute?.('style') || '');
                    const m = attr.match(/(?:\/channel\/|\/channelImg\/)(UC[\w-]{22})/);
                    if (m && isChannel(m[1])) { channelId = m[1]; break; }
                }
            }
        }
        for (const el of [row, ...(row.querySelectorAll?.('a[href]') || [])]) {
            const href = el.getAttribute?.('href') || '';
            const m = href.match(/(?:\/watch\/|[?&]v=)([\w-]{11})/);
            if (m && isVideo(m[1])) { videoId = m[1]; break; }
        }
        if (!channelId || !videoId) {
            const rVue = row.__vue__;
            for (let vm = rVue, depth = 0; vm && depth < 4; vm = vm.$parent, depth++) {
                if (!videoId && isVideo(vm.video?.id)) videoId = vm.video.id;
                if (!channelId && isChannel(vm.video?.channel?.id)) channelId = vm.video.channel.id;
                if (!channelId && isChannel(vm.channel?.id)) channelId = vm.channel.id;
            }
        }
        return { channelId, videoId };
    }
    function fixMedia(s) {
        const contents = Object.values(s?.state?.multiview?.layoutContent || {})
            .filter(cell => cell?.type === 'video' && isVideo(cell.video?.id))
            .map(cell => cell.video);
        for (const list of doc.querySelectorAll('.media-controls-list')) {
            if (!list.getClientRects().length) continue;
            const vm = findVue(list, 'MediaControls');
            const rawCells = vm?.cells || vm?.$parent?.$refs?.videoCell || [];
            const videos = rawCells.map(c => c?.video).filter(v => isVideo(v?.id));
            const rows = [...(list.querySelectorAll?.('.v-list-item') || list.children || [])]
                .filter(row => row.classList?.contains('v-list-item') &&
                    (row.querySelector('.v-list-item__avatar') || row.querySelector('.v-avatar')));
            if (!rows.length) continue;
            const canUseIndex = videos.length > 0 && videos.length === rows.length;
            rows.forEach((row, i) => {
                const avatarWrap = row.querySelector('.v-list-item__avatar') || row.querySelector('.v-avatar');
                const titleEl = row.querySelector('.v-list-item__title');
                const titleText = titleEl?.textContent?.trim() || '';
                const identity = rowIdentity(row);
                let video = (canUseIndex ? videos[i] : null) ||
                    (identity.videoId ? contents.find(v => v.id === identity.videoId) : null) ||
                    null;
                if (!video && identity.channelId) {
                    const byChannel = contents.filter(v =>
                        v.channel?.id === identity.channelId ||
                        videoCache[v.id]?.channelId === identity.channelId);
                    if (byChannel.length === 1) video = byChannel[0];
                }
                if (!video && titleText && contents.length) {
                    const byTitle = contents.filter(v => {
                        const cached = videoCache[v.id];
                        return v.title?.trim() === titleText ||
                            cached?.title?.trim() === titleText ||
                            v.id === titleText;
                    });
                    if (byTitle.length === 1) video = byTitle[0];
                }
                const videoId = video?.id || identity.videoId;
                const channelId = (isChannel(video?.channel?.id) ? video.channel.id : null) ||
                    (isChannel(identity.channelId) ? identity.channelId : null) ||
                    (videoId && isChannel(videoCache[videoId]?.channelId) ? videoCache[videoId].channelId : null);
                const avatarUrl = (video ? avatarFor(video) : null) ||
                    (isChannel(channelId) ? imageUrl(avatarByChannel[channelId]?.url) : null);
                const key = isVideo(videoId) ? videoId : (isChannel(channelId) ? channelId : null);
                if (key && avatarUrl) {
                    showAvatar(avatarWrap, key, avatarUrl);
                } else if (isChannel(channelId) && !avatarUrl &&
                    !(failures.has(channelId) && Date.now() - failures.get(channelId) < 600000)) {
                    readChannel('https://www.youtube.com/channel/' + channelId).then(parsed => {
                        if (parsed?.avatar) {
                            rememberAvatar(channelId, parsed.avatar);
                            failures.delete(channelId);
                            schedule(40);
                        } else {
                            failures.set(channelId, Date.now());
                        }
                    });
                }
                if (video && isVideo(video.id)) {
                    const data = videoCache[video.id];
                    if (titleEl && validTitle(data?.title, video.id) &&
                        [video.id, video.channel?.name].includes(titleText))
                        titleEl.textContent = data.title;
                }
            });
        }
    }
    function chatSwitchConclusion(record,current) {
        const inputs=record.events.filter(e=>e.kind==='input');
        const last=inputs[inputs.length-1];
        if (!current.chatFound || !current.selectFound) return '组件未完整识别，暂不能判断切换阶段';
        if (!last) return '未记录到下拉框 input 事件；请先开始诊断，再选择另一条视频';
        const target=event=>(event.snapshot?.videos||record.initial.videos).find(v=>
            String(v.index)===String(event.value) || v.id===event.value)?.id;
        const expected=target(last);
        if (!isVideo(expected)) return '选项值无法映射到视频，请查看选项值与视频列表';
        if (expected===record.initial.videoId && !inputs.some(e=>isVideo(target(e))&&target(e)!==record.initial.videoId))
            return '本次选中的仍是原视频；请根据视频 ID 选择另一条';
        if (current.videoId!==expected) {
            if (String(current.tab)!==String(last.value)) return '第1步：已发出选择事件，但聊天 currentTab 没有保持目标值（可能未更新或被重置）';
            return '第2步：currentTab 已变化，但 currentVideo 没有对应到目标视频';
        }
        if (isVideo(current.watchVideoId) && current.watchVideoId!==expected) return '第3步：聊天模型已切换，但 WatchLiveChat 仍绑定旧视频';
        const known=current.frames.filter(f=>isVideo(f.id)&&f.visible!==false);
        if (!known.length) return '第3步：模型已切换，尚未识别到带视频 ID 的聊天 iframe';
        if (!known.some(f=>f.id===expected)) return '第3步：模型已切换，但聊天 iframe 地址仍是旧视频';
        return '选择事件、聊天模型和外层 iframe 视频 ID 一致；若内容仍不变，应继续检查 iframe 内部／HyperChat 显示层';
    }
    function createChatSwitchDiagnostics() {
        let records=[],cleanups=[],startedAt=0,active=false,stopReason='尚未开始';
        const read=(fn,fallback=null)=>{try{return fn()??fallback;}catch{return fallback;}};
        const scalar=value=>typeof value==='number'&&Number.isFinite(value)?value:
            typeof value==='string'&&(isVideo(value)||/^\d{1,5}$/.test(value))?value:'未提供';
        const id=value=>isVideo(value)?value:'未提供';
        const named=(component,name)=>String(component?.$options?.name||'').replace(/[-_]/g,'').toLowerCase()===name;
        function ancestor(node,name) {
            for(let depth=0;node&&depth<12;node=node.parentElement,depth++) {
                let component=read(()=>node.__vue__);
                for(let n=0;component&&n<30;component=component.$parent,n++)
                    if(named(component,name))return component;
            }
            return null;
        }
        function watchComponent(root) {
            const pending=[root],seen=new Set();
            for(let i=0;i<pending.length&&i<80;i++) {
                const component=pending[i];if(!component||component._isDestroyed||seen.has(component))continue;seen.add(component);
                if(named(component,'watchlivechat'))return component;
                const children=read(()=>component.$children,[]);if(Array.isArray(children))pending.push(...children.slice(0,30));
            }
            return null;
        }
        function snapshot(record) {
            const chat=record.chat,select=record.select;
            const videos=read(()=>chat.activeVideos,[]),items=read(()=>select.items,[]);
            const watch=watchComponent(chat);
            const frames=read(()=>[...record.cell.querySelectorAll('iframe')],[]).slice(0,8).map(frame=>{
                const style=read(()=>doc.defaultView.getComputedStyle(frame));
                const visible=typeof frame.getClientRects==='function'?
                    read(()=>frame.getClientRects().length>0&&style?.display!=='none'&&style?.visibility!=='hidden'):null;
                const url=read(()=>new URL(frame.getAttribute('src'),location.href));
                if(!url)return {kind:'未识别',id:'未提供',visible};
                const youtube=/^(www\.|m\.)?youtube\.com$/.test(url.hostname);
                return {kind:youtube?(['/live_chat','/live_chat_replay','/redirect_replay_chat'].includes(url.pathname)?url.pathname:'YouTube其他页面'):
                    /(chrome|moz)-extension:/.test(url.protocol)?'扩展 iframe':'其他 iframe',
                    id:youtube?id(url.searchParams.get('v')):'未提供',visible};
            });
            // Probe only render dependencies, retaining error names rather than
            // arbitrary exception messages that could contain page data.
            const dependencies={};
            for(const key of ['videoCellId','currentTime','channels']) {
                try {
                    const value=chat?.[key];
                    dependencies[key]={ok:true,value:key==='channels'?(Array.isArray(value)?value.length:null):
                        key==='currentTime'?(typeof value==='number'&&Number.isFinite(value)?value:null):
                        (typeof value==='string'?value.slice(0,32):null)};
                } catch(error) { dependencies[key]={ok:false,error:['TypeError','ReferenceError','RangeError'].includes(error?.name)?error.name:'Error'}; }
            }
            const current=read(()=>chat.currentVideo);
            const layout=read(()=>chat.layoutContent);
            const identityMatches=layout&&current?read(()=>Object.values(layout).filter(row=>row?.video===current).length):null;
            return {dependencies,identityMatches,chatFound:!!chat&&!chat._isDestroyed,selectFound:!!select&&!select._isDestroyed,tab:scalar(read(()=>chat.currentTab)),
                selectValue:scalar(read(()=>select.internalValue)),videoId:id(read(()=>chat.currentVideo?.id)),
                watchVideoId:id(read(()=>watch.video?.id)),
                videos:Array.isArray(videos)?videos.slice(0,16).map((v,index)=>({index,id:id(v?.id),
                    status:['live','past','upcoming'].includes(v?.status)?v.status:'未知'})):[],
                items:Array.isArray(items)?items.slice(0,16).map(item=>({value:scalar(read(()=>select.getValue(item),item?.value)),
                    text:typeof item?.text==='string'?item.text.slice(0,40):'未提供'})):[],frames};
        }
        function log(record,kind,value=null) {
            if(!active)return;
            record.events.push({ms:Date.now()-startedAt,kind,value:scalar(value),snapshot:snapshot(record)});
            if(record.events.length>30)record.events.shift();
        }
        function stop(reason='已结束') {
            if(!active)return;
            for(const record of records)record.final=snapshot(record);
            active=false;stopReason=reason;
            for(const cleanup of cleanups.splice(0))read(cleanup);
        }
        function start() {
            stop();records=[];startedAt=Date.now();active=true;stopReason='录制中';
            const selectors=[...doc.querySelectorAll('.tabbed-chat-select')].slice(0,8),seen=new Set();
            for(const node of selectors) {
                const chat=ancestor(node,'chatcell');if(chat&&seen.has(chat))continue;if(chat)seen.add(chat);
                const record={chat,select:ancestor(node,'vselect'),cell:node.closest('.cell-content')||node,
                    label:String(read(()=>chat.item?.i,records.length+1)).slice(0,32),events:[]};
                record.initial=snapshot(record);records.push(record);log(record,'开始');
                if(typeof record.select?.$on==='function'&&typeof record.select?.$off==='function') {
                    for(const kind of ['input','change']) {
                        const listener=value=>log(record,kind,value);record.select.$on(kind,listener);
                        cleanups.push(()=>record.select.$off(kind,listener));
                    }
                }
                if(typeof chat?.$watch==='function') {
                    for(const [kind,getter] of [['模型',()=>chat.currentTab],['视频',()=>chat.currentVideo?.id]]) {
                        const remove=read(()=>chat.$watch(getter,value=>log(record,kind,value)));
                        if(typeof remove==='function')cleanups.push(remove);
                    }
                }
                const observer=new MutationObserver(()=>log(record,'iframe'));
                observer.observe(record.cell,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
                cleanups.push(()=>observer.disconnect());
            }
            const timer=setTimeout(()=>stop('已自动结束（2分钟）'),120000);cleanups.push(()=>clearTimeout(timer));
            return records.length;
        }
        function report() {
            if(!startedAt)return '尚未录制。请先从脚本菜单选择“开始聊天切换诊断”，再切换到另一个视频。';
            stop('已结束');
            const lines=['Channel Name Fix '+V+' · 聊天切换诊断',stopReason+'；格子 '+records.length,
                '仅含选择值、公开视频ID及 iframe 类型；不含聊天消息或完整请求地址。'];
            const touched=records.filter(record=>record.events.some(e=>e.kind==='input'));
            for(const record of touched.length?touched:records) {
                const current=record.final;
                lines.push('\n格子 '+record.label+'：'+chatSwitchConclusion(record,current),
                    '视频列表：'+JSON.stringify(current.videos),'下拉选项：'+JSON.stringify(current.items),
                    '起点：'+JSON.stringify(record.initial), '终点：'+JSON.stringify(current));
                for(const event of record.events)lines.push(event.ms+'ms '+event.kind+'='+event.value+
                    '｜选框 '+event.snapshot.selectValue+'｜tab '+event.snapshot.tab+'｜video '+event.snapshot.videoId+
                    '｜组件 '+event.snapshot.watchVideoId+'｜iframe '+JSON.stringify(event.snapshot.frames));
            }
            return lines.join('\n');
        }
        return {start,report,stop};
    }
    function showChatSwitchReport(report) {
        doc.getElementById('hcnf-chat-report')?.remove();
        const dialog=doc.createElement('dialog');dialog.id='hcnf-chat-report';
        dialog.style.cssText='width:min(760px,90vw);max-height:85vh;box-sizing:border-box;padding:16px;background:#20242b;color:#f5faff;border:1px solid #8ca6bd;border-radius:10px;';
        const title=doc.createElement('h3');title.textContent='聊天切换诊断 · '+V;
        const hint=doc.createElement('p');hint.textContent='点击“选中全部”，按 Ctrl+C 复制，再粘贴到对话中。报告不会自动上传。';
        const text=doc.createElement('textarea');text.readOnly=true;text.value=report;text.setAttribute('aria-label','聊天切换诊断报告');
        text.style.cssText='width:100%;height:50vh;box-sizing:border-box;resize:vertical;background:#121820;color:#f5faff;font:13px/1.5 monospace;';
        const select=doc.createElement('button');select.textContent='选中全部';select.type='button';
        select.addEventListener('click',()=>{text.focus();text.select();});
        const close=doc.createElement('button');close.textContent='关闭';close.type='button';close.style.marginLeft='12px';
        close.addEventListener('click',()=>dialog.close());
        dialog.addEventListener('close',()=>dialog.remove(),{once:true});
        dialog.append(title,hint,text,select,close);doc.body.append(dialog);dialog.showModal();
    }
    const chatSwitchTrace=createChatSwitchDiagnostics();
    window.addEventListener('pagehide',()=>chatSwitchTrace.stop('页面离开'),{once:true});
    GM_registerMenuCommand('🔎 开始聊天切换诊断',()=>{
        const count=chatSwitchTrace.start();
        alert(count?'已开始诊断 '+count+' 个聊天格子（最多2分钟）。\n请展开聊天下拉菜单，选择另一条视频，等待几秒，再从脚本菜单选择“查看聊天切换诊断”。':
            '尚未找到聊天选择器。请先打开 Holodex 多视图及聊天栏。');
    });
    GM_registerMenuCommand('📋 查看聊天切换诊断',()=>showChatSwitchReport(chatSwitchTrace.report()));
    let lastPath='';
    function tick() {
        if (!/^\/multiview(?:\/|$)/.test(location.pathname)) return;
        guardChatCells();
        const s=store();
        if (!s) return;
        const contents=Object.values(s.state.multiview.layoutContent||{});
        const videos=new Map();
        for (const cell of contents) {
            const v=cell?.type==='video' && cell.video;
            if (isVideo(v?.id) && v.type!=='twitch') videos.set(v.id,v);
        }
        for (const [id,v] of videos) {
            const cached=videoCache[id];
            if (cached) writeStore(s,id,cached);
            const avatar = avatarFor(v);
            if (avatar) {
                if (cached?.channelId && cached?.avatar)
                    rememberAvatar(cached.channelId, cached.avatar, cached.updated || 0);
                preloadAvatar(avatar);
            }
            const complete=cached && validTitle(cached.title,id) &&
                validName(cached.name) && isChannel(cached.channelId) && imageUrl(cached.avatar);
            const hasAvatarOrChannel=cached && (imageUrl(cached.avatar) || isChannel(cached.channelId));
            const ttl=complete ? CACHE_AGE : (hasAvatarOrChannel ? INCOMPLETE_AGE : 120000);
            const fresh=cached && Date.now()-cached.updated < ttl;
            if (fresh || pending.has(id) ||
                (failures.has(id) && Date.now()-failures.get(id)<600000)) continue;
            requestVideo(id,v).then(data=>{
                if (data) {writeStore(s,id,data);schedule(120);}
            });
        }
        fixLayout(s);fixMedia(s);
    }
    function schedule(ms=150) {
        if (debounce) return;
        debounce=setTimeout(()=>{debounce=null;tick();},ms);
    }

    GM_registerMenuCommand('📊 查看频道资料缓存',()=>{
        const s=store();
        const lines=[
            'Holodex Channel Name Fix '+V,
            '缓存：视频 '+Object.keys(videoCache).length+' / 频道 '+Object.keys(channelCache).length+' / 头像 '+Object.keys(avatarByChannel).length
        ];
        if (s) {
            const videos=Object.values(s.state.multiview.layoutContent||{})
                .filter(c=>c?.type==='video'&&isVideo(c.video?.id)).map(c=>c.video);
            lines.push('\n当前视频（'+videos.length+'）：');
            for (const v of videos.slice(0,8)) {
                const av=avatarFor(v),st=av?(avatarAssets.get(av)?.state||'unloaded'):'none';
                const ch=v.channel?.id||videoCache[v.id]?.channelId||'无ch';
                lines.push(v.id+' | '+String(ch).slice(0,10)+' | av='+(av?'Y':'N')+'('+st+')');
            }
        }
        const lists=[...doc.querySelectorAll('.media-controls-list')];
        lines.push('\n媒体面板（'+lists.length+'）：');
        for (const list of lists) {
            const vm=findVue(list,'MediaControls');
            const items=[...list.querySelectorAll('.v-list-item')].length;
            const avWraps=[...list.querySelectorAll('.v-list-item__avatar,.v-avatar')].length;
            const mounted=[...list.querySelectorAll('img.hcnf-avatar')].length;
            const cells=(vm?.cells||vm?.$parent?.$refs?.videoCell||[]).length;
            lines.push('vis='+list.getClientRects().length+' items='+items+' av='+avWraps+' vmCells='+cells+' mounted='+mounted);
        }
        if (lastFetchLog.length) {
            lines.push('\n最近请求：\n'+lastFetchLog.join('\n'));
        }
        alert(lines.join('\n'));
    });
    GM_registerMenuCommand('🔄 重新获取当前视频资料',()=>{
        const s=store();
        if (s) Object.values(s.state.multiview.layoutContent||{}).forEach(row=>{
            if (row?.type==='video' && isVideo(row.video?.id)) {
                delete videoCache[row.video.id];failures.delete(row.video.id);
            }
        });
        GM_setValue(KEY,videoCache);
        schedule(50);
    });
    GM_registerMenuCommand('🗑 清空频道资料缓存',()=>{
        if (!confirm('清空频道名称、直播标题和频道头像缓存？')) return;
        for (const id of Object.keys(videoCache)) delete videoCache[id];
        for (const id of Object.keys(channelCache)) delete channelCache[id];
        for (const id of Object.keys(avatarByChannel)) delete avatarByChannel[id];
        avatarAssets.clear();
        failures.clear();
        GM_setValue(KEY,videoCache);
        GM_setValue(CHANNEL_KEY,channelCache);
        GM_setValue(AVATAR_KEY,avatarByChannel);
        doc.querySelectorAll('img.hcnf-avatar').forEach(img=>img.remove());
        schedule(50);
    });
    schedule(0);
    [400,1200,3000,6500].forEach(n=>setTimeout(()=>schedule(),n));
    const watcher=new MutationObserver(mutations=>{
        for (const mutation of mutations) {
            // Vuetify often opens an already mounted dialog/menu by toggling CLASS only.
            // Detect that transition instead of waiting for the 4-second safety poll.
            if (mutation.type==='attributes') {
                const node=mutation.target;
                if (node.matches?.('.v-dialog__content,.v-dialog,.v-menu__content,.menuable__content__active,.layout-preview,.media-controls-list') &&
                    (node.classList.contains('v-dialog__content--active') ||
                     node.classList.contains('menuable__content__active') ||
                     node.getClientRects().length)) {
                    schedule(0);return;
                }
                continue;
            }
            for (const n of mutation.addedNodes) {
                if (n.nodeType!==1) continue;
                if (n.matches?.('.layout-preview,.media-controls-list,.mv-cell,.multiview,.v-dialog__content--active,.menuable__content__active') ||
                    n.querySelector?.('.layout-preview,.media-controls-list,.mv-cell,.multiview')) {
                    schedule(0);return;
                }
            }
        }
    });
    watcher.observe(doc.documentElement,{
        childList:true,subtree:true,attributes:true,attributeFilter:['class','style']
    });
    setInterval(()=>{if (!doc.hidden) tick();},4000);
    doc.addEventListener('visibilitychange',()=>{if (!doc.hidden) schedule(80);});
})();
