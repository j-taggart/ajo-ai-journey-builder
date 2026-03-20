# AJO AI Journey Builder

An AI-powered tool that lets marketers describe a customer experience in plain English and generates a complete Adobe Journey Optimizer journey specification — including bilingual messaging, CASL consent gates, channel logic, and AJO setup notes.

> **Built as a POC for TELUS.** The configuration in `telus-config.js` is TELUS-specific (segments, events, brand rules), but the architecture is straightforward to adapt for any AJO org.

---

## What It Does

1. Marketer describes a customer experience in plain English
2. Claude generates a structured journey spec using real AEP segments, events, and brand rules
3. Marketer reviews a preview outline and can refine before the full spec is built
4. Full journey spec is displayed with bilingual EN/FR messaging, CASL gates, SMS timing rules, and step-by-step AJO setup notes
5. **Create in AJO** sends the journey to the AJO Authoring API as a draft

**Time savings:** ~45 minutes of manual AJO configuration → ~2 minutes (AI generation + marketer review)

---

## Versions

| File | Description |
|---|---|
| `index.html` | **v1** — single-step generation, basic UI |
| `index-v2.html` | **v2** — conversational two-phase flow (preview → build), bilingual fields, View JSON modal, live AEP data status bar with refresh |

Both versions share the same backend (`server.js`).

---

## Quick Start

**1. Install dependencies**
```bash
npm install
```

**2. Configure credentials**
```bash
cp .env.example .env
# Edit .env with your API keys (see Configuration section below)
```

**3. Start the server**
```bash
npm start
```

**4. Open the app**
- v2 (recommended): http://localhost:3001/index-v2.html
- v1: http://localhost:3001

---

## File Structure

```
ajo-journey-builder/
├── server.js            — Express server: Claude API, AJO API, all endpoints
├── index.html           — Frontend v1
├── index-v2.html        — Frontend v2 (conversational flow, bilingual, View JSON)
├── telus-config.js      — AJO assets: segments, events, offers, brand rules, channels
├── aep-enrichment.js    — Pulls live segments, journeys, and datasets from AEP/AJO APIs
├── ajo-mapper.js        — Maps Claude's JSON spec → AJO Authoring API payload
├── .env.example         — Environment variable template (copy to .env)
├── package.json
└── README.md
```

---

## Configuration

### Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```env
# Claude API — standard key
ANTHROPIC_API_KEY=sk-ant-...

# OR enterprise gateway (e.g. fuelix.ai) — uses Authorization: Bearer header
# ANTHROPIC_AUTH_TOKEN=ak-...
# ANTHROPIC_BASE_URL=https://api.fuelix.ai

ANTHROPIC_MODEL=claude-sonnet-4-5-20250929

# Adobe Journey Optimizer (OAuth Server-to-Server from Adobe Developer Console)
AJO_CLIENT_ID=your_client_id
AJO_CLIENT_SECRET=your_client_secret
AJO_ORG_ID=your_org_id@AdobeOrg
AJO_SANDBOX_NAME=your_sandbox_name

PORT=3001
```

### Adapting to Your AJO Org

Edit `telus-config.js` to reflect your org's real assets:

- **`segments`** — audience segments from AEP Segmentation (name + ID)
- **`events`** — real-time event schemas streaming into AEP
- **`channels`** — push, email, SMS settings and consent attributes
- **`rules`** — business rules Claude always enforces (consent, send windows, capping)
- **`brand`** — tone of voice, dos/don'ts, sign-off
- **`offers`** — AJO Offer Decisioning catalog

If your org has the AEP APIs accessible, `aep-enrichment.js` can pull live segments and journeys automatically and inject them into Claude's system prompt instead of the static config.

---

## How It Works

### v2 Flow (index-v2.html)

```
Phase 1 — Input
  Marketer describes the customer experience
        ↓
Phase 2 — Preview  (POST /api/preview-journey)
  Claude returns: journey title, trigger, audience, exclusions,
  channels, CASL approach, SMS timing note, step summary, clarifying question
  Marketer can refine audience/exclusions/notes
        ↓
Phase 3 — Output  (POST /api/generate-journey)
  Full journey spec with bilingual EN/FR messaging,
  condition gates, wait steps, and AJO setup notes
  → View JSON modal | Create in AJO | Copy as Text | Print
```

### System Prompt Architecture

`server.js` builds a dynamic system prompt that includes:
- Live AEP segments (from `aep-enrichment.js`, falls back to `telus-config.js`)
- Existing AJO journeys (so Claude knows what's already built)
- All business rules, brand voice, channel constraints
- Four mandatory TELUS journey patterns:
  1. **Event-triggered entry** — unitary (not batch), 48h re-entry suppression
  2. **CASL consent gate** — mandatory condition step before any marketing message
  3. **Bilingual messaging** — EN and FR subject + body for every message step
  4. **SMS time window** — condition gate enforcing 12pm–6pm PT send window

### AEP Live Data (aep-enrichment.js)

On startup, the server fetches live data from AEP/AJO and caches it for 10 minutes:

| Data | Source API | Fallback |
|---|---|---|
| Audience segments | `platform.adobe.io/data/core/ups/segment/definitions` | `telus-config.js` |
| Existing journeys | `journey.adobe.io/authoring/journeys` | none |
| AEP datasets | `platform.adobe.io/data/foundation/catalog/dataSets` | none |

The status bar in v2 shows live counts and a **↺ Refresh** button that forces an immediate re-fetch.

---

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/preview-journey` | Returns a brief journey outline (title, trigger, audience, step summary, clarifying question) |
| `POST` | `/api/generate-journey` | Returns the full structured journey JSON spec |
| `POST` | `/api/create-ajo-journey` | Creates the journey as a draft in AJO via the Authoring API |
| `GET` | `/api/aep-status` | Returns current live data cache counts and source (live vs static) |
| `POST` | `/api/aep-refresh` | Forces an immediate re-fetch from AEP/AJO, bypassing the cache |

### Example: Generate a journey

**Request**
```bash
curl -X POST http://localhost:3001/api/generate-journey \
  -H 'Content-Type: application/json' \
  -d '{
    "description": "Re-engage mobility customers inactive for 30 days",
    "audience": "Postpaid mobility, no app activity in 30 days",
    "exclusions": "Open support tickets, push opt-outs",
    "refinement_notes": "Use a bonus data offer"
  }'
```

**Response (abbreviated)**
```json
{
  "journey": {
    "name": "Mobility Re-Engagement — Inactive 30 Days",
    "trigger": { "type": "event", "name": "Mobility - Inactive 30 Days" },
    "audience": "TELUS postpaid mobility customers...",
    "steps": [
      { "order": 1, "type": "condition", "name": "CASL Consent Check", "details": { "condition": "...", "no_path": "Exit journey" } },
      { "order": 2, "type": "push", "name": "Re-Engagement Push", "details": { "subject_en": "...", "subject_fr": "..." } },
      { "order": 3, "type": "wait", "name": "Wait 3 Days", "details": { "duration": "3 days" } }
    ],
    "settings": { "re_entry": true, "re_entry_wait": "48 hours", "timezone": "America/Vancouver" },
    "ajo_notes": ["Link push template in AJO Content Library before publishing"]
  }
}
```

---

## Adobe Developer Console Setup

To use the AJO API integration you need an OAuth Server-to-Server credential in Adobe Developer Console.

### Steps
1. Go to [Adobe Developer Console](https://developer.adobe.com/console)
2. Create a new project
3. Add these APIs:
   - **Adobe Journey Optimizer** (suppression service scopes)
   - **Adobe Experience Platform**
4. Create an **OAuth Server-to-Server** credential (not JWT — deprecated)
5. Copy `Client ID`, `Client Secret`, and `Org ID` into your `.env`

### Required Scopes
```
openid
AdobeID
read_organizations
additional_info.projectedProductContext
session
cjm.suppression_service.client.all
```

### Product Profile Permissions
In Adobe Admin Console, the credential's product profile needs:
- **View Journeys** — to list and read journeys
- **Manage Journeys** — to create journey versions (required for journeys to appear in the AJO UI)

---

## What the Marketer Still Does in AJO

After the journey is created via API, open it in AJO to:

1. **Link message templates** — each email/push/SMS step needs a template from Content Library
2. **Configure conditions** — branch expressions are described in the spec but must be entered in the canvas
3. **Review settings** — re-entry rules, frequency capping, timezone
4. **Run test mode** — validate with a seed profile
5. **Publish** — move from DRAFT → LIVE

---

## Known Limitation: Journey Version Creation

`POST /journeys/{uid}/versions` requires the `Manage Journeys` product capability. If this returns `404 INTERNAL_ERROR`, it means the service account's product profile is missing this permission.

**Symptom:** Journeys created via the API have `journeyVersions: []` and don't appear in the AJO UI journey list.

**Check:** In Admin Console → Products → Journey Optimizer → [your product profile] → Permissions — if the Permissions tab fails to load, there may be a configuration issue with the profile that needs Adobe Support to resolve.

**Workaround while resolving:** The AI generation and JSON export features work fully without this permission. Use "Copy as Text" or "View JSON" to get the spec and build the journey manually in AJO.

---

## Debugging Notes

- **`403027 "User region is missing"`** → add `additional_info.projectedProductContext` to your token scopes
- **Enterprise Claude gateway returning 401** → if using a gateway like fuelix.ai, use `ANTHROPIC_AUTH_TOKEN` (not `ANTHROPIC_API_KEY`) — the SDK sends it as `Authorization: Bearer` rather than `x-api-key`
- **AEP Segments API `400` with `limit > 100`** → UPS segment API max limit is 100; keep it at or below 100
- **`POST /journeys` UID extraction** → response wraps the result in `createdElement`; use `response.data.createdElement?.uid`
- **Corporate proxy re-signing TLS** → set `NODE_TLS_REJECT_UNAUTHORIZED=0` in `.env` (dev only)

---

## License

MIT
