// Shared authentication and authorization helpers.
// Never store passwords in this file. The UID below is an identifier only.

const ADMINS = Object.freeze({
    AsherMod: Object.freeze({
        email: "ashermod.modder@gmail.com",
        // Replace this with the Firebase Auth UID of the owner account.
        uid: "vFdWCRrJXLM9Ywf0BimjBsI8yXm1",
        role: "owner"
    })
});

function findAdminByLogin(identifier) {
    const normalized = String(identifier || "").trim().toLowerCase();
    if (!normalized) return null;

    const entry = Object.entries(ADMINS).find(([username, account]) =>
        username.toLowerCase() === normalized ||
        account.email.toLowerCase() === normalized
    );

    return entry ? { username: entry[0], ...entry[1] } : null;
}

function getAdminProfile(user) {
    if (!user || !user.uid) return null;

    const owner = ADMINS.AsherMod;
    if (!owner || !owner.uid) return null;

    const loginUid = String(user.uid).trim();
    const ownerUid = String(owner.uid).trim();

    if (loginUid !== ownerUid) return null;

    return {
        username: "AsherMod",
        email: owner.email,
        uid: ownerUid,
        role: owner.role
    };
}


function isAdminUser(user) {
    return Boolean(getAdminProfile(user));
}

function redirectToLogin(reason) {
    const query = reason ? `?reason=${encodeURIComponent(reason)}` : "";
    window.location.replace(`/admin/login${query}`);
}

const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ADMIN_IDLE_WARNING_MS = 2 * 60 * 1000;
const ADMIN_ACTIVITY_WRITE_INTERVAL_MS = 5000;

function adminActivityStorageKey(uid) {
    return `emuzoneAdminLastActivity:${uid}`;
}

function readAdminLastActivity(key) {
    try {
        const value = Number(localStorage.getItem(key));
        return Number.isFinite(value) && value > 0 ? value : 0;
    } catch (error) {
        return 0;
    }
}

function writeAdminLastActivity(key, timestamp) {
    try {
        localStorage.setItem(key, String(timestamp));
        return true;
    } catch (error) {
        return false;
    }
}

function clearAdminLastActivity(uid) {
    if (!uid) return;
    try {
        localStorage.removeItem(adminActivityStorageKey(uid));
    } catch (error) {
        // The timeout still works for the current page if storage is unavailable.
    }
}

function startAdminSessionTimeout(user) {
    if (!user || !isAdminUser(user)) return false;

    const uid = user.uid;
    const activeController = window.__emuzoneAdminTimeoutController;
    if (activeController && activeController.uid === uid) return true;
    if (activeController) activeController.stop();

    const storageKey = adminActivityStorageKey(uid);
    const now = Date.now();
    const storedActivity = readAdminLastActivity(storageKey);
    let lastActivityAt = storedActivity && storedActivity <= now ? storedActivity : now;

    if (now - lastActivityAt >= ADMIN_IDLE_TIMEOUT_MS) {
        window.__emuzoneAdminSessionEnding = true;
        auth.signOut().catch(error => console.error("Admin idle sign-out failed:", error))
            .finally(() => redirectToLogin("timeout"));
        return false;
    }

    if (!storedActivity || storedActivity > now) {
        writeAdminLastActivity(storageKey, lastActivityAt);
    }

    const warning = document.createElement("section");
    warning.className = "admin-session-timeout";
    warning.hidden = true;
    warning.setAttribute("role", "alertdialog");
    warning.setAttribute("aria-labelledby", "adminSessionTimeoutTitle");
    warning.setAttribute("aria-live", "assertive");
    warning.innerHTML = `
      <strong id="adminSessionTimeoutTitle">Sesi admin akan berakhir</strong>
      <p>Karena tidak ada aktivitas, Anda akan logout dalam <span data-time-remaining></span>.</p>
      <button type="button" data-keep-session> Tetap login </button>
    `;
    document.body.appendChild(warning);

    const remainingLabel = warning.querySelector("[data-time-remaining]");
    let timerId = 0;
    let disposed = false;
    let ending = false;
    let lastStorageWriteAt = storedActivity || 0;

    const stop = () => {
        if (disposed) return;
        disposed = true;
        window.clearTimeout(timerId);
        document.removeEventListener("pointerdown", noteActivity, true);
        document.removeEventListener("keydown", noteActivity, true);
        document.removeEventListener("scroll", noteActivity, true);
        document.removeEventListener("wheel", noteActivity, true);
        document.removeEventListener("touchstart", noteActivity, true);
        document.removeEventListener("visibilitychange", checkDeadline);
        window.removeEventListener("focus", checkDeadline);
        window.removeEventListener("pagehide", persistActivity);
        window.removeEventListener("storage", onStorageActivity);
        warning.remove();
        if (window.__emuzoneAdminTimeoutController?.stop === stop) {
            window.__emuzoneAdminTimeoutController = null;
        }
    };

    const endSession = () => {
        if (ending || disposed) return;
        ending = true;
        window.__emuzoneAdminSessionEnding = true;
        stop();
        auth.signOut().catch(error => console.error("Admin idle sign-out failed:", error))
            .finally(() => redirectToLogin("timeout"));
    };

    function noteActivity() {
        if (disposed || ending) return;
        const currentTime = Date.now();
        lastActivityAt = currentTime;
        if (currentTime - lastStorageWriteAt >= ADMIN_ACTIVITY_WRITE_INTERVAL_MS) {
            if (writeAdminLastActivity(storageKey, currentTime)) {
                lastStorageWriteAt = currentTime;
            }
        }
        checkDeadline();
    }

    function persistActivity() {
        if (!disposed && !ending) {
            writeAdminLastActivity(storageKey, lastActivityAt);
        }
    }

    function onStorageActivity(event) {
        if (event.key !== storageKey || !event.newValue) return;
        const timestamp = Number(event.newValue);
        if (!Number.isFinite(timestamp) || timestamp <= lastActivityAt) return;
        lastActivityAt = Math.min(timestamp, Date.now());
        lastStorageWriteAt = lastActivityAt;
        checkDeadline();
    }

    function checkDeadline() {
        if (disposed || ending) return;
        window.clearTimeout(timerId);

        const remaining = ADMIN_IDLE_TIMEOUT_MS - (Date.now() - lastActivityAt);
        if (remaining <= 0) {
            endSession();
            return;
        }

        if (remaining <= ADMIN_IDLE_WARNING_MS) {
            const seconds = Math.ceil(remaining / 1000);
            const minutes = Math.floor(seconds / 60);
            const remainderSeconds = seconds % 60;
            remainingLabel.textContent = `${minutes}:${String(remainderSeconds).padStart(2, "0")}`;
            warning.hidden = false;
        } else {
            warning.hidden = true;
        }

        const nextCheck = remaining > ADMIN_IDLE_WARNING_MS
            ? remaining - ADMIN_IDLE_WARNING_MS
            : Math.min(1000, remaining);
        timerId = window.setTimeout(checkDeadline, Math.max(100, nextCheck));
    }

    const activityEvents = ["pointerdown", "keydown", "scroll", "wheel", "touchstart"];
    activityEvents.forEach(type => document.addEventListener(type, noteActivity, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", checkDeadline);
    window.addEventListener("focus", checkDeadline);
    window.addEventListener("pagehide", persistActivity);
    window.addEventListener("storage", onStorageActivity);
    warning.querySelector("[data-keep-session]").addEventListener("click", noteActivity);

    window.__emuzoneAdminTimeoutController = { uid, stop };
    checkDeadline();
    return true;
}

function requireLogin() {
    auth.onAuthStateChanged(user => {
        if (!user) redirectToLogin();
    });
}

function requireAdmin() {
    auth.onAuthStateChanged(user => {
        if (!user) {
            redirectToLogin();
            return;
        }

        if (!isAdminUser(user)) {
            auth.signOut().finally(redirectToLogin);
        }
    });
}

// ============================================================
// ADMIN PAGE GUARD
// Sembunyiin konten (via body.auth-pending) sampe auth selesai.
// Admin valid -> tampilkan konten & jalankan callback.
// Non-admin  -> tampilkan error modal 403.
// ============================================================
 function guardAdminPage(onAuthorized) {
  document.body.classList.add("auth-pending");

  auth.onAuthStateChanged(user => {
    if (!user || !isAdminUser(user)) {
      if (user) { auth.signOut(); return; }
      if (window.__emuzoneAdminSessionEnding) return;
      showErrorModal(403);
      return;
    }

    if (!startAdminSessionTimeout(user)) return;

    // ✅ WAJIB 2 baris ini
    const loader = document.querySelector(".auth-loader");
    if (loader) loader.remove();
    document.body.classList.remove("auth-pending");

    if (typeof onAuthorized === "function") {
      onAuthorized(user, getAdminProfile(user));
    }
  });
 }

function redirectIfLoggedIn() {
    auth.onAuthStateChanged(user => {
        if (!user) return;

        if (isAdminUser(user)) {
            window.location.replace("/admin/dashboard");
        } else {
            auth.signOut();
        }
    });
}

function onAdminStateChanged(callback) {
    auth.onAuthStateChanged(user => {
        callback(isAdminUser(user), user, getAdminProfile(user));
    });
}

function logout() {
    clearAdminLastActivity(auth.currentUser && auth.currentUser.uid);
    return auth.signOut().then(() => {
        window.location.href = "/admin/login";
    });
}
