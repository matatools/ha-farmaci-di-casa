<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png">
    <img src="docs/logo.png" alt="Farmaci di casa e terapie" width="640">
  </picture>
</p>

# Farmaci di casa e terapie per Home Assistant

Elenco dei farmaci che hai in casa, con scadenze, e piani terapeutici con promemoria, dentro Home Assistant.

- **Scheda "Farmaci di casa"** da mettere in una sezione di qualsiasi dashboard: inquadri il codice a barre del bollino (o il DataMatrix) e il farmaco viene riconosciuto dall'elenco ufficiale AIFA.
- **Senza codice a barre**: se nella foto non c'è un codice leggibile, l'AI legge dalla confezione nome, dosaggio, numero di pezzi e scadenza, e la scheda sceglie la confezione corrispondente nell'elenco AIFA.
- **Scadenza letta dalla foto**: se hai configurato un'integrazione AI che accetta immagini (OpenAI, Google Gemini, Anthropic, Ollama con un modello "vision"…), la data stampata sulla confezione viene letta automaticamente. Dal DataMatrix, quando c'è, la scadenza si legge anche senza AI.
- **A cosa serve**: un campo per annotarlo, con il pulsante *Suggerisci* (usa la stessa AI) e il link al **foglietto illustrativo ufficiale AIFA**.
- **Sensori**: `sensor.farmaci_di_casa_confezioni`, `…_scaduti`, `…_in_scadenza` (entro 3 mesi), `…_prossima_scadenza`.
- **Calendario** `calendar.farmaci_di_casa_scadenze`: un evento per ogni farmaco l'ultimo giorno del mese di scadenza. Comodo per le notifiche.

I dati restano nella tua installazione (`.storage/farmaci.items`) e tutti i telefoni con l'app Home Assistant vedono la stessa lista.

## Installazione

### Manuale
1. Copia la cartella `custom_components/farmaci` dentro la cartella `config/custom_components/` di Home Assistant (con l'add-on *File editor* o *Samba*, oppure via SSH). Se `custom_components` non esiste, creala.
2. Riavvia Home Assistant.
3. **Impostazioni → Dispositivi e servizi → Aggiungi integrazione → "Farmaci di casa e terapie"**.
4. Apri la dashboard e la vista dove la vuoi (es. *Casa e servizi*) → **Modifica dashboard** → **Crea sezione** → titolo `FARMACI` → **Aggiungi scheda** → cerca **"Farmaci di casa"**. In YAML la scheda è semplicemente `type: custom:farmaci-card` (con `title: false` togli il titolo dalla fascia verde, con `title: Medicine` lo cambi). Per darle più spazio imposta la larghezza della sezione su 2 colonne.
5. Al primo avvio l'integrazione scarica l'elenco AIFA (circa 37 MB, un paio di minuti): fino ad allora il riconoscimento dei codici non funziona.

### Con HACS (consigliata: aggiornamenti con un clic)
1. In Home Assistant apri **HACS → ⋮ (in alto a destra) → Archivi digitali personalizzati**.
2. Archivio: `https://github.com/matatools/ha-farmaci-di-casa`, Tipo: **Integrazione** → **Aggiungi**.
3. Cerca **Farmaci di casa e terapie** nel Marketplace (o in HACS) → **Scarica**, poi riavvia Home Assistant.
4. Le nuove versioni compaiono in **Impostazioni → Aggiornamenti**.

## Per leggere la scadenza dalla foto
Serve un'integrazione **AI Task** che accetti immagini. Ad esempio aggiungi *OpenAI Conversation*, *Google Generative AI* o *Anthropic*, poi in **Impostazioni → Sistema → Generale → AI Task** scegli quella entità come predefinita. La scheda la trova da sola (in fondo alla scheda c'è scritto quale usa). Senza AI il pulsante non compare e la scadenza si scrive a mano.

## Piano terapeutico
Aggiungi alla dashboard la scheda **Terapia** (`type: custom:farmaci-terapia-card`; con `persona: person.nome` mostra solo le terapie di quella persona).
- **Nuova terapia**: nome, persona, telefono che riceve i promemoria (app Companion), date di inizio e fine.
- Per ogni farmaco: dose, quando (N volte al giorno, ogni N ore, orari fissi, al bisogno con intervallo minimo), massimo al giorno, nota, collegamento al farmaco di casa per **scalare le scorte** a ogni presa.
- **Layout**: in alto cosa prendere adesso e cosa viene dopo; poi l'agenda di oggi e stanotte (prese fatte e da fare); poi i farmaci per tipologia, con il blocco del gruppo scritto una volta sola; in fondo scorte e storico.
- **Colori**: ogni terapia ha il suo colore (blu, viola, …), diverso dal verde dei farmaci in casa; il riquadro in alto è rosso quando c'è da prendere qualcosa, giallo quando si aspetta la prossima dose.
- **Terapie apribili e chiudibili**: tocca il nome della terapia per chiuderla; da chiusa mostra solo cosa prendere ora o la prossima dose. Ogni dispositivo ricorda le terapie chiuse.
- **Scorte e da comprare**: in cima a ogni terapia un riquadro dice cosa comprare (rosso), cosa sta per finire (arancione), cosa basta e cosa va verificato (farmaco non collegato o pezzi per confezione non indicati). Con la data di fine indica quante unità mancano fino alla fine.
- **Tipologia** (Antidolorifici, Lassativi, Integratori…): nella scheda i farmaci di una terapia sono raggruppati per tipologia; l'AI la compila quando legge il piano.
- **Non insieme a (gruppo)**: i farmaci con lo stesso gruppo (es. `antidolorifici`) non si sovrappongono; dopo averne preso uno, gli altri restano bloccati finché non scade il suo intervallo.
- **Incolla il piano**: l'AI trasforma il testo di una prescrizione in righe da controllare prima di salvare.
- **Presa ora** registra data e ora; una presa in anticipo chiede conferma; storico modificabile e copiabile.
- Sensore **Prossima dose** (`sensor.farmaci_di_casa_prossima_dose`): orario della prossima dose; negli attributi farmaco, dose, persona e l'elenco `da_prendere` delle dosi già dovute, utile per automazioni e riquadri.
- **Ore notturne** (predefinite 23:00–07:30, modificabili per terapia): niente promemoria, ma nel piano la dose resta all'orario vero (es. "01:49 · stanotte"). Il promemoria arriva prima di dormire (se manca una dose del giorno e il farmaco non è in un gruppo) o al risveglio. I blocchi tra farmaci dello stesso gruppo restano invariati.
- **Scorte**: per i farmaci collegati con i pezzi per confezione indicati, la scheda dice quante unità restano, per quanti giorni bastano e quante ne mancano fino alla fine della terapia; l'elenco è anche nell'attributo `scorte_basse` del sensore Prossima dose.
- **Promemoria sul telefono** all'ora della dose, con i tasti **Presa** e **Tra 15 minuti** nella notifica, anche ad app chiusa.

Le dosi sono quelle che inserisci tu: per dubbi su dosi e combinazioni chiedi al medico o al farmacista.

## Vista a tessere

I farmaci sono tessere in ordine alfabetico, due per riga sul telefono: nome grande, dosaggio e forma ("600 mg compresse"), a cosa serve, quantità e scadenza. Il bordo in alto è arancione se il farmaco è in scadenza o quasi finito, rosso se è scaduto. Toccando una tessera si apre il dettaglio con confezione, principio attivo, foglietto e i tasti Preso, Modifica, Elimina. Il filtro **Quasi finiti** mostra i farmaci con un terzo della confezione o meno.

Anche nella **terapia** ogni farmaco è una tessera, con la tipologia in cima, dose e frequenza, i pallini delle prese di oggi, la prossima dose e il tasto Presa. Toccando la tessera si apre il dettaglio: ultima presa, stato, scorte, promemoria sì/no, presa a un altro orario e modifica del piano.

## Vista a tabella
L'elenco è mostrato come **tabella** (Farmaco, Scadenza, Quantità, A cosa serve, azioni): tocca l'intestazione di una colonna per ordinare, di nuovo per invertire. Con il selettore **Tabella / Schede** torni alla vista a schede (la scelta resta memorizzata sul dispositivo). Sui telefoni la tabella si dispone a righe impilate. Per fissare la vista: `vista: schede` nella configurazione della scheda.

## Quantità e farmaci aperti
- **Preso**: ogni volta che prendi una dose premi *Preso* sulla scheda del farmaco. Scala i pezzi rimasti (compresse, supposte, ml…) e, quando inizi una confezione nuova, segna la data di apertura. Subito dopo puoi premere *Annulla*.
- I **pezzi per confezione** sono ricavati dalla descrizione AIFA (es. "16 COMPRESSE", "FLACONE 10 ML"); nel modulo puoi correggerli insieme a unità, dose e pezzi rimasti. Cambiando il numero di confezioni i pezzi rimasti si aggiornano.
- **Dopo l'apertura dura**: per sciroppi, colliri, gocce e creme. La scadenza effettiva diventa la più vicina tra quella stampata e quella dopo l'apertura, e vale anche per sensori e calendario ("Da buttare (aperto)").

## Hai un dubbio?
Il pulsante **Hai un dubbio?** nella fascia verde apre una finestra dove scrivere una domanda: l'AI risponde conoscendo l'elenco dei farmaci che hai in casa (nome, principio attivo, a cosa serve, scadenza). Sono informazioni generali, non sostituiscono medico o farmacista.

Per scegliere quale AI usa l'integrazione (ad esempio Claude) senza cambiare il predefinito di Home Assistant: **Impostazioni → Dispositivi e servizi → Farmaci di casa e terapie → ⚙️ Configura**.

## Fotocamera dal vivo
Il mirino dal vivo funziona se apri Home Assistant in **https** (ad esempio con Home Assistant Cloud / Nabu Casa o un certificato) o dall'app ufficiale. In **http** semplice il browser blocca il mirino: i pulsanti **Da foto** e **Fotografa la scadenza** aprono allora la fotocamera del telefono per scattare una foto.

## Notifiche: esempi di automazioni

**Avviso 30 giorni prima della scadenza** (sostituisci `notify.mobile_app_il_mio_telefono` con il tuo):

```yaml
alias: Farmaco in scadenza
triggers:
  - trigger: calendar
    event: start
    entity_id: calendar.farmaci_di_casa_scadenze
    offset: "-720:00:00"
actions:
  - action: notify.mobile_app_il_mio_telefono
    data:
      title: Farmaco in scadenza tra 30 giorni
      message: "{{ trigger.calendar_event.summary }}"
```

**Riepilogo il primo del mese**, solo se ci sono farmaci scaduti:

```yaml
alias: Farmaci scaduti, riepilogo mensile
triggers:
  - trigger: time
    at: "09:00:00"
conditions:
  - condition: template
    value_template: "{{ now().day == 1 and states('sensor.farmaci_di_casa_scaduti') | int(0) > 0 }}"
actions:
  - action: notify.mobile_app_il_mio_telefono
    data:
      title: "Farmaci scaduti: {{ states('sensor.farmaci_di_casa_scaduti') }}"
      message: "{{ state_attr('sensor.farmaci_di_casa_scaduti', 'elenco') }}. Portali in farmacia nei contenitori per i farmaci scaduti."
```

## Note
- L'elenco AIFA (open data, confezioni autorizzate) viene aggiornato da solo ogni 30 giorni.
- I suggerimenti su "a cosa serve" vengono da un modello AI: controllali sul foglietto illustrativo.
- Integratori e dispositivi medici non sono nell'elenco AIFA: si inseriscono scrivendo il nome.
- Questa integrazione non è un dispositivo medico e non sostituisce medico o farmacista. I dati dei farmaci vengono dagli open data AIFA; il progetto non è collegato ad AIFA.
