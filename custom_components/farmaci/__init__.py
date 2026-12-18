"""Farmaci di casa e terapie: farmaci in casa con scadenze e piani terapeutici, per Home Assistant."""

from __future__ import annotations

from datetime import timedelta
import os
import time
import uuid

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.storage import Store

from .aifa import AifaDb
from .leaflet_view import LeafletView
from .const import DOMAIN, PANEL_URL, SIGNAL_UPDATED, STATIC_URL, STORAGE_KEY, STORAGE_VERSION
from .terapia import Terapie
from .foto import Foto
from .websocket_api import async_register_commands

PLATFORMS = [Platform.SENSOR, Platform.CALENDAR]
FIELDS = ("nome", "conf", "pa", "aic", "ditta", "scad", "qta", "uso", "dove", "note", "aperto", "dopo", "pezzi", "unita", "rimasti", "dose")
NUMS = ("pezzi", "rimasti", "dose")


class FarmaciData:
    """La lista dei farmaci, salvata in .storage/farmaci.items."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self.items: dict[str, dict] = {}
        self.aifa = AifaDb(hass)

    async def async_load(self) -> None:
        data = await self.store.async_load() or {}
        self.items = {i["id"]: i for i in data.get("items", [])}

    @staticmethod
    def clean(raw: dict) -> dict:
        out = {k: raw[k] for k in FIELDS if k in raw}
        for k in ("nome", "conf", "pa", "aic", "ditta", "scad", "uso", "dove", "note", "aperto", "unita"):
            if k in out:
                out[k] = str(out[k] or "").strip()[:300]
        if "qta" in out:
            try:
                out["qta"] = max(0, int(out["qta"]))
            except (TypeError, ValueError):
                out["qta"] = 1
        if "dopo" in out:
            try:
                out["dopo"] = max(0, int(out["dopo"] or 0))
            except (TypeError, ValueError):
                out["dopo"] = 0
        for k in NUMS:
            if k in out:
                try:
                    v = None if out[k] in (None, "") else round(max(0.0, float(out[k])), 2)
                    out[k] = int(v) if v is not None and v == int(v) else v
                except (TypeError, ValueError):
                    out[k] = None
        return out

    @callback
    def _changed(self) -> None:
        self.store.async_delay_save(lambda: {"items": list(self.items.values())}, 1)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    @callback
    def add(self, raw: dict) -> dict:
        item = {"nome": "", "conf": "", "pa": "", "aic": "", "ditta": "", "scad": "", "qta": 1, "uso": "", "note": ""}
        item.update(self.clean(raw))
        item["id"] = uuid.uuid4().hex
        item["t"] = time.time()
        self.items[item["id"]] = item
        self._changed()
        return item

    @callback
    def take(self, item_id: str, dose: float | None, today: str) -> dict:
        """Segna una dose presa: scala i pezzi rimasti, apre una nuova confezione quando serve."""
        item = self.items[item_id]
        pezzi = item.get("pezzi")
        if not pezzi:
            raise ValueError("pezzi")
        rimasti = item.get("rimasti")
        if rimasti is None:
            rimasti = (item.get("qta") or 1) * pezzi
        if rimasti <= 0:
            raise ValueError("finito")
        dose = dose or item.get("dose") or 1
        # all'inizio di una confezione nuova (o se non è segnata) la data di apertura diventa oggi
        if not item.get("aperto") or abs(rimasti / pezzi - round(rimasti / pezzi)) < 1e-9:
            item["aperto"] = today
        rimasti = max(0, round(rimasti - dose, 2))
        item["rimasti"] = int(rimasti) if rimasti == int(rimasti) else rimasti
        item["qta"] = int(-(-rimasti // pezzi)) if rimasti > 0 else 0
        # confezione aperta finita: la prossima dose aprirà la successiva
        if rimasti > 0 and abs(rimasti / pezzi - round(rimasti / pezzi)) < 1e-9:
            item["aperto"] = ""
        self._changed()
        return item

    @callback
    def update(self, item_id: str, raw: dict) -> dict:
        item = self.items[item_id]
        item.update(self.clean(raw))
        self._changed()
        return item

    async def async_backfill_ditta(self) -> None:
        """Completa il codice ditta (serve al link del foglietto) per i farmaci salvati prima."""
        changed = False
        for item in list(self.items.values()):
            if item.get("aic") and not item.get("ditta"):
                row = await self.aifa.async_lookup([item["aic"]])
                if row and row.get("ditta"):
                    item["ditta"] = row["ditta"]
                    changed = True
        if changed:
            self._changed()

    @callback
    def delete(self, item_id: str) -> None:
        self.items.pop(item_id, None)
        self._changed()


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    async_register_commands(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    data = FarmaciData(hass)
    await data.async_load()
    data.foto = Foto(hass)
    hass.data[DOMAIN] = data
    entry.runtime_data = data
    data.terapie = Terapie(hass, data)
    await data.terapie.async_load()
    data.terapie.async_start(entry)

    if not hass.data.get(f"{DOMAIN}_static"):
        await hass.http.async_register_static_paths(
            [StaticPathConfig(STATIC_URL, os.path.join(os.path.dirname(__file__), "frontend"), False)]
        )
        hass.http.register_view(LeafletView())
        hass.data[f"{DOMAIN}_static"] = True

    # La scheda "custom:farmaci-card" viene caricata in tutte le dashboard, senza risorse da aggiungere a mano.
    for name in ("farmaci-card.js", "farmaci-terapia-card.js"):
        js = os.path.join(os.path.dirname(__file__), "frontend", name)
        ver = int(await hass.async_add_executor_job(os.path.getmtime, js))
        url = f"{STATIC_URL}/{name}?v={ver}"
        frontend.add_extra_js_url(hass, url)
        entry.async_on_unload(lambda u=url: frontend.remove_extra_js_url(hass, u))
    # versioni precedenti: pannello nella barra laterale
    frontend.async_remove_panel(hass, PANEL_URL, warn_if_unknown=False)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    # Elenco AIFA: in background all'avvio se manca o è vecchio, poi controllo giornaliero.
    async def _aifa_then_backfill() -> None:
        await data.aifa.async_update()
        await data.async_backfill_ditta()

    entry.async_create_background_task(hass, _aifa_then_backfill(), "farmaci_aifa_update")
    entry.async_on_unload(
        async_track_time_interval(
            hass,
            lambda _now: hass.async_create_background_task(data.aifa.async_update(), "farmaci_aifa_update"),
            timedelta(days=1),
        )
    )
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        hass.data.pop(DOMAIN, None)
    return ok
