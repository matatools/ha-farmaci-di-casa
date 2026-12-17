"""Lettura della data di scadenza da una foto, tramite l'AI Task di Home Assistant."""

from __future__ import annotations

import base64
import logging
import re
import uuid

import voluptuous as vol

from homeassistant.core import HomeAssistant

from .const import DOMAIN
from .media_source import tmp_dir

_LOGGER = logging.getLogger(__name__)

SUPPORT_GENERATE_DATA = 1
SUPPORT_ATTACHMENTS = 2

PROMPT = (
    "Questa è la foto di una confezione di medicinale. Trova la DATA DI SCADENZA: di solito è vicino a "
    '"SCAD.", "Scad", "EXP", "Scadenza" oppure accanto al numero di lotto ("Lotto", "LOT"), nel formato '
    "MM/AAAA, MM/AA, MM-AAAA o GG/MM/AAAA, spesso impressa a secco o stampata in piccolo. Non confonderla "
    "con la data di produzione, il lotto o il prezzo. Nel campo scad scrivi la scadenza come AAAA-MM, oppure "
    "una stringa vuota se non la trovi o non è leggibile con certezza. Nel campo testo scrivi la scritta come "
    "appare sulla confezione."
)


def ai_entity(hass: HomeAssistant) -> str | None:
    """L'entità AI Task da usare: quella preferita, se accetta immagini, altrimenti la prima che le accetta."""
    if "ai_task" not in hass.config.components:
        return None
    preferred = None
    for entry in hass.config_entries.async_entries(DOMAIN):
        chosen = entry.options.get("ai_entity")
        if chosen and hass.states.get(chosen) is not None and hass.states.get(chosen).state != "unavailable":
            return chosen
    try:
        from homeassistant.components.ai_task.const import DATA_PREFERENCES  # noqa: PLC0415

        preferred = hass.data[DATA_PREFERENCES].gen_data_entity_id
    except (ImportError, KeyError, AttributeError):
        pass

    def ok(entity_id: str | None) -> bool:
        st = hass.states.get(entity_id) if entity_id else None
        if st is None or st.state == "unavailable":
            return False
        feats = int(st.attributes.get("supported_features", 0))
        return bool(feats & SUPPORT_GENERATE_DATA and feats & SUPPORT_ATTACHMENTS)

    if ok(preferred):
        return preferred
    return next((s.entity_id for s in hass.states.async_all("ai_task") if ok(s.entity_id)), None)


async def async_read_expiry(hass: HomeAssistant, image_b64: str) -> dict:
    from homeassistant.components import ai_task  # noqa: PLC0415

    entity_id = ai_entity(hass)
    if entity_id is None:
        return {"error": "no_ai"}

    raw = base64.b64decode(image_b64.split(",")[-1], validate=False)
    if len(raw) > 6_000_000:
        return {"error": "too_large"}
    folder = tmp_dir(hass)
    name = f"{uuid.uuid4().hex}.jpg"
    path = folder / name

    def write() -> None:
        folder.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)

    await hass.async_add_executor_job(write)
    try:
        result = await ai_task.async_generate_data(
            hass,
            task_name="farmaci_scadenza",
            entity_id=entity_id,
            instructions=PROMPT,
            structure=vol.Schema({vol.Required("scad"): str, vol.Optional("testo"): str}),
            attachments=[{"media_content_id": f"media-source://{DOMAIN}/{name}", "media_content_type": "image/jpeg"}],
        )
        data = result.data if isinstance(result.data, dict) else {}
        scad = str(data.get("scad") or "").strip()
        m = re.fullmatch(r"(20\d{2})-(0[1-9]|1[0-2])", scad)
        return {"scad": m.group(0) if m else None, "testo": str(data.get("testo") or "")[:80], "entity": entity_id}
    except Exception as err:  # noqa: BLE001 - il pannello mostra il messaggio
        _LOGGER.warning("Lettura della scadenza non riuscita: %s", err)
        return {"error": "failed", "message": str(err)[:200]}
    finally:
        await hass.async_add_executor_job(lambda: path.unlink(missing_ok=True))


async def async_suggest_use(hass: HomeAssistant, nome: str, conf: str, pa: str) -> dict:
    """Breve indicazione d'uso del farmaco, da verificare sul foglietto illustrativo."""
    from homeassistant.components import ai_task  # noqa: PLC0415

    entity_id = ai_entity(hass)
    if entity_id is None:
        return {"error": "no_ai"}
    desc = nome + (f" ({conf})" if conf else "") + (f", principio attivo {pa}" if pa else "")
    try:
        result = await ai_task.async_generate_data(
            hass,
            task_name="farmaci_uso",
            entity_id=entity_id,
            instructions=(
                f"Medicinale venduto in Italia: {desc}. In al massimo 8 parole, in italiano semplice, "
                'scrivi a cosa serve di solito (esempio: "febbre e dolori lievi"), senza punto finale. '
                "Se non lo sai con certezza scrivi una stringa vuota."
            ),
            structure=vol.Schema({vol.Required("uso"): str}),
        )
        data = result.data if isinstance(result.data, dict) else {}
        return {"uso": str(data.get("uso") or "").strip().strip('"').strip()[:80]}
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Suggerimento d'uso non riuscito: %s", err)
        return {"error": "failed", "message": str(err)[:200]}


PACK_PROMPT = (
    "Questa è la foto di una confezione di medicinale venduto in Italia. Leggi quello che è stampato e "
    "compila i campi: nome = nome commerciale del medicinale (es. TACHIPIRINA, MOMENT, OKI), senza dosaggio; "
    'dosaggio = quantità di principio attivo (es. "1000 mg", "200 mg/5 ml"); forma = forma farmaceutica '
    '(es. "compresse", "bustine", "sciroppo", "supposte", "gocce"); quantita = numero di unità nella '
    'confezione (es. "16 compresse", "10 bustine"); principio = principio attivo; scad = data di scadenza '
    "come AAAA-MM (vicino a SCAD., EXP, Lotto; non confonderla con il lotto). Lascia una stringa vuota per "
    "ogni campo che non leggi con certezza."
)

PACK_SCHEMA = vol.Schema(
    {
        vol.Required("nome"): str,
        vol.Optional("dosaggio"): str,
        vol.Optional("forma"): str,
        vol.Optional("quantita"): str,
        vol.Optional("principio"): str,
        vol.Optional("scad"): str,
    }
)


def _best_conf(confs: list[dict], dosaggio: str, forma: str, quantita: str) -> int | None:
    """Indice della confezione AIFA che corrisponde meglio a quello letto sulla scatola."""
    nums = lambda s: re.findall(r"\d+(?:[.,]\d+)?", s or "")  # noqa: E731
    dose = [n.replace(".", ",") for n in nums(dosaggio)]
    qty = nums(quantita)
    stem = (forma or quantita or "").strip().upper()[:6]
    best, best_score = None, 0
    for i, c in enumerate(confs):
        d = " " + (c.get("conf") or "").upper().replace(".", ",") + " "
        head, _, tail = d.partition(" - ")
        score = sum(2 for n in dose if re.search(rf"(?<![\d,]){re.escape(n)}(?![\d,])", head))
        score += sum(2 for n in qty if re.search(rf"(?<!\d){re.escape(n)}(?!\d)", tail or d))
        if stem and stem in d:
            score += 1
        if score > best_score:
            best, best_score = i, score
    return best


async def async_read_pack(hass: HomeAssistant, aifa, image_b64: str) -> dict:
    """Riconosce il farmaco dalla foto della confezione quando non c'è un codice leggibile."""
    from homeassistant.components import ai_task  # noqa: PLC0415

    entity_id = ai_entity(hass)
    if entity_id is None:
        return {"error": "no_ai"}
    raw = base64.b64decode(image_b64.split(",")[-1], validate=False)
    if len(raw) > 6_000_000:
        return {"error": "too_large"}
    folder = tmp_dir(hass)
    name = f"{uuid.uuid4().hex}.jpg"
    path = folder / name

    def write() -> None:
        folder.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)

    await hass.async_add_executor_job(write)
    try:
        result = await ai_task.async_generate_data(
            hass,
            task_name="farmaci_confezione",
            entity_id=entity_id,
            instructions=PACK_PROMPT,
            structure=PACK_SCHEMA,
            attachments=[{"media_content_id": f"media-source://{DOMAIN}/{name}", "media_content_type": "image/jpeg"}],
        )
        data = result.data if isinstance(result.data, dict) else {}
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Lettura della confezione non riuscita: %s", err)
        return {"error": "failed", "message": str(err)[:200]}
    finally:
        await hass.async_add_executor_job(lambda: path.unlink(missing_ok=True))

    get = lambda k: str(data.get(k) or "").strip()[:120]  # noqa: E731
    nome, scad = get("nome"), get("scad")
    out = {
        "nome": nome, "dosaggio": get("dosaggio"), "forma": get("forma"), "quantita": get("quantita"),
        "pa": get("principio"), "scad": scad if re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])", scad) else None,
        "cod": None, "best": None,
    }
    if len(nome) >= 3:
        found = await aifa.async_search(nome)
        key = nome.upper()
        pick = next((f for f in found if f["nome"].upper() == key), None) or next(
            (f for f in found if f["nome"].upper().startswith(key)), None
        )
        if pick is None and out["pa"]:
            found = await aifa.async_search(out["pa"])
            pick = found[0] if len(found) == 1 else None
        if pick:
            confs = await aifa.async_confezioni(pick["cod"])
            out["cod"] = pick["cod"]
            out["best"] = _best_conf(confs, out["dosaggio"], out["forma"], out["quantita"])
    return out


ASK_RULES = (
    "Sei un assistente che aiuta una famiglia italiana a orientarsi tra i farmaci che ha in casa. "
    "Rispondi in italiano semplice, in modo breve e pratico (al massimo 8-10 righe). "
    "Se la domanda riguarda i farmaci di casa, usa l'elenco qui sotto e indica per nome quelli adatti, "
    "segnalando se sono scaduti. Dai informazioni generali tratte dal foglietto illustrativo, non diagnosi: "
    "per dosi su bambini, gravidanza, allattamento, altre terapie in corso o sintomi che durano o peggiorano "
    "consiglia di sentire il medico o il farmacista. Se descrive un sintomo grave o un'emergenza (dolore al "
    "petto, difficoltà a respirare, reazione allergica, perdita di coscienza, sospetto avvelenamento) di' "
    "subito di chiamare il 112. Non inventare: se non sai, dillo."
)


async def async_ask(hass: HomeAssistant, items: list[dict], question: str, today: str) -> dict:
    """Risponde a una domanda libera, tenendo conto dei farmaci in casa."""
    from homeassistant.components import ai_task  # noqa: PLC0415

    entity_id = ai_entity(hass)
    if entity_id is None:
        return {"error": "no_ai"}
    lines = []
    for it in sorted(items, key=lambda i: (i.get("nome") or "").upper())[:150]:
        scad = it.get("scad") or ""
        stato = " (SCADUTO)" if scad and scad < today[:7] else ""
        parts = [it.get("nome") or "", it.get("conf") or ""]
        if it.get("pa"):
            parts.append(f"principio attivo: {it['pa']}")
        if it.get("uso"):
            parts.append(f"serve per: {it['uso']}")
        if scad:
            parts.append(f"scade {scad[5:]}/{scad[:4]}{stato}")
        if it.get("pezzi"):
            rim = it.get("rimasti") if isinstance(it.get("rimasti"), (int, float)) else (it.get("qta") or 1) * it["pezzi"]
            parts.append(f"restano {rim} {it.get('unita') or 'pezzi'}" if rim > 0 else "FINITO")
        if it.get("aperto"):
            parts.append(f"aperto il {it['aperto']}" + (f", dura {it['dopo']} giorni dopo l'apertura" if it.get("dopo") else ""))
        lines.append("- " + " · ".join(p for p in parts if p))
    elenco = "\n".join(lines) or "(nessun farmaco registrato)"
    try:
        result = await ai_task.async_generate_data(
            hass,
            task_name="farmaci_domanda",
            entity_id=entity_id,
            instructions=f"{ASK_RULES}\n\nOggi è il {today}. Farmaci in casa:\n{elenco}\n\nDomanda: {question}",
        )
        text = result.data if isinstance(result.data, str) else str(result.data or "")
        return {"risposta": text.strip()[:4000], "entity": entity_id}
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Domanda all'AI non riuscita: %s", err)
        return {"error": "failed", "message": str(err)[:200]}


PLAN_PROMPT = """Trasforma questo piano terapeutico (scritto da una persona, per esempio copiato da una prescrizione) in righe strutturate.
Rispondi SOLO con un oggetto JSON, senza altro testo, nella forma:
{"righe":[{"nome":"...","categoria":"...","dose":"...","modo":"volte|ogni|orari|bisogno","volte":2,"ogni":8,"orari":["08:00","20:00"],"gruppo":"","max_giorno":null,"avviso":true,"nota":""}]}
Regole:
- nome: nome del medicinale come scritto (es. "Paracetamolo 500 mg").
- categoria: tipologia del medicinale, al plurale con l'iniziale maiuscola, scelta preferibilmente tra Antidolorifici, Antinfiammatori, Lassativi, Integratori, Flebotonici, Antibiotici, Gastroprotettori, Antipiretici, Pomate e creme, Colliri, Antistaminici, Vitamine; usa la stessa per farmaci dello stesso tipo.
- dose: quantità per ogni presa come scritta (es. "20 gocce", "1 compressa", "2 buste").
- modo "volte" se dice N volte al giorno (compila volte); "ogni" se dice ogni N ore (compila ogni, in ore); "orari" se indica orari precisi (compila orari HH:MM); "bisogno" se è al bisogno / se serve / se febbre o dolore (compila ogni con l'intervallo minimo, se indicato).
- gruppo: stessa parola (es. "antidolorifici") per i farmaci che il testo dice di non prendere insieme o in alternativa tra loro; altrimenti "".
- max_giorno: numero massimo di prese al giorno se indicato, altrimenti null.
- avviso: true per le terapie a orario regolare, false per quelle al bisogno.
- nota: indicazioni brevi (es. "a stomaco pieno", "con gastroprotettore").
Non aggiungere medicinali che non sono nel testo e non cambiare le dosi.

Piano:
"""


async def async_parse_plan(hass: HomeAssistant, testo: str, items: list[dict]) -> dict:
    """Dal testo libero di un piano alle righe da confermare nell'editor."""
    import json  # noqa: PLC0415

    from homeassistant.components import ai_task  # noqa: PLC0415

    entity_id = ai_entity(hass)
    if entity_id is None:
        return {"error": "no_ai"}
    try:
        result = await ai_task.async_generate_data(
            hass, task_name="farmaci_piano", entity_id=entity_id, instructions=PLAN_PROMPT + testo
        )
        raw = result.data if isinstance(result.data, str) else json.dumps(result.data)
        m = re.search(r"\{.*\}", raw, re.S)
        righe = json.loads(m.group(0)).get("righe", []) if m else []
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Lettura del piano non riuscita: %s", err)
        return {"error": "failed", "message": str(err)[:200]}

    # collega ogni riga al farmaco di casa con lo stesso nome, se c'è
    def norm(s: str) -> str:
        return re.sub(r"[^a-z0-9]", "", str(s).lower())

    out = []
    for r in righe[:40]:
        if not isinstance(r, dict) or not r.get("nome"):
            continue
        first = norm(str(r["nome"]).split()[0]) if str(r["nome"]).split() else ""
        dos = set(re.findall(r"\d{2,4}", str(r["nome"]))) - {"10", "20"}

        def same_strength(i: dict) -> bool:
            if not dos:
                return True
            have = set(re.findall(r"\d{2,4}", i.get("conf", "") + " " + i.get("nome", "")))
            return bool(dos & have)

        cands = [i for i in items if first and (norm(i.get("nome", "")).startswith(first[:6]) or norm(i.get("nome", ""))[:5] == first[:5])]
        match = next((i for i in cands if same_strength(i)), None)
        r["item_id"] = match["id"] if match else ""
        out.append(r)
    return {"righe": out}
