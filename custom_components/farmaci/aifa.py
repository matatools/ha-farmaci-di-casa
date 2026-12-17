"""Elenco AIFA delle confezioni autorizzate, scaricato e tenuto in un file SQLite locale."""

from __future__ import annotations

import csv
import logging
import os
import sqlite3
import time

import aiohttp
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import AIFA_DB_FILE, AIFA_DB_OLD, AIFA_MAX_AGE_DAYS, AIFA_URL

_LOGGER = logging.getLogger(__name__)


class AifaDb:
    """Ricerca per codice AIC e per nome sull'elenco AIFA."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.path = hass.config.path(".storage", AIFA_DB_FILE)
        self.updating = False
        self.error: str | None = None

    # ---------- stato ----------
    def _age_days(self) -> float | None:
        try:
            return (time.time() - os.path.getmtime(self.path)) / 86400
        except OSError:
            return None

    def _count(self) -> int:
        try:
            with sqlite3.connect(f"file:{self.path}?mode=ro", uri=True) as con:
                return con.execute("SELECT COUNT(*) FROM conf").fetchone()[0]
        except sqlite3.Error:
            return 0

    async def async_status(self) -> dict:
        count = await self.hass.async_add_executor_job(self._count)
        age = self._age_days()
        return {
            "count": count,
            "updated": None if age is None else time.time() - age * 86400,
            "updating": self.updating,
            "error": self.error,
        }

    def needs_update(self) -> bool:
        age = self._age_days()
        return age is None or age > AIFA_MAX_AGE_DAYS

    # ---------- aggiornamento ----------
    async def async_update(self, force: bool = False) -> None:
        if self.updating or (not force and not self.needs_update()):
            return
        self.updating = True
        self.error = None
        try:
            session = async_get_clientsession(self.hass)
            csv_path = self.path + ".csv"
            async with session.get(AIFA_URL, timeout=aiohttp.ClientTimeout(total=600)) as resp:
                resp.raise_for_status()
                fh = await self.hass.async_add_executor_job(open, csv_path, "wb")
                try:
                    async for chunk in resp.content.iter_chunked(1 << 20):
                        await self.hass.async_add_executor_job(fh.write, chunk)
                finally:
                    await self.hass.async_add_executor_job(fh.close)
            try:
                await self.hass.async_add_executor_job(self._build, csv_path)
            finally:
                await self.hass.async_add_executor_job(os.remove, csv_path)
            _LOGGER.info("Elenco AIFA aggiornato")
        except Exception as err:  # noqa: BLE001 - la ragione va mostrata nel pannello
            self.error = str(err) or type(err).__name__
            _LOGGER.warning("Aggiornamento elenco AIFA non riuscito: %s", self.error)
        finally:
            self.updating = False

    def _build(self, csv_path: str) -> None:
        tmp = self.path + ".tmp"
        if os.path.exists(tmp):
            os.remove(tmp)
        con = sqlite3.connect(tmp)
        try:
            con.executescript(
                "CREATE TABLE conf(aic TEXT PRIMARY KEY, cod TEXT, nome TEXT, descr TEXT, pa TEXT, ditta TEXT);"
                "CREATE TABLE farmaci(cod TEXT PRIMARY KEY, nome TEXT, pa TEXT);"
            )
            total, batch, far = 0, [], {}
            with open(csv_path, encoding="utf-8", errors="replace", newline="") as fh:
                for r in csv.DictReader(fh, delimiter=";"):
                    aic = (r.get("CODICE_AIC") or "").strip()
                    if len(aic) != 9:
                        continue
                    cod = (r.get("COD_FARMACO") or aic[:6]).strip()
                    nome = (r.get("DENOMINAZIONE") or "").strip()
                    pa = (r.get("PA_ASSOCIATI") or "").strip()
                    batch.append((aic, cod, nome, (r.get("DESCRIZIONE") or "").strip(), pa, (r.get("CODICE_DITTA") or "").strip()))
                    far.setdefault(cod, (cod, nome, pa))
                    if len(batch) >= 5000:
                        con.executemany("INSERT OR REPLACE INTO conf VALUES (?,?,?,?,?,?)", batch)
                        total += len(batch)
                        batch = []
            con.executemany("INSERT OR REPLACE INTO conf VALUES (?,?,?,?,?,?)", batch)
            total += len(batch)
            if total < 1000:
                raise ValueError("elenco AIFA troppo corto, file non valido")
            con.executemany("INSERT OR REPLACE INTO farmaci VALUES (?,?,?)", far.values())
            con.execute("CREATE INDEX conf_cod ON conf(cod)")
            con.commit()
        finally:
            con.close()
        os.replace(tmp, self.path)
        for old in AIFA_DB_OLD:  # versioni precedenti del file, senza codice ditta
            try:
                os.remove(os.path.join(os.path.dirname(self.path), old))
            except OSError:
                pass

    # ---------- ricerche ----------
    def _query(self, sql: str, args: tuple) -> list[tuple]:
        if not os.path.exists(self.path):
            return []
        with sqlite3.connect(f"file:{self.path}?mode=ro", uri=True) as con:
            return con.execute(sql, args).fetchall()

    async def async_lookup(self, candidates: list[str]) -> dict | None:
        """Primo codice AIC trovato fra i candidati."""
        for aic in candidates:
            if len(aic) != 9 or not aic.isdigit():
                continue
            rows = await self.hass.async_add_executor_job(
                self._query, "SELECT aic, nome, descr, pa, ditta FROM conf WHERE aic=?", (aic,)
            )
            if rows:
                a, n, d, p, t = rows[0]
                return {"aic": a, "nome": n, "conf": d, "pa": p, "ditta": t}
        return None

    async def async_search(self, q: str) -> list[dict]:
        q = q.strip().upper()
        if len(q) < 3:
            return []
        like = f"%{q}%"
        rows = await self.hass.async_add_executor_job(
            self._query,
            "SELECT cod, nome, pa FROM farmaci WHERE nome LIKE ? OR UPPER(pa) LIKE ? "
            "ORDER BY (nome LIKE ?) DESC, nome LIMIT 15",
            (like, like, q + "%"),
        )
        return [{"cod": c, "nome": n, "pa": p} for c, n, p in rows]

    async def async_confezioni(self, cod: str) -> list[dict]:
        rows = await self.hass.async_add_executor_job(
            self._query, "SELECT aic, nome, descr, pa, ditta FROM conf WHERE cod=? ORDER BY aic", (cod,)
        )
        return [{"aic": a, "nome": n, "conf": d, "pa": p, "ditta": t} for a, n, d, p, t in rows]
