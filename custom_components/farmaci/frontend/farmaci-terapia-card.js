// Scheda "Terapia" per le dashboard di Home Assistant (type: custom:farmaci-terapia-card).
// Opzioni: persona: person.nome (mostra solo le sue terapie), title: "…" o false.
(() => {
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const H = 3600e3;
const pad = (n) => String(n).padStart(2, "0");
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const today = () => dayKey(Date.now());
const hm = (ms) => new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
const isToday = (ms) => dayKey(ms) === today();
const isTomorrow = (ms) => dayKey(ms) === dayKey(Date.now() + 864e5);
const dayLabel = (ms) => new Date(ms).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
const dateLab = (iso) => (iso ? new Date(iso + "T12:00").toLocaleDateString("it-IT", { day: "numeric", month: "short" }) : "");
const when = (ms) => (isToday(ms) ? "oggi alle " : dayKey(ms) === dayKey(Date.now() - 864e5) ? "ieri alle " : isTomorrow(ms) ? "domani alle " : new Date(ms).toLocaleDateString("it-IT", { day: "numeric", month: "short" }) + " alle ") + hm(ms);
const at = (ms) => (isToday(ms) ? "" : isTomorrow(ms) ? "domani " : new Date(ms).toLocaleDateString("it-IT", { day: "numeric", month: "short" }) + " ") + hm(ms);
// orario di stanotte senza "domani" davanti
const atN = (ms) => (isTomorrow(ms) && new Date(ms).getHours() < 8 ? hm(ms) : at(ms));
const dur = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : ""); };
const toLocalInput = (ms) => { const d = new Date(ms); return `${dayKey(ms)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const num = (n) => String(n).replace(".", ",");
const posologia = (r) => {
  const p = r.modo === "volte" ? `${r.volte} ${r.volte === 1 ? "volta" : "volte"} al giorno`
    : r.modo === "ogni" ? `ogni ${num(r.ogni)} ore`
    : r.modo === "orari" ? `alle ${r.orari.join(", ")}`
    : "al bisogno" + (r.ogni ? `, almeno ${num(r.ogni)} ore tra due prese` : "");
  return [r.dose, p].filter(Boolean).join(" · ") + (r.max_giorno ? ` · max ${r.max_giorno} al giorno` : "");
};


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
// un colore per terapia, diverso dal verde dei farmaci in casa e dai colori di stato
const PAL = ["#2f5fb3", "#7a3fb0", "#0d6d8c", "#a8396f", "#7c5a12"];
const TIPI = ["Antidolorifici", "Antinfiammatori", "Antipiretici", "Lassativi", "Integratori", "Flebotonici", "Vitamine", "Antibiotici", "Gastroprotettori", "Antistaminici", "Pomate e creme", "Colliri"];
const cap = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : "");
const tipo = (r) => r.categoria || cap(r.gruppo) || "Altri farmaci";
const CSS = `
:host{display:block;color:var(--primary-text-color);--acc:#00875a;--red:var(--error-color,#d1242f);--amb:var(--warning-color,#c77700);--pk:color-mix(in srgb,#e0607e 12%,var(--card-background-color,#fff))}
*{box-sizing:border-box;min-width:0}
ha-card{overflow:hidden}
.head{padding:16px 16px 0;display:grid;gap:12px}
.top{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.top h1{margin:0;font-size:26px;font-weight:600;line-height:1.1;font-family:"Source Serif 4",Georgia,serif;flex:1}
button,.btn{font:inherit;font-size:15px;min-height:44px;border-radius:10px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);padding:0 16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:500}
.head button{font-weight:600}
.pri{background:var(--acc);border-color:var(--acc);color:#fff}
.dang{color:var(--red)}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
.wrap{padding:16px}
.ter{margin-bottom:18px;border:2px solid var(--tc);border-radius:16px;overflow:hidden}.ter:last-child{margin-bottom:0}
.tb{padding:12px}
.th{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"t b" "s s";gap:2px 12px;align-items:center;background:var(--tc);color:#fff;padding:12px 14px}.th .sub{color:#fff;opacity:.9}
.th h2{grid-area:t;margin:0;font-size:22px;font-weight:700}.th .sub{grid-area:s}.th .ed{grid-area:b}
.th .ed{min-height:36px;font-size:14px;padding:0 12px;background:#fff;color:#121212;border-color:transparent;font-weight:600}
.th{cursor:pointer}.th h2{font-size:22px}
.tog{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:10px;min-height:36px;font:inherit;font-weight:700;color:#fff}
.tog:focus-visible{outline:3px solid #fff;outline-offset:2px;border-radius:6px}
.chev{width:10px;height:10px;border-right:3px solid #fff;border-bottom:3px solid #fff;transform:rotate(45deg);margin:0 4px 4px 2px;transition:transform .15s;flex:none}
.closed .chev{transform:rotate(-45deg);margin-bottom:0}
.rias{display:block;width:fit-content;margin-top:10px;font-weight:600;background:#ffd84a;color:#1c1c1c;border-radius:8px;padding:2px 8px}.rias.due{background:#fff;color:var(--red);border-radius:8px;padding:2px 8px}
.sub{font-size:14px;color:var(--secondary-text-color)}
#next{border-radius:14px;padding:12px 14px;background:#ffd84a;color:#1c1c1c;border-left:6px solid var(--tc,#b58900)}#next:empty{display:none}
#next.due{background:var(--card-background-color);color:var(--primary-text-color);border:3px solid var(--red);padding:0;overflow:hidden}
#next.due .nhead{background:var(--red);color:#fff;padding:10px 14px;font-size:15px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;display:flex;align-items:center;gap:10px}
#next.due .nhead .cnt{background:#fff;color:var(--red);border-radius:999px;min-width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;font-size:15px;padding:0 6px}
#next.due .nbody{padding:4px 14px 12px}
#next .pgrp{margin-top:12px;border:2px solid color-mix(in srgb,var(--pc,#888) 55%,transparent);border-radius:14px;padding:10px 10px 10px}
#next .pname{display:flex;align-items:center;gap:10px;font-size:20px;font-weight:800;line-height:1.1}
#next .pname small{font-size:13px;font-weight:600;color:var(--secondary-text-color)}
#next .av{width:34px;height:34px;border-radius:50%;background:var(--pc,#555);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:17px;font-weight:800;flex:none}
#next .tp b{font-weight:800}
#next .nrow{display:flex;align-items:center;gap:12px;padding:10px 12px;margin-top:8px;border-radius:12px;background:color-mix(in srgb,var(--red) 7%,transparent);border-left:6px solid var(--tc,var(--red))}
#next .ninfo{flex:1;min-width:0}#next .nn{display:block;font-size:21px;line-height:1.2}
#next .nd{display:block;font-size:15px;margin-top:2px}#next .nt{display:block;font-size:13px;color:var(--secondary-text-color);margin-top:2px}
#next .late{display:inline-block;white-space:nowrap;background:var(--red);color:#fff;border-radius:6px;padding:1px 7px;font-weight:700;font-size:12px;margin-left:6px}#next .late:first-child{margin-left:0}
#next.due .now-go{background:var(--red);color:#fff}
#next .tlist{margin-top:12px;padding-top:8px;border-top:1px solid color-mix(in srgb,currentColor 20%,transparent)}
#next .tlab{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;opacity:.75;margin-bottom:2px}
#next .trow{display:flex;align-items:center;gap:8px;font-size:15px;padding:3px 0}#next .trow .tt{min-width:52px;font-variant-numeric:tabular-nums}#next .trow .tp{opacity:.75}
#next .lab{font-size:12px;text-transform:uppercase;letter-spacing:.07em;font-weight:700;opacity:.85}
#next .what{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:6px}
#next .big{display:block;font-size:24px;line-height:1.15}#next .what span{display:block;font-size:15px;opacity:.92}
#next .who{display:inline;font-size:14px;opacity:.85;margin-left:6px}
#next .what>div:first-child{flex:1 1 auto}#next .when{text-align:right;flex:0 1 auto;max-width:45%}#next .when b{font-size:24px;display:block}
#next .now-go{background:#fff;color:var(--red);border:0;font-weight:800;font-size:17px;min-height:50px;padding:0 20px;flex:none}
#next .then{margin-top:10px;padding-top:8px;border-top:1px solid color-mix(in srgb,currentColor 25%,transparent);font-size:15px}
.tdot{display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--tc);margin-right:6px;vertical-align:middle;box-shadow:0 0 0 2px #fff}
#next .tn{display:block;font-size:15px;margin:2px 0}#next .tn b{font-size:15px}
.box{border:1px solid var(--divider-color);border-radius:14px;padding:12px 14px;margin-bottom:12px}
.bh{margin:0 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--secondary-text-color);font-weight:700;display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.bh span{text-transform:none;letter-spacing:0;font-weight:400}
.grp .bh{color:var(--tc)}
.box.grp{border:0;padding:0;margin:0 0 16px}
#md .dw{padding:18px 20px 20px}#md .dh{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
#md h2{margin:0;font-size:26px;font-weight:800;line-height:1.15}#md .x{min-width:44px;min-height:44px;padding:0;font-size:18px;border-radius:50%}
#md .pos{font-size:16px;margin:12px 0 4px}#md dl{margin:10px 0;font-size:15px}#md dt{color:var(--secondary-text-color);font-size:13px;margin-top:10px}#md dd{margin:2px 0 0}
#md dd.due{color:var(--red);font-weight:700}#md dd.warn{color:var(--amb);font-weight:600}
#md .bell{min-height:38px;font-size:14px;border-radius:20px}#md .bell[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:#fff}
#md .mops{display:flex;flex-direction:column;gap:8px;margin-top:16px}#md .mops .tk{margin:0}
.ag{list-style:none;margin:0;padding:0}
.ag li{display:grid;grid-template-columns:52px 22px minmax(0,1fr);gap:6px;align-items:center;padding:6px 0;font-size:16px}
.ag time{font-weight:700;font-variant-numeric:tabular-nums}
.ag .m{width:18px;height:18px;border-radius:50%;border:2px solid var(--acc);display:grid;place-items:center;font-size:11px;color:#fff;font-weight:700}
.ag .m.fatto{background:var(--acc)}.ag .m.ora{background:var(--red);border-color:var(--red)}
.ag li.fatto{color:var(--secondary-text-color)}.ag li.fatto b{font-weight:500}
.ag em{font-style:normal;color:var(--red);font-weight:700;font-size:14px}.ag small{color:var(--secondary-text-color)}.ag .nt{font-style:italic}
.lock{background:color-mix(in srgb,var(--amb) 14%,transparent);border-radius:10px;padding:9px 12px;font-size:15px;margin:2px 0 6px}
.cat{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--tc,var(--acc))}
.lock+.lock{margin-top:8px}
.hf{padding:10px 0;border-top:1px solid var(--divider-color)}.day+.hf{border-top:0}.hn{display:flex;align-items:baseline;gap:6px;font-size:16px}.hc{margin-left:auto;font-size:13px;color:var(--secondary-text-color)}
.hts{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}.ht{min-height:36px;padding:0 14px;border-radius:18px;border:1px solid color-mix(in srgb,var(--tc,var(--acc)) 45%,transparent);background:color-mix(in srgb,var(--tc,var(--acc)) 10%,transparent);color:var(--primary-text-color);font-weight:700;font-size:15px;font-variant-numeric:tabular-nums}.ht small{font-weight:500;color:var(--secondary-text-color)}
.hp{margin:16px 0 2px;font-size:18px;font-weight:800;padding-bottom:6px;border-bottom:2px solid var(--primary-text-color)}.hp span{font-size:14px;font-weight:500;color:var(--secondary-text-color)}#hist .hp:first-child{margin-top:4px}
.mgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,140px),1fr));gap:10px;margin-top:6px}
.mt{display:flex;flex-direction:column;gap:5px;padding:11px 12px 12px;border:1px solid var(--divider-color);border-top:6px solid var(--tc,var(--acc));border-radius:14px;background:var(--card-background-color);cursor:pointer}
.mt.due{border-color:var(--red);border-top-color:var(--red);background:color-mix(in srgb,var(--red) 7%,var(--card-background-color,#fff))}
.mt.warn{border-top-color:var(--amb)}
.mopen{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:3px;border-radius:6px}.mopen:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
.rn{font-size:19px;font-weight:800;line-height:1.15;letter-spacing:-.01em}
.rd{font-size:14px;font-weight:600;color:var(--secondary-text-color)}
.nolink{font-size:12px;font-weight:700;color:var(--amb);display:flex;gap:4px;align-items:center}
.nolinkBox{border:1px solid color-mix(in srgb,var(--amb) 45%,transparent);background:color-mix(in srgb,var(--amb) 10%,transparent);border-radius:12px;padding:9px 12px;margin:0 0 10px;font-size:14px;line-height:1.35}
.linkrow{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px}.linkrow select{flex:1;min-width:180px;min-height:38px;font:inherit;border-radius:10px;border:1px solid var(--divider-color);background:var(--card-background-color);color:inherit;padding:0 8px}
.linkrow button{min-height:38px;border-radius:10px;border:0;background:var(--acc);color:#fff;font-weight:700;padding:0 14px;cursor:pointer}
.rx{font-size:13px;line-height:1.3;color:var(--secondary-text-color);flex:1}.rx.due{color:var(--red);font-weight:700}.rx.warn{color:var(--amb);font-weight:600}
.rs{font-size:14px}.rs .due{color:var(--red);font-weight:700}.rs .warn{color:var(--amb);font-weight:600}
.dots{display:inline-flex;gap:4px;vertical-align:middle;margin-right:6px}.dots i{width:11px;height:11px;border-radius:50%;border:2px solid var(--acc)}.dots i.on{background:var(--acc)}
.tk{border:0;width:100%;min-height:42px;margin-top:2px;padding:6px 10px;font-weight:800;background:var(--primary-text-color);color:var(--card-background-color);line-height:1.2}
.tk.red{background:var(--red);color:#fff}
.tk.off{background:color-mix(in srgb,var(--primary-text-color) 8%,transparent);color:var(--secondary-text-color);font-weight:600;font-size:13px}
.tk.arm{background:var(--red);color:#fff;font-size:13px}
.stock{margin:0 0 14px;border-radius:12px;padding:0 12px;border:2px solid var(--divider-color)}
.stock.buy{border-color:var(--red);background:color-mix(in srgb,var(--red) 8%,transparent)}.stock.soon{border-color:var(--amb);background:color-mix(in srgb,var(--amb) 10%,transparent)}
.stock>summary{min-height:48px;font-size:15px;font-weight:400;gap:10px;justify-content:space-between}.stock>summary .more{font-size:13px;color:var(--secondary-text-color);text-decoration:underline;flex:none}
.stock ul{list-style:none;margin:0;padding:0 0 10px}.stock li{display:grid;grid-template-columns:112px minmax(0,1fr);gap:10px;align-items:baseline;padding:7px 0;border-top:1px solid var(--divider-color);font-size:14px}
.stock small{color:var(--secondary-text-color)}.stock .hint{margin:0 0 10px;font-size:13px;color:var(--secondary-text-color)}
.pill{display:inline-block;text-align:center;border-radius:20px;padding:2px 8px;font-size:12px;font-weight:700;white-space:nowrap}
.pill.buy{background:var(--red);color:#fff}.pill.soon{background:var(--amb);color:#fff}.pill.ok{background:color-mix(in srgb,var(--acc) 18%,transparent);color:var(--acc)}.pill.unk{border:1px solid var(--divider-color);color:var(--secondary-text-color)}
.stock details,.stock{margin-top:0}
.hist{margin:0 0 4px;border:2px solid var(--divider-color);border-radius:12px;padding:0 12px}.hist>summary{min-height:48px;font-size:15px}.hist .hbar{display:flex;gap:8px;margin:2px 0 4px}.hist .hbar button{flex:1;min-height:40px;font-size:14px;padding:0 8px}.hist .day:first-of-type{margin-top:6px}
.empty{border:2px dashed var(--divider-color);border-radius:14px;padding:24px;text-align:center;color:var(--secondary-text-color)}
details{margin-top:20px}summary{cursor:pointer;font-weight:700;font-size:17px;min-height:44px;display:flex;align-items:center}
.day{margin:14px 0 4px;font-weight:700;text-transform:capitalize}.day span{font-weight:400;color:var(--secondary-text-color);font-size:14px;text-transform:none}
.row{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:10px;align-items:center;padding:6px 0;border-top:1px solid var(--divider-color)}
.row time{font-weight:700;font-variant-numeric:tabular-nums}.row button{min-height:40px;border:0;background:none;text-decoration:underline;color:var(--secondary-text-color);font-size:14px;padding:0 6px}
.hbar{display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center}
.old{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--divider-color)}
dialog{border:0;border-radius:16px;padding:0;width:min(640px,calc(100vw - 24px));max-height:calc(100dvh - 24px);background:var(--card-background-color);color:var(--primary-text-color)}
dialog::backdrop{background:rgba(0,0,0,.5)}
form{padding:20px}dialog h2{margin:0 0 6px;font-size:22px;font-weight:600}
label{display:block;font-size:14px;color:var(--secondary-text-color);margin:10px 0 4px}
input,select,textarea{font:inherit;font-size:16px;width:100%;min-height:44px;border:1px solid var(--divider-color);border-radius:10px;padding:8px 12px;background:var(--card-background-color);color:var(--primary-text-color)}
textarea{min-height:110px;resize:vertical}
.g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:0 12px}
.ck{display:flex;align-items:center;gap:8px;margin:12px 0 0;color:var(--primary-text-color);font-size:15px}.ck input{width:22px;min-height:22px}
fieldset{border:2px solid var(--divider-color);border-radius:12px;padding:4px 12px 12px;margin:12px 0 0}
legend{font-weight:700;padding:0 6px}
.fb{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:18px}.fb .sp{flex:1}
.imp{border:2px dashed var(--divider-color);border-radius:12px;padding:4px 12px 12px;margin-top:14px}
.err{color:var(--red);font-size:14px;margin:8px 0 0}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--primary-text-color);color:var(--card-background-color);border-radius:12px;padding:8px 8px 8px 16px;display:none;gap:6px;align-items:center;z-index:10;max-width:calc(100vw - 24px);flex-wrap:wrap}
#toast.on{display:flex}#toast button{min-height:38px;border:0;background:none;color:inherit;text-decoration:underline;font-weight:700;padding:0 8px}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
`;

const HTML = `<ha-card>
<div class="head">
 <div class="top"><h1 id="ttl">Terapia</h1><button type="button" id="newBtn">Nuova terapia</button></div>
 <div id="next" aria-live="polite"></div>
</div>
<div class="wrap">
 <div id="list"></div>
 <details id="histBox" hidden><summary>Storico delle terapie concluse</summary>
  <div class="hbar"><span class="sub">Ultimi 60 giorni</span><span><button type="button" id="copyBtn">Copia storico</button> <button type="button" class="pri" id="pastBtn">+ Presa a un altro orario</button></span></div>
  <div id="hist"></div>
 </details>
 <div id="oldBox"></div>
</div>
</ha-card>
<dialog id="md"><div class="dw" id="mdBody"></div></dialog>
<dialog id="pd"><form id="pf" method="dialog">
 <h2 id="pdT">Modifica presa</h2>
 <label for="pR">Farmaco</label><select id="pR"></select>
 <label for="pDose">Dose</label><input id="pDose" autocomplete="off">
 <label for="pTs">Data e ora</label><input id="pTs" type="datetime-local">
 <div class="fb"><button type="button" class="dang" id="pDel">Elimina</button><span class="sp"></span><button type="button" id="pCancel">Annulla</button><button type="submit" class="pri">Salva</button></div>
</form></dialog>
<dialog id="ed"><form id="ef" method="dialog">
 <h2 id="edT">Nuova terapia</h2>
 <div class="g2">
  <div><label for="eNome">Nome della terapia</label><input id="eNome" required placeholder="es. Dopo l'intervento"></div>
  <div><label for="ePers">Per chi</label><select id="ePers"></select></div>
 </div>
 <label for="eNot">Promemoria sul telefono</label><select id="eNot"></select>
 <div class="g2">
  <div><label for="eIni">Dal</label><input id="eIni" type="date"></div>
  <div><label for="eFine">Al (vuoto: senza fine)</label><input id="eFine" type="date"></div>
 </div>
 <div class="g2">
  <div><label for="eNotteDa">Notte: niente promemoria dalle</label><input id="eNotteDa" type="time"></div>
  <div><label for="eNotteA">alle</label><input id="eNotteA" type="time"></div>
 </div>
 <label class="ck"><input type="checkbox" id="eAtt"> Terapia in corso</label>
 <div class="imp">
  <label for="eTxt">Incolla il piano (prescrizione o appunti): l'AI lo trasforma in righe da controllare</label>
  <textarea id="eTxt" placeholder="es. Amoxicillina 1 compressa ogni 8 ore per 6 giorni&#10;Paracetamolo 500 mg se febbre, almeno 4 ore tra due prese"></textarea>
  <button type="button" id="eImp" style="margin-top:8px">Leggi il piano con l'AI</button>
  <p class="err" id="eImpMsg" hidden></p>
 </div>
 <div id="eRows"></div>
 <button type="button" id="eAdd" style="margin-top:12px">+ Aggiungi un farmaco</button>
 <label for="eNote">Note</label><input id="eNote" placeholder="es. visita di controllo il 10 gennaio">
 <p class="err" id="eErr" hidden></p>
 <div class="fb"><button type="button" class="dang" id="eDel">Elimina terapia</button><span class="sp"></span><button type="button" id="eCancel">Annulla</button><button type="submit" class="pri">Salva</button></div>
</form></dialog>
<div id="toast" role="status"><span id="tT"></span><button type="button" id="tUndo">Annulla</button><button type="button" id="tEdit">Cambia ora</button></div>`;

class FarmaciTerapiaCard extends HTMLElement {
  constructor() { super(); this.d = { terapie: [], prese: [], stato: {} }; this.items = []; }
  setConfig(c) { this._config = c || {}; }
  static getStubConfig() { return {}; }
  getCardSize() { return 8; }
  getGridOptions() { return { columns: "full", min_columns: 6 }; }
  set hass(h) { this._hass = h; if (!this._init) this._setup(); }
  $(i) { return this.shadowRoot.getElementById(i); }
  ws(m) { return this._hass.callWS(m); }

  _setup() {
    this._init = true;
    this.attachShadow({ mode: "open" }).innerHTML = `<style>${CSS}</style>${HTML}`;
    const $ = (i) => this.$(i), cfg = this._config || {};
    if (cfg.title === false || cfg.title === "") this.shadowRoot.querySelector(".top h1").textContent = "";
    else if (cfg.title) $("ttl").textContent = cfg.title;
    this._loaded = false;
    farmaciSubscribe(this, "farmaci/terapie/subscribe", (m) => { this.d = m; this._loaded = true; this.render(); },
      () => { if (!this._loaded) $("list").innerHTML = '<div class="empty">Home Assistant si sta avviando, attendo l’integrazione Farmaci…</div>'; });
    farmaciSubscribe(this, "farmaci/subscribe", (m) => { this.items = m.items || []; this.render(); });
    setInterval(() => this.render(), 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.render(); });

    $("newBtn").onclick = () => this.openEditor(null);
    this.shadowRoot.addEventListener("click", (e) => this.onClick(e));
    this.shadowRoot.addEventListener("toggle", (e) => {
      const d = e.target; if (!d.dataset || !d.dataset.hist) return;
      this._histOpen = this._histOpen || new Set();
      if (d.open) this._histOpen.add(d.dataset.hist); else this._histOpen.delete(d.dataset.hist);
    }, true);
    $("pCancel").onclick = () => $("pd").close();
    $("pf").onsubmit = (e) => { e.preventDefault(); this.savePresa(); };
    $("pDel").onclick = () => this.deletePresa();
    $("pastBtn").onclick = () => this.openPresa(null);
    $("copyBtn").onclick = () => this.copy();
    $("eCancel").onclick = () => $("ed").close();
    $("ef").onsubmit = (e) => { e.preventDefault(); this.saveTerapia(); };
    $("eDel").onclick = () => this.deleteTerapia();
    $("eAdd").onclick = () => { this.collectRows(); this.rows.push({ modo: "volte", volte: 2, avviso: true }); this.drawRows(); };
    $("eImp").onclick = () => this.importText();
    $("ePers").onchange = () => { const s = this.suggestNotify($("ePers").value); if (s) $("eNot").value = s; };
    $("tUndo").onclick = () => { this.$("toast").classList.remove("on"); if (this.lastPresa) this.ws({ type: "farmaci/terapie/presa_delete", presa_id: this.lastPresa, undo: true }); };
    $("tEdit").onclick = () => { this.$("toast").classList.remove("on"); const p = this.d.prese.find((x) => x.id === this.lastPresa); if (p) this.openPresa(p); };
  }

  /* ---------- dati ---------- */
  persona(id) { const s = this._hass.states[id]; return s ? s.attributes.friendly_name || id : id ? id.replace("person.", "") : ""; }
  visibili() {
    const p = (this._config || {}).persona;
    return this.d.terapie.filter((t) => !p || t.persona === p);
  }
  inCorso(t) { const o = today(); return t.attiva && (!t.inizio || t.inizio <= o) && (!t.fine || o <= t.fine); }
  righe() { const out = []; for (const t of this.visibili()) for (const r of t.righe) out.push({ t, r }); return out; }
  st(r) { return this.d.stato[r.id] || {}; }
  tcol(t) { return PAL[Math.max(0, this.d.terapie.findIndex((x) => x.id === t.id)) % PAL.length]; }

  /* ---------- disegno ---------- */
  render() {
    const $ = (i) => this.$(i);
    if (!$("list")) return;
    const now = Date.now(), att = this.visibili().filter((t) => this.inCorso(t));
    this.multi = new Set(this.visibili().map((t) => t.persona)).size > 1 && !(this._config || {}).persona;
    $("next").innerHTML = att.length ? this.adessoHtml(att, now) : "";
    const nx = $("next"), first = this._first;
    nx.classList.toggle("due", !!this._late);
    if (first) nx.style.setProperty("--tc", this.tcol(first)); else nx.style.removeProperty("--tc");
    $("list").innerHTML = att.length ? att.map((t) => {
      const g = t.inizio ? Math.floor((new Date(today() + "T12:00") - new Date(t.inizio + "T12:00")) / 864e5) + 1 : null;
      const tot = t.inizio && t.fine ? Math.floor((new Date(t.fine + "T12:00") - new Date(t.inizio + "T12:00")) / 864e5) + 1 : null;
      const sub = [this.multi || !(this._config || {}).persona ? this.persona(t.persona) : "", g ? `giorno ${g}${tot ? " di " + tot : ""}` : "", t.fine ? "fino al " + dateLab(t.fine) : "", t.notify ? "" : "senza promemoria"].filter(Boolean).join(" · ");
      const chiusa = !this.aperte().has(t.id);
      return `<section class="ter${chiusa ? " closed" : ""}" style="--tc:${this.tcol(t)}"><div class="th" data-tog="${esc(t.id)}"><h2><button type="button" class="tog" data-tog="${esc(t.id)}" aria-expanded="${!chiusa}" aria-controls="tb-${esc(t.id)}"><span class="chev" aria-hidden="true"></span>${esc(t.nome)}</button></h2><span class="sub">${esc(sub)}${chiusa ? this.riassunto(t, now) : ""}</span><button type="button" class="ed" data-et="${esc(t.id)}">Modifica</button></div><div class="tb" id="tb-${esc(t.id)}"${chiusa ? " hidden" : ""}>
        ${t.note ? `<p class="sub" style="margin:0 0 10px">${esc(t.note)}</p>` : ""}
        ${this.nolinkHtml(t)}
        ${this.oggiHtml(t, now)}
        ${this.gruppiHtml(t, now)}
        ${this.scortePanel(t)}
        ${this.storicoPanel(t)}</div></section>`;
    }).join("") : `<div class="empty">Nessuna terapia in corso. Premi <b>Nuova terapia</b> per impostare un piano.</div>`;

    // terapie concluse o sospese
    const old = this.visibili().filter((t) => !this.inCorso(t));
    $("oldBox").innerHTML = old.length ? `<details><summary>Terapie concluse o non ancora iniziate (${old.length})</summary>${old.map((t) => `<div class="old"><span><b>${esc(t.nome)}</b> <span class="sub">${esc(this.persona(t.persona))} · ${t.inizio ? "dal " + dateLab(t.inizio) : ""}${t.fine ? " al " + dateLab(t.fine) : ""}${t.attiva ? "" : " · sospesa"}</span></span><button type="button" data-et="${esc(t.id)}">Modifica</button></div>`).join("")}</details>` : "";
    this.renderHist();
    if (this.$("md").open && this.mdKey) this.openMd(...this.mdKey.split("|"));
  }

  // terapie chiuse di base; quelle aperte si ricordano su questo dispositivo
  aperte() { try { return new Set(JSON.parse(localStorage.getItem("farmaci-terapie-aperte") || "[]")); } catch { return new Set(); } }
  toggle(id) {
    const c = this.aperte();
    if (c.has(id)) c.delete(id); else c.add(id);
    try { localStorage.setItem("farmaci-terapie-aperte", JSON.stringify([...c])); } catch {}
    this.render();
  }
  // una riga sotto il nome quando la terapia è chiusa: cosa prendere ora o la prossima dose
  riassunto(t, now) {
    const xs = this.prossime([t]), late = xs.filter((x) => x.d <= now), nx = xs.find((x) => x.d > now);
    if (late.length) return `<span class="rias due">Da prendere ora: ${late.map((x) => esc(x.r.nome)).join(", ")}</span>`;
    if (nx) return `<span class="rias">Prossima: ${esc(nx.r.nome)} ${nx.notte ? "stanotte alle " + hm(nx.d) : (isToday(nx.d) ? "alle " : "") + at(nx.d)}</span>`;
    return "";
  }

  // prossime dosi regolari di tutte le terapie in corso, in ordine di orario
  prossime(att) {
    const out = [];
    for (const t of att) for (const r of t.righe) { const s = this.st(r), n = s.prima_di_dormire ? Math.min(s.next, s.promemoria) : s.next; if (r.modo !== "bisogno" && n) out.push({ t, r, d: n * 1000, notte: s.notte && !s.prima_di_dormire, pd: s.prima_di_dormire }); }
    return out.sort((a, b) => a.d - b.d);
  }

  // riquadro in alto: cosa prendere adesso, o la prossima dose; poi le due successive
  adessoHtml(att, now) {
    const due = this.prossime(att), who = (x) => (this.multi ? ` <span class="who">${esc(this.persona(x.t.persona))}</span>` : "");
    const late = due.filter((x) => x.d <= now), rest = due.filter((x) => x.d > now);
    this._late = late.length > 0; this._first = (late[0] || rest[0] || {}).t || null;
    // con più terapie: pallino del colore della terapia e suo nome sotto il farmaco
    const tn = (x) => `<span class="tn">${att.length > 1 ? `<i class="tdot" style="--tc:${this.tcol(x.t)}"></i>` : ""}per <b>${esc(this.persona(x.t.persona))}</b>${att.length > 1 ? ` · ${esc(x.t.nome)}` : ""}</span>`;
    // dopo: elenco ordinato per orario, una riga per dose
    const poiList = (xs) => `<div class="tlist"><div class="tlab">Poi</div>${xs.slice(0, 3).map((x) => `<div class="trow"><b class="tt">${x.notte ? "stanotte " + hm(x.d) : isToday(x.d) ? hm(x.d) : at(x.d)}</b>${att.length > 1 ? `<i class="tdot" style="--tc:${this.tcol(x.t)}"></i>` : ""}<b>${esc(x.r.nome)}</b>${this.multi ? `<span class="tp">· per <b>${esc(this.persona(x.t.persona))}</b></span>` : ""}${x.pd ? `<span class="tp">(prima di dormire)</span>` : ""}</div>`).join("")}</div>`;
    if (late.length) {
      // raggruppate per persona, ognuna con il suo pulsante
      const pers = [...new Set(late.map((x) => x.t.persona))];
      const row = (x) => `<div class="nrow" style="--tc:${this.tcol(x.t)}"><div class="ninfo"><b class="nn">${esc(x.r.nome)}</b><span class="nd">${esc(x.r.dose || "")}</span>${att.length > 1 || x.d < now - 15 * 60e3 ? `<span class="nt">${att.length > 1 ? esc(x.t.nome) : ""}${x.d < now - 15 * 60e3 ? `<span class="late">⏱ dalle ${hm(x.d)}</span>` : ""}</span>` : ""}</div><button type="button" class="now-go" data-take="${esc(x.t.id)}|${esc(x.r.id)}">Presa</button></div>`;
      return `<div class="nhead">⏰ Da prendere adesso <span class="cnt">${late.length}</span></div><div class="nbody">${pers.map((p, i) => { const xs = late.filter((x) => x.t.persona === p), nm = this.persona(p) || "?"; return `<div class="pgrp" style="--pc:${this.tcol(xs[0].t)}"><div class="pname"><span class="av">${esc(nm.trim()[0].toUpperCase())}</span><span>Per ${esc(nm)} <small>· ${xs.length === 1 ? "1 farmaco" : xs.length + " farmaci"}</small></span></div>${xs.map(row).join("")}</div>`; }).join("")}
        ${rest.length ? poiList(rest) : ""}</div>`;
    }
    if (rest.length) {
      const x = rest[0];
      return `<div class="lab">Prossima dose</div><div class="what"><div><b class="big">${esc(x.r.nome)}</b>${tn(x)}<span>${esc(x.r.dose || "")}</span></div><div class="when"><b>${x.notte ? hm(x.d) : at(x.d)}</b><span>${x.notte ? "stanotte · " : x.pd ? "prima di dormire · " : ""}tra ${dur(x.d - now)}</span></div></div>
        ${rest.length > 1 ? poiList(rest.slice(1)) : ""}`;
    }
    this._late = false; this._first = null;
    return `<div class="lab">Prossima dose</div><div class="what"><div><span>Nessuna dose in programma. Gli orari partono dalla prima presa di ogni farmaco.</span></div></div>`;
  }

  // agenda di oggi: prese fatte e dosi ancora previste
  oggiHtml(t, now) {
    const k = today(), rn = {}; for (const r of t.righe) rn[r.id] = r;
    const ev = this.d.prese.filter((p) => p.ter === t.id && dayKey(p.ts * 1000) === k).map((p) => ({ d: p.ts * 1000, nome: rn[p.riga]?.nome || "?", dose: p.dose, k: "fatto" }));
    for (const r of t.righe) {
      const s = this.st(r), n = s.prima_di_dormire ? Math.min(s.next, s.promemoria) : s.next;
      if (r.modo !== "bisogno" && n && (n * 1000 <= now || isToday(n * 1000) || s.notte))
        ev.push({ d: n * 1000, nome: r.nome, dose: r.dose, k: n * 1000 <= now ? "ora" : "poi", nota: s.prima_di_dormire ? "prima di dormire" : s.notte && !isToday(n * 1000) ? "stanotte · senza promemoria" : s.notte ? "di notte · senza promemoria" : "" });
    }
    if (!ev.length) return "";
    ev.sort((a, b) => a.d - b.d);
    return `<div class="box"><h3 class="bh">Oggi e stanotte</h3><ul class="ag">${ev.map((e) => `<li class="${e.k}"><time>${e.k === "ora" ? (isToday(e.d) ? hm(e.d) : "ora") : hm(e.d)}</time><span class="m ${e.k}" aria-hidden="true">${e.k === "fatto" ? "✓" : ""}</span><span><b>${esc(e.nome)}</b>${e.k === "ora" ? ' <em>da prendere</em>' : e.nota ? ` <small class="nt">${esc(e.nota)}</small>` : e.dose ? ` <small>${esc(e.dose)}</small>` : ""}<span class="vh">${e.k === "fatto" ? " preso" : e.k === "poi" ? " da prendere" : ""}</span></span></li>`).join("")}</ul></div>`;
  }

  gruppiHtml(t, now) {
    if (!t.righe.length) return '<div class="empty">Nessun farmaco nel piano.</div>';
    const ordine = [], per = {};
    for (const r of t.righe) { const k = tipo(r); if (!per[k]) { per[k] = []; ordine.push(k); } per[k].push(r); }
    // prima le tipologie con dosi regolari, poi quelle solo al bisogno
    const regolare = (k) => per[k].some((r) => r.modo !== "bisogno");
    ordine.sort((a, b) => regolare(b) - regolare(a));
    // tutte le tessere in un'unica griglia (ordinate per tipologia, che compare in cima alla tessera);
    // l'avviso "uno alla volta" del gruppo resta sopra, una volta sola
    const locks = [], tiles = [];
    for (const k of ordine) {
      const rr = per[k], g = rr[0].gruppo && rr.length > 1 && rr.every((r) => r.gruppo === rr[0].gruppo) ? rr[0].gruppo : "";
      let lock = "";
      if (g) {
        const b = rr.map((r) => this.st(r).blocco).filter((x) => x && x.until * 1000 > now).sort((a, b2) => b2.until - a.until)[0];
        if (b) { lock = "1"; locks.push(`<div class="lock"><b>${esc(k)}, uno alla volta.</b> Ultimo: <b>${esc(b.nome)} ${esc(when(b.ts * 1000))}</b>.<br>Il prossimo ${esc(/i$/.test(k) ? k.toLowerCase().replace(/i$/, "o") : "farmaco del gruppo")} <b>dalle ${isTomorrow(b.until * 1000) && new Date(b.until * 1000).getHours() < 8 ? hm(b.until * 1000) + "</b> di stanotte" : at(b.until * 1000) + "</b>"}.</div>`); }
      }
      for (const r of rr) tiles.push(this.riga(t, r, now, !!lock, k));
    }
    return `${locks.join("")}<div class="mgrid">${tiles.join("")}</div>`;
    return ordine.map((k) => {
      const rr = per[k], g = rr[0].gruppo && rr.length > 1 && rr.every((r) => r.gruppo === rr[0].gruppo) ? rr[0].gruppo : "";
      // blocco del gruppo: scritto una volta sola in cima
      let lock = "";
      if (g) {
        const b = rr.map((r) => this.st(r).blocco).filter((x) => x && x.until * 1000 > now).sort((a, b2) => b2.until - a.until)[0];
        if (b) lock = `<div class="lock">Ultimo: <b>${esc(b.nome)} ${esc(when(b.ts * 1000))}</b>.<br>Il prossimo ${esc(/i$/.test(k) ? k.toLowerCase().replace(/i$/, "o") : "farmaco del gruppo")} <b>dalle ${isTomorrow(b.until * 1000) && new Date(b.until * 1000).getHours() < 8 ? hm(b.until * 1000) + "</b> di stanotte" : at(b.until * 1000) + "</b>"}.</div>`;
      }
      return `<div class="box grp"><h3 class="bh">${esc(k)}${g ? " <span>uno alla volta</span>" : ""}</h3>${lock}
        <div class="mgrid">${rr.map((r) => this.riga(t, r, now, !!lock)).join("")}</div></div>`;
    }).join("");
  }

  // stato di un farmaco del piano: testo, classe (due/warn) e tasto
  statoRiga(t, r, now, gruppoBloccato) {
    const s = this.st(r), last = s.ultima ? s.ultima * 1000 : null, nxt = s.next ? s.next * 1000 : null, ear = s.earliest ? s.earliest * 1000 : null;
    let st = "", cls = "";
    const bloccato = s.blocco && s.blocco.until * 1000 > now;
    if (bloccato && !gruppoBloccato) { st = `bloccato fino alle ${atN(s.blocco.until * 1000)}`; cls = "warn"; }
    else if (s.max) { st = "massimo di oggi raggiunto"; cls = "warn"; }
    else if (nxt && nxt <= now) { st = "da prendere ora"; cls = "due"; }
    else if (nxt && !bloccato && s.notte) st = `prossima alle ${hm(nxt)}${isToday(nxt) ? "" : " (stanotte)"}${s.prima_di_dormire ? ", o prima di dormire dalle " + hm(s.promemoria * 1000) : ""}`;
    else if (nxt && !bloccato) st = `prossima ${isToday(nxt) ? (r.modo !== "ogni" ? "alle " : "dalle ") + hm(nxt) : when(nxt)}`;
    else if (ear && ear > now && !bloccato) { st = `non prima delle ${atN(ear)}`; cls = "warn"; }
    else if (bloccato) cls = "warn";
    if (last && !isToday(last) && !st) st = `ultima ${when(last)}`;
    const wait = ear && ear > now;
    const btn = wait ? `<button type="button" class="tk off" data-take="${esc(t.id)}|${esc(r.id)}" data-wait="1">Non prima delle ${atN(ear)}</button>`
      : `<button type="button" class="tk${cls === "due" ? " red" : ""}" data-take="${esc(t.id)}|${esc(r.id)}">Presa</button>`;
    return { s, st, cls, btn, last, nxt, ear, bloccato };
  }

  riga(t, r, now, gruppoBloccato, cat) {
    const { s, st, cls, btn } = this.statoRiga(t, r, now, gruppoBloccato);
    const n = s.oggi || 0, tot = r.modo === "volte" ? r.volte : r.modo === "orari" ? r.orari.length : 0;
    const dots = tot ? `<span class="dots" aria-hidden="true">${Array.from({ length: Math.max(tot, n) }, (_, i) => `<i${i < n ? ' class="on"' : ""}></i>`).join("")}</span>oggi ${n} di ${tot}` : `oggi ${n ? n + (n === 1 ? " presa" : " prese") : "nessuna"}`;
    const freq = r.modo === "volte" ? `${r.volte} al giorno` : r.modo === "ogni" ? `ogni ${num(r.ogni)} ore` : r.modo === "orari" ? r.orari.join(", ") : "al bisogno";
    return `<div class="mt ${cls}" data-md="${esc(t.id)}|${esc(r.id)}" role="group" aria-label="${esc(r.nome)}">
      <button type="button" class="mopen" data-md="${esc(t.id)}|${esc(r.id)}">${cat ? `<span class="cat">${esc(cat)}</span>` : ""}<span class="rn">${esc(r.nome)}</span><span class="rd">${esc([r.dose, freq].filter(Boolean).join(" · "))}</span></button>
      <div class="rs">${dots}</div>
      ${r.item_id ? "" : `<div class="nolink">⚠ Non collegato ai farmaci in casa</div>`}
      <div class="rx ${cls}">${esc(st)}</div>
      ${btn}</div>`;
  }

  // righe del piano senza farmaco di casa collegato: le prese non scalano le scorte
  nolinkHtml(t) {
    const xs = t.righe.filter((r) => !r.item_id);
    if (!xs.length) return "";
    return `<div class="nolinkBox">⚠ <b>${xs.length === 1 ? "1 farmaco non è collegato" : xs.length + " farmaci non sono collegati"} ai farmaci in casa:</b> ${xs.map((r) => esc(r.nome)).join(", ")}. Le prese non scalano le scorte. <span class="sub">Tocca il farmaco per collegarlo.</span></div>`;
  }
  // il farmaco di casa che più somiglia alla riga (stesse prime lettere del nome, o stesso principio attivo)
  suggerisci(r) {
    const n = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, " ").trim();
    const w = n(r.nome).split(/\s+/)[0] || "";
    if (w.length < 3) return "";
    const k = w.slice(0, Math.min(5, w.length));
    const best = this.items.find((it) => n(it.nome).startsWith(w)) || this.items.find((it) => n(it.nome).split(/\s+/)[0].startsWith(k)) || this.items.find((it) => n(it.pa).includes(w));
    return best ? best.id : "";
  }

  // dettaglio di un farmaco del piano
  openMd(tid, rid) {
    const t = this.d.terapie.find((x) => x.id === tid), r = t?.righe.find((x) => x.id === rid), $ = (i) => this.$(i);
    if (!r) { if ($("md").open) $("md").close(); return; }
    this.mdKey = `${tid}|${rid}`;
    const now = Date.now(), { s, st, cls, btn, last } = this.statoRiga(t, r, now, false), sc = this.scortaStato(t, r);
    const n = s.oggi || 0, tot = r.modo === "volte" ? r.volte : r.modo === "orari" ? r.orari.length : 0;
    $("mdBody").innerHTML = `<div class="dh"><div><h2>${esc(r.nome)}</h2><div class="sub">${esc(tipo(r))} · ${esc(t.nome)}</div></div><button type="button" class="x" data-mdx aria-label="Chiudi">✕</button></div>
      <p class="pos">${esc(posologia(r))}</p>${r.nota ? `<p class="sub">${esc(r.nota)}</p>` : ""}
      <dl><dt>Oggi</dt><dd>${tot ? `${n} di ${tot}` : n ? n + (n === 1 ? " presa" : " prese") : "nessuna presa"}</dd>
      <dt>Ultima presa</dt><dd>${last ? esc(when(last)) : "nessuna"}</dd>
      ${st ? `<dt>Stato</dt><dd class="${cls}">${esc(st)}</dd>` : ""}
      ${s.blocco && s.blocco.until * 1000 > now ? `<dt>Gruppo</dt><dd>Hai preso ${esc(s.blocco.nome)} ${esc(when(s.blocco.ts * 1000))}: si sblocca alle ${esc(atN(s.blocco.until * 1000))}</dd>` : ""}
      <dt>Scorte</dt><dd>${r.item_id ? `${esc(sc.txt)}${sc.fix ? ` <span class="sub">(${esc(sc.fix)})</span>` : ""}` : this.linkHtml(t, r)}</dd>
      ${r.modo === "bisogno" ? "" : `<dt>Promemoria sul telefono</dt><dd><button type="button" class="bell" data-bell="${esc(t.id)}|${esc(r.id)}" aria-pressed="${!!r.avviso}">${r.avviso ? "Sì · tocca per toglierlo" : "No · tocca per attivarlo"}</button></dd>`}</dl>
      <div class="mops">${btn}<button type="button" data-past="${esc(t.id)}|${esc(r.id)}">Presa a un altro orario</button><button type="button" data-et="${esc(t.id)}">Modifica piano</button></div>`;
    if (!$("md").open) $("md").showModal();
  }

  linkHtml(t, r) {
    const sug = this.suggerisci(r), items = [...this.items].sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    if (!items.length) return `<span class="nolink">⚠ Non collegato</span> <span class="sub">Non ci sono farmaci in casa: aggiungilo nella scheda Farmaci.</span>`;
    return `<span class="nolink">⚠ Non collegato ai farmaci in casa</span>${sug ? `<span class="sub">Forse è questo:</span>` : `<span class="sub">Scegli quale dei farmaci in casa è:</span>`}
      <div class="linkrow"><select id="mdLink"><option value="">— scegli —</option>${items.map((it) => `<option value="${esc(it.id)}"${it.id === sug ? " selected" : ""}>${esc(it.nome + (it.conf ? " · " + it.conf.slice(0, 40) : ""))}</option>`).join("")}</select><button type="button" data-link="${esc(t.id)}|${esc(r.id)}">Collega</button></div>`;
  }

  // stato delle scorte di un farmaco del piano: buy (da comprare), soon (in esaurimento), ok, unk (non si sa)
  scortaStato(t, r) {
    const sc = this.st(r).scorta;
    const giorni = (g) => g < 1 ? "meno di un giorno" : Math.floor(g) + (Math.floor(g) === 1 ? " giorno" : " giorni");
    if (!r.item_id) return { k: "unk", txt: "non collegato a un farmaco di casa", fix: "collegalo in Modifica piano" };
    if (!sc || sc.unita === null) return { k: "unk", txt: "quantità in casa non nota", fix: "indica i pezzi per confezione tra i farmaci di casa" };
    const u = `${num(sc.unita)} ${sc.nome_unita}`;
    if (sc.unita <= 0) return { k: "buy", txt: "finito" };
    if (sc.mancano) return { k: "buy", txt: `${u} in casa · fino al ${dateLab(t.fine)} ne mancano ${num(sc.mancano)}` };
    if (sc.giorni == null) return { k: "ok", txt: `${u} in casa` };
    const k = sc.basso ? "buy" : sc.giorni < 6 && !t.fine ? "soon" : "ok";
    return { k, txt: `${u} in casa · bastano per ${giorni(sc.giorni)}` };
  }

  scortePanel(t) {
    if (!t.righe.length) return "";
    const ord = { buy: 0, soon: 1, unk: 2, ok: 3 };
    const rows = t.righe.map((r) => ({ r, ...this.scortaStato(t, r) })).sort((a, b) => ord[a.k] - ord[b.k]);
    const buy = rows.filter((x) => x.k === "buy"), soon = rows.filter((x) => x.k === "soon"), unk = rows.filter((x) => x.k === "unk");
    const names = (xs) => xs.map((x) => esc(x.r.nome)).join(", ");
    let head;
    if (buy.length) head = `<b>Da comprare:</b> ${names(buy)}`;
    else if (soon.length) head = `<b>Da comprare presto:</b> ${names(soon)}`;
    else if (unk.length) head = `Niente da comprare tra i farmaci controllati`;
    else head = `Niente da comprare: le scorte bastano`;
    const cls = buy.length ? "buy" : soon.length ? "soon" : "ok";
    const lab = { buy: "Da comprare", soon: "In esaurimento", ok: "Basta", unk: "Da verificare" };
    return `<details class="stock ${cls}"${buy.length ? " open" : ""}><summary><span>${head}</span><span class="more">Scorte</span></summary>
      <ul>${rows.map((x) => `<li><span class="pill ${x.k}">${lab[x.k]}</span><span><b>${esc(x.r.nome)}</b> ${esc(x.txt)}${x.fix ? `<br><small>${esc(x.fix)}</small>` : ""}</span></li>`).join("")}</ul>
      ${t.fine ? "" : `<p class="hint">Indica la data di fine nel piano per sapere quanto comprare fino alla fine della terapia.</p>`}</details>`;
  }

  // storico delle prese di una terapia, dentro il suo piano (chiuso; resta aperto se l'hai aperto)
  storicoPanel(t) {
    const ps = this.d.prese.filter((p) => p.ter === t.id);
    const aperto = (this._histOpen || new Set()).has(t.id);
    return `<details class="hist" data-hist="${esc(t.id)}"${aperto ? " open" : ""}><summary><span><b>Storico delle prese</b> <span class="sub">· ${ps.length} ${ps.length === 1 ? "presa" : "prese"}</span></span></summary>
      <div class="hbar"><button type="button" data-copy="${esc(t.id)}">Copia storico</button> <button type="button" class="pri" data-pastt="${esc(t.id)}">+ Presa a un altro orario</button></div>
      ${this.histHtml(ps, false)}</details>`;
  }

  renderHist() {
    // nel riquadro in fondo restano solo le terapie concluse o sospese
    const ids = new Set(this.visibili().filter((t) => !this.inCorso(t)).map((t) => t.id));
    this.$("histBox").hidden = !this.d.prese.some((p) => ids.has(p.ter));
    this.$("hist").innerHTML = this.histHtml(this.d.prese.filter((p) => ids.has(p.ter)), true);
  }

  histHtml(lista, perPersona) {
    const rn = {}, pn = {}; for (const t of this.d.terapie) { pn[t.id] = this.persona(t.persona); for (const r of t.righe) rn[r.id] = r.nome; }
    const ps = lista.slice().sort((a, b) => b.ts - a.ts);
    if (!ps.length) return '<p class="sub">Ancora nessuna presa.</p>';
    // raggruppato per persona, poi per giorno
    const chi = (p) => pn[p.ter] || "Senza persona", persone = [...new Set(ps.map(chi))].sort((a, b) => a.localeCompare(b, "it"));
    let html = "";
    for (const nome of persone) {
      const pp = ps.filter((p) => chi(p) === nome);
      const cnt = {}; pp.forEach((p) => { const k = dayKey(p.ts * 1000); cnt[k] = (cnt[k] || 0) + 1; });
      if (perPersona || persone.length > 1) html += `<h4 class="hp">${esc(nome)} <span>· ${pp.length} ${pp.length === 1 ? "presa" : "prese"}</span></h4>`;
      // per ogni giorno una riga per farmaco, con gli orari come chip (in ordine di ora); tocca una chip per modificarla
      const giorni = [...new Set(pp.map((p) => dayKey(p.ts * 1000)))];
      for (const k of giorni) {
        const pg = pp.filter((p) => dayKey(p.ts * 1000) === k);
        html += `<div class="day">${esc(dayLabel(pg[0].ts * 1000))} <span>· ${cnt[k]} ${cnt[k] === 1 ? "presa" : "prese"}</span></div>`;
        const farm = [...new Set(pg.map((p) => p.riga))].sort((a, b) => String(rn[a] || "").localeCompare(String(rn[b] || ""), "it"));
        for (const rid of farm) {
          const pr = pg.filter((p) => p.riga === rid).sort((a, b) => a.ts - b.ts);
          const dosi = [...new Set(pr.map((p) => p.dose).filter(Boolean))];
          html += `<div class="hf"><div class="hn"><b>${esc(rn[rid] || "?")}</b>${dosi.length === 1 ? ` <span class="sub">${esc(dosi[0])}</span>` : ""}<span class="hc">${pr.length}×</span></div>
            <div class="hts">${pr.map((p) => `<button type="button" class="ht" data-ep="${esc(p.id)}" aria-label="Modifica presa delle ${hm(p.ts * 1000)}">${hm(p.ts * 1000)}${dosi.length > 1 ? ` <small>${esc(p.dose)}</small>` : ""}</button>`).join("")}</div></div>`;
        }
      }
    }
    return html;
  }

  /* ---------- azioni ---------- */
  async onClick(e) {
    if (e.target === this.$("md") || e.target.closest("[data-mdx]")) return this.$("md").close();
    const b = e.target.closest("[data-take],[data-bell],[data-et],[data-ep],[data-tog],[data-past],[data-md],[data-copy],[data-pastt],[data-link]");
    if (!b) return;
    if (b.dataset.md) return this.openMd(...b.dataset.md.split("|"));
    if (b.dataset.copy) return this.copy(b.dataset.copy);
    if (b.dataset.pastt) { const t = this.d.terapie.find((x) => x.id === b.dataset.pastt); this.openPresa(null); if (t?.righe[0]) { this.$("pR").value = `${t.id}|${t.righe[0].id}`; this.$("pR").onchange(); } return; }
    const inMd = !!b.closest("#md");
    if (b.dataset.link) {
      const [tid, rid] = b.dataset.link.split("|"), item = this.$("mdLink")?.value, t = this.d.terapie.find((x) => x.id === tid);
      if (!item || !t) { this.toast("Scegli prima il farmaco"); return; }
      const nome = this.items.find((x) => x.id === item)?.nome || "";
      try {
        await this.ws({ type: "farmaci/terapie/save", terapia: { ...t, righe: t.righe.map((r) => (r.id === rid ? { ...r, item_id: item } : r)) } });
        this.toast(`Collegato a ${nome}: le prese scaleranno le scorte`);
        setTimeout(() => { if (this.$("md").open) this.openMd(tid, rid); }, 400);
      } catch (err) { this.toast("Non riuscito: " + (err.message || err.code)); }
      return;
    }
    if (inMd && !b.dataset.bell && !(b.dataset.wait && !b.classList.contains("arm"))) this.$("md").close();
    if (b.dataset.past) { const [tid, rid] = b.dataset.past.split("|"); this.openPresa(null); this.$("pR").value = `${tid}|${rid}`; this.$("pR").onchange(); return; }
    if (b.dataset.tog) return this.toggle(b.dataset.tog);
    if (b.dataset.et) return this.openEditor(this.d.terapie.find((t) => t.id === b.dataset.et));
    if (b.dataset.ep) return this.openPresa(this.d.prese.find((p) => p.id === b.dataset.ep));
    const [tid, rid] = (b.dataset.take || b.dataset.bell).split("|");
    const t = this.d.terapie.find((x) => x.id === tid);
    if (b.dataset.bell) {
      const righe = t.righe.map((r) => (r.id === rid ? { ...r, avviso: !r.avviso } : r));
      return this.ws({ type: "farmaci/terapie/save", terapia: { ...t, righe } });
    }
    if (b.dataset.wait && !b.classList.contains("arm")) { b.classList.add("arm"); b.textContent = "In anticipo: tocca ancora"; return; }
    b.disabled = true;
    try {
      const p = await this.ws({ type: "farmaci/terapie/presa", terapia_id: tid, riga_id: rid });
      this.lastPresa = p.id;
      const r = t.righe.find((x) => x.id === rid);
      this.toast(`${r.nome} registrato alle ${hm(p.ts * 1000)}`, true);
    } catch (err) { this.toast("Non registrato: " + (err.message || err.code)); b.disabled = false; }
  }

  toast(msg, undo) {
    const el = this.$("toast");
    this.$("tT").textContent = msg;
    this.$("tUndo").hidden = this.$("tEdit").hidden = !undo;
    el.classList.add("on");
    clearTimeout(this._tt);
    this._tt = setTimeout(() => el.classList.remove("on"), undo ? 7000 : 3000);
  }

  openPresa(p) {
    const $ = (i) => this.$(i), all = this.righe();
    if (!all.length) return this.toast("Prima crea una terapia");
    this.editPresa = p;
    $("pR").innerHTML = all.map(({ t, r }) => `<option value="${esc(t.id)}|${esc(r.id)}">${esc(r.nome)} · ${esc(t.nome)}</option>`).join("");
    $("pR").disabled = !!p;
    $("pdT").textContent = p ? "Modifica presa" : "Aggiungi presa";
    $("pDel").hidden = !p;
    $("pDel").textContent = "Elimina"; $("pDel").classList.remove("arm");
    if (p) { $("pR").value = `${p.ter}|${p.riga}`; $("pDose").value = p.dose; $("pTs").value = toLocalInput(p.ts * 1000); }
    else { const [t, r] = $("pR").value.split("|"); $("pDose").value = all.find((x) => x.r.id === r)?.r.dose || ""; $("pTs").value = toLocalInput(Date.now()); }
    $("pR").onchange = () => { const r = $("pR").value.split("|")[1]; $("pDose").value = all.find((x) => x.r.id === r)?.r.dose || ""; };
    $("pd").showModal();
  }
  async savePresa() {
    const $ = (i) => this.$(i), ts = new Date($("pTs").value).getTime() / 1000;
    if (!isFinite(ts)) return $("pTs").focus();
    try {
      if (this.editPresa) await this.ws({ type: "farmaci/terapie/presa_update", presa_id: this.editPresa.id, ts, dose: $("pDose").value.trim() });
      else { const [tid, rid] = $("pR").value.split("|"); await this.ws({ type: "farmaci/terapie/presa", terapia_id: tid, riga_id: rid, ts, dose: $("pDose").value.trim() }); }
      $("pd").close();
    } catch (e) { this.toast("Non salvato: " + (e.message || e.code)); }
  }
  async deletePresa() {
    const b = this.$("pDel");
    if (!b.classList.contains("arm")) { b.classList.add("arm"); b.textContent = "Conferma eliminazione"; return; }
    await this.ws({ type: "farmaci/terapie/presa_delete", presa_id: this.editPresa.id });
    this.$("pd").close(); this.toast("Presa eliminata");
  }
  async copy(tid) {
    const ids = tid ? new Set([tid]) : new Set(this.visibili().filter((t) => !this.inCorso(t)).map((t) => t.id)), rn = {};
    for (const t of this.d.terapie) for (const r of t.righe) rn[r.id] = r.nome;
    let cur = "", out = [];
    for (const p of this.d.prese.filter((p) => ids.has(p.ter)).sort((a, b) => a.ts - b.ts)) {
      const k = dayKey(p.ts * 1000);
      if (k !== cur) { cur = k; out.push((out.length ? "\n" : "") + dayLabel(p.ts * 1000)); }
      out.push(`${hm(p.ts * 1000)}  ${rn[p.riga] || "?"}${p.dose ? " — " + p.dose : ""}`);
    }
    try { await navigator.clipboard.writeText(out.join("\n") || "Nessuna presa"); this.toast("Storico copiato"); } catch { this.toast("Copia non riuscita"); }
  }

  /* ---------- editor del piano ---------- */
  notifyServices() { return Object.keys(this._hass.services.notify || {}).filter((s) => s.startsWith("mobile_app_")).sort(); }
  suggestNotify(pid) {
    const trk = this._hass.states[pid]?.attributes?.device_trackers || [], svcs = this.notifyServices();
    const objs = trk.map((d) => d.split(".")[1]);
    for (const o of objs) if (svcs.includes("mobile_app_" + o)) return "mobile_app_" + o;
    for (const o of objs) { const s = svcs.find((x) => x.startsWith("mobile_app_" + o + "_")); if (s) return s; }
    // ultima possibilità: il nome del telefono contiene il nome della persona (es. iphone_di_mario)
    const nome = this.persona(pid).toLowerCase().replace(/[^a-z]/g, "");
    const tel = svcs.filter((x) => /iphone|pixel|galaxy|sm_|phone/.test(x) && nome.length > 2 && x.replace(/_/g, "").includes(nome.slice(0, 5)));
    return tel.length === 1 ? tel[0] : "";
  }
  openEditor(t) {
    const $ = (i) => this.$(i), persone = Object.keys(this._hass.states).filter((e) => e.startsWith("person.")).sort();
    const me = persone.find((p) => this._hass.states[p].attributes.user_id === this._hass.user?.id) || persone[0] || "";
    this.editT = t;
    const pid = t ? t.persona : (this._config || {}).persona || me;
    $("edT").textContent = t ? "Modifica piano" : "Nuova terapia";
    const nomi = {}; persone.forEach((p) => { const n = this.persona(p); nomi[n] = (nomi[n] || 0) + 1; });
    const reale = (p) => { const a = this._hass.states[p].attributes; return (a.user_id ? 2 : 0) + ((a.device_trackers || []).length ? 1 : 0); };
    persone.sort((a, b) => reale(b) - reale(a) || this.persona(a).localeCompare(this.persona(b)));
    $("ePers").innerHTML = persone.map((p) => `<option value="${esc(p)}">${esc(this.persona(p))}${nomi[this.persona(p)] > 1 ? " (" + esc(p.replace("person.", "")) + (reale(p) ? "" : ", senza dispositivi") + ")" : ""}</option>`).join("") + (pid && !persone.includes(pid) ? `<option value="${esc(pid)}">${esc(pid)}</option>` : "");
    $("ePers").value = pid;
    $("eNot").innerHTML = `<option value="">Nessun promemoria</option>` + this.notifyServices().map((s) => `<option value="${esc(s)}">${esc(s.replace("mobile_app_", "App: ").replace(/_/g, " "))}</option>`).join("")
      + (t?.notify && !this.notifyServices().includes(t.notify) ? `<option value="${esc(t.notify)}">${esc(t.notify)}</option>` : "");
    $("eNot").value = t ? t.notify : this.suggestNotify(pid);
    $("eNome").value = t?.nome || "";
    $("eIni").value = t?.inizio || today();
    $("eFine").value = t?.fine || "";
    $("eNotteDa").value = t ? (t.notte_da ?? "23:00") : "23:00";
    $("eNotteA").value = t ? (t.notte_a ?? "07:30") : "07:30";
    $("eAtt").checked = t ? t.attiva : true;
    $("eNote").value = t?.note || "";
    $("eTxt").value = ""; $("eImpMsg").hidden = true; $("eErr").hidden = true;
    $("eDel").hidden = !t; $("eDel").textContent = "Elimina terapia"; $("eDel").classList.remove("arm");
    this.rows = t ? t.righe.map((r) => ({ ...r })) : [];
    this.drawRows();
    $("ed").showModal();
  }
  drawRows() {
    const items = [...this.items].sort((a, b) => String(a.nome).localeCompare(String(b.nome)));
    const opt = (v, cur, lab) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(lab)}</option>`;
    const tipi = [...new Set([...TIPI, ...this.d.terapie.flatMap((t) => t.righe.map((r) => r.categoria)).filter(Boolean)])];
    this.$("eRows").innerHTML = `<datalist id="tipiList">${tipi.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>` + this.rows.map((r, i) => `<fieldset data-i="${i}"><legend>${esc(r.nome || "Farmaco " + (i + 1))}</legend>
      <div class="g2">
       <div><label>Farmaco</label><input data-k="nome" value="${esc(r.nome || "")}" required placeholder="es. Paracetamolo 500 mg"></div>
       <div><label>Tipologia</label><input data-k="categoria" list="tipiList" value="${esc(r.categoria || cap(r.gruppo) || "")}" placeholder="es. Lassativi"></div>
       <div><label>Dose per presa</label><input data-k="dose" value="${esc(r.dose || "")}" placeholder="es. 1 compressa"></div>
       <div><label>Quando</label><select data-k="modo">${opt("volte", r.modo, "N volte al giorno")}${opt("ogni", r.modo, "Ogni N ore")}${opt("orari", r.modo, "A orari fissi")}${opt("bisogno", r.modo, "Al bisogno")}</select></div>
       <div data-show="volte"><label>Volte al giorno</label><input data-k="volte" type="number" min="1" max="24" value="${esc(r.volte || 2)}"></div>
       <div data-show="ogni bisogno"><label>Ogni quante ore${r.modo === "bisogno" ? " (minimo)" : ""}</label><input data-k="ogni" type="number" min="0.5" max="168" step="0.5" value="${esc(r.ogni ?? "")}"></div>
       <div data-show="orari"><label>Orari (es. 08:00, 20:00)</label><input data-k="orari" value="${esc((r.orari || []).join(", "))}"></div>
       <div><label>Farmaco di casa (scala le scorte)</label><select data-k="item_id"><option value="">—</option>${items.map((it) => opt(it.id, r.item_id, it.nome + (it.conf ? " · " + it.conf.slice(0, 40) : ""))).join("")}</select></div>
       <div><label>Unità da scalare per presa</label><input data-k="quanto" type="number" min="0" step="0.5" value="${esc(r.quanto ?? "")}" placeholder="dalla dose (es. 2 buste = 2)"></div>
       <div><label>Non insieme a (gruppo)</label><input data-k="gruppo" value="${esc(r.gruppo || "")}" placeholder="es. antidolorifici"></div>
       <div><label>Massimo al giorno</label><input data-k="max_giorno" type="number" min="1" max="48" value="${esc(r.max_giorno ?? "")}"></div>
      </div>
      <label>Nota</label><input data-k="nota" value="${esc(r.nota || "")}" placeholder="es. a stomaco pieno">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><label class="ck"><input type="checkbox" data-k="avviso"${r.avviso ? " checked" : ""}> Promemoria</label><button type="button" class="dang" data-rm="${i}" style="margin-top:10px">Togli dal piano</button></div>
    </fieldset>`).join("");
    this.$("eRows").querySelectorAll("fieldset").forEach((fs) => {
      const sync = () => { const m = fs.querySelector('[data-k="modo"]').value; fs.querySelectorAll("[data-show]").forEach((d) => (d.hidden = !d.dataset.show.split(" ").includes(m))); };
      fs.querySelector('[data-k="modo"]').onchange = sync; sync();
      fs.querySelector('[data-k="nome"]').oninput = (e) => (fs.querySelector("legend").textContent = e.target.value || "Farmaco");
    });
    this.$("eRows").querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { this.collectRows(); this.rows.splice(+b.dataset.rm, 1); this.drawRows(); }));
  }
  collectRows() {
    this.rows = [...this.$("eRows").querySelectorAll("fieldset")].map((fs) => {
      const r = { ...this.rows[+fs.dataset.i] };
      fs.querySelectorAll("[data-k]").forEach((el) => { r[el.dataset.k] = el.type === "checkbox" ? el.checked : el.value; });
      return r;
    });
  }
  async importText() {
    const $ = (i) => this.$(i), txt = $("eTxt").value.trim();
    if (txt.length < 5) return $("eTxt").focus();
    $("eImp").disabled = true; $("eImp").textContent = "Leggo il piano…"; $("eImpMsg").hidden = true;
    try {
      const r = await this.ws({ type: "farmaci/terapie/import", testo: txt });
      if (r.error) throw new Error(r.error === "no_ai" ? "nessuna AI configurata" : r.message || r.error);
      this.collectRows();
      this.rows.push(...r.righe.map((x) => ({ ...x, orari: Array.isArray(x.orari) ? x.orari : [] })));
      this.drawRows();
      $("eImpMsg").textContent = `Aggiunte ${r.righe.length} righe: controlla dosi e orari prima di salvare.`; $("eImpMsg").style.color = "var(--acc)"; $("eImpMsg").hidden = false;
      $("eTxt").value = "";
    } catch (e) { $("eImpMsg").textContent = "Lettura non riuscita: " + (e.message || e.code); $("eImpMsg").style.color = ""; $("eImpMsg").hidden = false; }
    $("eImp").disabled = false; $("eImp").textContent = "Leggi il piano con l'AI";
  }
  async saveTerapia() {
    const $ = (i) => this.$(i);
    this.collectRows();
    const bad = this.rows.findIndex((r) => !String(r.nome || "").trim());
    if (bad >= 0) { $("eErr").textContent = "Ogni farmaco del piano deve avere un nome."; $("eErr").hidden = false; return; }
    if ($("eFine").value && $("eIni").value && $("eFine").value < $("eIni").value) { $("eErr").textContent = "La data di fine è prima dell'inizio."; $("eErr").hidden = false; return; }
    const ter = { ...(this.editT || {}), nome: $("eNome").value.trim(), persona: $("ePers").value, notify: $("eNot").value, inizio: $("eIni").value, fine: $("eFine").value, notte_da: $("eNotteDa").value, notte_a: $("eNotteA").value, attiva: $("eAtt").checked, note: $("eNote").value.trim(), righe: this.rows };
    try { await this.ws({ type: "farmaci/terapie/save", terapia: ter }); $("ed").close(); this.toast(this.editT ? "Piano aggiornato" : "Terapia creata"); }
    catch (e) { $("eErr").textContent = "Non salvato: " + (e.message || e.code); $("eErr").hidden = false; }
  }
  async deleteTerapia() {
    const b = this.$("eDel");
    if (!b.classList.contains("arm")) { b.classList.add("arm"); b.textContent = "Conferma: elimina terapia e storico"; return; }
    await this.ws({ type: "farmaci/terapie/delete", terapia_id: this.editT.id });
    this.$("ed").close(); this.toast("Terapia eliminata");
  }
}

const defineCard = () => { if (!customElements.get("farmaci-terapia-card")) customElements.define("farmaci-terapia-card", class extends FarmaciTerapiaCard {}); };
defineCard(); window.addEventListener("load", defineCard);
for (let i = 1; i <= 30; i++) setTimeout(defineCard, i * 500);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "farmaci-terapia-card"))
  window.customCards.push({ type: "farmaci-terapia-card", name: "Terapia (Farmaci di casa e terapie)", description: "Piano terapeutico: terapia di oggi, Presa ora, promemoria sul telefono, storico.", preview: false });
})();
