// Cloudflare Pages Function: /api/feedback
// Menangani Request Game dan Report Masalah.
// Dilengkapi verifikasi Cloudflare Turnstile, validasi input, idempotency, dan rate limiting.

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_ACTION = "feedback";
const TURNSTILE_TIMEOUT_MS = 10000;

const MAX_BODY_BYTES = 16 * 1024;
const FIRESTORE_TIMEOUT_MS = 10000;
const TELEGRAM_TIMEOUT_MS = 8000;

const IDEMPOTENCY_TTL_SECONDS = 300;
const RATE_LIMIT = {
    request: { attemptMax: 20, submitMax: 5, windowMs: 10 * 60 * 1000 },
    report: { attemptMax: 20, submitMax: 10, windowMs: 10 * 60 * 1000 }
};

// Sama dengan daftar platform aktif di js/script.js (CONSOLE_LIST).
const SUPPORTED_PLATFORMS = [
    "PS1", "PS2", "PS3", "PSP", "PS Vita",
    "NES", "SNES", "Game Boy", "Game Boy Color", "Game Boy Advance",
    "Nintendo DS", "Nintendo 3DS", "Nintendo 64", "GameCube", "Wii", "Wii U", "Nintendo Switch",
    "Master System", "Game Gear", "Mega Drive / Genesis", "Sega Saturn", "Dreamcast",
    "Arcade", "Neo Geo",
    "Gamehub", "Joiplay", "PC", "Android"
];

const REPORT_CATEGORIES = ["broken_link", "not_playable", "wrong_info", "other"];
const CATEGORY_LABELS = {
    broken_link: "Link rusak",
    not_playable: "Tidak bisa dimainkan",
    wrong_info: "Informasi salah",
    other: "Lainnya"
};

const PLATFORM_LOOKUP = new Map(
    SUPPORTED_PLATFORMS.map(platform => [platform.toLocaleLowerCase("id-ID"), platform])
);

// Fallback in-memory: hanya berlaku per isolate Worker, bukan rate limit global.
// Gunakan binding KV RATE_LIMIT_KV agar rate limit berlaku lintas isolate/edge.
const memoryRateLimit = new Map();
const memoryIdempotency = new Map();

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...extraHeaders
        }
    });
}

function getClientIp(request) {
    const raw = request.headers.get("cf-connecting-ip") || "unknown";
    return raw.trim().slice(0, 64) || "unknown";
}

function getKv(env) {
    return env && env.RATE_LIMIT_KV && typeof env.RATE_LIMIT_KV.get === "function"
        && typeof env.RATE_LIMIT_KV.put === "function"
        ? env.RATE_LIMIT_KV
        : null;
}

function cleanSingleLine(value) {
    if (typeof value !== "string") return "";
    return value
        .replace(/[\u0000-\u001F\u007F]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function cleanMultiline(value) {
    if (typeof value !== "string") return "";
    return value
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function escapeTgHtml(text) {
    if (!text) return "-";
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function validateName(body) {
    if (body.name !== undefined && body.name !== null && typeof body.name !== "string") {
        throw new HttpError(400, "Nama pengirim tidak valid.");
    }
    const name = cleanSingleLine(body.name);
    if (name.length > 80) throw new HttpError(400, "Nama pengirim maksimal 80 karakter.");
    return name || "Anonim";
}

function validatePayload(type, body) {
    if (type === "request") {
        const title = cleanSingleLine(body.title);
        if (!title) throw new HttpError(400, "Nama game wajib diisi.");
        if (title.length > 160) throw new HttpError(400, "Nama game maksimal 160 karakter.");

        const platformRaw = cleanSingleLine(body.platform);
        if (!platformRaw) throw new HttpError(400, "Platform wajib dipilih.");
        const platform = PLATFORM_LOOKUP.get(platformRaw.toLocaleLowerCase("id-ID"));
        if (!platform) throw new HttpError(400, "Platform yang dipilih tidak didukung.");

        const message = cleanMultiline(body.message);
        if (message.length > 2000) throw new HttpError(400, "Pesan tambahan maksimal 2000 karakter.");

        return {
            title,
            platform,
            name: validateName(body),
            message
        };
    }

    const gameTitle = cleanSingleLine(body.gameTitle);
    if (!gameTitle) throw new HttpError(400, "Nama game yang dilaporkan wajib diisi.");
    if (gameTitle.length > 200) throw new HttpError(400, "Nama game maksimal 200 karakter.");

    const category = cleanSingleLine(body.category);
    if (!REPORT_CATEGORIES.includes(category)) {
        throw new HttpError(400, "Jenis masalah wajib dipilih.");
    }

    const message = cleanMultiline(body.message);
    if (!message) throw new HttpError(400, "Deskripsi tambahan wajib diisi.");
    if (message.length > 2000) throw new HttpError(400, "Deskripsi tambahan maksimal 2000 karakter.");

    const gameSlug = cleanSingleLine(body.gameSlug);
    if (gameSlug.length > 160) throw new HttpError(400, "Data halaman tidak valid.");
    const gameConsole = cleanSingleLine(body.gameConsole);
    if (gameConsole.length > 80) throw new HttpError(400, "Data platform tidak valid.");

    return {
        gameTitle,
        category,
        gameSlug: gameSlug || "-",
        gameConsole: gameConsole || "-",
        name: validateName(body),
        message
    };
}

function cleanupMemoryStore(store, now) {
    if (store.size < 500) return;
    for (const [key, value] of store) {
        if (!value || value.expiresAt <= now) store.delete(key);
    }
}

async function consumeRateLimit(env, bucket, type, ip, max, windowMs) {
    const now = Date.now();
    const windowStart = now - windowMs;
    const retryAfterFrom = timestamps => {
        const oldest = Math.min(...timestamps);
        return Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    };

    const kv = getKv(env);
    if (kv) {
        // Prefix v2: memisahkan bucket dari implementasi rate limit sebelumnya.
        const key = `feedback_v2_rl:${bucket}:${type}:${ip}`;
        try {
            const raw = await kv.get(key);
            let timestamps = [];
            try {
                const parsed = raw ? JSON.parse(raw) : [];
                if (Array.isArray(parsed)) {
                    timestamps = parsed.filter(value => typeof value === "number" && value > windowStart);
                }
            } catch {
                timestamps = [];
            }
            if (timestamps.length >= max) {
                return { allowed: false, retryAfter: retryAfterFrom(timestamps) };
            }
            timestamps.push(now);
            await kv.put(key, JSON.stringify(timestamps), {
                expirationTtl: Math.ceil(windowMs / 1000) + 60
            });
            return { allowed: true };
        } catch (err) {
            console.error("Rate limit KV error, memakai fallback in-memory:", err && err.name ? err.name : "unknown_error");
        }
    }

    cleanupMemoryStore(memoryRateLimit, now);
    const key = `${bucket}:${type}:${ip}`;
    const entry = memoryRateLimit.get(key);
    const timestamps = entry && entry.expiresAt > now
        ? entry.timestamps.filter(value => value > windowStart)
        : [];
    if (timestamps.length >= max) {
        return { allowed: false, retryAfter: retryAfterFrom(timestamps) };
    }
    timestamps.push(now);
    memoryRateLimit.set(key, {
        timestamps,
        expiresAt: now + windowMs
    });
    return { allowed: true };
}

async function claimIdempotency(env, ip, key) {
    const now = Date.now();
    const kv = getKv(env);
    const storageKey = `feedback_idem:${ip}:${key}`;

    if (kv) {
        try {
            const existing = await kv.get(storageKey);
            if (existing) return false;
            await kv.put(storageKey, "1", { expirationTtl: IDEMPOTENCY_TTL_SECONDS });
            return true;
        } catch (err) {
            console.error("Idempotency KV error, memakai fallback in-memory:", err && err.message);
        }
    }

    cleanupMemoryStore(memoryIdempotency, now);
    const existing = memoryIdempotency.get(storageKey);
    if (existing && existing.expiresAt > now) return false;
    memoryIdempotency.set(storageKey, { expiresAt: now + IDEMPOTENCY_TTL_SECONDS * 1000 });
    return true;
}

async function releaseIdempotency(env, ip, key) {
    const storageKey = `feedback_idem:${ip}:${key}`;
    const kv = getKv(env);
    if (kv && typeof kv.delete === "function") {
        try {
            await kv.delete(storageKey);
        } catch (err) {
            console.error("Gagal menghapus idempotency key:", err && err.message);
        }
    }
    memoryIdempotency.delete(storageKey);
}

async function verifyTurnstile(env, token, ip) {
    if (!env.TURNSTILE_SECRET_KEY) {
        console.error("TURNSTILE_SECRET_KEY belum dikonfigurasi.");
        return {
            ok: false,
            status: 503,
            error: "Layanan verifikasi keamanan sedang tidak tersedia. Coba lagi nanti."
        };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);
    try {
        const form = new URLSearchParams({
            secret: env.TURNSTILE_SECRET_KEY,
            response: token
        });
        if (ip && ip !== "unknown") form.set("remoteip", ip);

        const verifyRes = await fetch(TURNSTILE_VERIFY_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: form,
            signal: controller.signal
        });

        if (!verifyRes.ok) {
            console.error("Turnstile siteverify HTTP error:", verifyRes.status);
            return {
                ok: false,
                status: 502,
                error: "Verifikasi keamanan gagal diproses. Coba lagi."
            };
        }

        let data = null;
        try {
            data = await verifyRes.json();
        } catch {
            data = null;
        }

        if (!data || data.success !== true) {
            if (data && Array.isArray(data["error-codes"])) {
                console.warn("Turnstile verification rejected:", data["error-codes"].join(","));
            }
            return {
                ok: false,
                status: 403,
                error: "Verifikasi keamanan gagal atau sudah kedaluwarsa. Silakan verifikasi ulang."
            };
        }

        if (data.action !== TURNSTILE_ACTION) {
            console.warn("Turnstile action mismatch.");
            return {
                ok: false,
                status: 403,
                error: "Verifikasi keamanan tidak valid. Silakan verifikasi ulang."
            };
        }

        return { ok: true };
    } catch (err) {
        const isTimeout = err && err.name === "AbortError";
        console.error("Turnstile verification error:", isTimeout ? "timeout" : "network_error");
        return {
            ok: false,
            status: isTimeout ? 504 : 502,
            error: isTimeout
                ? "Verifikasi keamanan terlalu lama. Coba lagi."
                : "Verifikasi keamanan tidak dapat diproses. Coba lagi."
        };
    } finally {
        clearTimeout(timer);
    }
}

async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function saveFeedback(env, type, data) {
    const collectionName = type === "report" ? "reports" : "requests";
    const firestoreUrl = `https://firestore.googleapis.com/v1/projects/emulator-games-id-bf695/databases/(default)/documents/${collectionName}`;

    const fields = {
        status: { stringValue: "pending" },
        name: { stringValue: data.name },
        message: { stringValue: data.message || "-" },
        createdAt: { timestampValue: new Date().toISOString() }
    };

    const safeName = escapeTgHtml(data.name);
    const safeMessage = escapeTgHtml(data.message || "-");
    let tgMessage = "";

    if (type === "request") {
        fields.title = { stringValue: data.title };
        fields.platform = { stringValue: data.platform };

        tgMessage = `📩 <b>REQUEST GAME BARU</b>
━━━━━━━━━━━━━━━━━━━━
🎮 <b>Game:</b> ${escapeTgHtml(data.title)}
🕹️ <b>Platform:</b> ${escapeTgHtml(data.platform)}
👤 <b>Oleh:</b> ${safeName}
━━━━━━━━━━━━━━━━━━━━
📝 <b>Pesan:</b>
<i>${safeMessage}</i>`;
    } else {
        fields.gameTitle = { stringValue: data.gameTitle };
        fields.gameSlug = { stringValue: data.gameSlug };
        fields.gameConsole = { stringValue: data.gameConsole };
        fields.category = { stringValue: data.category };

        const humanCategory = CATEGORY_LABELS[data.category] || data.category;

        tgMessage = `⚠️ <b>LAPORAN MASALAH</b>
━━━━━━━━━━━━━━━━━━━━
🎮 <b>Game:</b> ${escapeTgHtml(data.gameTitle)} (${escapeTgHtml(data.gameConsole)})
🔗 <b>Slug:</b> <code>${escapeTgHtml(data.gameSlug)}</code>
📌 <b>Kategori:</b> ${escapeTgHtml(humanCategory)}
👤 <b>Oleh:</b> ${safeName}
━━━━━━━━━━━━━━━━━━━━
📝 <b>Pesan:</b>
<i>${safeMessage}</i>`;
    }

    let fsRes;
    try {
        fsRes = await fetchWithTimeout(firestoreUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields })
        }, FIRESTORE_TIMEOUT_MS);
    } catch (err) {
        console.error("Firestore request failed:", err && err.name === "AbortError" ? "timeout" : "network_error");
        throw new Error("firestore_request_failed");
    }

    if (!fsRes.ok) {
        let detail = "";
        try {
            const errData = await fsRes.json();
            if (errData && errData.error) {
                detail = ` ${errData.error.status || "ERROR"}: ${String(errData.error.message || "").slice(0, 160)}`;
            }
        } catch {
            detail = "";
        }
        console.error("Firestore write rejected with status:", fsRes.status + detail);
        throw new Error("firestore_write_failed");
    }

    // Notifikasi Telegram bersifat best-effort: kegagalan tidak membatalkan data yang sudah tersimpan.
    if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ADMIN_ID) {
        try {
            const tgRes = await fetchWithTimeout(
                `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        chat_id: env.TELEGRAM_ADMIN_ID,
                        text: tgMessage,
                        parse_mode: "HTML"
                    })
                },
                TELEGRAM_TIMEOUT_MS
            );
            if (!tgRes.ok) {
                console.error("Telegram notification rejected with status:", tgRes.status);
            }
        } catch (err) {
            console.error("Gagal mengirim notifikasi Telegram:", err && err.name === "AbortError" ? "timeout" : "network_error");
        }
    }
}

export async function onRequestPost(context) {
    const { request, env } = context;
    let ip = "unknown";
    let idempotencyKey = null;
    let idempotencyClaimed = false;
    let completed = false;

    try {
        let rawBody;
        try {
            rawBody = await request.text();
        } catch {
            throw new HttpError(400, "Format permintaan tidak valid.");
        }
        if (rawBody.length > MAX_BODY_BYTES) {
            throw new HttpError(413, "Data yang dikirim terlalu besar.");
        }

        let body;
        try {
            body = JSON.parse(rawBody);
        } catch {
            throw new HttpError(400, "Format permintaan tidak valid.");
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw new HttpError(400, "Format permintaan tidak valid.");
        }

        const type = body.type === "request" || body.type === "report" ? body.type : null;
        if (!type) throw new HttpError(400, "Tipe permintaan tidak valid.");

        ip = getClientIp(request);

        if (body.idempotencyKey !== undefined && body.idempotencyKey !== null && body.idempotencyKey !== "") {
            if (typeof body.idempotencyKey !== "string") {
                throw new HttpError(400, "Permintaan tidak valid.");
            }
            const key = body.idempotencyKey.trim();
            if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
                throw new HttpError(400, "Permintaan tidak valid.");
            }
            idempotencyKey = key;
        }

        const data = validatePayload(type, body);
        const token = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";

        if (idempotencyKey) {
            const claimed = await claimIdempotency(env, ip, idempotencyKey);
            if (!claimed) {
                throw new HttpError(409, "Permintaan ini sudah diproses.");
            }
            idempotencyClaimed = true;
        }

        const limits = RATE_LIMIT[type];

        // Batas percobaan: menahan spam request mentah, tetapi tidak menghabiskan kuota submission.
        const attempt = await consumeRateLimit(env, "attempt", type, ip, limits.attemptMax, limits.windowMs);
        if (!attempt.allowed) {
            return jsonResponse(
                { success: false, error: "Terlalu banyak percobaan pengiriman. Coba lagi beberapa menit lagi." },
                429,
                { "Retry-After": String(attempt.retryAfter) }
            );
        }

        if (!token) {
            throw new HttpError(400, "Selesaikan verifikasi keamanan terlebih dahulu.");
        }
        if (token.length > 2048) {
            throw new HttpError(400, "Verifikasi keamanan tidak valid.");
        }

        const verification = await verifyTurnstile(env, token, ip);
        if (!verification.ok) {
            throw new HttpError(verification.status, verification.error);
        }

        // Kuota submission hanya dihitung setelah Turnstile berhasil diverifikasi.
        const rate = await consumeRateLimit(env, "submit", type, ip, limits.submitMax, limits.windowMs);
        if (!rate.allowed) {
            return jsonResponse(
                { success: false, error: "Terlalu banyak pengiriman. Coba lagi beberapa menit lagi." },
                429,
                { "Retry-After": String(rate.retryAfter) }
            );
        }

        await saveFeedback(env, type, data);
        completed = true;

        return jsonResponse({
            success: true,
            message: type === "request" ? "Request berhasil dikirim!" : "Laporan berhasil dikirim!"
        });
    } catch (err) {
        if (err instanceof HttpError) {
            return jsonResponse({ success: false, error: err.message }, err.status);
        }
        console.error("Feedback API internal error:", err && err.name ? err.name : "unknown_error");
        return jsonResponse(
            { success: false, error: "Terjadi kesalahan server. Coba lagi beberapa saat lagi." },
            500
        );
    } finally {
        if (idempotencyClaimed && idempotencyKey && !completed) {
            await releaseIdempotency(env, ip, idempotencyKey);
        }
    }
}
