"""Costanti dell'integrazione Farmaci di casa e terapie."""

DOMAIN = "farmaci"
STORAGE_KEY = "farmaci.items"
STORAGE_VERSION = 1

AIFA_URL = "https://drive.aifa.gov.it/farmaci/confezioni.csv"
AIFA_DB_FILE = "farmaci_aifa_v2.sqlite"
AIFA_DB_OLD = ("farmaci_aifa.sqlite",)
LEAFLET_URL = "https://api.aifa.gov.it/aifa-bdf-eif-be/1.0.0/organizzazione/{ditta}/farmaci/{aic6}/stampati?ts=FI"
AIFA_MAX_AGE_DAYS = 30

PANEL_URL = "farmaci"
STATIC_URL = "/farmaci_static"
SIGNAL_UPDATED = "farmaci_updated"

SOON_DAYS = 90

STORAGE_TERAPIE = "farmaci.terapie"
SIGNAL_TERAPIE = "farmaci_terapie_updated"
