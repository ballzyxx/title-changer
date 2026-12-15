# Title Changer — Changelog

## 2.9.5 (2026-12-15)

### Fixed
- **`!title off` on another player** — when someone turned their synced title off, you could keep seeing it until they left your view and came back. It happened when they turned it off within a quarter of a second of your side showing their title again (Title Changer shows it two more times, 80 and 250 ms later, and those still fired), or when they changed their title and turned it off right away (a "title off" that came within 0.4 s of their last title was ignored). Their own game title now comes back in both cases.

---

## 2.9.4 (2026-12-15)

### Fixed
- **Test sync without Unicast** — the window's **Test sync** button crashed when Unicast was not installed (`result.checks is not iterable`). On the official Toolbox that showed "A JavaScript error occurred in the main process" and the game waited until OK was clicked. It now says "Unicast is not installed" in the window and in chat. `!title test` had the same crash.
- **Unicast in any folder** — live sync only found Unicast in a folder named exactly `unicast`. A GitHub ZIP unpacks as `unicast-main`, so sync stayed off. Title Changer now finds the Unicast mod whatever its folder is called.
- **`!title debug` without Unicast** — shows one line saying why sync is off instead of several `undefined` values.
- **Window actions can no longer crash Toolbox** — if a window action fails (for example the window's page is already gone), Title Changer writes it to chat instead of letting the error reach Toolbox.

---

## 2.9.3 (2026-12-15)

### Fixed
- **`!title copy <name>`** copies that player's title. It always took the first name in the list, because Toolbox passes the name as a separate word.
- **Synced titles only from your server** — a player from another server whose character has the same id number no longer gets their title shown on someone here.
- **Titles and favorites are saved per server** — each character is saved under its server and name, so a character with the same name on another server keeps its own title. Characters saved by 2.9.2 and older keep their title: the old entry is copied the first time that name logs in on a server, and never removed.
- **Achievement list** — sent again once per loading screen or title change instead of up to 9 times, and only your own: another player's achievement list keeps their title.
- **Two game windows** — the second Title Changer no longer takes or removes the first one's Ctrl+Shift+T, and each Title Changer window only changes its own game (clicks in one window changed both).
- **`!title debug`** shows other players' relay names as plain text.

---

## 2.9.2 (2026-12-05)

### Changed
- **Golden "Glory" titles are no longer FX Rare** — titles whose only nameplate effect is the plain golden Glory burst (A Rare Catch, Solid Brawler, Bounty Hunter, …) go back to **Rare**, or **Very Rare** for Agaia's special ones (Agaia Online Artist, Rat's Queen, Edotensei 1vs20, …). The burst is spotted by its effect (`namePrint_Glory_PS`), so it works on every server.
- New counts — Asura: FX Rare 54 · Very Rare 5 · Rare 395 · Common 286. Agaia: 239 · 10 · 413 · 306. Own server: 52 · 3 · 389 · 285.
- Lists saved by 2.9.1 switch over at the next refresh (the automatic one at login does it).

---

## 2.9.1 (2026-12-05)

### Fixed
- **FX Rare is now the client's own list** — each client says which title grades get an animated nameplate effect (`NamePlate → UserName → SpecificEffect`). A title is FX Rare when its grade has one, so it is right on every server. Before, FX Rare came from a built-in list, so on Asura the raid titles (Abyssal Guardian, Holy Wings, True Warlord, …), Popori Master, the Queen/Azart and Phantasm titles, Developer and Harbinger of Disaster showed as Very Rare although they are animated.
- Grade-4 titles with the "Glory" shine (Solid Brawler, Legendary Champion, Bounty Hunter, …) count as FX Rare too.
- **Very Rare** is now the special titles with no animation (Bloody God, Demigod, Bloody dawn, and on Asura Fusion Champion / Fusion Guardian).
- New counts — Asura: FX Rare 111 · Very Rare 5 · Rare 338 · Common 286. Agaia: 324 · 3 · 335 · 306. Own server: 108 · 3 · 333 · 285.
- Clients with no effect list keep the built-in FX list. Saved lists from 2.9.0 switch over at the next refresh (the automatic one at login does it).

---

## 2.9.0 (2026-12-05)

### Changed
- **New look** — the window now matches Speedster: dark panels with the orange/cyan accent, Bahnschrift font, rounded cards, pill buttons and tabs.
- **Rarity colours** — every title is coloured by rarity, read from each title's grade in the client of the server you're on:
  - **Common** (white): grade 0–1, the titles the game itself draws in white.
  - **Rare** (orange): grade 2–4, the ones the game draws in yellow or orange.
  - **Very Rare** (red): grade 11 and up, one-off titles with a colour of their own (battleground, raid, event and custom titles).
  - **FX Rare** (purple, with a moving shine): animated titles.
  - Tabs: All · FX Rare · Very Rare · Rare · Common. "Sort: Rarest first" sorts in that order.
- **One title list per server** — every Refresh (and the automatic one at login) also saves that server's list in `servers/`. When you log in to a server you played before, its saved list shows at once; the client is then read again to pick up any changes.
- The server pill in the header shows which server the list is from; hover it to see every saved server.

### Removed
- **Copy nearby** button (the `!title copy` and `!title nearby` chat commands still work).
- **Recent** bar, and the recent list in the settings.
- **Color** column (the name and the rarity badge already show the colour).

---

## 2.8.0 (2026-12-05)

### Changed
- **Real titles from the client** — Refresh (and the automatic one at login) reads the client's own title list: every achievement in `AchievementList` with a `TitleReward`. The apply id is the achievement id and the name is the title's own string, so achievement "Marred a Myriad" now lists as its title "Monster Hunter". Your own server's client: 729 titles (was 29). Asura's client: 740.
- **All titles by default** — the window opens on a new **All** tab with every real title; the **Rare** tab still lists only FX plates. Event-range titles that the client really has are listed too.
- **Refresh message** — says how many titles were loaded and from which server and client.

### Fixed
- **Wrong ids and names** — achievement names, counters and other texts are no longer listed as titles next to the real one, and a title whose string id doesn't match its achievement id gets the right apply id.
- **Asura custom plates** — 99300–99324 now use the names in Asura's own client. 11 of the old built-in names were shifted (e.g. 99301 is "Wonder of Winter", 99304 "Absolute Destruction", 99311 "Conqueror of the Abyss").
- **Startup** — a shortcut learned on another server, the built-in Asura table or an old TitleData index no longer re-binds a real title's id or name.

Clients with no achievement title list (or with a TitleData sheet) work exactly as in 2.7.18.

---

## 2.7.18 (2026-12-03)

### Fixed
- **Title sync on character switch** — the character's title now loads when it logs in, before Unicast logs in to the relay. Before, the relay (and the new character's own nameplate) got the previous character's title, so a character with no title chosen showed up to friends with the last one's.
- **"!title off" reaches friends** — when your relay data no longer has a title, friends drop it and see your real title again. Before, they kept the old one until you left their view.
- **Live title updates** — sent to the relay as key and value, the way Unicast sends its own changes. Before, the title was never in them, so changes only reached friends through a relay re-login.
- **Less relay traffic** — no more "send me your title" broadcasts for every nearby player (they never got a usable answer and made every friend's Unicast redraw you), and no relay re-login on every loading screen unless your title changed. Requests from friends on older versions are still answered.

---

## 2.7.17 (2026-12-03)

### Fixed
- **Reload** — the old copy no longer keeps running after a reload. Its `leave_game` and client `ready` listeners are removed on unload, so it can't save its old settings over a title you picked after the reload.
- **Character switch** — the saved achievement list is cleared when you leave the game, so the next character never gets the previous character's list.

---

## 2.7.16 (2026-09-22)

### Changed
- **Any server** — login reads the client you launched and the server you joined, then loads that DataCenter. A different server gets a new list.
- **Rare only** — the window lists only Rare plates.

---

## 2.7.15 (2026-08-27)

### Fixed
- **Agaia Rare** — only Demokron Exterminator (`556512`) and Harbinger of Shadows (`540020`) were added as FX plates. Gold `101` uniques (Bloody God, Void Emperor, anniversary, Treasure Hunter, FLAME of WILL, Demigod) stay out of Rare

---

## 2.7.14 (2026-08-27)

### Fixed
- **Agaia animated uniques** — Demokron Exterminator and Harbinger of Shadows are real nameplate FX on Agaia (same apply ids as the gold 101 plates). Rare on Agaia now includes suffix `101`/`201` uniques; Asura still treats those ids as color-only

---

## 2.7.13 (2026-08-25)

### Fixed
- **Auto-update** — Toolbox now pulls from GitHub `main`, so later versions download on Toolbox start. Older tagged installs (`@v2.7.9`, …) are pointed at this same commit so they do not need a manual reinstall.

## 2.7.12 (2026-08-25)

### Changed
- **No Common titles** — the list only shows Rare / FX plates. Common is gone from the rarity tabs.
- **Auto client dump** — Refresh finds which TERA client Toolbox is attached to (Asura / Agaia / Classic) and pulls titles from that client's DataCenter. It also dumps once on login so you do not have to click Refresh.

## 2.7.11 (2026-08-25)

### Fixed
- **Asura client on any shard** — Refresh now unlocks Leaflet / `99300–99324` when the running client DataCenter has those strings. The GUI no longer hides them just because the shard id is 2800 or the SLS name looks like Agaia.

## 2.7.10 (2026-08-25)

### Changed
- **Local 100.02** — Asura custom plates (Leaflet, Easter Bunny, `99300–99324`, …) are listed again on this PC’s local shard. Detection is by server **name** (`Local test shard` / `100.02`), not id 2800, so live Agaia stays filtered.

## 2.7.9 (2026-08-23)

### Fixed
- **Agaia FX count** — the previous TitleData scan returned 0 rows, so Rare only showed the 3 hardcoded plates (Ace / Colosseum). The scan now uses filtered and IN queries
- **Agaia 99xxx** — only Asura customs `99300–99324` are hidden on Agaia. Fraywind Grand Champion / Champion stay if they match the FX name list

---

## 2.7.8 (2026-08-23)

### Fixed
- **Agaia vs Asura** — Leaflet, Unleashed, battleground Champion plates, and other Asura-only titles no longer appear on Agaia
- **Agaia FX scan** — Rare on Agaia is Ace / Colosseum plus TitleData plates that actually have effect attributes

---
## 2.7.7 (2026-08-23)

### Fixed
- **Dead 411 plates** — End of the Binding Curse (`99323`) and Curse Breaker (`99324`) have no FX, so they are no longer listed in Rare

---
## 2.7.6 (2026-08-23)

### Fixed
- **Rare is FX-only** — unique-color plates with no animation (Bloody God, Void Emperor, FLAME of WILL, anniversary, Treasure Hunter, dungeon 1st-place uniques) are no longer listed as Rare. Suffix `101`/`201` is gold/yellow color, not a nameplate effect

---
## 2.7.5 (2026-08-23)

### Changed
- **Asura event plates** — Leaflet, Easter Bunny, and the other 99300–99314 customs stay in Rare but display **red**, same as the other animated titles

---
## 2.7.4 (2026-08-23)

### Fixed
- **Green Asura event titles** — Leaflet, Easter Bunny, Wonder of Winter, Mad Hazard, Summer Time, and the other 99300–99314 custom plates now show in Rare (green). Their names lived in `991246xx` as non-title strings, so the list skipped them

---
## 2.7.3 (2026-08-23)

### Fixed
- **Deep scan for shiny plates** — Rare now includes red `xxx411` titles (Crownbreaker, Unleashed, Shandra's Bane, …) and battleground Champion plates, not only yellow `xxx101` / Grand Champion

---
## 2.7.2 (2026-08-23)

### Fixed
- **Asura Rare / animated titles** — retail animated nameplates (`xxx101` / `xxx201`: Void Emperor, Bloody God, FLAME of WILL, anniversary, …) are Rare again. Auto-detect no longer only looks for Agaia Ace/Colosseum ids
- **Refresh from server** also scans TitleData for FX so Rare fills in on the same click
- Grand Champion event nameplates stay listed in Rare; Leaflet-style event junk stays hidden

---
## 2.7 (2026-08-23)

Version label set to 2.7.

---
## 2.0 (2026-08-23)

Version label set to 2.0.

---

## 2.1 (2026-08-23)

GitHub username is now ballzyxx. Auto-update URLs follow that.

---

## 2.0 (2026-08-23)

Current release.

---

## 2.2 (2026-08-23)

### Fixed
- Auto-update now downloads from jsDelivr so GitHub's stale `/main/` cache cannot break the hash check

---

## 2.1 (2026-08-23)

### Fixed
- Auto-update hashes now match GitHub downloads (Windows line endings)

---

## 2.0 (2026-08-23)

Renumbered to 2.0.

---

## 3.34 (2026-08-23)

### Fixed
- Window position is restored when you reopen the GUI (Windows was firing a fake move on open and overwriting the last spot)
- GUI can be resized; size is saved with position

---

## 3.33 (2026-08-23)

### Fixed
- **Refresh from server** no longer errors on the first click (`UNKNOWN: unknown error, open titles.json`) — Windows was locking the file because it was written twice in a row

---

## 3.32 (2026-08-23)

### Added
- **Test sync** button — checks Unicast, publish, and live hooks without a friend standing there

---

## 3.31 (2026-08-23)

### Fixed
- **Live friend titles** — a later Unicast user-list refresh no longer overwrites a title they just changed in front of you

---

## 3.30 (2026-08-23)

### Fixed
- Hidden more achievement names that have no nameplate (Uncaught Exception, Blitz Barrage, Master of the Rift, Throne of Shadows, and the rest you listed)

---

## 3.29 (2026-08-23)

### Changed
- **All** lists Rare titles first
- Column headers (★, String, Apply, Rarity, Color, Name) are clickable to sort; click again to reverse

---

## 3.28 (2026-08-23)

### Fixed
- GUI lag — rarity checks no longer scan the full list for every row, and sync updates no longer rebuild the list

---

## 3.27 (2026-08-23)

### Fixed
- Restored working titles that were hidden with Perfectionist. Only **Perfectionist** (`540007`) stays hidden

---

## 3.26 (2026-08-23)

### Fixed
- **Perfectionist** and other leaderboard achievement names are hidden from the wearable list (they have no nameplate)

---

## 3.25 (2026-08-23)

### Fixed
- **Blank nameplate** — achievement names like Perfectionist (`540007`) are not TitleData titles, so applying them showed nothing. Those entries are no longer applied or listed as wearable

---

## 3.24 (2026-08-23)

### Changed
- Gold / yellow titles (Bloody God, Void Emperor, anniversary, FLAME of WILL) are **Common**
- Animated titles in **Rare** display as red, using the real wearable name (Ace, Colosseum Grand Champion, …)

---

## 3.23 (2026-08-23)

### Changed
- **Common** is white and gold nameplates only
- **Rare** is animated titles, grand champions, and 1st-place leaderboard titles
- Removed the **Animated titles** tab — those titles now live in Rare

---

## 3.22 (2026-08-23)

### Fixed
- **Rare tab** no longer lists simple white titles. `xxx501` strings are alt names for the same title, not a real Rare grade

---

## 3.21 (2026-08-23)

### Fixed
- **Refresh from server** uses the live connected client (Agaia while you are on Agaia) and no longer merges old Asura/learned titles that are not in that dump
- **Empty titles removed** — Unknown, `Title #…`, blank, and placeholder rows are dropped on refresh and hidden in the list

---

## 3.20 (2026-08-23)

### Changed
- **Category row** — removed Discovered / Event / Special / Achievement tabs. Special stays as a **rarity** filter. Animated titles stays.
- **Asura event titles hidden** — Leaflet, Easter Bunny, Crownbreaker, Shandra's Bane (99xxx) no longer show on Agaia, including after Refresh from server

---

## 3.19 (2026-08-23)

### Added
- **Animated titles** tab — shiny/aura titles like The Colosseum Grand Champion (fire), Void Emperor, FLAME of WILL, Bloody God, Ace, anniversary titles

---

## 3.18 (2026-08-23)

### Fixed
- **Dead titles hidden** — leaderboard descriptions, sentence-junk, placeholders, and official event ids that do nothing on Agaia are removed from the list
- **Empty rarity tabs hidden** — Legendary / Unique (and any other 0-count tab) no longer show
- **Selecting a title no longer jumps the list to the top**
- **Rarity tabs are always colored** by rarity (white / orange / red / gold / purple / yellow)

---

## 3.17 (2026-08-23)

### Fixed
- **Fake Special rarity** — `xxx005` string variants are no longer stamped Special (they are the same title as the Common/Rare row)
- **Agaia / high apply ids** — only real event ids (`99000–99999`) count as Event/Special, not every id `>= 99000`
- **GUI duplicates** — Titles-only view shows one row per apply id
- **Very Rare** — suffix `411` event titles (Crownbreaker, Shandra's Bane) stay Very Rare instead of Special

### Note
- **Legendary / Unique** filters stay empty: Agaia title data has no wearable titles with those grades. The old hits were descriptions and riding-skill strings, hidden by Titles only.

---

## 3.16 (2026-06-11)

### Fixed
- **Crash near friends** — title sync no longer spammed duplicate `S_APPLY_TITLE` packets every time relay data was re-ingested (same title re-applied with `forceApply` in a loop)
- Peer title apply is **deduped and throttled** (max once per 3s per player for the same title)
- Removed double-send on every peer title apply
- **Debounced** GUI updates and `titles.json` saves when auto-discovering nearby titles (avoids IPC/file storms with UI open)

---

## 3.15 (2026-06-11)

### Fixed
- **Event title names** — apply id **99306** now resolves to **Easter Bunny** (string id **99124632**), not fake `99306001` / `Title #99306`
- Event titles (99xxx) no longer guess achievement-style string ids (`applyId * 1000 + 1`); uses TitleData, apply map, and StrSheet cache instead
- Wrong placeholder rows like `99306001` are removed when the real string id is found

---

## 3.14 (2026-06-11)

### Changed
- **Recent titles** — max **3** shown in the GUI (was 12)
- **Nearby players** — removed from the main layout; moved into a **Copy nearby** dropdown in the toolbar

---

## 3.13 (2026-06-11)

### Added
- **Auto-discover numeric titles** — unknown apply ids from nearby players, copy, or `!title <id>` are looked up, named, and saved automatically
- **Categories** — discovered titles get `discovered`, `event`, `achievement`, or `special` based on id / source
- **GUI category filters** — Discovered, Event, Achievement, Special presets
- **Category badges** on title rows in the list
- **Version display** in GUI header and `!title version` command

### Fixed
- **Apply id vs string id** — Leaflet and similar event titles map packet id (e.g. 99300) separately from StrSheet string id (99124618)
- **Copy from nearby player** — uses packet tracking + library entity names instead of missing `mod.game.players`
- **Learned titles persist** — `learned-apply.json` and `titles.json` updated with name, rarity, color, and category
- **Placeholder names** — entries like `Title #99306` re-queued for lookup on reload when game client is available

---

## 3.12

- Nearby copy, GUI nearby bar, learned apply id mapping, TitleData refresh, peer sync (prior session work)
