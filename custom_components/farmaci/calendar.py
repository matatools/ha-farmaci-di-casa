"""Calendario delle scadenze: un evento di un giorno per ogni farmaco, l'ultimo giorno del mese di scadenza."""

from __future__ import annotations

from datetime import date, datetime, timedelta

from homeassistant.components.calendar import CalendarEntity, CalendarEvent
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import DOMAIN, SIGNAL_UPDATED
from .helpers import finished, item_expiry, label, leaflet_url, opened_expiry


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, add: AddEntitiesCallback) -> None:
    add([FarmaciCalendar(entry.runtime_data, entry)])


class FarmaciCalendar(CalendarEntity):
    _attr_has_entity_name = True
    _attr_name = "Scadenze"
    _attr_icon = "mdi:pill"
    _attr_should_poll = False

    def __init__(self, data, entry: ConfigEntry) -> None:
        self._data = data
        self._attr_unique_id = f"{entry.entry_id}_calendario"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name="Farmaci di casa e terapie",
            entry_type=DeviceEntryType.SERVICE,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_UPDATED, self.async_write_ha_state))

    def _events(self) -> list[CalendarEvent]:
        out = []
        for item in self._data.items.values():
            d = item_expiry(item)
            if not d or finished(item):
                continue
            aperto = opened_expiry(item) == d
            desc = "\n".join(
                x for x in (item.get("uso"), item.get("pa"), item.get("note"), leaflet_url(item) and f"Foglietto illustrativo: {leaflet_url(item)}") if x
            )
            out.append(
                CalendarEvent(
                    start=d,
                    end=d + timedelta(days=1),
                    summary=f"{'Da buttare (aperto)' if aperto else 'Scade'}: {label(item)}",
                    description=desc or None,
                    uid=item["id"],
                )
            )
        return sorted(out, key=lambda e: e.start)

    @property
    def event(self) -> CalendarEvent | None:
        today = dt_util.now().date()
        return next((e for e in self._events() if e.start >= today), None)

    async def async_get_events(self, hass: HomeAssistant, start_date: datetime, end_date: datetime) -> list[CalendarEvent]:
        s, e = start_date.date(), end_date.date()
        return [ev for ev in self._events() if ev.end > s and ev.start <= e]
