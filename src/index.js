// Lynchshire Worker: public content API, photo serving from R2, and the /admin CMS API.
//
//   GET  /api/content               public: settings, family members, gallery photos
//   GET  /media/<key>               public: an uploaded image from R2
//   /api/admin/*                    signed-in editors only (see ADMIN routes below)
//
// The admin password is the Worker secret ADMIN_PASSWORD:
//   npx wrangler secret put ADMIN_PASSWORD

const SETTINGS = {
  tagline: 60,
  intro: 300,
  family_intro: 200,
  gallery_intro: 200,
  contact_email: 120,
};
const LIMITS = { name: 60, role: 60, bio: 400, caption: 200 };
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" };
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const SESSION_COOKIE = "ls_session";
const SESSION_DAYS = 30;
const MEDIA_KEY = /^(photos|members)\/[0-9a-f-]{36}\.(jpg|webp|png)$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // ---- Security: enforce HTTPS ----
    if (request.headers.get("x-forwarded-proto") !== "https") {
      const httpsUrl = `https://${url.host}${url.pathname}${url.search}`;
      return Response.redirect(httpsUrl, 301);
    }

    try {
      if (path === "/api/content" && request.method === "GET") return json(await loadContent(env));
      if (path.startsWith("/media/") && request.method === "GET") return serveMedia(env, path.slice(7));
      if (path.startsWith("/api/admin/")) return await handleAdmin(request, env, path.slice(11));
      if (path.startsWith("/api/")) return json({ error: "Not found." }, 404);
      return env.ASSETS.fetch(request);
    } catch (err) {
      if (err instanceof UserError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Something went wrong on the server. Please try again." }, 500);
    }
  },
};

class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

// ---------- Public ----------

async function loadContent(env) {
  const [settings, members, photos] = await env.DB.batch([
    env.DB.prepare("SELECT key, value FROM settings"),
    env.DB.prepare("SELECT id, name, role, bio, photo_key FROM members ORDER BY sort, id"),
    env.DB.prepare("SELECT id, photo_key, caption, width, height FROM photos ORDER BY sort, id"),
  ]);
  return {
    settings: Object.fromEntries(settings.results.map((r) => [r.key, r.value])),
    members: members.results,
    photos: photos.results,
  };
}

async function serveMedia(env, key) {
  if (!MEDIA_KEY.test(key)) return new Response("Not found", { status: 404 });
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  // Keys are random and never reused, so the file at a key never changes.
  headers.set("cache-control", "public, max-age=31536000, immutable");
  return new Response(obj.body, { headers });
}

// ---------- Admin ----------

async function handleAdmin(request, env, route) {
  const method = request.method;

  if (route === "login" && method === "POST") return login(request, env);
  if (route === "logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });

  const signedIn = await isSignedIn(request, env);
  if (route === "session" && method === "GET") return json({ signedIn, passwordSet: !!env.ADMIN_PASSWORD });
  if (!signedIn) throw new UserError("Please sign in again — your session has ended.", 401);
  // Every change must come from the admin page's own scripts (blocks cross-site form posts).
  if (method !== "GET" && request.headers.get("x-lynchshire-admin") !== "1") throw new UserError("Request refused.", 403);

  const parts = route.split("/"); // e.g. ["members", "3", "photo"]
  const id = parts[1] ? Number(parts[1]) : null;
  if (parts[1] && !Number.isInteger(id)) throw new UserError("Not found.", 404);

  // Site text
  if (route === "settings" && method === "PUT") return saveSettings(request, env);

  // Family members
  if (parts[0] === "members") {
    if (!id && method === "POST") return createMember(request, env);
    if (id && parts.length === 2 && method === "PUT") return updateMember(request, env, id);
    if (id && parts.length === 2 && method === "DELETE") return deleteMember(env, id);
    if (id && parts[2] === "photo" && method === "PUT") return setMemberPhoto(request, env, id);
    if (id && parts[2] === "photo" && method === "DELETE") return removeMemberPhoto(env, id);
  }

  // Gallery photos
  if (parts[0] === "photos") {
    if (!id && method === "POST") return uploadPhoto(request, env, new URL(request.url));
    if (id && method === "PUT") return updatePhoto(request, env, id);
    if (id && method === "DELETE") return deletePhoto(env, id);
  }

  // Reordering: { type: "members" | "photos", ids: [3, 1, 2] }
  if (route === "order" && method === "PUT") return saveOrder(request, env);

  throw new UserError("Not found.", 404);
}

// ---- Security: simple in‑memory rate limiting for login attempts ----
const loginAttempts = new Map(); // ip -> { count, firstAttempt }
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes

async function login(request, env) {
  if (!env.ADMIN_PASSWORD) {
    throw new UserError("No admin password has been set yet. Run: npx wrangler secret put ADMIN_PASSWORD", 503);
  }
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
  const now = Date.now();
  const record = loginAttempts.get(ip) || { count: 0, firstAttempt: now };
  if (now - record.firstAttempt > WINDOW_MS) {
    // reset window
    record.count = 0;
    record.firstAttempt = now;
  }
  if (record.count >= MAX_ATTEMPTS) {
    // Too many attempts
    throw new UserError("Too many login attempts. Please try again later.", 429);
  }
  record.count++;
  loginAttempts.set(ip, record);

  const { password } = await readJson(request);
  const ok = typeof password === "string" && (await safeEqual(password, env.ADMIN_PASSWORD));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    throw new UserError("That password isn't right. Please try again.", 401);
  }
  const expires = Date.now() + SESSION_DAYS * 86400 * 1000;
  const token = `${expires}.${await sign(String(expires), env.ADMIN_PASSWORD)}`;
  return json({ ok: true }, 200, { "set-cookie": cookie(token, SESSION_DAYS * 86400) });
}

function cookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

async function isSignedIn(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const match = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  if (!match) return false;
  const [expires, sig] = match[1].split(".");
  if (!expires || !sig || Number(expires) < Date.now()) return false;
  return safeEqual(sig, await sign(expires, env.ADMIN_PASSWORD));
}

// The session is signed with the password, so changing the password signs everyone out.
async function sign(data, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new UserError("The request was not valid JSON.");
  }
}

function text(value, field, max, { required = false } = {}) {
  const v = typeof value === "string" ? value.trim() : "";
  if (required && !v) throw new UserError(`${field} can't be empty.`);
  if (v.length > max) throw new UserError(`${field} is too long (${v.length}/${max} characters).`);
  return v;
}

// Simple sanitisation to prevent HTML injection
function sanitize(str) {
  return str.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
    }
  });
}

// --- settings ---

async function saveSettings(request, env) {
  const body = await readJson(request);
  const stmts = [];
  for (const [key, max] of Object.entries(SETTINGS)) {
    if (!(key in body)) continue;
    let value = text(body[key], key.replace("_", " "), max);
    if (key === "contact_email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new UserError("The contact email doesn't look like an email address.");
    }
    value = sanitize(value);
    stmts.push(env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return json({ ok: true });
}

// --- members ---

function memberFields(body) {
  return {
    name: sanitize(text(body.name, "Name", LIMITS.name, { required: true })),
    role: sanitize(text(body.role, "Role", LIMITS.role)),
    bio: sanitize(text(body.bio, "About", LIMITS.bio)),
  };
}

async function getMember(env, id) {
  const m = await env.DB.prepare("SELECT id, name, role, bio, photo_key FROM members WHERE id = ?").bind(id).first();
  if (!m) throw new UserError("That family member no longer exists.", 404);
  return m;
}

async function createMember(request, env) {
  const f = memberFields(await readJson(request));
  const row = await env.DB.prepare(
    "INSERT INTO members (name, role, bio, sort) VALUES (?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM members)) RETURNING id, name, role, bio, photo_key"
  ).bind(f.name, f.role, f.bio).first();
  return json(row, 201);
}

async function updateMember(request, env, id) {
  const f = memberFields(await readJson(request));
  await getMember(env, id);
  await env.DB.prepare("UPDATE members SET name = ?, role = ?, bio = ? WHERE id = ?").bind(f.name, f.role, f.bio, id).run();
  return json(await getMember(env, id));
}

async function deleteMember(env, id) {
  const m = await getMember(env, id);
  await env.DB.prepare("DELETE FROM members WHERE id = ?").bind(id).run();
  if (m.photo_key) await env.MEDIA.delete(m.photo_key);
  return json({ ok: true });
}

async function setMemberPhoto(request, env, id) {
  const m = await getMember(env, id);
  const key = await storeImage(request, env, "members");
  await env.DB.prepare("UPDATE members SET photo_key = ? WHERE id = ?").bind(key, id).run();
  if (m.photo_key) await env.MEDIA.delete(m.photo_key);
  return json(await getMember(env, id));
}

async function removeMemberPhoto(env, id) {
  const m = await getMember(env, id);
  await env.DB.prepare("UPDATE members SET photo_key = NULL WHERE id = ?").bind(id).run();
  if (m.photo_key) await env.MEDIA.delete(m.photo_key);
  return json(await getMember(env, id));
}

// --- photos ---

async function storeImage(request, env, folder) {
  const type = (request.headers.get("content-type") || "").split(";")[0].trim();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new UserError("Photos must be JPEG, PNG or WebP images.", 415);
  const body = await request.arrayBuffer();
  if (!body.byteLength) throw new UserError("The photo was empty.");
  if (body.byteLength > MAX_IMAGE_BYTES) throw new UserError("That photo is too large (8 MB max).", 413);
  const key = `${folder}/${crypto.randomUUID()}.${ext}`;
  await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } });
  return key;
}

async function uploadPhoto(request, env, url) {
  const width = Number(url.searchParams.get("w")) || null;
  const height = Number(url.searchParams.get("h")) || null;
  const rawCaption = url.searchParams.get("caption") || "";
  const caption = sanitize(text(rawCaption, "Caption", LIMITS.caption));
  const key = await storeImage(request, env, "photos");
  const row = await env.DB.prepare(
    "INSERT INTO photos (photo_key, caption, width, height, sort) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM photos)) RETURNING id, photo_key, caption, width, height"
  ).bind(key, caption, width, height).first();
  return json(row, 201);
}

async function updatePhoto(request, env, id) {
  const rawCaption = (await readJson(request)).caption;
  const caption = sanitize(text(rawCaption, "Caption", LIMITS.caption));
  const row = await env.DB.prepare("UPDATE photos SET caption = ? WHERE id = ? RETURNING id, photo_key, caption, width, height").bind(caption, id).first();
  if (!row) throw new UserError("That photo no longer exists.", 404);
  return json(row);
}

async function deletePhoto(env, id) {
  const row = await env.DB.prepare("DELETE FROM photos WHERE id = ? RETURNING photo_key").bind(id).first();
  if (!row) throw new UserError("That photo no longer exists.", 404);
  await env.MEDIA.delete(row.photo_key);
  return json({ ok: true });
}

async function saveOrder(request, env) {
  const { type, ids } = await readJson(request);
  const table = { members: "members", photos: "photos" }[type];
  if (!table || !Array.isArray(ids) || !ids.every(Number.isInteger)) throw new UserError("Invalid order.");
  await env.DB.batch(ids.map((id, i) => env.DB.prepare(`UPDATE ${table} SET sort = ? WHERE id = ?`).bind(i + 1, id)));
  return json({ ok: true });
}

