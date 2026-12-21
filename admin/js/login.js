// ---------- DOM Elements ----------
const loginBtn = document.getElementById("loginBtn");
const errorBox = document.getElementById("errorBox");
const loginBtnText = document.getElementById("loginBtnText");
const loginSpinner = document.getElementById("loginSpinner");
const toggleBtn = document.getElementById("togglePass");
const passInput = document.getElementById("password");
const eyeOpen = toggleBtn.querySelector(".eye-open");
const eyeClosed = toggleBtn.querySelector(".eye-closed");

// ---------- State ----------
let turnstileToken = null;

// ---------- Initialization ----------
if (new URLSearchParams(window.location.search).get("reason") === "timeout") {
    errorBox.textContent = "Sesi admin berakhir karena tidak ada aktivitas. Silakan login kembali.";
    errorBox.classList.add("session-expired");
}

redirectIfLoggedIn();

// ---------- Password Toggle ----------
toggleBtn.addEventListener("click", () => {
    const show = passInput.type === "password";
    passInput.type = show ? "text" : "password";
    
    // Toggle icon & aria-label
    eyeOpen.style.display = show ? "none" : "block";
    eyeClosed.style.display = show ? "block" : "none";
    toggleBtn.setAttribute("aria-label", show ? "Sembunyikan password" : "Tampilkan password");
});

// ---------- Turnstile Callback ----------
// Dipanggil otomatis oleh Cloudflare Turnstile jika user lolos verifikasi
window.onTurnstileSuccess = function(token) {
    turnstileToken = token;
};

// ---------- UI Helpers ----------
function setLoginBusy(isBusy) {
    loginBtn.disabled = isBusy;
    loginBtnText.textContent = isBusy ? "Memproses login…" : "Login";
    loginSpinner.style.display = isBusy ? "inline-block" : "none";
}

function codedError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
}

// Ubah semua error (Firebase / server / jaringan / JSON kosong) jadi pesan
// yang manusiawi. Detail teknis tetap dicatat di console, tidak ditampilkan.
function humanizeLoginError(err) {
    const code = (err && err.code) || "";
    const message = String((err && err.message) || "");

    if (message === "AUTH_ACCOUNT_NOT_ALLOWED") {
        return "Akun ini berhasil masuk, tetapi tidak punya akses admin.";
    }
    if (code === "VERIFY_RATE_LIMITED" || code === "auth/too-many-requests") {
        return "Terlalu banyak percobaan login. Tunggu sebentar (server membatasi ±15 menit), lalu coba lagi.";
    }
    if (code === "VERIFY_FAILED" || code === "VERIFY_BAD_REQUEST") {
        return "Verifikasi keamanan gagal atau sudah kedaluwarsa. Selesaikan verifikasi lagi, lalu coba login.";
    }
    if (code === "VERIFY_NOT_FOUND") {
        return "Layanan verifikasi login tidak ditemukan di server. Coba lagi nanti; kalau berulang, hubungi pemilik situs.";
    }
    if (code === "VERIFY_INVALID_RESPONSE" || code === "VERIFY_SERVER_ERROR"
        || err instanceof SyntaxError || /unexpected (end|token)|json/i.test(message)) {
        return "Server verifikasi tidak memberikan respons yang valid. Coba lagi sebentar lagi.";
    }
    if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email"].includes(code)) {
        return "Email/ID atau password salah. Periksa kembali, lalu coba lagi.";
    }
    if (code === "auth/missing-password" || code === "auth/empty-password") {
        return "Password wajib diisi.";
    }
    if (code === "auth/user-disabled") {
        return "Akun admin ini sedang dinonaktifkan. Hubungi pemilik situs.";
    }
    if (code === "auth/network-request-failed" || code === "auth/timeout"
        || err instanceof TypeError || /failed to fetch|load failed|network/i.test(message)) {
        return "Koneksi internet bermasalah. Periksa jaringanmu, lalu coba lagi.";
    }
    if (code.startsWith("auth/") || /not found|404/i.test(message)) {
        return "Login sedang bermasalah di server dan tidak bisa diproses saat ini. Coba lagi beberapa saat lagi.";
    }
    return "Terjadi kesalahan tak terduga saat login. Coba lagi; kalau berulang, periksa koneksi internetmu.";
}

// ---------- Main Login Handler ----------
loginBtn.addEventListener("click", async () => {
    const identifier = document.getElementById("email").value.trim();
    const password = passInput.value;
    const account = findAdminByLogin(identifier);

    errorBox.textContent = "";
    errorBox.classList.remove("session-expired");

    // 1. Validasi Client-Side
    if (!account) {
        errorBox.textContent = "Akun tidak terdaftar sebagai admin.";
        return;
    }

    if (!password) {
        errorBox.textContent = "Password wajib diisi.";
        return;
    }

    if (!turnstileToken) {
        errorBox.textContent = "Selesaikan verifikasi keamanan terlebih dahulu.";
        return;
    }

    setLoginBusy(true);

    try {
        // 2. Verifikasi Turnstile & Rate Limit
        const isLocalhost = ["localhost", "127.0.0.1"].includes(location.hostname);

        if (!isLocalhost) {
            const verifyRes = await fetch("/api/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ turnstileToken })
            });

            // Body bisa kosong/HTML (404/500/gangguan gateway) — jangan langsung .json()
            const rawVerifyBody = await verifyRes.text();
            let verifyData = null;
            try {
                verifyData = rawVerifyBody.trim() ? JSON.parse(rawVerifyBody) : null;
            } catch (parseErr) {
                throw codedError(
                    verifyRes.status === 404 ? "VERIFY_NOT_FOUND" : "VERIFY_INVALID_RESPONSE",
                    verifyRes.status === 404 ? "Endpoint verifikasi tidak ditemukan" : "Respons verifikasi bukan JSON valid"
                );
            }

            if (!verifyRes.ok || !verifyData || !verifyData.success) {
                const codeByStatus = {
                    400: "VERIFY_BAD_REQUEST",
                    403: "VERIFY_FAILED",
                    404: "VERIFY_NOT_FOUND",
                    429: "VERIFY_RATE_LIMITED"
                };
                const err = codedError(
                    codeByStatus[verifyRes.status] || (verifyRes.status >= 500 ? "VERIFY_SERVER_ERROR" : "VERIFY_FAILED"),
                    (verifyData && verifyData.error) || "Verifikasi keamanan gagal."
                );
                err.status = verifyRes.status;
                throw err;
            }
        }

        // 3. Firebase Authentication
        const remember = document.getElementById("rememberMe").checked;
        const persistence = remember
            ? firebase.auth.Auth.Persistence.LOCAL
            : firebase.auth.Auth.Persistence.SESSION;

        await auth.setPersistence(persistence);
        const credential = await auth.signInWithEmailAndPassword(account.email, password);

        // 4. Verifikasi Akses Admin
        if (!isAdminUser(credential.user)) {
            await auth.signOut();
            throw new Error("AUTH_ACCOUNT_NOT_ALLOWED");
        }

        clearAdminLastActivity(credential.user.uid);

        // 5. Sukses
        window.location.replace("/");
        
    } catch (err) {
        // Detail teknis hanya untuk console — user melihat versi manusiawinya.
        console.error("Login Error:", (err && err.code) || "", err);

        errorBox.textContent = humanizeLoginError(err);

        // 6. Reset Turnstile agar user bisa mencoba lagi
        if (window.turnstile) {
            window.turnstile.reset();
            turnstileToken = null;
        }
        
        setLoginBusy(false);
    }
});
