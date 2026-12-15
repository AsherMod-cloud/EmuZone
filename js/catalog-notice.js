(function initializeCatalogNotice() {
  "use strict";

  const PROJECT_ID = "emulator-games-id-bf695";
  const notice = document.getElementById("catalogNotice");
  const closeButton = document.getElementById("catalogNoticeDismiss");
  const title = document.getElementById("catalogNoticeTitle");
  const state = window.EmuZoneNewGamesState;

  if (!notice || !closeButton || !title || !state || !window.gamesRef) return;
 
  let activeNoticeId = "";

  closeButton.addEventListener("click", () => {
    if (activeNoticeId) state.dismiss(activeNoticeId);
    notice.hidden = true;
  });

  function getGamesAddedToday(dateKey) {
    const range = state.dateRange(dateKey);
    if (!range) return Promise.reject(new Error("Tanggal WIB tidak valid."));

    const structuredQuery = {
      from: [{ collectionId: "games" }],
      where: {
        compositeFilter: {
          op: "AND",
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: "createdAt" },
                op: "GREATER_THAN_OR_EQUAL",
                value: { timestampValue: range.start.toISOString() }
              }
            },
            {
              fieldFilter: {
                field: { fieldPath: "createdAt" },
                op: "LESS_THAN",
                value: { timestampValue: range.end.toISOString() }
              }
            }
          ]
        }
      }
    };

    const endpoint = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
      "/databases/(default)/documents:runAggregationQuery";

    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredAggregationQuery: {
          structuredQuery,
          aggregations: [{ alias: "total", count: {} }]
        }
      })
    }).then(async response => {
      if (!response.ok) throw new Error(`Firestore aggregation gagal (${response.status}).`);
      const result = await response.json();
      const rawCount = result[0]?.result?.aggregateFields?.total?.integerValue;
      const count = Number(rawCount);
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error("Respons jumlah game hari ini tidak valid.");
      }
      return count;
    });
  }

  const today = state.jakartaDateKey();
  getGamesAddedToday(today)
    .then(count => {
      if (count < 1) return;

      activeNoticeId = state.noticeId(today, count);
      if (state.isDismissed(activeNoticeId)) return;

      title.textContent = `${count} game baru ditambahkan hari ini`;
      notice.hidden = false;
    })
    .catch(error => {
      console.warn("Jumlah game terbaru hari ini tidak dapat dimuat:", error);
    });
})();
