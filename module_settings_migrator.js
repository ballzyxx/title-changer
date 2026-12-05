'use strict';

module.exports = function migrate(_fromVer, _toVer, settings) {
    const defaults = {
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

    const merged = Object.assign({}, defaults, settings || {});
    if (!Array.isArray(merged.favorites)) merged.favorites = [];
    delete merged.recent;
    if (!merged.perCharacter || typeof merged.perCharacter !== 'object') merged.perCharacter = {};
    return merged;
};
