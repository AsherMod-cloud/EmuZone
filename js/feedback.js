(() => {
  const endpoint = "/api/feedback";
  const TURNSTILE_SITE_KEY = "0x4AAAAAAFkLR-8PGY2yoXnn";
  const TURNSTILE_ACTION = "feedback";
  const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  const TURNSTILE_LOAD_TIMEOUT_MS = 12000;
  const REQUEST_TIMEOUT_MS = 20000;

  const SUPPORTED_PLATFORMS = [
    "PS1", "PS2", "PS3", "PSP", "PS Vita",
    "NES", "SNES", "Game Boy", "Game Boy Color", "Game Boy Advance",
    "Nintendo DS", "Nintendo 3DS", "Nintendo 64", "GameCube", "Wii", "Wii U", "Nintendo Switch",
    "Master System", "Game Gear", "Mega Drive / Genesis", "Sega Saturn", "Dreamcast",
    "Arcade", "Neo Geo",
    "Gamehub", "Joiplay", "PC", "Android"
  ];

  let activeType = "request";
  let activeContext = {};
  let turnstileScriptPromise = null;
  let widgetId = null;
  let turnstileToken = "";
  let widgetState = "idle"; // idle | loading | ready | verified | error
  let widgetGeneration = 0;
  let currentIdempotencyKey = null;
  let submitting = false;
  let submitted = false;

  const decode = value => {
    try { return decodeURIComponent(value || ""); } catch { return value || ""; }
  };

  function createIdempotencyKey() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === "function") {
        return window.crypto.randomUUID();
      }
    } catch {
      // fallback di bawah
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return "fb-" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function ensureModal() {
    if (document.getElementById("feedbackOverlay")) return;

    const overlay = document.createElement("div");
    overlay.className = "feedback-overlay";
    overlay.id = "feedbackOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "feedbackTitle");
    overlay.innerHTML = `
      <div class="feedback-card">
        <button class="feedback-close" id="feedbackClose" type="button" aria-label="Tutup">&times;</button>
        <h2 id="feedbackTitle">Request Game</h2>

        <div class="feedback-description request-only" data-guide="request">
          <p class="feedback-lead">Ajukan penambahan game yang dapat dimainkan melalui emulator pada platform yang didukung EmuZone.</p>
          <ul class="feedback-list">
            <li>Hanya untuk permintaan penambahan game emulator.</li>
            <li>Bukan untuk mod APK/game mod, cheat, hack, exploit, private server, unlimited currency/diamond/item, unlock skin/karakter/fitur berbayar, atau permintaan di luar cakupan EmuZone.</li>
          </ul>
          <p class="feedback-note">Request yang tidak sesuai ketentuan dapat ditolak atau diabaikan tanpa diproses.</p>
        </div>

        <div class="feedback-description report-only" data-guide="report" hidden>
          <p class="feedback-lead">Laporkan masalah pada game atau konten yang tersedia di EmuZone.</p>
          <p class="feedback-sublabel">Contoh laporan:</p>
          <ul class="feedback-list">
            <li>Link download rusak atau tidak dapat diakses.</li>
            <li>File game bermasalah atau corrupt.</li>
            <li>Informasi atau cover/gambar game salah.</li>
            <li>Masalah lain yang berkaitan langsung dengan konten EmuZone.</li>
          </ul>
          <p class="feedback-note">Report tidak digunakan untuk meminta game baru, meminta modifikasi game, atau mengajukan pertanyaan umum.</p>
        </div>

        <form class="feedback-form" id="feedbackForm" novalidate>
          <label class="feedback-field request-only" for="feedbackTitleInput">Nama game <span class="feedback-required">*</span>
            <input id="feedbackTitleInput" name="title" type="text" maxlength="160" placeholder="Contoh: Persona 5" autocomplete="off">
          </label>
          <label class="feedback-field request-only" for="feedbackPlatform">Platform / console <span class="feedback-required">*</span>
            <select id="feedbackPlatform" name="platform">
              <option value="" selected disabled>Pilih platform</option>
              ${SUPPORTED_PLATFORMS.map(platform => `<option value="${platform}">${platform}</option>`).join("")}
            </select>
          </label>
          <div class="feedback-field report-only" hidden>
            <label for="feedbackGameTitle">Game yang dilaporkan</label>
            <input id="feedbackGameTitle" type="text" readonly>
          </div>
          <label class="feedback-field report-only" for="feedbackCategory" hidden>Jenis masalah <span class="feedback-required">*</span>
            <select id="feedbackCategory" name="category">
              <option value="" selected disabled>Pilih jenis masalah</option>
              <option value="broken_link">Link rusak atau tidak dapat diakses</option>
              <option value="not_playable">Tidak bisa dimainkan / file corrupt</option>
              <option value="wrong_info">Informasi atau cover salah</option>
              <option value="other">Lainnya</option>
            </select>
          </label>
          <label class="feedback-field" for="feedbackName">Nama <span class="feedback-optional">(opsional)</span>
            <input id="feedbackName" name="name" type="text" maxlength="80" placeholder="Nama atau username" autocomplete="off">
          </label>
          <label class="feedback-field" for="feedbackMessage">
            <span><span id="feedbackMessageLabel">Pesan tambahan</span> <span id="feedbackMessageOptional" class="feedback-optional">(opsional)</span><span id="feedbackMessageRequired" class="feedback-required" hidden>*</span></span>
            <textarea id="feedbackMessage" name="message" maxlength="2000" placeholder="Tulis detailnya di sini..."></textarea>
          </label>

          <div class="feedback-turnstile-wrap">
            <div id="feedbackTurnstile" class="feedback-turnstile" aria-label="Verifikasi keamanan Cloudflare Turnstile"></div>
            <p class="feedback-turnstile-status" id="feedbackTurnstileStatus" role="status" aria-live="polite"></p>
            <button class="feedback-turnstile-retry" id="feedbackTurnstileRetry" type="button" hidden>Muat ulang verifikasi</button>
          </div>

          <p class="feedback-status" id="feedbackStatus" role="status" aria-live="polite"></p>
          <button class="feedback-submit" id="feedbackSubmit" type="submit">Kirim Request</button>
        </form>
      </div>`;
    document.body.appendChild(overlay);

    document.getElementById("feedbackClose").addEventListener("click", closeModal);
    overlay.addEventListener("click", event => { if (event.target === overlay) closeModal(); });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && overlay.classList.contains("is-open")) closeModal();
    });
    document.getElementById("feedbackForm").addEventListener("submit", submitFeedback);
    document.getElementById("feedbackTurnstileRetry").addEventListener("click", () => mountTurnstile());
  }

  function setGuideVisibility(isReport) {
    const overlay = document.getElementById("feedbackOverlay");
    overlay.querySelectorAll(".request-only").forEach(node => { node.hidden = isReport; });
    overlay.querySelectorAll(".report-only").forEach(node => { node.hidden = !isReport; });
  }

  function setStatus(message, type = "") {
    const status = document.getElementById("feedbackStatus");
    if (!status) return;
    status.className = "feedback-status" + (type ? " " + type : "");
    status.textContent = message || "";
  }

  function setTurnstileStatus(message, state = "") {
    const status = document.getElementById("feedbackTurnstileStatus");
    const retry = document.getElementById("feedbackTurnstileRetry");
    if (!status) return;
    status.textContent = message || "";
    status.className = "feedback-turnstile-status" + (state ? " " + state : "");
    if (retry) retry.hidden = state !== "error";
  }

  function setSubmitBusy(busy, done = false) {
    const submit = document.getElementById("feedbackSubmit");
    if (!submit) return;
    const defaultLabel = activeType === "report" ? "Kirim Report" : "Kirim Request";
    submit.disabled = busy || done;
    submit.textContent = busy ? "Mengirim..." : done ? "Terkirim" : defaultLabel;
    submit.setAttribute("aria-busy", String(busy));
  }

  function setMode(type, context = {}) {
    activeType = type === "report" ? "report" : "request";
    activeContext = context;
    const isReport = activeType === "report";

    const title = document.getElementById("feedbackTitle");
    const form = document.getElementById("feedbackForm");
    const titleInput = document.getElementById("feedbackTitleInput");
    const platformInput = document.getElementById("feedbackPlatform");
    const categoryInput = document.getElementById("feedbackCategory");
    const messageInput = document.getElementById("feedbackMessage");
    const messageLabel = document.getElementById("feedbackMessageLabel");
    const messageOptional = document.getElementById("feedbackMessageOptional");
    const messageRequired = document.getElementById("feedbackMessageRequired");

    setGuideVisibility(isReport);

    titleInput.required = !isReport;
    platformInput.required = !isReport;
    categoryInput.required = isReport;
    messageInput.required = isReport;

    messageLabel.textContent = isReport ? "Deskripsi tambahan" : "Pesan tambahan";
    messageOptional.hidden = isReport;
    messageRequired.hidden = !isReport;
    messageInput.placeholder = isReport
      ? "Jelaskan masalah yang ditemukan..."
      : "Tulis catatan tambahan jika ada...";

    title.textContent = isReport ? "Report Masalah" : "Request Game";
    form.reset();
    form.removeAttribute("aria-busy");

    if (isReport) {
      document.getElementById("feedbackGameTitle").value = context.title || "";
    } else {
      titleInput.value = context.title || "";
    }

    currentIdempotencyKey = createIdempotencyKey();
    setStatus("");
    setSubmitBusy(false);
    submitted = false;
  }

  function teardownTurnstile() {
    widgetGeneration++;
    turnstileToken = "";
    widgetState = "idle";
    const container = document.getElementById("feedbackTurnstile");
    if (container && window.turnstile && widgetId !== null) {
      try { window.turnstile.remove(widgetId); } catch { /* abaikan */ }
    }
    widgetId = null;
    if (container) container.innerHTML = "";
    setTurnstileStatus("");
  }

  function loadTurnstileScript() {
    if (window.turnstile && typeof window.turnstile.render === "function") {
      return Promise.resolve(window.turnstile);
    }
    if (turnstileScriptPromise) return turnstileScriptPromise;

    turnstileScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.setAttribute("data-emuzone-turnstile", "true");

      let settled = false;
      const finish = success => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (success && window.turnstile && typeof window.turnstile.render === "function") {
          resolve(window.turnstile);
        } else {
          script.remove();
          reject(new Error("turnstile_load_failed"));
        }
      };
      const timer = setTimeout(() => finish(false), TURNSTILE_LOAD_TIMEOUT_MS);
      script.onload = () => finish(true);
      script.onerror = () => finish(false);
      document.head.appendChild(script);
    }).catch(error => {
      turnstileScriptPromise = null;
      throw error;
    });

    return turnstileScriptPromise;
  }

  function mountTurnstile() {
    const overlay = document.getElementById("feedbackOverlay");
    const container = document.getElementById("feedbackTurnstile");
    if (!overlay || !container) return;

    const generation = ++widgetGeneration;
    turnstileToken = "";
    widgetState = "loading";

    if (window.turnstile && widgetId !== null) {
      try { window.turnstile.remove(widgetId); } catch { /* abaikan */ }
    }
    widgetId = null;
    container.innerHTML = "";
    setTurnstileStatus("Memuat verifikasi keamanan...", "loading");

    loadTurnstileScript()
      .then(turnstile => {
        if (generation !== widgetGeneration || !overlay.classList.contains("is-open")) return;
        try {
          widgetId = turnstile.render(container, {
            sitekey: TURNSTILE_SITE_KEY,
            action: TURNSTILE_ACTION,
            theme: "dark",
            language: "id",
            size: "flexible",
            callback: token => {
              if (generation !== widgetGeneration) return;
              if (typeof token === "string" && token.trim()) {
                turnstileToken = token;
                widgetState = "verified";
                setTurnstileStatus("Verifikasi keamanan selesai.", "success");
              } else {
                turnstileToken = "";
                widgetState = "error";
                setTurnstileStatus("Verifikasi keamanan gagal. Silakan coba lagi.", "error");
              }
            },
            "expired-callback": () => {
              if (generation !== widgetGeneration) return;
              turnstileToken = "";
              widgetState = "loading";
              setTurnstileStatus("Verifikasi kedaluwarsa. Memuat ulang verifikasi...", "loading");
              setTimeout(() => {
                if (generation === widgetGeneration && overlay.classList.contains("is-open")) {
                  mountTurnstile();
                }
              }, 250);
            },
            "timeout-callback": () => {
              if (generation !== widgetGeneration) return;
              turnstileToken = "";
              widgetState = "error";
              setTurnstileStatus("Verifikasi keamanan terlalu lama. Coba muat ulang verifikasi.", "error");
            },
            "error-callback": () => {
              if (generation !== widgetGeneration) return;
              turnstileToken = "";
              widgetState = "error";
              setTurnstileStatus("Verifikasi keamanan gagal dimuat. Periksa koneksi lalu coba lagi.", "error");
            },
            "unsupported-callback": () => {
              if (generation !== widgetGeneration) return;
              turnstileToken = "";
              widgetState = "error";
              setTurnstileStatus("Browser ini belum mendukung verifikasi keamanan.", "error");
            }
          });
          if (!turnstileToken) {
            widgetState = "ready";
            setTurnstileStatus("Selesaikan verifikasi keamanan di atas.", "ready");
          }
        } catch {
          widgetState = "error";
          setTurnstileStatus("Verifikasi keamanan gagal dimuat. Muat ulang verifikasi untuk mencoba lagi.", "error");
        }
      })
      .catch(() => {
        if (generation !== widgetGeneration) return;
        turnstileToken = "";
        widgetState = "error";
        setTurnstileStatus("Verifikasi keamanan gagal dimuat. Periksa koneksi lalu coba lagi.", "error");
      });
  }

  function openModal(type, context = {}) {
    ensureModal();
    const overlay = document.getElementById("feedbackOverlay");
    submitted = false;
    submitting = false;
    setMode(type, context);
    overlay.classList.add("is-open");
    document.body.classList.add("modal-open");
    mountTurnstile();
    const focusTarget = activeType === "report"
      ? document.getElementById("feedbackCategory")
      : document.getElementById("feedbackTitleInput");
    setTimeout(() => focusTarget?.focus(), 30);
  }

  function closeModal() {
    const overlay = document.getElementById("feedbackOverlay");
    if (!overlay || submitting) return;
    overlay.classList.remove("is-open");
    document.body.classList.remove("modal-open");
    teardownTurnstile();
    submitted = false;
    setSubmitBusy(false);
  }

  function showFormError(message) {
    setStatus(message, "error");
  }

  function buildPayload(form) {
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const message = String(data.get("message") || "").trim();

    if (activeType === "request") {
      const title = String(data.get("title") || "").trim();
      const platform = String(data.get("platform") || "").trim();
      if (!title) throw new Error("Nama game wajib diisi.");
      if (title.length > 160) throw new Error("Nama game maksimal 160 karakter.");
      if (!platform) throw new Error("Platform wajib dipilih.");
      if (name.length > 80) throw new Error("Nama pengirim maksimal 80 karakter.");
      if (message.length > 2000) throw new Error("Pesan tambahan maksimal 2000 karakter.");
      return {
        type: "request",
        title,
        platform,
        name,
        message
      };
    }

    const gameTitle = String(activeContext.title || "").trim();
    const category = String(data.get("category") || "").trim();
    if (!gameTitle) throw new Error("Nama game yang dilaporkan wajib diisi.");
    if (!category) throw new Error("Jenis masalah wajib dipilih.");
    if (!message) throw new Error("Deskripsi tambahan wajib diisi.");
    if (name.length > 80) throw new Error("Nama pengirim maksimal 80 karakter.");
    if (message.length > 2000) throw new Error("Deskripsi tambahan maksimal 2000 karakter.");
    return {
      type: "report",
      name,
      message,
      category,
      gameTitle,
      gameSlug: activeContext.slug || "",
      gameConsole: activeContext.console || ""
    };
  }

  const SAFE_SERVER_ERRORS = new Set([
    "Terjadi kesalahan server. Coba lagi beberapa saat lagi.",
    "Layanan verifikasi keamanan sedang tidak tersedia. Coba lagi nanti.",
    "Verifikasi keamanan gagal diproses. Coba lagi.",
    "Verifikasi keamanan tidak dapat diproses. Coba lagi.",
    "Verifikasi keamanan terlalu lama. Coba lagi."
  ]);

  function createRequestError(status, serverMessage) {
    const error = new Error("request_failed");
    error.status = status;
    error.serverMessage = typeof serverMessage === "string" ? serverMessage.trim().slice(0, 200) : "";
    return error;
  }

  function humanizeSubmitError(error) {
    if (!error) return "Terjadi kesalahan. Coba lagi.";
    if (error.name === "AbortError") {
      return "Permintaan terlalu lama diproses. Periksa koneksi lalu coba lagi.";
    }
    if (typeof error.status !== "number") {
      return "Koneksi internet bermasalah. Periksa jaringanmu lalu coba lagi.";
    }
    const status = error.status;
    const serverMessage = error.serverMessage;
    if (status === 400 || status === 413 || status === 422) {
      return serverMessage || "Periksa kembali data yang dikirim.";
    }
    if (status === 403) {
      return "Verifikasi keamanan gagal atau sudah kedaluwarsa. Silakan verifikasi ulang.";
    }
    if (status === 409) {
      return serverMessage || "Permintaan ini sudah diproses.";
    }
    if (status === 429) {
      return serverMessage || "Terlalu banyak pengiriman. Coba lagi beberapa menit lagi.";
    }
    if (status >= 500) {
      if (serverMessage && SAFE_SERVER_ERRORS.has(serverMessage)) return serverMessage;
      return "Server sedang bermasalah. Coba lagi beberapa saat lagi.";
    }
    return serverMessage || "Terjadi kesalahan. Coba lagi.";
  }

  async function submitFeedback(event) {
    event.preventDefault();
    if (submitting || submitted) return;

    const form = event.currentTarget;
    let payload;
    try {
      payload = buildPayload(form);
    } catch (error) {
      showFormError(error.message || "Periksa kembali data yang dikirim.");
      return;
    }

    payload.idempotencyKey = currentIdempotencyKey || (currentIdempotencyKey = createIdempotencyKey());

    if (!turnstileToken) {
      if (widgetState === "loading" || widgetState === "idle" || widgetState === "ready") {
        showFormError("Selesaikan verifikasi keamanan terlebih dahulu.");
      } else {
        showFormError("Verifikasi keamanan belum tersedia. Muat ulang verifikasi lalu coba lagi.");
      }
      return;
    }
    payload.turnstileToken = turnstileToken;

    submitting = true;
    form.setAttribute("aria-busy", "true");
    setSubmitBusy(true);
    setStatus("Mengirim...");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      const raw = await response.text();
      let result = {};
      if (raw.trim()) {
        try { result = JSON.parse(raw); } catch { result = {}; }
      }

      if (!response.ok || !result || result.success !== true) {
        throw createRequestError(response.status, result && result.error);
      }

      submitting = false;
      submitted = true;
      form.removeAttribute("aria-busy");
      setSubmitBusy(false, true);
      setStatus(result.message || "Berhasil dikirim.", "success");
      form.reset();
      turnstileToken = "";
      currentIdempotencyKey = null;
      teardownTurnstile();
      setTimeout(() => {
        if (submitted) closeModal();
      }, 1500);
    } catch (error) {
      submitting = false;
      form.removeAttribute("aria-busy");
      setSubmitBusy(false);
      setStatus(humanizeSubmitError(error), "error");
      if (error && error.status === 409) {
        currentIdempotencyKey = createIdempotencyKey();
      }
      // Token sudah terpakai atau tidak valid lagi: siapkan verifikasi baru.
      turnstileToken = "";
      mountTurnstile();
    } finally {
      clearTimeout(timer);
    }
  }

  document.addEventListener("click", event => {
    const trigger = event.target.closest("[data-feedback]");
    if (!trigger) return;

    const context = {
      title: decode(trigger.dataset.gameTitle),
      slug: decode(trigger.dataset.gameSlug),
      console: decode(trigger.dataset.gameConsole)
    };

    if (trigger.dataset.feedback === "request") {
      const searchInput = document.querySelector("#searchInput, #search");
      context.title ||= searchInput?.value.trim() || "";
    }

    openModal(trigger.dataset.feedback, context);
  });

  ensureModal();
})();
