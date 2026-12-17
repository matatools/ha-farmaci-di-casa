"""Sorgente multimediale interna: serve solo a passare all'AI Task la foto della scadenza."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components.media_source import (
    BrowseMediaSource,
    MediaSource,
    MediaSourceItem,
    PlayMedia,
    Unresolvable,
)
from homeassistant.core import HomeAssistant

from .const import DOMAIN

TMP_DIR = "farmaci_tmp"


def tmp_dir(hass: HomeAssistant) -> Path:
    return Path(hass.config.path(".storage", TMP_DIR))


async def async_get_media_source(hass: HomeAssistant) -> MediaSource:
    return FarmaciPhotos(hass)


class FarmaciPhotos(MediaSource):
    name = "Farmaci di casa e terapie"

    def __init__(self, hass: HomeAssistant) -> None:
        super().__init__(DOMAIN)
        self.hass = hass

    async def async_resolve_media(self, item: MediaSourceItem) -> PlayMedia:
        name = item.identifier or ""
        if not name.endswith(".jpg") or "/" in name or ".." in name:
            raise Unresolvable("Foto non valida")
        path = tmp_dir(self.hass) / name
        if not await self.hass.async_add_executor_job(path.exists):
            raise Unresolvable("Foto non trovata")
        return PlayMedia(url="", mime_type="image/jpeg", path=path)

    async def async_browse_media(self, item: MediaSourceItem) -> BrowseMediaSource:
        return BrowseMediaSource(
            domain=DOMAIN,
            identifier=None,
            media_class="directory",
            media_content_type="",
            title=self.name,
            can_play=False,
            can_expand=True,
            children=[],
        )
