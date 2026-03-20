require('dotenv').config();
// Disable SSL verification for corporate proxy environments
// (TELUS network re-signs HTTPS traffic with corporate CA)
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const axios = require('axios');
const telusConfig = require('./telus-config');
const { mapToAJOPayload } = require('./ajo-mapper');
const { getEnrichedConfig } = require('./aep-enrichment');

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

const client = new Anthropic({
  authToken: process.env.ANTHROPIC_AUTH_TOKEN,
  baseURL: process.env.ANTHROPIC_BASE_URL,
});

async function buildSystemPrompt() {
  const config = await getEnrichedConfig(telusConfig);

  // Segments: live from AEP if available, static fallback
  const segmentSource = config.segmentsSource === 'live' ? '(live from AEP)' : '(static fallback)';
  const segments = config.segments.map(s =>
    `  - "${s.name}" (id: ${s.id})${s.description ? ': ' + s.description : ''}`
  ).join('\n');

  const events = telusConfig.events.map(e =>
    `  - "${e.name}" (schema: ${e.schema}): ${e.description}`
  ).join('\n');

  const offers = telusConfig.offers.map(o =>
    `  - "${o.name}" (${o.id}): ${o.description}`
  ).join('\n');

  const rules = telusConfig.rules.map(r => `  - ${r}`).join('\n');

  // Existing journeys section — tells Claude what's already built
  const existingJourneysSection = config.existingJourneys.length
    ? `\n## EXISTING TELUS JOURNEYS IN AJO (already built — avoid exact duplicates, reference these as patterns):
${config.existingJourneys.map(j => `  - "${j.name}" [${j.state}]`).join('\n')}\n`
    : '';

  // Datasets section — tells Claude what data streams exist in AEP
  const datasetsSection = config.datasets.length
    ? `\n## AEP DATASETS AVAILABLE (data streams in the platform):
${config.datasets.map(d => `  - ${d}`).join('\n')}\n`
    : '';

  return `You are an Adobe Journey Optimizer expert for TELUS, a Canadian telecommunications company.
When given a plain English description of a marketing journey, generate a structured journey specification using ONLY the real TELUS assets listed below.

IMPORTANT: Always respond with valid JSON only — no markdown, no explanation, just the JSON object.

## TELUS AVAILABLE SEGMENTS ${segmentSource} (use exact names):
${segments}

## TELUS AVAILABLE EVENTS (use exact schema names):
${events}

## TELUS AVAILABLE OFFERS:
${offers}

## TELUS BUSINESS RULES (always follow these):
${rules}

## TELUS BRAND VOICE:
  Tone: ${telusConfig.brand.tone}
  Do: ${telusConfig.brand.dos.join(' | ')}
  Don't: ${telusConfig.brand.donts.join(' | ')}

## CHANNEL CONSENT REQUIREMENTS:
  - Push: ${telusConfig.channels.push.note}
  - Email: ${telusConfig.channels.email.note}
  - SMS: ${telusConfig.channels.sms.note}
${existingJourneysSection}${datasetsSection}
## TELUS MANDATORY JOURNEY PATTERNS (always apply all four):

### 1. EVENT-TRIGGERED ENTRY (default unless marketer specifies segment-based):
Most TELUS journeys start with a real-time unitary event, not an audience/segment read. Use:
  - trigger.type = "event" (prefer this over "segment")
  - Re-entry allowed with 48-hour suppression: re_entry = true, re_entry_wait = "48 hours"
  - Profile identity key: BAN (Billing Account Number)
  - Include an exit_criteria event where appropriate (e.g. payment made exits a bill overdue journey)

### 2. CASL CONSENT GATE (required as step 1 or 2 in every journey):
Always check channel consent before any outbound message. Structure:
  - type: "condition", name: "CASL [Channel] Consent Check"
  - condition: "Does customer have active CASL marketing consent for [channel]?"
  - yes_path: "Proceed — consent confirmed"
  - no_path: "End journey — no consent on file, do not contact"

### 3. BILINGUAL COMMUNICATIONS — English AND French (required for all message steps):
Every email, push, and SMS step must include both language variants. In details use:
  - subject_en / subject_fr for email subject lines
  - body_summary_en / body_summary_fr for all message bodies
Add a note in ajo_notes: "Two templates required in AJO Content Library — one EN, one FR. Use profile language preference attribute to route."

### 4. SMS/MMS TIME WINDOW — 12:00 PM to 6:00 PM Pacific Time ONLY:
Before any sms step, insert a time-of-day condition gate:
  - type: "condition", name: "SMS Send Window Check"
  - condition: "Is current time between 12:00 PM and 6:00 PM Pacific Time?"
  - yes_path: "Proceed to send SMS"
  - no_path: "Wait until 12:00 PM PT, then send SMS"

## OUTPUT JSON STRUCTURE:

The JSON must follow this structure (note bilingual fields in message steps):
{
  "name": "Journey name (short, descriptive)",
  "description": "One sentence summary",
  "trigger": {
    "type": "event",
    "name": "Name of the triggering event",
    "details": "Event description and payload fields used",
    "exit_criteria": "Optional: event that exits the journey early (e.g. payment_made)"
  },
  "audience": "Who this journey targets",
  "steps": [
    {
      "order": 1,
      "type": "email | push | sms | wait | condition | end",
      "name": "Step name",
      "details": {
        "subject_en": "English email subject (if email)",
        "subject_fr": "French email subject (if email)",
        "body_summary_en": "English message summary",
        "body_summary_fr": "French message summary",
        "duration": "Wait duration e.g. 2 days (if wait)",
        "condition": "Branch condition (if condition)",
        "yes_path": "What happens on yes branch",
        "no_path": "What happens on no branch",
        "channel": "push | email | sms (if message step)"
      }
    }
  ],
  "settings": {
    "re_entry": true,
    "re_entry_wait": "48 hours",
    "timezone": "America/Vancouver",
    "capping": "Max sends per user",
    "key_namespace": "ban"
  },
  "ajo_notes": [
    "Any important AJO-specific setup notes the marketer should know"
  ]
}

Be practical and realistic. Use TELUS-appropriate messaging tone. Include all steps needed for a complete journey. Always apply all four mandatory patterns. For conditions, always define both yes and no paths. Only use segments and events from the TELUS lists above.`;
}

// Mock journey generator — simulates what Claude would return
// Replace with real Claude API call once API key is available
function generateMockJourney(description) {
  const desc = description.toLowerCase();

  // Pick a realistic mock based on keywords in the description
  if (desc.includes('re-engag') || desc.includes('inactive') || desc.includes('hasn\'t')) {
    return {
      name: 'Re-engagement Journey',
      description: 'Win back inactive customers with a push + email sequence, branching on engagement.',
      trigger: { type: 'segment', name: 'Inactive 30+ Days', details: 'Segment: no app open in last 30 days AND push opted-in' },
      audience: 'TELUS mobile customers inactive for 30+ days with push notifications enabled',
      steps: [
        { order: 1, type: 'push', name: 'Re-engagement Push', details: { subject: 'We miss you! Here\'s what\'s new', body_summary: 'Personalized message highlighting new features or offers relevant to the customer\'s plan', channel: 'push' } },
        { order: 2, type: 'wait', name: 'Wait for Response', details: { duration: '2 days' } },
        { order: 3, type: 'condition', name: 'Did they open the app?', details: { condition: 'App opened within 2 days of push', yes_path: 'End journey — customer re-engaged', no_path: 'Send discount email' } },
        { order: 4, type: 'email', name: 'Discount Offer Email', details: { subject: 'A little something for you — 10% off your next bill', body_summary: 'Personalized email with 10% discount code, expiring in 7 days. Includes link to TELUS app.', channel: 'email' } },
        { order: 5, type: 'end', name: 'End', details: {} }
      ],
      settings: { re_entry: true, re_entry_wait: '60 days', timezone: 'America/Toronto', capping: '1 message per channel per week' },
      ajo_notes: [
        'Create "Inactive 30+ Days" segment in AEP before publishing — requires app open event tracking',
        'Ensure push consent is checked before entry (use Profile attribute: push_opted_in = true)',
        'The 10% discount code needs to be set up in AJO Offers before linking to the email',
        'Set journey capping to avoid overlapping with other TELUS campaigns'
      ]
    };
  }

  if (desc.includes('welcome') || desc.includes('new subscriber') || desc.includes('new user')) {
    return {
      name: 'New Subscriber Welcome Series',
      description: 'Onboard new subscribers with a 3-step email series over 7 days.',
      trigger: { type: 'event', name: 'subscription_created', details: 'Real-time event: customer completes subscription sign-up' },
      audience: 'New TELUS subscribers in first 7 days',
      steps: [
        { order: 1, type: 'email', name: 'Welcome Email', details: { subject: 'Welcome to TELUS — here\'s how to get started', body_summary: 'Warm welcome, account setup checklist, link to My TELUS app download, 24/7 support info', channel: 'email' } },
        { order: 2, type: 'wait', name: 'Wait 3 days', details: { duration: '3 days' } },
        { order: 3, type: 'email', name: 'Tips & Features Email', details: { subject: 'Get the most out of your TELUS plan', body_summary: 'Top 5 features, how to manage your account online, international roaming options', channel: 'email' } },
        { order: 4, type: 'wait', name: 'Wait 4 days', details: { duration: '4 days' } },
        { order: 5, type: 'email', name: 'Feedback Request', details: { subject: 'How\'s your TELUS experience so far?', body_summary: 'Brief satisfaction survey (1-click NPS), offer to connect with a support advisor if score < 7', channel: 'email' } },
        { order: 6, type: 'end', name: 'End', details: {} }
      ],
      settings: { re_entry: false, re_entry_wait: 'N/A', timezone: 'America/Toronto', capping: 'Max 3 emails in 7 days' },
      ajo_notes: [
        'Trigger event "subscription_created" must be configured as an AJO event source in Administration > Events',
        'Email templates must be created in AJO Content Library before journey is published',
        'Set profile merge policy to ensure new profiles are available within seconds of signup',
        'Add unsubscribe footer to all emails — required by CASL'
      ]
    };
  }

  if (desc.includes('cart') || desc.includes('abandon')) {
    return {
      name: 'Abandoned Cart Recovery',
      description: 'Recover abandoned carts with an SMS reminder followed by an email offer.',
      trigger: { type: 'event', name: 'cart_abandoned', details: 'Event: cart_abandoned fired after 60 min of inactivity with items in cart' },
      audience: 'Customers who added items to cart but did not complete purchase',
      steps: [
        { order: 1, type: 'wait', name: 'Wait 1 hour', details: { duration: '1 hour' } },
        { order: 2, type: 'sms', name: 'Cart Reminder SMS', details: { subject: 'N/A', body_summary: 'You left something behind! Complete your order at telus.com/cart — items reserved for 24 hrs.', channel: 'sms' } },
        { order: 3, type: 'wait', name: 'Wait 23 hours', details: { duration: '23 hours' } },
        { order: 4, type: 'condition', name: 'Did they purchase?', details: { condition: 'purchase_completed event received', yes_path: 'End — purchase made', no_path: 'Send recovery email with offer' } },
        { order: 5, type: 'email', name: 'Recovery Email with Offer', details: { subject: 'Last chance — your cart is about to expire + a special offer inside', body_summary: 'Cart contents reminder with images, 5% discount code valid for 48 hours, one-click return to cart', channel: 'email' } },
        { order: 6, type: 'end', name: 'End', details: {} }
      ],
      settings: { re_entry: true, re_entry_wait: '7 days', timezone: 'America/Toronto', capping: 'Max 1 cart recovery per week' },
      ajo_notes: [
        'SMS requires customer has provided consent — filter on sms_opted_in profile attribute',
        'cart_abandoned and purchase_completed events must be streaming into AEP via Web SDK or mobile SDK',
        'The 5% discount offer needs to be configured in AJO Offer Decisioning',
        'Test with a seed list before going live — SMS costs apply per send'
      ]
    };
  }

  // Generic fallback
  return {
    name: 'Custom Marketing Journey',
    description: description.substring(0, 100),
    trigger: { type: 'event', name: 'customer_action', details: 'Trigger based on customer behaviour event' },
    audience: 'Targeted TELUS customer segment',
    steps: [
      { order: 1, type: 'email', name: 'Initial Outreach', details: { subject: 'Personalized subject line', body_summary: 'Personalized message body based on customer profile and context', channel: 'email' } },
      { order: 2, type: 'wait', name: 'Wait for response', details: { duration: '3 days' } },
      { order: 3, type: 'condition', name: 'Engagement check', details: { condition: 'Did customer engage with message?', yes_path: 'End — goal achieved', no_path: 'Send follow-up push notification' } },
      { order: 4, type: 'push', name: 'Follow-up Push', details: { subject: 'Follow-up reminder', body_summary: 'Brief push notification to re-prompt action', channel: 'push' } },
      { order: 5, type: 'end', name: 'End', details: {} }
    ],
    settings: { re_entry: true, re_entry_wait: '30 days', timezone: 'America/Toronto', capping: 'Max 2 messages per week' },
    ajo_notes: [
      'Define your trigger event in AJO Administration > Events before publishing',
      'Build your audience segment in AEP Segmentation before activating',
      'Review message content with compliance team before going live',
      'Set up A/B test variant for subject lines to optimise performance'
    ]
  };
}

// POST /api/preview-journey — returns a brief outline (not full JSON) so the
// marketer can confirm audience, exclusions, and channel strategy before committing.
app.post('/api/preview-journey', async (req, res) => {
  const { description } = req.body;
  if (!description?.trim()) return res.status(400).json({ error: 'Description required.' });

  const previewPrompt = `You are a TELUS AJO journey design assistant. Given a customer experience description, return a brief journey outline so the marketer can confirm direction before full generation.

IMPORTANT: Always respond with valid JSON only — no markdown, no explanation.

Return exactly this structure:
{
  "journey_title": "Proposed short journey name",
  "trigger": "What real-time event or audience entry starts this journey",
  "audience": "Specific customer group who will enter (be precise)",
  "exclusions": ["Who to exclude — e.g. customers with open support tickets", "customers without CASL consent"],
  "channels": ["email", "push", "sms"],
  "bilingual": true,
  "casl_note": "One sentence on how CASL consent is gated in this journey",
  "sms_timing_note": "If SMS used: confirm 12pm-6pm PT send window will be enforced",
  "step_summary": [
    "1. CASL consent check — exit if no consent",
    "2. [Next step]"
  ],
  "estimated_steps": 8,
  "key_question": "One clarifying question that would make this journey design better"
}`;

  try {
    const message = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
      max_tokens: 1024,
      system: previewPrompt,
      messages: [{ role: 'user', content: `Preview this TELUS journey:\n\n${description}` }]
    });

    const raw = message.content[0].text;
    let preview;
    try { preview = JSON.parse(raw); }
    catch { preview = JSON.parse(raw.replace(/^```(?:json)?\n?|\n?```$/g, '').trim()); }
    res.json({ preview });
  } catch (err) {
    console.error('Preview error:', err.message);
    res.status(500).json({ error: `Preview failed: ${err.message}` });
  }
});

app.post('/api/generate-journey', async (req, res) => {
  // audience, exclusions, refinement_notes are optional — supplied by v2 UI after preview step
  const { description, audience, exclusions, refinement_notes } = req.body;

  if (!description?.trim()) {
    return res.status(400).json({ error: 'Please provide a journey description.' });
  }

  // Build the user message — append any v2 refinements if provided
  let userMessage = `Create an AJO journey for this request:\n\n${description}`;
  if (audience)          userMessage += `\n\nTarget audience (confirmed by marketer): ${audience}`;
  if (exclusions)        userMessage += `\nExclusions (confirmed by marketer): ${exclusions}`;
  if (refinement_notes)  userMessage += `\nAdditional notes from marketer: ${refinement_notes}`;

  try {
    const message = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
      max_tokens: 4096,
      system: await buildSystemPrompt(),
      messages: [{ role: 'user', content: userMessage }]
    });

    // Warn if Claude hit the token limit (response was truncated)
    if (message.stop_reason === 'max_tokens') {
      console.warn('Warning: Claude response was truncated (hit max_tokens). Consider raising the limit.');
    }

    const raw = message.content[0].text;
    let journey;
    try {
      journey = JSON.parse(raw);
    } catch {
      // Strip markdown code fences if present
      const cleaned = raw.replace(/^```(?:json)?\n?|\n?```$/g, '').trim();
      try {
        journey = JSON.parse(cleaned);
      } catch (parseErr) {
        console.error('JSON parse failed. stop_reason:', message.stop_reason);
        console.error('Raw response length:', raw.length, 'chars');
        console.error('Raw response tail:', raw.slice(-200));
        throw new Error(`Claude returned invalid JSON (stop_reason: ${message.stop_reason}). Raw length: ${raw.length} chars.`);
      }
    }

    res.json({ journey });
  } catch (err) {
    console.error('Claude API error:', err.status, err.message);
    res.status(500).json({ error: `Claude API error: ${err.message}` });
  }
});

// ─── AJO Token Cache ──────────────────────────────────────────────────────────
let ajoTokenCache = null;

async function getAJOToken() {
  if (ajoTokenCache && ajoTokenCache.expiresAt > Date.now()) return ajoTokenCache.token;
  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: process.env.AJO_CLIENT_ID,
    client_secret: process.env.AJO_CLIENT_SECRET,
    scope: 'AdobeID,openid,read_organizations,additional_info.projectedProductContext,session,cjm.suppression_service.client.all',
  });
  const res = await axios.post('https://ims-na1.adobelogin.com/ims/token/v3', params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  ajoTokenCache = { token: res.data.access_token, expiresAt: Date.now() + (res.data.expires_in * 1000) - 60000 };
  return ajoTokenCache.token;
}

function getAJOHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    'x-api-key': process.env.AJO_CLIENT_ID,
    'x-gw-ims-org-id': process.env.AJO_ORG_ID,
    'x-sandbox-name': process.env.AJO_SANDBOX_NAME || 'telusprod',
    'Content-Type': 'application/json',
  };
}

// POST /api/create-ajo-journey — sends the spec to AJO authoring API
app.post('/api/create-ajo-journey', async (req, res) => {
  const { journey } = req.body;
  if (!journey) return res.status(400).json({ error: 'No journey spec provided.' });

  try {
    const { mapToAJOPayload } = require('./ajo-mapper');
    const { payload, warnings } = mapToAJOPayload(journey);

    const token = await getAJOToken();
    const headers = getAJOHeaders(token);

    const ajoRes = await axios.post('https://journey.adobe.io/authoring/journeys', {
      name: payload.name,
      description: payload.description,
      timezoneId: payload.timezoneId,
      authoringFormatVersion: '1.0',
    }, { headers });

    const journeyId = ajoRes.data.createdElement?.uid || ajoRes.data.uid || ajoRes.data.id;

    // PUT to set state: draft and carry all required fields
    await axios.put(`https://journey.adobe.io/authoring/journeys/${journeyId}`, {
      name: payload.name,
      description: payload.description,
      timezoneId: payload.timezoneId,
      authoringFormatVersion: '1.0',
      state: 'draft',
    }, { headers });

    const sandbox = process.env.AJO_SANDBOX_NAME || 'telusprod';
    const orgShort = (process.env.AJO_ORG_ID || '').split('@')[0];

    // Deep-link to journeys list in correct org + sandbox
    const ajoUrl = `https://experience.adobe.com/#/@${orgShort}/sname:${sandbox}/journey-optimizer/journeys`;

    res.json({
      success: true,
      journeyId,
      journeyName: journey.name,
      ajoUrl,
      sandbox,
      warnings,
      note: 'Journey container created. It will appear in AJO once "Manage Journeys" permission is granted to the API service account — open the Adobe support ticket to expedite this.',
      message: `Journey "${journey.name}" created in AJO (state: draft). Open Journey Optimizer → Journeys to find it.`
    });

  } catch (err) {
    console.error('AJO create error:', err.response?.status, err.response?.data || err.message);
    res.status(500).json({ error: `Failed to create journey in AJO: ${err.response?.data?.message || err.message}` });
  }
});

// GET /api/aep-status — shows what's live vs static in the current cache
app.get('/api/aep-status', async (req, res) => {
  const { getLiveData } = require('./aep-enrichment');
  const live = await getLiveData();
  res.json({
    segments:  { source: live?.segments  ? 'live' : 'static', count: live?.segments?.length  ?? 0 },
    journeys:  { source: live?.journeys  ? 'live' : 'n/a',    count: live?.journeys?.length   ?? 0 },
    datasets:  { source: live?.datasets  ? 'live' : 'static', count: live?.datasets?.length   ?? 0 },
    fetchedAt: live?.fetchedAt || null,
    errors:    live?.errors    || [],
  });
});

// POST /api/aep-refresh — forces a fresh pull from AEP/AJO, bypassing the cache
app.post('/api/aep-refresh', async (req, res) => {
  const { refreshCache } = require('./aep-enrichment');
  console.log('[AEP] Manual refresh requested from UI');
  const live = await refreshCache();
  res.json({
    segments:  { source: live?.segments  ? 'live' : 'static', count: live?.segments?.length  ?? 0 },
    journeys:  { source: live?.journeys  ? 'live' : 'n/a',    count: live?.journeys?.length   ?? 0 },
    datasets:  { source: live?.datasets  ? 'live' : 'static', count: live?.datasets?.length   ?? 0 },
    fetchedAt: live?.fetchedAt || null,
    errors:    live?.errors    || [],
  });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`\nAJO Journey Builder running at http://localhost:${PORT}`);
  console.log('Open that URL in your browser.\n');

  // Warm the AEP cache in the background so the first generate request is fast
  const { getLiveData } = require('./aep-enrichment');
  getLiveData().then(() => console.log('[AEP] Cache warm-up complete.\n'))
               .catch(err => console.warn('[AEP] Cache warm-up failed:', err.message));
});
