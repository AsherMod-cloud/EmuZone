// Shared catalog helpers for Home, New Games, and any page that filters games.
// Satu sumber untuk registry console, normalisasi nama, dan logic filter/urut.
(function initializeCatalogShared(global) {
  "use strict";

  // ---------- Console Registry ----------
  // Sumber kebenaran buat pilihan konsol.
  // Tambah console baru = tinggal tambah entry di sini.
  // `active: false` = sembunyiin dari filter (console belum siap / coming soon).
  const CONSOLE_LIST = [
    // ---------- PlayStation ----------
    { name: "PS1",                  active: true },
    { name: "PS2",                  active: true },
    { name: "PS3",                  active: true },
    { name: "PSP",                  active: true },
    { name: "PS Vita",              active: true },

    // ---------- Nintendo ----------
    { name: "NES",                  active: true },
    { name: "SNES",                 active: true },
    { name: "Game Boy",             active: true },
    { name: "Game Boy Color",       active: true },
    { name: "Game Boy Advance",     active: true },
    { name: "Nintendo DS",          active: true },
    { name: "Nintendo 3DS",         active: true },
    { name: "Nintendo 64",          active: true },
    { name: "GameCube",             active: true },
    { name: "Wii",                  active: true },
    { name: "Wii U",                active: true },
    { name: "Nintendo Switch",      active: true },

    // ---------- SEGA ----------
    { name: "Master System",        active: true },
    { name: "Game Gear",            active: true },
    { name: "Mega Drive / Genesis", active: true },
    { name: "Sega Saturn",          active: true },
    { name: "Dreamcast",            active: true },

    // ---------- Arcade ----------
    { name: "Arcade",               active: true },
    { name: "Neo Geo",              active: true },

    // ---------- Other Platforms ----------
    { name: "Gamehub",              active: true },
    { name: "Joiplay",              active: true },
    { name: "PC",                   active: true },
    { name: "Android",              active: true },

    // Belum memiliki konfigurasi emulator khusus
    { name: "Other",                active: false }
  ];

  const CONSOLE_COLORS = ["var(--red)", "var(--purple)", "var(--blue)", "var(--amber)", "var(--green)"];

  function colorFor(consoleName) {
    let hash = 0;
    for (const ch of String(consoleName || "Lainnya")) {
      hash = (hash * 31 + ch.charCodeAt(0)) % CONSOLE_COLORS.length;
    }
    return CONSOLE_COLORS[hash];
  }

  function normalizeConsoleName(value) {
    return String(value || "").normalize("NFKC").trim().toLocaleLowerCase("id-ID");
  }

  const CONSOLE_LOOKUP = new Map(
    CONSOLE_LIST.map(consoleItem => [normalizeConsoleName(consoleItem.name), consoleItem.name])
  );

  function canonicalConsoleName(value) {
    const normalized = normalizeConsoleName(value);
    return CONSOLE_LOOKUP.get(normalized) || String(value || "").trim();
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  // Daftar konsol aktif dari registry, ditambah konsol yang ada di Firestore
  // tetapi belum masuk registry (biar datanya tetap bisa difilter).
  function getConsoleOptions(games = []) {
    const options = [];
    const seen = new Set();

    function add(name) {
      const canonical = canonicalConsoleName(name);
      if (!canonical) return false;
      const key = normalizeConsoleName(canonical);
      if (seen.has(key)) return false;
      seen.add(key);
      options.push(canonical);
      return true;
    }

    CONSOLE_LIST
      .filter(item => item.active)
      .forEach(item => add(item.name));

    const extras = new Map();
    (Array.isArray(games) ? games : []).forEach(game => {
      const canonical = canonicalConsoleName(game?.console);
      if (!canonical) return;
      const key = normalizeConsoleName(canonical);
      if (seen.has(key) || extras.has(key)) return;
      extras.set(key, canonical);
    });

    [...extras.values()]
      .sort((a, b) => a.localeCompare(b, "id"))
      .forEach(name => add(name));

    return options;
  }

  // Isi <select> konsol tanpa menghilangkan pilihan yang sedang aktif.
  // leadingOptions dipakai untuk opsi awal seperti "Popular" atau "Semua Konsol".
  function fillConsoleSelect(select, { consoles = [], leadingOptions = [], selected = "" } = {}) {
    if (!select) return "";

    const desired = selected !== undefined && selected !== null && selected !== ""
      ? String(selected)
      : select.value;

    const fragment = document.createDocumentFragment();

    leadingOptions.forEach(option => {
      fragment.appendChild(new Option(option.label, option.value));
    });

    consoles.forEach(name => {
      fragment.appendChild(new Option(String(name).toUpperCase(), name));
    });

    select.replaceChildren(fragment);

    if ([...select.options].some(option => option.value === desired)) {
      select.value = desired;
    } else if (select.options.length > 0) {
      select.selectedIndex = 0;
    }

    return select.value;
  }

  // ---------- Game date & sorting helpers ----------
  function asValidDate(value) {
    if (!value || typeof value.getTime !== "function") return null;
    const time = value.getTime();
    return Number.isFinite(time) ? value : null;
  }

  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === "function") {
      return asValidDate(value.toDate());
    }
    if (value instanceof Date) {
      return asValidDate(value);
    }
    if (typeof value === "object") {
      if (typeof value.getTime === "function") {
        return asValidDate(value);
      }
      const seconds = value.seconds ?? value._seconds;
      if (Number.isFinite(Number(seconds))) {
        return new Date(Number(seconds) * 1000);
      }
    }
    if (typeof value === "number" || typeof value === "string") {
      const date = new Date(value);
      return asValidDate(date);
    }
    return null;
  }

  function gameTimestamp(game) {
    const date = toDate(game?.createdAt);
    return date ? date.getTime() : 0;
  }

  function compareGamesByCreatedAt(a, b, direction = "desc") {
    const diff = gameTimestamp(a) - gameTimestamp(b);
    if (diff !== 0) return direction === "asc" ? diff : -diff;
    return String(a?.title || "").localeCompare(String(b?.title || ""), "id", { sensitivity: "base" });
  }

  function sortGamesByCreatedAt(games, direction = "desc") {
    return [...(games || [])].sort((a, b) => compareGamesByCreatedAt(a, b, direction));
  }

  function getGameViewCount(game, viewsBySlug = {}) {
    let count = 0;

    const keys = [game?.slug, game?.id]
      .map(value => String(value || "").trim())
      .filter(Boolean);

    for (const key of keys) {
      const value = Number(viewsBySlug?.[key]);
      if (Number.isFinite(value) && value > count) count = value;
    }

    const direct = Number(game?.views ?? game?.viewCount ?? 0);
    if (Number.isFinite(direct) && direct > count) count = direct;

    return count;
  }

  function sortGamesByPopularity(games, viewsBySlug = {}) {
    return [...(games || [])].sort((a, b) => {
      const diff = getGameViewCount(b, viewsBySlug) - getGameViewCount(a, viewsBySlug);
      if (diff !== 0) return diff;
      return compareGamesByCreatedAt(a, b, "desc");
    });
  }

  // ---------- Filtering helpers ----------
  function matchesConsole(game, consoleName) {
    const value = String(consoleName || "").trim();
    if (!value || value === "all" || value === "popular") return true;
    return normalizeConsoleName(game?.console) === normalizeConsoleName(value);
  }

  function filterGamesByConsole(games, consoleName) {
    return (games || []).filter(game => matchesConsole(game, consoleName));
  }

  // range = { start: Date, end: Date } (end eksklusif), sama seperti dateRange()
  // di new-games-state.js. Tanpa range, semua game dianggap cocok.
  function matchesDateRange(game, range) {
    if (!range || !range.start || !range.end) return true;
    const date = toDate(game?.createdAt);
    if (!date) return false;
    const time = date.getTime();
    return time >= range.start.getTime() && time < range.end.getTime();
  }

  function filterGamesByDateRange(games, range) {
    if (!range || !range.start || !range.end) return [...(games || [])];
    return (games || []).filter(game => matchesDateRange(game, range));
  }

  global.EmuZoneCatalog = Object.freeze({
    CONSOLE_LIST,
    colorFor,
    normalizeConsoleName,
    canonicalConsoleName,
    escapeHtml,
    getConsoleOptions,
    fillConsoleSelect,
    toDate,
    gameTimestamp,
    compareGamesByCreatedAt,
    sortGamesByCreatedAt,
    getGameViewCount,
    sortGamesByPopularity,
    matchesConsole,
    filterGamesByConsole,
    matchesDateRange,
    filterGamesByDateRange
  });

  // Alias global supaya script halaman lama tetap bisa memanggil helper langsung.
  global.CONSOLE_LIST = CONSOLE_LIST;
  global.colorFor = colorFor;
  global.normalizeConsoleName = normalizeConsoleName;
  global.canonicalConsoleName = canonicalConsoleName;
  global.escapeHtml = escapeHtml;
})(window);
