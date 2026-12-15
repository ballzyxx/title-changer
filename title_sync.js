'use strict';

const path = require('path');
const { installRegistry, findUnicastDir } = require('./relay_registry');

const RECONNECT_MS = 5000;
const PEER_WANT_COOLDOWN_MS = 3000;
const REPUBLISH_COALESCE_MS = 500;
const TC_TITLE_KEY = 'tcTitle';
const TC_NAME_KEY = 'tcName';
const TC_SERVER_KEY = 'tcServerKey';
const TC_WANT_KEY = 'tcWantTitle';

function tryRequire(name, searchPaths) {
    for (const base of searchPaths) {
        try {
            return require(require.resolve(name, { paths: [base] }));
        } catch (_) {}
    }
    return null;
}

function resolveDeps(modDir) {
    const unicastDir = findUnicastDir(modDir);
    const roots = [
        modDir,
        path.join(modDir, 'node_modules'),
        unicastDir,
        path.join(unicastDir, 'node_modules'),
    ];
    return { WebSocketWrapper: tryRequire('ws-wrapper', roots) };
}

function normalizeGameId(id) {
    if (id == null) return null;
    if (typeof id === 'bigint') return id.toString();
    return String(id);
}

function normalizeName(name) {
    if (name == null) return null;
    const s = String(name).trim();
    return s.length ? s.toLowerCase() : null;
}

function unicastModInstalled(modDir) {
    try {
        return require('fs').existsSync(path.join(findUnicastDir(modDir), 'module.json'));
    } catch (_) {
        return false;
    }
}

function argsToLoginArray(args) {
    const out = [];
    for (let i = 1; i < args.length; i++) out.push(args[i]);
    return out;
}

function createTitleSync(mod, options) {
    const { log, getDesiredTitle, onPeerChange, onPeerLeave, onStatusChange } = options;
    const cfg = options.cfg;
    const modDir = options.modDir;
    const registry = installRegistry(modDir);
    const { WebSocketWrapper } = resolveDeps(modDir);
    const hasUnicast = unicastModInstalled(modDir);

    // Without Unicast there is no relay. Every answer below has the same shape as the real one,
    // so the window's Test sync and !title test/debug work (2.9.3 threw on result.checks).
    const unavailableReason = hasUnicast
        ? 'Unicast is installed but its ws-wrapper files are missing. Reinstall Unicast.'
        : 'Unicast is not installed. Live title sync needs Unicast (github.com/ballzyxx/unicast). Your own title still works.';
    const unavailable = {
        available: false,
        connect() { log(`Title sync unavailable: ${unavailableReason}`); },
        disconnect() {},
        refresh() {},
        broadcastTitle() {},
        getPeerTitle() { return null; },
        requestPeerTitle() {},
        announcePresence() { return false; },
        refreshKnownPeers() {},
        schedulePeerRefresh() {},
        isConnected: () => false,
        getDebugInfo: () => ({ mode: 'unavailable', reason: unavailableReason, connected: false, peerCount: 0, peers: [] }),
        runSelfTest() { return { ok: false, reason: 'unavailable', checks: [{ name: 'unicast', ok: false, detail: unavailableReason }] }; },
        destroy() {},
    };

    if (!WebSocketWrapper) return unavailable;

    if (cfg.online === false && onStatusChange) {
        mod.setTimeout(() => onStatusChange('disabled'), 0);
    }

    let bridgeWrapper = null;
    let bridgeHandlers = null;
    let syncEnabled = cfg.online !== false;
    let pollTimer = null;
    let reconnectTimer = null;
    let republishTimer = null;
    let announcedMode = false;
    let lastLocalLoginArgs = null;
    let isRepublishing = false;
    let sessionPublished = false;
    let peerRefreshTimers = [];
    let lastWantReplyAt = 0;
    // What the relay last got from us, so a loading screen doesn't resend an unchanged title.
    // undefined = nothing sent yet this session.
    let publishedTitle;
    let lastEmittedTitle;
    // Unicast's own appearance object for this character. The title keys live in it on purpose:
    // Unicast sometimes sends its whole look to the relay at once, and the title has to survive that.
    let unicastAppearance = null;
    const peerWantAt = new Map();
    const pendingRejoin = new Set();
    const peers = new Map();
    const peersByName = new Map();

    function loginInjector(_wrapper, args) {
        const local = getLocalIdentity();
        if (!local || args.length < 3) return;

        const loginGameId = normalizeGameId(args[1]);
        if (!loginGameId || loginGameId !== local.gameId) return;

        const appearance = args[2];
        if (!appearance || typeof appearance !== 'object') return;

        const title = getDesiredTitle();
        writeTitleKeys(appearance, title, local);
        unicastAppearance = appearance;
        publishedTitle = title;
        lastEmittedTitle = title;

        lastLocalLoginArgs = argsToLoginArray(args);
    }

    function writeTitleKeys(appearance, title, local) {
        if (title == null) {
            delete appearance[TC_TITLE_KEY];
            delete appearance[TC_NAME_KEY];
            delete appearance[TC_SERVER_KEY];
        } else {
            appearance[TC_TITLE_KEY] = title;
            appearance[TC_NAME_KEY] = local.name;
            appearance[TC_SERVER_KEY] = local.serverKey;
        }
    }

    if (global.__tcActiveLoginInjector) {
        registry.unregisterLoginInjector(global.__tcActiveLoginInjector);
    }
    global.__tcActiveLoginInjector = loginInjector;
    registry.registerLoginInjector(loginInjector);

    function emitStatus() {
        if (!onStatusChange) return;
        let status = 'disconnected';
        if (cfg.online === false) status = 'disabled';
        else if (bridgeWrapper?.isConnected) status = 'connected';
        else if (syncEnabled && hasUnicast) status = 'connecting';
        onStatusChange(status);
    }

    function getServerKey() {
        try {
            const sid = mod.serverId != null ? mod.serverId : mod.game?.me?.serverId;
            if (sid == null) return 'unknown-unknown';
            const list = mod.serverList || mod.connection?.metadata?.serverList;
            const name = list?.[sid]?.name ?? 'unknown';
            return `${sid}-${String(name)}`;
        } catch (_) {
            return 'unknown-unknown';
        }
    }

    function getLocalIdentity() {
        const me = mod.game?.me;
        if (!me?.gameId) return null;
        return {
            gameId: normalizeGameId(me.gameId),
            serverKey: getServerKey(),
            name: me.name || 'Unknown',
            title: getDesiredTitle(),
        };
    }

    function peerVisible(peer) {
        if (!peer?.title) return false;
        const local = getLocalIdentity();
        if (!local) return false;
        if (!peer.serverKey) return true;
        return peer.serverKey === local.serverKey;
    }

    function playerNameByGameId(gameId) {
        try {
            if (!mod.game?.players) return null;
            const id = normalizeGameId(gameId);
            for (const player of mod.game.players.values()) {
                if (normalizeGameId(player.gameId) === id) return player.name || null;
            }
        } catch (_) {}
        return null;
    }

    function setPeer(gameId, title, meta, fromLive) {
        const id = normalizeGameId(gameId);
        if (!id) return;

        const local = getLocalIdentity();
        if (local && id === local.gameId) return;

        const n = Number(title);
        if (!Number.isFinite(n) || n <= 0) {
            if (peers.delete(id)) onPeerChange?.(id);
            return;
        }

        const prev = peers.get(id);
        const merged = {
            gameId: id,
            title: n,
            name: meta?.name || prev?.name || playerNameByGameId(id) || 'Unknown',
            serverKey: meta?.serverKey || prev?.serverKey || null,
            live: !!(fromLive || prev?.live),
            liveAt: fromLive ? Date.now() : (prev?.liveAt || 0),
        };
        const changed = !prev || prev.title !== merged.title;
        peers.set(id, merged);
        const nk = normalizeName(merged.name);
        if (nk) peersByName.set(nk, id);
        const force = pendingRejoin.has(id);
        if (force) pendingRejoin.delete(id);
        if (changed || force) onPeerChange?.(id, merged.title, changed || force);
    }

    function onRmUser(gameId) {
        const id = normalizeGameId(gameId);
        if (!id) return;
        peers.delete(id);
        peerWantAt.delete(id);
        pendingRejoin.add(id);
        onPeerLeave?.(id);
    }

    function onPeerAppearance(gameId, data) {
        if (!data || typeof data !== 'object') return;
        const id = normalizeGameId(gameId);
        const prev = id ? peers.get(id) : null;
        const recentlyLive = prev && prev.live && Date.now() - (prev.liveAt || 0) < 15000;
        if (data[TC_TITLE_KEY] == null) {
            // Their relay data no longer has a title ("!title off", or a character without one).
            // A live update that just arrived wins over an older copy of their data.
            if (prev && !recentlyLive && peers.delete(id)) onPeerChange?.(id);
            return;
        }
        const incoming = Number(data[TC_TITLE_KEY]);
        if (recentlyLive && prev.title !== incoming) {
            return;
        }
        setPeer(gameId, data[TC_TITLE_KEY], {
            name: data[TC_NAME_KEY] || data.name,
            serverKey: data[TC_SERVER_KEY],
        }, false);
    }

    // The relay takes updateKey(key, value) and adds the sender's id itself, the same way Unicast
    // sends its own keys. This used to send (gameId, key, value), so the title never arrived and
    // every message made the other players' Unicast redraw this character for nothing.
    function emitTitleKey(local, force) {
        if (!bridgeWrapper?.isConnected || !local) return;
        const title = local.title == null ? null : local.title;
        if (!force && title === lastEmittedTitle) return;
        lastEmittedTitle = title;
        if (unicastAppearance) writeTitleKeys(unicastAppearance, title, local);
        try {
            bridgeWrapper.emit('updateKey', TC_TITLE_KEY, title);
            publishedTitle = title;
        } catch (_) {}
    }

    // Older Title Changer versions still ask with a broadcast; answer them, at most every 2 s.
    function respondToTitleRequest(local) {
        if (!local) return;
        const now = Date.now();
        if (now - lastWantReplyAt < 2000) return;
        lastWantReplyAt = now;
        emitTitleKey(local, true);
    }

    function ingestCachedRelayUsers() {
        const users = registry.getCachedRelayUsers?.() || global.__tcRelayUserCache;
        if (!users || typeof users !== 'object') return;
        for (const [gid, data] of Object.entries(users)) {
            onPeerAppearance(gid, data);
        }
    }

    function handleTitleWantRequest(gameId, key, value) {
        const local = getLocalIdentity();
        if (!local || getDesiredTitle() == null) return false;

        const id = normalizeGameId(gameId);
        const keyId = normalizeGameId(key);

        // Relay rebroadcast: (requesterId, targetId, 'tcWantTitle')
        if (value === TC_WANT_KEY && keyId === local.gameId) {
            respondToTitleRequest(local);
            return true;
        }
        // Direct form: (targetId, 'tcWantTitle', requesterId)
        if (key === TC_WANT_KEY && id === local.gameId) {
            respondToTitleRequest(local);
            return true;
        }
        return false;
    }

    function onBridgeUpdateKey(gameId, key, value) {
        if (handleTitleWantRequest(gameId, key, value)) return;

        const id = normalizeGameId(gameId);

        if (key === TC_TITLE_KEY) {
            try { registry.updateUserKey?.(id, TC_TITLE_KEY, value); } catch (_) {}
            if (value == null) {
                const prev = peers.get(id);
                if (prev && prev.live && Date.now() - (prev.liveAt || 0) < 400) return;
                if (peers.delete(id)) onPeerChange?.(id);
                return;
            }
            setPeer(id, value, {}, true);
        }
    }

    function republishLoginNow() {
        if (isRepublishing || !bridgeWrapper?.isConnected || !lastLocalLoginArgs || lastLocalLoginArgs.length < 2) {
            return false;
        }

        const local = getLocalIdentity();
        if (!local) return false;

        // Never resend another character's login (the next character hasn't logged in to the relay yet).
        if (normalizeGameId(lastLocalLoginArgs[0]) !== local.gameId) return false;

        const loginArgs = lastLocalLoginArgs.slice();
        const appearance = loginArgs[1];
        if (appearance && typeof appearance === 'object') writeTitleKeys(appearance, local.title, local);

        isRepublishing = true;
        try {
            bridgeWrapper.emit('login', ...loginArgs);
            publishedTitle = local.title;
            return true;
        } catch (err) {
            log(`Title sync relay failed: ${err.message}`);
            return false;
        } finally {
            mod.setTimeout(() => { isRepublishing = false; }, 300);
        }
    }

    function scheduleRepublish() {
        if (republishTimer) {
            try { mod.clearTimeout(republishTimer); } catch (_) {}
        }
        republishTimer = mod.setTimeout(() => {
            republishTimer = null;
            republishLoginNow();
        }, REPUBLISH_COALESCE_MS);
    }

    function pushLive(includeRepublish, freshEmit) {
        if (!syncEnabled || !bridgeWrapper?.isConnected) return false;
        const local = getLocalIdentity();
        if (!local) return false;

        emitTitleKey(local, !!freshEmit);

        if (includeRepublish && lastLocalLoginArgs) scheduleRepublish();
        return true;
    }

    function detachBridge() {
        if (!bridgeWrapper || !bridgeHandlers) return;
        for (const [eventName, handler] of bridgeHandlers) {
            try { bridgeWrapper.removeListener(eventName, handler); } catch (_) {}
        }
        bridgeHandlers = null;
        bridgeWrapper = null;
        emitStatus();
    }

    function attachBridge(wrapper) {
        if (!wrapper) return false;
        if (bridgeWrapper === wrapper && bridgeHandlers) return true;

        detachBridge();
        bridgeWrapper = wrapper;

        const handlers = [
            ['connect', () => {
                if (!announcedMode) {
                    announcedMode = true;
                    log('Title sync live (Unicast relay).');
                }
                sessionPublished = false;
                publishedTitle = undefined;
                lastEmittedTitle = undefined;
                mod.setTimeout(() => {
                    tryAttach(true);
                    ingestCachedRelayUsers();
                    if (getDesiredTitle() !== publishedTitle) announcePresence();
                    else schedulePeerRefresh();
                }, 900);
                emitStatus();
            }],
            ['users', (users) => {
                if (!users || typeof users !== 'object') return;
                for (const [gid, data] of Object.entries(users)) onPeerAppearance(gid, data);
            }],
            // A newcomer gets our title from the relay's copy of our data, so no extra broadcast here.
            ['addUser', (gid, data) => onPeerAppearance(gid, data)],
            ['rmUser', onRmUser],
            ['updateKey', onBridgeUpdateKey],
            ['rmKey', (gid, key) => { if (key === TC_TITLE_KEY) onBridgeUpdateKey(gid, key, null); }],
        ];

        bridgeHandlers = handlers;
        for (const [eventName, handler] of handlers) {
            wrapper.on(eventName, handler);
        }

        ingestCachedRelayUsers();

        if (wrapper.isConnected) {
            mod.setTimeout(() => {
                ingestCachedRelayUsers();
                if (getDesiredTitle() !== publishedTitle) announcePresence();
                else schedulePeerRefresh();
            }, 350);
        }

        emitStatus();
        return true;
    }

    function findBridge() {
        return registry.findUnicastRelay();
    }

    function clearReconnect() {
        if (reconnectTimer) {
            try { mod.clearTimeout(reconnectTimer); } catch (_) {}
            reconnectTimer = null;
        }
    }

    function scheduleReconnect() {
        if (!syncEnabled || cfg.online === false || reconnectTimer) return;
        reconnectTimer = mod.setTimeout(() => {
            reconnectTimer = null;
            tryAttach(true);
        }, RECONNECT_MS);
    }

    function tryAttach(silent) {
        if (!syncEnabled || cfg.online === false) {
            emitStatus();
            return false;
        }

        if (!hasUnicast) {
            if (!silent) log('Title sync requires the Unicast mod.');
            emitStatus();
            return false;
        }

        const wrapper = findBridge();
        if (!wrapper) {
            emitStatus();
            if (!silent) log('Waiting for Unicast Online connection…');
            scheduleReconnect();
            return false;
        }

        clearReconnect();
        if (wrapper) registry.ensureUserCacheHook(wrapper);
        attachBridge(wrapper);
        return true;
    }

    function connect(silent) {
        if (cfg.online === false) {
            emitStatus();
            if (!silent) log('Title sync disabled in config.');
            return;
        }
        syncEnabled = true;
        tryAttach(silent);
    }

    function disconnect() {
        syncEnabled = false;
        clearReconnect();
        stopPolling();
        if (republishTimer) {
            try { mod.clearTimeout(republishTimer); } catch (_) {}
            republishTimer = null;
        }
        detachBridge();
        emitStatus();
    }

    function refresh() {
        tryAttach(false);
        if (!bridgeWrapper?.isConnected) {
            log('Unicast Online not connected — enable it, enter world, then !title sync');
            return;
        }
        if (pushLive(true, true)) log('Title sync: published your title.');
        else log('Enter world and pick a title first.');
        schedulePeerRefresh();
    }

    function clearPeerRefreshTimers() {
        for (const t of peerRefreshTimers) {
            try { mod.clearTimeout(t); } catch (_) {}
        }
        peerRefreshTimers = [];
    }

    // Peers' titles come from the relay's user data ('users', 'addUser', 'updateKey'), which the
    // registry caches. This used to also broadcast a "send me your title" to everyone for every
    // nearby player, which never got a usable answer.
    function refreshKnownPeers() {
        if (!bridgeWrapper?.isConnected) return;
        ingestCachedRelayUsers();
    }

    function schedulePeerRefresh() {
        clearPeerRefreshTimers();
        for (const delay of [400, 1500, 3500, 6000]) {
            peerRefreshTimers.push(mod.setTimeout(() => refreshKnownPeers(), delay));
        }
    }

    function announcePresence() {
        if (!syncEnabled) return false;
        if (!bridgeWrapper?.isConnected) tryAttach(true);
        sessionPublished = true;
        const ok = pushLive(true);
        schedulePeerRefresh();
        return ok;
    }

    function broadcastTitle() {
        if (!syncEnabled) return;
        if (!bridgeWrapper?.isConnected) tryAttach(true);
        const local = getLocalIdentity();
        if (local) {
            try { registry.updateUserKey?.(local.gameId, TC_TITLE_KEY, local.title); } catch (_) {}
        }
        pushLive(true, true);
    }

    // Called when a player comes into view: pick up their title from the cached relay data.
    function requestPeerTitle(gameId) {
        if (!bridgeWrapper?.isConnected) return;
        const local = getLocalIdentity();
        const id = normalizeGameId(gameId);
        if (!local || !id || id === local.gameId) return;

        const now = Date.now();
        if (now - (peerWantAt.get(id) || 0) < PEER_WANT_COOLDOWN_MS) return;
        peerWantAt.set(id, now);

        const users = registry.getCachedRelayUsers?.() || global.__tcRelayUserCache;
        if (users && users[id]) onPeerAppearance(id, users[id]);
    }

    function getPeerTitle(gameId, playerName) {
        let id = normalizeGameId(gameId);
        if (!id && playerName) id = peersByName.get(normalizeName(playerName)) || null;
        const peer = id ? peers.get(id) : null;
        if (!peer || !peerVisible(peer)) return null;
        return peer.title;
    }

    function getDebugInfo() {
        const local = getLocalIdentity();
        const wrapper = bridgeWrapper || findBridge();
        return {
            mode: 'unicast-bridge-live',
            connected: !!(bridgeWrapper && bridgeWrapper.isConnected),
            bridgeAttached: !!(bridgeWrapper && bridgeHandlers),
            unicastRelayFound: !!wrapper,
            unicastRelayConnected: !!(wrapper && wrapper.isConnected),
            relayUrl: wrapper ? registry.relayUrl(wrapper) : null,
            hasLoginCapture: !!lastLocalLoginArgs,
            serverKey: local?.serverKey ?? null,
            gameId: local?.gameId ?? null,
            title: local?.title ?? null,
            peerCount: peers.size,
            liveHook: !!(wrapper && wrapper.__tcRelayUpdateKeyHook),
            trackedWrappers: registry.wrappers ? registry.wrappers.size : 0,
            peers: [...peers.values()].map((p) => ({
                name: p.name,
                title: p.title,
                serverKey: p.serverKey,
            })),
        };
    }

    function runSelfTest() {
        tryAttach(false);
        const checks = [];
        const pass = (name, ok, detail) => checks.push({ name, ok, detail });
        const local = getLocalIdentity();
        const wrapper = bridgeWrapper || findBridge();

        pass('unicast-mod', hasUnicast, hasUnicast ? 'installed' : 'missing');
        pass('relay-found', !!findBridge(), findBridge() ? registry.relayUrl(findBridge()) : 'none');
        pass('bridge-attached', !!(bridgeWrapper && bridgeHandlers), 'yes');
        pass('relay-connected', !!(bridgeWrapper && bridgeWrapper.isConnected), 'yes');
        pass('in-world', !!local, local ? local.name : 'not in world');
        pass('title-set', local?.title != null, local?.title != null ? String(local.title) : 'pick a title first');
        pass('live-hook', !!(wrapper && wrapper.__tcRelayUpdateKeyHook), wrapper && wrapper.__tcRelayUpdateKeyHook ? 'updateKey armed' : 'reload title-changer');
        pass('login-capture', !!lastLocalLoginArgs, lastLocalLoginArgs ? 'yes' : 'toggle Unicast Online OFF/ON once');
        const published = !!(bridgeWrapper?.isConnected && local && local.title != null && pushLive(true, true));
        pass('publish', published, published ? 'live title pushed' : 'could not publish');

        const required = ['unicast-mod', 'relay-found', 'bridge-attached', 'relay-connected', 'in-world', 'title-set', 'live-hook', 'publish'];
        return { ok: required.every((n) => checks.find((c) => c.name === n)?.ok), checks };
    }

    function stopPolling() {
        if (pollTimer) {
            try { mod.clearInterval(pollTimer); } catch (_) {}
            pollTimer = null;
        }
    }

    function startPolling() {
        if (pollTimer || cfg.online === false) return;
        pollTimer = mod.setInterval(() => {
            if (!syncEnabled) return;
            const wrapper = findBridge();
            if (wrapper) registry.ensureUserCacheHook(wrapper);
            if (wrapper && (!bridgeHandlers || bridgeWrapper !== wrapper)) attachBridge(wrapper);
        }, RECONNECT_MS);
    }

    // mod.game is shared by all mods and is not cleaned up on unload, so destroy() removes this.
    function onLeaveGame() {
        sessionPublished = false;
        // The next character logs in to the relay itself; don't resend this one's login meanwhile.
        lastLocalLoginArgs = null;
        unicastAppearance = null;
        publishedTitle = undefined;
        lastEmittedTitle = undefined;
    }

    function destroy() {
        try { if (mod.game) mod.game.removeListener('leave_game', onLeaveGame); } catch (_) {}
        if (global.__tcActiveLoginInjector === loginInjector) {
            registry.unregisterLoginInjector(loginInjector);
            global.__tcActiveLoginInjector = null;
        }
        stopPolling();
        clearReconnect();
        clearPeerRefreshTimers();
        disconnect();
        lastLocalLoginArgs = null;
        peerWantAt.clear();
        peers.clear();
        peersByName.clear();
    }

    mod.hook?.('S_SPAWN_ME', 'raw', () => {
        if (!syncEnabled) return;
        mod.setTimeout(() => {
            tryAttach(true);
            // Resend only when the relay has a different title than this character's (including
            // none), instead of re-logging in to the relay on every loading screen.
            if (getDesiredTitle() !== publishedTitle) announcePresence();
            else schedulePeerRefresh();
        }, 1200);
    });

    if (mod.game && typeof mod.game.on === 'function') {
        mod.game.on('leave_game', onLeaveGame);
    }

    if (cfg.online !== false) {
        syncEnabled = true;
        startPolling();
        mod.setTimeout(() => tryAttach(true), 2000);
    }

    return {
        available: true,
        connect,
        disconnect,
        refresh,
        broadcastTitle,
        getPeerTitle,
        requestPeerTitle,
        announcePresence,
        refreshKnownPeers,
        schedulePeerRefresh,
        isConnected: () => !!(bridgeWrapper && bridgeWrapper.isConnected),
        getDebugInfo,
        runSelfTest,
        destroy,
    };
}

module.exports = { createTitleSync, TC_TITLE_KEY };
