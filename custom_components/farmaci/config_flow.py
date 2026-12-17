"""Configurazione da interfaccia: conferma iniziale e, nelle opzioni, la scelta dell'AI."""

from __future__ import annotations

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers import selector

from .const import DOMAIN

CONF_AI = "ai_entity"


class FarmaciConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        if user_input is not None:
            return self.async_create_entry(title="Farmaci di casa e terapie", data={})
        return self.async_show_form(step_id="user")

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return FarmaciOptionsFlow()


class FarmaciOptionsFlow(OptionsFlow):
    async def async_step_init(self, user_input=None):
        if user_input is not None:
            return self.async_create_entry(data={k: v for k, v in user_input.items() if v})
        current = self.config_entry.options.get(CONF_AI)
        key = vol.Optional(CONF_AI, description={"suggested_value": current}) if current else vol.Optional(CONF_AI)
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({key: selector.EntitySelector(selector.EntitySelectorConfig(domain="ai_task"))}),
        )
