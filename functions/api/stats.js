// Cloudflare Pages Function: /api/stats
// GET  /api/stats            -> ringkasan kunjungan situs (Cloudflare RUM)
// GET  /api/stats?popular=1  -> jumlah view per game (filter Populer di Home)
// POST /api/stats            -> catat 1 view game dari js/traffic.js

const GRAPHQL_ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
const GAME_VIEW_PREFIX = "game_view:";
const GAME_VIEW_MAX = 1_000_000_000;
const GAME_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const POPULAR_CACHE_CONTROL = "public, max-age=30, s-maxage=60, stale-while-revalidate=120";
const SITE_STATS_CACHE_CONTROL = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";

function jsonResponse(data, status = 200, headers = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...headers
        }
    });
}

function toCount(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function gqlString(value) {
    return JSON.stringify(String(value || ""));
}

function jakartaDateKey(date = new Date()) {
    // WIB selalu UTC+07:00 (tidak ada DST).
    return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function shiftDateKey(dateKey, days) {
    const date = new Date(`${dateKey}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function buildSiteStatsQuery(env, todayKey) {
    const yesterdayKey = shiftDateKey(todayKey, -1);
    const monthStartKey = shiftDateKey(todayKey, -29);
    const scope = env.CF_SITE_TAG
        ? `siteTag: ${gqlString(env.CF_SITE_TAG)}`
        : `requestHost: "emuzone.my.id"`;
    const group = (start, end) => `rumPageloadEventsAdaptiveGroups(
        limit: 1
        filter: { date_geq: "${start}", date_leq: "${end}", ${scope} }
    ) {
        count
        sum { visits }
    }`;

    return `query {
        viewer {
            accounts(filter: { accountTag: ${gqlString(env.CF_ACCOUNT_ID)} }) {
                today: ${group(todayKey, todayKey)}
                yesterday: ${group(yesterdayKey, yesterdayKey)}
                month: ${group(monthStartKey, todayKey)}
            }
        }
    }`;
}

async function fetchSiteStats(env) {
    if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) {
        throw new Error("missing_cloudflare_config");
    }

    const todayKey = jakartaDateKey();
    const response = await fetch(GRAPHQL_ENDPOINT, {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${env.CF_API_TOKEN}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ query: buildSiteStatsQuery(env, todayKey) })
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || (Array.isArray(payload.errors) && payload.errors.length)) {
        throw new Error("cloudflare_graphql_failed");
    }

    const account = payload.data?.viewer?.accounts?.[0];
    if (!account) throw new Error("cloudflare_account_unavailable");

    const readGroup = alias => {
        const group = account[alias]?.[0];
        return {
            visits: toCount(group?.sum?.visits),
            pageviews: toCount(group?.count)
        };
    };

    const today = readGroup("today");
    const yesterday = readGroup("yesterday");
    const month = readGroup("month");

    // visits/pageviews dipertahankan untuk kompatibilitas consumer lama.
    return {
        visits: month.visits,
        pageviews: month.pageviews,
        today,
        yesterday,
        month
    };
}

function getStatsKv(env) {
    const kv = env && (env.STATS_KV || env.RATE_LIMIT_KV);
    return kv
        && typeof kv.get === "function"
        && typeof kv.put === "function"
        && typeof kv.list === "function"
        ? kv
        : null;
}

async function listAllKeys(kv, prefix) {
    const keys = [];
    let cursor;

    // Batasi loop supaya request tidak pernah menggantung tanpa akhir.
    for (let page = 0; page < 20; page++) {
        const options = { prefix, limit: 1000 };
        if (cursor) options.cursor = cursor;

        const result = await kv.list(options);
        keys.push(...(result.keys || []));

        if (result.list_complete || !result.cursor) break;
        cursor = result.cursor;
    }

    return keys;
}

async function readPopularGames(env) {
    const kv = getStatsKv(env);
    if (!kv) return { games: {}, available: false };

    const keys = await listAllKeys(kv, GAME_VIEW_PREFIX);
    const games = {};

    await Promise.all(keys.map(async key => {
        const slug = String(key.name || "").slice(GAME_VIEW_PREFIX.length);
        if (!slug) return;

        let views = Number(key.metadata?.views);
        if (!Number.isFinite(views)) {
            const raw = await kv.get(key.name);
            views = Number(raw);
        }

        views = Math.max(0, Math.floor(Number.isFinite(views) ? views : 0));
        if (views > 0) games[slug] = views;
    }));

    return { games, available: true };
}

async function recordGameView(request, env) {
    const kv = getStatsKv(env);
    if (!kv) {
        return jsonResponse({ ok: false, error: "stats_storage_unavailable" }, 503);
    }

    const origin = request.headers.get("Origin");
    if (origin) {
        try {
            if (new URL(origin).origin !== new URL(request.url).origin) {
                return jsonResponse({ ok: false, error: "forbidden_origin" }, 403);
            }
        } catch (error) {
            return jsonResponse({ ok: false, error: "forbidden_origin" }, 403);
        }
    }

    const rawBody = await request.text();
    if (rawBody.length > 2048) {
        return jsonResponse({ ok: false, error: "payload_too_large" }, 413);
    }

    let body;
    try {
        body = JSON.parse(rawBody || "{}");
    } catch (error) {
        return jsonResponse({ ok: false, error: "invalid_json" }, 400);
    }

    const slug = typeof body?.slug === "string" ? body.slug.trim() : "";
    if (!GAME_SLUG_PATTERN.test(slug)) {
        return jsonResponse({ ok: false, error: "invalid_slug" }, 400);
    }

    const key = GAME_VIEW_PREFIX + slug;
    const current = Math.max(0, parseInt(await kv.get(key), 10) || 0);
    const views = Math.min(current + 1, GAME_VIEW_MAX);

    await kv.put(key, String(views), { metadata: { views } });

    return jsonResponse({ ok: true, slug, views });
}

export async function onRequestGet(context) {
    const { request, env } = context;
    const url = new URL(request.url);

    if (url.searchParams.get("popular") === "1") {
        try {
            const popular = await readPopularGames(env);
            return jsonResponse(
                { games: popular.games, available: popular.available },
                200,
                { "Cache-Control": POPULAR_CACHE_CONTROL }
            );
        } catch (error) {
            console.error("Popular stats error:", error);
            return jsonResponse({ games: {}, available: false });
        }
    }

    try {
        const stats = await fetchSiteStats(env);
        return jsonResponse(stats, 200, { "Cache-Control": SITE_STATS_CACHE_CONTROL });
    } catch (error) {
        console.error("Site stats error:", error);
        // Status non-2xx membuat dashboard admin memakai fallback Firestore.
        return jsonResponse({ error: "stats_unavailable" }, 502);
    }
}

export async function onRequestPost(context) {
    try {
        return await recordGameView(context.request, context.env);
    } catch (error) {
        console.error("Record game view error:", error);
        return jsonResponse({ ok: false, error: "stats_write_failed" }, 500);
    }
}
