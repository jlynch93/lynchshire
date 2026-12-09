// Fills the landing page from the CMS (GET /api/content) and runs the gallery viewer.
document.getElementById("year").textContent = new Date().getFullYear();

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function renderMembers(members) {
  const wrap = document.getElementById("family-cards");
  wrap.replaceChildren();
  document.getElementById("family-empty").hidden = members.length > 0;
  for (const m of members) {
    const card = el("article", "card");
    if (m.photo_key) {
      const img = el("img", "avatar avatar-photo");
      img.src = `/media/${m.photo_key}`;
      img.alt = m.name;
      img.loading = "lazy";
      card.append(img);
    } else {
      card.append(el("div", "avatar", (m.name.trim()[0] || "?").toUpperCase()));
    }
    card.append(el("h3", null, m.name));
    if (m.role) card.append(el("p", "role", m.role));
    if (m.bio) card.append(el("p", null, m.bio));
    wrap.append(card);
  }
}

let photos = [];
let current = 0;
const lightbox = document.getElementById("lightbox");

function renderPhotos(list) {
  photos = list;
  const grid = document.getElementById("gallery-grid");
  grid.replaceChildren();
  document.getElementById("gallery-empty").hidden = list.length > 0;
  list.forEach((p, i) => {
    const btn = el("button", "tile");
    btn.type = "button";
    btn.setAttribute("aria-label", p.caption ? `View photo: ${p.caption}` : `View photo ${i + 1}`);
    const img = el("img");
    img.src = `/media/${p.photo_key}`;
    img.alt = p.caption || "";
    img.loading = "lazy";
    if (p.width && p.height) { img.width = p.width; img.height = p.height; }
    btn.append(img);
    if (p.caption) btn.append(el("span", "tile-caption", p.caption));
    btn.addEventListener("click", () => openPhoto(i));
    grid.append(btn);
  });
}

function openPhoto(i) {
  current = (i + photos.length) % photos.length;
  const p = photos[current];
  const img = document.getElementById("lb-img");
  img.src = `/media/${p.photo_key}`;
  img.alt = p.caption || "";
  document.getElementById("lb-caption").textContent = p.caption || "";
  lightbox.classList.toggle("single", photos.length < 2);
  if (!lightbox.open) lightbox.showModal();
}

lightbox.querySelector(".lb-close").addEventListener("click", () => lightbox.close());
lightbox.querySelector(".lb-prev").addEventListener("click", () => openPhoto(current - 1));
lightbox.querySelector(".lb-next").addEventListener("click", () => openPhoto(current + 1));
lightbox.addEventListener("click", (e) => { if (e.target === lightbox) lightbox.close(); });
lightbox.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") openPhoto(current - 1);
  if (e.key === "ArrowRight") openPhoto(current + 1);
});

fetch("/api/content")
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then(({ settings, members, photos }) => {
    document.querySelectorAll("[data-setting]").forEach((n) => {
      const v = settings[n.dataset.setting];
      if (v) n.textContent = v;
    });
    if (settings.contact_email) {
      const a = document.getElementById("contact-link");
      a.href = `mailto:${settings.contact_email}`;
      a.textContent = settings.contact_email;
    }
    renderMembers(members);
    renderPhotos(photos);
  })
  .catch(() => {
    document.getElementById("family-empty").hidden = false;
    document.getElementById("gallery-empty").hidden = false;
  });
