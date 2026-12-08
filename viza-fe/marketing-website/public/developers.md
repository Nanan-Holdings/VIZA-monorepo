---
title: "VIZA for developers: MCP server"
canonical: https://viza.it.com/developers
last-updated: 2026-12-08
---

# VIZA MCP server

Visa rules, official form questions and government portal status, inside Claude,
ChatGPT, Cursor or your own agent.

Server address (Streamable HTTP, no sign-in for the free tools):

```
https://viza.it.com/mcp
```

## Connect

- **Claude:** Settings, Connectors, Add custom connector, paste the address.
- **ChatGPT:** Settings, Apps, Advanced, turn on Developer mode, create an app with the address and No authentication.
- **Claude Code:** `claude mcp add --transport http viza https://viza.it.com/mcp`
- **Cursor / VS Code:** add the address as an HTTP MCP server.
- **Gemini CLI:** `gemini extensions install https://github.com/Kelin-Studio/viza-mcp --ref release`
- **Any MCP client:** server card at <https://viza.it.com/.well-known/mcp/server-card.json>.

Source, plugins and skills: <https://github.com/Kelin-Studio/viza-mcp> (MIT).

## Tools

All tools only read. None submits a form, reads anyone's application or charges money.

| Tool | What it does | Plan |
|---|---|---|
| `list_destinations` | Every destination with its visas, travel authorisations and arrival cards, product codes and the free apply link | Free |
| `check_entry_requirements` | Whether a passport needs a visa, longest stay, which arrival card is required, official source and review date | Free |
| `get_form_overview` | Every question on an official form, step by step, English and Chinese, required or not | Free |
| `get_portal_status` | Whether a government visa or arrival-card site is up now (probed every 5 minutes) | Free |
| `search_visa_knowledge` | Search reviewed rules on timing, fees, documents and photos, with sources | Free |
| `get_form_schema` | Full form: option values as the government site expects them, validation rules, show-if conditions | Pro |
| `get_portal_incidents` | Up to 90 days of outages for one portal, with an availability estimate | Pro |

Free: 60 requests a minute, 5 search results. Pro: API key sent as `Authorization: Bearer <key>` or `X-API-Key`, 600 requests a minute, 20 search results.
Ask for a Pro key through <https://viza.it.com/contact>.

## Good to know

- Coverage: 29 official forms and more than 2,500 form fields, 26 government portals checked every 5 minutes, entry rules for 55 destinations. Entry rules are reviewed for passports of China, Singapore, the UK, the US, Canada, Australia and New Zealand. Unreviewed routes come back as `not_reviewed`, never as a guess.
- A visa, a travel authorisation (K-ETA, ESTA, ETIAS) and an arrival card (TDAC, MDAC, SG Arrival Card) are different things. The tools keep them apart.
- To fill in and file a form, the traveller uses VIZA's free portal: <https://app.viza.it.com>. A person checks each application.
- Border officers make the final entry decision. Confirm on the official source before travel.
