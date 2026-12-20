// Lindungi halaman ini — cuma admin yang login yang boleh akses
guardAdminPage(() => initEditor());

function initEditor() {

const params = new URLSearchParams(window.location.search);
const editId = params.get("id");
const draftIdParam = params.get("draft");

const editorTitle = document.getElementById("editorTitle");
const saveBtn = document.getElementById("saveBtn");
const cancelBtn = document.getElementById("cancelBtn");
const backBtn = document.getElementById("backBtn");
const draftBtn = document.getElementById("draftBtn");
const autoDraftToggle = document.getElementById("autoDraftToggle");
const draftStatus = document.getElementById("draftStatus");
const screenshotList = document.getElementById("screenshotList");

let existingSlug = null; // slug lama (kalau mode edit), biar link yang udah kesebar gak berubah
let requirementValues = {}; // { bios: "url...", firmware: "url...", ... } — bertahan walau field di-render ulang

// ---------- Draft state ----------
const AUTO_DRAFT_PREF_KEY = "emuzoneAutoDraftEnabled";
let currentDraftId = draftIdParam || null;
let draftType = editId ? "edit" : "new";
let targetGameId = editId || null;
let baselineJson = null; // snapshot form saat terakhir dimuat/tersimpan
let isLoadingForm = true;
let isPublishing = false;
let autoSaveTimer = 0;
let isSavingDraft = false;

function setDraftStatus(message, isError = false) {
  if (!draftStatus) return;
  draftStatus.textContent = message;
  draftStatus.classList.toggle("is-error", isError);
}

function storedAutoDraftPref() {
  try { return localStorage.getItem(AUTO_DRAFT_PREF_KEY) !== "0"; } catch (e) { return true; }
}
function persistAutoDraftPref(enabled) {
  try { localStorage.setItem(AUTO_DRAFT_PREF_KEY, enabled ? "1" : "0"); } catch (e) {}
}
if (autoDraftToggle) autoDraftToggle.checked = storedAutoDraftPref();

if (editId) {
  editorTitle.textContent = "Edit Game";
}

// ---------- Dynamic requirements (nyesuaiin emulator yang diketik) ----------
const fEmulator = document.getElementById("fEmulator");
const dynWrap = document.getElementById("dynRequirementsWrap");
const dynContainer = document.getElementById("dynamicRequirements");

function renderDynamicRequirements(){
  // Simpen dulu nilai yang udah diketik sebelum di-render ulang, biar gak ilang
  dynContainer.querySelectorAll("[data-req-id]").forEach(input => {
    requirementValues[input.dataset.reqId] = input.value;
  });

  const { requiredFields, optional } = getEmulatorInfo(fEmulator.value);
  const allIds = [...requiredFields, ...optional];

  if(allIds.length === 0){
    dynWrap.style.display = "none";
    dynContainer.innerHTML = "";
    return;
  }

  dynWrap.style.display = "block";
  dynContainer.innerHTML = allIds.map(id => {
    const type = REQUIREMENT_TYPES[id];
    const isRequired = requiredFields.includes(id);
    const value = (requirementValues[id] || "").replace(/"/g, "&quot;");
    return `
      <div class="input-group">
        <label class="dyn-field-label">${type.icon} ${type.label} ${isRequired ? '<span class="dyn-required-mark">*</span>' : '<span class="optional">(Optional)</span>'}</label>
        <input type="url" class="dyn-field-input" data-req-id="${id}" placeholder="${type.placeholder}" value="${value}">
      </div>
    `;
  }).join("");
}

fEmulator.addEventListener("input", renderDynamicRequirements);
dynContainer.addEventListener("input", (e) => {
  if (e.target.dataset.reqId && e.target.value.trim()) {
    e.target.classList.remove("missing");
  }
});

// ---------- Load Format (template deskripsi) ----------
const loadFormatBtn = document.getElementById("loadFormatBtn");
const fDesc = document.getElementById("fDesc");

function buildDescriptionTemplate(){
  const titleGame = document.getElementById("fTitle").value.trim() || "(nama game)";
  const emulatorName = document.getElementById("fEmulator").value.trim() || "(Emulator)";
  const developerName = document.getElementById("fDeveloper").value.trim() || "...";
  const publisherName = document.getElementById("fPublisher").value.trim() || "...";

  const emulatorInfo = getEmulatorInfo(emulatorName);

	if (!emulatorInfo.name) {
	    console.warn(`Unknown emulator: ${emulatorName}`);
	}

  const guide =
  INSTALLATION_GUIDES[emulatorInfo.guide]?.(emulatorName) ??
  INSTALLATION_GUIDES.simple(emulatorName);

  const tutorial = emulatorInfo.tutorial;
  const hasGuide = hasTutorial(emulatorInfo);

  const tutorialSection = hasGuide
    ? `* Full Installation : [${tutorial.label}](${tutorial.url})`
    : "";

  const tutorialCreditSection = hasGuide
    ? `**Tutorial**
  ${tutorial.credit}`
    : "";
	  
	  return `# ${titleGame}

The game

## FEATURES

- 60 FPS
- Compatible with \`${emulatorName}\`

## INSTALLATION

${guide}

${tutorialSection}
* Rekomended File Manager [Zarchiver](https://play.google.com/store/apps/details?id=ru.zdevs.zarchiver)

## CREDITS

**Developer**
${developerName}

**Publisher**
${publisherName}

**HD Textures Pack**
...

**Save Data**
...

**Cheat Database**
...

**Patch / Translation**
...

${tutorialCreditSection}

**Additional Testing**
AsherMod`;
}

loadFormatBtn.addEventListener("click", () => {
  if (fDesc.value.trim() && !confirm("Description udah ada isinya. Timpa dengan format baru?")) {
    return;
  }
  fDesc.value = buildDescriptionTemplate();
  fDesc.focus();
  scheduleAutoDraft();
});

// ---------- Popup Info Markdown ----------
const mdInfoBtn = document.getElementById("mdInfoBtn");
const mdInfoOverlay = document.getElementById("mdInfoOverlay");
const mdInfoCard = document.getElementById("mdInfoCard");
const mdInfoClose = document.getElementById("mdInfoClose");

mdInfoBtn.addEventListener("click", () => mdInfoOverlay.classList.add("open"));
mdInfoClose.addEventListener("click", () => mdInfoOverlay.classList.remove("open"));
mdInfoOverlay.addEventListener("click", (e) => {
});
mdInfoCard.addEventListener("click", (e) => e.stopPropagation());

// ---------- Screenshot rows (dinamis) ----------
// Baris pertama SELALU dapet tombol "+" (nambah baris baru) dan gak bisa dihapus,
// karena minimal harus ada 1 input screenshot. Baris ke-2 dst otomatis dapet tombol "-" (hapus baris).
// Ini dicek otomatis lewat isFirst = screenshotList.children.length === 0 saat baris dibuat.
function addScreenshotRow(value = "") {
  const isFirst = screenshotList.children.length === 0;

  const row = document.createElement("div");
  row.className = "screenshot-row";
  row.innerHTML = `
    <input type="url" class="shot-input" placeholder="URL screenshot" value="${value.replace(/"/g, "&quot;")}">
    <button class="icon-btn ${isFirst ? "add-btn" : "remove-btn"}" type="button" aria-label="${isFirst ? "Tambah screenshot" : "Hapus screenshot"}">
      <span class="material-symbols-outlined">${isFirst ? "add" : "remove"}</span>
    </button>
  `;

  const btn = row.querySelector("button");
  if (isFirst) {
    btn.addEventListener("click", () => addScreenshotRow());
  } else {
    btn.addEventListener("click", () => { row.remove(); scheduleAutoDraft(); });
  }

  screenshotList.appendChild(row);
}
function getScreenshots() {
  return [...screenshotList.querySelectorAll(".shot-input")]
    .map(i => i.value.trim())
    .filter(Boolean);
}

function setScreenshots(list) {
  screenshotList.innerHTML = "";
  if (!list || list.length === 0) {
    addScreenshotRow();
  } else {
    list.forEach(url => addScreenshotRow(url));
  }
}

// ---------- Slug otomatis ----------
// "God Of War - Ghost Of Sparta" -> "god-of-war-ghost-of-sparta"
// "Pokémon Platinum" -> "pokemon-platinum"
function slugify(text) {
  return text
    .toString()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // buang aksen (é -> e)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Mastiin slug unik — kalau udah kepake, tambahin -2, -3, dst.
async function getUniqueSlug(baseSlug, ignoreId) {
  let candidate = baseSlug;
  let counter = 2;
  while (true) {
    const snap = await gamesRef.where("slug", "==", candidate).get();
    const clash = snap.docs.some(d => d.id !== ignoreId);
    if (!clash) return candidate;
    candidate = `${baseSlug}-${counter}`;
    counter++;
  }
}

// ---------- Field map ----------
const FIELD_IDS = [
  "fTitle","fConsole","fGenre","fPublisher","fDeveloper","fReleaseDate","fRegion",
  "fCover","fBanner",
  "fLink","fTexturePack","fSaveData","fCheatDb","fPatch","fEmulator","fEmulatorDownload",
  "fSeries","fStatus","fRating","fDesc"
];

function fillForm(g) {
  document.getElementById("fTitle").value = g.title || "";
  document.getElementById("fConsole").value = g.console || "";
  document.getElementById("fGenre").value = g.genre || "";
  document.getElementById("fPublisher").value = g.publisher || "";
  document.getElementById("fDeveloper").value = g.developer || "";
  document.getElementById("fReleaseDate").value =     g.releaseDate || g.releaseYear || "";
  document.getElementById("fRegion").value = g.region || "";
  document.getElementById("fCover").value = g.cover || "";
  document.getElementById("fBanner").value = g.banner || "";
  document.getElementById("fLink").value = g.link || "";
  document.getElementById("fTexturePack").value = g.texturePack || "";
  document.getElementById("fSaveData").value = g.saveData || "";
  document.getElementById("fCheatDb").value = g.cheatDb || "";
  document.getElementById("fPatch").value = g.patch || "";
  document.getElementById("fEmulator").value = g.emulator || "";
  document.getElementById("fEmulatorDownload").value = g.emulatorDownload || "";
  document.getElementById("fSeries").value =
    g.series || g.version || "";
  document.getElementById("fSize").value = g.size || "";
  document.getElementById("fStatus").value = g.status || "Playable";
  document.getElementById("fRating").value = g.rating || "5";
  document.getElementById("fDesc").value = g.description || "";
  setScreenshots(g.screenshots || []);

  // Isi ulang requirementValues dari data lama, terus render field yang relevan
  Object.keys(REQUIREMENT_TYPES).forEach(id => {
    requirementValues[id] = g[id] || "";
  });
  renderDynamicRequirements();
}

// ---------- Kumpulkan isi form (dipakai draft & publish) ----------
function collectFormData() {
  dynContainer.querySelectorAll("[data-req-id]").forEach(input => {
    requirementValues[input.dataset.reqId] = input.value.trim();
  });
  const ratingRaw = document.getElementById("fRating").value;
  const data = {
    title: document.getElementById("fTitle").value.trim(),
    console: document.getElementById("fConsole").value.trim(),
    genre: document.getElementById("fGenre").value.trim(),
    publisher: document.getElementById("fPublisher").value.trim(),
    developer: document.getElementById("fDeveloper").value.trim(),
    releaseDate: document.getElementById("fReleaseDate").value.trim(),
    region: document.getElementById("fRegion").value.trim(),
    cover: document.getElementById("fCover").value.trim(),
    banner: document.getElementById("fBanner").value.trim(),
    screenshots: getScreenshots(),
    link: document.getElementById("fLink").value.trim(),
    texturePack: document.getElementById("fTexturePack").value.trim(),
    saveData: document.getElementById("fSaveData").value.trim(),
    cheatDb: document.getElementById("fCheatDb").value.trim(),
    patch: document.getElementById("fPatch").value.trim(),
    emulator: document.getElementById("fEmulator").value.trim(),
    emulatorDownload: document.getElementById("fEmulatorDownload").value.trim(),
    series: document.getElementById("fSeries").value.trim(),
    size: document.getElementById("fSize").value.trim(),
    status: document.getElementById("fStatus").value,
    rating: ratingRaw ? Number(ratingRaw) : null,
    description: document.getElementById("fDesc").value.trim(),
  };
  Object.keys(REQUIREMENT_TYPES).forEach(id => {
    data[id] = requirementValues[id] || "";
  });
  return data;
}

function hasAnyValue(data) {
  return Object.entries(data).some(([key, value]) => {
    if (key === "rating" || key === "status") return false;
    if (Array.isArray(value)) return value.length > 0;
    return String(value || "").trim() !== "";
  });
}

function markBaseline(data) {
  baselineJson = JSON.stringify(data || collectFormData());
}

function hasUnsavedChanges() {
  if (baselineJson === null || isLoadingForm) return false;
  return JSON.stringify(collectFormData()) !== baselineJson;
}

function fmtTime(date = new Date()) {
  return date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

// Simpan draft ke Firestore. mode: "auto" | "manual".
// Untuk draft edit, data hanya disimpan di gameDrafts — TIDAK mengubah
// dokumen publik sampai Save Game/Publish ditekan.
async function saveDraft(mode) {
  if (isSavingDraft || isPublishing || isLoadingForm) return false;
  const data = collectFormData();
  const changed = baselineJson !== null && JSON.stringify(data) !== baselineJson;
  if (draftType === "new" && !currentDraftId && !hasAnyValue(data)) {
    if (mode === "manual") setDraftStatus("Isi minimal satu field dulu sebelum menyimpan draft.");
    return false;
  }
  if (!changed) {
    if (mode === "manual") setDraftStatus("Tidak ada perubahan baru untuk disimpan.");
    return false;
  }

  if (!currentDraftId) {
    currentDraftId = draftType === "edit"
      ? DraftManager.draftIdForEdit(targetGameId)
      : DraftManager.newDraftId();
    const url = new URL(window.location.href);
    url.searchParams.set("draft", currentDraftId);
    window.history.replaceState({}, "", url);
  }

  const autoEnabled = autoDraftToggle ? autoDraftToggle.checked : true;
  const savedJson = JSON.stringify(data);
  isSavingDraft = true;
  if (draftBtn) draftBtn.disabled = true;
  setDraftStatus(mode === "auto" ? "Menyimpan draft otomatis…" : "Menyimpan draft…");

  try {
    await DraftManager.saveDraft({
      id: currentDraftId,
      type: draftType,
      gameId: targetGameId,
      existingSlug,
      data,
      mode,
      autoEnabled
    });
    // Form mungkin berubah lagi selama await — baseline hanya maju jika sama.
    if (JSON.stringify(collectFormData()) === savedJson) baselineJson = savedJson;
    setDraftStatus(`${mode === "auto" ? "Auto draft tersimpan" : "Draft manual tersimpan"} • ${fmtTime()}`);
    return true;
  } catch (err) {
    console.error("Gagal menyimpan draft:", err);
    setDraftStatus("Gagal menyimpan draft: " + err.message + " — klik Save Draft untuk coba lagi.", true);
    return false;
  } finally {
    isSavingDraft = false;
    if (draftBtn && !isPublishing) draftBtn.disabled = false;
  }
}

function scheduleAutoDraft() {
  if (isLoadingForm || isPublishing) return;
  window.clearTimeout(autoSaveTimer);
  if (!autoDraftToggle || !autoDraftToggle.checked) {
    setDraftStatus(hasUnsavedChanges()
      ? "Ada perubahan belum disimpan — aktifkan Auto Draft atau klik Save Draft."
      : (currentDraftId ? "Draft tersimpan" : "Draft belum dibuat"));
    return;
  }
  setDraftStatus("Perubahan terdeteksi, draft akan disimpan otomatis…");
  autoSaveTimer = window.setTimeout(() => saveDraft("auto"), 1500);
}

// ---------- Load awal: draft > edit existing > baru ----------
// Draft selalu dimuat dari gameDrafts, data publik tidak disentuh.
(async function loadInitial() {
  try {
    if (draftIdParam) {
      const draft = await DraftManager.getDraft(draftIdParam);
      if (!draft) {
        alert("Draft tidak ditemukan.");
        window.location.href = "/admin/drafts";
        return;
      }
      draftType = draft.type === "edit" ? "edit" : "new";
      targetGameId = draft.gameId || null;
      existingSlug = draft.existingSlug || null;
      if (draftType === "edit") editorTitle.textContent = "Edit Game";
      if (typeof draft.autoEnabled === "boolean" && autoDraftToggle) {
        autoDraftToggle.checked = draft.autoEnabled;
      }
      fillForm(draft.data || {});
      setDraftStatus("Melanjutkan draft • terakhir diubah " +
        (draft.updatedAt && draft.updatedAt.toDate ? draft.updatedAt.toDate().toLocaleString("id-ID") : "—"));
    } else if (editId) {
      const existingDraft = await DraftManager.findEditDraft(editId).catch(() => null);
      if (existingDraft && confirm(`Ada draft edit untuk game ini (terakhir diubah ${existingDraft.updatedAt && existingDraft.updatedAt.toDate ? existingDraft.updatedAt.toDate().toLocaleString("id-ID") : "—"}). Lanjutkan draft tersebut?`)) {
        window.location.replace(`/admin/editor?draft=${encodeURIComponent(existingDraft.id)}`);
        return;
      }
      const doc = await gamesRef.doc(editId).get();
      if (!doc.exists) {
        alert("Game tidak ditemukan.");
        window.location.href = "/";
        return;
      }
      fillForm(doc.data());
      existingSlug = doc.data().slug || null;
      setDraftStatus("Mengedit game publik — perubahan belum jadi draft sampai ada yang diubah.");
    } else {
      setScreenshots([]); // mulai dengan 1 baris kosong
      setDraftStatus("Draft belum dibuat");
    }
  } catch (err) {
    alert("Gagal memuat data: " + err.message);
    setScreenshots([]);
  } finally {
    isLoadingForm = false;
    markBaseline();
  }
})();

// ---------- Draft events (auto debounce + manual button + toggle) ----------
const editorContainer = document.querySelector(".editor-container");
if (editorContainer) {
  editorContainer.addEventListener("input", scheduleAutoDraft);
  editorContainer.addEventListener("change", scheduleAutoDraft);
}
if (autoDraftToggle) {
  autoDraftToggle.addEventListener("change", () => {
    persistAutoDraftPref(autoDraftToggle.checked);
    if (autoDraftToggle.checked) {
      setDraftStatus("Auto Draft aktif — perubahan akan disimpan otomatis.");
      scheduleAutoDraft();
    } else {
      window.clearTimeout(autoSaveTimer);
      setDraftStatus(hasUnsavedChanges()
        ? "Auto Draft nonaktif — klik Save Draft untuk menyimpan perubahan."
        : "Auto Draft nonaktif.");
    }
  });
}
if (draftBtn) {
  draftBtn.addEventListener("click", () => saveDraft("manual"));
}
window.addEventListener("beforeunload", event => {
  if (!isPublishing && hasUnsavedChanges()) {
    event.preventDefault();
    event.returnValue = "";
  }
});

// ---------- Save / Publish ke database utama ----------
// Satu-satunya jalur yang menulis ke collection publik "games".
// Setelah berhasil, draft terkait dihapus oleh DraftManager.publishData().
saveBtn.addEventListener("click", async () => {
  if (isPublishing) return;
  const data = collectFormData();
  const missing = DraftManager.validatePublishData(data);

  // Tandai field requirement yang kosong (feedback visual seperti sebelumnya)
  const emulatorInfo = data.emulator ? getEmulatorInfo(data.emulator) : null;
  if (emulatorInfo && emulatorInfo.name) {
    (emulatorInfo.requiredFields || []).forEach(id => {
      const input = dynContainer.querySelector(`[data-req-id="${id}"]`);
      if (input) input.classList.toggle("missing", !input.value.trim());
    });
  }

  if (missing.length) {
    alert("Game Title, Console, dan ROM Link wajib diisi." +
      (missing.some(m => !["Game Title", "Console", "ROM Link"].includes(m))
        ? `\nMasih kurang: ${missing.join(", ")}` : ""));
    return;
  }

  isPublishing = true;
  window.clearTimeout(autoSaveTimer);
  saveBtn.disabled = true;
  if (draftBtn) draftBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  try {
    await DraftManager.publishData(data, {
      type: draftType,
      gameId: targetGameId,
      existingSlug,
      draftId: currentDraftId
    });
    window.location.href = "/admin/dashboard";
  } catch (err) {
    alert("Gagal simpan: " + err.message);
    isPublishing = false;
    saveBtn.disabled = false;
    if (draftBtn) draftBtn.disabled = false;
    saveBtn.textContent = "Save Game";
  }
});

// ---------- Cancel / Back ----------
async function leaveEditor() {
  if (hasUnsavedChanges()) {
    if (!confirm("Ada perubahan yang belum disimpan sebagai draft.\nOK = simpan draft lalu keluar\nCancel = tetap di editor")) return;
    const saved = await saveDraft("manual");
    if (!saved) return;
  }
  window.location.href = "/admin/dashboard";
}
cancelBtn.addEventListener("click", leaveEditor);
backBtn.addEventListener("click", leaveEditor);
// Force remove loader & auth-pending
document.querySelector(".auth-loader")?.remove();
document.body.classList.remove("auth-pending");

}