'use strict';

const fs = require('fs');
const path = require('path');

const TITLES_PATH = path.join(__dirname, 'titles.json');
const LEARNED_APPLY_PATH = path.join(__dirname, 'learned-apply.json');

const COLOR_HEX = {
    white: '#e8eaed',
    yellow: '#fde047',
    orange: '#fb923c',
    red: '#f87171',
    blue: '#60a5fa',
    purple: '#c084fc',
    gold: '#fbbf24',
    green: '#4ade80',
    pink: '#f472b6',
    cyan: '#22d3ee',
};

const GRADE_MAP = {
    0: { rarity: 'Common', color: 'white' },
    1: { rarity: 'Uncommon', color: 'yellow' },
    2: { rarity: 'Rare', color: 'orange' },
    3: { rarity: 'Very Rare', color: 'orange' },
    4: { rarity: 'Legendary', color: 'gold' },
    5: { rarity: 'Unique', color: 'purple' },
};

const SUFFIX_META = {
    1: { rarity: 'Common', color: 'white', kind: 'title' },
    501: { rarity: 'Common', color: 'white', kind: 'title' },
    411: { rarity: 'Very Rare', color: 'red', kind: 'title' },
    5: { rarity: 'Common', color: 'white', kind: 'title' },
    101: { rarity: 'Rare', color: 'yellow', kind: 'title' },
    201: { rarity: 'Rare', color: 'orange', kind: 'title' },
    2: { kind: 'description' },
    3: { kind: 'description' },
    4: { kind: 'org' },
    800: { kind: 'counter' },
    801: { kind: 'counter' },
    802: { kind: 'counter' },
    80: { kind: 'action' },
};

function hexForColor(name) {
    if (!name) return COLOR_HEX.white;
    return COLOR_HEX[String(name).toLowerCase()] || COLOR_HEX.white;
}

const TITLE_APPLY_SUFFIXES = new Set([1, 5, 101, 201, 411, 501]);

/** Packet apply id → StrSheet string id for event titles when TitleData is unavailable. */
const KNOWN_EVENT_APPLY_LINKS = {
    99300: { stringIds: [99124618], name: 'Leaflet' },
    99301: { stringIds: [99124600], name: 'Outshining the Queen' },
    99302: { stringIds: [99124601], name: 'Queen Slayer' },
    99303: { stringIds: [99124602], name: 'Bloody Retribution' },
    99304: { stringIds: [99124620], name: 'Wonder of Winter' },
    99305: { stringIds: [99124603], name: 'Revenge of the Azart' },
    99306: { stringIds: [99124632], name: 'Easter Bunny' },
    99307: { stringIds: [99124638], name: 'Lord of the Oceans' },
    99308: { stringIds: [99124639], name: 'Master of the Seas' },
    99309: { stringIds: [99124640], name: 'Conqueror of the Abyss' },
    99310: { stringIds: [99124641], name: 'Whisper of the Abyss' },
    99311: { stringIds: [99124634], name: 'Mad Hazard' },
    99312: { stringIds: [99124636], name: 'Summer Time' },
};

/** Asura custom event plates with green nameplate FX (red 411 plates start at 99315). */
const GREEN_EVENT_APPLY_MIN = 99300;
const GREEN_EVENT_APPLY_MAX = 99314;

function isGreenEventApplyId(applyId) {
    const aid = Number(applyId);
    return Number.isFinite(aid) && aid >= GREEN_EVENT_APPLY_MIN && aid <= GREEN_EVENT_APPLY_MAX;
}

const STRING_REF_ATTRS = [
    'stringId', 'nameStringId', 'titleStringId', 'strId', 'title',
    'rewardTitle', 'descStringId', 'descriptionStringId', 'achievementStringId',
];

let cachedApplyMap = null;

function setApplyMap(map) {
    cachedApplyMap = map && map.size ? map : null;
}

function getApplyMap() {
    return cachedApplyMap;
}

function collectStringRefIds(attrs, out) {
    if (!attrs || !out) return;
    for (const key of STRING_REF_ATTRS) {
        const n = Number(attrs[key]);
        if (Number.isFinite(n) && n > 0) out.add(n);
    }
    for (const [key, val] of Object.entries(attrs)) {
        if (STRING_REF_ATTRS.includes(key) || key === 'id') continue;
        const n = Number(val);
        if (Number.isFinite(n) && n >= 1000 && /string|title|name|str|desc/i.test(key)) {
            out.add(n);
        }
    }
}

function collectStringRefsFromTitleEntry(entry) {
    const refs = new Set();
    const attrs = entry?.attributes || {};
    collectStringRefIds(attrs, refs);
    for (const [key, val] of Object.entries(attrs)) {
        if (key === 'id') continue;
        const n = Number(val);
        if (Number.isFinite(n) && n >= 1000) refs.add(n);
    }
    if (entry?.children) {
        for (const child of entry.children) {
            collectStringRefIds(child.attributes, refs);
            for (const val of Object.values(child.attributes || {})) {
                const n = Number(val);
                if (Number.isFinite(n) && n >= 1000) refs.add(n);
            }
        }
    }
    return refs;
}

function metaFromTitleDataGrade(attrs) {
    if (!attrs) return null;
    const gradeKeys = ['grade', 'titleGrade', 'rank', 'rarity'];
    for (const gk of gradeKeys) {
        if (attrs[gk] === undefined) continue;
        const grade = Number(attrs[gk]);
        if (Number.isFinite(grade) && GRADE_MAP[grade]) return GRADE_MAP[grade];
    }
    return null;
}

function isEventApplyId(applyId) {
    const aid = Number(applyId);
    return Number.isFinite(aid) && aid >= 99000 && aid < 100000;
}

const ANIMATED_APPLY_SKIP = new Set([999]);
const ANIMATED_APPLY_SEED = new Set([
    540001, 540002, 800000,
    540020, 556512,
]);
/** Unique-color plates (gold/yellow 101) with no nameplate FX — Bloody God, Void Emperor, … */
const UNIQUE_COLOR_APPLY_IDS = new Set([
    53000, 510039, 510050, 510057, 510066, 510077,
    99323, 99324,
]);
const BLANK_APPLY_IDS = new Set([
    540007, 540015, 540017, 540019, 540021, 540023, 540052, 540057,
    550108, 550109, 550295, 550300,
    556443, 556445,
]);
const BLANK_APPLY_PATH = path.join(__dirname, 'blank-apply-ids.json');

function loadBlankApplyIds() {
    try {
        if (!fs.existsSync(BLANK_APPLY_PATH)) return;
        const extra = JSON.parse(fs.readFileSync(BLANK_APPLY_PATH, 'utf8'));
        for (const id of extra || []) {
            const n = Number(id);
            if (Number.isFinite(n) && n > 0) BLANK_APPLY_IDS.add(n);
        }
    } catch (_) {}
}

function rememberBlankApplyId(applyId) {
    const n = Number(applyId);
    if (!Number.isFinite(n) || n <= 0 || BLANK_APPLY_IDS.has(n)) return false;
    BLANK_APPLY_IDS.add(n);
    try { fs.writeFileSync(BLANK_APPLY_PATH, JSON.stringify([...BLANK_APPLY_IDS])); } catch (_) {}
    return true;
}

loadBlankApplyIds();
const TITLE_FX_ATTR = /effect|fx|anim|particle|aura|shader|classfx|titleclass|titlefx|titleStyle|fontSwap|nameplate|glow/i;
const ANIMATED_NAME_RE = /^(ace|the colosseum grand champion|the colosseum champion|demokron exterminator|harbinger of shadows)$/i;
const ANIMATED_NAME_PARTIAL_RE = /^(skyring|fraywind|stronghold|shore hold) grand champion$|^(skyring|fraywind|stronghold) champion$|^the champion of shore hold$/i;
const LEADERBOARD_FIRST_RE = /leaderboard rewards[\s\S]*1st place|first place on the battleground leaderboard/i;
const GOLD_COLORS = new Set(['yellow', 'gold', 'orange']);

function looksAnimatedName(name) {
    const n = String(name || '').trim();
    if (!n) return false;
    return ANIMATED_NAME_RE.test(n) || ANIMATED_NAME_PARTIAL_RE.test(n);
}

function applyIdOfTitle(t) {
    if (!t) return null;
    if (t.applyId != null) return Number(t.applyId);
    const id = Number(t.id);
    if (Number.isFinite(id) && id >= 1000) return Math.floor(id / 1000);
    return Number.isFinite(id) ? id : null;
}

function looksLikeJunkFxName(name) {
    const n = String(name || '').trim();
    if (!n) return true;
    if (/^(win as |level$|southern arun$)/i.test(n)) return true;
    if (/collection_title/i.test(n)) return true;
    if (/unique title\.?\s*colou?r:/i.test(n)) return true;
    if (/leaderboard/i.test(n)) return true;
    if (/if shown/i.test(n)) return true;
    if (n.length > 42) return true;
    if (/^(find |defeat |achieve |climb |caught |place on |read |first place)/i.test(n)) return true;
    return false;
}

/**
 * Apply ids of real titles whose grade has a nameplate effect in this client
 * (NamePlate/Resource/UserName/SpecificEffect, saved on each real row as nameplateFx).
 * Null when the list came from a client without that effect list (or before a refresh).
 */
function clientFxApplyIds(titles) {
    let found = false;
    const ids = new Set();
    for (const t of titles || []) {
        if (!t || !t.realTitle || typeof t.nameplateFx !== 'boolean') continue;
        found = true;
        if (!t.nameplateFx) continue;
        const aid = Number(t.applyId);
        if (Number.isFinite(aid) && !BLANK_APPLY_IDS.has(aid)) ids.add(aid);
    }
    return found ? ids : null;
}

function collectAnimatedApplyIds(titles, extraIds) {
    // The client's own effect list wins over the built-in guesses below.
    const fromClient = clientFxApplyIds(titles);
    if (fromClient) return fromClient;
    const ids = new Set(ANIMATED_APPLY_SEED);
    const asura = asuraCustomsEnabled();
    if (asura) {
        for (let id = GREEN_EVENT_APPLY_MIN; id <= GREEN_EVENT_APPLY_MAX; id++) ids.add(id);
        for (const key of Object.keys(KNOWN_EVENT_APPLY_LINKS)) ids.add(Number(key));
    }
    for (const id of extraIds || []) {
        const n = Number(id);
        if (!Number.isFinite(n) || n <= 0) continue;
        if (ANIMATED_APPLY_SKIP.has(n) || UNIQUE_COLOR_APPLY_IDS.has(n) || BLANK_APPLY_IDS.has(n)) continue;
        if (!asura && isAsuraOnlyApplyId(n)) continue;
        ids.add(n);
    }
    for (const t of titles || []) {
        if (!t) continue;
        const namedFx = looksAnimatedName(t.name) && !looksLikeJunkFxName(t.name);
        if (t.kind && t.kind !== 'title' && !namedFx) continue;
        const aid = Number(t.applyId);
        if (!Number.isFinite(aid) || ANIMATED_APPLY_SKIP.has(aid) || BLANK_APPLY_IDS.has(aid)) continue;
        if (UNIQUE_COLOR_APPLY_IDS.has(aid)) continue;
        if (!asura && isAsuraOnlyApplyId(aid)) continue;
        if (namedFx) ids.add(aid);
        const suf = Number(t.id) % 1000;
        if (asura && suf === 411 && !looksLikeJunkFxName(t.name)) ids.add(aid);
        if (asura && suf === 5 && isEventApplyId(aid) && /\bchampion\b/i.test(String(t.name || '')) && !looksLikeJunkFxName(t.name)) {
            ids.add(aid);
        }
    }
    for (const id of UNIQUE_COLOR_APPLY_IDS) ids.delete(id);
    if (!asura) {
        for (const id of [...ids]) {
            if (isAsuraOnlyApplyId(id)) ids.delete(id);
        }
    }
    ids.delete(999);
    return ids;
}

let animatedIdsCache = { titles: null, extraKey: '', ids: null };

function invalidateAnimatedCache() {
    animatedIdsCache = { titles: null, extraKey: '', ids: null };
}

function animatedApplyIdSet(titles, extraIds) {
    const extraKey = extraIds && extraIds.length ? extraIds.join(',') : '';
    if (animatedIdsCache.titles === titles && animatedIdsCache.extraKey === extraKey && animatedIdsCache.ids) {
        return animatedIdsCache.ids;
    }
    const ids = collectAnimatedApplyIds(titles, extraIds);
    animatedIdsCache = { titles, extraKey, ids };
    return ids;
}

function isBlankNameplateTitle(t) {
    const aid = applyIdOfTitle(t);
    return Number.isFinite(aid) && BLANK_APPLY_IDS.has(aid);
}

function isBlankNameplateApplyId(applyId) {
    return BLANK_APPLY_IDS.has(Number(applyId));
}

function hasLeaderboardRewardString(t, titles) {
    const aid = applyIdOfTitle(t);
    if (!Number.isFinite(aid)) return false;
    if (LEADERBOARD_FIRST_RE.test(String(t.name || ''))) return true;
    return (titles || []).some((x) => (
        Number(x.applyId) === aid && LEADERBOARD_FIRST_RE.test(String(x.name || ''))
    ));
}

function isHiddenNonWearableTitle(t, titles) {
    if (isBlankNameplateTitle(t)) return true;
    if (looksAnimatedName(t?.name) && !looksLikeJunkFxName(t?.name)) return false;
    if (t && t.inTitleData === false && hasLeaderboardRewardString(t, titles)) {
        const aid = applyIdOfTitle(t);
        return !ANIMATED_APPLY_SEED.has(aid);
    }
    return false;
}

function isAnimatedTitle(t, titles) {
    if (!t) return false;
    if (isBlankNameplateTitle(t)) return false;
    const aid = applyIdOfTitle(t);
    if (!Number.isFinite(aid) || ANIMATED_APPLY_SKIP.has(aid) || BLANK_APPLY_IDS.has(aid)) return false;
    if (t.realTitle && typeof t.nameplateFx === 'boolean') return t.nameplateFx;
    if (UNIQUE_COLOR_APPLY_IDS.has(aid)) return false;
    if (titles && titles.length) return animatedApplyIdSet(titles).has(aid);
    if (ANIMATED_APPLY_SEED.has(aid)) return true;
    if (looksAnimatedName(t.name) && !looksLikeJunkFxName(t.name)) return true;
    return t.animated === true;
}

function isGoldTitle(t) {
    if (!t) return false;
    const color = String(t.color || '').toLowerCase();
    if (GOLD_COLORS.has(color)) return true;
    const hex = String(t.hex || '').toLowerCase();
    return hex === '#fde047' || hex === '#fbbf24' || hex === '#fb923c';
}

/** Window tiers, best first. Colours are the same on every server. */
const RARITY_TIERS = ['FX Rare', 'Very Rare', 'Rare', 'Common'];
const TIER_COLOR = { 'FX Rare': 'purple', 'Very Rare': 'red', 'Rare': 'orange', 'Common': 'white' };

/**
 * Achievement grade → tier. The client colours titles by grade (NamePlate → FontColor →
 * AchievementTitle): 0–1 white, 2–4 yellow/orange, 11 and up are one-off titles with a
 * colour of their own (battleground champions, raid and event titles, custom titles).
 */
function rarityForGrade(grade) {
    if (grade === null || grade === undefined || grade === '') return null;
    const g = Number(grade);
    if (!Number.isFinite(g)) return null;
    if (g >= 5) return 'Very Rare';
    if (g >= 2) return 'Rare';
    return 'Common';
}

function displayRarity(t, titles) {
    if (isAnimatedTitle(t, titles)) return 'FX Rare';
    if (t && t.realTitle) return rarityForGrade(t.grade) || 'Common';
    return 'Common';
}

function displayColor(t, titles) {
    return TIER_COLOR[displayRarity(t, titles)] || 'white';
}

function displayHex(t, titles) {
    return hexForColor(displayColor(t, titles));
}

function markAnimatedTitles(titles, extraIds) {
    invalidateAnimatedCache();
    const ids = collectAnimatedApplyIds(titles, extraIds);
    let changed = false;
    for (const t of titles || []) {
        if (t.applyId == null) continue;
        const next = ids.has(Number(t.applyId));
        if (!!t.animated !== next) {
            t.animated = next;
            changed = true;
        }
    }
    return { changed, ids };
}

function isAnimatedApplyId(applyId, titles) {
    const aid = Number(applyId);
    if (!Number.isFinite(aid) || ANIMATED_APPLY_SKIP.has(aid)) return false;
    if (titles && titles.length && clientFxApplyIds(titles)) return animatedApplyIdSet(titles).has(aid);
    if (UNIQUE_COLOR_APPLY_IDS.has(aid)) return false;
    if (titles && titles.length) return animatedApplyIdSet(titles).has(aid);
    if (ANIMATED_APPLY_SEED.has(aid)) return true;
    return false;
}

function collectApplyIdsForScan(titles, asura) {
    const ids = new Set(ANIMATED_APPLY_SEED);
    for (const t of titles || []) {
        const aid = Number(t?.applyId);
        if (!Number.isFinite(aid) || aid <= 0) continue;
        if (!asura && isAsuraOnlyApplyId(aid)) continue;
        ids.add(aid);
    }
    return [...ids];
}

async function discoverAnimatedApplyIds(mod, titles) {
    const extra = [];
    const server = getConnectedServer(mod);
    if (server && server.id != null) setActiveServer(server);
    const asura = asuraCustomsEnabled();
    const list = Array.isArray(titles) && titles.length ? titles : (loadTitlesFromFile() || []);
    const applyIds = collectApplyIdsForScan(list, asura);
    const { rows, attempts } = await queryTitleDataRows(mod, applyIds);
    const keyCounts = {};
    const byId = new Map();

    function emptyFxVal(val) {
        return val === undefined || val === null || val === '' || val === 0 || val === '0'
            || val === false || val === 'false';
    }

    function walkFx(entry, onHit) {
        const attrs = entry?.attributes || {};
        for (const [key, val] of Object.entries(attrs)) {
            if (key === 'id') continue;
            if (emptyFxVal(val)) continue;
            if (TITLE_FX_ATTR.test(key)) onHit(key, val, 'attr');
        }
        for (const child of entry?.children || []) {
            if (TITLE_FX_ATTR.test(child.name || '')) onHit(child.name, child.attributes || true, 'child');
            for (const [key, val] of Object.entries(child.attributes || {})) {
                if (emptyFxVal(val)) continue;
                if (TITLE_FX_ATTR.test(key)) onHit(key, val, 'child-attr');
            }
        }
    }

    for (const entry of rows) {
        const id = Number(entry.attributes?.id);
        if (Number.isFinite(id) && id > 0) byId.set(id, entry);
        for (const key of Object.keys(entry.attributes || {})) {
            keyCounts[key] = (keyCounts[key] || 0) + 1;
        }
    }

    const knownFx = [...ANIMATED_APPLY_SEED];
    const signatureKeys = new Set();
    const knownAttrs = {};
    const useSignature = rows.length >= 50;
    for (const id of knownFx) {
        const row = byId.get(id);
        if (!row) continue;
        knownAttrs[id] = row.attributes || {};
        if (!useSignature) continue;
        walkFx(row, (key) => {
            const freq = keyCounts[key] || 0;
            if (freq <= Math.max(8, Math.floor(rows.length * 0.08))) signatureKeys.add(key);
        });
        for (const [key, val] of Object.entries(row.attributes || {})) {
            if (key === 'id' || emptyFxVal(val)) continue;
            const freq = keyCounts[key] || 0;
            if (freq > 0 && freq <= Math.max(8, Math.floor(rows.length * 0.08))) signatureKeys.add(key);
        }
    }

    const details = [];
    for (const entry of rows) {
        const id = Number(entry.attributes?.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        if (ANIMATED_APPLY_SKIP.has(id) || UNIQUE_COLOR_APPLY_IDS.has(id) || BLANK_APPLY_IDS.has(id)) continue;
        if (!asura && isAsuraOnlyApplyId(id)) continue;

        const why = [];
        walkFx(entry, (key, val, kind) => why.push(`${kind}:${key}`));
        if (!why.length && useSignature && signatureKeys.size) {
            for (const key of signatureKeys) {
                const val = entry.attributes?.[key];
                if (!emptyFxVal(val)) why.push(`sig:${key}`);
            }
        }
        if (!why.length) continue;
        extra.push(id);
        if (details.length < 120) {
            details.push({ id, why: [...new Set(why)].slice(0, 8) });
        }
    }

    try {
        fs.writeFileSync(path.join(__dirname, 'title-fx-scan.json'), JSON.stringify({
            server,
            scanned: rows.length,
            fxCount: extra.length,
            fxIds: extra,
            applyIdsQueried: applyIds.length,
            attempts,
            signatureKeys: [...signatureKeys],
            knownAttrs,
            attributeKeys: keyCounts,
            details,
            savedAt: Date.now(),
        }, null, 2));
    } catch (_) {}

    try {
        if (typeof mod.log === 'function') {
            mod.log(`TitleData FX scan: ${rows.length} row(s), ${extra.length} with effect attrs`);
        }
    } catch (_) {}

    return extra;
}

function inferCategoryForApplyId(applyId, source) {
    const aid = Number(applyId);
    if (isEventApplyId(aid)) return 'event';
    if (source === 'discovered') return 'discovered';
    if (aid < 1000) return 'achievement';
    return 'title-data';
}

function inferRarityForApplyId(applyId) {
    const aid = Number(applyId);
    if (isEventApplyId(aid)) return { rarity: 'Special', color: 'green' };
    return { rarity: 'Common', color: 'white' };
}

function isPlaceholderTitleName(name) {
    return !name || /^Title #\d+$/.test(String(name).trim());
}

function isEmptyTitleName(name) {
    const n = String(name || '').trim();
    if (!n) return true;
    if (isPlaceholderTitleName(n)) return true;
    if (/^unknown$/i.test(n)) return true;
    if (/^Entry_\d+$/i.test(n)) return true;
    if (/^[\s?.\-_*#]+$/.test(n)) return true;
    return false;
}

function stripEmptyTitles(titles) {
    if (!Array.isArray(titles)) return false;
    const before = titles.length;
    for (let i = titles.length - 1; i >= 0; i--) {
        if (isEmptyTitleName(titles[i]?.name)) titles.splice(i, 1);
    }
    return titles.length !== before;
}

function getConnectedServer(mod) {
    let id = null;
    let name = 'unknown';
    try {
        id = mod?.serverId != null ? mod.serverId : (mod?.game?.me?.serverId ?? null);
        const list = mod?.serverList || mod?.connection?.metadata?.serverList;
        if (id != null && list?.[id]?.name) name = String(list[id].name);
    } catch (_) {}
    return {
        id,
        name,
        key: id == null ? 'unknown' : `${id}-${name}`,
    };
}

const CLIENT_HINTS = [
    { name: 'Asura', re: /tera asura|[\\/]asura([\\/]|$)/i },
    { name: 'Agaia', re: /agaia|agais/i },
    { name: 'Classic', re: /europe classic|[\\/]classic([\\/]|$)/i },
];

let lastDetectedClient = null;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function realPathSafe(p) {
    if (!p) return p;
    try { return fs.realpathSync.native(p); } catch (_) {
        try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); }
    }
}

const GENERIC_CLIENT_DIRS = new Set(['tera', 'binaries', 'bin', 'client', 's1game', 's1data', 'games']);

function nameClientFromPath(p) {
    const s = String(p || '');
    for (const hint of CLIENT_HINTS) {
        if (hint.re.test(s)) return hint.name;
    }
    const parts = s.split(/[\\/]+/).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i];
        if (GENERIC_CLIENT_DIRS.has(part.toLowerCase())) continue;
        return part;
    }
    return 'Unknown';
}

function listDataCenterFiles(clientRoot) {
    if (!clientRoot) return [];
    const dirs = [
        path.join(clientRoot, 'S1Game', 'S1Data'),
        path.join(clientRoot, 'Game', 'S1Game', 'S1Data'),
        path.join(clientRoot, 'TERA', 'S1Game', 'S1Data'),
    ];
    const files = [];
    for (const dir of dirs) {
        try {
            if (!fs.existsSync(dir)) continue;
            for (const name of fs.readdirSync(dir)) {
                if (/^DataCenter_Final_/i.test(name) && /\.dat$/i.test(name)) {
                    files.push(path.join(dir, name));
                }
            }
        } catch (_) {}
    }
    return files;
}

function pickDataCenterFile(files, language) {
    if (!files.length) return null;
    const lang = String(language || 'EUR').toUpperCase();
    const aliases = {
        EUR: ['EUR', 'EU', 'ENG', 'EN'],
        USA: ['USA', 'NA', 'EN'],
        RUS: ['RUS', 'RU'],
        FRA: ['FRA', 'FR'],
        GER: ['GER', 'DE'],
    };
    const tags = aliases[lang] || [lang];
    for (const tag of tags) {
        const hit = files.find((f) => new RegExp(`DataCenter_Final_${tag}\\.dat$`, 'i').test(f));
        if (hit) return hit;
    }
    return files.find((f) => /DataCenter_Final_EUR\.dat$/i.test(f)) || files[0];
}

function getClientLanguage(mod) {
    try {
        const lang = mod?.language || mod?.clientInterface?.info?.language;
        if (!lang) return 'EUR';
        const s = String(lang).toUpperCase();
        if (s === 'EU' || s === 'EN' || s === 'ENG') return 'EUR';
        return s;
    } catch (_) {
        return 'EUR';
    }
}

function detectGameClient(mod) {
    let binaries = null;
    try {
        binaries = mod?.clientFolder || mod?.clientInterface?.info?.path || null;
    } catch (_) {}
    let root = binaries ? path.resolve(binaries, '..') : null;
    if (root) root = realPathSafe(root);

    if (!root || !fs.existsSync(root)) {
        const saved = loadTitlesServerMeta();
        if (saved?.clientRoot && fs.existsSync(saved.clientRoot)) root = saved.clientRoot;
    }

    const language = getClientLanguage(mod);
    const files = listDataCenterFiles(root);
    const dataCenterFile = pickDataCenterFile(files, language);
    const detected = {
        name: nameClientFromPath(root || binaries || ''),
        root: root || null,
        binaries: binaries || null,
        language,
        dataCenterFile: dataCenterFile || null,
        dataCenterName: dataCenterFile ? path.basename(dataCenterFile) : null,
    };
    lastDetectedClient = detected;
    return detected;
}

function describeGameClient(client) {
    const c = client || lastDetectedClient;
    if (!c) return 'the connected game client';
    const short = /^(Asura|Agaia|Classic)$/.test(c.name || '');
    const name = !c.name || c.name === 'Unknown'
        ? 'this game client'
        : (short ? `${c.name} client` : c.name);
    return c.dataCenterName ? `${name} (${c.dataCenterName})` : name;
}

async function waitForClientDataCenter(mod, timeoutMs = 15000) {
    if (typeof mod?.queryData !== 'function') return false;
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const { rows, error } = await queryDataTry(mod, '/StrSheet_Achievement/String@id=?/', [1001], false, false);
        if (rows.length) return true;
        if (error && !/closed|not connected|not ready/i.test(String(error)) && Date.now() - start > 1500) {
            return true;
        }
        await sleep(400);
    }
    const probe = await queryDataTry(mod, '/StrSheet_Achievement/String/', [], true, false);
    return probe.rows.length > 0;
}

async function collectTitleStrings(mod) {
    const raw = [];
    const knownIds = new Set();
    function addEntries(entries) {
        for (const entry of entries || []) {
            const attrs = entry.attributes || {};
            const id = Number(attrs.id);
            if (!Number.isFinite(id) || knownIds.has(id)) continue;
            const name = attrs.string || attrs.name || attrs.title || '';
            if (!name) continue;
            knownIds.add(id);
            raw.push({ id, name });
        }
    }

    const jobs = [
        () => queryAll(mod, '/StrSheet_Achievement/String/', true, false),
        async () => (await queryDataTry(mod, '/StrSheet_Achievement/String@id>=?/', [1], true, false)).rows,
        () => queryAll(mod, '/StrSheet_Title/String/', true, false),
        async () => (await queryDataTry(mod, '/StrSheet_Title/String@id>=?/', [1], true, false)).rows,
        () => queryAll(mod, '/StrSheet_Achievement/', true, true),
    ];
    for (const job of jobs) {
        try { addEntries(await job()); } catch (_) {}
    }
    return raw;
}

const TITLES_SERVER_PATH = path.join(__dirname, 'titles-server.json');

/** True/false after a live DataCenter refresh. Null until known. */
let asuraClientDumpCache = null;

function saveTitlesServerMeta(server) {
    try {
        const prev = loadTitlesServerMeta() || {};
        const sameServer = !!(prev.serverKey && server && server.key && prev.serverKey === server.key);
        const dumpFlag = asuraClientDumpCache != null
            ? asuraClientDumpCache
            : (sameServer && typeof prev.asuraClientDump === 'boolean' ? prev.asuraClientDump : undefined);
        const client = lastDetectedClient;
        const payload = {
            serverKey: server.key,
            serverId: server.id,
            serverName: server.name,
            refreshedAt: Date.now(),
        };
        if (typeof dumpFlag === 'boolean') payload.asuraClientDump = dumpFlag;
        if (client) {
            payload.clientName = client.name;
            payload.clientRoot = client.root;
            payload.clientLanguage = client.language;
            payload.dataCenterFile = client.dataCenterFile;
        }
        fs.writeFileSync(TITLES_SERVER_PATH, JSON.stringify(payload, null, 2));
    } catch (_) {}
}

function loadTitlesServerMeta() {
    try {
        if (!fs.existsSync(TITLES_SERVER_PATH)) return null;
        const parsed = JSON.parse(fs.readFileSync(TITLES_SERVER_PATH, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
        return null;
    }
}

let activeServerCache = null;

function setActiveServer(server) {
    if (server && typeof server === 'object') {
        const next = {
            id: server.id != null ? server.id : server.serverId,
            name: server.name || server.serverName || 'unknown',
            key: server.key || server.serverKey || null,
        };
        if (next.id != null && !next.key) {
            next.key = `${next.id}-${next.name}`;
        }
        const prev = activeServerCache;
        if (prev && prev.key && next.key && prev.key !== next.key) {
            asuraClientDumpCache = null;
        }
        activeServerCache = next;
        saveTitlesServerMeta({
            key: activeServerCache.key,
            id: activeServerCache.id,
            name: activeServerCache.name,
        });
    }
    invalidateAnimatedCache();
}

function getActiveServer() {
    if (activeServerCache) return activeServerCache;
    const saved = loadTitlesServerMeta();
    if (!saved) return null;
    return {
        id: saved.serverId,
        name: saved.serverName,
        key: saved.serverKey,
    };
}

function isAsuraServer(server) {
    const s = server || getActiveServer();
    if (!s) return false;
    const id = Number(s.id);
    if (id === 500) return true;
    const name = String(s.name || s.key || '');
    return /asura/i.test(name);
}

/** Local 100.02 uses planet id 2800 (same as live Agaia). Match by name only. */
function isLocalTestServer(server) {
    const s = server || getActiveServer();
    if (!s) return false;
    const name = String(s.name || s.key || '');
    if (/agaia|agais/i.test(name)) return false;
    return /local(\s+test)?(\s+shard)?|local\s*100|100\.02/i.test(name);
}

const ASURA_CLIENT_STRING_IDS = (() => {
    const ids = new Set();
    for (const known of Object.values(KNOWN_EVENT_APPLY_LINKS)) {
        for (const sid of known.stringIds || []) ids.add(Number(sid));
    }
    return ids;
})();

function dumpHasAsuraClientStrings(titles) {
    for (const t of titles || []) {
        if (ASURA_CLIENT_STRING_IDS.has(Number(t.id))) return true;
    }
    return false;
}

function rememberAsuraClientDump(value) {
    const next = !!value;
    if (asuraClientDumpCache !== next) invalidateAnimatedCache();
    asuraClientDumpCache = next;
}

function persistedAsuraClientDump() {
    if (asuraClientDumpCache != null) return asuraClientDumpCache;
    const meta = loadTitlesServerMeta();
    if (meta && typeof meta.asuraClientDump === 'boolean') {
        asuraClientDumpCache = meta.asuraClientDump;
        return asuraClientDumpCache;
    }
    return false;
}

function titlesContainAsuraCustoms(titles) {
    if (dumpHasAsuraClientStrings(titles)) return true;
    for (const t of titles || []) {
        if (!t || (t.kind && t.kind !== 'title')) continue;
        if (isAsuraOnlyApplyId(t.applyId)) return true;
    }
    return false;
}

/**
 * Custom plates (99300–99324) follow the DataCenter of the client you are in.
 * A server name or id does not turn them on. A different server does not keep
 * the previous dump.
 */
function asuraCustomsEnabled(titles) {
    if (Array.isArray(titles) && titles.length) return titlesContainAsuraCustoms(titles);
    if (asuraClientDumpCache != null) return asuraClientDumpCache === true;
    const meta = loadTitlesServerMeta();
    const active = getActiveServer();
    if (!meta || typeof meta.asuraClientDump !== 'boolean') return false;
    if (active && active.key && meta.serverKey && active.key !== meta.serverKey) return false;
    const client = lastDetectedClient;
    if (client && client.root && meta.clientRoot
        && path.normalize(client.root).toLowerCase() !== path.normalize(meta.clientRoot).toLowerCase()) {
        return false;
    }
    return meta.asuraClientDump;
}

/** Asura custom cosmetics only. Agaia 99101–99116 battleground titles stay. */
const ASURA_CUSTOM_APPLY_MIN = 99300;
const ASURA_CUSTOM_APPLY_MAX = 99324;

function isAsuraOnlyApplyId(applyId) {
    const aid = Number(applyId);
    if (!Number.isFinite(aid)) return false;
    if (aid >= ASURA_CUSTOM_APPLY_MIN && aid <= ASURA_CUSTOM_APPLY_MAX) return true;
    return !!KNOWN_EVENT_APPLY_LINKS[aid];
}

function isWrongEventGuessId(stringId, applyId) {
    const sid = Number(stringId);
    const aid = Number(applyId);
    return isEventApplyId(aid) && (sid === aid * 1000 + 1 || sid === aid * 1000 + 501);
}

function resolveStringIdsForApplyId(titles, applyId) {
    const aid = Number(applyId);
    const ids = new Set();
    const applyMap = getApplyMap();

    if (applyMap) {
        for (const [sid, mapped] of applyMap) {
            if (mapped === aid && sid !== aid && !isWrongEventGuessId(sid, aid)) ids.add(sid);
        }
    }

    for (const t of titles || []) {
        if (t.applyId === aid && t.id !== aid && !isWrongEventGuessId(t.id, aid)) ids.add(t.id);
    }

    const known = KNOWN_EVENT_APPLY_LINKS[aid];
    if (known?.stringIds) {
        for (const sid of known.stringIds) ids.add(sid);
    }

    if (aid < 99000) {
        for (const suf of TITLE_APPLY_SUFFIXES) {
            const sid = aid * 1000 + suf;
            if (titles.some((t) => t.id === sid)) ids.add(sid);
        }
    }

    return [...ids];
}

function guessStringIdsInCache(titles, applyId) {
    return resolveStringIdsForApplyId(titles, applyId).filter((sid) => {
        if (titles.some((t) => t.id === sid)) return true;
        return isEventApplyId(applyId) && sid >= 99124000 && sid <= 99124999;
    });
}

function resolveNameFromStringIds(titles, stringIds, mod) {
    let name = null;
    const ids = [...stringIds];
    for (const sid of ids) {
        const hit = titles.find((t) => t.id === sid);
        if (hit?.name && !isPlaceholderTitleName(hit.name)) {
            name = hit.name;
            break;
        }
    }
    return name;
}

async function resolveNameFromStringIdsAsync(titles, stringIds, mod) {
    let name = resolveNameFromStringIds(titles, stringIds, mod);
    if (name || !mod?.queryData) return name;
    for (const sid of stringIds) {
        const fetched = await fetchStringName(mod, sid);
        if (fetched && !isPlaceholderTitleName(fetched)) {
            name = fetched;
            break;
        }
    }
    return name;
}

function removeWrongEventPlaceholderRow(titles, applyId, keepStringIds) {
    const aid = Number(applyId);
    if (aid < 99000 || !Array.isArray(titles)) return;
    const keep = new Set((keepStringIds || []).map(Number));
    for (const guess of [aid * 1000 + 1, aid * 1000 + 501]) {
        if (keep.has(guess)) continue;
        const idx = titles.findIndex((t) => t.id === guess && isPlaceholderTitleName(t.name));
        if (idx >= 0) titles.splice(idx, 1);
    }
}

async function fetchStringName(mod, stringId) {
    const sid = Number(stringId);
    if (!Number.isFinite(sid) || sid <= 0) return null;
    const paths = [
        '/StrSheet_Achievement/String@id=?/',
        '/StrSheet_Title/String@id=?/',
    ];
    for (const deep of [false, true]) {
        for (const queryPath of paths) {
            try {
                const hit = await mod.queryData(queryPath, [sid], false, deep);
                const attrs = hit?.attributes || {};
                const name = attrs.string || attrs.name || attrs.title;
                if (name) return name;
            } catch (_) {}
        }
    }
    return null;
}

function upsertTitleMeta(titles, meta) {
    const aid = Number(meta.applyId);
    if (!Number.isFinite(aid) || aid <= 0 || !Array.isArray(titles)) {
        return { applyId: aid, stringIds: [], name: meta?.name || null };
    }

    // Real titles (read from this client's own achievement list) are the truth here.
    // A guess, a built-in Asura link or a shortcut learned on another server never
    // re-binds them: keep the real row, or skip a link whose string is another title.
    const realRow = titles.find((t) => t && t.realTitle && Number(t.applyId) === aid);
    const claimedByOther = (meta.stringIds || []).map(Number)
        .some((sid) => titles.some((t) => t && t.realTitle && t.id === sid && Number(t.applyId) !== aid));
    if (realRow || claimedByOther) {
        return {
            applyId: aid,
            stringIds: realRow ? [realRow.id] : [],
            name: realRow ? realRow.name : (meta?.name || null),
            rarity: realRow?.rarity,
            color: realRow?.color,
            category: realRow?.category,
            discovered: realRow?.discovered,
            source: meta.source,
        };
    }

    const ids = new Set((meta.stringIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0));
    if (!ids.size) {
        for (const sid of guessStringIdsInCache(titles, aid)) ids.add(sid);
    }
    for (const sid of resolveStringIdsForApplyId(titles, aid)) ids.add(sid);
    for (const sid of ids) {
        if (isWrongEventGuessId(sid, aid)) ids.delete(sid);
        else if (titles.some((t) => t && t.realTitle && t.id === sid)) ids.delete(sid);
    }

    let name = meta.name || null;
    const known = KNOWN_EVENT_APPLY_LINKS[aid];
    const knownInDump = !!(known && (titles || []).some((t) => (known.stringIds || []).includes(t.id)));
    if ((!name || isPlaceholderTitleName(name)) && knownInDump) name = known.name;
    for (const sid of ids) {
        const row = titles.find((t) => t.id === sid);
        if (!row) continue;
        row.applyId = aid;
        row.kind = 'title';
        if (!name && row.name && !isPlaceholderTitleName(row.name)) name = row.name;
    }

    if (!name || isPlaceholderTitleName(name)) {
        const hit = titles.find((t) => t.applyId === aid && t.name && !isPlaceholderTitleName(t.name));
        if (hit) name = hit.name;
    }

    const inferred = inferRarityForApplyId(aid);
    const rarity = meta.rarity || inferred.rarity;
    const color = meta.color || inferred.color;
    const category = meta.category || inferCategoryForApplyId(aid, meta.source);
    const discovered = meta.discovered === true || meta.source === 'discovered';

    const sid = ids.size
        ? [...ids].find((n) => !isWrongEventGuessId(n, aid)) || [...ids][0]
        : (isEventApplyId(aid) ? (known?.stringIds?.[0] ?? null) : aid * 1000 + 501);
    let row = titles.find((t) => t.applyId === aid && t.kind === 'title' && !isWrongEventGuessId(t.id, aid))
        || (sid != null ? titles.find((t) => t.id === sid && !t.realTitle) : null)
        || titles.find((t) => t.applyId === aid && !isWrongEventGuessId(t.id, aid));
    if (!row && sid != null && titles.some((t) => t && t.realTitle && t.id === sid)) {
        // Its only string is another real title in this client: nothing to bind.
        return { applyId: aid, stringIds: [], name: meta?.name || null, source: meta.source };
    }

    const payload = {
        id: row?.id ?? sid ?? (known?.stringIds?.[0] ?? aid * 1000 + 501),
        applyId: aid,
        name: name && !isPlaceholderTitleName(name) ? name : (row?.name && !isPlaceholderTitleName(row.name) ? row.name : `Title #${aid}`),
        rarity,
        color,
        hex: meta.hex || hexForColor(color),
        kind: 'title',
        category,
        discovered,
    };

    if (row) {
        Object.assign(row, payload);
    } else if (sid != null && !titles.find((t) => t.id === payload.id)) {
        titles.push(payload);
        row = payload;
    } else if (!titles.find((t) => t.id === payload.id)) {
        titles.push(payload);
        row = payload;
    } else {
        const altId = known?.stringIds?.[0] ?? aid * 1000 + 501;
        titles.push({ ...payload, id: altId });
        row = titles[titles.length - 1];
    }

    removeWrongEventPlaceholderRow(titles, aid, [...ids]);

    return {
        applyId: aid,
        stringIds: [...ids],
        name: row.name,
        rarity: row.rarity,
        color: row.color,
        category: row.category,
        discovered: row.discovered,
        source: meta.source || (discovered ? 'discovered' : undefined),
    };
}

function bindApplyIdInCache(titles, applyId, stringIds, nameHint) {
    return upsertTitleMeta(titles, {
        applyId,
        stringIds,
        name: nameHint,
        source: 'discovered',
        discovered: true,
    });
}

function bindKnownEventTitles(titles) {
    if (!asuraCustomsEnabled(titles)) return false;
    if (!Array.isArray(titles)) return false;
    let changed = false;
    for (const [key, known] of Object.entries(KNOWN_EVENT_APPLY_LINKS)) {
        const aid = Number(key);
        const prev = titles.find((t) => Number(t.applyId) === aid && t.kind === 'title')
            || titles.find((t) => (known.stringIds || []).includes(t.id));
        if (!prev) continue;
        const keepName = prev.name && !isPlaceholderTitleName(prev.name) ? prev.name : known.name;
        upsertTitleMeta(titles, {
            applyId: aid,
            stringIds: known.stringIds,
            name: keepName,
            rarity: 'Rare',
            color: 'red',
            category: 'event',
            discovered: true,
            source: 'discovered',
        });
        const next = titles.find((t) => Number(t.applyId) === aid && t.kind === 'title');
        if (prev !== next || prev.kind !== 'title' || prev.name !== keepName || prev.applyId !== aid) {
            changed = true;
        }
    }
    if (changed) invalidateAnimatedCache();
    return changed;
}

function loadLearnedApply() {
    try {
        if (!fs.existsSync(LEARNED_APPLY_PATH)) return {};
        const parsed = JSON.parse(fs.readFileSync(LEARNED_APPLY_PATH, 'utf8'));
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function saveLearnedApply(learned) {
    fs.writeFileSync(LEARNED_APPLY_PATH, JSON.stringify(learned, null, 2));
}

function rememberLearnedApply(learned, entry) {
    if (!entry || entry.applyId == null) return learned;
    const key = String(entry.applyId);
    const prev = learned[key] || {};
    const name = entry.name && !isPlaceholderTitleName(entry.name)
        ? entry.name
        : (prev.name && !isPlaceholderTitleName(prev.name) ? prev.name : entry.name || prev.name);
    learned[key] = {
        applyId: entry.applyId,
        stringIds: (() => {
            const incoming = (entry.stringIds || []).filter((sid) => !isWrongEventGuessId(sid, entry.applyId));
            const prevIds = (prev.stringIds || []).filter((sid) => !isWrongEventGuessId(sid, entry.applyId));
            const knownIds = KNOWN_EVENT_APPLY_LINKS[entry.applyId]?.stringIds || [];
            const merged = [...new Set([...incoming, ...prevIds, ...knownIds])]
                .filter((sid) => !isWrongEventGuessId(sid, entry.applyId));
            return merged.length ? merged : (incoming.length ? incoming : prevIds);
        })(),
        name: name || null,
        rarity: entry.rarity || prev.rarity || null,
        color: entry.color || prev.color || null,
        category: entry.category || prev.category || null,
        discovered: entry.discovered !== false,
        learnedAt: Date.now(),
    };
    saveLearnedApply(learned);
    return learned;
}

function needsMetaRefresh(entry) {
    if (!entry) return false;
    return isPlaceholderTitleName(entry.name) || !entry.category || !entry.rarity;
}

function applyLearnedApplyToTitles(titles, learned) {
    if (!learned || typeof learned !== 'object') return titles;
    for (const entry of Object.values(learned)) {
        const known = KNOWN_EVENT_APPLY_LINKS[entry.applyId];
        const sids = [...(entry.stringIds || []), ...(known?.stringIds || [])];
        const inDump = (titles || []).some((t) => t.applyId === entry.applyId || sids.includes(t.id));
        if (!inDump) continue;
        if (!asuraCustomsEnabled(titles) && isAsuraOnlyApplyId(entry.applyId)) continue;
        if (isEmptyTitleName(entry.name) && !known) continue;
        upsertTitleMeta(titles, {
            applyId: entry.applyId,
            stringIds: sids,
            name: (entry.name && !isPlaceholderTitleName(entry.name)) ? entry.name : (known?.name || entry.name),
            rarity: entry.rarity,
            color: entry.color,
            category: entry.category,
            discovered: entry.discovered !== false,
            source: 'discovered',
        });
    }
    return titles;
}

function titleIdSetFromRows(titleRows) {
    const ids = new Set();
    for (const entry of titleRows || []) {
        const applyId = Number(entry.attributes?.id);
        if (Number.isFinite(applyId) && applyId > 0) ids.add(applyId);
    }
    return ids;
}

function rewardTitleFromAttrs(attrs, titleIdSet) {
    if (!attrs) return null;
    for (const [key, val] of Object.entries(attrs)) {
        if (key === 'id' || !/title/i.test(key)) continue;
        const n = Number(val);
        if (titleIdSet && titleIdSet.size) {
            if (titleIdSet.has(n)) return n;
        } else if (Number.isFinite(n) && n > 0) {
            return n;
        }
    }
    return null;
}

/** Build string id → packet apply id from TitleData + AchievementData. */
function extractTitleApplyMap(titleRows, achievementRows) {
    const map = new Map();
    const titleIdSet = titleIdSetFromRows(titleRows);

    function link(stringId, applyId) {
        const sid = Number(stringId);
        const aid = Number(applyId);
        if (!Number.isFinite(sid) || sid <= 0 || !Number.isFinite(aid) || aid <= 0) return;
        map.set(aid, aid);
        if (!map.has(sid)) map.set(sid, aid);
    }

    for (const entry of titleRows || []) {
        const attrs = entry.attributes || {};
        const applyId = Number(attrs.id);
        if (!Number.isFinite(applyId) || applyId <= 0) continue;

        link(applyId, applyId);
        const refs = collectStringRefsFromTitleEntry(entry);
        for (const sid of refs) link(sid, applyId);
    }

    for (const entry of achievementRows || []) {
        const attrs = entry.attributes || {};
        const achId = Number(attrs.id);
        if (!Number.isFinite(achId) || achId <= 0) continue;

        const applyId = rewardTitleFromAttrs(attrs, titleIdSet)
            || (titleIdSet.has(achId) ? achId : null);
        if (!applyId) continue;

        link(applyId, applyId);
        const refs = new Set();
        collectStringRefIds(attrs, refs);
        for (const suf of TITLE_APPLY_SUFFIXES) refs.add(achId * 1000 + suf);
        for (const sid of refs) link(sid, applyId);
    }

    return map;
}

function rebuildApplyMapFromTitles(titles) {
    const map = new Map();
    // Real titles first, so an apply id's first string id is its title, not its achievement name.
    const list = Array.isArray(titles) ? titles : [];
    const ordered = list.some((t) => t && t.realTitle)
        ? [...list.filter((t) => t && t.realTitle), ...list.filter((t) => !(t && t.realTitle))]
        : list;
    for (const t of ordered) {
        if (t.id == null || t.applyId == null) continue;
        const sid = Number(t.id);
        const aid = Number(t.applyId);
        if (!Number.isFinite(sid) || sid <= 0 || !Number.isFinite(aid) || aid <= 0) continue;
        map.set(aid, aid);
        if (aid !== sid || t.kind === 'title') map.set(sid, aid);
    }
    return map;
}

/** Prefer a real packet apply id when multiple rows share the same display name. */
function findApplyIdByName(titles, name) {
    if (!name || !Array.isArray(titles)) return null;
    const needle = String(name).trim().toLowerCase();
    if (!needle) return null;

    const hits = titles.filter((t) => t.name && String(t.name).trim().toLowerCase() === needle);
    const proper = hits.find((t) => t.kind === 'title' && t.applyId != null && t.applyId !== t.id);
    if (proper) return proper.applyId;

    const mapped = hits.find((t) => t.applyId != null && t.applyId !== t.id);
    if (mapped) return mapped.applyId;

    if (cachedApplyMap) {
        for (const t of hits) {
            const aid = cachedApplyMap.get(t.id);
            if (aid != null && aid !== t.id) return aid;
        }
    }
    return null;
}

/** StrSheet ids (e.g. 99318411) → packet apply id (e.g. 99318). */
function toApplyId(id, kind, applyMap) {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    const map = applyMap || cachedApplyMap;
    if (map && map.has(n)) return map.get(n);
    if (n < 1000) return n;
    const suffix = n % 1000;
    if (kind === 'title' || TITLE_APPLY_SUFFIXES.has(suffix)) {
        return Math.floor(n / 1000);
    }
    return n;
}

/** Fix configs that stored a string id instead of an apply id. */
function normalizeStoredApplyId(id, applyMap) {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    const map = applyMap || cachedApplyMap;
    if (map) {
        if (map.has(n)) return map.get(n);
        for (const aid of map.values()) {
            if (aid === n) return n;
        }
    }
    if (n < 1000) return n;
    const suffix = n % 1000;
    if (TITLE_APPLY_SUFFIXES.has(suffix)) return Math.floor(n / 1000);
    return n;
}

function resolveApplyId(stringOrApplyId, kind, applyMap) {
    const n = Number(stringOrApplyId);
    if (!Number.isFinite(n) || n <= 0) return null;
    return toApplyId(n, kind, applyMap) ?? normalizeStoredApplyId(n, applyMap);
}

function buildGroups(entries) {
    const groups = new Map();
    for (const entry of entries) {
        const gid = Math.floor(entry.id / 1000);
        if (!groups.has(gid)) groups.set(gid, []);
        groups.get(gid).push(entry);
    }
    return groups;
}

function parseColorFromText(text) {
    if (!text) return null;
    const match = text.match(/(?:unique title\.?\s*)?colou?r:\s*([a-z]+)/i);
    return match ? match[1].toLowerCase() : null;
}

function parseColorFromGroup(group) {
    for (const item of group) {
        const color = parseColorFromText(item.name);
        if (color) return color;
    }
    return null;
}

function enrichEntry(entry, group, gradeByStringId, titleApplyMap) {
    const suffix = entry.id % 1000;
    const suffixMeta = SUFFIX_META[suffix] || { kind: 'other' };
    const mappedApplyId = titleApplyMap && titleApplyMap.has(entry.id)
        ? titleApplyMap.get(entry.id)
        : null;
    let rarity = null;
    let color = parseColorFromText(entry.name) || parseColorFromGroup(group);

    const gradeHit = gradeByStringId.get(entry.id);
    if (gradeHit !== undefined && GRADE_MAP[gradeHit]) {
        rarity = GRADE_MAP[gradeHit].rarity;
        if (!color) color = GRADE_MAP[gradeHit].color;
    }

    if (!rarity && suffixMeta.rarity) {
        rarity = suffixMeta.rarity;
        if (!color) color = suffixMeta.color;
    }

    if (parseColorFromText(entry.name) && suffixMeta.kind !== 'title') {
        if (!rarity || rarity === '—') rarity = 'Unique';
    }

    if (!rarity) {
        if (/legendary/i.test(entry.name)) {
            rarity = 'Legendary';
            color = color || 'gold';
        } else if (/shiny|radiant|glow/i.test(entry.name)) {
            rarity = 'Shiny';
            color = color || 'yellow';
        } else if (suffixMeta.kind === 'title') {
            rarity = 'Common';
            color = color || 'white';
        } else {
            rarity = '—';
            color = color || 'white';
        }
    }

    if (isEventApplyId(toApplyId(entry.id, suffixMeta.kind === 'title' ? 'title' : undefined, titleApplyMap))) {
        if (suffix === 411) {
            rarity = 'Very Rare';
            color = color || 'red';
        } else if (!rarity || rarity === 'Common' || rarity === '—') {
            rarity = 'Special';
            color = color || 'green';
        }
    }

    let kind = suffixMeta.kind || 'other';
    if (mappedApplyId != null && mappedApplyId !== entry.id) kind = 'title';
    else if (mappedApplyId != null && kind !== 'title' && TITLE_APPLY_SUFFIXES.has(suffix)) kind = 'title';

    const applyId = mappedApplyId != null
        ? mappedApplyId
        : toApplyId(entry.id, kind === 'title' ? 'title' : undefined, titleApplyMap);

    return {
        id: entry.id,
        applyId,
        name: entry.name,
        rarity,
        color,
        hex: hexForColor(color),
        kind,
    };
}

function applyApplyMapToTitles(titles, titleApplyMap) {
    if (!titleApplyMap || !titleApplyMap.size || !Array.isArray(titles)) return titles;
    for (const t of titles) {
        if (t && t.realTitle) continue;
        const mapped = titleApplyMap.get(t.id);
        if (mapped == null) continue;
        t.applyId = mapped;
        if (t.kind !== 'title' && mapped !== t.id) t.kind = 'title';
    }
    return titles;
}

function enrichAll(rawEntries, gradeByStringId = new Map(), titleApplyMap = null) {
    const groups = buildGroups(rawEntries);
    return rawEntries
        .map((entry) => enrichEntry(
            entry,
            groups.get(Math.floor(entry.id / 1000)) || [],
            gradeByStringId,
            titleApplyMap,
        ))
        .sort((a, b) => a.id - b.id);
}

function loadTitlesFromFile() {
    try {
        if (!fs.existsSync(TITLES_PATH)) return [];
        const parsed = JSON.parse(fs.readFileSync(TITLES_PATH, 'utf8'));
        if (!Array.isArray(parsed)) return [];
        if (parsed.length && parsed[0].applyId === undefined) {
            if (parsed[0].rarity !== undefined) {
                for (const t of parsed) {
                    t.applyId = toApplyId(t.id, t.kind === 'title' ? 'title' : undefined);
                }
            } else {
                return enrichAll(parsed.map((t) => ({ id: t.id, name: t.name })));
            }
        }
        return parsed;
    } catch (_) {
        return [];
    }
}

// --- One saved title list per server (servers/<server key>.json) ---
const SERVERS_DIR = path.join(__dirname, 'servers');

function serverFileName(serverKey) {
    const safe = String(serverKey || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 80);
    return safe ? `${safe}.json` : null;
}

function writeFileRetry(file, payload) {
    const tmp = `${file}.tmp`;
    let lastErr = null;
    for (let attempt = 0; attempt < 8; attempt++) {
        try {
            fs.writeFileSync(tmp, payload);
            fs.copyFileSync(tmp, file);
            try { fs.unlinkSync(tmp); } catch (_) {}
            return;
        } catch (err) {
            lastErr = err;
            if (!isRetryableFsError(err)) {
                try { fs.unlinkSync(tmp); } catch (_) {}
                throw err;
            }
            sleepSync(40 * (attempt + 1));
        }
    }
    try { fs.unlinkSync(tmp); } catch (_) {}
    throw lastErr;
}

let savedServersCache = null;

/** Remember this server's titles so switching servers shows the right list at once. */
function saveServerTitles(server, client, titles, realTitleCount) {
    if (!server || !server.key || server.name === 'unknown' || !Array.isArray(titles) || !titles.length) return false;
    const name = serverFileName(server.key);
    if (!name) return false;
    fs.mkdirSync(SERVERS_DIR, { recursive: true });
    const payload = {
        server: { id: server.id, name: server.name, key: server.key },
        client: client ? { name: client.name, root: client.root, dataCenterFile: client.dataCenterFile } : null,
        savedAt: Date.now(),
        realTitleCount: Number(realTitleCount) || 0,
        titles: titles.slice(),
    };
    writeFileRetry(path.join(SERVERS_DIR, name), JSON.stringify(payload));
    savedServersCache = null;
    return true;
}

/** { server, client, savedAt, realTitleCount, titles } or null. */
function loadServerTitles(serverKey) {
    const name = serverFileName(serverKey);
    if (!name) return null;
    try {
        const file = path.join(SERVERS_DIR, name);
        if (!fs.existsSync(file)) return null;
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!parsed || !Array.isArray(parsed.titles) || !parsed.titles.length) return null;
        return parsed;
    } catch (_) {
        return null;
    }
}

/** Servers with a saved list: [{ key, id, name, savedAt, realTitleCount }]. */
function listSavedServers() {
    if (savedServersCache) return savedServersCache.slice();
    const out = [];
    let files = [];
    try { files = fs.readdirSync(SERVERS_DIR).filter((f) => f.endsWith('.json')); } catch (_) { return out; }
    for (const f of files) {
        try {
            const parsed = JSON.parse(fs.readFileSync(path.join(SERVERS_DIR, f), 'utf8'));
            const sv = parsed && parsed.server;
            if (!sv || !sv.key) continue;
            out.push({ key: sv.key, id: sv.id, name: sv.name, savedAt: parsed.savedAt || 0, realTitleCount: parsed.realTitleCount || 0 });
        } catch (_) {}
    }
    savedServersCache = out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    return savedServersCache.slice();
}

/** Forget every saved server list (factory reset). */
function clearSavedServers() {
    savedServersCache = null;
    try { fs.rmSync(SERVERS_DIR, { recursive: true, force: true }); } catch (_) {}
}

function sleepSync(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* Windows file locks need a brief pause */ }
}

function isRetryableFsError(err) {
    const code = err && err.code;
    return code === 'UNKNOWN' || code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
}

function saveTitlesToFile(titles) {
    writeFileRetry(TITLES_PATH, JSON.stringify(titles));
}

function extractGradeMap(achievements) {
    const gradeByStringId = new Map();
    if (!achievements || !achievements.length) return gradeByStringId;

    const titleKeys = ['title', 'titleStringId', 'rewardTitle', 'nameStringId'];
    const gradeKeys = ['grade', 'titleGrade', 'rank', 'rarity'];

    for (const entry of achievements) {
        const attrs = entry.attributes || {};
        let grade = undefined;
        for (const gk of gradeKeys) {
            if (attrs[gk] !== undefined) {
                grade = Number(attrs[gk]);
                break;
            }
        }
        if (grade === undefined || Number.isNaN(grade)) continue;

        for (const tk of titleKeys) {
            if (attrs[tk] !== undefined) {
                const sid = Number(attrs[tk]);
                if (!Number.isNaN(sid)) gradeByStringId.set(sid, grade);
            }
        }

        const achId = Number(attrs.id);
        if (!Number.isNaN(achId)) {
            gradeByStringId.set(achId * 1000 + 1, grade);
            gradeByStringId.set(achId * 1000 + 501, grade);
            gradeByStringId.set(achId * 1000 + 411, Math.min(grade + 1, 5));
        }
    }

    return gradeByStringId;
}

async function queryDataTry(mod, queryPath, args = [], findAll = true, deep = true) {
    try {
        const result = await mod.queryData(queryPath, args, findAll, !!deep);
        if (result == null) return { rows: [], error: null };
        return { rows: Array.isArray(result) ? result : [result], error: null };
    } catch (e) {
        return { rows: [], error: String(e && e.message || e) };
    }
}

async function queryAll(mod, queryPath, listMode, deep) {
    const { rows } = await queryDataTry(mod, queryPath, [], true, !!deep);
    return rows;
}

/** "@Achievement:483501", "483501" or 483501 → 483501. */
function parseStringRefId(val) {
    if (typeof val === 'number') return Number.isFinite(val) && val > 0 ? val : null;
    const m = String(val ?? '').trim().match(/^(?:@[A-Za-z_]+:)?(\d+)$/);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
}

/** String ids of every <TitleReward title="…"> under one Achievement (RewardList/TitleReward). */
function titleRewardStringIds(achievement) {
    const ids = [];
    const walk = (node, depth) => {
        if (!node || depth > 4) return;
        for (const child of node.children || []) {
            if (child && child.name === 'TitleReward') {
                const sid = parseStringRefId(child.attributes && child.attributes.title);
                if (sid) ids.push(sid);
            }
            walk(child, depth + 1);
        }
    };
    walk(achievement, 0);
    return ids;
}

/**
 * The client's real title list (100.02-style DataCenters): every Achievement
 * whose RewardList has a TitleReward. The packet apply id is the achievement id,
 * and the name is the TitleReward string, which is often not the achievement's
 * own name (achievement "Marred a Myriad" gives the title "Monster Hunter").
 * Returns { rewards: [{ applyId, stringId, active }], achievementIds: Set }.
 */
async function queryAchievementTitleRewards(mod) {
    const achievements = new Map();
    const add = (entry) => {
        if (!entry || (entry.name !== undefined && entry.name !== 'Achievement')) return;
        const id = Number(entry.attributes && entry.attributes.id);
        if (Number.isFinite(id) && id > 0 && !achievements.has(id)) achievements.set(id, entry);
    };
    // The client splits AchievementList into several sheets; read them all.
    for (const sheet of await queryAll(mod, '/AchievementList/', true, true)) {
        for (const child of sheet?.children || []) add(child);
    }
    if (!achievements.size) {
        for (const entry of await queryAll(mod, '/AchievementList/Achievement/', true, true)) add(entry);
    }
    const rewards = [];
    for (const [applyId, entry] of achievements) {
        const flag = entry.attributes && entry.attributes.active;
        const active = !(flag === false || String(flag).toLowerCase() === 'false');
        const g = Number(entry.attributes && entry.attributes.grade);
        const grade = Number.isFinite(g) ? g : null;
        for (const stringId of titleRewardStringIds(entry)) rewards.push({ applyId, stringId, active, grade });
    }
    return { rewards, achievementIds: new Set(achievements.keys()) };
}

function gradeColorFromNode(node, colors) {
    const a = node && node.attributes;
    if (!a) return;
    const g = Number(a.grade);
    const rgb = [a.red, a.green, a.blue].map(Number);
    if (!Number.isFinite(g) || !rgb.every(Number.isFinite) || colors.has(g)) return;
    colors.set(g, '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''));
}

/** The plain golden "Glory" burst (S1UI_Nameplate.namePrint_Glory_PS / name_Glory_MI) — not counted as FX. */
const GLORY_EFFECT_RE = /\.name(?:Print)?_Glory_(?:PS|MI)$/i;

function isGloryEffect(a) {
    if (a.particleSystem) return GLORY_EFFECT_RE.test(String(a.particleSystem));
    return GLORY_EFFECT_RE.test(String(a.materialInstanceConstant || ''));
}

function effectGradeFromNode(node, grades) {
    const a = node && node.attributes;
    if (!a) return;
    const g = Number(a.grade);
    if (!Number.isFinite(g)) return;
    if (!a.particleSystem && !a.materialInstanceConstant && !a.additionalParticleSystem) return;
    if (isGloryEffect(a)) return;
    grades.add(g);
}

/**
 * Title grades that get an animated nameplate effect in this client
 * (NamePlate → Resource → UserName → SpecificEffect → Effect grade=…),
 * leaving out the golden Glory burst.
 */
async function queryTitleEffectGrades(mod) {
    const grades = new Set();
    for (const row of await queryAll(mod, '/NamePlate/Resource/UserName/SpecificEffect/Effect/', true, false)) {
        effectGradeFromNode(row, grades);
    }
    if (grades.size) return grades;
    const walk = (node, depth, underUserName) => {
        if (!node || depth > 8) return;
        for (const child of node.children || []) {
            if (!child) continue;
            if (underUserName && child.name === 'SpecificEffect') {
                for (const e of child.children || []) effectGradeFromNode(e, grades);
            } else {
                walk(child, depth + 1, underUserName || child.name === 'UserName');
            }
        }
    };
    for (const sheet of await queryAll(mod, '/NamePlate/', true, true)) walk(sheet, 0, false);
    return grades;
}

/** Title text colour per achievement grade, as this client draws it on nameplates. */
async function queryTitleGradeColors(mod) {
    const colors = new Map();
    for (const row of await queryAll(mod, '/NamePlate/FontColor/AchievementTitle/Title/', true, false)) {
        gradeColorFromNode(row, colors);
    }
    if (colors.size) return colors;
    const walk = (node, depth) => {
        if (!node || depth > 6) return;
        for (const child of node.children || []) {
            if (child && child.name === 'AchievementTitle') {
                for (const t of child.children || []) gradeColorFromNode(t, colors);
            } else {
                walk(child, depth + 1);
            }
        }
    };
    for (const sheet of await queryAll(mod, '/NamePlate/', true, true)) walk(sheet, 0);
    return colors;
}

/**
 * Mark the rows that are real titles (TitleReward strings) and stop guessing for
 * achievements the client describes. A guessed "title" row for an achievement in
 * this client that is not its TitleReward string (its name, a counter, …) is
 * the achievement's own text, so it is no longer listed as a title. Event and FX
 * plates keep the old rules. Returns how many real titles were found.
 */
function applyRealTitles(titles, realByStringId, achievementIds, gradeColors, effectGrades) {
    if (!Array.isArray(titles) || !realByStringId || !realByStringId.size) return 0;
    const realApplyIds = new Set([...realByStringId.values()].map((r) => Number(r.applyId)));
    let count = 0;
    for (const t of titles) {
        const real = realByStringId.get(Number(t.id));
        if (real) {
            t.kind = 'title';
            t.applyId = real.applyId;
            t.realTitle = true;
            if (real.active === false) t.inactive = true;
            else delete t.inactive;
            if (real.grade != null) t.grade = real.grade;
            else delete t.grade;
            const gameHex = real.grade != null && gradeColors ? gradeColors.get(real.grade) : null;
            if (gameHex) t.gameHex = gameHex;
            else delete t.gameHex;
            if (effectGrades && effectGrades.size && real.grade != null) t.nameplateFx = effectGrades.has(real.grade);
            else delete t.nameplateFx;
            count++;
            continue;
        }
        if (t.realTitle) delete t.realTitle;
        if (t.grade !== undefined) delete t.grade;
        if (t.gameHex !== undefined) delete t.gameHex;
        if (t.nameplateFx !== undefined) delete t.nameplateFx;
        if (t.inactive) delete t.inactive;
        if (t.kind !== 'title') continue;
        const aid = Number(t.applyId);
        if (realApplyIds.has(aid)) { t.kind = 'achievement'; continue; }
        if (!achievementIds || !achievementIds.has(aid)) continue;
        if (isEventApplyId(aid) || isAsuraOnlyApplyId(aid) || ANIMATED_APPLY_SEED.has(aid)) continue;
        t.kind = 'achievement';
    }
    return count;
}

async function queryTitleDataRows(mod, applyIds) {
    const attempts = [];
    const byId = new Map();

    function addRows(rows) {
        for (const entry of rows || []) {
            const id = Number(entry?.attributes?.id);
            if (!Number.isFinite(id) || id <= 0) continue;
            byId.set(id, entry);
        }
    }

    const listQueries = [
        ['/TitleData/Title@id>=?/', [1]],
        ['/TitleData/Title@id>?/', [0]],
        ['/TitleData/Title@id!=?/', [0]],
        ['/TitleData/Title/', []],
        ['/TitleData/TitleList/Title@id>=?/', [1]],
        ['/TitleData/TitleList/Title/', []],
    ];

    for (const [queryPath, args] of listQueries) {
        const { rows, error } = await queryDataTry(mod, queryPath, args, true, true);
        attempts.push({ path: queryPath, args, count: rows.length, error });
        addRows(rows);
        if (byId.size) break;
    }

    const want = [...new Set((applyIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    const missing = want.filter((id) => !byId.has(id));
    const listComplete = byId.size >= 20;

    if (!listComplete && missing.length) {
        const chunkSize = 80;
        let inFailed = false;
        for (let i = 0; i < missing.length; i += chunkSize) {
            const chunk = missing.slice(i, i + chunkSize);
            const { rows, error } = await queryDataTry(mod, '/TitleData/Title@id=?/', [chunk], true, true);
            attempts.push({
                path: '/TitleData/Title@id=?/',
                mode: 'in',
                size: chunk.length,
                count: rows.length,
                error,
            });
            if (error) {
                inFailed = true;
                break;
            }
            addRows(rows);
        }

        if (inFailed) {
            const leftover = missing.filter((id) => !byId.has(id));
            const probe = leftover.filter((id) => ANIMATED_APPLY_SEED.has(id));
            for (const id of probe) {
                const { rows, error } = await queryDataTry(mod, '/TitleData/Title@id=?/', [id], false, true);
                attempts.push({ path: '/TitleData/Title@id=?/', id, count: rows.length, error });
                addRows(rows);
            }
        }
    }

    return { rows: [...byId.values()], attempts };
}

const TITLE_DATA_IDS_PATH = path.join(__dirname, 'title-data-ids.json');
let cachedTitleDataIds = null;
let cachedStringToTitleId = null;

function loadTitleDataIndex() {
    try {
        if (!fs.existsSync(TITLE_DATA_IDS_PATH)) return null;
        const parsed = JSON.parse(fs.readFileSync(TITLE_DATA_IDS_PATH, 'utf8'));
        if (!parsed || !Array.isArray(parsed.ids)) return null;
        cachedTitleDataIds = new Set(parsed.ids.map(Number).filter((n) => Number.isFinite(n) && n > 0));
        cachedStringToTitleId = new Map();
        for (const [key, val] of Object.entries(parsed.strings || {})) {
            const sid = Number(key);
            const aid = Number(val);
            if (Number.isFinite(sid) && Number.isFinite(aid)) cachedStringToTitleId.set(sid, aid);
        }
        return { ids: cachedTitleDataIds, stringMap: cachedStringToTitleId };
    } catch (_) {
        return null;
    }
}

function saveTitleDataIndex(ids, stringMap) {
    try {
        const strings = {};
        for (const [sid, aid] of stringMap || []) strings[sid] = aid;
        fs.writeFileSync(TITLE_DATA_IDS_PATH, JSON.stringify({
            ids: [...ids],
            strings,
            savedAt: Date.now(),
        }));
    } catch (_) {}
}

function getTitleDataIds() {
    if (!cachedTitleDataIds) loadTitleDataIndex();
    return cachedTitleDataIds;
}

function applyTitleDataIndexToTitles(titles, ids, stringMap) {
    if (!Array.isArray(titles) || !ids || !ids.size) return false;
    let changed = false;
    for (const t of titles) {
        if (!t || t.kind !== 'title' || t.realTitle) continue;
        const mapped = (stringMap && (stringMap.get(Number(t.id)) || stringMap.get(Number(t.applyId)))) || null;
        let applyId = Number(t.applyId);
        if (mapped && ids.has(mapped) && mapped !== applyId) {
            t.applyId = mapped;
            applyId = mapped;
            changed = true;
        }
        const inData = ids.has(applyId);
        if (t.inTitleData !== inData) {
            t.inTitleData = inData;
            changed = true;
        }
    }
    return changed;
}

async function discoverTitleDataIndex(mod) {
    const titles = loadTitlesFromFile() || [];
    const { rows: titleRows } = await queryTitleDataRows(mod, collectApplyIdsForScan(titles, asuraCustomsEnabled()));
    const ids = titleIdSetFromRows(titleRows);
    const stringMap = new Map();
    for (const id of ids) stringMap.set(id, id);
    for (const entry of titleRows) {
        const applyId = Number(entry.attributes?.id);
        if (!ids.has(applyId)) continue;
        for (const sid of collectStringRefsFromTitleEntry(entry)) {
            if (!stringMap.has(sid)) stringMap.set(sid, applyId);
        }
    }

    let achievements = await queryAll(mod, '/AchievementData/Achievement/', true, true);
    if (!achievements.length) {
        achievements = await queryAll(mod, '/AchievementData/AchievementList/Achievement/', true, true);
    }
    for (const entry of achievements) {
        const attrs = entry.attributes || {};
        const achId = Number(attrs.id);
        const applyId = rewardTitleFromAttrs(attrs, ids) || (ids.has(achId) ? achId : null);
        if (!applyId) continue;
        stringMap.set(achId, applyId);
        for (const suf of TITLE_APPLY_SUFFIXES) {
            const sid = achId * 1000 + suf;
            if (!stringMap.has(sid)) stringMap.set(sid, applyId);
        }
    }

    cachedTitleDataIds = ids;
    cachedStringToTitleId = stringMap;
    if (ids.size) saveTitleDataIndex(ids, stringMap);
    return { ids, stringMap };
}

function mapApplyThroughIndex(applyId, titles, stringMap) {
    const aid = Number(applyId);
    if (!stringMap) return null;
    if (stringMap.has(aid)) return stringMap.get(aid);
    for (const t of titles || []) {
        if (Number(t.applyId) !== aid && Number(t.id) !== aid) continue;
        const mapped = stringMap.get(Number(t.id));
        if (mapped) return mapped;
    }
    return null;
}

async function resolveWearableApplyId(mod, applyId, titles) {
    const aid = Number(applyId);
    if (!Number.isFinite(aid) || aid <= 0) return null;

    if (cachedTitleDataIds && cachedTitleDataIds.size) {
        if (cachedTitleDataIds.has(aid)) return aid;
        const mapped = mapApplyThroughIndex(aid, titles, cachedStringToTitleId);
        if (mapped && cachedTitleDataIds.has(mapped)) return mapped;
        return null;
    }

    try {
        const row = await mod.queryData('/TitleData/Title@id=?/', [aid], false, true);
        if (row) return aid;
    } catch (_) {}

    const index = await discoverTitleDataIndex(mod);
    if (!index.ids.size) return aid;
    if (index.ids.has(aid)) return aid;
    const mapped = mapApplyThroughIndex(aid, titles, index.stringMap);
    if (mapped && index.ids.has(mapped)) return mapped;
    return null;
}

function isConfirmedWearableApplyId(applyId) {
    const aid = Number(applyId);
    if (!Number.isFinite(aid) || aid <= 0) return false;
    const ids = getTitleDataIds();
    if (!ids || !ids.size) return true;
    return ids.has(aid);
}

async function discoverTitleMeta(mod, titles, applyId, options = {}) {
    const aid = Number(applyId);
    if (!Number.isFinite(aid) || aid <= 0) return null;

    let titleRow = null;
    try {
        titleRow = await mod.queryData('/TitleData/Title@id=?/', [aid], false, true);
    } catch (_) {}
    if (!titleRow) {
        const all = await queryAll(mod, '/TitleData/Title/', true, true);
        titleRow = all.find((e) => Number(e.attributes?.id) === aid) || null;
    }

    let stringIds = [];
    let name = options.name || null;
    let rarity = null;
    let color = null;
    let category = options.category || null;

    if (titleRow) {
        stringIds = [...collectStringRefsFromTitleEntry(titleRow)];
        const gradeMeta = metaFromTitleDataGrade(titleRow.attributes);
        if (gradeMeta) {
            rarity = gradeMeta.rarity;
            color = gradeMeta.color;
        }
        if (!category) category = 'title-data';
    }

    if (!stringIds.length) stringIds = guessStringIdsInCache(titles, aid);
    for (const sid of resolveStringIdsForApplyId(titles, aid)) {
        if (!stringIds.includes(sid)) stringIds.push(sid);
    }
    stringIds = stringIds.filter((sid) => !isWrongEventGuessId(sid, aid));

    const known = KNOWN_EVENT_APPLY_LINKS[aid];
    if (known?.name && (!name || isPlaceholderTitleName(name))) name = known.name;

    for (const sid of stringIds) {
        const hit = titles.find((t) => t.id === sid);
        if (hit?.name && !isPlaceholderTitleName(hit.name)) {
            name = hit.name;
            break;
        }
    }

    if ((!name || isPlaceholderTitleName(name)) && mod?.queryData) {
        for (const sid of stringIds) {
            const fetched = await fetchStringName(mod, sid);
            if (fetched) {
                name = fetched;
                break;
            }
        }
    }

    if ((!name || isPlaceholderTitleName(name))) {
        const cached = resolveNameFromStringIds(titles, stringIds, mod);
        if (cached) name = cached;
    }

    if ((!name || isPlaceholderTitleName(name)) && mod?.queryData) {
        try {
            const ach = await mod.queryData('/AchievementData/Achievement@id=?/', [aid], false, true);
            if (ach) {
                const refs = [...collectStringRefsFromTitleEntry(ach)];
                for (const sid of refs) {
                    if (!stringIds.includes(sid)) stringIds.push(sid);
                    const fetched = await fetchStringName(mod, sid);
                    const cached = titles.find((t) => t.id === sid)?.name;
                    const pick = fetched || cached;
                    if (pick && !isPlaceholderTitleName(pick)) {
                        name = pick;
                        break;
                    }
                }
            }
        } catch (_) {}
    }

    const source = options.source || (options.discovered ? 'discovered' : undefined);
    if (!category) category = inferCategoryForApplyId(aid, source);

    return upsertTitleMeta(titles, {
        applyId: aid,
        stringIds,
        name,
        rarity,
        color,
        category,
        discovered: options.discovered !== false,
        source: source || 'discovered',
    });
}

async function learnApplyIdFromDataCenter(mod, titles, applyId) {
    return discoverTitleMeta(mod, titles, applyId, { discovered: true, source: 'discovered' });
}

async function fetchTitlesFromDataCenter(mod) {
    const client = detectGameClient(mod);
    const server = getConnectedServer(mod);
    setActiveServer(server);

    const ready = await waitForClientDataCenter(mod);
    if (!ready && typeof mod?.queryData !== 'function') {
        throw new Error(`Start the ${client.name !== 'Unknown' ? client.name : 'TERA'} client with Toolbox, then refresh.`);
    }

    let raw = await collectTitleStrings(mod);

    if (!raw.length) {
        const fallbackPaths = [
            '/AchievementData/Achievement/',
            '/StrSheet_Title/String/',
            '/TitleData/Title/',
        ];
        for (const queryPath of fallbackPaths) {
            const res = await queryAll(mod, queryPath, true, true);
            if (!res.length) continue;
            for (const entry of res) {
                const attrs = entry.attributes || {};
                raw.push({
                    id: Number(attrs.id),
                    name: attrs.string || attrs.name || attrs.title || `Entry_${attrs.id}`,
                });
            }
            if (raw.length) break;
        }
    }

    if (!raw.length) {
        const where = describeGameClient(client);
        throw new Error(`No title strings in ${where}. Open TERA with Toolbox attached and try again.`);
    }

    raw = raw.filter((t) => Number.isFinite(t.id) && t.name && !isEmptyTitleName(t.name));
    raw.sort((a, b) => a.id - b.id);
    rememberAsuraClientDump(dumpHasAsuraClientStrings(raw));

    let achievements = await queryAll(mod, '/AchievementData/Achievement/', true, true);
    if (!achievements.length) {
        achievements = await queryAll(mod, '/AchievementData/AchievementList/Achievement/', true, true);
    }

    const applyGuesses = new Set(ANIMATED_APPLY_SEED);
    for (const t of raw) {
        const id = Number(t.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        applyGuesses.add(id);
        if (id >= 1000) applyGuesses.add(Math.floor(id / 1000));
    }
    const { rows: titleRows } = await queryTitleDataRows(mod, [...applyGuesses]);
    const titleApplyMap = extractTitleApplyMap(titleRows, achievements);

    // Real titles from AchievementList → RewardList → TitleReward (only those with text here).
    // Clients with a TitleData sheet (newer patches) keep using TitleData's own apply ids.
    let achievementTitles = { rewards: [], achievementIds: new Set() };
    let gradeColors = new Map();
    let effectGrades = new Set();
    if (!titleRows.length) {
        try { achievementTitles = await queryAchievementTitleRewards(mod); } catch (_) {}
        if (achievementTitles.rewards.length) {
            try { gradeColors = await queryTitleGradeColors(mod); } catch (_) {}
            try { effectGrades = await queryTitleEffectGrades(mod); } catch (_) {}
        }
    }
    const rawIds = new Set(raw.map((t) => t.id));
    const realByStringId = new Map();
    for (const r of achievementTitles.rewards) {
        if (!rawIds.has(r.stringId) || realByStringId.has(r.stringId)) continue;
        realByStringId.set(r.stringId, r);
        titleApplyMap.set(r.applyId, r.applyId);
        titleApplyMap.set(r.stringId, r.applyId);
    }
    setApplyMap(titleApplyMap);
    const titleIndex = {
        ids: titleIdSetFromRows(titleRows),
        stringMap: titleApplyMap,
    };
    cachedTitleDataIds = titleIndex.ids;
    cachedStringToTitleId = titleApplyMap;

    const gradeByStringId = extractGradeMap(achievements);
    let enriched = enrichAll(raw, gradeByStringId, titleApplyMap);
    applyApplyMapToTitles(enriched, titleApplyMap);
    for (const entry of titleRows) {
        const aid = Number(entry.attributes?.id);
        if (!Number.isFinite(aid) || aid <= 0) continue;
        bindApplyIdInCache(enriched, aid, [...collectStringRefsFromTitleEntry(entry)], null);
    }
    rememberAsuraClientDump(dumpHasAsuraClientStrings(raw) || titlesContainAsuraCustoms(enriched));
    // The built-in Asura links are only a stand-in for clients with no title list.
    if (!realByStringId.size && asuraCustomsEnabled(enriched)) bindKnownEventTitles(enriched);
    stripEmptyTitles(enriched);
    applyTitleDataIndexToTitles(enriched, titleIndex.ids, titleApplyMap);
    const realTitleCount = applyRealTitles(enriched, realByStringId, achievementTitles.achievementIds, gradeColors, effectGrades);
    let extraAnimated = [];
    try { extraAnimated = await discoverAnimatedApplyIds(mod, enriched); } catch (_) {}
    markAnimatedTitles(enriched, extraAnimated);
    if (titleIndex.ids.size) saveTitleDataIndex(titleIndex.ids, titleApplyMap);
    setApplyMap(rebuildApplyMapFromTitles(enriched));
    try { saveTitlesToFile(enriched); } catch (_) {}
    try { saveTitlesServerMeta(server); } catch (_) {}
    try { saveServerTitles(server, client, enriched, realTitleCount); } catch (_) {}
    enriched.server = server;
    enriched.client = client;
    enriched.realTitleCount = realTitleCount;
    return enriched;
}

function migrateLearnedFromTitles(titles, learned) {
    if (!learned || typeof learned !== 'object') return learned;
    let changed = false;
    for (const entry of Object.values(learned)) {
        const aid = Number(entry.applyId);
        const resolvedIds = resolveStringIdsForApplyId(titles, aid);
        const badIds = (entry.stringIds || []).filter((sid) => isWrongEventGuessId(sid, aid));
        if (badIds.length || (resolvedIds.length && !entry.stringIds?.length)) {
            entry.stringIds = resolvedIds.length ? resolvedIds : entry.stringIds;
            changed = true;
        } else if (resolvedIds.length) {
            const merged = [...new Set([...(entry.stringIds || []), ...resolvedIds])]
                .filter((sid) => !isWrongEventGuessId(sid, aid));
            if (merged.length && JSON.stringify(merged) !== JSON.stringify(entry.stringIds || [])) {
                entry.stringIds = merged;
                changed = true;
            }
        }

        const row = titles.find((t) => t.applyId === entry.applyId && t.kind === 'title')
            || titles.find((t) => t.applyId === entry.applyId);
        if (!row) continue;
        if (!entry.rarity && row.rarity) {
            entry.rarity = row.rarity;
            changed = true;
        }
        if (!entry.color && row.color) {
            entry.color = row.color;
            changed = true;
        }
        if (!entry.category && row.category) {
            entry.category = row.category;
            changed = true;
        }
        if (entry.discovered === undefined) {
            entry.discovered = row.discovered !== false;
            changed = true;
        }
        if (isPlaceholderTitleName(entry.name) && row.name && !isPlaceholderTitleName(row.name)) {
            entry.name = row.name;
            changed = true;
        }
        const known = KNOWN_EVENT_APPLY_LINKS[aid];
        if (known?.name && isPlaceholderTitleName(entry.name)) {
            entry.name = known.name;
            if (known.stringIds?.length) entry.stringIds = known.stringIds;
            changed = true;
        }
    }
    if (changed) saveLearnedApply(learned);
    return learned;
}

function reclassifyTitleRarity(t, titles) {
    if (!t || t.id == null) return false;
    const aid = Number(t.applyId);
    const suf = Number(t.id) % 1000;
    const event = isEventApplyId(aid);
    let changed = false;

    if (t.kind === 'title' && isBlankNameplateTitle(t)) {
        if (t.inTitleData !== false || t.animated === true) {
            t.inTitleData = false;
            t.animated = false;
            changed = true;
        }
    } else if (t.kind === 'title' && UNIQUE_COLOR_APPLY_IDS.has(aid)) {
        if (t.animated === true || t.rarity === 'Rare' || t.rarity === 'Special') {
            t.animated = false;
            t.rarity = 'Common';
            changed = true;
        }
        if (suf === 101 && t.color !== 'yellow') {
            t.color = 'yellow';
            t.hex = hexForColor('yellow');
            changed = true;
        }
    } else if (t.kind === 'title' && isAnimatedTitle(t, titles)) {
        if (t.rarity !== 'Rare' || t.color !== 'red' || t.hex !== hexForColor('red')) {
            t.rarity = 'Rare';
            t.color = 'red';
            t.hex = hexForColor('red');
            changed = true;
        }
    } else if (t.kind === 'title' && (isGoldTitle(t) || suf === 101 || suf === 201) && !event) {
        if (t.rarity === 'Rare' || t.rarity === 'Special') {
            t.rarity = 'Common';
            changed = true;
        }
        if (suf === 101 && t.color !== 'yellow') {
            t.color = 'yellow';
            t.hex = hexForColor('yellow');
            changed = true;
        }
    } else if (t.kind === 'title' && (suf === 5 || suf === 501) && (t.rarity === 'Special' || t.rarity === 'Rare') && !event) {
        t.rarity = 'Common';
        t.color = 'white';
        t.hex = hexForColor('white');
        changed = true;
    }

    if (t.kind === 'title' && suf === 411 && !UNIQUE_COLOR_APPLY_IDS.has(aid) && t.rarity !== 'Very Rare') {
        t.rarity = 'Very Rare';
        t.color = 'red';
        t.hex = hexForColor('red');
        changed = true;
    }

    if (event && t.category !== 'event') {
        t.category = 'event';
        changed = true;
    }

    return changed;
}

function reclassifyTitlesCache(titles) {
    if (!Array.isArray(titles)) return false;
    let changed = false;
    for (const t of titles) {
        if (reclassifyTitleRarity(t, titles)) changed = true;
    }
    return changed;
}

function hydrateTitlesCache(titles) {
    const learned = loadLearnedApply();
    applyLearnedApplyToTitles(titles, learned);
    migrateLearnedFromTitles(titles, learned);
    const bound = bindKnownEventTitles(titles);
    const index = loadTitleDataIndex();
    if (index && index.ids.size) applyTitleDataIndexToTitles(titles, index.ids, index.stringMap);
    const animated = markAnimatedTitles(titles);
    const rarityChanged = reclassifyTitlesCache(titles);
    const emptied = stripEmptyTitles(titles);
    if (bound || rarityChanged || emptied || animated.changed) {
        try { saveTitlesToFile(titles); } catch (_) {}
    }
    setApplyMap(rebuildApplyMapFromTitles(titles));
    return titles;
}

module.exports = {
    TITLES_PATH,
    COLOR_HEX,
    toApplyId,
    normalizeStoredApplyId,
    resolveApplyId,
    setApplyMap,
    getApplyMap,
    extractTitleApplyMap,
    rebuildApplyMapFromTitles,
    findApplyIdByName,
    applyApplyMapToTitles,
    bindApplyIdInCache,
    upsertTitleMeta,
    discoverTitleMeta,
    learnApplyIdFromDataCenter,
    isPlaceholderTitleName,
    isEmptyTitleName,
    getConnectedServer,
    detectGameClient,
    describeGameClient,
    setActiveServer,
    getActiveServer,
    isAsuraServer,
    isLocalTestServer,
    asuraCustomsEnabled,
    dumpHasAsuraClientStrings,
    isAsuraOnlyApplyId,
    loadTitlesServerMeta,
    needsMetaRefresh,
    loadLearnedApply,
    saveLearnedApply,
    rememberLearnedApply,
    applyLearnedApplyToTitles,
    hydrateTitlesCache,
    isEventApplyId,
    isGreenEventApplyId,
    bindKnownEventTitles,
    looksAnimatedName,
    looksLikeJunkFxName,
    isAnimatedApplyId,
    isAnimatedTitle,
    collectAnimatedApplyIds,
    invalidateAnimatedCache,
    isBlankNameplateTitle,
    isBlankNameplateApplyId,
    isHiddenNonWearableTitle,
    rememberBlankApplyId,
    displayRarity,
    displayColor,
    displayHex,
    RARITY_TIERS,
    TIER_COLOR,
    rarityForGrade,
    queryTitleGradeColors,
    queryTitleEffectGrades,
    clientFxApplyIds,
    saveServerTitles,
    loadServerTitles,
    listSavedServers,
    clearSavedServers,
    markAnimatedTitles,
    discoverAnimatedApplyIds,
    discoverTitleDataIndex,
    applyTitleDataIndexToTitles,
    resolveWearableApplyId,
    isConfirmedWearableApplyId,
    getTitleDataIds,
    reclassifyTitlesCache,
    loadTitlesFromFile,
    saveTitlesToFile,
    enrichAll,
    fetchTitlesFromDataCenter,
    parseStringRefId,
    titleRewardStringIds,
    queryAchievementTitleRewards,
    applyRealTitles,
};
