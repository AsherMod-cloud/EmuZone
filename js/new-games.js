(function initializeNewGamesPage() {
  "use strict";

  const PAGE_SIZE = 15;
  const FALLBACK_CONSOLES = [
    "PS1", "PS2", "PS3", "PSP", "PS Vita", "NES", "SNES",
    "Game Boy", "Game Boy Color", "Game Boy Advance", "Nintendo DS",
    "Nintendo 3DS", "Nintendo 64", "GameCube", "Wii", "Wii U",
    "Nintendo Switch", "Master System", "Game Gear", "Mega Drive / Genesis",
    "Sega Saturn", "Dreamcast", "Arcade", "Neo Geo", "Gamehub", "Joiplay",
    "PC", "Android"
  ].map(name => ({ name, active: true }));
  const chipRow = document.getElementById("newGamesChipRow");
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

  if (!chipRow || !grid || !window.gamesRef || !state) return;

  let activeConsole = "all";
  let activeDate = "";
  let games = [];
  let lastVisibleDoc = null;
  let hasMore = false;
  let isLoading = false;
  let queryVersion = 0;

  function canonicalConsole(value) {
    return typeof canonicalConsoleName === "function"
      ? canonicalConsoleName(value)
      : String(value || "").trim();
  }

  function normalizeConsole(value) {
    return typeof normalizeConsoleName === "function"
      ? normalizeConsoleName(value)
      : String(value || "").trim().toLocaleLowerCase("id-ID");
  }

  function safeText(value) {
    return typeof escapeHtml === "function"
      ? escapeHtml(String(value ?? ""))
      : String(value ?? "").replace(/[&<>"']/g, character => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
        })[character]);
  }

  function queryFor(consoleName) {
    let query = gamesRef;
    if (consoleName !== "all") {
      query = query.where("console", "==", canonicalConsole(consoleName));
    }

    if (activeDate) {
      const range = state.dateRange(activeDate);
      const timestamp = window.firebase?.firestore?.Timestamp;
      if (!range || !timestamp || typeof timestamp.fromDate !== "function") {
        throw new Error("Filter tanggal tidak dapat disiapkan.");
      }
      query = query
        .where("createdAt", ">=", timestamp.fromDate(range.start))
        .where("createdAt", "<", timestamp.fromDate(range.end));
    }

    return query.orderBy("createdAt", "desc");
  }

  function updateSectionTitle() {
    let heading = activeConsole === "all"
      ? "Semua game terbaru"
      : `Game terbaru — ${activeConsole}`;
    if (activeDate) {
      const date = new Date(`${activeDate}T12:00:00+07:00`);
      const formattedDate = new Intl.DateTimeFormat("id-ID", {
        day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta"
      }).format(date);
      heading += ` — ${formattedDate}`;
    }
    sectionTitle.textContent = heading;
  }

  function formatDate(game) {
    const timestamp = game.createdAt;
    let date = null;
    if (timestamp && typeof timestamp.toDate === "function") date = timestamp.toDate();
    else if (timestamp && Number.isFinite(Number(timestamp.seconds))) {
      date = new Date(Number(timestamp.seconds) * 1000);
    }
    if (!date || Number.isNaN(date.getTime())) return "Tanggal tidak tersedia";
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function safeImageUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^(javascript|data|vbscript):/i.test(raw)) return "";
    if (/^https:\/\//i.test(raw) || raw.startsWith("/")) return raw;
    if (/^[a-z0-9_-]+\//i.test(raw)) return `/${raw}`;
    return "";
  }

  function colorForConsole(consoleName) {
    if (typeof colorFor === "function") return colorFor(consoleName);
    const palette = ["var(--red)", "var(--purple)", "var(--blue)", "var(--amber)", "var(--green)"];
    let hash = 0;
    for (const character of String(consoleName || "Lainnya")) {
      hash = (hash * 31 + character.charCodeAt(0)) % palette.length;
    }
    return palette[hash];
  }

  function renderCards() {
    grid.innerHTML = "";
    grid.setAttribute("aria-busy", String(isLoading));

    if (games.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = loadStatus.textContent
        ? "Katalog game belum dapat dimuat. Coba muat ulang halaman."
        : activeConsole === "all"
          ? "Belum ada game terbaru di katalog."
          : `Belum ada game terbaru untuk konsol ${activeConsole}.`;
      grid.appendChild(empty);
      countLabel.textContent = loadStatus.textContent ? "Katalog tidak tersedia" : "0 game";
      return;
    }

    const fragment = document.createDocumentFragment();
    games.forEach(game => {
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
      tag.style.setProperty("--console-accent", colorForConsole(displayConsole));
      tag.textContent = displayConsole;

      const heading = document.createElement("h3");
      heading.className = "new-game-title";
      heading.textContent = game.title || "Game tanpa judul";

      const meta = document.createElement("div");
      meta.className = "new-game-meta";
      const date = document.createElement("time");
      date.textContent = formatDate(game);
      if (game.createdAt && typeof game.createdAt.toDate === "function") {
        date.dateTime = game.createdAt.toDate().toISOString();
      }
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

    countLabel.textContent = `${games.length} game${hasMore ? "+" : ""}`;
  }

  function updateLoadMore() {
    loadMoreWrap.hidden = !hasMore && !isLoading;
    loadMoreButton.disabled = isLoading;
    loadMoreLabel.textContent = isLoading ? "Memuat…" : (loadStatus.textContent ? "↻ Coba lagi" : "↓ Load More");
  }

  function renderChips() {
    chipRow.innerHTML = "";
    const addChip = (label, value) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `chip${activeConsole === value ? " active" : ""}`;
      button.textContent = label;
      button.setAttribute("aria-pressed", String(activeConsole === value));
        button.addEventListener("click", () => {
          if (activeConsole === value || isLoading) return;
          activeConsole = value;
          updateSectionTitle();
          renderChips();
          loadInitialPage();
      });
      chipRow.appendChild(button);
    };

    addChip("SEMUA", "all");
    const registered = new Set();
    const consoles = typeof CONSOLE_LIST !== "undefined" && Array.isArray(CONSOLE_LIST)
      ? CONSOLE_LIST
      : FALLBACK_CONSOLES;
    consoles.filter(item => item.active).forEach(item => {
      registered.add(normalizeConsole(item.name));
      addChip(item.name.toUpperCase(), item.name);
    });

    [...new Set(games.map(game => canonicalConsole(game.console)).filter(Boolean))]
      .filter(name => !registered.has(normalizeConsole(name)))
      .sort((left, right) => left.localeCompare(right, "id"))
      .forEach(name => addChip(name.toUpperCase(), name));
  }

  async function loadInitialPage() {
    const version = ++queryVersion;
    const consoleName = activeConsole;
    isLoading = true;
    hasMore = false;
    games = [];
    lastVisibleDoc = null;
    loadStatus.textContent = "";
    renderCards();
    updateLoadMore();

    try {
      const snapshot = await queryFor(consoleName).limit(PAGE_SIZE + 1).get();
      if (version !== queryVersion) return;

      const visibleDocs = snapshot.docs.slice(0, PAGE_SIZE);
      games = visibleDocs.map(doc => ({ id: doc.id, ...doc.data() }));
      lastVisibleDoc = visibleDocs[visibleDocs.length - 1] || null;
      hasMore = snapshot.docs.length > PAGE_SIZE;
      renderChips();
    } catch (error) {
      if (version !== queryVersion) return;
      console.error("Gagal memuat game terbaru:", error);
      loadStatus.textContent = "Gagal memuat katalog. Periksa koneksi lalu coba lagi.";
      const errorCard = document.createElement("div");
      errorCard.className = "empty";
      errorCard.textContent = "Katalog game belum dapat dimuat. Coba beberapa saat lagi.";
      grid.replaceChildren(errorCard);
    } finally {
      if (version === queryVersion) {
        isLoading = false;
        grid.setAttribute("aria-busy", "false");
        renderCards();
        updateLoadMore();
      }
    }
  }

  async function loadMore() {
    if (isLoading || !hasMore || !lastVisibleDoc) return;
    const version = queryVersion;
    const consoleName = activeConsole;
    isLoading = true;
    loadStatus.textContent = "";
    updateLoadMore();
    renderCards();

    try {
      const snapshot = await queryFor(consoleName)
        .startAfter(lastVisibleDoc)
        .limit(PAGE_SIZE + 1)
        .get();
      if (version !== queryVersion) return;

      const visibleDocs = snapshot.docs.slice(0, PAGE_SIZE);
      games = games.concat(visibleDocs.map(doc => ({ id: doc.id, ...doc.data() })));
      lastVisibleDoc = visibleDocs[visibleDocs.length - 1] || lastVisibleDoc;
      hasMore = snapshot.docs.length > PAGE_SIZE;
    } catch (error) {
      if (version === queryVersion) {
        console.error("Gagal memuat halaman berikutnya:", error);
        loadStatus.textContent = "Gagal memuat game berikutnya. Tekan tombol untuk mencoba lagi.";
      }
    } finally {
      if (version === queryVersion) {
        isLoading = false;
        renderCards();
        updateLoadMore();
      }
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

  function setDateFilter(dateKey) {
    const nextDate = String(dateKey || "");
    if (nextDate === activeDate) {
      syncDateFilterUI();
      return;
    }

    activeDate = nextDate;
    syncDateFilterUI();
    updateSectionTitle();
    loadInitialPage();
  }

  if (dateInput) {
    dateInput.addEventListener("change", () => setDateFilter(dateInput.value));
  }
  if (todayButton) {
    todayButton.addEventListener("click", () => setDateFilter(state.jakartaDateKey()));
  }
  if (clearDateButton) {
    clearDateButton.addEventListener("click", () => setDateFilter(""));
  }

  loadMoreButton.addEventListener("click", loadMore);
  syncDateFilterUI();
  updateSectionTitle();
  renderChips();
  loadInitialPage();
})();
