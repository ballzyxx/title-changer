'use strict';

const fs = require('fs');
const path = require('path');

const RELAY_HOST = 'unicast.teragame.su';
const loginInjectors = new Set();

// Unicast's folder: "unicast" normally, but a GitHub ZIP unpacks as "unicast-main" (any name works in
// Toolbox), so look for the mods folder whose module.json is named "unicast".
function findUnicastDir(modDir) {
    const modsDir = path.join(modDir, '..');
    const direct = path.join(modsDir, 'unicast');
    try { if (fs.existsSync(path.join(direct, 'module.json'))) return direct; } catch (_) {}
    let names = [];
    try {
        names = fs.readdirSync(modsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch (_) {
        return direct;
    }
    for (const name of names) {
        const dir = path.join(modsDir, name);
        try {
            const info = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8').replace(/^\uFEFF/, ''));
            if (info && String(info.name).toLowerCase() === 'unicast') return dir;
        } catch (_) {}
    }
    return direct;
}

function tryRequire(name, searchPaths) {
    for (const base of searchPaths) {
        try {
            return require(require.resolve(name, { paths: [base] }));
        } catch (_) {}
    }
    return null;
}

function wrapperRelayUrl(wrapper) {
    try {
        const url = wrapper?._socket?.url;
        return url != null ? String(url) : '';
    } catch (_) {
        return '';
    }
}

function isUnicastRelayWrapper(wrapper) {
    return wrapperRelayUrl(wrapper).includes(RELAY_HOST);
}

function registerLoginInjector(fn) {
    if (typeof fn === 'function') loginInjectors.add(fn);
}

function unregisterLoginInjector(fn) {
    loginInjectors.delete(fn);
}

function runLoginInjectors(wrapper, args) {
    for (const fn of loginInjectors) {
        try { fn(wrapper, args); } catch (_) {}
    }
}

function installRegistry(modDir) {
    function cacheRelayUpdateKey(gid, key, value) {
        if (key == null) return;
        if (!global.__tcRelayUserCache) global.__tcRelayUserCache = {};
        const id = String(gid);
        const user = global.__tcRelayUserCache[id] || (global.__tcRelayUserCache[id] = {});
        if (value == null) {
            delete user[key];
            if (key === 'tcTitle') delete user.__tcTitleLive;
        } else {
            user[key] = value;
            if (key === 'tcTitle') user.__tcTitleLive = true;
        }
    }

    function cacheRelayUsers(wrapper, users) {
        if (!users || typeof users !== 'object') return;
        const prev = global.__tcRelayUserCache;
        if (prev && typeof prev === 'object') {
            for (const [gid, data] of Object.entries(users)) {
                if (!data || typeof data !== 'object') continue;
                const old = prev[gid];
                if (old && old.__tcTitleLive && old.tcTitle != null) {
                    data.tcTitle = old.tcTitle;
                    data.__tcTitleLive = true;
                }
            }
        }
        global.__tcRelayUserCache = users;
    }

    function cacheRelayAddUser(wrapper, gid, data) {
        if (!data || typeof data !== 'object') return;
        if (!global.__tcRelayUserCache) global.__tcRelayUserCache = {};
        global.__tcRelayUserCache[String(gid)] = data;
    }

    function hookRelayUserCache(wrapper) {
        if (!wrapper) return;
        if (!wrapper.__tcRelayUserCacheHook) {
            wrapper.__tcRelayUserCacheHook = true;
            wrapper.on('users', (users) => {
                if (!isUnicastRelayWrapper(wrapper)) return;
                cacheRelayUsers(wrapper, users);
            });
            wrapper.on('addUser', (gid, data) => {
                if (!isUnicastRelayWrapper(wrapper)) return;
                cacheRelayAddUser(wrapper, gid, data);
            });
            wrapper.on('rmUser', (gid) => {
                if (!isUnicastRelayWrapper(wrapper)) return;
                if (global.__tcRelayUserCache) delete global.__tcRelayUserCache[String(gid)];
            });
        }
        if (!wrapper.__tcRelayUpdateKeyHook) {
            wrapper.__tcRelayUpdateKeyHook = true;
            wrapper.on('updateKey', (gid, key, value) => {
                if (!isUnicastRelayWrapper(wrapper)) return;
                cacheRelayUpdateKey(gid, key, value);
            });
        }
    }

    if (global.__tcRelayRegistry) {
        const existing = global.__tcRelayRegistry;
        existing.updateUserKey = (gid, key, value) => cacheRelayUpdateKey(gid, key, value);
        existing.ensureUserCacheHook = (wrapper) => hookRelayUserCache(wrapper);
        for (const wrapper of existing.wrappers || []) hookRelayUserCache(wrapper);
        const found = existing.findUnicastRelay && existing.findUnicastRelay();
        if (found) hookRelayUserCache(found);
        return existing;
    }

    const unicastDir = findUnicastDir(modDir);
    const roots = [
        modDir,
        path.join(modDir, 'node_modules'),
        unicastDir,
        path.join(unicastDir, 'node_modules'),
    ];
    const WebSocketWrapper = tryRequire('ws-wrapper', roots);
    const WebSocketChannel = tryRequire('ws-wrapper/lib/channel', roots)
        || tryRequire('./lib/channel', [path.join(roots[3], 'ws-wrapper')]);
    const wrappers = new Set();

    const registry = {
        wrappers,
        patched: false,
        register(wrapper) {
            if (wrapper) wrappers.add(wrapper);
        },
        findUnicastRelay() {
            let best = null;
            for (const wrapper of wrappers) {
                if (!isUnicastRelayWrapper(wrapper)) continue;
                if (wrapper.isConnected) return wrapper;
                if (wrapper.isConnecting) best = wrapper;
            }
            return best;
        },
        getCachedRelayUsers() {
            return global.__tcRelayUserCache || null;
        },
        updateUserKey(gid, key, value) {
            cacheRelayUpdateKey(gid, key, value);
        },
        ensureUserCacheHook(wrapper) {
            hookRelayUserCache(wrapper);
        },
        relayUrl(wrapper) {
            return wrapperRelayUrl(wrapper);
        },
        registerLoginInjector,
        unregisterLoginInjector,
    };

    if (WebSocketWrapper && !WebSocketWrapper.prototype.__tcRelayPatched) {
        WebSocketWrapper.prototype.__tcRelayPatched = true;
        const origBind = WebSocketWrapper.prototype.bind;
        WebSocketWrapper.prototype.bind = function patchedBind(socket) {
            wrappers.add(this);
            hookRelayUserCache(this);
            return origBind.call(this, socket);
        };
        registry.patched = true;
    }

    if (WebSocketChannel && !WebSocketChannel.prototype.__tcLoginPatched) {
        WebSocketChannel.prototype.__tcLoginPatched = true;
        const origEmit = WebSocketChannel.prototype.emit;
        WebSocketChannel.prototype.emit = function patchedEmit(eventName) {
            if (this._name == null && eventName === 'login' && arguments.length > 1) {
                const wrapper = this._wrapper || this;
                wrappers.add(wrapper);
                runLoginInjectors(wrapper, arguments);
            }
            return origEmit.apply(this, arguments);
        };
    }

    global.__tcRelayRegistry = registry;
    return registry;
}

module.exports = {
    installRegistry,
    findUnicastDir,
    RELAY_HOST,
    isUnicastRelayWrapper,
    registerLoginInjector,
    unregisterLoginInjector,
};
