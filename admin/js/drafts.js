guardAdminPage(() => initDrafts());

function initDrafts() {
  const { $, esc, toDate, relTime, fullDate, toast, statState } = AdminUtils;
  let drafts = [];
  let state = "loading";
  let lastError = null;
  let unsubscribe = null;
  const publishing = new Set();

  ["fSearch", "fType", "fConsole"].forEach(id => $(id).addEventListener("input", render));

  const titleOf = d => (d.data && d.data.title) || d.title || "";
  const consoleOf = d => (d.data && d.data.console) || d.console || "";
  const typeOf = d => (d.type === "edit" ? "edit" : "new");

  function load() {
    if (unsubscribe) unsubscribe();
    state = "loading";
    ["stTotal", "stNew", "stEdit"].forEach(id => statState(id, "loading"));
    render();
    unsubscribe = DraftManager.listDrafts(snap => {
      drafts = snap;
      state = "success";
      statState("stTotal", "success", drafts.length);
      statState("stNew", "success", drafts.filter(d => typeOf(d) === "new").length);
      statState("stEdit", "success", drafts.filter(d => typeOf(d) === "edit").length);
      buildConsoleFilter();
      render();
    }, err => {
      console.error("[Drafts] gagal memuat:", err && err.code, err);
      lastError = err;
      state = "error";
      ["stTotal", "stNew", "stEdit"].forEach(id => statState(id, "error"));
      render();
    });
  }
  window.addEventListener("pagehide", () => unsubscribe && unsubscribe());

  function buildConsoleFilter() {
    const select = $("fConsole");
    const current = select.value;
    const consoles = [...new Set(drafts.map(consoleOf).filter(Boolean))].sort();
    select.innerHTML = `<option value="all">Semua konsol</option>` +
      consoles.map(c => `<option value="${esc(c)}"${c === current ? " selected" : ""}>${esc(c)}</option>`).join("");
  }

  function stateBox(icon, text, extra = "", role = "status") {
    return `<div class="request-state${role === "alert" ? " request-error" : ""}" role="${role}">${icon}<strong>${text}</strong>${extra}</div>`;
  }

  function filtered() {
    const q = $("fSearch").value.trim().toLowerCase();
    const type = $("fType").value, cons = $("fConsole").value;
    return drafts.filter(d =>
      (type === "all" || typeOf(d) === type) &&
      (cons === "all" || consoleOf(d) === cons) &&
      (!q || titleOf(d).toLowerCase().includes(q) || consoleOf(d).toLowerCase().includes(q)));
  }

  function render() {
    const box = $("draftList");
    box.setAttribute("aria-busy", String(state === "loading"));
    if (state === "loading") return (box.innerHTML = stateBox(`<span class="spinner chart-spinner" aria-hidden="true"></span>`, "Memuat draft…"));
    if (state === "error") {
      const detail = lastError ? `${esc(lastError.code || "error")} — ${esc(lastError.message || "")}` : "";
      return (box.innerHTML = stateBox(`<span class="material-symbols-outlined" aria-hidden="true">error_outline</span>`, "Draft gagal dimuat. Periksa koneksi dan izin admin (Firestore Rules untuk gameDrafts).", `${detail ? `<small>${detail} (detail lengkap di Console)</small>` : ""}<button class="back-btn" data-act="retry" type="button"><span class="material-symbols-outlined" aria-hidden="true">refresh</span>Coba lagi</button>`, "alert"));
    }
    if (!drafts.length) return (box.innerHTML = stateBox(`<span class="material-symbols-outlined" aria-hidden="true">drafts</span>`, "Belum ada draft. Buat game baru atau edit game, lalu simpan draft dari editor."));
    const list = filtered();
    if (!list.length) return (box.innerHTML = stateBox(`<span class="material-symbols-outlined" aria-hidden="true">search_off</span>`, "Tidak ada draft yang cocok dengan filter."));
    box.innerHTML = `<div class="draft-table" role="table" aria-label="Daftar draft">
      <div class="draft-row draft-head" role="row"><span role="columnheader">Game</span><span role="columnheader">Tipe</span><span role="columnheader">Konsol</span><span role="columnheader">Terakhir diubah</span><span role="columnheader">Aksi</span></div>
      ${list.map(d => {
        const modified = toDate(d.updatedAt);
        const isPub = publishing.has(d.id);
        return `<div class="draft-row" role="row">
        <span class="d-title" role="cell"><b>${esc(titleOf(d) || "(Tanpa judul)")}</b>${typeOf(d) === "edit" ? `<small>Perubahan belum live — data publik belum berubah</small>` : `<small>Belum dipublikasikan</small>`}</span>
        <span class="d-badges" role="cell"><span class="badges">
          <span class="badge type-${typeOf(d)}">${typeOf(d) === "edit" ? "Edit Game" : "Game Baru"}</span>
          <span class="badge mode-${esc(d.mode || "manual")}">${d.mode === "auto" ? "Auto" : "Manual"}</span>
        </span></span>
        <span role="cell">${esc(consoleOf(d) || "—")}</span>
        <span class="d-modified" role="cell" title="${esc(fullDate(modified))}"><i>Diubah </i>${esc(relTime(modified) || "—")}</span>
        <span class="d-act" role="cell">
          <a class="back-btn" href="/admin/editor?draft=${encodeURIComponent(d.id)}"><span class="material-symbols-outlined" aria-hidden="true">edit</span>Continue Editing</a>
          <button class="back-btn" data-act="publish" data-id="${esc(d.id)}" type="button" ${isPub ? "disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">publish</span>${isPub ? "Publishing…" : "Publish"}</button>
          <button class="back-btn danger" data-act="delete" data-id="${esc(d.id)}" type="button"><span class="material-symbols-outlined" aria-hidden="true">delete</span>Delete</button>
        </span>
      </div>`;
      }).join("")}</div>`;
  }

  $("draftList").addEventListener("click", async e => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    if (b.dataset.act === "retry") return load();

    const draft = drafts.find(d => d.id === b.dataset.id);
    if (!draft) return;
    const label = titleOf(draft) || "(Tanpa judul)";

    if (b.dataset.act === "delete") {
      if (!confirm(`Hapus draft "${label}"?\nTindakan ini tidak bisa dibatalkan. Data game publik tidak ikut terhapus.`)) return;
      b.disabled = true;
      try {
        await DraftManager.deleteDraft(draft.id);
        toast("Draft terhapus");
      } catch (err) {
        console.error(err);
        toast("Gagal menghapus draft: " + err.message, true);
        b.disabled = false;
      }
      return;
    }

    if (b.dataset.act === "publish") {
      const missing = DraftManager.validatePublishData(draft.data || {});
      if (missing.length) {
        alert(`Draft ini belum lengkap untuk dipublish.\nMasih kurang: ${missing.join(", ")}\n\nKlik Continue Editing untuk melengkapinya.`);
        return;
      }
      const verb = typeOf(draft) === "edit"
        ? "Publish perubahan ini ke game publik? Sampai sekarang data publik belum berubah."
        : "Publish game baru ini ke website publik?";
      if (!confirm(`Publish "${label}"?\n${verb}`)) return;
      publishing.add(draft.id);
      render();
      try {
        await DraftManager.publishDraft(draft);
        toast("Berhasil dipublish");
      } catch (err) {
        console.error(err);
        toast("Gagal publish: " + err.message, true);
      } finally {
        publishing.delete(draft.id);
        render();
      }
    }
  });

  load();
  document.querySelector(".auth-loader")?.remove();
  document.body.classList.remove("auth-pending");
}
