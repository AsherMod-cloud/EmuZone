// DraftManager — shared game-draft layer (auto draft, manual draft, publish).
// Drafts live in Firestore collection "gameDrafts" so they survive
// tab/session loss. A draft NEVER touches the public "games" collection;
// that only happens in publishData() when Save Game / Publish is pressed.
const DraftManager = (() => {
  const draftsRef = () => window.draftsRef || db.collection("gameDrafts");

  const draftIdForEdit = gameId => `edit_${gameId}`;
  const newDraftId = () => draftsRef().doc().id;

  async function getDraft(id) {
    if (!id) return null;
    const snap = await draftsRef().doc(id).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  }

  async function findEditDraft(gameId) {
    if (!gameId) return null;
    return getDraft(draftIdForEdit(gameId));
  }

  // Upsert a draft. `mode` is "auto" | "manual" (last writer).
  // createdAt is only stamped on first write, updatedAt on every write.
  async function saveDraft({ id, type, gameId = null, existingSlug = null, data, mode, autoEnabled }) {
    const ref = draftsRef().doc(id);
    const existing = await ref.get().catch(() => null);
    const payload = {
      type, // "new" | "edit"
      gameId: gameId || null,
      existingSlug: existingSlug || null,
      title: (data && data.title) || "",
      console: (data && data.console) || "",
      mode,
      autoEnabled: Boolean(autoEnabled),
      data,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (!existing || !existing.exists) {
      payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
    }
    await ref.set(payload, { merge: true });
    return id;
  }

  async function deleteDraft(id) {
    if (!id) return;
    await draftsRef().doc(id).delete();
  }

  function listDrafts(onData, onError) {
    let fallbackUnsubscribe = null;
    const toMillis = v => (v && typeof v.toDate === "function" ? v.toDate().getTime() : 0);
    const primaryUnsubscribe = draftsRef().orderBy("updatedAt", "desc").limit(500)
      .onSnapshot(snap => onData(snap.docs.map(d => ({ id: d.id, ...d.data() }))), err => {
        // Index/orderBy belum siap: fallback tanpa orderBy, urutkan di client.
        if (err && err.code === "failed-precondition" && !fallbackUnsubscribe) {
          fallbackUnsubscribe = draftsRef().limit(500).onSnapshot(snap => {
            const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            docs.sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
            onData(docs);
          }, onError);
          return;
        }
        onError(err);
      });
    return () => {
      primaryUnsubscribe();
      if (fallbackUnsubscribe) fallbackUnsubscribe();
    };
  }

  // ---- Publish helpers (shared by editor Save Game & Draft Manager) ----

  function slugify(text) {
    return text.toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().trim().replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  }

  async function getUniqueSlug(baseSlug, ignoreId) {
    let candidate = baseSlug;
    let counter = 2;
    while (true) {
      const snap = await gamesRef.where("slug", "==", candidate).get();
      if (!snap.docs.some(d => d.id !== ignoreId)) return candidate;
      candidate = `${baseSlug}-${counter}`;
      counter++;
    }
  }

  // Returns list of missing required field labels ([] = valid to publish).
  function validatePublishData(data) {
    const missing = [];
    if (!String(data.title || "").trim()) missing.push("Game Title");
    if (!String(data.console || "").trim()) missing.push("Console");
    if (!String(data.link || "").trim()) missing.push("ROM Link");
    if (data.emulator && typeof getEmulatorInfo === "function" && typeof REQUIREMENT_TYPES !== "undefined") {
      const info = getEmulatorInfo(data.emulator);
      if (!info.name) missing.push(`Emulator dikenal ("${data.emulator}")`);
      else (info.requiredFields || []).forEach(id => {
        if (!String(data[id] || "").trim()) missing.push(REQUIREMENT_TYPES[id].label);
      });
    }
    return missing;
  }

  // Write a game payload to the public collection, then remove its draft.
  async function publishData(data, { type, gameId = null, existingSlug = null, draftId = null } = {}) {
    const payload = { ...data };
    if (typeof buildGameSearchFields === "function") {
      Object.assign(payload, buildGameSearchFields(payload.title));
    }
    if (type === "edit" || gameId) {
      payload.slug = existingSlug || (await gamesRef.doc(gameId).get().then(d => (d.exists ? d.data().slug : null))) || slugify(payload.title) || "game";
      await gamesRef.doc(gameId).update(payload);
    } else {
      payload.slug = await getUniqueSlug(slugify(payload.title) || "game", null);
      payload.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      await gamesRef.add(payload);
    }
    if (draftId) await deleteDraft(draftId).catch(err => console.warn("Draft terhapus gagal setelah publish:", err));
  }

  async function publishDraft(draft) {
    return publishData(draft.data || {}, {
      type: draft.type,
      gameId: draft.gameId,
      existingSlug: draft.existingSlug,
      draftId: draft.id
    });
  }

  return { draftsRef, draftIdForEdit, newDraftId, getDraft, findEditDraft, saveDraft, deleteDraft, listDrafts, slugify, getUniqueSlug, validatePublishData, publishData, publishDraft };
})();
