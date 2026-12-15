(function initializeNewGamesState(global) {
  "use strict";

  const TIME_ZONE = "Asia/Jakarta";
  const DISMISSED_PREFIX = "emuzone:notice:dismissed:daily:";

  function readStorage(key) {
    try {
      return global.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  } 

  function writeStorage(key, value) {
    try {
      global.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      return false;
    }
  }
 
  function jakartaDateKey(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function dateRange(dateKey) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ""))) return null;

    // EmuZone's calendar-day boundaries use WIB (UTC+07:00).
    const start = new Date(`${dateKey}T00:00:00+07:00`);
    if (Number.isNaN(start.getTime()) || jakartaDateKey(start) !== dateKey) return null;
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    return { start, end };
  }

  function noticeId(dateKey, count) {
    return `${dateKey}-${Math.max(0, Number(count) || 0)}`;
  }

  function isDismissed(id) {
    return readStorage(DISMISSED_PREFIX + id) === "1";
  }

  function dismiss(id) {
    return writeStorage(DISMISSED_PREFIX + id, "1");
  }

  global.EmuZoneNewGamesState = Object.freeze({
    jakartaDateKey,
    dateRange,
    noticeId,
    isDismissed,
    dismiss
  });
})(window);
