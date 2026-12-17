"""Foglietto illustrativo AIFA servito da Home Assistant, per aprirlo nel browser invece di scaricarlo.

Il sito AIFA invia il PDF come allegato ("attachment"), quindi il browser lo scarica. Questa vista lo
scarica da AIFA e lo rimanda come PDF da visualizzare ("inline"). Richiede l'accesso a Home Assistant:
la scheda usa un indirizzo firmato a tempo (auth/sign_path).
"""

from __future__ import annotations

import asyncio
import logging
from collections import OrderedDict

from aiohttp import ClientError, ClientTimeout, web

from homeassistant.components.http import HomeAssistantView
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import LEAFLET_URL

_LOGGER = logging.getLogger(__name__)
_CACHE: OrderedDict[tuple[str, str, str], bytes] = OrderedDict()
_CACHE_MAX = 8


class LeafletView(HomeAssistantView):
    url = "/api/farmaci/foglietto/{ditta:[0-9]{1,8}}/{aic6:[0-9]{6}}"
    name = "api:farmaci:foglietto"
    requires_auth = True

    async def get(self, request: web.Request, ditta: str, aic6: str) -> web.Response:
        hass = request.app["hass"]
        tipo = "RCP" if request.query.get("ts") == "RCP" else "FI"
        key = (ditta, aic6, tipo)
        body = _CACHE.get(key)
        if body is None:
            url = LEAFLET_URL.format(ditta=ditta, aic6=aic6).replace("ts=FI", f"ts={tipo}")
            try:
                async with async_get_clientsession(hass).get(url, timeout=ClientTimeout(total=40)) as resp:
                    if resp.status != 200:
                        return web.Response(status=502, text=f"AIFA ha risposto {resp.status}: foglietto non disponibile.")
                    body = await resp.read()
            except (ClientError, asyncio.TimeoutError) as err:
                _LOGGER.warning("Foglietto AIFA non scaricato: %s", err)
                return web.Response(status=504, text="Il sito AIFA non risponde. Riprova più tardi.")
            if not body.startswith(b"%PDF"):
                return web.Response(status=502, text="AIFA non ha restituito un PDF per questo farmaco.")
            _CACHE[key] = body
            while len(_CACHE) > _CACHE_MAX:
                _CACHE.popitem(last=False)
        else:
            _CACHE.move_to_end(key)
        return web.Response(
            body=body,
            content_type="application/pdf",
            headers={
                "Content-Disposition": f'inline; filename="foglietto_{ditta}_{aic6}.pdf"',
                "Cache-Control": "private, max-age=86400",
            },
        )
