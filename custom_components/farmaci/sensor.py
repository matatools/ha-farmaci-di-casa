"""Sensori: totale, scaduti, in scadenza, prossima scadenza."""

from __future__ import annotations

from datetime import date, timedelta

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_time_change
from homeassistant.util import dt as dt_util

from .const import DOMAIN, SIGNAL_UPDATED, SOON_DAYS
from .helpers import finished, item_expiry, summary


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, add: AddEntitiesCallback) -> None:
    data = entry.runtime_data
    add(
        [
            FarmaciSensor(data, entry, "totale", "Confezioni", "mdi:pill"),
            FarmaciSensor(data, entry, "scaduti", "Scaduti", "mdi:alert-circle"),
            FarmaciSensor(data, entry, "in_scadenza", "In scadenza", "mdi:clock-alert"),
            FarmaciSensor(data, entry, "prossima_scadenza", "Prossima scadenza", "mdi:calendar-clock"),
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
            name="Farmaci di casa",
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
