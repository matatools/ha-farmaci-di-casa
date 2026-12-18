"""Comandi websocket usati dal pannello."""

from __future__ import annotations

import binascii

from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DOMAIN, SIGNAL_TERAPIE, SIGNAL_UPDATED
from homeassistant.util import dt as dt_util

from .expiry import ai_entity, async_ask, async_parse_plan, async_read_expiry, async_read_pack, async_suggest_use

ITEM = vol.Schema(
    {
        vol.Optional("nome"): str,
        vol.Optional("conf"): str,
        vol.Optional("pa"): str,
        vol.Optional("aic"): str,
        vol.Optional("ditta"): str,
        vol.Optional("uso"): str,
        vol.Optional("scad"): vol.Match(r"^(\d{4}-\d{2})?$"),
        vol.Optional("qta"): vol.Coerce(int),
        vol.Optional("dove"): str,
        vol.Optional("note"): str,
        vol.Optional("aperto"): vol.Match(r"^(\d{4}-\d{2}-\d{2})?$"),
        vol.Optional("dopo"): vol.Any(None, vol.All(vol.Coerce(int), vol.Range(min=0, max=3650))),
        vol.Optional("pezzi"): vol.Any(None, vol.All(vol.Coerce(float), vol.Range(min=0))),
        vol.Optional("unita"): str,
        vol.Optional("rimasti"): vol.Any(None, vol.All(vol.Coerce(float), vol.Range(min=0))),
        vol.Optional("dose"): vol.Any(None, vol.All(vol.Coerce(float), vol.Range(min=0))),
    }
)


def _data(hass: HomeAssistant):
    return hass.data.get(DOMAIN)


def _not_ready(connection, msg) -> None:
    connection.send_error(msg["id"], "not_ready", "Integrazione Farmaci non configurata")


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    for cmd in (
        ws_subscribe, ws_add, ws_update, ws_delete, ws_lookup, ws_search,
        ws_confezioni, ws_status, ws_refresh, ws_read_expiry, ws_read_pack, ws_suggest_use, ws_ask, ws_take,
        ws_ter_subscribe, ws_ter_save, ws_ter_delete, ws_ter_presa, ws_ter_presa_update, ws_ter_presa_delete, ws_ter_import,
        ws_foto_get, ws_foto_save,
    ):
        websocket_api.async_register_command(hass, cmd)


@websocket_api.websocket_command({vol.Required("type"): "farmaci/subscribe"})
@callback
def ws_subscribe(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)

    @callback
    def send() -> None:
        d = _data(hass)
        items = list(d.items.values()) if d else []
        connection.send_message(websocket_api.event_message(msg["id"], {"items": items}))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_UPDATED, send)
    connection.send_result(msg["id"])
    send()


@websocket_api.websocket_command({vol.Required("type"): "farmaci/add", vol.Required("item"): ITEM})
@callback
def ws_add(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], data.add(msg["item"]))


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/update", vol.Required("item_id"): str, vol.Required("item"): ITEM}
)
@callback
def ws_update(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    if msg["item_id"] not in data.items:
        connection.send_error(msg["id"], "not_found", "Farmaco non trovato")
        return
    connection.send_result(msg["id"], data.update(msg["item_id"], msg["item"]))


@websocket_api.websocket_command({vol.Required("type"): "farmaci/delete", vol.Required("item_id"): str})
@callback
def ws_delete(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    data.delete(msg["item_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/lookup", vol.Required("candidates"): [str]}
)
@websocket_api.async_response
async def ws_lookup(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await data.aifa.async_lookup(msg["candidates"][:40]))


@websocket_api.websocket_command({vol.Required("type"): "farmaci/search", vol.Required("q"): str})
@websocket_api.async_response
async def ws_search(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await data.aifa.async_search(msg["q"]))


@websocket_api.websocket_command({vol.Required("type"): "farmaci/confezioni", vol.Required("cod"): str})
@websocket_api.async_response
async def ws_confezioni(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await data.aifa.async_confezioni(msg["cod"]))


@websocket_api.websocket_command({vol.Required("type"): "farmaci/status"})
@websocket_api.async_response
async def ws_status(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    status = await data.aifa.async_status()
    status["ai_entity"] = ai_entity(hass)
    connection.send_result(msg["id"], status)


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/read_expiry", vol.Required("image"): vol.All(str, vol.Length(max=8_000_000))}
)
@websocket_api.async_response
async def ws_read_expiry(hass, connection, msg) -> None:
    if _data(hass) is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await async_read_expiry(hass, msg["image"]))


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/read_pack", vol.Required("image"): vol.All(str, vol.Length(max=8_000_000))}
)
@websocket_api.async_response
async def ws_read_pack(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await async_read_pack(hass, data.aifa, msg["image"]))


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/ask", vol.Required("domanda"): vol.All(str, vol.Length(min=2, max=1000))}
)
@websocket_api.async_response
async def ws_ask(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    today = dt_util.now().date().isoformat()
    connection.send_result(msg["id"], await async_ask(hass, list(data.items.values()), msg["domanda"].strip(), today))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "farmaci/take",
        vol.Required("item_id"): str,
        vol.Optional("dose"): vol.All(vol.Coerce(float), vol.Range(min=0.01, max=10000)),
    }
)
@callback
def ws_take(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    if msg["item_id"] not in data.items:
        connection.send_error(msg["id"], "not_found", "Farmaco non trovato")
        return
    try:
        item = data.take(msg["item_id"], msg.get("dose"), dt_util.now().date().isoformat())
    except ValueError as err:
        connection.send_error(msg["id"], str(err), "Indica quanti pezzi ha una confezione" if str(err) == "pezzi" else "Confezioni finite")
        return
    connection.send_result(msg["id"], item)


@websocket_api.websocket_command({vol.Required("type"): "farmaci/refresh_aifa"})
@websocket_api.require_admin
@callback
def ws_refresh(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    hass.async_create_background_task(data.aifa.async_update(force=True), "farmaci_aifa_refresh")
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "farmaci/suggest_use",
        vol.Required("nome"): vol.All(str, vol.Length(min=1, max=200)),
        vol.Optional("conf", default=""): vol.All(str, vol.Length(max=300)),
        vol.Optional("pa", default=""): vol.All(str, vol.Length(max=300)),
    }
)
@websocket_api.async_response
async def ws_suggest_use(hass, connection, msg) -> None:
    if _data(hass) is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await async_suggest_use(hass, msg["nome"], msg["conf"], msg["pa"]))


# ---------- piano terapeutico ----------
def _ter(hass):
    d = _data(hass)
    return getattr(d, "terapie", None) if d else None


@websocket_api.websocket_command({vol.Required("type"): "farmaci/terapie/subscribe"})
@callback
def ws_ter_subscribe(hass, connection, msg) -> None:
    ter = _ter(hass)
    if ter is None:
        return _not_ready(connection, msg)

    @callback
    def send() -> None:
        t = _ter(hass)
        if t:
            connection.send_message(websocket_api.event_message(msg["id"], t.snapshot()))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_TERAPIE, send)
    connection.send_result(msg["id"])
    send()


@websocket_api.websocket_command({vol.Required("type"): "farmaci/terapie/save", vol.Required("terapia"): dict})
@callback
def ws_ter_save(hass, connection, msg) -> None:
    ter = _ter(hass)
    if ter is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], ter.save(msg["terapia"]))


@websocket_api.websocket_command({vol.Required("type"): "farmaci/terapie/delete", vol.Required("terapia_id"): str})
@callback
def ws_ter_delete(hass, connection, msg) -> None:
    ter = _ter(hass)
    if ter is None:
        return _not_ready(connection, msg)
    ter.delete(msg["terapia_id"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "farmaci/terapie/presa",
        vol.Required("terapia_id"): str,
        vol.Required("riga_id"): str,
        vol.Optional("ts"): vol.Coerce(float),
        vol.Optional("dose"): vol.All(str, vol.Length(max=60)),
    }
)
@callback
def ws_ter_presa(hass, connection, msg) -> None:
    ter = _ter(hass)
    if ter is None:
        return _not_ready(connection, msg)
    try:
        connection.send_result(msg["id"], ter.presa(msg["terapia_id"], msg["riga_id"], msg.get("ts"), msg.get("dose")))
    except (KeyError, StopIteration):
        connection.send_error(msg["id"], "not_found", "Terapia non trovata")


@websocket_api.websocket_command(
    {
        vol.Required("type"): "farmaci/terapie/presa_update",
        vol.Required("presa_id"): str,
        vol.Optional("ts"): vol.Coerce(float),
        vol.Optional("dose"): vol.All(str, vol.Length(max=60)),
    }
)
@callback
def ws_ter_presa_update(hass, connection, msg) -> None:
    ter = _ter(hass)
    if ter is None:
        return _not_ready(connection, msg)
    try:
        connection.send_result(msg["id"], ter.presa_update(msg["presa_id"], msg.get("ts"), msg.get("dose")))
    except StopIteration:
        connection.send_error(msg["id"], "not_found", "Presa non trovata")


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/terapie/presa_delete", vol.Required("presa_id"): str, vol.Optional("undo", default=False): bool}
)
@callback
def ws_ter_presa_delete(hass, connection, msg) -> None:
    ter = _ter(hass)
    if ter is None:
        return _not_ready(connection, msg)
    ter.presa_delete(msg["presa_id"], msg["undo"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "farmaci/terapie/import", vol.Required("testo"): vol.All(str, vol.Length(min=5, max=6000))}
)
@websocket_api.async_response
async def ws_ter_import(hass, connection, msg) -> None:
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    connection.send_result(msg["id"], await async_parse_plan(hass, msg["testo"], list(data.items.values())))


@websocket_api.websocket_command({vol.Required("type"): "farmaci/foto_get", vol.Required("item_id"): str})
@websocket_api.async_response
async def ws_foto_get(hass, connection, msg) -> None:
    """Foto della confezione di un farmaco (data URL jpeg), oppure null."""
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    try:
        connection.send_result(msg["id"], {"data": await data.foto.leggi(msg["item_id"])})
    except ValueError as err:
        connection.send_error(msg["id"], "invalid", str(err))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "farmaci/foto_save",
        vol.Required("item_id"): str,
        vol.Optional("data"): vol.All(str, vol.Length(max=3_000_000)),
    }
)
@websocket_api.async_response
async def ws_foto_save(hass, connection, msg) -> None:
    """Salva la foto della confezione; senza "data" la toglie."""
    data = _data(hass)
    if data is None:
        return _not_ready(connection, msg)
    try:
        if msg.get("data"):
            await data.foto.salva(msg["item_id"], msg["data"])
        else:
            await data.foto.togli(msg["item_id"])
    except (ValueError, binascii.Error) as err:
        connection.send_error(msg["id"], "invalid", str(err))
        return
    connection.send_result(msg["id"], {"ok": True})
