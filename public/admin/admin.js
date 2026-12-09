// Lynchshire Editor — talks to /api/admin/* on the Worker.
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let members = [];
let photos = [];

// ---------- API helpers ----------

async function api(path, { method = "GET", body, headers = {} } = {}) {
  const isJson = body && !(body instanceof Blob);
  const res = await fetch(`/api/admin/${path}`, {
    method,
    credentials: "same-origin",
    headers: { "x-lynchshire-admin": "1", ...(isJson ? { "content-type": "application/json" } : {}), ...headers },
    body: isJson ? JSON.stringify(body) : body,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "login") showLogin();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

let toastTimer;
function toast(message, kind = "ok") {
  const t = $("#toast");
  t.textContent = message;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = "toast"), kind === "error" ? 6000 : 2600);
}

// Adds a live "12 / 60" counter under every text box that has a limit.
function addCounters(root) {
  $$("input[maxlength], textarea[maxlength]", root).forEach((input) => {
    if (input.dataset.counted) return;
    input.dataset.counted = "1";
    const c = document.createElement("span");
    c.className = "counter";
    const update = () => {
      c.textContent = `${input.value.length} / ${input.maxLength}`;
      c.classList.toggle("near", input.value.length > input.maxLength * 0.9);
    };
    input.addEventListener("input", update);
    input.after(c);
    update();
  });
}

// Shrinks an image in the browser before upload. square=true crops a centered square.
async function prepareImage(file, { maxSide = 2000, square = false } = {}) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw new Error(`“${file.name}” isn't a JPEG, PNG or WebP image.`);
  }
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  let sx = 0, sy = 0, sw = bitmap.width, sh = bitmap.height;
  if (square) {
    const side = Math.min(sw, sh);
    sx = (sw - side) / 2;
    sy = (sh - side) / 2;
    sw = sh = side;
  }
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.round(sw * scale), h = Math.round(sh * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, w, h);
  bitmap.close();
  let blob = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.85));
  if (!blob || blob.type !== "image/webp") blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.88));
  return { blob, width: w, height: h };
}

// ---------- Sign in ----------

function showLogin() {
  $("#app-view").hidden = true;
  $("#login-view").hidden = false;
  $("#password").focus();
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#login-error");
  err.hidden = true;
  const btn = e.submitter;
  btn.disabled = true;
  try {
    await api("login", { method: "POST", body: { password: $("#password").value } });
    $("#password").value = "";
    await startApp();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
  }
});

$("#logout").addEventListener("click", async () => {
  await api("logout", { method: "POST" }).catch(() => {});
  showLogin();
});

// ---------- Tabs ----------

$$(".tabs [data-tab]").forEach((tab) =>
  tab.addEventListener("click", () => {
    $$(".tabs [data-tab]").forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
    $$(".panel").forEach((p) => (p.hidden = p.id !== `tab-${tab.dataset.tab}`));
  })
);

// ---------- Family members ----------

function renderMembers() {
  const list = $("#member-list");
  list.replaceChildren(...members.map(memberCard));
  $("#member-empty").hidden = members.length > 0;
}

function memberCard(m) {
  const form = $("#member-template").content.firstElementChild.cloneNode(true);
  const uid = `m${m.id ?? "new"}`;
  $$(".field", form).forEach((f, i) => {
    const input = $("input, textarea", f);
    input.id = `${uid}-${i}`;
    $("label", f).htmlFor = input.id;
  });
  form.elements.name.value = m.name || "";
  form.elements.role.value = m.role || "";
  form.elements.bio.value = m.bio || "";
  addCounters(form);

  const preview = $(".avatar-preview", form);
  const paintPhoto = () => {
    preview.replaceChildren();
    if (m.photo_key) {
      const img = document.createElement("img");
      img.src = `/media/${m.photo_key}`;
      img.alt = "";
      preview.append(img);
    } else {
      preview.textContent = (form.elements.name.value.trim()[0] || "?").toUpperCase();
    }
    $("[data-photo-label]", form).textContent = m.photo_key ? "Change photo" : "Add photo";
    $("[data-remove-photo]", form).hidden = !m.photo_key;
    const photoBtn = $("[data-photo-input]", form).closest("label");
    photoBtn.classList.toggle("disabled", !m.id);
    photoBtn.title = m.id ? "" : "Save the card first, then add a photo";
  };
  paintPhoto();
  form.elements.name.addEventListener("input", () => { if (!m.photo_key) paintPhoto(); });

  const note = $(".saved-note", form);
  form.addEventListener("input", () => (note.textContent = "Unsaved changes"));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { name: form.elements.name.value, role: form.elements.role.value, bio: form.elements.bio.value };
    try {
      const saved = m.id
        ? await api(`members/${m.id}`, { method: "PUT", body })
        : await api("members", { method: "POST", body });
      const wasNew = !m.id;
      Object.assign(m, saved);
      note.textContent = "Saved ✓";
      toast(`${m.name} saved — it's live on the site.`);
      if (wasNew) renderMembers();
    } catch (ex) {
      toast(ex.message, "error");
    }
  });

  $("[data-photo-input]", form).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (!m.id) return toast("Save this card first, then add a photo.", "error");
    try {
      toast("Uploading photo…", "info");
      const { blob } = await prepareImage(file, { maxSide: 600, square: true });
      Object.assign(m, await api(`members/${m.id}/photo`, { method: "PUT", body: blob, headers: { "content-type": blob.type } }));
      paintPhoto();
      toast("Photo updated.");
    } catch (ex) {
      toast(ex.message, "error");
    }
  });

  $("[data-remove-photo]", form).addEventListener("click", async () => {
    if (!confirm(`Remove ${m.name}'s photo? Their card will show their initial instead.`)) return;
    try {
      Object.assign(m, await api(`members/${m.id}/photo`, { method: "DELETE" }));
      paintPhoto();
      toast("Photo removed.");
    } catch (ex) {
      toast(ex.message, "error");
    }
  });

  $$("[data-move]", form).forEach((b) => b.addEventListener("click", () => move("members", members, m, Number(b.dataset.move), renderMembers)));

  $("[data-delete]", form).addEventListener("click", async () => {
    if (m.id && !confirm(`Delete ${m.name || "this card"}? This removes the card and its photo from the site and can't be undone.`)) return;
    try {
      if (m.id) await api(`members/${m.id}`, { method: "DELETE" });
      members = members.filter((x) => x !== m);
      renderMembers();
      toast("Card deleted.");
    } catch (ex) {
      toast(ex.message, "error");
    }
  });

  if (!m.id) $$("[data-move]", form).forEach((b) => (b.disabled = true));
  return form;
}

$("#add-member").addEventListener("click", () => {
  if (members.some((m) => !m.id)) return toast("Finish and save the new card first.", "error");
  members.push({ id: null, name: "", role: "", bio: "", photo_key: null });
  renderMembers();
  const last = $("#member-list").lastElementChild;
  last.scrollIntoView({ behavior: "smooth", block: "center" });
  last.elements.name.focus();
});

// ---------- Ordering (shared) ----------

async function move(type, list, item, dir, rerender) {
  const saved = list.filter((x) => x.id);
  const i = saved.indexOf(item), j = i + dir;
  if (i < 0 || j < 0 || j >= saved.length) return;
  [saved[i], saved[j]] = [saved[j], saved[i]];
  const unsaved = list.filter((x) => !x.id);
  list.splice(0, list.length, ...saved, ...unsaved);
  rerender();
  try {
    await api("order", { method: "PUT", body: { type, ids: saved.map((x) => x.id) } });
  } catch (ex) {
    toast(ex.message, "error");
  }
}

// ---------- Gallery ----------

function renderPhotos() {
  $("#photo-list").replaceChildren(...photos.map(photoCard));
  $("#photo-empty").hidden = photos.length > 0;
}

function photoCard(p) {
  const card = $("#photo-template").content.firstElementChild.cloneNode(true);
  const img = $("img", card);
  img.src = `/media/${p.photo_key}`;
  img.alt = p.caption || "";
  const input = card.querySelector("input[name=caption]");
  input.id = `p${p.id}-caption`;
  $("label", card).htmlFor = input.id;
  input.value = p.caption || "";
  addCounters(card);
  input.addEventListener("change", async () => {
    try {
      Object.assign(p, await api(`photos/${p.id}`, { method: "PUT", body: { caption: input.value } }));
      img.alt = p.caption;
      toast("Caption saved.");
    } catch (ex) {
      toast(ex.message, "error");
    }
  });
  $$("[data-move]", card).forEach((b) => b.addEventListener("click", () => move("photos", photos, p, Number(b.dataset.move), renderPhotos)));
  $("[data-delete]", card).addEventListener("click", async () => {
    if (!confirm("Delete this photo from the gallery? This can't be undone.")) return;
    try {
      await api(`photos/${p.id}`, { method: "DELETE" });
      photos = photos.filter((x) => x !== p);
      renderPhotos();
      toast("Photo deleted.");
    } catch (ex) {
      toast(ex.message, "error");
    }
  });
  return card;
}

async function uploadFiles(files) {
  const status = $("#upload-status");
  const list = [...files];
  let done = 0, failed = 0;
  for (const file of list) {
    status.textContent = `Uploading ${done + failed + 1} of ${list.length}: ${file.name}…`;
    try {
      const { blob, width, height } = await prepareImage(file);
      const row = await api(`photos?w=${width}&h=${height}`, { method: "POST", body: blob, headers: { "content-type": blob.type } });
      photos.push(row);
      renderPhotos();
      done++;
    } catch (ex) {
      failed++;
      toast(`${file.name}: ${ex.message}`, "error");
    }
  }
  status.textContent = failed
    ? `Added ${done} photo${done === 1 ? "" : "s"}; ${failed} couldn't be uploaded.`
    : `Added ${done} photo${done === 1 ? "" : "s"}. Add captions below if you like.`;
}

$("#photo-input").addEventListener("change", (e) => {
  uploadFiles(e.target.files);
  e.target.value = "";
});
const dz = $("#dropzone");
["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove("over")));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  uploadFiles(e.dataTransfer.files);
});

// ---------- Site text ----------

$("#settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    await api("settings", { method: "PUT", body });
    toast("Site text saved — it's live on the site.");
  } catch (ex) {
    toast(ex.message, "error");
  }
});

// ---------- Start ----------

async function startApp() {
  const content = await fetch("/api/content").then((r) => r.json());
  members = content.members;
  photos = content.photos;
  const form = $("#settings-form");
  for (const [k, v] of Object.entries(content.settings)) if (form.elements[k]) form.elements[k].value = v;
  addCounters(form);
  renderMembers();
  renderPhotos();
  $("#login-view").hidden = true;
  $("#app-view").hidden = false;
}

(async () => {
  try {
    const s = await api("session");
    if (s.signedIn) return startApp();
    if (!s.passwordSet) {
      $("#login-error").textContent = "No editor password has been set yet. Run: npx wrangler secret put ADMIN_PASSWORD";
      $("#login-error").hidden = false;
    }
  } catch {}
  showLogin();
})();
