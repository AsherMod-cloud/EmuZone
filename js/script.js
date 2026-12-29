// ---------- Hidden admin login ----------
function checkAdminHash(){
    if (location.hash === "#admin-login") {
        window.location.replace("/admin/login");
    }
}
checkAdminHash();
window.addEventListener("hashchange", checkAdminHash);

// Registry console + helper filter/urut ada di js/catalog-shared.js
// (dimuat sebelum script ini) supaya Home dan New Games memakai logic yang sama.
const catalog = window.EmuZoneCatalog;

// Bisa dipakai oleh script admin untuk menyimpan indeks pencarian.
window.generateTitleWords = generateTitleWords;
window.generateTitleSubstrings = generateTitleSubstrings;
window.buildGameSearchFields = buildGameSearchFields;


// ---------- Backfill Search Index ----------

async function backfillGameTitleSubstrings() {
    if (!isAdmin) {
        alert("Login admin terlebih dahulu.");
        return;
    }

    const confirmed = window.confirm(
        "Buat indeks pencarian untuk semua game di Firestore?"
    );

    if (!confirmed) return;

    const BATCH_SIZE = 400;

    let lastDoc = null;
    let scanned = 0;
    let updated = 0;

    try {
        while (true) {
            let query = gamesRef
                .orderBy(firebase.firestore.FieldPath.documentId())
                .limit(BATCH_SIZE);

            if (lastDoc) {
                query = query.startAfter(lastDoc);
            }

            const snapshot = await query.get();

            if (snapshot.empty) break;

            const batch = gamesRef.firestore.batch();
            let batchUpdates = 0;

            for (const doc of snapshot.docs) {
                scanned++;

                const data = doc.data();
                const fields = buildGameSearchFields(data.title);

                const oldWords = Array.isArray(data.title_words)
                    ? data.title_words
                    : [];

                const oldSubstrings = Array.isArray(
                    data.title_substrings
                )
                    ? data.title_substrings
                    : [];

                const wordsMatch =
                    oldWords.length === fields.title_words.length &&
                    oldWords.every(
                        (value, index) =>
                            value === fields.title_words[index]
                    );

                const substringsMatch =
                    oldSubstrings.length ===
                    fields.title_substrings.length &&
                    oldSubstrings.every(
                        (value, index) =>
                            value === fields.title_substrings[index]
                    );

                if (wordsMatch && substringsMatch) continue;

                batch.update(doc.ref, {
                    title_words: fields.title_words,
                    title_substrings: fields.title_substrings
                });

                batchUpdates++;
            }

            if (batchUpdates > 0) {
                await batch.commit();
                updated += batchUpdates;
            }

            lastDoc = snapshot.docs[snapshot.docs.length - 1];

            console.info(
                `Backfill: diperiksa ${scanned}, diperbarui ${updated}`
            );

            if (snapshot.docs.length < BATCH_SIZE) break;
        }

        alert(
            "Backfill selesai!\n" +
            `Game diperiksa: ${scanned}\n` +
            `Game diperbarui: ${updated}`
        );

        return {
            completed: true,
            scanned,
            updated
        };
    } catch (error) {
        console.error("Backfill gagal:", error);

        alert(
            "Backfill gagal. Periksa console untuk detail error.\n" +
            error.message
        );

        return {
            completed: false,
            scanned,
            updated,
            error: error.message
        };
    }
}

window.backfillGameTitleSubstrings =
    backfillGameTitleSubstrings;

// ---------- State ----------
const PAGE_SIZE = 15;

let allGames = [];
let isAdmin = false;
let catalogTotalCount = null;
let visibleCount = PAGE_SIZE;
let hasMore = false;
let isLoading = false;
let loadError = "";

// Data kunjungan per game dari /api/stats?popular=1 (diisi js/traffic.js)
let popularityBySlug = {};
let popularityRequest = null;

// ---------- DOM ----------
const dashboardBtn = document.getElementById("dashboardBtn");
const logoutLink = document.getElementById("logoutLink");
const totalGamesBadge = document.getElementById("totalGamesBadge");
const totalGamesCount = document.getElementById("totalGamesCount");
const grid = document.getElementById("grid");
const popularStatus = document.getElementById("popularStatus");
const loadMoreWrap = document.getElementById("loadMoreWrap");
const loadMoreBtn = document.getElementById("loadMoreBtn");
const loadMoreCount = document.getElementById("loadMoreCount");
const loadMoreLabel = loadMoreBtn.querySelector(".load-more-label");

logoutLink.addEventListener("click", logout);

function updateTotalGamesStat() {
    totalGamesCount.textContent = catalogTotalCount !== null
        ? catalogTotalCount
        : "—";
}

// ---------- Auth state ----------
onAdminStateChanged((loggedIn) => {
    isAdmin = loggedIn;

    // Ganti logika addBtn dan roadmapBtn dengan ini:
    if (dashboardBtn) {
        dashboardBtn.style.display = loggedIn ? "inline-flex" : "none";
    }
    
    logoutLink.style.display = loggedIn ? "inline" : "none";
    totalGamesBadge.style.display = loggedIn ? "inline-flex" : "none";

    updateTotalGamesStat();
    renderGrid();
});

// ---------- Popularity data (reuse /api/stats + js/traffic.js) ----------
function loadPopularityMap() {
    if (popularityRequest) return popularityRequest;

    popularityRequest = fetch("/api/stats?popular=1", {
        headers: { Accept: "application/json" }
    })
        .then(res => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        })
        .then(data => {
            const source = data && typeof data.games === "object" && data.games
                ? data.games
                : {};
            const map = {};

            Object.entries(source).forEach(([slug, count]) => {
                const value = Number(count);
                if (Number.isFinite(value) && value > 0) {
                    map[slug] = value;
                }
            });

            popularityBySlug = map;
            return map;
        })
        .catch(error => {
            console.warn("Data game populer belum tersedia:", error);
            return {};
        })
        .finally(() => {
            popularityRequest = null;
        });

    return popularityRequest;
}

function updatePopularStatus() {
    if (!popularStatus) return;

    if (loadError) {
        popularStatus.textContent = "";
        return;
    }

    if (isLoading) {
        popularStatus.textContent = "Memuat data kunjungan...";
        return;
    }

    const hasViews = Object.values(popularityBySlug).some(value => value > 0);
    popularStatus.textContent = hasViews
        ? "Diurutkan berdasarkan jumlah kunjungan game."
        : "Belum ada data kunjungan — sementara diurutkan dari yang terbaru.";
}

// ---------- Load catalog ----------
async function loadInitialData() {
    isLoading = true;
    loadError = "";
    allGames = [];
    catalogTotalCount = null;
    visibleCount = PAGE_SIZE;
    hasMore = false;

    grid.innerHTML = `<div class="empty">Memuat game...</div>`;
    updateTotalGamesStat();
    updatePopularStatus();
    updateLoadMoreButton();

    try {
        const [gamesSnap, views] = await Promise.all([
            gamesRef.get(),
            loadPopularityMap()
        ]);

        const games = gamesSnap.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        if (views) popularityBySlug = views;

        allGames = catalog.sortGamesByPopularity(games, popularityBySlug);
        catalogTotalCount = allGames.length;
        updateTotalGamesStat();
    } catch (err) {
        console.error("Load data gagal:", err);
        loadError = err && err.message ? err.message : "Terjadi kesalahan.";
    } finally {
        isLoading = false;
        updatePopularStatus();
        renderGrid();
    }
}

// ---------- Load more ----------
async function loadMore() {
    if (isLoading || !hasMore) return;
    visibleCount += PAGE_SIZE;
    renderGrid();
}

// ---------- Load More event listener (attach SEKALI) ----------
loadMoreBtn.addEventListener("click", (e) => {
    if (!e.isTrusted) return;  // cuma respon click user asli
    loadMore();
});

// ---------- Grid (cuma render game, gak nyentuh tombol Load More) ----------

function renderGrid(){
    if (loadError) {
        grid.innerHTML =
            `<div class="empty">Gagal konek ke database.<br>` +
            `<span style="opacity:.6">${catalog.escapeHtml(loadError)}</span></div>`;
        updateLoadMoreButton();
        return;
    }

    if (isLoading && allGames.length === 0) {
        grid.innerHTML = `<div class="empty">Memuat game...</div>`;
        updateLoadMoreButton();
        return;
    }

    const visibleGames = allGames.slice(0, visibleCount);
    hasMore = visibleGames.length < allGames.length;

    grid.innerHTML = "";

    if (visibleGames.length === 0) {
        grid.innerHTML = `<div class="empty">Belum ada game di katalog.</div>`;
    } else {
        visibleGames.forEach(g => {
            const displayConsole = catalog.canonicalConsoleName(g.console) || "Lainnya";
            const color = catalog.colorFor(displayConsole);
            const detailUrl = `/game?slug=${encodeURIComponent(g.slug || g.id)}`;
            const viewCount = catalog.getGameViewCount(g, popularityBySlug);
            const metaRight = viewCount > 0
                ? `${viewCount.toLocaleString("id-ID")}× dilihat`
                : "siap main";
            const card = document.createElement("div");
            card.className = "card";
            card.innerHTML = `
                <div class="card-strip" style="background:${color}"></div>
                <div class="card-body">
                    <span class="tag" style="background:${color}">${catalog.escapeHtml(displayConsole)}</span>
                    <h3>${catalog.escapeHtml(g.title || "Game tanpa judul")}</h3>
                    <div class="meta"><span>${catalog.escapeHtml(g.size || "-")}</span><span>${catalog.escapeHtml(metaRight)}</span></div>
                    <div class="card-actions">
                        <a class="btn primary" data-act="open" href="${detailUrl}">DOWNLOAD</a>
                    </div>
                </div>
            `;

            let pressTimer = null;
            let longPressed = false;
            const startPress = (e) => {
                if (e.target.closest("[data-act]")) return;
                longPressed = false;
                pressTimer = setTimeout(() => {
                    longPressed = true;
                    openQuickCard(g, detailUrl);
                }, 500);
            };
            const cancelPress = () => clearTimeout(pressTimer);

            card.addEventListener("touchstart", startPress, { passive: true });
            card.addEventListener("touchend", cancelPress);
            card.addEventListener("touchmove", cancelPress);
            card.addEventListener("mousedown", startPress);
            card.addEventListener("mouseup", cancelPress);
            card.addEventListener("mouseleave", cancelPress);
            card.addEventListener("click", (e) => {
                if (longPressed) { e.preventDefault(); longPressed = false; }
            });

            // ⬇️ TAMBAH 2 BARIS INI
            card.addEventListener("contextmenu", (e) => e.preventDefault());
            card.addEventListener("selectstart", (e) => e.preventDefault());

            grid.appendChild(card);
        });
    }

    // Update tombol Load More (cuma visibility & label — gak recreate)
    updateLoadMoreButton();
}

function updateLoadMoreButton() {
    if (!hasMore) {
        loadMoreWrap.style.display = "none";
        return;
    }

    loadMoreWrap.style.display = "flex";
    loadMoreBtn.disabled = isLoading;
    loadMoreLabel.textContent = isLoading
        ? "Memuat..."
        : "↓ Load More";

    const remaining = Math.max(0, allGames.length - visibleCount);
    loadMoreCount.textContent =
        !isLoading && remaining > 0
            ? `(${remaining} lagi)`
            : "";
}

// ---------- Quick Card ----------
const modalOverlay = document.getElementById("modalOverlay");
const modalCard = document.getElementById("modalCard");

function openQuickCard(g, detailUrl){
    const color = catalog.colorFor(g.console || "Lainnya");
    document.getElementById("modalTag").textContent = g.console || "Lainnya";
    document.getElementById("modalTag").style.background = color;
    document.getElementById("modalTitle").textContent = g.title;
    document.getElementById("modalCover").style.backgroundImage = g.cover ? `url('${g.cover}')` : "none";

    const infoParts = [];
    if (g.genre) infoParts.push(g.genre);
    if (g.developer || g.publisher) {
        infoParts.push([g.developer, g.publisher].filter(Boolean).join(" / "));
    }
    if (g.releaseYear) infoParts.push(g.releaseYear);
    if (g.size) infoParts.push(g.size);
    if (g.rating) infoParts.push("⭐".repeat(Number(g.rating)));

    document.getElementById("modalInfo").innerHTML = infoParts
        .map(p => `<span class="info-pill">${catalog.escapeHtml(p)}</span>`).join("");

    document.getElementById("modalViewDetails").href = detailUrl;
    modalOverlay.classList.add("open");
}

function closeQuickCard(){
    modalOverlay.classList.remove("open");
}

document.getElementById("modalClose").addEventListener("click", closeQuickCard);
modalOverlay.addEventListener("click", (e) => {
    if (e.target === modalOverlay) closeQuickCard();
});
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeQuickCard();
});
modalCard.addEventListener("click", (e) => e.stopPropagation());

// ---------- Scroll to Top (rocket) ----------
(function setupScrollTop(){
    const btn = document.getElementById("scrollTopBtn");
    if (!btn) return;

    let isLaunching = false;

    function checkVisibility(){
        if (isLaunching) return;
        if (window.scrollY > 400) {
            btn.classList.add("visible");
        } else {
            btn.classList.remove("visible");
        }
    }

    window.addEventListener("scroll", checkVisibility, { passive: true });
    checkVisibility();

    btn.addEventListener("click", () => {
        if (isLaunching) return;
        isLaunching = true;
        btn.classList.add("launching");
        window.scrollTo({ top: 0, behavior: "smooth" });
        setTimeout(() => {
            btn.classList.remove("launching");
            isLaunching = false;
            checkVisibility();
        }, 950);
    });
})();

// ---------- Welcome modal (per-hari) ----------
(function setupWelcomeModal(){
  const overlay = document.getElementById("welcomeOverlay");
  const continueBtn = document.getElementById("welcomeContinue");
  const sessionCheck = document.getElementById("welcomeSessionCheck");
  const storageKey = "emuzoneWelcomeLastSeen";
  if(!overlay || !continueBtn || !sessionCheck) return;

  const today = new Date().toISOString().slice(0, 10); // "2026-10-17"
  const lastSeen = localStorage.getItem(storageKey);

  const close = () => {
    if(sessionCheck.checked){
      localStorage.setItem(storageKey, today);
    }
    overlay.classList.remove("open");
    document.body.classList.remove("modal-open");
  };

  // Tampilkan hanya kalau belum lihat hari ini
  if(lastSeen !== today){
    requestAnimationFrame(() => {
      overlay.classList.add("open");
      document.body.classList.add("modal-open");
    });
  } else {
    overlay.remove();
  }

  continueBtn.addEventListener("click", close);
  overlay.addEventListener("click", (event) => {
    if(event.target === overlay) close();
  });
  document.addEventListener("keydown", (event) => {
    if(event.key === "Escape" && overlay.classList.contains("open")) close();
  });
})();

// ---------- Boot ----------
updatePopularStatus();
loadInitialData();
