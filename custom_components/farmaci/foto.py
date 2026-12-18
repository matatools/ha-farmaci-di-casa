"""Foto delle confezioni (una per farmaco, chiave = id del farmaco): file jpg in .storage/farmaci_foto/."""

from __future__ import annotations

import base64
import os
import re

from homeassistant.core import HomeAssistant

CHIAVE = re.compile(r"^[a-z0-9_-]{1,64}$")
MAX = 1_500_000  # byte, dopo il ridimensionamento fatto dalla scheda


class Foto:
    def __init__(self, hass: HomeAssistant) -> None:
        self.dir = hass.config.path(".storage", "farmaci_foto")
        self.hass = hass

    def _path(self, chiave: str) -> str:
        if not CHIAVE.match(chiave):
            raise ValueError("chiave non valida")
        return os.path.join(self.dir, chiave + ".jpg")

    def _elenco(self) -> dict[str, int]:
        if not os.path.isdir(self.dir):
            return {}
        return {f[:-4]: int(os.path.getmtime(os.path.join(self.dir, f))) for f in os.listdir(self.dir) if f.endswith(".jpg")}

    async def elenco(self) -> dict[str, int]:
        return await self.hass.async_add_executor_job(self._elenco)

    async def leggi(self, chiave: str) -> str | None:
        p = self._path(chiave)

        def _r():
            if not os.path.isfile(p):
                return None
            with open(p, "rb") as f:
                return "data:image/jpeg;base64," + base64.b64encode(f.read()).decode()

        return await self.hass.async_add_executor_job(_r)

    async def salva(self, chiave: str, data_url: str) -> None:
        p = self._path(chiave)
        b64 = data_url.split(",", 1)[-1]
        raw = base64.b64decode(b64, validate=True)
        if len(raw) > MAX or raw[:3] != b"\xff\xd8\xff":
            raise ValueError("foto non valida")

        def _w():
            os.makedirs(self.dir, exist_ok=True)
            tmp = p + ".tmp"
            with open(tmp, "wb") as f:
                f.write(raw)
            os.replace(tmp, p)

        await self.hass.async_add_executor_job(_w)

    async def togli(self, chiave: str) -> None:
        p = self._path(chiave)
        await self.hass.async_add_executor_job(lambda: os.path.isfile(p) and os.remove(p))
