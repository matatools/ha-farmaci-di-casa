"""Sensori: totale, scaduti, in scadenza, prossima scadenza."""

from __future__ import annotations

from datetime import date, datetime, timedelta

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_time_change, async_track_time_interval
from homeassistant.util import dt as dt_util

from .const import DOMAIN, SIGNAL_TERAPIE, SIGNAL_UPDATED, SOON_DAYS
from .helpers import finished, item_expiry, summary


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, add: AddEntitiesCallback) -> None:
    data = entry.runtime_data
    add(
        [
            FarmaciSensor(data, entry, "totale", "Confezioni", "mdi:pill"),
            FarmaciSensor(data, entry, "scaduti", "Scaduti", "mdi:alert-circle"),
            FarmaciSensor(data, entry, "in_scadenza", "In scadenza", "mdi:clock-alert"),
            FarmaciSensor(data, entry, "prossima_scadenza", "Prossima scadenza", "mdi:calendar-clock"),
            DoseSensor(data, entry),
        ]
    )


def classify(items: list[dict], today: date) -> dict:
    dated = sorted(
        ((item_expiry(i), i) for i in items if item_expiry(i) and not finished(i)),
        key=lambda x: x[0],
    )
    soon_limit = today + timedelta(days=SOON_DAYS)
    return {
        "scaduti": [i for d, i in dated if d < today],
        "in_scadenza": [i for d, i in dated if today <= d <= soon_limit],
        "futuri": [(d, i) for d, i in dated if d >= today],
    }


class FarmaciSensor(SensorEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, data, entry: ConfigEntry, kind: str, name: str, icon: str) -> None:
        self._data = data
        self._kind = kind
        self._attr_name = name
        self._attr_icon = icon
        self._attr_unique_id = f"{entry.entry_id}_{kind}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name="Farmaci di casa e terapie",
            entry_type=DeviceEntryType.SERVICE,
        )
        if kind == "prossima_scadenza":
            self._attr_device_class = SensorDeviceClass.DATE
        else:
            self._attr_native_unit_of_measurement = "confezioni"
        self._compute()

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_UPDATED, self._refresh))
        # a mezzanotte un farmaco può passare a "scaduto"
        self.async_on_remove(async_track_time_change(self.hass, self._midnight, hour=0, minute=0, second=10))

    @callback
    def _midnight(self, _now) -> None:
        self._refresh()

    @callback
    def _refresh(self) -> None:
        self._compute()
        self.async_write_ha_state()

    def _compute(self) -> None:
        items = list(self._data.items.values())
        c = classify(items, dt_util.now().date())
        if self._kind == "totale":
            self._attr_native_value = len(items)
            self._attr_extra_state_attributes = {}
        elif self._kind in ("scaduti", "in_scadenza"):
            lst = c[self._kind]
            self._attr_native_value = len(lst)
            self._attr_extra_state_attributes = {
                "farmaci": [summary(i) for i in lst],
                "elenco": ", ".join(i.get("nome", "") for i in lst),
            }
        else:
            nxt = c["futuri"][0] if c["futuri"] else None
            self._attr_native_value = nxt[0] if nxt else None
            self._attr_extra_state_attributes = summary(nxt[1]) if nxt else {}


class DoseSensor(SensorEntity):
    """Prossima dose delle terapie in corso; negli attributi le dosi già da prendere."""

    _attr_has_entity_name = True
    _attr_should_poll = False
    _attr_name = "Prossima dose"
    _attr_icon = "mdi:pill-multiple"
    _attr_device_class = SensorDeviceClass.TIMESTAMP

    def __init__(self, data, entry: ConfigEntry) -> None:
        self._data = data
        self._attr_unique_id = f"{entry.entry_id}_prossima_dose"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name="Farmaci di casa e terapie", entry_type=DeviceEntryType.SERVICE)
        self._sig = None
        self._compute()

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_TERAPIE, self._refresh))
        # una dose passa a "da prendere" col passare del tempo
        self.async_on_remove(async_track_time_interval(self.hass, self._tick, timedelta(seconds=30)))
        self._refresh()

    @callback
    def _tick(self, _now) -> None:
        self._refresh()

    @callback
    def _refresh(self) -> None:
        if self._compute():
            self.async_write_ha_state()

    def _compute(self) -> bool:
        ter = getattr(self._data, "terapie", None)
        now = dt_util.now()
        oggi = now.date().isoformat()
        prossime, adesso = [], []
        basse = []
        n_ter = 0
        if ter is not None:
            stato = ter.stato(now)
            for t in ter.terapie.values():
                if not ter.attiva(t, oggi):
                    continue
                n_ter += 1
                st_p = self.hass.states.get(t["persona"]) if self.hass and t["persona"] else None
                persona = st_p.name if st_p else t["persona"].removeprefix("person.").capitalize()
                for r in t["righe"]:
                    sc = (stato.get(r["id"]) or {}).get("scorta") or {}
                    if sc.get("basso"):
                        basse.append(f"{r['nome']} ({persona})")
                    # stessa regola della plancia: tutti i farmaci a orario (non quelli al bisogno);
                    # una dose che cade di notte ma si può prendere prima di dormire conta da quell'ora
                    s = stato.get(r["id"]) or {}
                    nxt = s.get("next")
                    if r["modo"] == "bisogno" or not nxt:
                        continue
                    pd = bool(s.get("prima_di_dormire") and s.get("promemoria"))
                    if pd:
                        nxt = min(nxt, s["promemoria"])
                    row = {"farmaco": r["nome"], "dose": r["dose"], "terapia": t["nome"], "persona": persona,
                           "ora": dt_util.as_local(datetime.fromtimestamp(nxt, dt_util.UTC)).strftime("%H:%M"),
                           "prima_di_dormire": pd, "notte": bool(s.get("notte")) and not pd, "ts": nxt}
                    (adesso if nxt <= now.timestamp() else prossime).append(row)
        prossime.sort(key=lambda x: x["ts"])
        adesso.sort(key=lambda x: x["ts"])
        first = prossime[0] if prossime else None
        value = datetime.fromtimestamp(first["ts"], dt_util.UTC) if first else None
        attrs = {
            "farmaco": first["farmaco"] if first else None,
            "dose": first["dose"] if first else None,
            "terapia": first["terapia"] if first else None,
            "persona": first["persona"] if first else None,
            "ora": first["ora"] if first else None,
            "prima_di_dormire": first["prima_di_dormire"] if first else None,
            "da_prendere": [f"{x['farmaco']} ({x['persona']})" for x in adesso],
            "in_ritardo": len(adesso),
            "terapie_in_corso": n_ter,
            "scorte_basse": basse,
            "prossime": [{k: v for k, v in x.items() if k != "ts"} for x in prossime[:8]],
        }
        sig = (value, repr(attrs))
        changed = sig != self._sig
        self._sig = sig
        self._attr_native_value = value
        self._attr_extra_state_attributes = attrs
        return changed
