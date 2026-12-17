"""Piano terapeutico: terapie per persona, prese registrate, prossima dose e promemoria sul telefono."""

from __future__ import annotations

from datetime import datetime, timedelta
import json
import logging
import time
import uuid

from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import SIGNAL_TERAPIE, STORAGE_TERAPIE

_LOGGER = logging.getLogger(__name__)

H = 3600.0
MODI = ("volte", "ogni", "orari", "bisogno")
KEEP_DAYS = 400  # storico conservato
SNOOZE_MIN = 15
ACT_PRESA = "FARMACI_PRESA"
ACT_DOPO = "FARMACI_DOPO"


def _str(v, n=200) -> str:
    return str(v or "").strip()[:n]


def _num(v, lo=0.0, hi=1e6):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if f != f or f < lo or f > hi:  # noqa: PLR0124 (NaN)
        return None
    return int(f) if f == int(f) else round(f, 2)


def _orari(v) -> list[str]:
    if isinstance(v, str):
        v = v.replace(";", ",").replace(" ", ",").split(",")
    out = []
    for o in v or []:
        o = str(o).strip().replace(".", ":")
        if not o:
            continue
        hh, _, mm = o.partition(":")
        try:
            h, m = int(hh), int(mm or 0)
        except ValueError:
            continue
        if 0 <= h < 24 and 0 <= m < 60:
            out.append(f"{h:02d}:{m:02d}")
    return sorted(set(out))


def clean_riga(r: dict) -> dict:
    modo = r.get("modo") if r.get("modo") in MODI else "volte"
    out = {
        "id": _str(r.get("id"), 40) or uuid.uuid4().hex[:12],
        "nome": _str(r.get("nome"), 120),
        "item_id": _str(r.get("item_id"), 40),
        "dose": _str(r.get("dose"), 60),
        "quanto": _num(r.get("quanto"), 0, 10000),
        "modo": modo,
        "volte": None,
        "ogni": None,
        "orari": [],
        "avviso": bool(r.get("avviso")) and modo != "bisogno",
        "gruppo": _str(r.get("gruppo"), 40).lower(),
        "max_giorno": _num(r.get("max_giorno"), 1, 48),
        "nota": _str(r.get("nota"), 300),
    }
    if modo == "volte":
        out["volte"] = int(_num(r.get("volte"), 1, 24) or 1)
    if modo in ("ogni", "bisogno"):
        out["ogni"] = _num(r.get("ogni"), 0.5, 168) or (None if modo == "bisogno" else 8)
    if modo == "orari":
        out["orari"] = _orari(r.get("orari")) or ["08:00"]
    return out


def clean_terapia(t: dict) -> dict:
    return {
        "id": _str(t.get("id"), 40) or uuid.uuid4().hex,
        "nome": _str(t.get("nome"), 120) or "Terapia",
        "persona": _str(t.get("persona"), 80),
        "notify": _str(t.get("notify"), 120).removeprefix("notify."),
        "inizio": _str(t.get("inizio"), 10),
        "fine": _str(t.get("fine"), 10),
        "attiva": t.get("attiva", True) is not False,
        "note": _str(t.get("note"), 500),
        "righe": [clean_riga(r) for r in (t.get("righe") or [])][:40],
    }


class Terapie:
    """Terapie e prese, salvate in .storage/farmaci.terapie."""

    def __init__(self, hass: HomeAssistant, farmaci) -> None:
        self.hass = hass
        self.farmaci = farmaci  # FarmaciData, per scalare le scorte
        self.store: Store = Store(hass, 1, STORAGE_TERAPIE)
        self.terapie: dict[str, dict] = {}
        self.prese: list[dict] = []
        self._notified: dict[str, float] = {}
        self._snooze: dict[str, float] = {}
        self._last_push = ""

    async def async_load(self) -> None:
        data = await self.store.async_load() or {}
        self.terapie = {t["id"]: t for t in data.get("terapie", [])}
        self.prese = data.get("prese", [])

    @callback
    def _changed(self) -> None:
        cut = time.time() - KEEP_DAYS * 86400
        self.prese = [p for p in self.prese if p["ts"] >= cut]
        self.store.async_delay_save(lambda: {"terapie": list(self.terapie.values()), "prese": self.prese}, 1)
        self._last_push = ""
        async_dispatcher_send(self.hass, SIGNAL_TERAPIE)

    # ---------- modifica ----------
    @callback
    def save(self, raw: dict) -> dict:
        t = clean_terapia(raw)
        if not t["inizio"]:
            t["inizio"] = dt_util.now().date().isoformat()
        self.terapie[t["id"]] = t
        self._changed()
        return t

    @callback
    def delete(self, tid: str) -> None:
        self.terapie.pop(tid, None)
        self.prese = [p for p in self.prese if p["ter"] != tid]
        self._changed()

    def _riga(self, tid: str, rid: str) -> tuple[dict, dict]:
        t = self.terapie[tid]
        return t, next(r for r in t["righe"] if r["id"] == rid)

    @callback
    def presa(self, tid: str, rid: str, ts: float | None = None, dose: str | None = None) -> dict:
        t, r = self._riga(tid, rid)
        p = {"id": uuid.uuid4().hex[:16], "ter": tid, "riga": rid, "ts": float(ts or time.time()), "dose": _str(dose, 60) if dose is not None else r["dose"]}
        # scorte: scala le unità dal farmaco collegato (se ha i pezzi per confezione)
        item = self.farmaci.items.get(r["item_id"]) if r["item_id"] else None
        if item and item.get("pezzi") and ts is None:
            before = {k: item.get(k) for k in ("rimasti", "qta", "aperto")}
            try:
                self.farmaci.take(item["id"], r["quanto"], dt_util.now().date().isoformat())
                p["scorta"] = {"item": item["id"], "prima": before, "dopo": {k: item.get(k) for k in ("rimasti", "qta", "aperto")}}
            except ValueError:
                pass
        self.prese.append(p)
        self._changed()
        self._clear_notification(t, r)
        return p

    @callback
    def presa_update(self, pid: str, ts: float | None, dose: str | None) -> dict:
        p = next(p for p in self.prese if p["id"] == pid)
        if ts:
            p["ts"] = float(ts)
        if dose is not None:
            p["dose"] = _str(dose, 60)
        self._changed()
        return p

    @callback
    def presa_delete(self, pid: str, undo: bool = False) -> None:
        p = next((p for p in self.prese if p["id"] == pid), None)
        if p is None:
            return
        sc = p.get("scorta")
        item = self.farmaci.items.get(sc["item"]) if sc and undo else None
        # annulla subito dopo: rimette le unità solo se nel frattempo il farmaco non è cambiato
        if item and all(item.get(k) == v for k, v in sc["dopo"].items()):
            self.farmaci.update(item["id"], sc["prima"])
        self.prese.remove(p)
        self._changed()

    # ---------- calcolo ----------
    def attiva(self, t: dict, oggi: str) -> bool:
        return t["attiva"] and (not t["inizio"] or t["inizio"] <= oggi) and (not t["fine"] or oggi <= t["fine"])

    @staticmethod
    def step(r: dict) -> float | None:
        if r["modo"] in ("ogni", "bisogno") and r["ogni"]:
            return r["ogni"] * H
        if r["modo"] == "volte" and r["volte"]:
            return 24 / r["volte"] * H
        if r["modo"] == "orari" and r["orari"]:
            return 24 / len(r["orari"]) * H
        return None

    def stato(self, now: datetime | None = None) -> dict:
        """Per ogni riga: prese di oggi, ultima, prossima dose, primo momento non in anticipo, blocco."""
        now = now or dt_util.now()
        ts_now = now.timestamp()
        oggi = now.date().isoformat()
        mezzanotte = dt_util.start_of_local_day(now)
        domani = mezzanotte + timedelta(days=1)
        by_riga: dict[str, list[float]] = {}
        for p in self.prese:
            by_riga.setdefault(p["riga"], []).append(p["ts"])
        for v in by_riga.values():
            v.sort()

        # gruppi che non si sovrappongono (es. antidolorifici), per persona tra tutte le terapie attive
        gruppi: dict[tuple, list[tuple[dict, dict]]] = {}
        for t in self.terapie.values():
            if not self.attiva(t, oggi):
                continue
            for r in t["righe"]:
                if r["gruppo"]:
                    gruppi.setdefault((t["persona"], r["gruppo"]), []).append((t, r))

        def lock(key):
            best = None
            for t, r in gruppi.get(key, []):
                st, prese = self.step(r), by_riga.get(r["id"])
                if st and prese:
                    until = prese[-1] + st
                    if not best or until > best["until"]:
                        best = {"riga": r["id"], "nome": r["nome"], "ts": prese[-1], "until": until}
            return best

        out: dict[str, dict] = {}
        for t in self.terapie.values():
            on = self.attiva(t, oggi)
            for r in t["righe"]:
                prese = by_riga.get(r["id"], [])
                n_oggi = sum(1 for x in prese if x >= mezzanotte.timestamp())
                last = prese[-1] if prese else None
                s = {"oggi": n_oggi, "ultima": last, "next": None, "earliest": None, "blocco": None, "attiva": on}
                out[r["id"]] = s
                if not on:
                    continue
                st = self.step(r)
                key = (t["persona"], r["gruppo"]) if r["gruppo"] else None
                lk = lock(key) if key else None

                # prossima dose
                nxt = None
                if r["modo"] == "orari":
                    slots = [datetime.combine(now.date(), datetime.strptime(o, "%H:%M").time(), now.tzinfo) for o in r["orari"]]
                    nxt = (slots[n_oggi] if n_oggi < len(slots) else slots[0] + timedelta(days=1)).timestamp()
                elif r["modo"] in ("volte", "ogni") and last and st:
                    nxt = last + st
                    if r["modo"] == "volte" and n_oggi >= r["volte"] and nxt < domani.timestamp():
                        nxt = (domani + timedelta(hours=8)).timestamp()
                if key and r["modo"] != "orari":
                    # nel gruppo il promemoria è uno solo: l'ultimo preso se ha l'avviso, altrimenti il primo con l'avviso
                    membri = gruppi[key]
                    pick = None
                    if lk:
                        lr = next(rr for _, rr in membri if rr["id"] == lk["riga"])
                        pick = lr["id"] if lr["avviso"] else next((rr["id"] for _, rr in membri if rr["avviso"]), None)
                    nxt = lk["until"] if lk and pick == r["id"] else None
                if t["inizio"] and nxt and nxt < datetime.fromisoformat(t["inizio"]).replace(tzinfo=now.tzinfo).timestamp():
                    nxt = None
                s["next"] = nxt

                # primo momento in cui la presa non è in anticipo
                ear = None
                if lk:
                    ear = lk["until"]
                    if lk["riga"] != r["id"] and lk["until"] > ts_now:
                        s["blocco"] = lk
                elif r["modo"] in ("ogni", "bisogno") and last and st:
                    ear = last + st
                if r["max_giorno"] and n_oggi >= r["max_giorno"]:
                    ear = max(ear or 0, domani.timestamp())
                    s["max"] = True
                s["earliest"] = ear
        return out

    def snapshot(self) -> dict:
        cut = time.time() - 60 * 86400
        return {
            "terapie": list(self.terapie.values()),
            "prese": [p for p in self.prese if p["ts"] >= cut],
            "stato": self.stato(),
        }

    # ---------- promemoria ----------
    @callback
    def async_start(self, entry) -> None:
        entry.async_on_unload(async_track_time_interval(self.hass, self._tick, timedelta(seconds=30)))
        entry.async_on_unload(self.hass.bus.async_listen("mobile_app_notification_action", self._on_action))
        entry.async_on_unload(self.hass.bus.async_listen("ios.action_fired", self._on_action))

    @callback
    def _tick(self, _now=None) -> None:
        now = time.time()
        stato = self.stato()
        # aggiorna le schede aperte quando cambia qualcosa col passare del tempo (es. a mezzanotte)
        sig = json.dumps(stato, sort_keys=True, default=str)
        if sig != self._last_push:
            self._last_push = sig
            async_dispatcher_send(self.hass, SIGNAL_TERAPIE)
        oggi = dt_util.now().date().isoformat()
        for t in self.terapie.values():
            if not t["notify"] or not self.attiva(t, oggi):
                continue
            for r in t["righe"]:
                s = stato.get(r["id"]) or {}
                due = s.get("next")
                if not r["avviso"] or not due or due > now or due < now - 12 * H:
                    continue
                key = f"{r['id']}:{int(due)}"
                if key in self._notified and not (key in self._snooze and self._snooze[key] <= now):
                    continue
                self._snooze.pop(key, None)
                self._notified[key] = now
                self.hass.async_create_task(self._notify(t, r, key))
        cut = now - 2 * 86400
        self._notified = {k: v for k, v in self._notified.items() if v > cut}

    async def _notify(self, t: dict, r: dict, key: str) -> None:
        svc = t["notify"]
        if not self.hass.services.has_service("notify", svc):
            _LOGGER.warning("Servizio notify.%s non trovato per la terapia %s", svc, t["nome"])
            return
        msg = " · ".join(x for x in (r["dose"], r["nota"], t["nome"]) if x)
        await self.hass.services.async_call(
            "notify", svc,
            {
                "title": f"È ora: {r['nome']}",
                "message": msg or "È ora della prossima dose",
                "data": {
                    "tag": f"farmaci-{r['id']}",
                    "group": "farmaci",
                    "actions": [
                        {"action": f"{ACT_PRESA}|{t['id']}|{r['id']}|{key}", "title": "Presa"},
                        {"action": f"{ACT_DOPO}|{t['id']}|{r['id']}|{key}", "title": f"Tra {SNOOZE_MIN} minuti"},
                    ],
                    "push": {"interruption-level": "time-sensitive"},
                    "ttl": 0,
                    "priority": "high",
                },
            },
            blocking=False,
        )

    def _clear_notification(self, t: dict, r: dict) -> None:
        if t["notify"] and self.hass.services.has_service("notify", t["notify"]):
            self.hass.async_create_task(
                self.hass.services.async_call(
                    "notify", t["notify"], {"message": "clear_notification", "data": {"tag": f"farmaci-{r['id']}"}}, blocking=False
                )
            )

    @callback
    def _on_action(self, event: Event) -> None:
        action = str(event.data.get("action") or event.data.get("actionName") or "")
        if not action.startswith(("FARMACI_PRESA|", "FARMACI_DOPO|")):
            return
        kind, tid, rid, key = (action.split("|") + ["", "", ""])[:4]
        if tid not in self.terapie:
            return
        if kind == ACT_PRESA:
            try:
                self.presa(tid, rid)
            except StopIteration:
                return
        else:
            self._snooze[key] = time.time() + SNOOZE_MIN * 60
