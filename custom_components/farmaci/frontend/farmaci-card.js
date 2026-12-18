// Scheda "Farmaci di casa" per le dashboard di Home Assistant (type: custom:farmaci-card).
const STATIC = "/farmaci_static";
const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const C32 = "0123456789BCDFGHJKLMNPQRSTUVWXYZ";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// I nomi AIFA sono tutti in maiuscolo: per leggerli meglio "TACHIPIRINA" diventa "Tachipirina"
// (le sigle di 2-3 lettere come EG o PEG restano in maiuscolo). Solo in visualizzazione.
const maiusc = (x) => { const l = (x || "").replace(/[^A-Za-zÀ-ÿ]/g, ""); return l.length > 2 && l === l.toUpperCase(); };
const PICCOLE = new Set(["e", "ed", "o", "a", "ad", "al", "di", "da", "dal", "del", "dei", "in", "il", "la", "le", "lo", "con", "per", "su", "tra", "fra"]);
const bel = (x) => (maiusc(x) ? x.toLowerCase().replace(/[a-zà-ÿ]+/g, (w, i) => (i > 0 && PICCOLE.has(w) ? w : w.length > 3 ? w[0].toUpperCase() + w.slice(1) : w.toUpperCase())) : x || "");
const frase = (x) => { if (!maiusc(x)) return x || ""; const t = x.toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };


// Iscrizione websocket robusta: riprova finché l'integrazione non è pronta (es. durante un riavvio) e si rinnova alla riconnessione.
function farmaciSubscribe(card, type, onMsg, onWait) {
  const conn = card._hass.connection;
  let unsub = null, timer = null, gen = 0;
  const go = () => {
    const my = ++gen;
    clearTimeout(timer);
    conn.subscribeMessage(onMsg, { type })
      .then((u) => { if (my !== gen) { u(); return; } unsub = u; })
      .catch((e) => { if (my !== gen) return; if (onWait) onWait(e); timer = setTimeout(go, 4000); });
  };
  conn.addEventListener("ready", () => { const u = unsub; unsub = null; if (u) Promise.resolve().then(u).catch(() => {}); go(); });
  go();
}
/* ---------- codici ---------- */
function code32(t) {
  t = String(t).toUpperCase().replace(/^A/, "");
  if (!/^[0-9B-DF-HJ-NP-Z]{6}$/.test(t)) return null;
  let v = 0;
  for (const c of t) v = v * 32 + C32.indexOf(c);
  return String(v).padStart(9, "0");
}
function gs1(t) {
  t = String(t).replace(/^\]d2|^\]C1/, "").replace(/^\x1d/, "");
  const o = {}, fixed = { "01": 14, "17": 6, "11": 6, "15": 6 };
  let i = 0;
  while (i < t.length) {
    const ai = t.substr(i, 2); i += 2;
    if (fixed[ai]) { o[ai] = t.substr(i, fixed[ai]); i += fixed[ai]; }
    else if (["10", "21", "71"].includes(ai)) { const j = t.indexOf("\x1d", i); o[ai] = j < 0 ? t.slice(i) : t.slice(i, j); i = j < 0 ? t.length : j + 1; }
    else break;
  }
  if (!o["01"]) { const m = t.match(/01(\d{14})/); if (m) o["01"] = m[1]; }
  if (!o["17"]) { const m = t.match(/17(\d{6})/); if (m) o["17"] = m[1]; }
  return o;
}
const windows = (n) => { const out = []; for (let k = n.length - 9; k >= 0; k--) out.push(n.substr(k, 9)); return out; };
function interpret(found) {
  const r = { candidates: [], scad: "", raw: Object.values(found).join(" · ") };
  if (found.dm) {
    const g = gs1(found.dm);
    if (g["17"] && /^\d{2}(0[1-9]|1[0-2])/.test(g["17"])) r.scad = "20" + g["17"].slice(0, 2) + "-" + g["17"].slice(2, 4);
    if (g["01"]) r.candidates.push(...windows(g["01"]));
    // DataMatrix del bollino italiano: seriale del bollino (10 cifre) + codice AIC in "Codice 32" (6 caratteri)
    const m = String(found.dm).trim().match(/^\d{10}([0-9B-DF-HJ-NP-Z]{6})$/i);
    if (m) { const a = code32(m[1]); if (a) r.candidates.push(a); }
  }
  if (found.c39) {
    const a = code32(found.c39), d = found.c39.replace(/\D/g, "");
    if (a) r.candidates.push(a); else if (d.length >= 9) r.candidates.push(d.slice(-9));
  }
  if (found.other) { const d = found.other.replace(/\D/g, ""); if (d.length >= 9) r.candidates.push(...windows(d)); }
  return r;
}
const finished = (it) => typeof it.rimasti === "number" && it.rimasti <= 0;
const num = (n) => String(Math.round(n * 100) / 100).replace(".", ",");
const rimasti = (it) => (typeof it.rimasti === "number" ? it.rimasti : (it.qta || 1) * (it.pezzi || 0));
// scadenza effettiva: la più vicina tra quella stampata e "aperto il" + giorni di validità dopo l'apertura
function effExp(it) {
  let d = null, op = false;
  if (it.scad) { const [y, m] = it.scad.split("-").map(Number); d = new Date(y, m, 0, 23, 59, 59); }
  if (it.aperto && +it.dopo > 0) {
    const o = new Date(it.aperto + "T23:59:59"); o.setDate(o.getDate() + +it.dopo);
    if (!d || o < d) { d = o; op = true; }
  }
  return { d, op };
}
const dayLab = (d) => `${d.getDate()} ${MESI[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? " " + d.getFullYear() : ""}`;
function status(it) {
  if (finished(it)) return ["f", "Finito"];
  const { d, op } = effExp(it);
  if (!d) return ["", "Senza data"];
  const days = Math.floor((d - new Date()) / 864e5);
  if (op) {
    if (days < 0) return ["x", "Aperto, scaduto il " + dayLab(d)];
    if (days <= 7) return ["s", "Aperto: usa entro " + dayLab(d)];
    return ["", "Aperto: entro " + dayLab(d)];
  }
  const lab = MESI[d.getMonth()] + " " + d.getFullYear();
  if (days < 0) return ["x", "Scaduto " + lab];
  if (days <= 90) return ["s", "Scade " + lab];
  return ["", lab];
}
// pezzi per confezione dalla descrizione AIFA: "500 MG COMPRESSE-10 COMPRESSE" -> 10 compresse
function parsePack(conf) {
  const t = String(conf || "").toUpperCase(), tail = t.split("-").pop().trim();
  const u = tail.match(/^(\d+)\s+([A-ZÀ-Ù]+)/);
  if (u && !/^(FLACON|TUBET|TUBO|BOTTIGLI|BARATTOL|CONFEZION)/.test(u[2])) return { pezzi: +u[1], unita: u[2].toLowerCase() };
  const ml = tail.match(/(\d+(?:[.,]\d+)?)\s*ML\b/);
  if (ml) { const n = u ? +u[1] : 1; return { pezzi: n * parseFloat(ml[1].replace(",", ".")), unita: "ml" }; }
  const g = tail.match(/(\d+(?:[.,]\d+)?)\s*G\b/);
  if (g) { const n = u ? +u[1] : 1; return { pezzi: n * parseFloat(g[1].replace(",", ".")), unita: "g" }; }
  return null;
}

// dosaggio e forma dalla descrizione AIFA: "600 MG COMPRESSE RIVESTITE- 30 COMPRESSE" -> "600 mg compresse"
const FORME = [["compress", "compresse"], ["capsul", "capsule"], ["gocce", "gocce"], ["bustin", "bustine"], ["stick", "stick"], ["sciropp", "sciroppo"], ["suppost", "supposte"], ["crema", "crema"], ["pomata", "pomata"], ["gel", "gel"], ["spray", "spray"], ["collirio", "collirio"], ["granulato", "granulato"], ["polvere", "polvere"], ["soluzione", "soluzione"]];
function dosForma(conf) {
  const t = String(conf || "").toLowerCase();
  let d = t.match(/(\d+(?:[.,]\d+)*)\s*mg\s*\/\s*(\d+(?:[.,]\d+)*)\s*mg/);
  d = d ? `${d[1]}/${d[2]} mg` : (t.match(/\d+(?:[.,]\d+)*\s*(?:mg|mcg|µg|g|ml|u\.?i\.?)(?:\s*\/\s*ml)?(?![a-z])/) || [""])[0].replace(/\s+/g, " ");
  const f = (FORME.find(([k]) => t.includes(k)) || [, ""])[1];
  return [d, f].filter(Boolean).join(" ");
}
const ABBR = { compresse: "cpr", capsule: "cps" };
// quantità corta per la tessera: "30 cpr", "17 bustine", "1 confezione"
function qtaCorta(it) {
  const p = it.pezzi ? { pezzi: it.pezzi, unita: it.unita } : parsePack(it.conf);
  if (p && p.pezzi) {
    const r = it.pezzi ? rimasti(it) : (it.qta || 1) * p.pezzi, u = (p.unita || "pezzi").toLowerCase();
    return `${num(r)} ${ABBR[u] || u}`;
  }
  const q = it.qta || 1;
  return `${q} ${q > 1 ? "confezioni" : "confezione"}`;
}
// quasi finito: restano un terzo della confezione o meno (o al massimo 3 pezzi)
const quasiFinito = (it) => !!it.pezzi && !finished(it) && rimasti(it) <= Math.max(3, it.pezzi / 3);

const LEAFLET = (ditta, aic) => `https://api.aifa.gov.it/aifa-bdf-eif-be/1.0.0/organizzazione/${ditta}/farmaci/${aic.slice(0, 6)}/stampati?ts=FI`;
function leaflet(it, short) {
  const aic = String(it.aic || ""), d = String(it.ditta || "");
  if (!/^\d{9}$/.test(aic) || !/^\d+$/.test(d)) return "";
  return `<a href="${LEAFLET(d, aic)}" data-leaf="/api/farmaci/foglietto/${encodeURIComponent(d)}/${aic.slice(0, 6)}" target="_blank" rel="noopener">${short ? "Foglietto illustrativo" : "Foglietto illustrativo (AIFA): a cosa serve"}</a>`;
}

let zxingP = null;
function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  return zxingP || (zxingP = new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = STATIC + "/zxing.min.js";
    s.onload = () => ok(window.ZXing); s.onerror = ko;
    document.head.appendChild(s);
  }));
}
function zxDecode(Z, canvas, formats, hard) {
  const h = new Map();
  h.set(Z.DecodeHintType.POSSIBLE_FORMATS, formats.map((f) => Z.BarcodeFormat[f]));
  if (hard) h.set(Z.DecodeHintType.TRY_HARDER, true);
  const r = new Z.MultiFormatReader(); r.setHints(h);
  try { return r.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas))), h).getText(); }
  catch (e) { return null; }
}
function toCanvas(src, w, h, max) {
  const s = Math.min(1, max / Math.max(w, h)), c = document.createElement("canvas");
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const canvasJpeg = (c) => c.toDataURL("image/jpeg", 0.85);
// cerca un DataMatrix piccolo nella foto, a riquadri sovrapposti ingranditi
function zxTiles(Z, im, formats) {
  const W = im.width, H = im.height, m = Math.min(W, H);
  for (const f of [0.22, 0.32, 0.15]) {
    const t = Math.round(m * f), step = Math.round(t / 3);
    for (let y = 0; y + t <= H + step; y += step) for (let x = 0; x + t <= W + step; x += step) {
      const c = document.createElement("canvas"); c.width = c.height = 700;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 700, 700);
      g.drawImage(im, x, y, t, t, 0, 0, 700, 700);
      const r = zxDecode(Z, c, formats, true); if (r) return r;
    }
  }
  return null;
}

const CSS = `
:host{display:block;color:var(--primary-text-color);--acc:#00875a;--accInk:#fff;--red:var(--error-color,#d1242f);--amb:var(--warning-color,#c77700);--redBg:color-mix(in srgb,var(--red) 12%,var(--card-background-color,#fff));--ambBg:color-mix(in srgb,var(--amb) 14%,var(--card-background-color,#fff));--okBg:color-mix(in srgb,var(--acc) 14%,var(--card-background-color,#fff))}
ha-card{overflow:hidden;border:3px solid var(--acc);border-radius:16px}
.head{background:var(--acc);color:var(--accInk);padding:20px 16px;display:grid;gap:14px}
.top{display:flex;align-items:center;gap:12px}
.cross{width:36px;height:36px;flex:none}
.top h1{margin:0;font-size:26px;font-weight:600;line-height:1.1;font-family:"Source Serif 4",Georgia,serif}
*{box-sizing:border-box;min-width:0}
.wrap{padding:16px}
.stats{display:flex;flex-wrap:wrap;gap:10px}
.stat{flex:1 1 90px;background:rgba(255,255,255,.16);border-radius:12px;padding:10px 14px}
.stat b{display:block;font-size:28px;line-height:1.1;font-family:"Source Serif 4",Georgia,serif}.stat span{font-size:14px}
.acts{display:flex;flex-wrap:wrap;gap:10px}
button,.btn{font:inherit;font-size:15px;min-height:44px;border-radius:10px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);padding:0 16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:500}
.pri{background:var(--acc);border-color:var(--acc);color:var(--accInk)}
.head .acts button,.head .acts .btn{background:#fff;color:#121212;border-color:transparent;font-weight:600}
.big{flex:1 1 220px;min-height:56px;font-size:17px}
.head .acts>:not(.big):not(input){flex:1 1 120px}
label.btn{margin:0;font-size:15px;align-self:stretch}
.dang{color:var(--error-color)}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,.btn:focus-within{outline:3px solid var(--acc);outline-offset:2px}
input,select,textarea{font:inherit;font-size:16px;width:100%;min-height:44px;border:1px solid var(--divider-color);border-radius:10px;padding:8px 12px;background:var(--card-background-color);color:var(--primary-text-color)}
label{display:block;font-size:14px;color:var(--secondary-text-color);margin:12px 0 4px}
.bar{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px}.bar input{flex:1 1 220px;width:auto}
.chip{min-height:40px;border-radius:20px;font-size:14px}.chip[aria-pressed=true]{background:var(--primary-text-color);color:var(--card-background-color)}
.list{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));gap:10px}
.card{background:var(--card-background-color);border:2px solid var(--divider-color);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:5px}
.card>.ops{margin-top:auto;padding-top:6px;align-items:center}.card>.ops button{min-height:38px;height:38px}
.card.x{border-color:var(--red);background:var(--redBg)}.card.s{border-color:color-mix(in srgb,var(--amb) 45%,transparent);background:var(--ambBg)}
.r1{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.nm{font-weight:800;font-size:23px;line-height:1.15;letter-spacing:-.01em;color:var(--primary-text-color);margin-bottom:2px}
.sub.cf,.sub.pa{font-size:13px;line-height:1.35}.sub.pa{font-style:italic}.sub{font-size:14px;color:var(--secondary-text-color)}
.pill{flex:none;font-size:13px;font-weight:500;border-radius:20px;padding:2px 9px;margin-top:3px;border:1px solid currentColor;color:var(--acc);white-space:nowrap}
.x .pill{color:var(--red)}.s .pill{color:var(--amb)}
.ops{display:flex;gap:8px;margin-top:4px}.ops button{min-height:38px;font-size:14px}
.empty{border:2px dashed var(--divider-color);border-radius:14px;padding:30px;text-align:center;color:var(--secondary-text-color)}
.info{font-size:12px;color:var(--secondary-text-color);margin:16px 0 0}
dialog{border:0;border-radius:16px;padding:0;width:min(560px,calc(100vw - 24px));max-height:calc(100dvh - 24px);background:var(--card-background-color);color:var(--primary-text-color)}
dialog::backdrop{background:rgba(0,0,0,.5)}
form{padding:20px}h2{margin:0;font-size:22px;font-weight:500}
.g2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 12px}
.fb{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px}
.note{font-size:14px;border-radius:10px;padding:10px 12px;margin-top:12px;background:var(--secondary-background-color)}.note.err{color:var(--error-color)}
.em{font-size:14px;color:var(--secondary-text-color);margin-top:6px}.em:empty{display:none}.em.err{color:var(--error-color)}
.expb{width:100%;margin-top:12px;color:var(--acc);border-color:var(--acc)}
.uso{display:flex;gap:8px}.uso input{flex:1}
.card a{color:var(--acc);text-underline-offset:3px;font-size:14px;font-weight:500}
.uz{font-size:15px}
.sug{list-style:none;margin:4px 0 0;padding:0;border:1px solid var(--divider-color);border-radius:10px;max-height:220px;overflow:auto}.sug:empty{display:none}
.sug button{width:100%;border:0;border-radius:0;justify-content:flex-start;text-align:left;display:block;padding:8px 12px}.sug li+li{border-top:1px solid var(--divider-color)}
.sug small{display:block;color:var(--secondary-text-color);font-size:13px}
dialog.scan{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border-radius:0;background:#000;padding:0;position:fixed;inset:0}
dialog.scan[open]{display:flex;flex-direction:column}
.scan video{flex:1;width:100%;min-height:0;object-fit:cover}
.scan .frame{position:absolute;left:10%;right:10%;top:30%;height:28%;border:3px solid rgba(255,255,255,.85);border-radius:14px;pointer-events:none}
.scan .bot{padding:16px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;background:#000;color:#fff}
.scan .bot span{flex:1 1 200px;font-size:15px}
.busy{position:fixed;inset:0;display:none;place-items:center;background:rgba(0,0,0,.5);z-index:11}.busy.on{display:grid}
.busy div{background:var(--card-background-color);border-radius:14px;padding:18px 22px}
.toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--primary-text-color);color:var(--card-background-color);border-radius:12px;padding:10px 14px;display:none;gap:12px;align-items:center;z-index:12}
.toast.on{display:flex}.toast button{min-height:34px;background:transparent;color:inherit;border-color:currentColor}
[hidden]{display:none!important}
.ask{width:100%;min-height:48px;justify-content:flex-start;gap:12px;padding:8px 16px;background:#ffd23f;color:#1f1a00;border:0;border-radius:12px;font-weight:700;font-size:16px;text-align:left}
.ask:hover{background:#ffdc66}.ask small{font-weight:400;font-size:13px;opacity:.8;margin-left:6px}
#tdlg{max-width:440px}#tdlg .fb button[value=no]{margin-right:auto}.tdl{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.tdl button{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;width:100%;min-height:56px;padding:10px 14px;border-radius:12px;border:2px solid var(--acc);background:color-mix(in srgb,var(--acc) 8%,transparent);color:inherit;font:inherit;cursor:pointer}
.tdl button b{font-size:1.05em}.tdl button span{font-size:.88em;opacity:.8}
#askDlg textarea{min-height:90px;resize:vertical;margin-top:10px}#askClose{margin-right:auto}
.hint{font-size:14px;color:var(--secondary-text-color);margin:8px 0 0}.hint.small{font-size:12px}
.ans{margin-top:14px;padding:12px 14px;border-radius:12px;background:var(--okBg);font-size:15px;line-height:1.5;white-space:pre-wrap;max-height:45dvh;overflow:auto}
.ans.err{background:var(--redBg);color:var(--red)}
.dupw{margin-top:12px;padding:12px 14px;border-radius:12px;background:var(--ambBg);border:2px solid var(--amb);font-size:14px}
.dupw b{display:block;font-size:15px;margin-bottom:4px}.dupw .ops{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.dupw button{min-height:38px;font-size:14px}
.fs{border:1px solid var(--divider-color);border-radius:12px;padding:4px 12px 12px;margin:14px 0 0}.fs legend{font-size:14px;font-weight:600;padding:0 6px}
.card.f{opacity:.75}.f .pill{color:var(--secondary-text-color)}
.qt{font-size:14px;display:grid;gap:4px}.lv{height:6px;border-radius:3px;background:var(--divider-color);overflow:hidden}.lv i{display:block;height:100%;background:var(--acc);border-radius:3px}
.ap{font-size:14px;color:var(--secondary-text-color)}
.ops .take{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:600}
.seg{display:inline-flex;border:1px solid var(--divider-color);border-radius:20px;overflow:hidden;margin-left:auto}
.seg .vw{border:0;border-radius:0;min-height:40px;font-size:14px;padding:0 14px;background:transparent}
.seg .vw[aria-pressed=true]{background:var(--acc);color:#fff}
.wrap{container-type:inline-size}
.list.tbl{display:block}
.list.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,165px),1fr));gap:10px}
.tile{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:4px;min-height:138px;padding:11px 12px 10px;border:1px solid var(--divider-color);border-top:6px solid var(--acc);border-radius:14px;background:var(--card-background-color);color:var(--primary-text-color);text-align:left}
.tile:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
.tile.amb{border-top-color:var(--amb)}.tile.red{border-top-color:var(--red);background:var(--redBg)}.tile.fin{border-top-color:var(--divider-color);opacity:.6}
.t-n{font-size:19px;font-weight:800;line-height:1.15;letter-spacing:-.01em;overflow-wrap:anywhere}
.t-d{font-size:14px;font-weight:600;color:var(--secondary-text-color)}
.t-u{font-size:13px;line-height:1.3;color:var(--secondary-text-color);flex:1;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.t-f{display:flex;justify-content:space-between;gap:6px;align-items:baseline;font-size:13px;border-top:1px dashed var(--divider-color);padding-top:6px;flex-wrap:wrap}
.t-f b{font-weight:700}.t-f .w{color:var(--amb)}.t-f .r{color:var(--red);font-weight:700}
.chip b{font-weight:800;margin-left:2px}
#det .pill.x{color:var(--red)}#det .pill.s{color:var(--amb)}#det .pill.f{color:var(--secondary-text-color)}
#det .uz{font-size:16px;margin:8px 0}#det a{color:var(--acc);font-weight:600;text-underline-offset:3px}
#det .dw{padding:18px 20px 20px}.dfoto{display:flex;flex-direction:column;align-items:flex-start;gap:8px;margin:8px 0}.dfoto img{max-width:100%;max-height:220px;border-radius:12px;border:1px solid var(--divider-color,#ddd);object-fit:contain;background:#fff}.dfoto .fbt{display:inline-flex;align-items:center;min-height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--divider-color,#bbb);font-weight:600;cursor:pointer}#det .dh{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
#det h2{margin:0;font-size:26px;font-weight:800;line-height:1.15}
#det .x{min-width:44px;min-height:44px;padding:0;font-size:18px;border-radius:50%}
#det dl{margin:12px 0;font-size:14px}#det dt{color:var(--secondary-text-color);margin-top:8px}#det dd{margin:2px 0 0}
#det .ops{margin-top:16px}
@container (max-width:540px){.seg{display:none}}
.tw{overflow-x:auto}
.tb{width:100%;border-collapse:separate;border-spacing:0;font-size:14px}
.tb th{text-align:left;font-weight:600;color:var(--secondary-text-color);border-bottom:2px solid var(--divider-color);padding:6px 8px;white-space:nowrap}
.tb .sorth{border:0;background:none;padding:0;min-height:32px;font:inherit;color:inherit;font-weight:600;cursor:pointer}
.tb td{padding:8px 8px;border-bottom:1px solid var(--divider-color);vertical-align:top}
.tb tr.x td{background:var(--redBg)}.tb tr.s td{background:var(--ambBg)}.tb tr.f td{opacity:.65}
.tb tr.x td:first-child{box-shadow:inset 4px 0 0 var(--red)}.tb tr.s td:first-child{box-shadow:inset 4px 0 0 var(--amb)}
.tb .nm{font-size:19px}.tb .sub{font-size:13px}.tb .pill{display:inline-block;margin:0}
.tb .c-sc{white-space:nowrap}.tb .c-qt{min-width:110px}
.tb .c-op .ops{flex-direction:column;align-items:stretch;gap:6px}.tb .c-op .ops{margin:0;flex-wrap:nowrap;justify-content:flex-end}.tb .c-op .ops button{min-height:34px;padding:0 10px;font-size:13px}.tb .c-op{width:1%;padding-right:2px}
.tb a{color:var(--acc);font-size:13px;font-weight:500;text-underline-offset:3px}
@container (max-width:540px){
 .tb thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
 .tb,.tb tbody,.tb tr,.tb td{display:block;width:100%}
 .tb tr{border:2px solid var(--divider-color);border-radius:12px;margin-bottom:10px;overflow:hidden}
 .tb tr.x{border-color:var(--red)}.tb tr.s{border-color:color-mix(in srgb,var(--amb) 45%,transparent)}
 .tb td{border:0;padding:4px 12px}.tb td:first-child{padding-top:10px;box-shadow:none!important}.tb td:last-child{padding-bottom:10px}
 .tb td[data-l]:empty{display:none}
 .tb td.c-op{width:100%}
 .tb .c-op .ops{flex-direction:row;justify-content:flex-start;flex-wrap:wrap;margin-top:4px}
}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

const HTML = `
<ha-card><div class="head">
  <div class="top" id="top">
   <svg class="cross" viewBox="0 0 44 44" aria-hidden="true"><path fill="currentColor" d="M15 3h14v12h12v14H29v12H15V29H3V15h12z"/></svg>
   <h1 id="ttl">Farmaci di casa</h1>
  </div>
  <div class="stats">
   <div class="stat"><b id="nTot">0</b><span>confezioni</span></div>
   <div class="stat"><b id="nExp">0</b><span>scaduti</span></div>
   <div class="stat"><b id="nSoon">0</b><span>entro 3 mesi</span></div>
  </div>
  <div class="acts">
   <button class="big" id="scanBtn" type="button"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M3 7V4h3M18 4h3v3M21 17v3h-3M6 20H3v-3M7 8v8M10 8v8M13 8v8M16 8v8"/></svg>Scansiona il codice a barre</button>
   <label class="btn" for="photo">Da foto</label><input type="file" id="photo" class="vh" accept="image/*" capture="environment">
   <button type="button" id="addBtn">Aggiungi a mano</button>
  </div>
   <button type="button" id="askBtn" class="ask" hidden><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M4 5h16v11H9l-5 4zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.4M12 14.5v.01"/></svg><span>Hai un dubbio? <small>Chiedi all'AI sui tuoi farmaci</small></span></button>
 </div>
 <div class="wrap">
 <div class="bar">
  <input type="search" id="q" placeholder="Cerca per nome, principio attivo o uso" aria-label="Cerca">
  <div class="acts" role="group" aria-label="Filtro">
   <button type="button" class="chip" data-f="all" aria-pressed="true">Tutti</button>
   <button type="button" class="chip" data-f="x" aria-pressed="false">Scaduti</button>
   <button type="button" class="chip" data-f="s" aria-pressed="false">In scadenza</button>
   <button type="button" class="chip" data-f="low" aria-pressed="false">Quasi finiti</button>
  </div>
  <div class="seg" role="group" aria-label="Vista">
   <button type="button" class="vw" data-v="tessere" aria-pressed="true">Tessere</button><button type="button" class="vw" data-v="tabella" aria-pressed="false">Tabella</button>
  </div>
 </div>
 <div class="list" id="list"></div>
 <p class="info" id="info"></p>
</div></ha-card>

<dialog id="dlg"><form id="frm">
 <h2 id="dlgT">Nuovo farmaco</h2>
 <div id="msg"></div>
 <div id="dup"></div>
 <label for="fNome">Nome del farmaco</label><input id="fNome" autocomplete="off" required>
 <ul class="sug" id="sug"></ul>
 <label for="fConfSel" id="lConfSel" hidden>Confezione</label><select id="fConfSel" hidden></select>
 <label for="fConf">Confezione</label><input id="fConf" autocomplete="off">
 <label for="fPa">Principio attivo</label><input id="fPa" autocomplete="off">
 <div class="g2">
  <div><label for="fScad">Scadenza</label><input id="fScad" type="month" required></div>
  <div><label for="fQta">Confezioni</label><input id="fQta" type="number" min="0" inputmode="numeric" value="1"></div>
 </div>
 <button type="button" class="expb" id="expBtn" hidden>Fotografa la scadenza</button>
 <input type="file" id="expPhoto" class="vh" accept="image/*" capture="environment" tabindex="-1">
 <div class="em" id="expMsg" aria-live="polite"></div>
 <fieldset class="fs"><legend>Quantità e confezione aperta</legend>
 <div class="g2">
  <div><label for="fPezzi">Pezzi per confezione</label><input id="fPezzi" type="number" min="0" step="any" inputmode="decimal" placeholder="Es. 16"></div>
  <div><label for="fUnita">Unità</label><input id="fUnita" list="unitaL" autocomplete="off" placeholder="compresse, ml…"></div>
 </div>
 <datalist id="unitaL"><option value="compresse"><option value="capsule"><option value="bustine"><option value="supposte"><option value="ml"><option value="gocce"><option value="cerotti"><option value="fiale"></datalist>
 <div class="g2">
  <div><label for="fRim">Rimasti in tutto</label><input id="fRim" type="number" min="0" step="any" inputmode="decimal"></div>
  <div><label for="fDose">Dose a ogni "Preso"</label><input id="fDose" type="number" min="0" step="any" inputmode="decimal" placeholder="1"></div>
 </div>
 <div class="g2">
  <div><label for="fAperto">Aperto il</label><input id="fAperto" type="date"></div>
  <div><label for="fDopo">Dopo l'apertura dura</label><select id="fDopo"><option value="0">Fino alla scadenza</option><option value="7">7 giorni</option><option value="14">14 giorni</option><option value="28">28 giorni</option><option value="30">1 mese</option><option value="60">2 mesi</option><option value="90">3 mesi</option><option value="180">6 mesi</option><option value="365">12 mesi</option></select></div>
 </div>
 <p class="hint small">La durata dopo l'apertura è scritta sul foglietto (es. "dopo la prima apertura usare entro 28 giorni"): vale soprattutto per sciroppi, colliri, gocce e creme.</p>
 </fieldset>
 <label for="fUso">A cosa serve</label>
 <div class="uso"><input id="fUso" autocomplete="off" placeholder="Es. febbre e mal di testa"><button type="button" id="usoBtn" hidden>Suggerisci</button></div>
 <div class="em" id="usoMsg" aria-live="polite"></div>
 <label for="fAic">Codice AIC</label><input id="fAic" inputmode="numeric" maxlength="9" autocomplete="off">
 <label for="fNote">Note</label><textarea id="fNote" rows="2"></textarea>
 <div class="fb"><button type="button" id="cancel">Annulla</button><button type="submit" class="pri">Salva</button></div>
</form></dialog>

<dialog id="det" aria-labelledby="detN"><div class="dw" id="detBody"></div></dialog>
<dialog id="tdlg"><form method="dialog"><h2 id="tdN">Segnare anche in una terapia?</h2><p class="sub" id="tdTxt"></p>
 <div class="tdl" id="tdList"></div>
 <div class="fb"><button value="no">Annulla</button><button value="solo">Solo dai farmaci in casa</button></div></form></dialog>
<dialog id="cdlg"><form method="dialog"><h2>Eliminare?</h2><p id="cTxt"></p>
 <div class="fb"><button value="no">Annulla</button><button value="yes" class="pri" style="background:var(--error-color);border-color:var(--error-color)">Elimina</button></div></form></dialog>

<dialog class="scan" id="scan">
 <video id="video" playsinline muted></video><div class="frame" id="frame"></div>
 <div class="bot"><span id="scanHint">Inquadra il codice a barre del bollino o il quadratino DataMatrix</span>
  <button type="button" id="shot" hidden class="pri">Scatta</button><button type="button" id="scanStop">Chiudi</button></div>
</dialog>
<dialog id="askDlg"><form id="askFrm">
 <h2>Hai un dubbio?</h2>
 <p class="hint">Chiedi qualcosa sui farmaci: l'AI conosce l'elenco di quelli che hai in casa. Es. "Cosa ho per il mal di gola?", "Posso prendere l'OKI a stomaco vuoto?"</p>
 <label for="askQ" class="vh">Domanda</label>
 <textarea id="askQ" rows="3" maxlength="1000" required placeholder="Scrivi la tua domanda…"></textarea>
 <div class="ans" id="askA" aria-live="polite" hidden></div>
 <p class="hint small" id="askWho"></p>
 <div class="fb"><button type="button" id="askClose">Chiudi</button><button type="submit" class="pri" id="askGo">Chiedi</button></div>
</form></dialog>
<div class="busy" id="busy"><div id="busyT">Ricerca…</div></div>
<div class="toast" id="toast" role="status"><span id="toastT"></span><button type="button" id="toastB" hidden>Annulla</button></div>
`;

class FarmaciCard extends HTMLElement {
  constructor() {
    super();
    this.items = []; this._foto = {};
    this.filter = "all";
    this.sortBy = "scad"; this.sortDir = 1;
    this.editId = null;
    this.aiEntity = null;
  }

  setConfig(config) { this._config = config || {}; }
  static getStubConfig() { return {}; }
  getCardSize() { return 8; }
  getGridOptions() { return { columns: "full", min_columns: 6 }; }

  set hass(h) {
    this._hass = h;
    if (!this._init) this._setup();
  }

  $(id) { return this.shadowRoot?.getElementById(id); }
  ws(msg) { return this._hass.callWS(msg); }

  _setup() {
    this._init = true;
    this.attachShadow({ mode: "open" }).innerHTML = `<style>${CSS}</style>${HTML}`;
    const $ = (i) => this.$(i);
    // title: "…" cambia il titolo nella fascia verde, title: false lo nasconde
    const ttl = (this._config || {}).title;
    if (ttl === false || ttl === "") $("top").hidden = true; else if (ttl) $("ttl").textContent = ttl;
    farmaciSubscribe(this, "farmaci/subscribe", (m) => { this.items = m.items || []; this.render(); },
      () => { if (!this.items.length) $("list").innerHTML = '<div class="empty">Home Assistant si sta avviando, attendo l’integrazione Farmaci…</div>'; });
    // terapie: servono per proporre "segnalo anche in terapia?" quando si preme Preso
    farmaciSubscribe(this, "farmaci/terapie/subscribe", (m) => { this.ter = m; });
    this.loadStatus();

    $("scanBtn").onclick = () => this.startScan("code");
    $("scanStop").onclick = () => this.stopScan();
    $("scan").addEventListener("close", () => this.stopScan());
    $("shot").onclick = () => this.takeShot();
    $("addBtn").onclick = () => { this._fotoNuova = null; this.openForm(null); };
    $("askBtn").onclick = () => { $("askA").hidden = true; $("askQ").value = ""; $("askDlg").showModal(); $("askQ").focus(); };
    $("askClose").onclick = () => $("askDlg").close();
    $("askFrm").onsubmit = (e) => { e.preventDefault(); this.ask(); };
    $("askQ").onkeydown = (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.ask(); } };
    $("photo").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) this.fromPhoto(f); };
    $("cancel").onclick = () => $("dlg").close();
    $("dlg").addEventListener("close", () => { this.editId = null; this.expRun++; });
    $("frm").onsubmit = (e) => { e.preventDefault(); this.save(); };
    $("q").oninput = () => this.render();
    $("det").onclick = (e) => {
      if (e.target === $("det") || e.target.closest("[data-x]")) return $("det").close();
      const ed = e.target.closest("[data-e]"), dl = e.target.closest("[data-d]"), tk = e.target.closest("[data-t]");
      if (ed || dl) $("det").close();
      if (tk) this.take(tk.dataset.t);
      if (ed) this.openForm(ed.dataset.e);
      if (dl) this.confirmDelete(dl.dataset.d);
    };
    $("det").addEventListener("close", () => { this.detId = null; });
    this.shadowRoot.querySelectorAll(".chip").forEach((b) => (b.onclick = () => {
      this.filter = b.dataset.f;
      this.shadowRoot.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", c === b));
      this.render();
    }));
    // vista: tabella (predefinita) o schede; si ricorda la scelta su questo dispositivo
    // vista: tessere (predefinita) o tabella; "schede" delle versioni precedenti diventa tessere
    this.view = (this._config || {}).vista || localStorage.getItem("farmaci-vista2") || "tessere";
    if (this.view === "schede") this.view = "tessere";
    const setView = (v) => {
      this.view = v; localStorage.setItem("farmaci-vista2", v);
      this.shadowRoot.querySelectorAll(".vw").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === v));
      this.render();
    };
    this.shadowRoot.querySelectorAll(".vw").forEach((b) => (b.onclick = () => setView(b.dataset.v)));
    this.shadowRoot.querySelectorAll(".vw").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === this.view));
    $("list").onclick = (e) => {
      const so = e.target.closest("[data-sort]");
      if (so) { const k = so.dataset.sort; this.sortDir = this.sortBy === k ? -this.sortDir : 1; this.sortBy = k; this.render(); return; }
      const tl = e.target.closest("[data-open]");
      if (tl) return this.openDet(tl.dataset.open);
      const ed = e.target.closest("[data-e]"), dl = e.target.closest("[data-d]"), tk = e.target.closest("[data-t]");
      if (tk) this.take(tk.dataset.t);
      if (ed) this.openForm(ed.dataset.e);
      if (dl) this.confirmDelete(dl.dataset.d);
    };
    $("expBtn").onclick = () => this.startScan("expiry");
    $("fConf").onchange = () => this.fillPack();
    $("fPezzi").oninput = () => this.updRimPh();
    // più confezioni: i pezzi rimasti crescono di conseguenza; meno pezzi rimasti: si ricalcolano le confezioni
    $("fQta").oninput = () => {
      const q = parseInt($("fQta").value) || 0, p = parseFloat($("fPezzi").value), r = $("fRim").value;
      if (p && r !== "") $("fRim").value = Math.max(0, Math.round((parseFloat(r) + (q - (this.qtaPrev || 0)) * p) * 100) / 100);
      this.qtaPrev = q; this.updRimPh();
    };
    $("fRim").oninput = () => {
      const p = parseFloat($("fPezzi").value), r = parseFloat($("fRim").value);
      if (p && !Number.isNaN(r)) { $("fQta").value = r > 0 ? Math.ceil(r / p - 1e-9) : 0; this.qtaPrev = +$("fQta").value; }
    };
    $("usoBtn").onclick = () => this.suggestUse();
    $("expPhoto").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      try { const im = await createImageBitmap(f); this.readExpiry(canvasJpeg(toCanvas(im, im.width, im.height, 1600))); }
      catch (err) { this.expMsg("Non riesco ad aprire la foto. Riprova.", true); }
    };
    let t;
    $("fNome").oninput = () => { clearTimeout(t); t = setTimeout(() => this.suggest(), 220); };
    $("sug").onclick = (e) => { const b = e.target.closest("button"); if (b) this.pickFarmaco(b.dataset.c); };
    $("fConfSel").onchange = (e) => {
      const r = this._confs?.[e.target.value];
      if (r) { $("fConf").value = r.conf; $("fAic").value = r.aic; $("fPa").value = r.pa; this.curDitta = r.ditta || ""; $("fPezzi").value = ""; $("fUnita").value = ""; this.fillPack(); this.checkDup(); }
    };
    $("fAic").onchange = async (e) => {
      const r = await this.ws({ type: "farmaci/lookup", candidates: [e.target.value.trim()] }).catch(() => null);
      if (r) { $("fNome").value = r.nome; $("fConf").value = r.conf; $("fPa").value = r.pa; this.curDitta = r.ditta || ""; }
    };
    this.expRun = 0;
  }

  disconnectedCallback() { this.stopScan(); }

  async loadStatus() {
    try {
      const s = await this.ws({ type: "farmaci/status" });
      this.aiEntity = s.ai_entity;
      this.$("askBtn").hidden = !this.aiEntity;
      const d = s.updated ? new Date(s.updated * 1000).toLocaleDateString("it-IT") : null;
      this.$("info").textContent =
        (s.updating ? "Sto scaricando l'elenco AIFA dei medicinali… " : "") +
        (s.count ? `Elenco AIFA: ${s.count.toLocaleString("it-IT")} confezioni, aggiornato il ${d}. ` : s.updating ? "" : "Elenco AIFA non ancora disponibile. ") +
        (s.error ? `Ultimo aggiornamento non riuscito: ${s.error}. ` : "") +
        (this.aiEntity ? `Lettura della scadenza con ${this.aiEntity}.` : "Per leggere la scadenza dalla foto configura un'integrazione AI Task che accetta immagini.");
      if (s.updating) setTimeout(() => this.loadStatus(), 15000);
    } catch (e) { /* stato non essenziale */ }
  }

  /* ---------- scansione ---------- */
  async startScan(mode) {
    this.scanMode = mode;
    const $ = (i) => this.$(i);
    if (!navigator.mediaDevices?.getUserMedia) {
      if (mode === "code") { $("photo").click(); return; }
      $("expPhoto").click(); return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    } catch (e) {
      if (mode === "code") { this.toast("Fotocamera non disponibile: scegli una foto."); $("photo").click(); }
      else { this.expMsg("Mirino non disponibile: scatta una foto della scadenza."); $("expPhoto").click(); }
      return;
    }
    const v = $("video");
    v.srcObject = this.stream; await v.play().catch(() => {});
    if (!$("scan").open) $("scan").showModal();
    $("shot").hidden = mode !== "expiry";
    $("frame").hidden = mode === "expiry";
    $("scanHint").textContent = mode === "expiry"
      ? "Inquadra da vicino la data di scadenza (SCAD. / EXP) e premi Scatta"
      : "Inquadra il codice a barre del bollino o il quadratino DataMatrix";
    if (mode === "code") { this.Z = await loadZXing().catch(() => null); this.tick = 0; this.loop(); }
  }

  stopScan() {
    clearTimeout(this.loopT);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.$("scan")?.open) this.$("scan").close();
  }

  frameCanvas(max) { const v = this.$("video"); return toCanvas(v, v.videoWidth, v.videoHeight, max); }

  async loop() {
    if (!this.stream) return;
    const v = this.$("video");
    if (v.videoWidth) {
      const found = {};
      const c = this.frameCanvas(1280);
      if ("BarcodeDetector" in window) {
        try {
          for (const b of await new BarcodeDetector({ formats: ["data_matrix", "code_39", "ean_13", "code_128"] }).detect(c))
            found[b.format === "data_matrix" ? "dm" : b.format === "code_39" ? "c39" : "other"] = b.rawValue;
        } catch (e) { /* non supportato */ }
      }
      if (!Object.keys(found).length && this.Z) {
        const hard = this.tick % 4 === 3;
        const t = this.tick % 2 ? zxDecode(this.Z, c, ["DATA_MATRIX"], hard) : zxDecode(this.Z, c, ["CODE_39", "EAN_13", "CODE_128"], hard);
        if (t) found[this.tick % 2 ? "dm" : /^[0-9B-DF-HJ-NP-Z]{6}$/i.test(t) || /^A?\d{9}$/.test(t) ? "c39" : "other"] = t;
        // trovato il bollino: prova anche il DataMatrix sullo stesso fotogramma, che contiene la scadenza
        if (found.c39 && !found.dm) { const dm = zxDecode(this.Z, c, ["DATA_MATRIX"], true); if (dm) found.dm = dm; }
      }
      // il DataMatrix del bollino italiano contiene solo il seriale del bollino: serve comunque il codice a barre AIC
      if (found.dm && !found.c39 && this.Z) { const t = zxDecode(this.Z, c, ["CODE_39"], true); if (t) found.c39 = t; }
      this.tick++;
      if (Object.keys(found).length && interpret(found).candidates.length) {
        navigator.vibrate?.(60);
        const shot = canvasJpeg(this.frameCanvas(1280));
        this.stopScan();
        await this.handleFound(found, shot);
        return;
      }
    }
    this.loopT = setTimeout(() => this.loop(), 120);
  }

  async takeShot() {
    const shot = canvasJpeg(this.frameCanvas(1600));
    this.stopScan();
    this.readExpiry(shot);
  }

  async fromPhoto(file) {
    this.busy("Lettura del codice…");
    try {
      const im = await createImageBitmap(file);
      const Z = await loadZXing();
      const found = {};
      for (const m of [1600, 1100, 2400]) {
        const c = toCanvas(im, im.width, im.height, m);
        if (!found.dm) { const t = zxDecode(Z, c, ["DATA_MATRIX"], true); if (t) found.dm = t; }
        if (!found.c39) { const t = zxDecode(Z, c, ["CODE_39"], true); if (t) found.c39 = t; }
        if (found.dm || found.c39) break;
        if (!found.other) { const t = zxDecode(Z, c, ["EAN_13", "CODE_128"], true); if (t) { found.other = t; break; } }
      }
      if (!found.dm && !found.c39) { const t = zxTiles(Z, im, ["DATA_MATRIX"]); if (t) found.dm = t; }
      const shot = canvasJpeg(toCanvas(im, im.width, im.height, 1600));
      this._fotoNuova = { data: toCanvas(im, im.width, im.height, 900).toDataURL("image/jpeg", 0.82), t: Date.now() };
      this.busy(null);
      if (!Object.keys(found).length) {
        if (this.aiEntity) { await this.fromPack(shot); return; }
        this.openForm(null, { msg: ["err", "Non ho trovato un codice nella foto. Riprova più vicino, oppure scrivi il nome."] });
        return;
      }
      await this.handleFound(found, shot);
    } catch (e) {
      this.busy(null);
      this.openForm(null, { msg: ["err", "Lettura non riuscita. Puoi inserire il farmaco a mano."] });
    }
  }

  // nessun codice: l'AI legge nome, dosaggio e scadenza dalla confezione, poi si cerca il farmaco nell'elenco AIFA
  async fromPack(shot) {
    this.busy("Nessun codice: leggo la confezione…");
    let r = null;
    try { r = await this.ws({ type: "farmaci/read_pack", image: shot }); } catch (e) { /* sotto */ }
    this.busy(null);
    if (!r || r.error || !r.nome) {
      const why = r && r.error === "failed" && r.message ? ` (${r.message})` : "";
      this.openForm(null, { msg: ["err", `Non ho trovato un codice e non riesco a leggere il nome sulla confezione${why}. Scrivi il nome.`] });
      return;
    }
    const letto = [r.nome, r.dosaggio, r.quantita].filter(Boolean).join(" · ");
    this.openForm(null, { nome: r.nome, pa: r.pa, scad: r.scad || "", conf: [r.dosaggio, r.quantita || r.forma].filter(Boolean).join(" ") });
    const $ = (i) => this.$(i);
    let note;
    if (r.cod) {
      await this.pickFarmaco(r.cod);
      if (r.best != null && this._confs?.[r.best]) {
        $("fConfSel").value = String(r.best); $("fConfSel").dispatchEvent(new Event("change"));
        note = ["ok", `Letto dalla confezione: ${letto}. Controlla che la confezione scelta sia quella giusta.`];
        this.checkDup();
      } else note = ["ok", `Letto dalla confezione: ${letto}. Scegli la confezione dall'elenco.`];
    } else note = ["err", `Letto dalla confezione: ${letto}, ma non lo trovo nell'elenco AIFA. Controlla il nome.`];
    $("msg").innerHTML = `<div class="note ${note[0]}">${esc(note[1])}</div>`;
    if (r.scad) this.expMsg(`Scadenza letta dalla foto: ${r.scad.slice(5)}/${r.scad.slice(0, 4)}. Controlla che corrisponda.`);
    else this.expMsg("Scadenza non visibile nella foto: premi Fotografa la scadenza e inquadra il lato dove è stampata.");
  }

  async handleFound(found, shot) {
    const r = interpret(found);
    this.busy("Cerco il farmaco…");
    let row = null;
    try { row = r.candidates.length ? await this.ws({ type: "farmaci/lookup", candidates: r.candidates }) : null; } catch (e) { /* ricerca non riuscita */ }
    this.busy(null);
    if (row) {
      this.openForm(null, {
        nome: row.nome, conf: row.conf, pa: row.pa, aic: row.aic, ditta: row.ditta, scad: r.scad,
        msg: ["", r.scad ? "Riconosciuto. Scadenza letta dal DataMatrix: controlla che corrisponda." : "Riconosciuto."],
      });
      this.checkDup();
    } else {
      this.openForm(null, {
        aic: r.candidates.find((c) => /^\d{9}$/.test(c) && found.c39) || "", scad: r.scad,
        msg: ["err", `Codice letto (${r.raw}) ma non presente nell'elenco AIFA: può essere un integratore o un dispositivo medico, oppure l'elenco non è ancora scaricato. Scrivi il nome.`],
      });
    }
    if (!r.scad) {
      if (this.aiEntity) this.readExpiry(shot, true);
      else this.expMsg("Inserisci la scadenza stampata sulla confezione.");
    }
  }

  async readExpiry(dataUrl, auto) {
    const run = ++this.expRun;
    if (!this.$("dlg").open) { this.openForm(null, {}); this.expRun = run; }
    this.expMsg(auto ? "Cerco la data di scadenza nella stessa immagine…" : "Leggo la scadenza…");
    try {
      const r = await this.ws({ type: "farmaci/read_expiry", image: dataUrl });
      if (run !== this.expRun || !this.$("dlg").open) return;
      if (r.scad) {
        this.$("fScad").value = r.scad;
        this.expMsg(`Scadenza letta: ${r.testo ? `"${r.testo}" → ` : ""}${r.scad.slice(5)}/${r.scad.slice(0, 4)}. Controlla che corrisponda.`);
      } else if (r.error === "no_ai") {
        this.aiEntity = null; this.$("expBtn").hidden = true; this.expMsg("");
      } else if (r.error) {
        this.expMsg("Lettura della scadenza non riuscita" + (r.message ? `: ${r.message}` : "") + ". Inseriscila a mano.", true);
      } else {
        this.expMsg(auto ? "Nell'immagine non vedo la scadenza: premi Fotografa la scadenza e inquadra il lato dove è stampata." : "Non riesco a leggerla: riprova più vicino e con più luce, o inseriscila a mano.", !auto);
      }
    } catch (e) {
      if (run === this.expRun) this.expMsg("Lettura della scadenza non riuscita. Inseriscila a mano.", true);
    }
  }

  async ask() {
    const $ = (i) => this.$(i), q = $("askQ").value.trim(), a = $("askA");
    if (q.length < 2 || $("askGo").disabled) return;
    $("askGo").disabled = true; a.hidden = false; a.className = "ans"; a.textContent = "Ci penso…";
    try {
      const r = await this.ws({ type: "farmaci/ask", domanda: q });
      if (r.error) throw new Error(r.error === "no_ai" ? "Nessuna AI configurata." : r.message || "risposta non disponibile");
      a.innerHTML = esc(r.risposta || "Nessuna risposta.").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
      const name = this._hass.states[r.entity]?.attributes?.friendly_name || r.entity;
      $("askWho").textContent = `Risposta di ${name}. Sono informazioni generali: in caso di dubbio chiedi al medico o al farmacista; per un'emergenza chiama il 112.`;
    } catch (e) {
      a.className = "ans err"; a.textContent = "Non sono riuscito a ottenere una risposta: " + (e.message || e.code || e);
    }
    $("askGo").disabled = false;
  }

  expMsg(t, err) { const m = this.$("expMsg"); m.textContent = t; m.className = "em" + (err ? " err" : ""); }
  busy(t) { this.$("busy").classList.toggle("on", !!t); if (t) this.$("busyT").textContent = t; }

  async suggestUse() {
    const $ = (i) => this.$(i), nome = $("fNome").value.trim(), msg = $("usoMsg");
    if (!nome) { msg.textContent = "Scrivi prima il nome del farmaco."; return; }
    $("usoBtn").disabled = true; msg.textContent = "Cerco a cosa serve…";
    try {
      const r = await this.ws({ type: "farmaci/suggest_use", nome, conf: $("fConf").value.trim(), pa: $("fPa").value.trim() });
      if (r.uso) { $("fUso").value = r.uso; msg.textContent = `Suggerito da ${this.aiEntity}: verifica sul foglietto illustrativo.`; }
      else if (r.error === "no_ai") { $("usoBtn").hidden = true; msg.textContent = ""; }
      else msg.textContent = r.error ? "Suggerimento non riuscito" + (r.message ? ": " + r.message : "") : "Non lo so con certezza: controlla il foglietto illustrativo.";
    } catch (e) { msg.textContent = "Suggerimento non riuscito."; }
    finally { $("usoBtn").disabled = false; }
  }

  /* ---------- modulo ---------- */
  openForm(id, v = {}) {
    const $ = (i) => this.$(i);
    this.editId = id;
    const it = id ? this.items.find((x) => x.id === id) : null, d = it || v;
    $("dlgT").textContent = id ? "Modifica farmaco" : "Nuovo farmaco";
    $("fNome").value = d.nome || ""; $("fConf").value = d.conf || ""; $("fPa").value = d.pa || "";
    $("fScad").value = d.scad || ""; $("fQta").value = d.qta || 1; $("fUso").value = d.uso || ""; this.curDitta = d.ditta || ""; $("usoMsg").textContent = "";
    $("fAic").value = d.aic || ""; $("fNote").value = d.note || "";
    $("fPezzi").value = d.pezzi ?? ""; $("fUnita").value = d.unita || ""; $("fRim").value = typeof d.rimasti === "number" ? d.rimasti : "";
    $("fDose").value = d.dose ?? ""; $("fAperto").value = d.aperto || ""; this.setDopo(d.dopo || 0);
    this.qtaPrev = +$("fQta").value || 0; this.updRimPh();
    if (!d.pezzi && d.conf) this.fillPack();
    $("sug").innerHTML = ""; $("fConfSel").hidden = $("lConfSel").hidden = true;
    $("dup").innerHTML = ""; this.dupAck = false;
    $("msg").innerHTML = v.msg ? `<div class="note ${v.msg[0]}">${esc(v.msg[1])}</div>` : "";
    $("expBtn").hidden = !this.aiEntity;
    $("usoBtn").hidden = !this.aiEntity;
    this.expRun++; this.expMsg("");
    if (!$("dlg").open) $("dlg").showModal();
  }

  async suggest() {
    const q = this.$("fNome").value.trim();
    if (q.length < 3) { this.$("sug").innerHTML = ""; return; }
    const res = await this.ws({ type: "farmaci/search", q }).catch(() => []);
    this.$("sug").innerHTML = res.map((r) => `<li><button type="button" data-c="${esc(r.cod)}">${esc(r.nome)}<small>${esc(r.pa)}</small></button></li>`).join("");
  }

  async pickFarmaco(cod) {
    const $ = (i) => this.$(i);
    const confs = await this.ws({ type: "farmaci/confezioni", cod }).catch(() => []);
    $("sug").innerHTML = "";
    if (!confs.length) return;
    this._confs = confs;
    $("fNome").value = confs[0].nome; $("fPa").value = confs[0].pa;
    $("fConfSel").innerHTML = '<option value="">Scegli la confezione…</option>' + confs.map((r, i) => `<option value="${i}">${esc(r.conf)}</option>`).join("");
    $("fConfSel").hidden = $("lConfSel").hidden = false;
    $("fConfSel").focus();
  }

  readForm() {
    const $ = (i) => this.$(i).value.trim(), n = (i) => ($(i) === "" ? null : Math.max(0, parseFloat($(i).replace(",", "."))) || 0);
    const q = parseInt($("fQta"));
    return {
      nome: $("fNome"), conf: $("fConf"), pa: $("fPa"), scad: $("fScad"), qta: Number.isNaN(q) ? 1 : Math.max(0, q), uso: $("fUso"), aic: $("fAic"),
      ditta: this.curDitta || "", note: $("fNote"), pezzi: n("fPezzi"), unita: $("fUnita"), rimasti: n("fRim"), dose: n("fDose"),
      aperto: $("fAperto"), dopo: parseInt($("fDopo")) || 0,
    };
  }

  setDopo(v) {
    const sel = this.$("fDopo"), val = String(+v || 0);
    if (![...sel.options].some((o) => o.value === val)) sel.add(new Option(`${val} giorni`, val));
    sel.value = val;
  }
  // pezzi e unità dalla confezione scelta; i colliri di solito durano 28 giorni dopo l'apertura
  fillPack() {
    const $ = (i) => this.$(i), p = parsePack($("fConf").value);
    if (p && !$("fPezzi").value) { $("fPezzi").value = Math.round(p.pezzi * 100) / 100; if (!$("fUnita").value) $("fUnita").value = p.unita; }
    if (!this.editId && /COLLIRIO/i.test($("fConf").value) && $("fDopo").value === "0") this.setDopo(28);
    this.updRimPh();
  }
  updRimPh() {
    const $ = (i) => this.$(i), p = parseFloat($("fPezzi").value), q = parseInt($("fQta").value) || 0;
    $("fRim").placeholder = p ? `${num(p * q)} (tutte piene)` : "Indica prima i pezzi";
  }

  // stesso codice AIC, oppure stesso nome e confezione, di un farmaco già in elenco
  findDup(v) {
    const n = (x) => String(x || "").toUpperCase().replace(/\s+/g, " ").trim();
    return this.items.find((x) => x.id !== this.editId && ((v.aic && x.aic === v.aic) || (n(v.nome) && n(x.nome) === n(v.nome) && n(x.conf) === n(v.conf))));
  }

  checkDup() {
    if (this.editId) return false;
    const $ = (i) => this.$(i), v = this.readForm(), d = this.findDup(v);
    if (!d || this.dupAck) { $("dup").innerHTML = ""; return false; }
    const sc = d.scad ? `scade ${MESI[+d.scad.slice(5) - 1]} ${d.scad.slice(0, 4)}` : "senza scadenza";
    $("dup").innerHTML = `<div class="dupw" role="alert"><b>Attenzione: questo farmaco è già in elenco</b>
      ${esc(d.nome)}${d.conf ? " · " + esc(d.conf) : ""} — ${d.qta || 1} ${(d.qta || 1) > 1 ? "confezioni" : "confezione"}, ${sc}.
      Potrebbe essere una scansione ripetuta per errore.
      <div class="ops"><button type="button" class="pri" data-dup="add">Aggiungi alla quantità esistente</button><button type="button" data-dup="new">È un'altra confezione</button><button type="button" class="dang" data-dup="no">Annulla, non registrare</button></div></div>`;
    $("dup").querySelector('[data-dup="no"]').onclick = () => { $("dlg").close(); this.toast("Registrazione annullata"); };
    $("dup").querySelector('[data-dup="new"]').onclick = () => { this.dupAck = true; $("dup").innerHTML = ""; };
    $("dup").querySelector('[data-dup="add"]').onclick = async () => {
      const add = Math.max(1, parseInt($("fQta").value) || 1), qta = (d.qta || 0) + add;
      // se la nuova scadenza è più vicina, si tiene quella (prima da usare)
      const scad = v.scad && (!d.scad || v.scad < d.scad) ? v.scad : d.scad;
      const prima = { qta: d.qta || 1, scad: d.scad || "", ...(d.pezzi ? { rimasti: rimasti(d) } : {}) };
      $("dlg").close();
      try {
        await this.ws({ type: "farmaci/update", item_id: d.id, item: d.pezzi ? { qta, scad, rimasti: rimasti(d) + add * d.pezzi } : { qta, scad } });
        this.toast(`${bel(d.nome)}: ora ${qta} confezioni`, () => this.ws({ type: "farmaci/update", item_id: d.id, item: prima }).then(() => this.toast("Aggiunta annullata")).catch(() => {}));
      }
      catch (e) { this.toast("Aggiornamento non riuscito: " + (e.message || e.code)); }
    };
    return true;
  }

  async save() {
    const v = this.readForm();
    if (!v.nome || !v.scad) return;
    if (!this.editId && this.checkDup()) { this.$("dup").scrollIntoView({ block: "nearest" }); return; }
    const id = this.editId;
    this.$("dlg").close();
    try {
      if (id) await this.ws({ type: "farmaci/update", item_id: id, item: v });
      else {
        const nuovo = await this.ws({ type: "farmaci/add", item: v });
        const f = this._fotoNuova; this._fotoNuova = null;
        if (f && Date.now() - f.t < 20 * 60e3 && nuovo?.id) this.ws({ type: "farmaci/foto_save", item_id: nuovo.id, data: f.data }).then(() => { this._foto[nuovo.id] = f.data; }).catch(() => {});
      }
      this.toast(id ? "Modificato" : "Aggiunto");
    } catch (e) { this.toast("Salvataggio non riuscito: " + (e.message || e.code)); }
  }

  confirmDelete(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    const d = this.$("cdlg");
    this.$("cTxt").textContent = it.nome + (it.conf ? " — " + it.conf : "");
    d.returnValue = "";
    d.onclose = async () => {
      if (d.returnValue !== "yes") return;
      const { id: _id, t: _t, ...copy } = it;
      try {
        await this.ws({ type: "farmaci/delete", item_id: id });
        this.toast("Eliminato", () => this.ws({ type: "farmaci/add", item: copy }));
      } catch (e) { this.toast("Eliminazione non riuscita"); }
    };
    d.showModal();
  }

  toast(t, undo) {
    const el = this.$("toast"), b = this.$("toastB");
    this.$("toastT").textContent = t;
    b.hidden = !undo;
    b.onclick = () => { undo(); el.classList.remove("on"); };
    el.classList.add("on");
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => el.classList.remove("on"), undo ? 6000 : 2500);
  }

  /* ---------- elenco ---------- */
  render() {
    const $ = (i) => this.$(i);
    if (!$("list")) return;
    const q = $("q").value.trim().toLowerCase();
    const byName = (a, b) => String(a.nome).localeCompare(String(b.nome), "it", { sensitivity: "base" });
    const cmp = {
      scad: (a, b) => (effExp(a).d || 9e15) - (effExp(b).d || 9e15) || byName(a, b),
      nome: (a, b) => byName(a, b) || (effExp(a).d || 9e15) - (effExp(b).d || 9e15),
      qta: (a, b) => (a.pezzi ? rimasti(a) / a.pezzi : a.qta || 1) - (b.pezzi ? rimasti(b) / b.pezzi : b.qta || 1) || byName(a, b),
    }[this.sortBy] || ((a, b) => 0);
    const st = [...this.items]
      .sort((a, b) => finished(a) - finished(b) || this.sortDir * cmp(a, b))
      .map((it) => [it, status(it)]);
    $("nTot").textContent = this.items.length;
    $("nExp").textContent = st.filter((x) => x[1][0] === "x").length;
    $("nSoon").textContent = st.filter((x) => x[1][0] === "s").length;
    const low = (it) => quasiFinito(it) || finished(it);
    const conta = { all: st.length, x: st.filter((x) => x[1][0] === "x").length, s: st.filter((x) => x[1][0] === "s").length, low: this.items.filter(low).length };
    this.shadowRoot.querySelectorAll(".chip").forEach((c) => { const n = conta[c.dataset.f]; c.innerHTML = `${{ all: "Tutti", x: "Scaduti", s: "In scadenza", low: "Quasi finiti" }[c.dataset.f]} <b>${n}</b>`; });
    const vis = st.filter(([it, s]) => (this.filter === "all" || (this.filter === "low" ? low(it) : s[0] === this.filter)) && (!q || [it.nome, it.pa, it.uso, it.conf].join(" ").toLowerCase().includes(q)));
    if (!this.items.length) { $("list").innerHTML = '<div class="empty">Nessun farmaco ancora. Premi Scansiona e inquadra il codice a barre di una confezione.</div>'; return; }
    if (!vis.length) { $("list").innerHTML = '<div class="empty">Nessun farmaco corrisponde.</div>'; return; }
    // sul telefono sempre tessere; la tabella solo se c'è spazio
    const tab = this.view === "tabella" && $("list").clientWidth >= 540;
    $("list").classList.toggle("tbl", tab);
    $("list").classList.toggle("tiles", !tab);
    if (tab) { $("list").innerHTML = this.tableHtml(vis); this.signLeaflets(); return; }
    $("list").innerHTML = this.tessereHtml(vis);
    if (this.detId) this.openDet(this.detId, true);
    return;
    $("list").innerHTML = vis.map(([it, s]) => `<article class="card ${s[0]}">
      <div class="r1"><div class="nm">${esc(bel(it.nome))}</div><span class="pill">${esc(s[1])}</span></div>
      ${it.conf ? `<div class="sub cf">${esc(frase(it.conf))}</div>` : ""}${it.pa ? `<div class="sub pa">Principio attivo: ${esc(frase(it.pa).toLowerCase())}</div>` : ""}
      ${it.uso ? `<div class="uz">${esc(it.uso)}</div>` : ""}
      ${this.qtyHtml(it)}
      ${it.note ? `<div class="sub">${esc(it.note)}</div>` : ""}
      ${leaflet(it)}
      <div class="ops">${(it.pezzi || parsePack(it.conf)) && !finished(it) ? `<button type="button" class="take" data-t="${esc(it.id)}">Preso</button>` : ""}<button type="button" data-e="${esc(it.id)}">Modifica</button><button type="button" class="dang" data-d="${esc(it.id)}">Elimina</button></div>
    </article>`).join("");
    this.signLeaflets();
  }

  tessereHtml(vis) {
    const byName = (a, b) => String(a[0].nome).localeCompare(String(b[0].nome), "it", { sensitivity: "base" });
    return vis.slice().sort((a, b) => finished(a[0]) - finished(b[0]) || byName(a, b)).map(([it, s]) => {
      const lw = quasiFinito(it), cls = s[0] === "x" ? "red" : s[0] === "f" ? "fin" : s[0] === "s" || lw ? "amb" : "";
      const df = dosForma(it.conf), uso = it.uso || (it.pa ? frase(it.pa).toLowerCase() : "");
      const sc = s[1];
      return `<button type="button" class="tile ${cls}" data-open="${esc(it.id)}" aria-label="${esc(bel(it.nome))}, ${esc(s[1])}">
        <span class="t-n">${esc(bel(it.nome))}</span>${df ? `<span class="t-d">${esc(df)}</span>` : ""}
        <span class="t-u">${esc(uso)}</span>
        <span class="t-f"><b class="${lw ? "w" : ""}">${esc(qtaCorta(it))}${lw ? " · quasi finito" : ""}</b><span class="${s[0] === "x" ? "r" : s[0] === "s" ? "w" : ""}">${esc(sc)}</span></span></button>`;
    }).join("");
  }

  // dettaglio di un farmaco: tutto quello che non sta nella tessera, con le azioni
  openDet(id, refresh) {
    const it = this.items.find((x) => x.id === id), $ = (i) => this.$(i);
    if (!it) { if ($("det").open) $("det").close(); return; }
    if (refresh && !$("det").open) return;
    this.detId = id;
    const s = status(it), take = (it.pezzi || parsePack(it.conf)) && !finished(it), df = dosForma(it.conf);
    $("detBody").innerHTML = `<div class="dh"><div><h2 id="detN">${esc(bel(it.nome))}</h2>${df ? `<div class="t-d">${esc(df)}</div>` : ""}</div><button type="button" class="x" data-x aria-label="Chiudi">✕</button></div>
      <p><span class="pill ${s[0]}">${esc(s[1])}</span></p>
      <div class="dfoto" id="dFoto">${this._foto[id] ? `<img src="${this._foto[id]}" alt="Confezione">` : ""}<label class="fbt">📷 ${this._foto[id] ? "Cambia foto" : "Foto della confezione"}<input type="file" accept="image/*" capture="environment" class="vh" id="dFotoIn"></label></div>
      ${it.uso ? `<p class="uz">${esc(it.uso)}</p>` : ""}
      ${this.qtyHtml(it) || `<div class="sub">${esc(qtaCorta(it))}</div>`}
      <dl>${it.conf ? `<dt>Confezione</dt><dd>${esc(frase(it.conf))}</dd>` : ""}${it.pa ? `<dt>Principio attivo</dt><dd>${esc(frase(it.pa).toLowerCase())}</dd>` : ""}${it.note ? `<dt>Note</dt><dd>${esc(it.note)}</dd>` : ""}</dl>
      ${leaflet(it, true)}
      <div class="ops">${take ? `<button type="button" class="take" data-t="${esc(it.id)}">Preso</button>` : ""}<button type="button" data-e="${esc(it.id)}">Modifica</button><button type="button" class="dang" data-d="${esc(it.id)}">Elimina</button></div>`;
    if (!$("det").open) $("det").showModal();
    this.signLeaflets($("detBody"));
    if (!(id in this._foto)) {
      this._foto[id] = "";
      this.ws({ type: "farmaci/foto_get", item_id: id }).then((r) => { this._foto[id] = r.data || ""; if (r.data && this.detId === id) this.openDet(id, true); }).catch(() => {});
    }
    $("dFotoIn").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      try {
        const im = await createImageBitmap(f), data = toCanvas(im, im.width, im.height, 900).toDataURL("image/jpeg", 0.82);
        await this.ws({ type: "farmaci/foto_save", item_id: id, data });
        this._foto[id] = data; this.openDet(id, true); this.toast("Foto salvata");
      } catch (err) { this.toast("Foto non salvata: " + (err.message || err.code || "")); }
    };
  }

  tableHtml(vis) {
    const th = (k, t) => {
      const on = this.sortBy === k, arrow = on ? (this.sortDir > 0 ? " ▲" : " ▼") : "";
      return `<th scope="col" aria-sort="${on ? (this.sortDir > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="sorth" data-sort="${k}">${t}${arrow}</button></th>`;
    };
    const rows = vis.map(([it, s]) => {
      const take = (it.pezzi || parsePack(it.conf)) && !finished(it);
      return `<tr class="${s[0]}">
        <td class="c-nm"><div class="nm">${esc(bel(it.nome))}</div>${it.conf ? `<div class="sub cf">${esc(frase(it.conf))}</div>` : ""}${it.pa ? `<div class="sub pa">Principio attivo: ${esc(frase(it.pa).toLowerCase())}</div>` : ""}</td>
        <td class="c-sc" data-l="Scadenza"><span class="pill">${esc(s[1])}</span></td>
        <td class="c-qt" data-l="Quantità">${this.qtyHtml(it) || `<span class="sub">${esc(it.qta || 1)} ${(it.qta || 1) > 1 ? "confezioni" : "confezione"}</span>`}</td>
        <td class="c-us" data-l="A cosa serve">${it.uso ? `<div class="uz">${esc(it.uso)}</div>` : ""}${it.note ? `<div class="sub">${esc(it.note)}</div>` : ""}${leaflet(it, true)}</td>
        <td class="c-op"><div class="ops">${take ? `<button type="button" class="take" data-t="${esc(it.id)}">Preso</button>` : ""}<button type="button" data-e="${esc(it.id)}">Modifica</button><button type="button" class="dang" data-d="${esc(it.id)}" aria-label="Elimina ${esc(it.nome)}">Elimina</button></div></td>
      </tr>`;
    }).join("");
    return `<div class="tw"><table class="tb"><thead><tr>${th("nome", "Farmaco")}${th("scad", "Scadenza")}${th("qta", "Quantità")}<th scope="col">A cosa serve</th><th scope="col"><span class="vh">Azioni</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  qtyHtml(it) {
    const out = [];
    if (it.pezzi) {
      const r = rimasti(it), u = esc(it.unita || "pezzi"), q = it.qta || 0;
      const inOpen = r - Math.max(0, Math.ceil(r / it.pezzi - 1e-9) - 1) * it.pezzi;
      const pct = r > 0 ? Math.max(3, Math.min(100, (inOpen / it.pezzi) * 100)) : 0;
      out.push(`<div class="qt"><span>${r > 0 ? `Restano <b>${num(r)}</b> ${u}` : "Finito"}${q > 1 ? ` · ${q} confezioni` : ""}</span>${r > 0 ? `<div class="lv" title="Confezione in uso"><i style="width:${pct}%"></i></div>` : ""}</div>`);
    } else if ((it.qta || 1) > 1) out.push(`<div class="sub">${esc(it.qta)} confezioni</div>`);
    if (it.aperto && !finished(it)) {
      const a = new Date(it.aperto + "T12:00:00"), { d, op } = effExp(it);
      out.push(`<div class="ap">Aperto il ${dayLab(a)}${op ? ` · da usare entro il ${dayLab(d)}` : ""}</div>`);
    }
    return out.join("");
  }

  // righe di terapie in corso che usano questo farmaco
  righeTerapia(id) {
    const oggi = new Date().toISOString().slice(0, 10), out = [];
    for (const t of this.ter?.terapie || []) {
      if (!t.attiva || (t.inizio && t.inizio > oggi) || (t.fine && t.fine < oggi)) continue;
      for (const r of t.righe || []) if (r.item_id === id) out.push({ t, r });
    }
    return out;
  }
  // Preso: se il farmaco è in una terapia, chiede dove segnarlo
  async take(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    const righe = this.righeTerapia(id);
    if (!righe.length) return this.takeSolo(id);
    const d = this.$("tdlg"), chi = (p) => this._hass.states[p]?.attributes?.friendly_name || (p || "").replace("person.", "");
    this.$("tdN").textContent = `${bel(it.nome)}: segnare in una terapia?`;
    this.$("tdTxt").textContent = "Segnandolo in terapia, la dose compare nello storico e viene scalata dai farmaci in casa.";
    this.$("tdList").innerHTML = righe.map(({ t, r }, i) => `<button value="t${i}"><b>${esc(t.nome)} · ${esc(chi(t.persona))}</b><span>${esc([r.dose, r.nota].filter(Boolean).join(" · "))}</span></button>`).join("");
    d.returnValue = "";
    d.onclose = () => {
      const v = d.returnValue;
      if (v === "solo") this.takeSolo(id);
      else if (/^t\d+$/.test(v)) this.takeTerapia(it, righe[+v.slice(1)]);
    };
    d.showModal();
  }
  async takeTerapia(it, { t, r }) {
    try {
      if (!it.pezzi) { const p = parsePack(it.conf); if (p) await this.ws({ type: "farmaci/update", item_id: it.id, item: { pezzi: p.pezzi, unita: it.unita || p.unita } }); }
      const p = await this.ws({ type: "farmaci/terapie/presa", terapia_id: t.id, riga_id: r.id });
      const dopo = p.scorta?.dopo;
      const resto = dopo && typeof dopo.rimasti === "number" ? (dopo.rimasti > 0 ? `, restano ${num(dopo.rimasti)}` : ", confezioni finite") : "";
      this.toast(`${bel(it.nome)}: segnato in ${t.nome}${resto}`, () => this.ws({ type: "farmaci/terapie/presa_delete", presa_id: p.id, undo: true }).then(() => this.toast("Annullato")).catch(() => {}));
    } catch (e) { this.toast("Non riuscito: " + (e.message || e.code)); }
  }
  async takeSolo(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    const prev = { rimasti: typeof it.rimasti === "number" ? it.rimasti : null, qta: it.qta, aperto: it.aperto || "" };
    try {
      // farmaci salvati prima: i pezzi per confezione si ricavano dalla descrizione AIFA
      if (!it.pezzi) { const p = parsePack(it.conf); if (p) await this.ws({ type: "farmaci/update", item_id: id, item: { pezzi: p.pezzi, unita: it.unita || p.unita } }); }
      const r = await this.ws({ type: "farmaci/take", item_id: id });
      const u = r.unita || "pezzi", dose = r.dose || 1;
      const t = r.rimasti > 0 ? `${r.nome}: preso ${num(dose)} ${u}, restano ${num(r.rimasti)}` : `${r.nome}: confezioni finite`;
      this.toast(t, () => this.ws({ type: "farmaci/update", item_id: id, item: prev }).catch(() => {}));
    } catch (e) { this.toast("Non riuscito: " + (e.message || e.code)); }
  }

  // il foglietto passa da Home Assistant (che lo manda "da aprire"), con un indirizzo firmato valido 1 giorno
  async signLeaflets(root) {
    this._signed = this._signed || new Map();
    for (const a of (root || this.$("list")).querySelectorAll("a[data-leaf]")) {
      const path = a.dataset.leaf;
      let c = this._signed.get(path);
      if (!c || c.until < Date.now()) {
        try {
          const r = await this._hass.callWS({ type: "auth/sign_path", path, expires: 86400 });
          c = { url: this._hass.hassUrl ? this._hass.hassUrl(r.path) : r.path, until: Date.now() + 82800000 };
          this._signed.set(path, c);
        } catch (e) { continue; } // resta il link diretto ad AIFA
      }
      if (a.isConnected) a.href = c.url;
    }
  }
}

// Home Assistant può sostituire il registro dei componenti dopo che questo file è già stato eseguito:
// in quel caso la registrazione andrebbe persa, quindi la si ripete finché la pagina non è pronta.
const defineCard = () => { if (!customElements.get("farmaci-card")) customElements.define("farmaci-card", class extends FarmaciCard {}); };
defineCard();
window.addEventListener("load", defineCard);
for (let i = 1; i <= 30; i++) setTimeout(defineCard, i * 500);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "farmaci-card"))
  window.customCards.push({ type: "farmaci-card", name: "Farmaci di casa", description: "Farmaci in casa con scadenze: scansione del codice a barre, lettura della scadenza, a cosa serve.", preview: false });
