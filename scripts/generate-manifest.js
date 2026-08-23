'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'manifest.json');

// Code friends should receive on Toolbox start.
// Do not list config.json, learned-apply.json, titles-server.json, or
// module.config.json — those are per-user and would leak or get overwritten.
// titles.json is shipped for first install, but overwrite:false so a local
// DataCenter refresh is not replaced (and a stale hash cannot fail updates).
const FILE_ENTRIES = [
    'CHANGELOG.md',
    'index.js',
    'module.json',
    'module_settings_migrator.js',
    'relay_registry.js',
    'title_data.js',
    'title_sync.js',
    { file: 'titles.json', overwrite: false },
    'ui/index.html',
];

function sha256(filePath) {
    const raw = fs.readFileSync(filePath);
    // GitHub/jsDelivr serve LF. Hash those bytes so Toolbox auto-update matches.
    const normalized = Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n'), 'utf8');
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

const files = {};
for (const entry of FILE_ENTRIES) {
    const rel = typeof entry === 'string' ? entry : entry.file;
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) {
        throw new Error(`Missing file: ${rel}`);
    }
    const hash = sha256(full);
    const key = rel.replace(/\\/g, '/');
    if (entry && typeof entry === 'object' && entry.overwrite === false) {
        files[key] = { overwrite: false, hash };
    } else {
        files[key] = hash;
    }
}

fs.writeFileSync(OUT, JSON.stringify({ files }, null, 4).replace(/\r\n/g, '\n') + '\n');
console.log(`Wrote ${path.relative(process.cwd(), OUT)} (${Object.keys(files).length} files)`);
