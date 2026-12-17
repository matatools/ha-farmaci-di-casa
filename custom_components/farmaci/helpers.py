"""Calcolo delle scadenze."""

from __future__ import annotations

import calendar
from datetime import date, timedelta

from .const import LEAFLET_URL


def expiry_date(scad: str) -> date | None:
    """'2027-03' -> ultimo giorno del mese (31/03/2027)."""
    try:
        y, m = (int(x) for x in scad.split("-")[:2])
        return date(y, m, calendar.monthrange(y, m)[1])
    except (ValueError, AttributeError):
        return None


def finished(item: dict) -> bool:
    """Confezioni finite: restano 0 pezzi."""
    r = item.get("rimasti")
    return isinstance(r, (int, float)) and r <= 0


def opened_expiry(item: dict) -> date | None:
    """Data entro cui usare la confezione aperta (aperto il + giorni di validità dopo l'apertura)."""
    try:
        days = int(item.get("dopo") or 0)
        return date.fromisoformat(item["aperto"]) + timedelta(days=days) if days > 0 and item.get("aperto") else None
    except (ValueError, TypeError, KeyError):
        return None


def item_expiry(item: dict) -> date | None:
    """Scadenza effettiva: la più vicina tra quella stampata e quella dopo l'apertura."""
    dates = [d for d in (expiry_date(item.get("scad", "")), opened_expiry(item)) if d]
    return min(dates) if dates else None


def label(item: dict) -> str:
    return " ".join(x for x in (item.get("nome"), item.get("conf")) if x).strip() or "Farmaco"


def leaflet_url(item: dict) -> str | None:
    aic, ditta = str(item.get("aic") or ""), str(item.get("ditta") or "")
    if len(aic) == 9 and aic.isdigit() and ditta.isdigit():
        return LEAFLET_URL.format(ditta=ditta, aic6=aic[:6])
    return None


def summary(item: dict) -> dict:
    d = item_expiry(item)
    return {
        "nome": item.get("nome", ""),
        "confezione": item.get("conf", ""),
        "scadenza": d.isoformat() if d else None,
        "a_cosa_serve": item.get("uso", ""),
        "foglietto": leaflet_url(item),
        "quantita": item.get("qta", 1),
        "rimasti": item.get("rimasti"),
        "unita": item.get("unita", ""),
        "aperto_il": item.get("aperto") or None,
        "scadenza_stampata": (expiry_date(item.get("scad", "")) or None) and expiry_date(item.get("scad", "")).isoformat(),
    }
