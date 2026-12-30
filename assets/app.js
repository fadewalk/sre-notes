"use strict";

/* ---------- 工具 ---------- */
function b64ToBuf(b64) {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf;
}
function stripTags(html) {
  const d = document.createElement("div");
  d.innerHTML = html;
  return (d.textContent || "").toLowerCase();
}
function titleBody(t) {          // 去掉标题里重复的「NN · 」前缀
  return t.replace(/^\d+\s*·\s*/, "");
}

/* ---------- 解密 ---------- */
async function deriveKey(pass, salt, iters) {
  const enc = new TextEncoder();
  const km = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" },
    km, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}
async function decryptPayload(pass) {
  const P = window.__LESSONS_ENC__;
  const key = await deriveKey(pass, b64ToBuf(P.salt), P.iters);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBuf(P.nonce) }, key, b64ToBuf(P.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}

/* ---------- 全局状态 ---------- */
let DATA = null;
let TEXT_INDEX = {};
let CURRENT = null;
let BUSY = false;        // 解锁防重入：手动提交与自动解锁共用
const REDUCED = typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const SCROLL_KEY = "sre-notes:scroll";

/* ---------- 目录 ---------- */
function renderTOC(filter) {
  const toc = document.getElementById("toc");
  toc.innerHTML = "";
  const f = (filter || "").trim().toLowerCase();
  let lastPart = null;
  let visible = 0;
  for (const l of DATA.lessons) {
    const hit = !f || l.title.toLowerCase().includes(f) ||
      (TEXT_INDEX[l.id] || "").includes(f);
    if (!hit) continue;
    visible++;
    if (l.part !== lastPart) {
      lastPart = l.part;
      const h = document.createElement("div");
      h.className = "toc-part";
      h.innerHTML = `<span>${l.part}</span><i></i>`;
      toc.appendChild(h);
    }
    const a = document.createElement("a");
    a.href = "#" + l.id;
    a.dataset.id = l.id;
    a.title = l.title;   // 截断后悬停看完整标题
    a.innerHTML =
      `<span class="toc-num">${String(l.num).padStart(2, "0")}</span>` +
      `<span class="toc-title">${titleBody(l.title)}</span>`;
    if (l.id === CURRENT) a.classList.add("active");
    a.addEventListener("click", (e) => { e.preventDefault(); showLesson(l.id); closeSidebar(); });
    toc.appendChild(a);
  }
  if (!visible) {
    const p = document.createElement("p");
    p.className = "toc-empty";
    p.textContent = "没有匹配的章节";
    toc.appendChild(p);
  }
}

/* ---------- 章节 ---------- */
// restoreScroll=true：解锁/刷新时恢复上次阅读位置；否则（切章）清零并回到顶部
function showLesson(id, restoreScroll) {
  const l = DATA.lessons.find(x => x.id === id);
  if (!l) return;
  CURRENT = id;
  localStorage.setItem("sre-notes:last", id);
  const el = document.getElementById("lesson");
  el.innerHTML = l.html;
  document.title = titleBody(l.title) + " · SRE 深入学习手册";
  document.querySelectorAll("#toc a").forEach(a =>
    a.classList.toggle("active", a.dataset.id === id));
  if (restoreScroll) {
    let saved = 0;
    try { saved = parseInt(localStorage.getItem(SCROLL_KEY) || "0", 10) || 0; } catch (e) {}
    window.scrollTo(0, saved);
  } else {
    try { localStorage.removeItem(SCROLL_KEY); } catch (e) {}
    window.scrollTo(0, 0);
  }
  updateProgress();
}

function step(dir) {
  const i = DATA.lessons.findIndex(x => x.id === CURRENT);
  const j = i + dir;
  if (j >= 0 && j < DATA.lessons.length) showLesson(DATA.lessons[j].id);
}

/* ---------- 阅读进度条与滚动位置记忆 ---------- */
function updateProgress() {
  const bar = document.getElementById("progress");
  if (!bar) return;
  const h = document.documentElement;
  const max = h.scrollHeight - h.clientHeight;
  bar.style.width = (max > 0 ? (h.scrollTop / max) * 100 : 0) + "%";
}
let scrollSaveTimer = null;
function onScroll() {
  updateProgress();
  if (scrollSaveTimer) return;      // 250ms 节流写 localStorage
  scrollSaveTimer = setTimeout(() => {
    scrollSaveTimer = null;
    try { localStorage.setItem(SCROLL_KEY, String(window.scrollY)); } catch (e) {}
  }, 250);
}

/* ---------- 侧栏（移动端） ---------- */
function closeSidebar() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("backdrop").classList.remove("show");
}

/* ---------- 主题 ---------- */
function initTheme() {
  const saved = localStorage.getItem("sre-notes:theme");
  if (saved) document.documentElement.dataset.theme = saved;
  else if (matchMedia("(prefers-color-scheme: dark)").matches)
    document.documentElement.dataset.theme = "dark";
  document.getElementById("btn-theme").addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = cur;
    localStorage.setItem("sre-notes:theme", cur);
  });
}

/* ---------- 启动 ---------- */
async function unlock(pass, remember, auto) {
  if (BUSY) return;                // 防重入：自动解锁进行中时手动提交同样被挡
  BUSY = true;
  const btn = document.querySelector("#gate-form button");
  if (btn) { btn.textContent = "解密中…"; btn.disabled = true; }
  try {
    await doUnlock(pass, remember, auto);
  } finally {
    BUSY = false;
    if (btn) { btn.textContent = "解锁"; btn.disabled = false; }
  }
}

function dismissGate(auto) {
  const gate = document.getElementById("gate");
  if (!gate) return;
  if (auto || REDUCED) { gate.remove(); return; }   // 自动解锁/减弱动效：直接移除
  gate.classList.add("leaving");                    // 手动解锁：淡出 220ms 后移除
  setTimeout(() => gate.remove(), 220);
}

async function doUnlock(pass, remember, auto) {
  const data = await decryptPayload(pass);
  DATA = data;
  for (const l of data.lessons) TEXT_INDEX[l.id] = stripTags(l.html);
  if (remember) sessionStorage.setItem("sre-notes:pass", pass);
  const last = localStorage.getItem("sre-notes:last");
  const target = DATA.lessons.some(x => x.id === last) ? last : DATA.lessons[0].id;
  const app = document.getElementById("app");
  app.hidden = false;
  showLesson(target, !!last && target === last);    // 渲染正文并恢复阅读位置（淡入前）
  renderTOC();
  if (!REDUCED) app.classList.add("fade-in");       // 正文淡入一次
  const lesson = document.getElementById("lesson");
  if (lesson) lesson.focus({ preventScroll: true });
  dismissGate(auto);
}

function main() {
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  initTheme();
  const form = document.getElementById("gate-form");
  const passEl = document.getElementById("gate-pass");
  const errEl = document.getElementById("gate-error");
  const savedPass = sessionStorage.getItem("sre-notes:pass");
  if (savedPass) {
    unlock(savedPass, true, true).catch(() => sessionStorage.removeItem("sre-notes:pass"));
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (BUSY) return;              // Enter 键也会触发 submit，靠 BUSY 防重入
    const pass = passEl.value;
    if (!pass) return;
    try {
      await unlock(pass, document.getElementById("remember").checked, false);
    } catch (err) {
      errEl.hidden = false;
      passEl.select();
      const card = document.getElementById("gate-form");
      if (card && !REDUCED) {      // 门禁卡片左右 shake 一次
        card.classList.remove("shake");
        void card.offsetWidth;
        card.classList.add("shake");
        setTimeout(() => card.classList.remove("shake"), 350);
      }
    }
  });
  document.getElementById("search").addEventListener("input", (e) => {
    if (!DATA) return;
    renderTOC(e.target.value);
  });
  document.getElementById("btn-prev").addEventListener("click", () => step(-1));
  document.getElementById("btn-next").addEventListener("click", () => step(1));
  document.getElementById("btn-menu").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
    document.getElementById("backdrop").classList.toggle("show");
  });
  document.getElementById("backdrop").addEventListener("click", closeSidebar);
  window.addEventListener("scroll", onScroll, { passive: true });
}

main();
