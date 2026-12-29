(function () {
    "use strict";

    const catalog = window.EmuZoneCatalog;
    const state = window.EmuZoneNewGamesState;

    if (!catalog || !state) return;

    // Search punya state sendiri, tidak memakai allGames dari index.html.
    let searchGames = [];
    let baseGames = [];
    let baseMode = "idle";
    let currentPage = 1;
    let isSearching = false;
    let currentQuery = "";
    let searchRequestId = 0;
    let activeConsole = "all";
    let activeDate = "";
    let allGamesCache = null;
    let allGamesRequest = null;
    const discoveredConsoles = new Set();

    const PAGE_SIZE = 20;
    const MAX_SEARCH_RESULTS = 100;
    const ALL_CONSOLES = "all";

    const form = document.getElementById("searchForm");
    const input = document.getElementById("searchInput");
    const consoleSelect = document.getElementById("searchConsole");
    const dateInput = document.getElementById("searchDate");
    const dateInputWrap = dateInput?.closest(".search-date-input");
    const grid = document.getElementById("searchGrid");
    const resultInfo = document.getElementById("resultInfo");
    const pageInfo = document.getElementById("pageInfo");
    const pagination = document.getElementById("pagination");
    const pageNumber = document.getElementById("pageNumber");
    const prevPage = document.getElementById("prevPage");
    const nextPage = document.getElementById("nextPage");
    const searchTitle = document.getElementById("searchTitle");

    function normalizeWord(word) {
        return word
            .toLocaleLowerCase("id-ID")
            .normalize("NFKC")
            .replace(/[^\p{L}\p{N}]/gu, "");
    }

    function tokenize(query) {
        return query
            .trim()
            .split(/\s+/)
            .map(normalizeWord)
            .filter(Boolean);
    }

    function getTitleWords(game) {
        if (Array.isArray(game.title_words) && game.title_words.length) {
            return game.title_words.map(normalizeWord).filter(Boolean);
        }
        return String(game.title || "")
            .toLocaleLowerCase("id-ID")
            .normalize("NFKC")
            .split(/[^\p{L}\p{N}]+/u)
            .map(normalizeWord)
            .filter(Boolean);
    }

    function getTitleSubstrings(game) {
        if (Array.isArray(game.title_substrings) && game.title_substrings.length) {
            return game.title_substrings.map(normalizeWord).filter(Boolean);
        }
        return [];
    }

    function matchesAllWords(game, queryWords) {
        const titleWords = getTitleWords(game);
        const titleSubstrings = getTitleSubstrings(game);
        return queryWords.every(function (word) {
            return titleWords.some(titleWord => titleWord === word || titleWord.includes(word))
                || titleSubstrings.includes(word);
        });
    }

    function showMessage(message) {
        grid.innerHTML =
            '<div class="empty">' + catalog.escapeHtml(message) + '</div>';
        pagination.hidden = true;
        pageInfo.textContent = "";
    }

    function hasActiveFilters() {
        return activeConsole !== ALL_CONSOLES || Boolean(activeDate);
    }

    function getActiveDateRange() {
        if (!activeDate) return null;
        return state.dateRange(activeDate);
    }

    function applyActiveFilters(games) {
        let list = catalog.filterGamesByConsole(games, activeConsole);
        const range = getActiveDateRange();
        if (range) list = catalog.filterGamesByDateRange(list, range);
        return list;
    }

    function rememberConsoles(games) {
        games.forEach(game => {
            const name = catalog.canonicalConsoleName(game?.console);
            if (name) discoveredConsoles.add(name);
        });
    }

    function renderConsoleSelect() {
        if (!consoleSelect) return;

        const extraGames = [...discoveredConsoles].map(consoleName => ({
            console: consoleName
        }));
        const consoles = catalog.getConsoleOptions(extraGames);

        const selected = catalog.fillConsoleSelect(consoleSelect, {
            consoles,
            leadingOptions: [{ label: "SEMUA KONSOL", value: ALL_CONSOLES }],
            selected: activeConsole
        });

        if (selected !== activeConsole) {
            activeConsole = selected || ALL_CONSOLES;
        }
    }

    function syncDateInput() {
        if (dateInput) dateInput.value = activeDate;
        dateInputWrap?.classList.toggle("has-value", Boolean(activeDate));
    }

    function updateUrlParams() {
        const url = new URL(window.location.href);

        if (currentQuery) {
            url.searchParams.set("q", currentQuery);
        } else {
            url.searchParams.delete("q");
        }

        if (activeConsole !== ALL_CONSOLES) {
            url.searchParams.set("console", activeConsole);
        } else {
            url.searchParams.delete("console");
        }

        if (activeDate) {
            url.searchParams.set("date", activeDate);
        } else {
            url.searchParams.delete("date");
        }

        history.replaceState(null, "", url.toString());
    }

    function updateSearchTitle() {
        if (currentQuery) {
            searchTitle.textContent = 'Hasil: "' + currentQuery + '"';
        } else if (hasActiveFilters()) {
            searchTitle.textContent = "Filter Game";
        } else {
            searchTitle.textContent = "Cari Game";
        }
    }

    function renderResults() {
        const total = searchGames.length;
        const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

        if (currentPage > totalPages) {
            currentPage = totalPages;
        }

        const start = (currentPage - 1) * PAGE_SIZE;
        const pageGames = searchGames.slice(start, start + PAGE_SIZE);

        resultInfo.textContent = total + " game ditemukan";

        pageInfo.textContent = total
            ? "Menampilkan " + (start + 1) + "–" +
              Math.min(start + PAGE_SIZE, total) + " dari " + total
            : "";

        pageNumber.textContent = currentPage + " / " + totalPages;
        prevPage.disabled = currentPage <= 1;
        nextPage.disabled = currentPage >= totalPages;
        pagination.hidden = total <= PAGE_SIZE;

        grid.innerHTML = "";

        if (!pageGames.length) {
            const emptyMessage = hasActiveFilters()
                ? "Tidak ada game yang cocok dengan pencarian dan filter ini. klik tombol 'Request Game' untuk membuka Request form"
                : "Tidak ada game yang cocok dengan pencarian ini. klik tombol 'Request Game' untuk membuka Request form";
            showMessage(emptyMessage);
            resultInfo.textContent = "0 game ditemukan";
            return;
        }

        pageGames.forEach(function (game) {
            const title = game.title || "Game tanpa judul";
            const consoleName = game.console || "Lainnya";
            const color = catalog.colorFor(consoleName);
            const detailUrl =
                "game.html?slug=" +
                encodeURIComponent(game.slug || game.id);

            const card = document.createElement("div");
            card.className = "card";

            card.innerHTML = `
                <div class="card-strip" style="background:${color}"></div>
                <div class="card-body">
                    <span class="tag" style="background:${color}">
                        ${catalog.escapeHtml(consoleName)}
                    </span>
                    <h3>${catalog.escapeHtml(title)}</h3>
                    <div class="meta">
                        <span>${catalog.escapeHtml(game.size || "-")}</span>
                        <span>siap main</span>
                    </div>
                    <div class="card-actions">
                        <a class="btn primary"
                           href="${detailUrl}">DETAIL GAME</a>
                    </div>
                </div>
            `;

            grid.appendChild(card);
        });
    }

    function finalizeResults() {
        const filtered = applyActiveFilters(baseGames);

        filtered.sort(function (a, b) {
            return String(a.title || "").localeCompare(
                String(b.title || ""),
                "id",
                { sensitivity: "base" }
            );
        });

        searchGames = filtered;
        currentPage = 1;
        updateSearchTitle();
        renderResults();
    }

    function showIdleState() {
        ++searchRequestId;
        isSearching = false;
        baseMode = "idle";
        baseGames = [];
        searchGames = [];
        currentPage = 1;
        updateSearchTitle();
        resultInfo.textContent = "Masukkan kata pencarian.";
        showMessage("Masukkan judul game untuk mulai mencari.");
    }

    async function searchByDocumentId(query) {
        try {
            const snap = await gamesRef.doc(query.trim()).get();
            return snap.exists ? [{ id: snap.id, ...snap.data() }] : [];
        } catch (error) {
            console.warn("Pencarian ID gagal:", error);
            return [];
        }
    }

    async function searchBySlug(query) {
        try {
            const snap = await gamesRef.where("slug", "==", query.trim()).limit(1).get();
            return snap.empty ? [] : [{ id: snap.docs[0].id, ...snap.docs[0].data() }];
        } catch (error) {
            console.warn("Pencarian slug gagal:", error);
            return [];
        }
    }

    async function searchByWords(queryWords) {
        if (!queryWords.length) {
            return [];
        }

        const candidateWord = queryWords.reduce(function (longest, word) {
            return word.length > longest.length ? word : longest;
        }, queryWords[0]);
        const field = candidateWord.length >= 2 ? "title_substrings" : "title_words";
        const fallbackField = field === "title_substrings" ? "title_words" : null;

        const primarySnapshot = await gamesRef
            .where(field, "array-contains", candidateWord)
            .limit(MAX_SEARCH_RESULTS)
            .get();
        let docs = primarySnapshot.docs;

        // Hanya cek indeks lama bila indeks substring belum menghasilkan kandidat.
        if (!docs.length && fallbackField) {
            const fallbackSnapshot = await gamesRef
                .where(fallbackField, "array-contains", candidateWord)
                .limit(MAX_SEARCH_RESULTS)
                .get();
            docs = fallbackSnapshot.docs;
        }

        return docs
            .map(doc => ({ id: doc.id, ...doc.data() }))
            .filter(game => matchesAllWords(game, queryWords));
    }

    function loadAllGames() {
        if (allGamesCache) return Promise.resolve(allGamesCache);
        if (allGamesRequest) return allGamesRequest;

        allGamesRequest = gamesRef.get()
            .then(snapshot => {
                const games = snapshot.docs.map(doc => ({
                    id: doc.id,
                    ...doc.data()
                }));
                allGamesCache = games;
                rememberConsoles(games);
                renderConsoleSelect();
                return games;
            })
            .finally(() => {
                allGamesRequest = null;
            });

        return allGamesRequest;
    }

    async function runFilterOnly() {
        const requestId = ++searchRequestId;
        isSearching = true;
        baseMode = "filter";
        baseGames = [];
        searchGames = [];
        currentPage = 1;

        updateSearchTitle();
        resultInfo.textContent = "Memuat game...";
        showMessage("Menghubungkan ke database...");

        try {
            const games = await loadAllGames();
            if (requestId !== searchRequestId) return;

            baseGames = games;
            finalizeResults();
        } catch (error) {
            if (requestId !== searchRequestId) return;

            console.error("Filter game error:", error);
            resultInfo.textContent = "Filter gagal.";
            showMessage(
                "Gagal memuat game. Periksa koneksi dan konfigurasi Firestore."
            );
        } finally {
            if (requestId === searchRequestId) isSearching = false;
        }
    }

    async function runSearch(query) {
        const requestId = ++searchRequestId;
        currentQuery = query.trim();
        input.value = currentQuery;
        currentPage = 1;

        if (!currentQuery) {
            if (hasActiveFilters()) {
                await runFilterOnly();
            } else {
                showIdleState();
            }
            return;
        }

        isSearching = true;
        baseMode = "searching";
        baseGames = [];
        searchGames = [];
        searchTitle.textContent = 'Hasil: "' + currentQuery + '"';
        resultInfo.textContent = "Mencari game...";
        showMessage("Menghubungkan ke database...");

        try {
            const queryWords = tokenize(currentQuery);
            const isDocumentId = /^[A-Za-z0-9_-]{20}$/.test(currentQuery);
            const isExplicitSlug = currentQuery.includes("-") &&
                /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(currentQuery);
            let rawResults = [];

            // Pencarian judul langsung memakai satu indeks; ID/slug hanya untuk format eksplisit.
            if (isDocumentId) {
                rawResults = await searchByDocumentId(currentQuery);
                if (requestId !== searchRequestId) return;
            } else if (isExplicitSlug) {
                rawResults = await searchBySlug(currentQuery.toLocaleLowerCase("id-ID"));
                if (requestId !== searchRequestId) return;
            }

            if (!rawResults.length) {
                rawResults = await searchByWords(queryWords);
            }
            if (requestId !== searchRequestId) return;

            rememberConsoles(rawResults);
            renderConsoleSelect();

            baseMode = "query";
            baseGames = rawResults;
            finalizeResults();
        } catch (error) {
            if (requestId !== searchRequestId) return;

            console.error("Search error:", error);
            baseMode = "error";
            resultInfo.textContent = "Pencarian gagal.";
            showMessage(
                "Gagal mencari game. Periksa koneksi dan konfigurasi Firestore."
            );
        } finally {
            if (requestId === searchRequestId) isSearching = false;
        }
    }

    function handleFilterChange() {
        updateUrlParams();

        if (currentQuery) {
            if (isSearching) return;

            if (baseMode === "query") {
                finalizeResults();
            } else if (baseMode === "error") {
                runSearch(currentQuery);
            }
            return;
        }

        if (hasActiveFilters()) {
            runFilterOnly();
        } else {
            showIdleState();
        }
    }

    form.addEventListener("submit", function (event) {
        event.preventDefault();

        currentQuery = input.value.trim();
        updateUrlParams();
        runSearch(currentQuery);
    });

    if (consoleSelect) {
        consoleSelect.addEventListener("change", function () {
            activeConsole = consoleSelect.value || ALL_CONSOLES;
            handleFilterChange();
        });
    }

    if (dateInput) {
        dateInput.addEventListener("change", function () {
            let nextDate = dateInput.value;
            if (nextDate && !state.dateRange(nextDate)) nextDate = "";

            if (nextDate === activeDate) {
                syncDateInput();
                return;
            }

            activeDate = nextDate;
            syncDateInput();
            handleFilterChange();
        });
    }

    prevPage.addEventListener("click", function () {
        if (currentPage > 1) {
            currentPage--;
            renderResults();
            window.scrollTo({ top: 0, behavior: "smooth" });
        }
    });

    nextPage.addEventListener("click", function () {
        const totalPages = Math.ceil(searchGames.length / PAGE_SIZE);

        if (currentPage < totalPages) {
            currentPage++;
            renderResults();
            window.scrollTo({ top: 0, behavior: "smooth" });
        }
    });

    // Membaca query dan filter awal dari URL, misalnya:
    // search.html?q=galaxy&console=Wii&date=2026-12-09
    const initialParams = new URLSearchParams(window.location.search);
    const initialQuery = (initialParams.get("q") || "").trim();
    const initialConsole = (initialParams.get("console") || "").trim();
    const initialDate = (initialParams.get("date") || "").trim();

    activeConsole = initialConsole
        ? catalog.canonicalConsoleName(initialConsole)
        : ALL_CONSOLES;
    if (activeConsole !== ALL_CONSOLES) {
        discoveredConsoles.add(activeConsole);
    }
    activeDate = initialDate && state.dateRange(initialDate) ? initialDate : "";

    renderConsoleSelect();
    syncDateInput();

    currentQuery = initialQuery;
    if (initialQuery) {
        input.value = initialQuery;
        runSearch(initialQuery);
    } else if (hasActiveFilters()) {
        runFilterOnly();
    } else {
        updateSearchTitle();
    }
})();
