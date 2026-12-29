// Pencatat traffic sederhana: 1 kunjungan per halaman per sesi browser.
// Data harian tetap disimpan di collection "traffic" (1 dokumen per hari).
// Khusus halaman detail game, slug ikut dikirim ke /api/stats supaya
// hitungan view per game bisa dipakai filter "Populer" di Home.
(function () {
  let page;
  let key;

  try {
    page = location.pathname.split("/")[1] || "home";
    if (page === "index.html" || page === "") page = "home";
    key = "ez_tr_" + page + "_" + location.search;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch (e) {
    return;
  }

  try {
    if (typeof db !== "undefined") {
      const d = new Date();
      const id = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      const inc = firebase.firestore.FieldValue.increment(1);
      const data = { date: id, views: inc, pages: {} };
      data.pages[page.replace(/[^a-z0-9_-]/gi, "_")] = inc;
      db.collection("traffic").doc(id).set(data, { merge: true }).catch(() => {});
    }
  } catch (e) {}

  try {
    if (page === "game" || page === "game.html") {
      const slug = new URLSearchParams(location.search).get("slug");
      if (slug && slug.trim()) {
        fetch("/api/stats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: slug.trim() }),
          keepalive: true
        }).catch(() => {});
      }
    }
  } catch (e) {}
})();
