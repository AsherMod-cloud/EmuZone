(function initializeNewGamesPage() {
  "use strict";

  const PAGE_SIZE = 15;
  const ALL_CONSOLES = "all";
  const SORT_NEWEST = "newest";
  const SORT_OLDEST = "oldest";
  const catalog = window.EmuZoneCatalog;
  const consoleSelect = document.getElementById("newGamesConsole");
  const sortSelect = document.getElementById("newGamesSort");
  const grid = document.getElementById("newGamesGrid");
  const countLabel = document.getElementById("newGamesCount");
  const sectionTitle = document.getElementById("newGamesSectionTitle");
  const loadMoreWrap = document.getElementById("newGamesLoadMoreWrap");
  const loadMoreButton = document.getElementById("newGamesLoadMore");
  const loadMoreLabel = document.getElementById("newGamesLoadMoreLabel");
  const loadStatus = document.getElementById("newGamesLoadStatus");
  const dateInput = document.getElementById("newGamesDate");
  const dateInputWrap = dateInput?.closest(".new-games-date-input");
  const todayButton = document.getElementById("newGamesToday");
  const clearDateButton = document.getElementById("newGamesClearDate");
  const state = window.EmuZoneNewGamesState;

  if (!catalog || !consoleSelect || !sortSelect || !grid || !window.gamesRef || !state) return;

  let activeConsole = ALL_CONSOLES;
  let activeSort = SORT_NEWEST;
  let activeDate = "";
  let allGames = [];
  let hasLoaded = false;
  let loadError = "";
  let isLoading = false;
  let visibleCount = PAGE_SIZE;
  const discoveredConsoles = new Set();

  function canonicalConsole(value) {
    return catalog.canonicalConsoleName(value);
  }

  function safeImageUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^(javascript|data|vbscript):/i.test(raw)) return "";
    if (/^https:\/\//i.test(raw) || raw.startsWith("/")) return raw;
    if (/^[a-z0-9_-]+\//i.test(raw)) return `/${raw}`;
    return "";
  }

  function formatLongDate(dateKey) {
    const date = new Date(`${dateKey}T12:00:00+07:00`);
    if (Number.isNaN(date.getTime())) return dateKey;
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function formatDate(game) {
    const date = catalog.toDate(game?.createdAt);
    if (!date) return "Tanggal tidak tersedia";
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function rememberConsoles(games) {
    games.forEach(game => {
      const name = canonicalConsole(game?.console);
      if (name) discoveredConsoles.add(name);
    });
  }

  function renderConsoleSelect() {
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

  function getActiveDateRange() {
    if (!activeDate) return null;
    return state.dateRange(activeDate);
  }

  function getFilteredGames() {
    let list = catalog.filterGamesByConsole(allGames, activeConsole);
    const range = getActiveDateRange();
    if (range) list = catalog.filterGamesByDateRange(list, range);
    return catalog.sortGamesByCreatedAt(
      list,
      activeSort === SORT_OLDEST ? "asc" : "desc"
    );
  }

  function updateSectionTitle() {
    const sortLabel = activeSort === SORT_OLDEST ? "terlama" : "terbaru";
    let heading = activeConsole === ALL_CONSOLES
      ? `Semua game ${sortLabel}`
      : `Game ${sortLabel} — ${activeConsole}`;
    if (activeDate) heading += ` — ${formatLongDate(activeDate)}`;
    sectionTitle.textContent = heading;
  }

  function appendEmptyState(message) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = message;
    grid.appendChild(empty);
  }

  function renderCards() {
    grid.innerHTML = "";
    grid.setAttribute("aria-busy", String(isLoading));

    if (isLoading && !hasLoaded) {
      countLabel.textContent = "Memuat katalog…";
      appendEmptyState("Memuat game terbaru…");
      loadMoreWrap.hidden = true;
      return;
    }

    if (loadError) {
      countLabel.textContent = "Katalog tidak tersedia";
      loadStatus.textContent = loadError;
      appendEmptyState("Katalog game belum dapat dimuat. Coba beberapa saat lagi.");
      loadMoreWrap.hidden = false;
      loadMoreButton.disabled = isLoading;
      loadMoreLabel.textContent = isLoading ? "Memuat…" : "↻ Coba lagi";
      return;
    }

    const filtered = getFilteredGames();

    if (filtered.length === 0) {
      let message;
      if (activeConsole !== ALL_CONSOLES && activeDate) {
        message = `Belum ada game untuk konsol ${activeConsole} pada ${formatLongDate(activeDate)}.`;
      } else if (activeConsole !== ALL_CONSOLES) {
        message = `Belum ada game terbaru untuk konsol ${activeConsole}.`;
      } else if (activeDate) {
        message = `Belum ada game yang ditambahkan pada ${formatLongDate(activeDate)}.`;
      } else {
        message = "Belum ada game terbaru di katalog.";
      }
      countLabel.textContent = "0 game";
      loadStatus.textContent = "";
      appendEmptyState(message);
      loadMoreWrap.hidden = true;
      return;
    }

    const visibleGames = filtered.slice(0, visibleCount);
    const fragment = document.createDocumentFragment();

    visibleGames.forEach(game => {
      const card = document.createElement("article");
      card.className = "new-game-card";

      const imageUrl = safeImageUrl(game.cover || game.banner);
      if (imageUrl) {
        const image = document.createElement("img");
        image.className = "new-game-cover";
        image.src = imageUrl;
        image.alt = game.title ? `Cover ${game.title}` : "Cover game";
        image.loading = "lazy";
        image.decoding = "async";
        image.onerror = () => {
          const placeholder = document.createElement("div");
          placeholder.className = "new-game-cover new-game-cover-placeholder";
          placeholder.setAttribute("aria-hidden", "true");
          placeholder.textContent = "🎮";
          image.replaceWith(placeholder);
        };
        card.appendChild(image);
      } else {
        const placeholder = document.createElement("div");
        placeholder.className = "new-game-cover new-game-cover-placeholder";
        placeholder.setAttribute("aria-hidden", "true");
        placeholder.textContent = "🎮";
        card.appendChild(placeholder);
      }

      const body = document.createElement("div");
      body.className = "new-game-card-body";
      const displayConsole = canonicalConsole(game.console) || "Lainnya";
      const tag = document.createElement("span");
      tag.className = "new-game-console";
      tag.style.setProperty("--console-accent", catalog.colorFor(displayConsole));
      tag.textContent = displayConsole;

      const heading = document.createElement("h3");
      heading.className = "new-game-title";
      heading.textContent = game.title || "Game tanpa judul";

      const meta = document.createElement("div");
      meta.className = "new-game-meta";
      const date = document.createElement("time");
      date.textContent = formatDate(game);
      const createdDate = catalog.toDate(game.createdAt);
      if (createdDate) date.dateTime = createdDate.toISOString();
      const size = document.createElement("span");
      size.textContent = game.size || "Ukuran tidak tersedia";
      meta.append(date, size);

      const link = document.createElement("a");
      link.className = "new-game-detail";
      link.textContent = "LIHAT DETAIL GAME";
      link.href = `/game?slug=${encodeURIComponent(game.slug || game.id)}`;
      link.setAttribute("aria-label", `Lihat detail ${game.title || "game"}`);

      body.append(tag, heading, meta, link);
      card.appendChild(body);
      fragment.appendChild(card);
    });

    grid.appendChild(fragment);

    const remaining = filtered.length - visibleGames.length;
    countLabel.textContent = remaining > 0
      ? `${visibleGames.length} dari ${filtered.length} game`
      : `${filtered.length} game`;

    loadStatus.textContent = "";
    loadMoreWrap.hidden = remaining <= 0;
    loadMoreButton.disabled = isLoading;
    loadMoreLabel.textContent = isLoading ? "Memuat…" : "↓ Load More";
  }

  async function loadInitialData() {
    isLoading = true;
    loadError = "";
    allGames = [];
    hasLoaded = false;
    visibleCount = PAGE_SIZE;
    renderConsoleSelect();
    updateSectionTitle();
    renderCards();

    try {
      const snapshot = await gamesRef.orderBy("createdAt", "desc").get();
      const games = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));

      rememberConsoles(games);
      allGames = games;
      hasLoaded = true;
    } catch (error) {
      console.error("Gagal memuat game terbaru:", error);
      loadError = "Gagal memuat katalog. Periksa koneksi lalu coba lagi.";
    } finally {
      isLoading = false;
      renderConsoleSelect();
      renderCards();
    }
  }

  function syncDateFilterUI() {
    if (dateInput) dateInput.value = activeDate;
    dateInputWrap?.classList.toggle("has-value", Boolean(activeDate));

    const isToday = Boolean(activeDate) && activeDate === state.jakartaDateKey();
    if (todayButton) {
      todayButton.classList.toggle("is-active", isToday);
      todayButton.setAttribute("aria-pressed", String(isToday));
    }
    if (clearDateButton) {
      const isClear = !activeDate;
      clearDateButton.classList.toggle("is-active", isClear);
      clearDateButton.setAttribute("aria-pressed", String(isClear));
    }
  }

  function applyFilterChange() {
    visibleCount = PAGE_SIZE;
    updateSectionTitle();
    renderCards();
  }

  function setDateFilter(dateKey) {
    let nextDate = String(dateKey || "");
    if (nextDate && !state.dateRange(nextDate)) nextDate = "";

    if (nextDate === activeDate) {
      syncDateFilterUI();
      return;
    }

    activeDate = nextDate;
    syncDateFilterUI();
    applyFilterChange();
  }

  consoleSelect.addEventListener("change", () => {
    activeConsole = consoleSelect.value || ALL_CONSOLES;
    applyFilterChange();
  });

  sortSelect.addEventListener("change", () => {
    activeSort = sortSelect.value === SORT_OLDEST ? SORT_OLDEST : SORT_NEWEST;
    sortSelect.value = activeSort;
    applyFilterChange();
  });

  if (dateInput) {
    dateInput.addEventListener("change", () => setDateFilter(dateInput.value));
  }
  if (todayButton) {
    todayButton.addEventListener("click", () => setDateFilter(state.jakartaDateKey()));
  }
  if (clearDateButton) {
    clearDateButton.addEventListener("click", () => setDateFilter(""));
  }

  loadMoreButton.addEventListener("click", () => {
    if (isLoading) return;
    if (loadError) {
      loadInitialData();
      return;
    }
    visibleCount += PAGE_SIZE;
    renderCards();
  });

  sortSelect.value = activeSort;
  syncDateFilterUI();
  loadInitialData();
})();
