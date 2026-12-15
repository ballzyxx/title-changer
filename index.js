'use strict';

const fs = require('fs');
const path = require('path');
const FACTORY_RESET_FLAG = path.join(__dirname, '.factory-reset');
const LOCAL_CACHE_FILES = [
    'learned-apply.json',
    'titles-server.json',
    'title-data-ids.json',
    'blank-apply-ids.json',
];
delete require.cache[require.resolve('./relay_registry')];
require('./relay_registry');
delete require.cache[require.resolve('./title_data')];
delete require.cache[require.resolve('./title_sync')];
const titleData = require('./title_data');
const { createTitleSync } = require('./title_sync');

const MOD_VERSION = require('./module.json').version;

let electronMod = null;

function getElectron() {
    if (!global.TeraProxy || !global.TeraProxy.GUIMode) return null;
    if (electronMod) return electronMod;
    try {
        electronMod = require('electron');
        return electronMod;
    } catch (_) {
        return null;
    }
}

module.exports = function TitleChanger(mod) {

    const cfg = mod.settings || {};
    mod.settings = cfg;

    const DEFAULTS = {
        desiredTitle: null,
        uiWidth: 520,
        uiHeight: 640,
        uiX: null,
        uiY: null,
        online: true,
        syncServer: null,
        favorites: [],
        perCharacter: {},
        sortBy: 'id',
    };

    for (const k of Object.keys(DEFAULTS)) {
        if (cfg[k] === undefined) cfg[k] = DEFAULTS[k];
    }

    if (!Array.isArray(cfg.favorites)) cfg.favorites = [];
    cfg.favorites = cfg.favorites
        .map((id) => Number(id))
        .filter((id) => Number.isFinite(id) && id > 0);

    // Recents were removed in 2.9.0.
    delete cfg.recent;

    if (!cfg.perCharacter || typeof cfg.perCharacter !== 'object') cfg.perCharacter = {};
    for (const p of Object.values(cfg.perCharacter)) {
        if (p && typeof p === 'object') delete p.recent;
    }
    if (typeof cfg.sortBy !== 'string') cfg.sortBy = 'id';

    function wipeLocalCaches() {
        for (const name of LOCAL_CACHE_FILES) {
            try { fs.unlinkSync(path.join(__dirname, name)); } catch (_) {}
        }
        if (typeof titleData.clearSavedServers === 'function') titleData.clearSavedServers();
    }

    function applyFactorySettings() {
        const fresh = {
            desiredTitle: null,
            uiWidth: DEFAULTS.uiWidth,
            uiHeight: DEFAULTS.uiHeight,
            uiX: null,
            uiY: null,
            online: true,
            syncServer: null,
            favorites: [],
            perCharacter: {},
            sortBy: 'id',
        };
        for (const k of Object.keys(DEFAULTS)) cfg[k] = fresh[k];
        desiredTitle = null;
        currentCharacterName = null;
        currentProfileKey = null;
        wipeLocalCaches();
        try {
            if (typeof mod.saveSettings === 'function') mod.saveSettings();
        } catch (_) {}
    }

    let currentCharacterName = null;
    let currentProfileKey = null;
    let currentSyncStatus = cfg.online === false ? 'disabled' : 'disconnected';

    let desiredTitle = cfg.desiredTitle !== undefined ? cfg.desiredTitle : null;
    if (desiredTitle !== null) {
        desiredTitle = titleData.normalizeStoredApplyId(desiredTitle);
        cfg.desiredTitle = desiredTitle;
    }

    try {
        if (fs.existsSync(FACTORY_RESET_FLAG)) {
            applyFactorySettings();
            try { fs.unlinkSync(FACTORY_RESET_FLAG); } catch (_) {}
        }
    } catch (_) {}

    let myGameId = null;
    let myTitleCount = 0;
    let spyMode = false;
    let uiWindow = null;
    let uiHotkeyRegistered = false;
    let uiHotkeyTakenLogged = false;
    let uiResizeSaveTimer = null;
    let uiGeometryReady = false;
    let titlesCache = titleData.loadTitlesFromFile();
    titleData.hydrateTitlesCache(titlesCache);
    if (typeof titleData.markAnimatedTitles === 'function') {
        titleData.markAnimatedTitles(titlesCache);
        try { titleData.saveTitlesToFile(titlesCache); } catch (_) {}
    }
    // Which server the loaded list came from (titles-server.json is written with titles.json).
    let shownServer = (() => {
        const meta = typeof titleData.loadTitlesServerMeta === 'function' ? titleData.loadTitlesServerMeta() : null;
        return meta && meta.serverKey ? { key: meta.serverKey, name: meta.serverName || meta.serverKey } : null;
    })();
    let learnedApply = titleData.loadLearnedApply();
    let refreshInFlight = false;
    const pendingLearn = new Set();
    let lastAchievementEvent = null;
    let resendAchievementList = false;
    let titleSync = null;
    let onChangeZone = null;
    let zoneListenerRegistered = false;

    const log = (msg) => mod.command.message(`[title] ${msg}`);
    log(`Title Changer v${MOD_VERSION} loaded`);
    const UI_HOTKEY = 'Control+Shift+T';
    const HOOK_OPTS = { order: Infinity, filter: { fake: null } };
    const APPLY_DELAYS = [0, 400, 1200];

    function getCharName() {
        try {
            return mod.game && mod.game.me && mod.game.me.name ? mod.game.me.name : null;
        } catch (_) {
            return null;
        }
    }

    function snapshotProfile() {
        return {
            desiredTitle,
            favorites: cfg.favorites.slice(),
        };
    }

    function restoreProfile(profile) {
        const p = profile || {};
        desiredTitle = p.desiredTitle != null
            ? titleData.normalizeStoredApplyId(p.desiredTitle)
            : null;
        cfg.desiredTitle = desiredTitle;
        cfg.favorites = Array.isArray(p.favorites)
            ? p.favorites.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
            : [];
    }

    // Each character's title and favorites are saved under "<server key>/<name>": the same name on
    // two servers is two characters, and title ids differ per server. 2.9.2 and older saved them under
    // the name only; such an entry is copied (never removed) the first time that name logs in on a server.
    function profileKeyFor(name) {
        return `${titleData.getConnectedServer(mod).key}/${name}`;
    }

    function switchCharacter(name) {
        if (!name) return;
        const key = profileKeyFor(name);
        if (currentProfileKey && currentProfileKey !== key) {
            cfg.perCharacter[currentProfileKey] = snapshotProfile();
        }
        currentCharacterName = name;
        currentProfileKey = key;
        const legacy = cfg.perCharacter[name];
        if (cfg.perCharacter[key]) {
            restoreProfile(cfg.perCharacter[key]);
        } else if (legacy && typeof legacy === 'object') {
            restoreProfile(legacy);
            cfg.perCharacter[key] = snapshotProfile();
        } else if (Object.keys(cfg.perCharacter).length === 0) {
            cfg.perCharacter[key] = snapshotProfile();
        } else {
            restoreProfile({ desiredTitle: null, favorites: [] });
            cfg.perCharacter[key] = snapshotProfile();
        }
        save();
        broadcastUiState();
    }

    function save() {
        cfg.desiredTitle = desiredTitle;
        if (currentProfileKey) {
            cfg.perCharacter[currentProfileKey] = snapshotProfile();
        }
        try {
            if (typeof mod.saveSettings === 'function') mod.saveSettings();
        } catch (_) {}
    }

    function normalizeGameId(id) {
        if (id == null) return null;
        if (typeof id === 'bigint') return id.toString();
        return String(id);
    }

    function sameGameId(a, b) {
        if (a == null || b == null) return false;
        return normalizeGameId(a) === normalizeGameId(b);
    }

    function refreshGameId() {
        try {
            if (mod.game && mod.game.me && mod.game.me.gameId) {
                myGameId = mod.game.me.gameId;
            }
        } catch (_) {}
    }

    function resolveApplyId(stringOrApplyId, kind) {
        const n = Number(stringOrApplyId);
        if (!Number.isFinite(n) || n <= 0) return null;
        const hit = titlesCache.find((t) => t.id === n);
        if (hit && hit.applyId != null) return hit.applyId;
        return titleData.resolveApplyId(n, kind === 'title' ? 'title' : undefined)
            ?? titleData.normalizeStoredApplyId(n);
    }

    function patchTitleFields(event) {
        if (desiredTitle === null || !event || event.title === undefined) return false;
        if (event.title === desiredTitle) return false;
        event.title = desiredTitle;
        return true;
    }

    function patchPeerTitleFields(event) {
        if (!titleSync || !event || event.gameId === undefined || event.title === undefined) return false;
        refreshGameId();
        if (myGameId && sameGameId(event.gameId, myGameId)) return false;
        const peerTitle = titleSync.getPeerTitle(event.gameId, event.name);
        if (peerTitle == null || event.title === peerTitle) return false;
        event.title = peerTitle;
        return true;
    }

    function patchPeerOrSelfTitle(event) {
        refreshGameId();
        if (myGameId && sameGameId(event.gameId, myGameId)) return patchTitleFields(event);
        return patchPeerTitleFields(event);
    }

    // Text other players control (their relay name and server key) goes into chat as plain text only:
    // chat lines are HTML, so a name could otherwise carry links or markup.
    function chatText(value) {
        return String(value == null ? '' : value).replace(/[<>&"']/g, '').slice(0, 64);
    }

    function titleNameFor(applyId) {
        const hit = titlesCache.find((t) => Number(t.applyId) === Number(applyId) && t.realTitle && t.name)
            || titlesCache.find((t) => Number(t.applyId) === Number(applyId) && t.kind === 'title' && t.name)
            || titlesCache.find((t) => Number(t.applyId) === Number(applyId) && t.name);
        return hit?.name || null;
    }

    function pushTitleToClient() {
        refreshGameId();
        if (!myGameId || desiredTitle === null) return false;
        if (titleData.isBlankNameplateApplyId(desiredTitle)) return false;

        try {
            mod.send('S_APPLY_TITLE', 3, {
                gameId: myGameId,
                title: desiredTitle,
                titleCount: myTitleCount || 1,
            });
        } catch (_) {
            return false;
        }

        // The achievement list is big: send it once per loading screen or title change, not with every
        // S_APPLY_TITLE of a burst, and only the newest list the server sent for this character.
        if (resendAchievementList && lastAchievementEvent && sameGameId(lastAchievementEvent.gameId, myGameId)) {
            resendAchievementList = false;
            try {
                const pkt = Object.assign({}, lastAchievementEvent);
                pkt.title = desiredTitle;
                mod.trySend('S_LOAD_ACHIEVEMENT_LIST', 2, pkt);
            } catch (_) {}
        }
        return true;
    }

    function toPacketGameId(id) {
        if (id == null) return id;
        if (typeof id === 'bigint') return id;
        const s = normalizeGameId(id);
        if (!s) return id;
        try { return BigInt(s); } catch (_) { return id; }
    }

    let peerAppliedTitles = new Map();
    const peerApplyLastAt = new Map();
    const nearbyTitleByPlayer = new Map();
    // The title the game itself gave each nearby player (never one this mod applied),
    // so it can be put back when a friend turns their synced title off.
    const realPeerTitles = new Map();
    const PEER_APPLY_MIN_MS = 3000;
    let uiBroadcastTimer = null;
    let titlesSaveTimer = null;

    function getLibraryEntityPlayers() {
        try {
            const lib = mod.manager?.get('library');
            if (!lib?.entity?.players) return null;
            return lib.entity.players;
        } catch (_) {
            return null;
        }
    }

    function resolvePlayerName(gameId, event) {
        const id = normalizeGameId(gameId);
        if (event?.name) return event.name;
        const libPlayers = getLibraryEntityPlayers();
        if (libPlayers && libPlayers[id]?.name) return libPlayers[id].name;
        const tracked = id ? nearbyTitleByPlayer.get(id) : null;
        if (tracked?.name) return tracked.name;
        return null;
    }

    function trackNearbyTitle(event) {
        if (!event || event.gameId == null) return;
        refreshGameId();
        if (myGameId && sameGameId(event.gameId, myGameId)) return;

        const id = normalizeGameId(event.gameId);
        if (!id) return;

        const prev = nearbyTitleByPlayer.get(id);
        const name = resolvePlayerName(event.gameId, event) || prev?.name || null;
        const title = event.title !== undefined ? event.title : prev?.title;
        if (title === undefined && !name) return;
        if (prev && prev.title === title && prev.name === name) return;

        nearbyTitleByPlayer.set(id, {
            name,
            title,
            updatedAt: Date.now(),
        });
        if (title != null && title !== 0) {
            scheduleLearnApplyId(title, 'Auto-discovered');
        }
    }

    function scheduleBroadcastUiState() {
        if (uiBroadcastTimer) return;
        uiBroadcastTimer = mod.setTimeout(() => {
            uiBroadcastTimer = null;
            broadcastUiState();
        }, 350);
    }

    function scheduleSaveTitlesCache() {
        if (titlesSaveTimer) {
            try { mod.clearTimeout(titlesSaveTimer); } catch (_) {}
        }
        titlesSaveTimer = mod.setTimeout(() => {
            titlesSaveTimer = null;
            try {
                titleData.saveTitlesToFile(titlesCache);
            } catch (_) {}
        }, 2000);
    }

    function getNearbyPlayersList() {
        const out = [];
        const seen = new Set();
        refreshGameId();

        const libPlayers = getLibraryEntityPlayers();
        if (libPlayers) {
            for (const [id, player] of Object.entries(libPlayers)) {
                if (myGameId && sameGameId(id, myGameId)) continue;
                const tracked = nearbyTitleByPlayer.get(id);
                const title = tracked?.title ?? player.title;
                if (title == null || title === 0) continue;
                seen.add(id);
                out.push({
                    gameId: id,
                    name: player.name || tracked?.name || `#${id}`,
                    title,
                    applyId: title,
                });
            }
        }

        for (const [id, tracked] of nearbyTitleByPlayer) {
            if (seen.has(id)) continue;
            if (myGameId && sameGameId(id, myGameId)) continue;
            if (tracked.title == null || tracked.title === 0) continue;
            out.push({
                gameId: id,
                name: tracked.name || `#${id}`,
                title: tracked.title,
                applyId: tracked.title,
            });
        }

        out.sort((a, b) => a.name.localeCompare(b.name));
        return out;
    }

    function syncTitlesCacheAfterLearn(entry, sourceLabel) {
        if (!entry) return;
        const key = String(entry.applyId);
        const prev = learnedApply[key];
        const prevName = prev?.name;
        learnedApply = titleData.rememberLearnedApply(learnedApply, entry);
        const next = learnedApply[key];
        const nameImproved = entry.name
            && !titleData.isPlaceholderTitleName(entry.name)
            && titleData.isPlaceholderTitleName(prevName);
        const metaChanged = !prev
            || prevName !== next?.name
            || JSON.stringify(prev.stringIds || []) !== JSON.stringify(next?.stringIds || []);

        if (metaChanged) {
            titleData.setApplyMap(titleData.rebuildApplyMapFromTitles(titlesCache));
            scheduleSaveTitlesCache();
            if (nameImproved || !prev) broadcastTitles();
            scheduleBroadcastUiState();
        }

        if (!sourceLabel) return;
        const named = entry.name && !titleData.isPlaceholderTitleName(entry.name);
        if (named) {
            const cat = entry.category ? ` · ${entry.category}` : '';
            log(`${sourceLabel}: ${entry.name} (apply id ${entry.applyId}${cat})`);
        } else if (metaChanged) {
            log(`${sourceLabel}: apply id ${entry.applyId} (name pending — refresh when in game)`);
        }
    }

    function isApplyIdFullyMapped(aid) {
        const hit = titlesCache.find((t) => t.applyId === aid && t.name);
        if (hit && !titleData.isPlaceholderTitleName(hit.name)) return true;
        const learned = learnedApply[String(aid)];
        return !!(learned?.name && !titleData.isPlaceholderTitleName(learned.name));
    }

    function scheduleLearnApplyId(applyId, sourceLabel) {
        const aid = Number(applyId);
        if (!Number.isFinite(aid) || aid <= 0 || pendingLearn.has(aid)) return;
        if (isApplyIdFullyMapped(aid)) return;

        pendingLearn.add(aid);
        mod.setTimeout(() => {
            pendingLearn.delete(aid);
            learnApplyId(aid, sourceLabel).catch(() => {});
        }, 400);
    }

    async function learnApplyId(applyId, sourceLabel) {
        const aid = Number(applyId);
        if (!Number.isFinite(aid) || aid <= 0) return null;
        let entry = null;
        try {
            entry = await titleData.discoverTitleMeta(mod, titlesCache, aid, {
                discovered: true,
                source: 'discovered',
            });
        } catch (_) {}
        if (!entry) {
            const prev = learnedApply[String(aid)];
            entry = titleData.bindApplyIdInCache(
                titlesCache,
                aid,
                prev?.stringIds || [],
                prev?.name || null,
            );
        }
        syncTitlesCacheAfterLearn(entry, sourceLabel);
        return entry;
    }

    function stringIdForApplyId(applyId) {
        const aid = Number(applyId);
        if (!Number.isFinite(aid)) return null;
        const real = titlesCache.find((t) => t.applyId === aid && t.realTitle);
        if (real) return real.id;
        const map = titleData.getApplyMap();
        if (map) {
            for (const [sid, mapped] of map) {
                if (mapped === aid && sid !== aid) return sid;
            }
        }
        const hit = titlesCache.find((t) => t.applyId === aid && t.kind === 'title')
            || titlesCache.find((t) => t.applyId === aid)
            || titlesCache.find((t) => t.id === aid);
        return hit ? hit.id : aid;
    }

    function copyTitleFromPlayer(identifier, source) {
        let list = getNearbyPlayersList();
        if (!list.length) {
            log('No nearby titled players tracked yet — walk closer, have them step out of view and back, then try !title copy again.');
            log('Tip: !title spy shows title packets as players spawn.');
            return false;
        }

        const q = String(identifier || '').trim().toLowerCase();
        let hit = null;
        if (!q || q === 'nearest' || q === 'closest' || q === 'nearby') {
            hit = list[0];
        } else {
            hit = list.find((p) => p.name.toLowerCase() === q)
                || list.find((p) => p.gameId === q)
                || list.find((p) => p.name.toLowerCase().includes(q));
        }

        if (!hit) {
            log(`No nearby player matching "${identifier || 'nearest'}".`);
            return false;
        }

        const applyId = Number(hit.title);
        if (!Number.isFinite(applyId) || applyId <= 0) {
            log(`Could not read title from ${hit.name}.`);
            return false;
        }

        desiredTitle = applyId;
        save();
        refreshGameId();
        if (myGameId) applyTitleInstant();
        broadcastUiState();
        if (titleSync) titleSync.broadcastTitle();

        learnApplyId(applyId).then((entry) => {
            if (!entry) return;
            if (source === 'ui' && entry.name) {
                log(`Copied ${entry.name} from ${hit.name} (apply id ${applyId}).`);
            }
        });

        if (source !== 'ui') {
            const known = titlesCache.find((t) => t.applyId === applyId && t.name);
            log(`Copied title from ${hit.name} (apply id ${applyId}${known ? `: ${known.name}` : ''}).`);
        }
        return true;
    }

    function applyPeerTitleLive(gameId, title, forceApply) {
        if (title == null || gameId == null) return;
        refreshGameId();
        if (myGameId && sameGameId(gameId, myGameId)) return;

        const id = normalizeGameId(gameId);
        const now = Date.now();
        const lastAt = peerApplyLastAt.get(id) || 0;
        const sameTitle = peerAppliedTitles.get(id) === title;

        if (sameTitle && now - lastAt < PEER_APPLY_MIN_MS) return;
        if (sameTitle && !forceApply) return;

        peerAppliedTitles.set(id, title);
        peerApplyLastAt.set(id, now);

        const gid = toPacketGameId(gameId);
        const sendOnce = (resend) => {
            if (resend && peerAppliedTitles.get(id) !== title) return;
            try {
                mod.send('S_APPLY_TITLE', 3, {
                    gameId: gid,
                    title,
                    titleCount: 1,
                });
            } catch (_) {}
        };
        sendOnce();
        if (!sameTitle) {
            mod.setTimeout(() => sendOnce(true), 80);
            mod.setTimeout(() => sendOnce(true), 250);
        }
    }

    function applyTitleInstant() {
        resendAchievementList = true;
        pushTitleToClient();
        mod.setTimeout(() => pushTitleToClient(), 150);
    }

    function scheduleApplyBursts() {
        for (const delay of APPLY_DELAYS) {
            mod.setTimeout(() => pushTitleToClient(), delay);
        }
    }

    function reapplyTitleIfNeeded() {
        refreshGameId();
        if (desiredTitle !== null) scheduleApplyBursts();
    }

    function registerZoneListener() {
        if (zoneListenerRegistered || !mod.game || !mod.game.me || typeof mod.game.me.on !== 'function') {
            return;
        }
        zoneListenerRegistered = true;
        onChangeZone = () => reapplyTitleIfNeeded();
        mod.game.me.on('change_zone', onChangeZone);
    }

    function setDesiredTitle(rawId, source, kind) {
        if (rawId === null) {
            desiredTitle = null;
            save();
            broadcastUiState();
            if (titleSync) titleSync.broadcastTitle();
            if (source !== 'ui') log('Title override disabled and saved.');
            return;
        }

        let applyId = resolveApplyId(rawId, kind);
        if (applyId == null) {
            log('Invalid title id.');
            return;
        }

        if (applyId === Number(rawId) && applyId >= 100000) {
            const row = titlesCache.find((t) => t.id === Number(rawId));
            const byName = row ? titleData.findApplyIdByName(titlesCache, row.name) : null;
            if (byName != null) applyId = byName;
            else {
                log(`Warning: ${applyId} is a string id, not a packet apply id — refresh titles from server or use !title copy on someone wearing it.`);
            }
        }

        if (titleData.isBlankNameplateApplyId(applyId)) {
            log(`${titleNameFor(applyId) || 'That entry'} (${applyId}) has no nameplate. Pick another title.`);
            return;
        }

        commitDesiredTitle(applyId, rawId, source);
    }

    function commitDesiredTitle(applyId, rawId, source) {
        desiredTitle = applyId;
        save();
        refreshGameId();

        if (!myGameId) {
            log(`Title saved (apply id ${applyId}) — enter game/world first, then pick again if it does not show.`);
        } else {
            applyTitleInstant();
        }

        broadcastUiState();
        if (titleSync) titleSync.broadcastTitle();
        if (source === 'ui') {
            scheduleLearnApplyId(applyId, 'Selected title');
            return;
        }
        scheduleLearnApplyId(applyId, 'Selected title');
        log(`Title apply id set to: ${applyId} (saved)`);
    }

    function applyVisiblePeerTitles(forceApply) {
        if (!titleSync) return;
        refreshGameId();
        try {
            if (!mod.game?.players) return;
            for (const player of mod.game.players.values()) {
                if (!player?.gameId) continue;
                if (myGameId && sameGameId(player.gameId, myGameId)) continue;
                const t = titleSync.getPeerTitle(player.gameId, player.name);
                if (t != null) applyPeerTitleLive(player.gameId, t, forceApply);
            }
        } catch (_) {}
    }

    titleSync = createTitleSync(mod, {
        cfg,
        modDir: __dirname,
        log,
        getDesiredTitle: () => desiredTitle,
        onPeerChange: (gameId, title, forceApply) => {
            if (!gameId) return;
            refreshGameId();
            if (myGameId && sameGameId(gameId, myGameId)) return;
            const id = normalizeGameId(gameId);
            // getPeerTitle checks the peer is on this server: the same gameId on another server is someone else.
            const peerTitle = titleSync.getPeerTitle(gameId);
            if (peerTitle == null) {
                // Their synced title is gone: show the title the game gave them again.
                if (id && peerAppliedTitles.delete(id)) {
                    peerApplyLastAt.delete(id);
                    const real = realPeerTitles.get(id);
                    if (real != null) {
                        try {
                            mod.send('S_APPLY_TITLE', 3, { gameId: toPacketGameId(gameId), title: real, titleCount: 1 });
                        } catch (_) {}
                    }
                }
                return;
            }
            applyPeerTitleLive(gameId, peerTitle, forceApply);
        },
        onPeerLeave: (gameId) => {
            const id = normalizeGameId(gameId);
            if (id) {
                peerAppliedTitles.delete(id);
                peerApplyLastAt.delete(id);
            }
        },
        onStatusChange: (status) => {
            currentSyncStatus = status;
            scheduleBroadcastUiState();
            if (status === 'connected' && titleSync.schedulePeerRefresh) {
                titleSync.schedulePeerRefresh();
                mod.setTimeout(() => applyVisiblePeerTitles(false), 1500);
            }
        },
    });

    if (titleSync && !titleSync.available) {
        currentSyncStatus = 'unavailable';
    }

    mod.hook('S_SPAWN_ME', 'raw', () => {
        refreshGameId();
        registerZoneListener();
        const name = getCharName();
        if (name && name !== currentCharacterName) {
            switchCharacter(name);
        }
        if (desiredTitle !== null) {
            scheduleApplyBursts();
        }
        if (!uiHotkeyRegistered) mod.setTimeout(() => registerUiHotkey(), 1500);
        if (titleSync) {
            mod.setTimeout(() => applyVisiblePeerTitles(false), 1800);
        }
    });

    mod.hook('S_LOAD_TOPO', '*', () => {
        resendAchievementList = true;
        reapplyTitleIfNeeded();
    });

    // mod.game is shared by all mods and is not cleaned up on unload, so the destructor removes this.
    const onLeaveGame = () => {
        // The saved list belongs to this character; don't resend it to the next one.
        lastAchievementEvent = null;
        if (currentProfileKey) {
            cfg.perCharacter[currentProfileKey] = snapshotProfile();
            save();
        }
    };
    if (mod.game && typeof mod.game.on === 'function') {
        mod.game.on('leave_game', onLeaveGame);
    }

    // Load this character's title as soon as it logs in. Unicast logs in to the relay from its own
    // S_LOGIN hook (order 0), and title sync adds the title to that login, so the profile must already
    // be this character's. It used to switch only at S_SPAWN_ME, so the relay (and this character's own
    // login packet) got the previous character's title.
    mod.hook('S_LOGIN', '*', { order: -1000 }, (event) => {
        if (event && event.name) switchCharacter(String(event.name));
    });

    mod.hook('S_LOGIN', '*', (event) => {
        refreshGameId();
        try {
            titleData.setActiveServer(titleData.getConnectedServer(mod));
            titleData.invalidateAnimatedCache();
            titleData.markAnimatedTitles(titlesCache);
            broadcastTitles();
            scheduleBroadcastUiState();
            autoRefreshAttempts = 0;
            scheduleAutoRefresh();
        } catch (_) {}
        if (desiredTitle !== null && event.title !== undefined) {
            event.title = desiredTitle;
            return true;
        }
    });

    mod.hook('S_APPLY_TITLE', 3, { order: -Infinity, filter: { fake: null } }, (event, fake) => {
        trackNearbyTitle(event);
        if (!fake) rememberRealPeerTitle(event);
    });

    mod.hook('S_APPLY_TITLE', 3, HOOK_OPTS, (event) => {
        if (spyMode) {
            const who = resolvePlayerName(event.gameId, event) || event.gameId;
            mod.command.message(`[Spy] ${who} title: ${event.title} count: ${event.titleCount}`);
        }

        refreshGameId();
        if (myGameId && sameGameId(event.gameId, myGameId)) {
            if (event.titleCount) myTitleCount = event.titleCount;
        }

        if (patchPeerOrSelfTitle(event)) return true;
    });

    mod.hook('S_LOAD_ACHIEVEMENT_LIST', 2, HOOK_OPTS, (event, fake) => {
        // Only this character's own list: another player's list keeps its own title.
        refreshGameId();
        if (!myGameId || !sameGameId(event.gameId, myGameId)) return;
        if (!fake) {
            lastAchievementEvent = Object.assign({}, event);
            resendAchievementList = false;
        }
        if (desiredTitle !== null && patchTitleFields(event)) return true;
    });

    mod.hook('S_DESPAWN_USER', '*', { filter: { fake: null } }, (event) => {
        const id = normalizeGameId(event.gameId);
        if (id) {
            nearbyTitleByPlayer.delete(id);
            realPeerTitles.delete(id);
        }
    });

    function rememberRealPeerTitle(event) {
        if (!event || event.gameId == null || event.title === undefined) return;
        const id = normalizeGameId(event.gameId);
        if (!id || (myGameId && sameGameId(event.gameId, myGameId))) return;
        realPeerTitles.set(id, event.title);
    }

    mod.hook('S_SPAWN_USER', '*', { order: -Infinity, filter: { fake: null } }, (event, fake) => {
        trackNearbyTitle(event);
        if (!fake) rememberRealPeerTitle(event);
    });

    mod.hook('S_SPAWN_USER', '*', HOOK_OPTS, (event) => {
        if (titleSync && event.gameId != null) {
            refreshGameId();
                if (!myGameId || !sameGameId(event.gameId, myGameId)) {
                    titleSync.requestPeerTitle(event.gameId, false);
                }
        }
        if (patchPeerOrSelfTitle(event)) return true;
    });

    mod.hook('S_GET_USER_LIST', '*', HOOK_OPTS, (event) => {
        if (!event.characters) return;
        let changed = false;
        for (const char of event.characters) {
            if (char.title === undefined || char.gameId === undefined) continue;
            if (patchPeerOrSelfTitle(char)) changed = true;
        }
        if (changed) return true;
    });

    mod.command.add('title', (cmd, ...args) => {
        if (cmd === undefined) {
            if (desiredTitle === null) {
                mod.command.message('Title override: OFF');
            } else {
                mod.command.message(`Title override: apply id=${desiredTitle}`);
            }
            mod.command.message('Usage: !title <apply id> | !title off | !title copy [name] | !title nearby | !title version | !title sync | !title test | !title debug | !title ui');
            if (titleSync) {
                const info = titleSync.getDebugInfo ? titleSync.getDebugInfo() : {};
                mod.command.message(`Online sync: ${titleSync.isConnected() ? 'connected' : 'disconnected'} (${info.mode || 'unknown'})`);
            }
            return;
        }

        const cmdLower = cmd.toLowerCase();
        if (cmdLower.startsWith('copy')) {
            // Toolbox passes every word as its own argument: "!title copy Bob" is ('copy', 'Bob').
            const target = [cmd.slice(4), ...args].join(' ').trim();
            copyTitleFromPlayer(target, 'cmd');
            return;
        }

        switch (cmdLower) {
            case 'off':
                setDesiredTitle(null, 'cmd');
                break;

            case 'spy':
                spyMode = !spyMode;
                mod.command.message(`Spy mode: ${spyMode ? 'ON' : 'OFF'}`);
                break;

            case 'nearby':
                {
                    const nearby = getNearbyPlayersList();
                    if (!nearby.length) {
                        log('No titled players tracked. Walk closer or have them re-enter view.');
                        break;
                    }
                    log(`${nearby.length} nearby player(s) with titles:`);
                    for (const p of nearby) {
                        const row = titlesCache.find((t) => t.applyId === p.applyId && t.kind === 'title')
                            || titlesCache.find((t) => t.applyId === p.applyId);
                        const label = row ? `${row.name} (${p.applyId})` : `apply id ${p.applyId}`;
                        log(`  ${p.name}: ${label}`);
                    }
                }
                break;

            case 'ui':
            case 'gui':
                openUi();
                break;

            case 'version':
            case 'ver':
                mod.command.message(`Title Changer v${MOD_VERSION}`);
                break;

            case 'reset':
                applyFactorySettings();
                log('Settings reset to first-install defaults.');
                broadcastUiState();
                broadcastTitles();
                break;

            case 'connect':
                if (titleSync) titleSync.connect(false);
                else log('Online sync unavailable.');
                break;

            case 'disconnect':
                if (titleSync) titleSync.disconnect();
                else log('Online sync unavailable.');
                break;

            case 'refresh':
                if (titleSync) titleSync.refresh();
                else log('Online sync unavailable.');
                break;

            case 'peers':
            case 'sync':
                if (!titleSync) {
                    log('Online sync unavailable.');
                    break;
                }
                if (titleSync.getDebugInfo) {
                    const info = titleSync.getDebugInfo();
                    log(`Sync: ${titleSync.isConnected() ? 'connected' : 'disconnected'} | mode: ${info.mode} | peers: ${info.peerCount}`);
                    if (!titleSync.isConnected()) log('Run !title connect while in game.');
                } else {
                    log(`Sync: ${titleSync.isConnected() ? 'connected' : 'disconnected'}`);
                }
                if (titleSync.isConnected()) titleSync.refresh();
                else titleSync.connect(false);
                break;

            case 'debug':
                if (!titleSync || !titleSync.getDebugInfo) {
                    log('Debug unavailable.');
                    break;
                }
                {
                    const info = titleSync.getDebugInfo() || {};
                    if (info.mode === 'unavailable') {
                        log(`Sync unavailable: ${info.reason || 'Unicast not found.'}`);
                        break;
                    }
                    log(`mode=${info.mode} connected=${info.connected} bridge=${info.bridgeAttached}`);
                    log(`wrappers=${info.trackedWrappers} relay=${info.unicastRelayConnected ? 'connected' : info.unicastRelayFound ? 'found' : 'missing'}`);
                    log(`loginCapture=${info.hasLoginCapture} serverKey=${info.serverKey} gameId=${info.gameId} title=${info.title}`);
                    log(`peers=${info.peerCount}`);
                    for (const p of info.peers || []) {
                        log(`  peer ${chatText(p.name)}: title ${chatText(p.title)}${p.serverKey ? ` (${chatText(p.serverKey)})` : ''}`);
                    }
                    if (!info.unicastRelayConnected) {
                        log('Fix: Unicast Online ON, enter world. Outfits: Unicast Online OFF then ON once.');
                    } else if (!info.hasLoginCapture) {
                        log('Waiting for Unicast login — toggle Unicast Online OFF then ON once.');
                    }
                }
                break;

            case 'test':
                if (!titleSync || !titleSync.runSelfTest) {
                    log('Self-test unavailable.');
                    break;
                }
                {
                    const result = titleSync.runSelfTest() || {};
                    for (const c of (Array.isArray(result.checks) ? result.checks : [])) {
                        log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail ? `: ${c.detail}` : ''}`);
                    }
                    log(result.ok ? 'Self-test passed — safe to test with friend.' : 'Self-test failed — fix FAIL items before testing with friend.');
                }
                break;

            default: {
                const val = parseInt(cmd, 10);
                if (!isNaN(val)) {
                    setDesiredTitle(val, 'cmd');
                } else {
                    mod.command.message('Unknown command. Usage: !title <id> | !title off | !title spy | !title ui');
                }
                break;
            }
        }
    });

    function buildUiState() {
        return {
            version: MOD_VERSION,
            desiredTitle,
            favorites: cfg.favorites.slice(),
            sortBy: cfg.sortBy,
            characterName: currentCharacterName,
            serverKey: (titleData.getActiveServer() || titleData.getConnectedServer(mod) || {}).key || null,
            syncStatus: currentSyncStatus,
            online: cfg.online !== false,
            listServer: shownServer,
            savedServers: typeof titleData.listSavedServers === 'function'
                ? titleData.listSavedServers().map((sv) => ({ key: sv.key, name: sv.name, savedAt: sv.savedAt }))
                : [],
        };
    }

    function importFavorites(ids, mode) {
        const incoming = (Array.isArray(ids) ? ids : [])
            .map((id) => Number(id))
            .filter((id) => Number.isFinite(id) && id > 0);
        if (mode === 'replace') {
            cfg.favorites = incoming;
        } else {
            const set = new Set(cfg.favorites);
            for (const id of incoming) set.add(id);
            cfg.favorites = [...set];
        }
        save();
        broadcastUiState();
        return cfg.favorites.length;
    }

    function toggleFavorite(stringId) {
        const id = Number(stringId);
        if (!Number.isFinite(id) || id <= 0) return cfg.favorites.slice();
        const idx = cfg.favorites.indexOf(id);
        if (idx >= 0) cfg.favorites.splice(idx, 1);
        else cfg.favorites.push(id);
        save();
        broadcastUiState();
        return cfg.favorites.slice();
    }

    function broadcastUiState() {
        if (!uiWindow || uiWindow.isDestroyed()) return;
        try {
            uiWindow.webContents.send('tc-state', buildUiState());
        } catch (_) {}
    }

    function broadcastTitles() {
        if (!uiWindow || uiWindow.isDestroyed()) return;
        try {
            uiWindow.webContents.send('tc-titles', titlesCache);
        } catch (_) {}
    }

    async function refreshTitlesFromServer(source) {
        if (refreshInFlight) {
            if (source === 'ui') broadcastTitles();
            return { ok: false, message: 'Refresh already in progress…' };
        }
        refreshInFlight = true;
        try {
            const updated = await titleData.fetchTitlesFromDataCenter(mod);
            titlesCache = updated;
            if (updated.server && updated.server.key && updated.server.name !== 'unknown') {
                shownServer = { key: updated.server.key, name: updated.server.name };
            }
            titleData.setApplyMap(titleData.rebuildApplyMapFromTitles(updated));
            if (desiredTitle != null) {
                const fixed = titleData.normalizeStoredApplyId(desiredTitle);
                if (fixed !== desiredTitle) {
                    desiredTitle = fixed;
                    cfg.desiredTitle = fixed;
                    save();
                }
            }
            try { titleData.saveTitlesToFile(updated); } catch (_) {}
            broadcastTitles();
            const client = updated.client || (typeof titleData.detectGameClient === 'function' ? titleData.detectGameClient(mod) : null);
            const where = typeof titleData.describeGameClient === 'function'
                ? titleData.describeGameClient(client)
                : (updated.server?.name && updated.server.name !== 'unknown' ? updated.server.name : 'the connected game client');
            const serverName = updated.server && updated.server.name && updated.server.name !== 'unknown'
                ? updated.server.name
                : null;
            const from = serverName ? `${serverName} (${where})` : where;
            const real = Number(updated.realTitleCount) || 0;
            const msg = real
                ? `Loaded ${real.toLocaleString()} titles from ${from}.`
                : `Loaded titles from ${from}. This client has no title list, so titles are guessed (Rare plates only).`;
            if (source !== 'ui' && source !== 'auto') log(msg);
            if (source === 'auto') log(msg);
            return { ok: true, count: updated.length, message: msg, server: updated.server, client };
        } catch (err) {
            const msg = `Refresh failed: ${err.message}`;
            if (source !== 'ui') log(msg);
            return { ok: false, message: msg };
        } finally {
            refreshInFlight = false;
        }
    }

    function uiHotkeyAccel() { return UI_HOTKEY; }

    // With two game windows each has its own Title Changer, and the hotkey belongs to whichever
    // registered it first: never remove one this copy did not register.
    function unregisterUiHotkey() {
        const electron = getElectron();
        if (!electron || !electron.globalShortcut) return;
        if (uiHotkeyRegistered) {
            try { electron.globalShortcut.unregister(uiHotkeyAccel()); } catch (_) {}
        }
        uiHotkeyRegistered = false;
    }

    function registerUiHotkey() {
        const electron = getElectron();
        if (!electron || !electron.globalShortcut) {
            log('UI: no Electron — use TeraToolbox GUI + Start, then title ui');
            return false;
        }
        const accel = uiHotkeyAccel();
        if (uiHotkeyRegistered) return true;
        try {
            if (electron.globalShortcut.register(accel, toggleUi)) {
                uiHotkeyRegistered = true;
                log(`UI hotkey: ${accel}`);
                return true;
            }
        } catch (e) {
            log(`UI hotkey ${accel}: ${e.message}`);
            return false;
        }
        if (!uiHotkeyTakenLogged) {
            uiHotkeyTakenLogged = true;
            log(`UI hotkey: ${accel} is already used by another program or game window. Use title ui`);
        }
        return false;
    }

    function announceUi() {
        if (!global.TeraProxy || !global.TeraProxy.GUIMode) {
            log('UI: CLI mode — use TeraToolbox GUI + Start, then title ui');
            return;
        }
        registerUiHotkey();
    }

    function persistUiGeometry() {
        if (!uiGeometryReady) return;
        if (!uiWindow || uiWindow.isDestroyed()) return;
        const bounds = uiWindow.getBounds();
        if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return;
        cfg.uiX = bounds.x;
        cfg.uiY = bounds.y;
        if (bounds.width >= 320 && bounds.height >= 400) {
            cfg.uiWidth = bounds.width;
            cfg.uiHeight = bounds.height;
        }
    }

    function schedulePersistUiGeometry() {
        if (!uiGeometryReady) return;
        if (uiResizeSaveTimer) {
            try { mod.clearTimeout(uiResizeSaveTimer); } catch (_) {}
        }
        uiResizeSaveTimer = mod.setTimeout(() => {
            uiResizeSaveTimer = null;
            persistUiGeometry();
            save();
        }, 250);
    }

    function savedUiBounds() {
        const bounds = {
            width: Math.max(320, Number(cfg.uiWidth) || DEFAULTS.uiWidth),
            height: Math.max(400, Number(cfg.uiHeight) || DEFAULTS.uiHeight),
        };
        if (Number.isFinite(cfg.uiX) && Number.isFinite(cfg.uiY)) {
            bounds.x = Math.round(cfg.uiX);
            bounds.y = Math.round(cfg.uiY);
        }
        return bounds;
    }

    function clampUiBoundsToScreen(electron, bounds) {
        const screen = electron && electron.screen;
        if (!screen || bounds.x === undefined) return bounds;
        const onScreen = screen.getAllDisplays().some((display) => {
            const area = display.workArea;
            return bounds.x < area.x + area.width - 80
                && bounds.y < area.y + area.height - 80
                && bounds.x + bounds.width > area.x + 80
                && bounds.y + bounds.height > area.y + 80;
        });
        if (onScreen) return bounds;
        const area = screen.getPrimaryDisplay().workArea;
        return Object.assign({}, bounds, {
            x: area.x + Math.max(0, Math.round((area.width - bounds.width) / 2)),
            y: area.y + Math.max(0, Math.round((area.height - bounds.height) / 2)),
        });
    }

    function applySavedUiBounds(electron, win) {
        if (!win || win.isDestroyed()) return;
        let bounds = savedUiBounds();
        bounds = clampUiBoundsToScreen(electron, bounds);
        try { win.setBounds(bounds); } catch (_) {}
    }

    function toggleUi() {
        if (uiWindow && !uiWindow.isDestroyed()) closeUi();
        else openUi();
    }

    function openUi() {
        const electron = getElectron();
        if (!electron || !electron.BrowserWindow) {
            return log('UI: unavailable — open TeraToolbox GUI, press Start, reload title-changer');
        }
        if (uiWindow && !uiWindow.isDestroyed()) {
            uiWindow.focus();
            return;
        }

        const { BrowserWindow, ipcMain } = electron;
        uiGeometryReady = false;
        const saved = savedUiBounds();
        const winOpts = {
            width: saved.width,
            height: saved.height,
            minWidth: 320,
            minHeight: 400,
            resizable: true,
            maximizable: true,
            thickFrame: true,
            show: false,
            alwaysOnTop: true,
            title: 'Title Changer',
            backgroundColor: '#1b1d22',
            webPreferences: {
                nodeIntegration: true,
                contextIsolation: false,
                sandbox: false,
            },
        };
        if (saved.x !== undefined) {
            winOpts.x = saved.x;
            winOpts.y = saved.y;
        }

        uiWindow = new BrowserWindow(winOpts);
        try {
            uiWindow.setResizable(true);
            uiWindow.setMaximizable(true);
            uiWindow.setMinimumSize(320, 400);
        } catch (_) {}
        applySavedUiBounds(electron, uiWindow);

        uiWindow.removeMenu();
        uiWindow.loadFile(path.join(__dirname, 'ui', 'index.html'));
        uiWindow.once('ready-to-show', () => {
            applySavedUiBounds(electron, uiWindow);
            uiWindow.show();
            uiGeometryReady = true;
        });

        // ipcMain is shared by all windows (a second game window has its own Title Changer and window):
        // every handler below only acts on messages from this window.
        const uiContents = uiWindow.webContents;
        const fromThisWindow = (evt) => !!evt && evt.sender === uiContents;

        const onRequestState = (evt) => {
            if (!fromThisWindow(evt)) return;
            if (uiWindow && !uiWindow.isDestroyed()) {
                uiWindow.webContents.send('tc-state', buildUiState());
            }
        };
        const onRequestTitles = (evt) => {
            if (!fromThisWindow(evt)) return;
            if (uiWindow && !uiWindow.isDestroyed()) {
                uiWindow.webContents.send('tc-titles', titlesCache);
                uiWindow.webContents.send('tc-state', buildUiState());
            }
        };
        const onRefresh = async (evt) => {
            if (!fromThisWindow(evt)) return;
            const result = await refreshTitlesFromServer('ui');
            if (uiWindow && !uiWindow.isDestroyed()) {
                uiWindow.webContents.send('tc-refresh-result', result);
            }
        };
        const onSelect = (evt, payload) => {
            if (!fromThisWindow(evt)) return;
            const row = (payload && typeof payload === 'object') ? payload : { id: payload };
            const val = parseInt(row.id, 10);
            if (isNaN(val)) return;
            setDesiredTitle(val, 'ui', row.kind);
            const applyId = resolveApplyId(val, row.kind);
            log(`Title selected: ${row.name || val} (apply id ${applyId})`);
        };
        const onDisable = (evt) => {
            if (!fromThisWindow(evt)) return;
            setDesiredTitle(null, 'ui');
            log('Title override disabled.');
        };
        const onToggleFavorite = (evt, stringId) => {
            if (!fromThisWindow(evt)) return;
            toggleFavorite(stringId);
        };
        const onSetSort = (evt, sortBy) => {
            if (!fromThisWindow(evt)) return;
            if (typeof sortBy === 'string' && sortBy) {
                cfg.sortBy = sortBy;
                save();
                broadcastUiState();
            }
        };
        const onSyncConnect = (evt) => {
            if (!fromThisWindow(evt)) return;
            if (titleSync) titleSync.connect(false);
        };
        const onSyncDisconnect = (evt) => {
            if (!fromThisWindow(evt)) return;
            if (titleSync) titleSync.disconnect();
        };
        const onSyncTest = (evt) => {
            if (!fromThisWindow(evt)) return;
            if (!titleSync || !titleSync.runSelfTest) {
                if (uiWindow && !uiWindow.isDestroyed()) {
                    uiWindow.webContents.send('tc-sync-test-result', { ok: false, checks: [{ name: 'sync', ok: false, detail: 'unavailable' }] });
                }
                return;
            }
            const result = titleSync.runSelfTest() || {};
            if (!Array.isArray(result.checks)) result.checks = [{ name: 'sync', ok: false, detail: result.reason || 'unavailable' }];
            for (const c of result.checks) {
                log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail ? `: ${c.detail}` : ''}`);
            }
            log(result.ok ? 'Live sync ready — when a friend with the same mod changes title, you should see it instantly.' : 'Live sync not ready — fix FAIL items.');
            if (uiWindow && !uiWindow.isDestroyed()) {
                uiWindow.webContents.send('tc-sync-test-result', result);
            }
        };
        const onExportFavorites = (evt) => {
            if (!fromThisWindow(evt)) return;
            if (uiWindow && !uiWindow.isDestroyed()) {
                uiWindow.webContents.send('tc-favorites-export', {
                    version: 1,
                    favorites: cfg.favorites.slice(),
                    character: currentCharacterName,
                });
            }
        };
        const onImportFavorites = (evt, payload) => {
            if (!fromThisWindow(evt)) return;
            const mode = payload && payload.mode === 'replace' ? 'replace' : 'merge';
            const ids = payload && payload.favorites;
            const count = importFavorites(ids, mode);
            log(`Imported ${count} favorite(s) (${mode}).`);
        };

        // A mistake in a window action must not reach Electron: the official Toolbox shows
        // "A JavaScript error occurred in the main process" and the game waits until OK is clicked.
        const ipcRoutes = {
            'tc-request-state': onRequestState,
            'tc-request-titles': onRequestTitles,
            'tc-refresh': onRefresh,
            'tc-select': onSelect,
            'tc-disable': onDisable,
            'tc-toggle-favorite': onToggleFavorite,
            'tc-set-sort': onSetSort,
            'tc-sync-connect': onSyncConnect,
            'tc-sync-disconnect': onSyncDisconnect,
            'tc-sync-test': onSyncTest,
            'tc-export-favorites': onExportFavorites,
            'tc-import-favorites': onImportFavorites,
        };
        const ipcBound = {};
        for (const [channel, handler] of Object.entries(ipcRoutes)) {
            ipcBound[channel] = (...args) => {
                try {
                    handler(...args);
                } catch (e) {
                    try { log(`Window action failed (${channel}): ${(e && e.message) || e}`); } catch (_) {}
                    try { console.error(`[title-changer] ${channel}:`, e); } catch (_) {}
                }
            };
            ipcMain.on(channel, ipcBound[channel]);
        }

        uiWindow.on('resize', schedulePersistUiGeometry);
        uiWindow.on('move', schedulePersistUiGeometry);
        uiWindow.on('moved', schedulePersistUiGeometry);
        uiWindow.on('close', () => {
            persistUiGeometry();
            save();
        });

        uiWindow.on('closed', () => {
            if (uiResizeSaveTimer) {
                try { mod.clearTimeout(uiResizeSaveTimer); } catch (_) {}
                uiResizeSaveTimer = null;
            }
            for (const [channel, bound] of Object.entries(ipcBound)) ipcMain.removeListener(channel, bound);
            uiGeometryReady = false;
            uiWindow = null;
        });
    }

    function closeUi() {
        if (uiWindow && !uiWindow.isDestroyed()) {
            persistUiGeometry();
            save();
            try { uiWindow.close(); } catch (_) {}
        }
        uiWindow = null;
    }

    if (titlesCache.length) {
        let changed = false;
        for (const t of titlesCache) {
            if (t.applyId === undefined) {
                t.applyId = titleData.toApplyId(t.id, t.kind === 'title' ? 'title' : undefined);
                changed = true;
            }
        }
        titleData.applyApplyMapToTitles(titlesCache, titleData.getApplyMap());
        if (changed || titlesCache[0].rarity === undefined) {
            if (titlesCache[0].rarity === undefined) {
                titlesCache = titleData.enrichAll(
                    titlesCache.map((t) => ({ id: t.id, name: t.name })),
                    new Map(),
                    titleData.getApplyMap(),
                );
            }
            titleData.saveTitlesToFile(titlesCache);
        }
        titleData.hydrateTitlesCache(titlesCache);
        if (desiredTitle != null) {
            const fixed = titleData.normalizeStoredApplyId(desiredTitle);
            if (fixed !== desiredTitle) {
                desiredTitle = fixed;
                cfg.desiredTitle = fixed;
                save();
            }
        }
    }

    let autoRefreshKey = null;
    let autoRefreshAttempts = 0;
    let autoRefreshPending = false;
    async function maybeAutoRefreshFromClient() {
        if (refreshInFlight) {
            autoRefreshPending = true;
            return;
        }
        const client = typeof titleData.detectGameClient === 'function' ? titleData.detectGameClient(mod) : null;
        const server = typeof titleData.getConnectedServer === 'function' ? titleData.getConnectedServer(mod) : null;
        if (!server || server.id == null || !server.name || server.name === 'unknown') {
            if (autoRefreshAttempts < 8) {
                autoRefreshAttempts += 1;
                scheduleAutoRefresh();
            }
            return;
        }
        autoRefreshAttempts = 0;
        const key = `${client?.root || client?.name || 'default'}|${server.key}`;
        if (autoRefreshKey === key) return;
        showSavedServerTitles(server);
        const result = await refreshTitlesFromServer('auto');
        if (result.ok) {
            autoRefreshKey = key;
            broadcastUiState();
        } else {
            log(result.message || 'Auto title dump skipped.');
        }
        if (autoRefreshPending) {
            autoRefreshPending = false;
            scheduleAutoRefresh();
        }
    }

    /** On a server switch, show that server's saved list right away; the client read that follows updates it. */
    function showSavedServerTitles(server) {
        if (!server || !server.key || (shownServer && shownServer.key === server.key)) return false;
        if (typeof titleData.loadServerTitles !== 'function') return false;
        const saved = titleData.loadServerTitles(server.key);
        if (!saved) return false;
        titleData.setActiveServer(server);
        titlesCache = saved.titles;
        titleData.hydrateTitlesCache(titlesCache);
        try { titleData.saveTitlesToFile(titlesCache); } catch (_) {}
        shownServer = { key: server.key, name: server.name };
        broadcastTitles();
        broadcastUiState();
        return true;
    }

    function scheduleAutoRefresh() {
        try {
            mod.setTimeout(() => { maybeAutoRefreshFromClient(); }, 1800);
        } catch (_) {
            maybeAutoRefreshFromClient().catch(() => {});
        }
    }

    const onClientReady = () => scheduleAutoRefresh();
    try {
        if (mod.clientInterface && typeof mod.clientInterface.on === 'function') {
            mod.clientInterface.on('ready', onClientReady);
        }
    } catch (_) {}

    mod.setTimeout(() => {
        announceUi();
        refreshGameId();
        registerZoneListener();
        const name = getCharName();
        if (name) switchCharacter(name);
        if (desiredTitle !== null) scheduleApplyBursts();
        for (const entry of Object.values(learnedApply)) {
            if (titleData.needsMetaRefresh(entry)) {
                scheduleLearnApplyId(entry.applyId, 'Refreshing title');
            }
        }
        if (titleSync && cfg.online !== false) {
            currentSyncStatus = titleSync.isConnected() ? 'connected' : 'disconnected';
        }
        scheduleAutoRefresh();
    }, 500);

    this.destructor = () => {
        if (onChangeZone && mod.game && mod.game.me) {
            try { mod.game.me.removeListener('change_zone', onChangeZone); } catch (_) {}
        }
        try { if (mod.game) mod.game.removeListener('leave_game', onLeaveGame); } catch (_) {}
        try { if (mod.clientInterface) mod.clientInterface.removeListener('ready', onClientReady); } catch (_) {}
        if (titleSync) titleSync.destroy();
        unregisterUiHotkey();
        closeUi();
        mod.command.remove('title');
    };
};
