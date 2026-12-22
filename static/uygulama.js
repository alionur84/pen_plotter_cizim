"use strict";
const $ = (s) => document.querySelector(s);
let ayar = null, fontlar = {}, nesneler = [], secili = null, arac = "sec";
let gecmis = [], gelecek = [], kayitId = null, degisti = false, plotterDurum = "bilinmiyor", olcek = 1;
let sayac = 1;
let kalemRengi = "#1b1b1f", cizilecek = null;
const cizilen = new Set(); // plotter'a gönderilen renkler (bu çizim için)

/* ---------- yardımcılar ---------- */
async function api(yol, secenek = {}) {
  if (secenek.json !== undefined) {
    secenek.method = secenek.method || "POST";
    secenek.headers = { "Content-Type": "application/json" };
    secenek.body = JSON.stringify(secenek.json);
  }
  let r;
  try { r = await fetch(yol, secenek); } catch { throw new Error("Uygulamaya ulaşılamıyor."); }
  if (!r.ok) {
    const v = await r.json().catch(() => ({}));
    throw new Error(v.hata || "Beklenmeyen bir hata oldu (" + r.status + ").");
  }
  return r;
}
const apiJson = async (y, s) => (await api(y, s)).json();
let bildirimZaman;
function bildir(m, hatali) {
  const b = $("#bildirim");
  b.textContent = m; b.className = "acik" + (hatali ? " hatali" : "");
  clearTimeout(bildirimZaman); bildirimZaman = setTimeout(() => (b.className = ""), hatali ? 6000 : 2500);
}
const dene = (f) => async (...a) => { try { await f(...a); } catch (e) { bildir(e.message, true); } };
function onayla(metin, evet) {
  $("#onayMetin").textContent = metin; $("#onayEvet").textContent = evet;
  const d = $("#onay"); d.returnValue = ""; d.showModal();
  return new Promise((c) => d.addEventListener("close", () => c(d.returnValue === "evet"), { once: true }));
}
const svgEl = (ad, oz = {}) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", ad);
  for (const k in oz) e.setAttribute(k, oz[k]);
  return e;
};
const kagitEn = () => ayar.x1 - ayar.x0, kagitBoy = () => ayar.y1 - ayar.y0;
const yuv = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n;

/* ---------- geometri ---------- */
function kutu(cizgiler) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const l of cizgiler) for (const [x, y] of l) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return a === Infinity ? { x: 0, y: 0, en: 0, boy: 0 } : { x: a, y: b, en: c - a, boy: d - b };
}
/* Nesnenin çizgileri kendi merkezine göredir; konum, ölçek ve açı ayrıca tutulur. */
function nesneYap(tur, cizgiler, p = {}) {
  const k = kutu(cizgiler), mx = k.x + k.en / 2, my = k.y + k.boy / 2;
  return { id: sayac++, tur, p, renk: kalemRengi, renkler: null, tarama: null, kalin: null, x: mx, y: my, sx: 1, sy: 1, rot: 0, en: k.en, boy: k.boy,
    cizgiler: cizgiler.map((l) => l.map(([x, y]) => [x - mx, y - my])) };
}
function donustur(o, [x, y]) {
  const r = (o.rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); x *= o.sx; y *= o.sy;
  return [o.x + x * c - y * s, o.y + x * s + y * c];
}
function tersi(o, [x, y]) {
  const r = (-o.rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); x -= o.x; y -= o.y;
  return [(x * c - y * s) / o.sx, (x * s + y * c) / o.sy];
}
const dunya = (o) => o.cizgiler.map((l) => l.map((p) => donustur(o, p)));
function tasiyor(o) {
  if (o.yapi) return false;
  const k = kutu(kalinCizgiler(o) || dunya(o)), t = 0.01;
  return k.x < -t || k.y < -t || k.x + k.en > kagitEn() + t || k.y + k.boy > kagitBoy() + t;
}
function sadelestir(p, h) {
  if (p.length < 3) return p;
  const tut = new Set([0, p.length - 1]), yigin = [[0, p.length - 1]];
  while (yigin.length) {
    const [a, b] = yigin.pop(); let en = h, yer = -1;
    for (let i = a + 1; i < b; i++) { const d = uzaklik(p[i], p[a], p[b]); if (d > en) { en = d; yer = i; } }
    if (yer > 0) { tut.add(yer); yigin.push([a, yer], [yer, b]); }
  }
  return [...tut].sort((a, b) => a - b).map((i) => p[i]);
}
function yumusat(p) {
  for (let t = 0; t < 2 && p.length > 2; t++) {
    const s = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b] = p[i], [c, d] = p[i + 1];
      s.push([a * 0.75 + c * 0.25, b * 0.75 + d * 0.25], [a * 0.25 + c * 0.75, b * 0.25 + d * 0.75]);
    }
    s.push(p[p.length - 1]); p = s;
  }
  return p;
}
function uzaklik([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, k = dx * dx + dy * dy;
  const t = k ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / k)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const cizgiUzaklik = (p, l) => { let e = Infinity; for (let i = 1; i < l.length; i++) e = Math.min(e, uzaklik(p, l[i - 1], l[i])); return e; };

/* ---------- kalemler ---------- */
/* Nesnenin renk alanı kalemin kimliğidir. Hazır kalemlerde bu renk kodudur; tanımsız kimlik (SVG rengi) kendi rengiyle çizilir. */
let kalemSurum = 0;
const kalemBul = (id) => ayar.kalemler.find((k) => k.id === id) || { id, ad: String(id).toUpperCase(), renk: /^#[0-9a-f]{6}/i.test(id) ? id.slice(0, 7) : "#1b1b1f", uc: 0.4, yok: true };
const kalemStil = (id) => { const k = kalemBul(id); return `stroke:${k.renk};stroke-width:max(1px,calc(var(--olcek)*${k.uc}px))`; };
/* Bir çizgiyi d mm yana kaydırır. Sonuç hep kalın çizginin içinde kalır. */
function kaydirCizgi(l, d) {
  if (Math.abs(d) < 1e-6) return l;
  const p = l.filter((q, i) => !i || ara(q, l[i - 1]) > 1e-4), kap = p.length > 3 && ara(p[0], p[p.length - 1]) < 0.05; if (kap) p.pop();
  if (p.length < 2) return l;
  const n = p.length, s = kap ? n : n - 1, nor = [], uz = [];
  for (let i = 0; i < s; i++) { const a = p[i], b = p[(i + 1) % n], u = ara(a, b); uz.push(u); nor.push([(b[1] - a[1]) / u, (a[0] - b[0]) / u]); }
  const c = [];
  for (let i = 0; i < n; i++) {
    const q = p[i], v = kap ? nor[(i - 1 + n) % n] : nor[i - 1], w = nor[i], ek = (r) => c.push([q[0] + r[0] * d, q[1] + r[1] * d]);
    if (!v || !w) { ek(v || w); continue; }
    const kos = v[0] * w[0] + v[1] * w[1], don = v[0] * w[1] - v[1] * w[0], gon = Math.sqrt(2 / Math.max(1e-9, 1 + kos)); // gönye uzunluğu
    const ic = don * d < 0, pay = Math.abs(d) * Math.tan(Math.acos(Math.max(-1, Math.min(1, kos))) / 2);
    if (ic ? pay < Math.min(uz[(i - 1 + s) % s], uz[i % s]) : gon <= 1.5) { const k = 1 / Math.max(1e-9, 1 + kos); ek([(v[0] + w[0]) * k, (v[1] + w[1]) * k]); }
    else if (ic) { ek(v); ek(w); }
    else { // sivri dış köşe: yay
      const a = Math.atan2(v[1], v[0]), f = Math.atan2(don, kos), m = Math.max(2, Math.ceil(Math.abs(f) / 0.35));
      for (let j = 0; j <= m; j++) ek([Math.cos(a + (f * j) / m), Math.sin(a + (f * j) / m)]);
    }
  }
  if (kap) c.push(c[0]);
  return c;
}
const gecisSayisi = (kalin, uc) => (kalin > uc + 0.02 ? Math.ceil((kalin - uc) / (uc * 0.85) - 1e-6) + 1 : 1);
/* Yan yana geçişler tek yol olarak bağlanır; kalem aralarda kalkmaz. */
function kalinlastir(l, kalin, uc) {
  const n = gecisSayisi(kalin, uc); if (n < 2) return l;
  const kap = l.length > 3 && ara(l[0], l[l.length - 1]) < 0.05, yol = [];
  for (let i = 0; i < n; i++) { const g = kaydirCizgi(l, (kalin - uc) * (i / (n - 1) - 0.5)); yol.push(...(!kap && i % 2 ? [...g].reverse() : g)); }
  return yol;
}
const kalinBellek = new WeakMap();
function kalinCizgiler(o) { // o.kalin varsa çizgi başına gerçek kalem yolu, yoksa null
  if (!o.kalin || o.yapi) return null;
  const anahtar = [o.x, o.y, o.sx, o.sy, o.rot, o.kalin, kalemSurum, o.renkler ? "" : o.renk].join(), b = kalinBellek.get(o.cizgiler);
  if (b && b.anahtar === anahtar && b.renkler === o.renkler) return b.sonuc;
  const sonuc = dunya(o).map((l, i) => kalinlastir(l, o.kalin, kalemBul(cizgiRengi(o, i)).uc));
  kalinBellek.set(o.cizgiler, { anahtar, renkler: o.renkler, sonuc }); return sonuc;
}

/* ---------- renk ve tarama ---------- */
/* renkler: SVG'den gelen, çizgi başına renk. Yoksa bütün nesne o.renk ile çizilir. */
const cizgiRengi = (o, i) => (o.renkler ? o.renkler[i] : o.renk);
const kapali = (l) => l.length > 3 && Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) < 0.05;
/* Kapalı çizgilerin içini (çift-tek kuralıyla) paralel çizgilerle doldurur. Aralık kâğıtta gerçek mm'dir. */
function tara(cizgiler, ara, aci) {
  const r = (-aci * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), cev = cizgiler.map((l) => l.map(([x, y]) => [x * c - y * s, x * s + y * c]));
  const kesim = new Map();
  for (const l of cev) for (let i = 1; i < l.length; i++) {
    let [a, b] = [l[i - 1], l[i]]; if (a[1] > b[1]) [a, b] = [b, a];
    for (let n = Math.ceil(a[1] / ara); n * ara < b[1]; n++) {
      if (!kesim.has(n)) kesim.set(n, []);
      kesim.get(n).push(a[0] + ((n * ara - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
  }
  const cikti = [], geri = ([x, y]) => [x * c + y * s, -x * s + y * c];
  for (const n of [...kesim.keys()].sort((a, b) => a - b)) {
    const x = kesim.get(n).sort((a, b) => a - b);
    for (let i = 0; i + 1 < x.length; i += 2) if (x[i + 1] - x[i] > 0.2) cikti.push([geri([x[i], n * ara]), geri([x[i + 1], n * ara])]);
  }
  return cikti;
}
const taranabilir = (o) => o.tur !== "yazi" && o.cizgiler.some(kapali);
const taramaBellek = new WeakMap();
function taramaCizgileri(o) { // [[renk, çizgiler], ...]
  if (!o.tarama || o.yapi || !taranabilir(o)) return [];
  const t = o.tarama, anahtar = [o.x, o.y, o.sx, o.sy, o.rot, t.ara, t.aci, t.capraz, o.renkler ? "" : o.renk].join();
  const b = taramaBellek.get(o.cizgiler); if (b && b.anahtar === anahtar && b.renkler === o.renkler) return b.sonuc;
  const grup = new Map();
  dunya(o).forEach((l, i) => { if (!kapali(o.cizgiler[i])) return; const r = cizgiRengi(o, i); if (!grup.has(r)) grup.set(r, []); grup.get(r).push(l); });
  const sonuc = [...grup].map(([r, l]) => [r, [...tara(l, t.ara, t.aci), ...(t.capraz ? tara(l, t.ara, t.aci + 90) : [])]]);
  taramaBellek.set(o.cizgiler, { anahtar, renkler: o.renkler, sonuc });
  return sonuc;
}
/* Kâğıttaki her şey, kalem rengine göre: Map(renk -> çizgiler) */
function renkGruplari() {
  const g = new Map(), koy = (r, l) => { if (!g.has(r)) g.set(r, []); g.get(r).push(...l); };
  for (const o of nesneler) { if (o.yapi) continue; (kalinCizgiler(o) || dunya(o)).forEach((l, i) => koy(cizgiRengi(o, i), [l])); for (const [r, l] of taramaCizgileri(o)) koy(r, l); }
  return g;
}
const kullanilanRenkler = () => { const s = new Set(); for (const o of nesneler) if (o.cizgiler.length && !o.yapi) for (const r of o.renkler || [o.renk]) s.add(r); return [...s]; };
/* SVG renklerini en yakın kaleme eşler; iki ayrı renk aynı kaleme düşerse ikincisi kendi rengiyle kalır. */
function kalemeCevir(renkler) {
  const adaylar = ayar.kalemler.filter((k, i, l) => l.findIndex((x) => x.renk === k.renk) === i);
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), es = new Map();
  for (const r of new Set(renkler)) {
    const a = rgb(r), uzak = (k) => { const b = rgb(k); return 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2; };
    const k = [...adaylar].sort((x, y) => uzak(x.renk) - uzak(y.renk))[0].id; es.set(r, [...es.values()].includes(k) ? r : k);
  }
  return renkler.map((r) => es.get(r));
}
const renkAdi = (r) => kalemBul(r).ad;

/* Birim şekiller -0.5..0.5 aralığına oturur, sonra sürüklenen kutuya yayılır. */
function birim(l) { const k = kutu(l); return l.map((c) => c.map(([x, y]) => [(x - k.x) / k.en - 0.5, (y - k.y) / k.boy - 0.5])); }
function halka(n, r = () => 1) {
  const l = []; for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (2 * Math.PI * (i % n)) / n; l.push([Math.cos(a) * r(i % n), Math.sin(a) * r(i % n)]); }
  return l;
}
function cokgenBirim(n) {
  let l = halka(n);
  if (n % 2 === 0) { const a = Math.PI / n; l = l.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]); }
  return l;
}
/* Eşkenar çokgen: çevrel dairenin merkezi m, yarıçapı r. Köşe sayısı değişince ikisi de sabit kalır. */
let kenarSayisi = 6;
const cokgenCizgi = (n, [mx, my], r) => [cokgenBirim(n).map(([x, y]) => [mx + x * r, my + y * r])];
function cokgenYap(n, m, r) {
  const o = nesneYap("cokgen", cokgenCizgi(n, m, r), { kenar: n, r });
  o.p.m = [m[0] - o.x, m[1] - o.y]; return o;
}
function kenarDegistir(o, n) {
  const r = o.p.r || Math.max(o.en, o.boy) / 2, eski = donustur(o, o.p.m || [0, 0]), y = cokgenYap(n, [0, 0], r);
  Object.assign(o, { p: y.p, cizgiler: y.cizgiler, en: y.en, boy: y.boy });
  const yeni = donustur(o, o.p.m); o.x += eski[0] - yeni[0]; o.y += eski[1] - yeni[1];
}
const SEKIL = {
  ucgen: () => [[[0, -0.5], [0.5, 0.5], [-0.5, 0.5], [0, -0.5]]],
  kare: () => [[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5]]],
  daire: () => birim([halka(120)]),
  yildiz: () => birim([halka(10, (i) => (i % 2 ? 0.382 : 1))]),
};
function sekilCizgileri(tur, a, b, esit) {
  let [x0, y0] = a, [x1, y1] = b;
  if (tur === "cizgi" || tur === "ok") {
    if (esit) { const u = Math.hypot(x1 - x0, y1 - y0), ac = Math.round(Math.atan2(y1 - y0, x1 - x0) / (Math.PI / 12)) * (Math.PI / 12); x1 = x0 + u * Math.cos(ac); y1 = y0 + u * Math.sin(ac); }
    const l = [[[x0, y0], [x1, y1]]];
    if (tur === "ok") {
      const ac = Math.atan2(y1 - y0, x1 - x0), u = Math.min(8, Math.hypot(x1 - x0, y1 - y0) * 0.35);
      const uc = (d) => [x1 - u * Math.cos(ac + d), y1 - u * Math.sin(ac + d)];
      l.push([uc(0.45), [x1, y1], uc(-0.45)]);
    }
    return l;
  }
  let en = x1 - x0, boy = y1 - y0;
  if (esit) { const u = Math.max(Math.abs(en), Math.abs(boy)); en = u * (Math.sign(en) || 1); boy = u * (Math.sign(boy) || 1); }
  en = en || 0.1; boy = boy || 0.1;
  const mx = x0 + en / 2, my = y0 + boy / 2;
  return SEKIL[tur]().map((l) => l.map(([x, y]) => [mx + x * Math.abs(en), my + y * Math.abs(boy)]));
}

/* Uçları tek tek tutulup çekilebilen nesneler: çizgi, ok, üçgen. */
const uclu = (o) => o.tur === "cizgi" || o.tur === "ok" || o.tur === "ucgen";
const uclar = (o) => o.cizgiler[0].slice(0, o.tur === "ucgen" ? 3 : 2).map((p) => donustur(o, p));
function ucYaz(o, n) {
  const y = nesneYap(o.tur, o.tur === "ucgen" ? [[...n, n[0]]] : sekilCizgileri(o.tur, n[0], n[1]));
  for (const k of ["x", "y", "sx", "sy", "rot", "en", "boy", "cizgiler"]) o[k] = y[k];
}
const ara = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const boyu = (l) => { let t = 0; for (let i = 1; i < l.length; i++) t += ara(l[i - 1], l[i]); return t; };
const aciDer = (a, b) => { const d = (Math.atan2(a[1] - b[1], b[0] - a[0]) * 180) / Math.PI; return Math.abs(d) < 0.05 ? 0 : d; };
const tr = (v, n = 1) => yuv(v, n).toFixed(n).replace(".", ",");
/* Kenarlar: [0] sağ (tepe-sağ alt), [1] alt, [2] sol. Karşılarındaki köşe açıları da aynı sırayla. */
function ucgenBilgi(o) {
  const [a, b, c] = uclar(o), k = [ara(a, b), ara(b, c), ara(c, a)];
  const kos = (x, y, z) => (Math.acos(Math.max(-1, Math.min(1, (y * y + z * z - x * x) / (2 * y * z || 1)))) * 180) / Math.PI;
  return { k, aci: { tepe: kos(k[1], k[0], k[2]), sagAlt: kos(k[2], k[0], k[1]), solAlt: kos(k[0], k[1], k[2]) } };
}
function ucgenKenar(o, sag, alt, sol) {
  const [a, b, c] = uclar(o), u = ara(b, c) || 1, ex = [(b[0] - c[0]) / u, (b[1] - c[1]) / u];
  const yon = (b[0] - c[0]) * (a[1] - c[1]) - (b[1] - c[1]) * (a[0] - c[0]) > 0 ? 1 : -1;
  const x = (sol * sol + alt * alt - sag * sag) / (2 * alt), y = yon * Math.sqrt(Math.max(0, sol * sol - x * x));
  ucYaz(o, [[c[0] + ex[0] * x - ex[1] * y, c[1] + ex[1] * x + ex[0] * y], [c[0] + ex[0] * alt, c[1] + ex[1] * alt], c]);
}

/* ---------- kesme ve birleştirme ---------- */
const icinde = ([x, y], c) => { let s = false; for (let i = 0, j = c.length - 1; i < c.length; j = i++) { const [a, b] = c[i], [d, e] = c[j]; if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) s = !s; } return s; };
const degmez = (a, b) => a.x > b.x + b.en || b.x > a.x + a.en || a.y > b.y + b.boy || b.y > a.y + a.boy;
/* Çizgiyi alanın (çokgen) sınırında böler: [{ic, l}] */
function bol(l, alan, ak) {
  if (degmez(kutu([l]), ak)) return [{ ic: false, l }];
  const cikti = []; let par = null;
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i], t = [], dx = b[0] - a[0], dy = b[1] - a[1];
    for (let j = 0, k = alan.length - 1; j < alan.length; k = j++) {
      const c = alan[k], ex = alan[j][0] - c[0], ey = alan[j][1] - c[1], p = dx * ey - dy * ex; if (Math.abs(p) < 1e-12) continue;
      const u = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / p, v = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / p;
      if (u > 1e-9 && u < 1 - 1e-9 && v >= 0 && v <= 1) t.push(u);
    }
    t.sort((x, y) => x - y); let once = 0;
    for (const s of [...t, 1]) {
      if (s - once < 1e-9) continue;
      const p = (u) => (u === 0 ? a : u === 1 ? b : [a[0] + dx * u, a[1] + dy * u]), o = (once + s) / 2, ic = icinde(p(o), alan);
      if (!par || par.ic !== ic) { par = { ic, l: [p(once)] }; cikti.push(par); }
      par.l.push(p(s)); once = s;
    }
  }
  if (!cikti.length) return [{ ic: icinde(l[0], alan), l }];
  const son = cikti[cikti.length - 1]; // kapalı çizgide baş ve son aynı taraftaysa tek parça
  if (cikti.length > 2 && kapali(l) && son.ic === cikti[0].ic) { cikti[0].l = [...son.l, ...cikti[0].l.slice(1)]; cikti.pop(); }
  return cikti;
}
function cizgilerden(l, renkler, kalin = null, tarama = null) {
  const n = nesneYap("parca", l), tek = new Set(renkler).size < 2;
  n.renk = renkler[0]; n.renkler = tek ? null : renkler; n.kalin = kalin; n.tarama = tarama; return n;
}
/* Nesnenin plotter'ın izleyeceği bütün yolları (kalınlık geçişleri ve tarama dahil) düz çizgi olarak */
function duzle(o) {
  const l = [...(kalinCizgiler(o) || dunya(o))], r = o.cizgiler.map((_, i) => cizgiRengi(o, i));
  for (const [k, c] of taramaCizgileri(o)) for (const x of c) { l.push(x); r.push(k); }
  return { l, r };
}
/* null: alana hiç değmiyor. Yoksa {ic, dis}: nesneler ya da null */
function nesneBol(o, alan, kes) {
  const ak = kutu([alan]); if (degmez(kutu(dunya(o)), ak)) return null;
  const parca = (cizgiler) => cizgiler.map((l) => {
    const p = bol(l, alan, ak); if (kes || p.length < 2) return p;
    const top = (ic) => p.reduce((t, x) => t + (x.ic === ic ? boyu(x.l) : 0), 0); return [{ ic: top(true) >= top(false), l }];
  });
  let l = dunya(o), r = l.map((_, i) => cizgiRengi(o, i)), kalin = o.kalin, tarama = o.tarama, p = parca(l);
  if (p.every((x) => x.every((y) => !y.ic))) return null;
  if (p.every((x) => x.every((y) => y.ic))) return { ic: o, dis: null };
  // Taranmış bir şekil bölünürse taraması da çizgi olarak bölünür
  if (taramaCizgileri(o).length) { ({ l, r } = duzle(o)); kalin = tarama = null; p = parca(l); }
  const topla = (ic) => { const a = [], b = []; p.forEach((x, i) => x.forEach((y) => { if (y.ic === ic && boyu(y.l) > 0.01) { a.push(y.l); b.push(r[i]); } })); return a.length ? cizgilerden(a, b, kalin, tarama) : null; };
  return { ic: topla(true), dis: topla(false) };
}
let kesAlan = null, kesSekil = "kutu", kesTam = true;
const kutuAlan = (a, b) => [a, [b[0], a[1]], b, [a[0], b[1]]];
function alanCiz(alan) { $("#kesAlan").replaceChildren(...(alan ? [svgEl("path", { d: yolD([[...alan, alan[0]]]) })] : [])); }
function kesSifirla() { kesAlan = null; alanCiz(null); document.querySelectorAll("[data-kesis]").forEach((b) => (b.disabled = true)); $("#kesIpucu").hidden = false; }
function kesUygula(tur) {
  if (!kesAlan) return;
  const sonuc = nesneler.map((o) => [o, o.yapi ? null : nesneBol(o, kesAlan, kesTam)]), var_ = sonuc.filter(([, s]) => s);
  if (!var_.length) return bildir("Bu alanın içinde çizgi yok.", true);
  kaydetGecmis(); const yeni = [], ic = [];
  for (const [o, s] of sonuc) {
    if (!s) { yeni.push(o); continue; }
    if (s.dis && tur !== "kirp") yeni.push(s.dis);
    if (s.ic && tur !== "sil") { yeni.push(s.ic); ic.push(s.ic.id); }
  }
  nesneler = yeni; kesSifirla();
  if (tur === "sil") { ciz(); return bildir("Alanın içi silindi."); }
  aracSec("sec"); secimYap(ic); ciz(); bildir(tur === "kirp" ? "Kırpıldı." : "Ayrıldı. Seçili parçayı taşıyabilirsin.");
}
document.querySelectorAll("[data-kesis]").forEach((b) => (b.onclick = () => kesUygula(b.dataset.kesis)));
function kesDugme() {
  document.querySelectorAll("[data-kessekil]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.kessekil === kesSekil));
  document.querySelectorAll("[data-kestam]").forEach((b) => b.setAttribute("aria-pressed", (b.dataset.kestam === "1") === kesTam));
}
document.querySelectorAll("[data-kessekil]").forEach((b) => (b.onclick = () => { kesSekil = b.dataset.kessekil; kesSifirla(); kesDugme(); }));
document.querySelectorAll("[data-kestam]").forEach((b) => (b.onclick = () => { kesTam = b.dataset.kestam === "1"; kesDugme(); }));
/* Çoklu seçim: iki ya da daha çok nesne; tek nesne her zaman "secili"dedir. */
let coklu = [];
function secimYap(idler) { coklu = idler.length > 1 ? idler : []; secili = idler.length === 1 ? idler[0] : null; }
const secimdekiler = () => nesneler.filter((o) => o.id === secili || coklu.includes(o.id));
function birlestir() {
  const l = secimdekiler().filter((o) => !o.yapi); if (l.length < 2) return;
  const duz = l.some((o) => taramaCizgileri(o).length) || new Set(l.map((o) => o.kalin || 0)).size > 1, a = [], b = [];
  for (const o of l) { const p = duz ? duzle(o) : { l: dunya(o), r: o.cizgiler.map((_, i) => cizgiRengi(o, i)) }; a.push(...p.l); b.push(...p.r); }
  if (!a.length) return;
  kaydetGecmis(); const n = cizgilerden(a, b, duz ? null : l[0].kalin), yer = nesneler.indexOf(l[l.length - 1]);
  nesneler.splice(yer + 1, 0, n); nesneler = nesneler.filter((o) => !l.includes(o)); secimYap([n.id]); ciz();
  bildir("Birleştirildi." + (duz ? " Kalınlık ve taramalar düz çizgiye dönüştü." : ""));
}
$("#birlestir").onclick = birlestir; $("#cokluSil").onclick = () => sil(); $("#cokluCogalt").onclick = () => cogalt();

/* ---------- yazı ---------- */
function yaziCizgileri(p) {
  const f = fontlar[p.font].harf, o = p.boy / 21, l = [], eksik = new Set();
  const satirlar = p.metin.split("\n").map((s) => {
    const h = [...s.normalize("NFC")].map((c) => { if (!f[c]) eksik.add(c); return f[c]; }).filter(Boolean);
    return { h, en: h.reduce((t, g) => t + g.g, 0) };
  });
  const enGenis = Math.max(...satirlar.map((s) => s.en));
  satirlar.forEach((s, i) => {
    let x = (enGenis - s.en) * p.hiza;
    for (const g of s.h) { for (const c of g.c) l.push(c.map(([a, b]) => [(a + x) * o, (b + i * 36) * o])); x += g.g; }
  });
  return { l, eksik: [...eksik] };
}

/* ---------- geçmiş ---------- */
const kopya = () => nesneler.map((o) => ({ ...o, p: { ...o.p } }));
function kaydetGecmis() { cizilen.clear(); gecmis.push(kopya()); if (gecmis.length > 100) gecmis.shift(); gelecek = []; degisti = true; }
function geriAl(den, ye) {
  if (!den.length) return;
  cizilen.clear(); ye.push(kopya()); nesneler = den.pop(); degisti = true;
  secimYap(secimdekiler().map((o) => o.id));
  ciz();
}

/* ---------- çizim ---------- */
const kagit = $("#kagit");
const yolD = (cizgiler) => cizgiler.map((l) => "M" + l.map(([x, y]) => +x.toFixed(3) + " " + +y.toFixed(3)).join("L")).join("");
const dugumler = new Map();
function kagitKur() {
  const w = kagitEn(), h = kagitBoy();
  for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h })) $("#zemin").setAttribute(k, v);
  let d = ""; for (let x = 10; x < w; x += 10) d += `M${x} 0V${h}`; for (let y = 10; y < h; y += 10) d += `M0 ${y}H${w}`;
  $("#izgara").replaceChildren(svgEl("path", { d }));
  gorus.k = 1; olcekHesapla(); ciz();
}
const CETVEL = 24; // px
/* Görüş: k = yakınlık (1 = kâğıt tam sığar), x/y = ekranın sol üst köşesindeki mm */
const gorus = { k: 1, x: 0, y: 0 };
function olcekHesapla() {
  const w = kagitEn(), h = kagitBoy(), r = kagit.getBoundingClientRect(); if (!r.width || !r.height) return;
  olcek = gorus.k * Math.max(0.1, Math.min((r.width - CETVEL - 4) / w, (r.height - CETVEL - 4) / h));
  const sinir = (v, kag, ek) => {
    const bos = ek - CETVEL - 4 - kag * olcek;
    if (bos >= -0.5) return -(CETVEL + 2 + bos / 2) / olcek; // sığıyorsa ortala
    return Math.max(-(CETVEL + 20) / olcek, Math.min(v, kag - (ek - 20) / olcek));
  };
  gorus.x = sinir(gorus.x, w, r.width); gorus.y = sinir(gorus.y, h, r.height);
  kagit.setAttribute("viewBox", `${gorus.x} ${gorus.y} ${r.width / olcek} ${r.height / olcek}`);
  kagit.style.setProperty("--olcek", olcek);
  $("#yakYuzde").textContent = "%" + Math.round(gorus.k * 100);
  cetvelCiz(w, h); olcumSil(); tutamakCiz();
}
/* (cx, cy): sabit kalacak ekran noktası; verilmezse görünen alanın ortası */
function yakinlas(kat, cx, cy) {
  const r = kagit.getBoundingClientRect(); if (cx === undefined) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
  const px = cx - r.left, py = cy - r.top, mx = gorus.x + px / olcek, my = gorus.y + py / olcek, eski = gorus.k;
  gorus.k = Math.max(0.5, Math.min(12, gorus.k * kat)); if (Math.abs(gorus.k - 1) < 0.02) gorus.k = 1;
  const yeni = (olcek * gorus.k) / eski; gorus.x = mx - px / yeni; gorus.y = my - py / yeni; olcekHesapla();
}
function kaydir(dx, dy) { gorus.x -= dx / olcek; gorus.y -= dy / olcek; olcekHesapla(); }
function sigdir() { gorus.k = 1; olcekHesapla(); }
/* Üstte ve solda mm cetveli; sıfır, kâğıdın sol üst köşesi. */
function cetvelCiz(w, h) {
  const px = 1 / olcek, adim = olcek >= 3 ? 1 : olcek >= 1.2 ? 5 : 10, etiket = olcek >= 28 ? 1 : olcek >= 8 ? 5 : olcek >= 2.6 ? 10 : olcek >= 1.3 ? 20 : 50;
  const kap = $("#cetvel"); kap.replaceChildren(); let d = "";
  // Kâğıdın kenarı ekrandan çıkınca cetvel ekranın kenarında sabit kalır
  const m = CETVEL * px, ust = Math.max(0, gorus.y + m), sol = Math.max(0, gorus.x + m), sag = gorus.x + kagit.clientWidth * px, altS = gorus.y + kagit.clientHeight * px;
  cetvelYer = { ust, sol };
  const zemin = (x, y, width, height) => kap.append(svgEl("rect", { x, y, width, height }));
  if (ust > 0) zemin(gorus.x, gorus.y, sag - gorus.x, m); if (sol > 0) zemin(gorus.x, gorus.y, m, altS - gorus.y);
  const bas = (v, a) => Math.max(0, Math.ceil(v / a - 1e-6) * a), sonX = Math.min(w, sag), sonY = Math.min(h, altS);
  const boy = (v) => (v % 10 === 0 ? 10 : v % 5 === 0 ? 7 : 4) * px;
  for (let v = bas(sol, adim); v <= sonX + 0.001; v += adim) d += `M${v} ${ust}V${ust - boy(v)}`;
  for (let v = bas(ust, adim); v <= sonY + 0.001; v += adim) d += `M${sol} ${v}H${sol - boy(v)}`;
  kap.append(svgEl("path", { d }));
  const yaz = (x, y, v, don) => { const t = svgEl("text", { x, y, "font-size": 10 * px, "text-anchor": "middle" }); if (don) t.setAttribute("transform", `rotate(-90 ${x} ${y})`); t.textContent = v; kap.append(t); };
  for (let v = bas(sol, etiket); v <= sonX - 3 * px; v += etiket) yaz(v, ust - 13 * px, v);
  for (let v = bas(ust, etiket) || etiket; v <= sonY - 3 * px; v += etiket) yaz(sol - 13 * px, v, v, true);
  kap.append(svgEl("path", { id: "imlecX", class: "imlec" }), svgEl("path", { id: "imlecY", class: "imlec" }));
}
let cetvelYer = { ust: 0, sol: 0 };
function imlecYaz(p) {
  const m = CETVEL / olcek, { ust, sol } = cetvelYer, ic = p && p[0] >= sol && p[1] >= ust && p[0] <= kagitEn() && p[1] <= kagitBoy();
  $("#imlecX").setAttribute("d", ic ? `M${p[0]} ${ust}V${ust - m}` : ""); $("#imlecY").setAttribute("d", ic ? `M${sol} ${p[1]}H${sol - m}` : "");
}
/* Kâğıt üstündeki ölçü etiketi (ekran öğesi, plotter'a gitmez) */
function etiketYaz(p, metin) {
  const e = $("#etiket"), m = kagit.getScreenCTM(), r = $("#masa").getBoundingClientRect(); e.hidden = false; e.textContent = metin;
  const x = p[0] * m.a + m.e - r.left + 14, y = p[1] * m.d + m.f - r.top + 14;
  e.style.left = Math.max(4, Math.min(x, r.width - e.offsetWidth - 6)) + "px"; e.style.top = Math.max(4, Math.min(y, r.height - e.offsetHeight - 6)) + "px";
}
const etiketSil = () => ($("#etiket").hidden = true);
function olcumSil() { $("#olcum").replaceChildren(); etiketSil(); }
/* Ölçerken yakındaki köşeye, yoksa çizgiye tutunur. */
function tutun(p, veri) {
  const pay = 9 / olcek; let en = pay, s = null;
  for (const l of veri) for (const q of l.length <= 30 ? l : [l[0], l[l.length - 1]]) { const d = ara(p, q); if (d < en) { en = d; s = q; } }
  if (s) return s;
  for (const l of veri) for (let i = 1; i < l.length; i++) {
    const [a, b] = [l[i - 1], l[i]], d = uzaklik(p, a, b); if (d >= en) continue;
    const k = ara(a, b) ** 2, t = k ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / k)) : 0;
    en = d; s = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }
  return s || p;
}
function olcumCiz(a, b) {
  const r = 3.5 / olcek;
  $("#olcum").replaceChildren(svgEl("path", { d: yolD([[a, b]]) }), svgEl("circle", { cx: a[0], cy: a[1], r }), svgEl("circle", { cx: b[0], cy: b[1], r }));
  etiketYaz(b, `${tr(ara(a, b))} mm · yatay ${tr(Math.abs(b[0] - a[0]))} · dikey ${tr(Math.abs(b[1] - a[1]))} · ${tr(aciDer(a, b), 0)}°`);
}
function cizgiOlc(p) {
  const pay = 9 / olcek; let en = pay, bul = null;
  for (const o of nesneler) for (const l of dunya(o)) { const d = cizgiUzaklik(p, l); if (d < en) { en = d; bul = l; } }
  if (!bul) return olcumSil();
  let vurgu = bul, metin = `Çizgi boyu ${tr(boyu(bul))} mm`;
  if (bul.length > 2 && bul.length <= 26) {
    let k = 1; for (let i = 2; i < bul.length; i++) if (uzaklik(p, bul[i - 1], bul[i]) < uzaklik(p, bul[k - 1], bul[k])) k = i;
    vurgu = [bul[k - 1], bul[k]]; metin = `Kenar ${tr(boyu(vurgu))} mm · ${ara(bul[0], bul[bul.length - 1]) < 0.05 ? "çevre" : "tamamı"} ${tr(boyu(bul))} mm`;
  }
  $("#olcum").replaceChildren(svgEl("path", { d: yolD([vurgu]) })); etiketYaz(p, metin);
}
const kutuMetin = (l) => { const k = kutu(l); return `${tr(k.en)} × ${tr(k.boy)} mm`; };
const cizgiMetin = (a, b) => `${tr(ara(a, b))} mm · ${tr(aciDer(a, b), 0)}°`;
function ciz() {
  const kap = $("#nesneler"), kalan = new Set(dugumler.keys());
  kap.classList.toggle("secilebilir", arac === "sec");
  for (const o of nesneler) {
    let d = dugumler.get(o.id);
    if (!d) {
      const g = svgEl("g", { class: "nesne", "data-id": o.id }), ic = svgEl("g"), t = svgEl("g"), c = svgEl("g");
      ic.append(svgEl("rect", { class: "alan" }), svgEl("path", { class: "dokun", "stroke-width": 14 }), c); g.append(t, ic);
      d = { g, ic, c, t }; dugumler.set(o.id, d);
    }
    if (d.cizgiler !== o.cizgiler || d.renkler !== o.renkler || d.renk !== o.renk || d.surum !== kalemSurum) {
      const [r, a] = d.ic.children, grup = new Map();
      a.setAttribute("d", yolD(o.cizgiler));
      o.cizgiler.forEach((l, i) => { const k = cizgiRengi(o, i); if (!grup.has(k)) grup.set(k, []); grup.get(k).push(l); });
      d.c.replaceChildren(...[...grup].map(([k, l]) => svgEl("path", { class: "gorunen", style: kalemStil(k), d: yolD(l) })));
      d.renkler = o.renkler; d.renk = o.renk;
      for (const [k, v] of Object.entries({ x: -o.en / 2, y: -o.boy / 2, width: o.en, height: o.boy })) r.setAttribute(k, v);
      d.cizgiler = o.cizgiler;
    }
    const tar = taramaCizgileri(o), kal = kalinCizgiler(o);
    if (d.tar !== tar || d.kal !== kal || d.surum !== kalemSurum) {
      const yollar = [...tar]; if (kal) kal.forEach((l, i) => yollar.push([cizgiRengi(o, i), [l]]));
      d.t.replaceChildren(...yollar.map(([k, l]) => svgEl("path", { class: "gorunen", style: kalemStil(k), d: yolD(l) }))); d.tar = tar; d.kal = kal;
    }
    d.surum = kalemSurum; d.c.style.display = kal ? "none" : "";
    d.ic.setAttribute("transform", `translate(${o.x} ${o.y}) rotate(${o.rot}) scale(${o.sx} ${o.sy})`);
    d.g.classList.toggle("tasan", tasiyor(o)); d.g.classList.toggle("yapi", !!o.yapi);
    kap.append(d.g); kalan.delete(o.id);
  }
  for (const id of kalan) { dugumler.get(id).g.remove(); dugumler.delete(id); }
  tutamakCiz(); ozellikYaz(); paletYaz(); dugmeler();
}
const seciliNesne = () => nesneler.find((o) => o.id === secili);
function tutamakCiz() {
  const kap = $("#tutamaklar"), o = seciliNesne(); kap.replaceChildren();
  if (arac === "sec" && coklu.length) for (const n of secimdekiler()) { const k = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => donustur(n, [(x * n.en) / 2, (y * n.boy) / 2])); kap.append(svgEl("path", { d: yolD([[...k, k[0]]]) })); }
  if (!o || arac !== "sec") return;
  const e = o.en / 2, b = o.boy / 2, px = 1 / olcek;
  const k = [[-e, -b], [e, -b], [e, b], [-e, b]].map((p) => donustur(o, p));
  const r = (o.rot * Math.PI) / 180, ust = donustur(o, [0, -b]);
  const don = [ust[0] + Math.sin(r) * 26 * px, ust[1] - Math.cos(r) * 26 * px];
  kap.append(svgEl("path", { d: yolD(uclu(o) ? [[ust, don]] : [[...k, k[0]], [ust, don]]) }));
  if (uclu(o)) uclar(o).forEach((p, i) => kap.append(svgEl("circle", { cx: p[0], cy: p[1], r: 6 * px, "data-uc": i, class: "uc" })));
  else k.forEach((p, i) => kap.append(svgEl("circle", { cx: p[0], cy: p[1], r: 6 * px, "data-kose": i })));
  kap.append(svgEl("circle", { cx: don[0], cy: don[1], r: 6 * px, class: "dondur" }));
}

/* ---------- renk paneli ---------- */
function paletYaz() {
  const o = seciliNesne(), r = coklu.length ? null : o ? (o.renkler ? null : o.renk) : kalemRengi;
  $("#renkKime").textContent = coklu.length ? "seçili nesneler" : o ? (o.renkler ? "birden fazla kalem" : "seçili nesne") : "yeni çizilenler";
  document.querySelectorAll("#palet button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.renk === r));
  const k = r && kalemBul(r); $("#kalemAyar").hidden = !k || k.yok; if (!k || k.yok) return;
  $("#kalemAyar").dataset.id = k.id; yazAlan("#klAd", k.ad); yazAlan("#klUc", k.uc); $("#klSil").hidden = k.id.length === 7;
}
function paletKur() {
  $("#palet").replaceChildren(...ayar.kalemler.map((k) => {
    const b = document.createElement("button"); b.dataset.renk = k.id; b.title = `${k.ad}, ${tr(k.uc, 2).replace(/0$/, "")} mm`; b.setAttribute("aria-label", k.ad); b.style.background = k.renk;
    if (k.uc !== 0.4) b.textContent = tr(k.uc, 2).replace(/0$/, "");
    b.onclick = () => { const l = secimdekiler(); kalemRengi = k.id; if (l.length) { kaydetGecmis(); for (const o of l) { o.renk = k.id; o.renkler = null; } } ciz(); };
    return b;
  }));
}
async function kalemKaydet(liste) { ayar = await apiJson("/api/kalemler", { json: { kalemler: liste } }); kalemSurum++; cizilen.clear(); if (!ayar.kalemler.some((k) => k.id === kalemRengi)) kalemRengi = ayar.kalemler[0].id; paletKur(); ciz(); }
const kalemGuncelle = dene(async () => {
  const id = $("#kalemAyar").dataset.id, uc = parseFloat($("#klUc").value), ad = $("#klAd").value.trim(), k = kalemBul(id);
  if (k.uc === uc && k.ad === ad) return;
  try { await kalemKaydet(ayar.kalemler.map((x) => (x.id === id ? { ...x, uc, ad } : x))); } catch (e) { $("#klUc").value = k.uc; $("#klAd").value = k.ad; throw e; }
});
$("#klUc").addEventListener("change", kalemGuncelle); $("#klAd").addEventListener("change", kalemGuncelle);
$("#klEkle").onclick = dene(async () => {
  const k = kalemBul($("#kalemAyar").dataset.id), ayni = ayar.kalemler.filter((x) => x.renk === k.renk), kok = ayni[0].ad; let n = 2;
  while (ayar.kalemler.some((x) => x.id === k.renk + "-" + n || x.ad === kok + " " + n)) n++;
  const yeni = { id: k.renk + "-" + n, ad: kok + " " + n, renk: k.renk, uc: k.uc }, l = [...ayar.kalemler]; l.splice(l.indexOf(ayni[ayni.length - 1]) + 1, 0, yeni);
  await kalemKaydet(l); if (!seciliNesne()) kalemRengi = yeni.id; else { kaydetGecmis(); seciliNesne().renk = kalemRengi = yeni.id; } ciz(); $("#klUc").focus(); $("#klUc").select();
});
$("#klSil").onclick = dene(async () => {
  const k = kalemBul($("#kalemAyar").dataset.id); if (!(await onayla(`"${k.ad}" kalemi silinecek. Açık çizimde onu kullananlar aynı renkteki ilk kaleme geçer.`, "Sil"))) return;
  if (nesneler.some((o) => o.renk === k.id)) { kaydetGecmis(); for (const o of nesneler) if (o.renk === k.id) o.renk = k.renk; }
  if (kalemRengi === k.id) kalemRengi = k.renk; await kalemKaydet(ayar.kalemler.filter((x) => x.id !== k.id));
});

/* ---------- özellik paneli ---------- */
const ADLAR = { yazi: "Yazı", serbest: "Serbest çizim", svg: "SVG", cizgi: "Çizgi", ok: "Ok", kare: "Kare", daire: "Daire", yildiz: "Yıldız", cokgen: "Çokgen", ucgen: "Üçgen", parca: "Parça", desen: "Desen" };
function yazAlan(s, v) { const e = $(s); if (document.activeElement !== e) e.value = v; }
function ozellikYaz() {
  const o = seciliNesne(); $("#ozellik").hidden = !o; $("#cokluBolum").hidden = !coklu.length; $("#cokluSayi").textContent = coklu.length + " nesne seçili"; dizYaz(); desenYaz(); yerYaz(); if (!o) return;
  $("#ozBaslik").textContent = ADLAR[o.tur];
  $("#yaziAlan").hidden = o.tur !== "yazi"; $("#kenarAlan").hidden = o.tur !== "cokgen";
  if (o.tur === "yazi") {
    yazAlan("#ozMetin", o.p.metin); yazAlan("#ozFont", o.p.font); yazAlan("#ozBoy", yuv(o.p.boy * Math.abs(o.sy))); yazAlan("#ozHiza", o.p.hiza);
    const ek = yaziCizgileri(o.p).eksik; $("#harfUyari").hidden = !ek.length;
    $("#harfUyari").textContent = "Bu yazı tipinde olmayan karakterler çizilmez: " + ek.join(" ");
  }
  if (o.tur === "cokgen") yazAlan("#ozKenar", o.p.kenar);
  const ucgen = o.tur === "ucgen", cizgi = o.tur === "cizgi" || o.tur === "ok";
  $("#ucgenAlan").hidden = !ucgen; $("#cizgiAlan").hidden = !cizgi; $("#enBoyAlan").hidden = cizgi; $("#rotAlan").hidden = cizgi;
  if (ucgen) {
    $("#ucUyari").hidden = true;
    const b = ucgenBilgi(o); yazAlan("#ucSol", yuv(b.k[2])); yazAlan("#ucAlt", yuv(b.k[1])); yazAlan("#ucSag", yuv(b.k[0]));
    $("#ucAci").textContent = `Açılar: sol alt ${tr(b.aci.solAlt)}°, tepe ${tr(b.aci.tepe)}°, sağ alt ${tr(b.aci.sagAlt)}°`;
  }
  if (cizgi) { const [a, b] = uclar(o); yazAlan("#czBoy", yuv(ara(a, b))); yazAlan("#czAci", yuv(aciDer(a, b))); }
  $("#ozUzun").textContent = `Toplam çizgi boyu ${tr(dunya(o).reduce((t, l) => t + boyu(l), 0))} mm`;
  const uc = kalemBul(cizgiRengi(o, 0) || o.renk).uc, gec = gecisSayisi(o.kalin || 0, uc);
  if (document.activeElement !== $("#ozKalin")) $("#ozKalin").value = o.kalin || uc;
  $("#kalinNot").textContent = gec > 1 ? `${tr(uc, 2).replace(/0$/, "")} mm kalemle yan yana ${gec} geçiş` : "Kalemin kendi kalınlığı, tek geçiş";
  $("#taramaAlan").hidden = !taranabilir(o); $("#tarVar").checked = !!o.tarama; $("#tarAyar").hidden = !o.tarama;
  if (o.tarama) { yazAlan("#tarAra", o.tarama.ara); yazAlan("#tarAci", o.tarama.aci); $("#tarCapraz").checked = o.tarama.capraz; }
  yazAlan("#ozEn", yuv(o.en * o.sx)); yazAlan("#ozBoyu", yuv(o.boy * o.sy));
  yazAlan("#ozRot", yuv(o.rot));
}
/* Alan değişiklikleri: aynı alana art arda yazmak geçmişte tek adım sayılır. */
let sonAlan = null;
function degistir(alan, f) {
  const o = seciliNesne(); if (!o) return;
  if (sonAlan !== alan + o.id) { kaydetGecmis(); sonAlan = alan + o.id; }
  f(o); degisti = true; ciz();
}
document.addEventListener("focusout", () => (sonAlan = null));
const sayi = (e) => { const v = parseFloat(e.target.value); return Number.isFinite(v) ? v : null; };
function yenidenYaz(o, yeniP) {
  const once = kutu(dunya(o)); Object.assign(o.p, yeniP);
  const n = nesneYap("yazi", yaziCizgileri(o.p).l);
  o.cizgiler = n.cizgiler; o.en = n.en; o.boy = n.boy;
  const s = kutu(dunya(o)); if (o.cizgiler.length && once.en) { o.x += once.x - s.x; o.y += once.y - s.y; }
}
$("#ozMetin").addEventListener("input", (e) => degistir("metin", (o) => yenidenYaz(o, { metin: e.target.value })));
$("#ozFont").addEventListener("change", (e) => degistir("font", (o) => yenidenYaz(o, { font: e.target.value })));
$("#ozHiza").addEventListener("change", (e) => degistir("hiza", (o) => yenidenYaz(o, { hiza: +e.target.value })));
$("#ozBoy").addEventListener("input", (e) => { const v = sayi(e); if (v > 0) degistir("boy", (o) => { o.sx = o.sx / o.sy; o.sy = 1; yenidenYaz(o, { boy: v }); }); });
$("#ozKenar").addEventListener("input", (e) => {
  const v = Math.round(sayi(e)); if (!(v >= 3 && v <= 24)) return;
  degistir("kenar", (o) => kenarDegistir(o, v));
});
function ucgenGir() {
  const [sol, alt, sag] = ["#ucSol", "#ucAlt", "#ucSag"].map((s) => parseFloat($(s).value)), u = $("#ucUyari");
  if (![sol, alt, sag].every((v) => v > 0)) return;
  // Üçü birden yazılana kadar ara değerler üçgen olmayabilir: uyar, yazılanı silme
  const olur = sag + sol > alt * 1.0001 && sag + alt > sol * 1.0001 && alt + sol > sag * 1.0001;
  if (!olur) { u.hidden = false; return; }
  degistir("ucgen", (o) => ucgenKenar(o, sag, alt, sol));
}
for (const s of ["#ucSol", "#ucAlt", "#ucSag"]) $(s).addEventListener("change", ucgenGir);
function cizgiGir() {
  const u = parseFloat($("#czBoy").value), a = (parseFloat($("#czAci").value) * Math.PI) / 180; if (!(u > 0) || !Number.isFinite(a)) return;
  degistir("cizgi", (o) => { const [p] = uclar(o); ucYaz(o, [p, [p[0] + u * Math.cos(a), p[1] - u * Math.sin(a)]]); });
}
$("#czBoy").addEventListener("input", cizgiGir); $("#czAci").addEventListener("input", cizgiGir);
/* Çokgen aracının üst çubuğu: köşe sayısı çizmeden önce seçilir. */
function kenarSec(n) {
  kenarSayisi = n; document.querySelectorAll("[data-kenar]").forEach((b) => b.setAttribute("aria-pressed", +b.dataset.kenar === n));
  if (document.activeElement !== $("#kenarSayi")) $("#kenarSayi").value = n;
}
document.querySelectorAll("[data-kenar]").forEach((b) => (b.onclick = () => kenarSec(+b.dataset.kenar)));
$("#kenarSayi").addEventListener("input", (e) => { const v = Math.round(sayi(e)); if (v >= 3 && v <= 24) kenarSec(v); });
$("#kenarSayi").addEventListener("blur", () => kenarSec(kenarSayisi));
kenarSec(6);
$("#ozEn").addEventListener("input", (e) => { const v = sayi(e); if (v > 0) degistir("en", (o) => { if (!o.en) return; const k = v / (o.en * o.sx); o.sx *= k; if ($("#ozOran").checked) o.sy *= k; }); });
$("#ozBoyu").addEventListener("input", (e) => { const v = sayi(e); if (v > 0) degistir("boyu", (o) => { if (!o.boy) return; const k = v / (o.boy * o.sy); o.sy *= k; if ($("#ozOran").checked) o.sx *= k; }); });
/* Seçimin tamamının kâğıt kenarlarına uzaklığı; tek nesnede de çoklu seçimde de çalışır. */
const secimKutu = () => kutu(secimdekiler().flatMap(dunya));
const kenarUzak = (k) => ({ sol: k.x, sag: kagitEn() - k.x - k.en, ust: k.y, alt: kagitBoy() - k.y - k.boy });
function yerYaz() {
  const l = secimdekiler(); $("#yerBolum").hidden = !l.length; if (!l.length) return;
  const u = kenarUzak(secimKutu()); document.querySelectorAll("[data-yer]").forEach((e) => { if (document.activeElement !== e) e.value = yuv(u[e.dataset.yer]); });
  const n = l.filter((o) => o.yapi).length; $("#yapiVar").checked = n === l.length; $("#yapiVar").indeterminate = n > 0 && n < l.length;
}
document.querySelectorAll("[data-yer]").forEach((e) => e.addEventListener("input", (ev) => {
  const v = sayi(ev), l = secimdekiler(), t = e.dataset.yer; if (v === null || !l.length) return;
  const im = "yer" + t + l.map((o) => o.id).join(); if (sonAlan !== im) { kaydetGecmis(); sonAlan = im; }
  const f = v - kenarUzak(secimKutu())[t]; for (const o of l) { if (t === "sol") o.x += f; if (t === "sag") o.x -= f; if (t === "ust") o.y += f; if (t === "alt") o.y -= f; } ciz();
}));
$("#yapiVar").onchange = (e) => { kaydetGecmis(); for (const o of secimdekiler()) o.yapi = e.target.checked; ciz(); };
$("#ozRot").addEventListener("input", (e) => { const v = sayi(e); if (v !== null) degistir("rot", (o) => (o.rot = v)); });
$("#tarVar").onchange = (e) => { sonAlan = null; degistir("tara", (o) => (o.tarama = e.target.checked ? { ara: 1.5, aci: 45, capraz: false } : null)); sonAlan = null; };
$("#tarCapraz").onchange = (e) => { sonAlan = null; degistir("capraz", (o) => (o.tarama = { ...o.tarama, capraz: e.target.checked })); sonAlan = null; };
$("#tarAra").addEventListener("input", (e) => { const v = sayi(e); if (v >= 0.3 && v <= 20) degistir("ara", (o) => (o.tarama = { ...o.tarama, ara: v })); });
$("#tarAci").addEventListener("input", (e) => { const v = sayi(e); if (v !== null) degistir("aci", (o) => (o.tarama = { ...o.tarama, aci: v })); });
$("#ozKalin").addEventListener("input", (e) => { const v = sayi(e); if (v >= 0.1 && v <= 20) degistir("kalin", (o) => (o.kalin = v > kalemBul(cizgiRengi(o, 0) || o.renk).uc + 0.02 ? v : null)); });
function ortala(o) { const k = kutu(dunya(o)); o.x += kagitEn() / 2 - k.x - k.en / 2; o.y += kagitBoy() / 2 - k.y - k.boy / 2; }
$("#ortala").onclick = () => { kaydetGecmis(); ortala(seciliNesne()); ciz(); };
const esle = (o, ek = {}) => ({ ...o, p: { ...o.p }, cizgiler: o.cizgiler.slice(), id: sayac++, ...ek });
function koyVeSec(l) { kaydetGecmis(); nesneler.push(...l); if (arac !== "sec") aracSec("sec"); secimYap(l.map((o) => o.id)); ciz(); }
function cogalt() { const l = secimdekiler(); if (l.length) koyVeSec(l.map((o) => esle(o, { x: o.x + 5, y: o.y + 5 }))); }
/* Pano sayfada durur: başka bir çizim açılınca da yapıştırılabilir. */
let pano = [], panoKac = 0;
function kopyala() { const l = secimdekiler(); if (!l.length) return; pano = l.map((o) => esle(o)); panoKac = 0; dugmeler(); bildir(l.length > 1 ? l.length + " nesne kopyalandı." : "Kopyalandı."); }
function yapistir() { if (!pano.length) return; const k = 5 * ++panoKac; koyVeSec(pano.map((o) => esle(o, { x: o.x + k, y: o.y + k }))); }
$("#kopyala").onclick = kopyala; $("#yapistir").onclick = yapistir;
function sil() { const l = secimdekiler(); if (!l.length) return; kaydetGecmis(); nesneler = nesneler.filter((o) => !l.includes(o)); secimYap([]); ciz(); }
$("#cogalt").onclick = cogalt; $("#sil").onclick = sil;

/* ---------- yapı çizgileri ve yakalama ---------- */
/* Yapı çizgisi: yapi alanı true olan nesne. Görünür, tutunulur, plotter'a gitmez. Altta durur ki şekillerin önüne geçmesin. */
function yapiEkle(a, b) { const o = nesneYap("cizgi", [[a, b]]); o.yapi = true; kaydetGecmis(); nesneler.unshift(o); ciz(); }
const kilavuz = (ek, v) => (ek === "x" ? [[v, 0], [v, kagitBoy()]] : [[0, v], [kagitEn(), v]]);
$("#ypEkle").onclick = () => {
  const v = parseFloat($("#ypMm").value), t = $("#ypYer").value; if (!Number.isFinite(v)) return bildir("Uzaklığa bir sayı yaz.", true);
  if (t === "secili") {
    const o = seciliNesne(); if (!o || o.tur !== "cizgi") return bildir("Önce kâğıtta tek bir çizgi seç.", true);
    const [a, b] = uclar(o), u = ara(a, b) || 1, n = [((a[1] - b[1]) / u) * v, ((b[0] - a[0]) / u) * v];
    return yapiEkle([a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]]);
  }
  const x = t === "sol" || t === "sag", son = x ? kagitEn() : kagitBoy(); if (v < 0 || v > son) return bildir("Bu uzaklık kâğıdın dışında kalıyor.", true);
  yapiEkle(...kilavuz(x ? "x" : "y", t === "sag" || t === "alt" ? son - v : v));
};
$("#ypSil").onclick = () => { if (!nesneler.some((o) => o.yapi)) return; kaydetGecmis(); nesneler = nesneler.filter((o) => !o.yapi); secimYap(secimdekiler().map((o) => o.id)); ciz(); };
/* Tutunulacak yerler: x/y (dikey ve yatay hizalar), n (noktalar), c (eğik yapı çizgileri, iki yana sonsuz) */
function hedefler(haric = []) {
  const W = kagitEn(), H = kagitBoy(), h = { x: [0, W / 2, W], y: [0, H / 2, H], n: [[0, 0], [W, 0], [W, H], [0, H], [W / 2, H / 2]], c: [] };
  for (const o of nesneler) {
    if (haric.includes(o) || !o.cizgiler.length) continue;
    const l = dunya(o), k = kutu(l), duz = o.tur === "cizgi";
    if (o.yapi && duz) {
      const [a, b] = l[0];
      if (Math.abs(a[0] - b[0]) < 0.01) { h.x.push(a[0]); continue; }
      if (Math.abs(a[1] - b[1]) < 0.01) { h.y.push(a[1]); continue; }
      h.c.push([a, b]);
    } else { h.x.push(k.x, k.x + k.en / 2, k.x + k.en); h.y.push(k.y, k.y + k.boy / 2, k.y + k.boy); h.n.push([k.x + k.en / 2, k.y + k.boy / 2]); }
    if (duz) h.n.push([(l[0][0][0] + l[0][1][0]) / 2, (l[0][0][1] + l[0][1][1]) / 2]);
    if (h.n.length < 4000) for (const q of l) h.n.push(...(q.length <= 30 ? q : [q[0], q[q.length - 1]]));
  }
  for (let i = 0; i < h.c.length; i++) for (let j = 0; j < i; j++) {
    const [a, b] = h.c[i], [c, d] = h.c[j], p = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]); if (Math.abs(p) < 1e-6) continue;
    const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / p; h.n.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
  }
  return h;
}
const izdusum = (p, [a, b]) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy); return [a[0] + t * dx, a[1] + t * dy]; };
/* nokta: köşe ve eğik çizgi için denenecek noktalar; xs/ys: hizalanacak değerler. Eklenecek kaymayı verir. */
function yakalaBul(nokta_, xs, ys, h) {
  const pay = 8 / olcek; let en = pay, s = null;
  for (const p of nokta_) for (const q of h.n) { if (Math.abs(p[0] - q[0]) > en || Math.abs(p[1] - q[1]) > en) continue; const d = ara(p, q); if (d < en) { en = d; s = { dx: q[0] - p[0], dy: q[1] - p[1], sx: true, sy: true, n: q }; } }
  if (s) return s;
  for (const p of nokta_) for (const c of h.c) { const q = izdusum(p, c), d = ara(p, q); if (d < en) { en = d; s = { dx: q[0] - p[0], dy: q[1] - p[1], sx: true, sy: true, n: q }; } }
  if (s) return s;
  const eksen = (v, l) => { let e = pay, f = null; for (const a of v) for (const b of l) if (Math.abs(b - a) < e) { e = Math.abs(b - a); f = [b - a, b]; } return f; };
  const x = eksen(xs, h.x), y = eksen(ys, h.y);
  return { dx: x ? x[0] : 0, dy: y ? y[0] : 0, sx: !!x, sy: !!y, x: x && x[1], y: y && y[1] };
}
function yakalaCiz(s) {
  const d = []; if (s && s.sx && !s.n) d.push([[s.x, 0], [s.x, kagitBoy()]]); if (s && s.sy && !s.n) d.push([[0, s.y], [kagitEn(), s.y]]);
  $("#yakalama").replaceChildren(...(d.length ? [svgEl("path", { d: yolD(d) })] : []), ...(s && s.n ? [svgEl("circle", { cx: s.n[0], cy: s.n[1], r: 6 / olcek })] : []));
}
const yakalaAcik = (e) => $("#yakala").checked && !e.altKey;
let sonYakala = null;
function yakalaNokta(p, h, e) {
  if (!yakalaAcik(e)) { sonYakala = null; yakalaCiz(null); return p; }
  sonYakala = yakalaBul([p], [p[0]], [p[1]], h); yakalaCiz(sonYakala); return [p[0] + sonYakala.dx, p[1] + sonYakala.dy];
}
const cizerYakalar = (a) => a === "cokgen" || a === "cizgi" || a === "ok" || SEKIL[a];

/* ---------- hizalama, çizgiye dizme, desen ---------- */
const gercekKutu = (o) => kutu(kalinCizgiler(o) || dunya(o));
document.querySelectorAll("[data-hizala]").forEach((b) => (b.onclick = () => {
  // Seçimde yapı çizgisi varsa o yerinde kalır, ötekiler ona hizalanır
  const s = secimdekiler(), yp = s.filter((o) => o.yapi), l = yp.length && yp.length < s.length ? s.filter((o) => !o.yapi) : s; if (s.length < 2) return;
  const [ek, k] = b.dataset.hizala.split(","), u = ek === "x" ? "en" : "boy", t = l.map((o) => kutu(dunya(o)));
  let bas = 0, son = ek === "x" ? kagitEn() : kagitBoy();
  if ($("#hizaYer").value === "secim") { const r = l === s ? t : yp.map((o) => kutu(dunya(o))); bas = Math.min(...r.map((q) => q[ek])); son = Math.max(...r.map((q) => q[ek] + q[u])); }
  kaydetGecmis(); l.forEach((o, i) => (o[ek] += bas + (son - bas - t[i][u]) * +k - t[i][ek])); ciz();
}));
document.querySelectorAll("[data-dagit]").forEach((b) => (b.onclick = () => {
  const ek = b.dataset.dagit, u = ek === "x" ? "en" : "boy", l = secimdekiler().filter((o) => !o.yapi).map((o) => ({ o, k: kutu(dunya(o)) })).sort((a, c) => a.k[ek] + a.k[u] / 2 - c.k[ek] - c.k[u] / 2);
  if (l.length < 3) return bildir("Eşit aralık için en az üç nesne seç.", true);
  const bas = l[0].k[ek], son = Math.max(...l.map((q) => q.k[ek] + q.k[u])), bosluk = (son - bas - l.reduce((t, q) => t + q.k[u], 0)) / (l.length - 1);
  kaydetGecmis(); let yer = bas; for (const q of l) { q.o[ek] += yer - q.k[ek]; yer += q.k[u] + bosluk; } ciz();
}));
/* Çizgiye dizme: yol, tek çizgili nesnelerden seçilir; önce çizgiye benzeyenler önerilir. */
const YOL_SIRA = ["cizgi", "serbest", "ok", "daire", "cokgen", "ucgen", "yildiz", "kare", "parca", "svg"];
const yolAdaylari = () => secimdekiler().filter((o) => o.tur === "ok" || (o.cizgiler.length === 1 && YOL_SIRA.includes(o.tur))).sort((a, b) => YOL_SIRA.indexOf(a.tur) - YOL_SIRA.indexOf(b.tur));
function dizYaz() {
  if (!coklu.length) return;
  const l = yolAdaylari(), s = $("#dizYol"), imza = coklu.join() + "|" + l.map((o) => o.id).join();
  $("#dizYok").hidden = !!l.length; $("#dizAyar").hidden = !l.length;
  if (s.dataset.imza === imza) return;
  const eski = +s.value; s.dataset.imza = imza;
  s.replaceChildren(...l.map((o) => new Option(`${ADLAR[o.tur]}, ${tr(boyu(dunya(o)[0]), 0)} mm`, o.id)));
  if (l.some((o) => o.id === eski)) s.value = eski;
  $("#dizAdet").value = coklu.length === 2 ? 5 : coklu.length - 1;
}
/* Yolun başından u mm ilerideki nokta */
function yolNokta(l, u) {
  for (let i = 1; i < l.length; i++) {
    const [a, b] = [l[i - 1], l[i]], d = ara(a, b);
    if (d > 0 && u <= d) { const t = Math.max(0, u / d); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    u -= d;
  }
  return l[l.length - 1];
}
/* Oradaki yön (derece): noktanın iki yanına bakar, köşede ikisinin ortasını verir */
function yolYon(l, u, boy, kap) {
  const h = Math.min(0.5, boy / 4), yer = (v) => yolNokta(l, kap ? (v + boy) % boy : Math.max(0, Math.min(boy, v))), a = yer(u - h), b = yer(u + h);
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
}
$("#diz").onclick = () => {
  const yol = nesneler.find((o) => o.id === +$("#dizYol").value), l = secimdekiler().filter((o) => o !== yol && !o.yapi), n = Math.round(parseFloat($("#dizAdet").value));
  if (!yol || !l.length) return;
  if (!(n >= l.length && n <= 500)) return bildir(`Sayı en az ${l.length}, en çok 500 olmalı.`, true);
  const c = dunya(yol)[0], u = boyu(c), kap = kapali(c), adim = u / (kap ? n : Math.max(1, n - 1));
  kaydetGecmis(); const hepsi = [];
  for (let i = 0; i < n; i++) {
    const kay = l[i % l.length], o = i < l.length ? kay : esle(kay), v = n === 1 && !kap ? u / 2 : i * adim, y = { n: yolNokta(c, v), a: yolYon(c, v, u, kap) };
    if (i >= l.length) nesneler.push(o);
    hepsi.push([o, y]);
  }
  for (const [o, y] of hepsi) {
    if ($("#dizDon").checked) o.rot = yuv(y.a, 2);
    o.x = y.n[0]; o.y = y.n[1];
  }
  secimYap([yol.id, ...hepsi.map(([o]) => o.id)]); ciz(); bildir(`${n} nesne çizgiye dizildi. Çizgi duruyor, istemiyorsan silebilirsin.`);
};
/* Desen: seçimin tamamı bir karo sayılır, kâğıda sığan bütün karolar ortalanarak dizilir. */
function desenHesap() {
  const l = secimdekiler().filter((o) => !o.yapi); if (!l.length) return null;
  const [bx, by, pay] = ["#dsX", "#dsY", "#dsPay"].map((s) => parseFloat($(s).value)); if (![bx, by, pay].every((v) => v >= 0)) return { hata: "Boşluklar ve kenar payı 0 ya da daha büyük olmalı." };
  const k = kutu(l.flatMap((o) => { const q = gercekKutu(o); return [[[q.x, q.y], [q.x + q.en, q.y + q.boy]]]; }));
  const W = kagitEn() - 2 * pay, H = kagitBoy() - 2 * pay, ax = Math.max(k.en + bx, 0.5), ay = Math.max(k.boy + by, 0.5);
  const sutun = Math.floor((W - k.en) / ax + 1 + 1e-6), satir = Math.floor((H - k.boy) / ay + 1 + 1e-6);
  if (sutun < 1 || satir < 1) return { hata: "Seçim, kenar payıyla birlikte kâğıda sığmıyor." };
  const tugla = $("#dsTugla").checked, x0 = pay + (W - (sutun - 1) * ax - k.en) / 2 - k.x, y0 = pay + (H - (satir - 1) * ay - k.boy) / 2 - k.y;
  // Tuğlada tek sıralar yarım adım kayar; sığmıyorsa bir karo eksik olur, sığıyorsa hepsi birlikte ortalanır
  const tam = tugla && satir > 1 && (sutun - 0.5) * ax + k.en <= W + 1e-6, kay = tam ? -ax / 4 : 0, yer = [];
  for (let r = 0; r < satir; r++) { const tek = tugla && r % 2; for (let s = 0; s < (tek && !tam ? sutun - 1 : sutun); s++) yer.push([x0 + kay + (s + (tek ? 0.5 : 0)) * ax, y0 + r * ay]); }
  return { l, yer, sutun, satir, nokta: yer.length * l.reduce((t, o) => t + o.cizgiler.reduce((a, c) => a + c.length, 0), 0) };
}
function desenYaz() {
  const h = desenHesap(); $("#desenBolum").hidden = !h; if (!h) return;
  const cok = h.nokta > 300000; $("#desen").disabled = !!h.hata || cok; $("#dsNot").classList.toggle("hatali", !!h.hata || cok);
  $("#dsNot").textContent = h.hata || (cok ? `${h.yer.length} tekrar çok fazla. Boşluğu artır ya da şekli büyüt.` : `${h.satir} sıra, toplam ${h.yer.length} tekrar`);
}
for (const s of ["#dsX", "#dsY", "#dsPay", "#dsTugla"]) $(s).addEventListener("input", desenYaz);
$("#desen").onclick = () => {
  const h = desenHesap(); if (!h || h.hata) return;
  const yeni = h.l.map((o) => {
    const c = dunya(o), l = [], r = [];
    for (const [x, y] of h.yer) c.forEach((q, i) => { l.push(q.map(([a, b]) => [a + x, b + y])); r.push(cizgiRengi(o, i)); });
    const n = cizgilerden(l, r, o.kalin, taranabilir(o) ? o.tarama : null); n.tur = "desen"; return n;
  });
  kaydetGecmis(); nesneler = nesneler.filter((o) => !h.l.includes(o)); nesneler.push(...yeni); secimYap(yeni.map((o) => o.id)); ciz();
  bildir(`${h.yer.length} tekrarlı desen yapıldı. Geri almak için Ctrl/Cmd+Z.`);
};

/* ---------- araçlar ve fare/dokunma ---------- */
function aracSec(a) {
  arac = a; olcumSil(); kesSifirla(); $("#kesCubuk").hidden = a !== "kes"; if (a !== "sec") secimYap([]);
  document.querySelectorAll("[data-arac]").forEach((b) => b.classList.toggle("aktif", b.dataset.arac === a));
  kagit.classList.toggle("ciz", a !== "sec"); $("#cokgenCubuk").hidden = a !== "cokgen"; $("#olcCubuk").hidden = a !== "olc"; ciz();
}
document.querySelectorAll("[data-arac]").forEach((b) => (b.onclick = () => aracSec(b.dataset.arac)));
const nokta = (e) => { const m = kagit.getScreenCTM().inverse(); return [e.clientX * m.a + m.e, e.clientY * m.d + m.f]; };
let is = null;
/* Kaydırma ve yakınlaştırma: iki parmak, orta tuş, boşluk + sürükleme, tekerlek */
const parmaklar = new Map(); let bosluk = false, tasima = null, kistirma = null;
function isIptal() {
  if (!is) return;
  if (is.gecmis) { nesneler = gecmis.pop(); secimYap(secimdekiler().map((o) => o.id)); }
  if (is.tip === "kesAlan" || is.tip === "secAlan") alanCiz(null);
  is = null; $("#onizleme").replaceChildren(); yakalaCiz(null); olcumSil(); ciz();
}
const kistir = () => { const [a, b] = [...parmaklar.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, u: Math.max(10, ara(a, b)) }; };
kagit.addEventListener("wheel", (e) => {
  e.preventDefault(); const kat = e.deltaMode === 1 ? 16 : 1;
  if (e.ctrlKey || e.metaKey) yakinlas(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * kat)) * 0.01), e.clientX, e.clientY);
  else kaydir(-e.deltaX * kat, -e.deltaY * kat);
}, { passive: false });
kagit.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch") {
    parmaklar.set(e.pointerId, [e.clientX, e.clientY]);
    if (parmaklar.size === 2) { isIptal(); kistirma = kistir(); }
    if (parmaklar.size >= 2) { kagit.setPointerCapture(e.pointerId); e.stopImmediatePropagation(); return; }
  }
  if (e.button === 1 || (bosluk && !e.button)) { e.preventDefault(); e.stopImmediatePropagation(); isIptal(); tasima = { id: e.pointerId, x: e.clientX, y: e.clientY }; kagit.setPointerCapture(e.pointerId); kagit.classList.add("tutuyor"); }
});
kagit.addEventListener("pointermove", (e) => {
  if (parmaklar.has(e.pointerId)) parmaklar.set(e.pointerId, [e.clientX, e.clientY]);
  if (kistirma) {
    e.stopImmediatePropagation(); if (parmaklar.size !== 2) return;
    const y = kistir(); kaydir(y.x - kistirma.x, y.y - kistirma.y); yakinlas(y.u / kistirma.u, y.x, y.y); kistirma = y;
  } else if (tasima && tasima.id === e.pointerId) { e.stopImmediatePropagation(); kaydir(e.clientX - tasima.x, e.clientY - tasima.y); tasima.x = e.clientX; tasima.y = e.clientY; }
});
for (const t of ["pointerup", "pointercancel"]) kagit.addEventListener(t, (e) => {
  parmaklar.delete(e.pointerId);
  // Parmakların ikisi de kalkana kadar çizime dönülmez
  if (kistirma) { e.stopImmediatePropagation(); if (!parmaklar.size) kistirma = null; else if (parmaklar.size === 2) kistirma = kistir(); }
  if (tasima && tasima.id === e.pointerId) { e.stopImmediatePropagation(); tasima = null; kagit.classList.remove("tutuyor"); }
});
addEventListener("keyup", (e) => { if (e.key === " ") { bosluk = false; kagit.classList.remove("tasinir"); } });
addEventListener("blur", () => { bosluk = false; kagit.classList.remove("tasinir"); });
$("#yakin").onclick = () => yakinlas(1.4); $("#uzak").onclick = () => yakinlas(1 / 1.4); $("#sigdir").onclick = sigdir;
function ekle(o) { kaydetGecmis(); nesneler.push(o); secimYap([o.id]); }
function onizle(l) { const p = svgEl("path", { d: yolD(l), style: kalemStil(kalemRengi) }); $("#onizleme").replaceChildren(p); }
function silgi(p) {
  const pay = 7 / olcek;
  for (const o of [...nesneler].reverse()) {
    const l = dunya(o), i = l.findIndex((c) => cizgiUzaklik(p, c) <= pay); if (i < 0) continue;
    if (!is.gecmis) { kaydetGecmis(); is.gecmis = true; }
    if (["svg", "serbest", "parca", "desen"].includes(o.tur) && l.length > 1) {
      const n = nesneYap(o.tur, l.filter((_, j) => j !== i), o.p); n.id = o.id; n.renk = o.renk; n.tarama = o.tarama; n.kalin = o.kalin; n.yapi = o.yapi; n.renkler = o.renkler && o.renkler.filter((_, j) => j !== i);
      nesneler[nesneler.indexOf(o)] = n;
    } else nesneler = nesneler.filter((n) => n !== o);
    return ciz();
  }
}
kagit.addEventListener("pointerdown", (e) => {
  if (e.button || is) return;
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  let p = nokta(e); e.preventDefault(); kagit.setPointerCapture(e.pointerId);
  // Cetvelden kâğıda sürükleme yapı çizgisi ekler
  const m = CETVEL / olcek, { ust, sol } = cetvelYer, solda = p[0] < sol && p[0] >= sol - m, ustte = p[1] < ust && p[1] >= ust - m;
  if (!e.target.closest("#tutamaklar") && ((solda && p[1] >= ust && p[1] <= kagitBoy()) || (ustte && p[0] >= sol && p[0] <= kagitEn()))) { is = { tip: "kilavuz", ek: solda ? "x" : "y", v: null, kimlik: e.pointerId }; return; }
  if (cizerYakalar(arac)) { is = { h: hedefler() }; p = yakalaNokta(p, is.h, e); }
  if (arac === "sec") {
    const o = seciliNesne(), h = e.target;
    if (o && h.dataset.uc !== undefined) is = { tip: "uc", o, i: +h.dataset.uc, h: hedefler([o]) };
    else if (o && h.dataset.kose !== undefined) { is = { tip: "boyut", o, ilk: { ...o }, kose: +h.dataset.kose, h: hedefler([o]) }; }
    else if (o && h.classList.contains("dondur")) { is = { tip: "dondur", o }; }
    else {
      const g = h.closest(".nesne"), id = g && +g.dataset.id, eldeki = secimdekiler().map((n) => n.id);
      if (!g) { if (!e.shiftKey) secimYap([]); is = { tip: "secAlan", a: p, onceki: e.shiftKey ? eldeki : [] }; ciz(); }
      else {
        if (e.shiftKey) secimYap(eldeki.includes(id) ? eldeki.filter((x) => x !== id) : [...eldeki, id]); else if (!eldeki.includes(id)) secimYap([id]);
        ciz(); const n = nesneler.find((x) => x.id === id); is = { tip: "tasi", o: n, p, l: secimdekiler().map((x) => [x, x.x, x.y]), tikla: !e.shiftKey && coklu.length ? id : null }; is.h = hedefler(is.l.map(([x]) => x)); is.k = secimKutu(); is.uclar = anahtarNoktalar(is.l.map(([x]) => x), is.k);
      }
    }
  } else if (arac === "kes") { kesSifirla(); is = { tip: "kesAlan", a: p, l: [p] }; }
  else if (arac === "olc") { olcumSil(); const veri = [...nesneler.flatMap(dunya), ...kutuAlan([0, 0], [kagitEn(), kagitBoy()]).map((q, i, l) => [q, l[(i + 1) % 4]])]; is = { tip: "olc", veri, ham: p, a: tutun(p, veri) }; }
  else if (arac === "kalem") is = { tip: "kalem", l: [p] };
  else if (arac === "silgi") { is = { tip: "silgi" }; silgi(p); }
  else if (arac === "yazi") is = { tip: "yazi", p };
  else if (arac === "cokgen") { is = { tip: "cokgen", m: p, r: 0, h: is.h }; }
  else is = { tip: "sekil", tur: arac, a: p, b: p, h: is.h };
  if (is) is.kimlik = e.pointerId;
});
/* Taşınan seçimde köşeye ya da eğik çizgiye tutunabilecek noktalar */
function anahtarNoktalar(l, k) {
  const n = [[k.x + k.en / 2, k.y + k.boy / 2]]; for (const o of l) for (const q of dunya(o)) if (q.length <= 30 && n.length < 60) n.push(...q); return n;
}
kagit.addEventListener("pointerleave", () => imlecYaz(null));
kagit.addEventListener("pointermove", (e) => {
  if (ayar) imlecYaz(nokta(e));
  if (!is || e.pointerId !== is.kimlik) return;
  let p = nokta(e); const o = is.o;
  if (is.tip === "kilavuz") {
    const i = is.ek === "x" ? 0 : 1, son = i ? kagitBoy() : kagitEn(); is.v = p[i] >= 0 && p[i] <= son ? Math.round(p[i] * 2) / 2 : null;
    $("#yakalama").replaceChildren(...(is.v === null ? [] : [svgEl("path", { d: yolD([kilavuz(is.ek, is.v)]) })]));
    if (is.v === null) etiketSil(); else etiketYaz(p, i ? `üstten ${tr(is.v)} · alttan ${tr(son - is.v)} mm` : `soldan ${tr(is.v)} · sağdan ${tr(son - is.v)} mm`);
    return;
  }
  if (["uc", "sekil", "cokgen", "boyut"].includes(is.tip) && is.h) { if (e.shiftKey && is.tip !== "cokgen") { sonYakala = null; yakalaCiz(null); } else p = yakalaNokta(p, is.h, e); }
  if (o && !is.gecmis) {
    if (is.tip === "tasi" && Math.hypot(p[0] - is.p[0], p[1] - is.p[1]) * olcek < 3) return;
    kaydetGecmis(); is.gecmis = true;
  }
  if (is.tip === "olc") {
    if (!is.surdu && ara(p, is.ham) * olcek < 4) return;
    is.surdu = true; olcumCiz(is.a, tutun(p, is.veri));
  } else if (is.tip === "uc") {
    const u = uclar(o); let q = p;
    if (e.shiftKey && o.tur !== "ucgen") { const s = u[1 - is.i], d = ara(s, p), t = Math.round(Math.atan2(p[1] - s[1], p[0] - s[0]) / (Math.PI / 12)) * (Math.PI / 12); q = [s[0] + d * Math.cos(t), s[1] + d * Math.sin(t)]; }
    u[is.i] = q; ucYaz(o, u); ciz();
    etiketYaz(q, o.tur === "ucgen" ? "Kenarlar " + (({ k }) => `${tr(k[2])} · ${tr(k[1])} · ${tr(k[0])}`)(ucgenBilgi(o)) + " mm" : cizgiMetin(...uclar(o)));
  } else if (is.tip === "tasi") { 
    let dx = p[0] - is.p[0], dy = p[1] - is.p[1]; const k = is.k;
    if (yakalaAcik(e)) {
      const s = yakalaBul(is.uclar.map(([x, y]) => [x + dx, y + dy]), [k.x + dx, k.x + k.en / 2 + dx, k.x + k.en + dx], [k.y + dy, k.y + k.boy / 2 + dy, k.y + k.boy + dy], is.h);
      dx += s.dx; dy += s.dy; yakalaCiz(s);
    } else yakalaCiz(null);
    for (const [n, x, y] of is.l) { n.x = x + dx; n.y = y + dy; } ciz();
    const u = kenarUzak({ ...k, x: k.x + dx, y: k.y + dy }); etiketYaz(p, `sol ${tr(u.sol)} · sağ ${tr(u.sag)} · üst ${tr(u.ust)} · alt ${tr(u.alt)}`);
  }
  else if (is.tip === "secAlan") { is.b = p; alanCiz(kutuAlan(is.a, p)); }
  else if (is.tip === "kesAlan") { is.b = p; if (kesSekil === "kutu") { alanCiz(kutuAlan(is.a, p)); etiketYaz(p, kutuMetin([[is.a, p]])); } else { is.l.push(p); alanCiz(is.l); } }
  else if (is.tip === "dondur") {
    let a = (Math.atan2(p[1] - o.y, p[0] - o.x) * 180) / Math.PI + 90; if (a > 180) a -= 360;
    o.rot = e.shiftKey ? Math.round(a / 15) * 15 : Math.round(a); ciz();
  } else if (is.tip === "boyut") {
    const i = is.ilk, sx = [-1, 1, 1, -1][is.kose], sy = [-1, -1, 1, 1][is.kose];
    const karsi = [(-sx * i.en) / 2, (-sy * i.boy) / 2], q = tersi(i, p);
    let kx = i.en ? (sx * (q[0] - karsi[0])) / i.en : 1, ky = i.boy ? (sy * (q[1] - karsi[1])) / i.boy : 1;
    if ($("#ozOran").checked) { const s = sonYakala, tek = s && s.sx !== s.sy && !(i.rot % 90); kx = ky = !i.en ? ky : !i.boy ? kx : tek ? (s.sx === !(i.rot % 180) ? kx : ky) : Math.max(kx, ky); }
    const enaz = (b, s) => (b ? 0.5 / (b * s) : 1);
    kx = Math.max(kx, enaz(i.en, i.sx)); ky = Math.max(ky, enaz(i.boy, i.sy));
    o.sx = i.sx * kx; o.sy = i.sy * ky;
    const sabit = donustur(i, karsi); o.x = i.x; o.y = i.y; const yeni = donustur(o, karsi);
    o.x += sabit[0] - yeni[0]; o.y += sabit[1] - yeni[1]; ciz(); etiketYaz(p, `${tr(o.en * o.sx)} × ${tr(o.boy * o.sy)} mm`);
  } else if (is.tip === "kalem") {
    for (const c of e.getCoalescedEvents ? [...e.getCoalescedEvents(), e] : [e]) is.l.push(nokta(c));
    onizle([is.l]);
  } else if (is.tip === "silgi") silgi(p);
  else if (is.tip === "cokgen") {
    is.r = Math.hypot(p[0] - is.m[0], p[1] - is.m[1]); const a = 4 / olcek, [x, y] = is.m;
    onizle([...cokgenCizgi(kenarSayisi, is.m, is.r), [[x - a, y], [x + a, y]], [[x, y - a], [x, y + a]]]);
    etiketYaz(p, `yarıçap ${tr(is.r)} mm · kenar ${tr(2 * is.r * Math.sin(Math.PI / kenarSayisi))} mm`);
  } else if (is.tip === "sekil") { is.b = p; is.esit = e.shiftKey; const l = sekilCizgileri(is.tur, is.a, p, is.esit); onizle(l); etiketYaz(p, is.tur === "cizgi" || is.tur === "ok" ? cizgiMetin(l[0][0], l[0][1]) : kutuMetin(l)); }
});
function birak(e) {
  if (!is || e.pointerId !== is.kimlik) return;
  const b = is; is = null; $("#onizleme").replaceChildren(); yakalaCiz(null); sonYakala = null;
  if (b.tip === "kilavuz") { etiketSil(); if (e.type !== "pointercancel" && b.v != null) yapiEkle(...kilavuz(b.ek, b.v)); return; }
  if (b.tip === "olc") { if (e.type === "pointercancel") olcumSil(); else if (!b.surdu) cizgiOlc(b.ham); return; }
  etiketSil();
  if (b.tip === "secAlan") {
    alanCiz(null); if (e.type === "pointercancel" || !b.b || ara(b.a, b.b) * olcek < 4) return;
    const k = kutu([[b.a, b.b]]), ic = nesneler.filter((o) => { const n = kutu(dunya(o)); return n.x >= k.x && n.y >= k.y && n.x + n.en <= k.x + k.en && n.y + n.boy <= k.y + k.boy; }).map((o) => o.id);
    secimYap([...new Set([...b.onceki, ...ic])]); return ciz();
  }
  if (b.tip === "kesAlan") {
    const alan = b.b && (kesSekil === "kutu" ? kutuAlan(b.a, b.b) : sadelestir(b.l, 1 / olcek)), k = alan && kutu([alan]);
    if (e.type === "pointercancel" || !alan || alan.length < 3 || Math.min(k.en, k.boy) * olcek < 4) return kesSifirla();
    kesAlan = alan; alanCiz(alan); $("#kesIpucu").hidden = true; document.querySelectorAll("[data-kesis]").forEach((x) => (x.disabled = false)); return;
  }
  if (b.tip === "tasi" && !b.gecmis && b.tikla) { secimYap([b.tikla]); return ciz(); }
  if (e.type === "pointercancel") return ciz();
  if (b.tip === "kalem") {
    let l = b.l; if (l.length < 2) l = [l[0], [l[0][0] + 0.05, l[0][1]]];
    kaydetGecmis(); nesneler.push(nesneYap("serbest", [sadelestir(yumusat(sadelestir(l, Math.min(0.25, 1 / olcek))), 0.03)])); ciz();
  } else if (b.tip === "sekil") {
    let { a, b: c } = b;
    if (Math.hypot(c[0] - a[0], c[1] - a[1]) * olcek < 4) { a = [a[0] - 15, a[1] - 15]; c = [a[0] + 30, a[1] + 30]; if (b.tur === "cizgi" || b.tur === "ok") a[1] = c[1] = a[1] + 15; }
    ekle(nesneYap(b.tur, sekilCizgileri(b.tur, a, c, b.esit))); aracSec2();
  } else if (b.tip === "cokgen") {
    ekle(cokgenYap(kenarSayisi, b.m, b.r * olcek < 4 ? 15 : b.r)); aracSec2();
  } else if (b.tip === "yazi") {
    const p = { metin: "Yazı", font: "duz", boy: 10, hiza: 0 }, o = nesneYap("yazi", yaziCizgileri(p).l, p);
    o.x = b.p[0] + o.en / 2; o.y = b.p[1]; ekle(o); aracSec2(); $("#ozMetin").focus(); $("#ozMetin").select();
  }
}
function aracSec2() { const s = secili; aracSec("sec"); secimYap(s ? [s] : []); ciz(); }
kagit.addEventListener("pointerup", birak); kagit.addEventListener("pointercancel", birak);

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input,textarea,select") || document.querySelector("dialog[open]")) return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === "z") { e.preventDefault(); e.shiftKey ? geriAl(gelecek, gecmis) : geriAl(gecmis, gelecek); }
  else if (c && k === "y") { e.preventDefault(); geriAl(gelecek, gecmis); }
  else if (c && k === "d") { e.preventDefault(); cogalt(); }
  else if (c && k === "c" && secimdekiler().length) { e.preventDefault(); kopyala(); }
  else if (c && k === "x" && secimdekiler().length) { e.preventDefault(); kopyala(); panoKac = -1; sil(); }
  else if (c && k === "v" && pano.length) { e.preventDefault(); yapistir(); }
  else if (c && k === "a") { e.preventDefault(); aracSec("sec"); secimYap(nesneler.filter((o) => !o.yapi).map((o) => o.id)); ciz(); }
  else if (k === "delete" || k === "backspace") { e.preventDefault(); sil(); }
  else if (k === "escape") aracSec("sec");
  else if (k === " " && !e.target.matches("button,summary")) { e.preventDefault(); bosluk = true; kagit.classList.add("tasinir"); }
  else if (!c && (k === "+" || k === "=")) yakinlas(1.4);
  else if (!c && k === "-") yakinlas(1 / 1.4);
  else if (!c && k === "0") sigdir();
  else if (k.startsWith("arrow") && secimdekiler().length) {
    e.preventDefault(); const m = e.shiftKey ? 5 : 0.5; kaydetGecmis();
    for (const o of secimdekiler()) { if (k === "arrowleft") o.x -= m; if (k === "arrowright") o.x += m; if (k === "arrowup") o.y -= m; if (k === "arrowdown") o.y += m; } ciz();
  }
});
$("#geri").onclick = () => geriAl(gecmis, gelecek); $("#ileri").onclick = () => geriAl(gelecek, gecmis);

/* ---------- SVG ---------- */
$("#svgYukle").onclick = () => $("#svgDosya").click();
$("#svgDosya").onchange = dene(async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  const v = new FormData(); v.append("dosya", f); bildir("SVG okunuyor…");
  const s = await apiJson("/api/svg", { method: "POST", body: v });
  const o = nesneYap("svg", s.cizgiler), sigan = Math.min(1, (kagitEn() * 0.95) / (o.en || 1), (kagitBoy() * 0.95) / (o.boy || 1));
  const cesit = new Set(s.renkler).size; let cokRenk = false;
  if (cesit > 1 && cesit <= 12) o.renkler = kalemeCevir(s.renkler); else cokRenk = cesit > 12;
  o.sx = o.sy = sigan; ortala(o); ekle(o); aracSec2();
  const not = []; if (o.renkler) not.push(cesit + " rengi ayrı kalem olarak alındı"); if (cokRenk) not.push(cesit + " farklı renk olduğu için tek renge çevrildi"); if (sigan < 1) not.push("kâğıda sığacak kadar küçültüldü"); if (s.atlanan.length) not.push("içindeki " + s.atlanan.join(" ve ") + " alınmadı");
  bildir("SVG eklendi" + (not.length ? ": " + not.join(", ") : "") + ".");
});

/* ---------- kayıt ---------- */
const birakilsin = async () => !degisti || !nesneler.length || onayla("Kaydedilmemiş değişiklikler silinecek.", "Kaydetmeden devam et");
function yukle(liste, ad, id) {
  cizilen.clear(); nesneler = liste.map((o) => ({ renk: "#1b1b1f", renkler: null, tarama: null, kalin: null, ...o, id: sayac++ })); gecmis = []; gelecek = []; secimYap([]); kayitId = id; $("#ad").value = ad; degisti = false; ciz();
}
$("#yeni").onclick = async () => { if (await birakilsin()) yukle([], "Adsız çizim", null); };
$("#kaydet").onclick = dene(async () => {
  const r = await apiJson("/api/cizimler", { json: { id: kayitId, ad: $("#ad").value, nesneler } });
  kayitId = r.id; degisti = false; bildir("Kaydedildi.");
});
$("#ad").addEventListener("input", () => (degisti = true));
async function listele() {
  const l = await apiJson("/api/cizimler"), u = $("#liste"); u.replaceChildren();
  if (!l.length) { const li = document.createElement("li"); li.textContent = "Henüz kayıtlı çizim yok."; u.append(li); }
  for (const c of l) {
    const li = document.createElement("li"), a = document.createElement("button"), s = document.createElement("button");
    a.className = "adi"; a.textContent = c.ad; a.title = new Date(c.tarih * 1000).toLocaleString("tr"); s.textContent = "Sil"; s.className = "tehlike";
    a.onclick = dene(async () => { $("#acPencere").close(); if (!(await birakilsin())) return; const v = await apiJson("/api/cizimler/" + c.id); yukle(v.nesneler, v.ad, v.id); });
    s.onclick = dene(async () => { if (!(await onayla(`"${c.ad}" kalıcı olarak silinecek.`, "Sil"))) return; await api("/api/cizimler/" + c.id, { method: "DELETE" }); if (kayitId === c.id) { kayitId = null; degisti = true; } await listele(); });
    li.append(a, s); u.append(li);
  }
}
$("#ac").onclick = dene(async () => { await listele(); $("#acPencere").showModal(); });
addEventListener("beforeunload", (e) => { if (degisti && nesneler.length) e.preventDefault(); });

/* ---------- plotter ---------- */
const yuk = () => { const cok = kullanilanRenkler().length > 1; return { ad: $("#ad").value + (cok ? " " + renkAdi(cizilecek).replace("#", "") : ""), cizgiler: renkGruplari().get(cizilecek) || [] }; };
function kalemYaz() {
  const r = kullanilanRenkler(); if (!r.includes(cizilecek)) cizilecek = r.find((x) => !cizilen.has(x)) || r[0] || null;
  $("#kalemler").hidden = r.length < 2;
  const imza = r.join() + "|" + cizilecek + "|" + [...cizilen].join() + "|" + kalemSurum, u = $("#kalemListe"); if (u.dataset.imza === imza) return; u.dataset.imza = imza;
  u.replaceChildren(...r.map((x) => {
    const l = document.createElement("label"), g = document.createElement("input"), n = document.createElement("i"), s = document.createElement("span");
    g.type = "radio"; g.name = "kalem"; g.checked = x === cizilecek; g.onchange = () => { cizilecek = x; dugmeler(); }; n.style.background = kalemBul(x).renk; s.textContent = cizilen.has(x) ? "gönderildi" : "";
    l.append(g, n, `${renkAdi(x)}, ${tr(kalemBul(x).uc, 2).replace(/0$/, "")} mm`, s); return l;
  }));
}
function dugmeler() {
  $("#geri").disabled = !gecmis.length; $("#ileri").disabled = !gelecek.length;
  $("#kopyala").disabled = !secimdekiler().length; $("#yapistir").disabled = !pano.length;
  kalemYaz(); $("#gonder").textContent = kullanilanRenkler().length > 1 ? renkAdi(cizilecek) + " kalemi çiz" : "Gönder ve çiz";
  const tasan = nesneler.some(tasiyor), bos = !nesneler.some((o) => o.cizgiler.length && !o.yapi), n = $("#gonderNot");
  $("#gonder").disabled = tasan || bos || plotterDurum !== "hazir"; $("#indir").disabled = tasan || bos;
  n.classList.toggle("hatali", tasan);
  n.textContent = tasan ? "Kırmızı görünenler kâğıttan taşıyor. İçeri al ya da küçült." : bos ? "Kâğıt boş." : plotterDurum === "hazir" ? "" : "Göndermek için plotter bağlı ve boşta olmalı.";
}
const DURUM = { hazir: ["hazır", "hazir"], ciziyor: ["çiziyor", "ciziyor"], duruyor: ["duraklıyor", "ciziyor"], duraklatildi: ["duraklatıldı", ""], bitiyor: ["bitiriyor", "ciziyor"], bagli_degil: ["bağlı değil", ""] };
async function durumBak() {
  let d; try { d = await apiJson("/api/durum"); } catch (e) { d = { durum: "sorun", hata: e.message }; }
  plotterDurum = d.durum; const [m, s] = DURUM[d.durum] || [d.hata, "sorun"], calisiyor = ["ciziyor", "duruyor", "duraklatildi", "bitiyor"].includes(d.durum);
  $("#durum").textContent = m; $("#durum").className = "durum " + s;
  $("#baglan").hidden = d.durum !== "bagli_degil"; $("#kurulum").disabled = d.durum !== "hazir"; $("#kurulum").hidden = calisiyor;
  $("#isDugme").hidden = $("#ilerleme").hidden = !calisiyor;
  $("#duraklat").hidden = d.durum !== "ciziyor"; $("#devam").hidden = d.durum !== "duraklatildi"; $("#iptal").hidden = d.durum === "bitiyor";
  if (calisiyor) { $("#cubuk").value = d.yuzde || 0; $("#ilerlemeMetin").textContent = `${d.dosya || ""} · %${Math.round(d.yuzde || 0)}` + (d.kalan ? ` · yaklaşık ${Math.max(1, Math.round(d.kalan / 60))} dk kaldı` : ""); }
  konumYaz(d.konum); dugmeler();
}
/* Kalemin X/Y yeri; sıfırlanmadan bilinmez. Kâğıt köşeleri buradan alınır. */
let konum = null, arkaKose = null;
function konumYaz(k) {
  konum = k || null; document.querySelectorAll("[data-kose]").forEach((b) => (b.disabled = !konum));
  $("#konum").textContent = konum ? `Kalem: X ${String(konum[0]).replace(".", ",")} · Y ${String(konum[1]).replace(".", ",")}` : "Kalemin yeri bilinmiyor, önce Hazırla'ya bas.";
}
document.querySelectorAll("[data-kose]").forEach((b) => (b.onclick = dene(async () => {
  const on = b.dataset.kose === "on";
  if (on) { $("#prX").value = konum[0]; $("#prY").value = konum[1]; } else arkaKose = konum;
  $("#ayarlar").open = true;
  if (arkaKose) {
    const en = yuv(arkaKose[0] - $("#prX").value, 2), boy = yuv(arkaKose[1] - $("#prY").value, 2);
    if (en < 10 || boy < 10) { arkaKose = null; throw new Error("Sağ arka köşe, sol ön köşenin sağında ve arkasında olmalı. Sağ arka köşeyi yeniden al."); }
    $("#prEn").value = en; $("#prBoy").value = boy;
  }
  bildir(on ? "Sol ön köşe alındı." : "Sağ arka köşe alındı. Adını yazıp Kâğıdı kaydet'e bas.");
})));
const plotter = async (is_, ek = {}) => konumYaz((await apiJson("/api/plotter/" + is_, { json: ek })).konum);
async function ayarYaz(yeni) { ayar = await apiJson("/api/ayarlar", { json: yeni }); ayarGoster(false); }
document.querySelectorAll("[data-is]").forEach((b) => (b.onclick = dene(async () => {
  if (b.dataset.is === "degiyor") { const v = parseFloat($("#zOfset").value); if (!Number.isFinite(v)) throw new Error("Z ofsetine bir sayı yaz."); await ayarYaz({ z_ofset: v }); }
  await plotter(b.dataset.is); bildir("Gönderildi.");
})));
document.querySelectorAll("[data-jog]").forEach((b) => (b.onclick = dene(async () => {
  const [eksen, yon] = b.dataset.jog.split(","); await plotter("jog", { eksen, mm: +yon * +$("[name=adim]:checked").value });
})));
$("#baglan").onclick = dene(async () => { await plotter("baglan"); bildir("Bağlanıyor…"); setTimeout(durumBak, 3000); });
$("#duraklat").onclick = dene(async () => { await plotter("duraklat"); await durumBak(); });
$("#devam").onclick = dene(async () => { await plotter("devam"); await durumBak(); });
$("#iptal").onclick = dene(async () => { if (await onayla("Çizim yarıda kesilecek ve kaldığı yerden sürdürülemeyecek.", "Çizimi iptal et")) { await plotter("iptal"); await durumBak(); } });
$("#gonder").onclick = dene(async () => {
  const renk = cizilecek, v = yuk(), o = await apiJson("/api/ozet", { json: v });
  if (!(await onayla(`${o.yol} ayrı çizgi, ${String(o.metre).replace(".", ",")} m, yaklaşık ${Math.max(1, Math.round(o.dakika))} dakika. ${kullanilanRenkler().length > 1 ? renkAdi(renk) + " kalem takılı mı, k" : "K"}âğıt yerinde mi, kalemin Z sıfırını aldın mı?`, "Çizmeye başla"))) return;
  await api("/api/gonder", { json: v }); bildir("Çizim başladı."); cizilen.add(renk); cizilecek = kullanilanRenkler().find((x) => !cizilen.has(x)) || renk; await durumBak();
});
$("#indir").onclick = dene(async () => {
  const r = await api("/api/gcode", { json: yuk() }), a = document.createElement("a");
  a.download = /filename="(.+?)"/.exec(r.headers.get("Content-Disposition"))[1]; a.href = URL.createObjectURL(await r.blob()); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

/* ---------- ayarlar ---------- */
function ayarGoster(kagitDa = true) {
  document.querySelectorAll("[data-ayar]").forEach((e) => (e.value = ayar[e.dataset.ayar])); $("#zOfset").value = ayar.z_ofset;
  $("#profil").replaceChildren(...Object.keys(ayar.profiller).map((a) => new Option(a, a, false, a === ayar.profil)));
  if (kagitDa) { arkaKose = null; $("#prAd").value = ayar.profil; $("#prEn").value = yuv(kagitEn(), 2); $("#prBoy").value = yuv(kagitBoy(), 2); $("#prX").value = ayar.x0; $("#prY").value = ayar.y0; }
  $("#prSil").disabled = Object.keys(ayar.profiller).length < 2;
  $("#kagitBilgi").textContent = `${String(yuv(kagitEn())).replace(".", ",")} × ${String(yuv(kagitBoy())).replace(".", ",")} mm · kareler 10 mm · alt kenar plotter'ın önü`;
}
$("#ayarKaydet").onclick = dene(async () => {
  const y = {}; document.querySelectorAll("[data-ayar]").forEach((e) => (y[e.dataset.ayar] = e.value)); await ayarYaz(y); bildir("Hızlar kaydedildi.");
});
async function profil(yol, veri, mesaj) { ayar = await apiJson("/api/profil" + yol, { json: veri }); cizilen.clear(); ayarGoster(); kagitKur(); if (mesaj) bildir(mesaj); }
$("#profil").onchange = dene((e) => profil("/sec", { ad: e.target.value }));
$("#prKaydet").onclick = dene(() => profil("", { ad: $("#prAd").value, en: $("#prEn").value, boy: $("#prBoy").value, x0: $("#prX").value, y0: $("#prY").value }, "Kâğıt kaydedildi."));
$("#prSil").onclick = dene(async () => { if (await onayla(`"${ayar.profil}" kâğıdı silinecek.`, "Sil")) await profil("/sil", { ad: ayar.profil }, "Kâğıt silindi."); });

(async () => {
  try {
    [ayar, fontlar] = await Promise.all([apiJson("/api/ayarlar"), apiJson("/static/fontlar.json")]);
    for (const [k, f] of Object.entries(fontlar)) $("#ozFont").append(new Option(f.ad, k));
    kesDugme(); ayarGoster(); paletKur(); kagitKur(); new ResizeObserver(() => { olcekHesapla(); }).observe(kagit);
    await durumBak();
    (function dongu() { setTimeout(async () => { if (!document.hidden) await durumBak(); dongu(); }, 3000); })();
  } catch (e) { bildir(e.message, true); }
})();
