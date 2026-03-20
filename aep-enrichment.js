/**
 * aep-enrichment.js
 * Pulls live data from AEP and AJO APIs to enrich Claude's system prompt.
 *
 * What it fetches:
 *   - Real AEP audience segments (replaces static list in telus-config.js)
 *   - Existing AJO journeys (so Claude knows what's already built)
 *   - AEP dataset names (what data streams exist in the platform)
 *
 * Cache: data is fetched on first use and refreshed every CACHE_TTL_MS.
 * Fallback: if any API call fails, static telus-config.js data is used instead.
 */

require('dotenv').config();
const axios = require('axios');

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const AJO_ORG    = process.env.AJO_ORG_ID;
const AJO_KEY    = process.env.AJO_CLIENT_ID;
const AJO_SECRET = process.env.AJO_CLIENT_SECRET;
const AJO_SBX    = process.env.AJO_SANDBOX_NAME || 'telusprod';
const IMS_URL    = 'https://ims-na1.adobelogin.com/ims/token/v3';

// ─── Token management ──────────────────────────────────────────────────────────
let _tokenCache = null;

async function getToken() {
  if (_tokenCache && _tokenCache.expiresAt > Date.now()) return _tokenCache.token;

  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: AJO_KEY,
    client_secret: AJO_SECRET,
    scope: 'AdobeID,openid,read_organizations,additional_info.projectedProductContext,session,cjm.suppression_service.client.all',
  });

  const res = await axios.post(IMS_URL, params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });

  _tokenCache = {
    token: res.data.access_token,
    expiresAt: Date.now() + (res.data.expires_in * 1000) - 60000,
  };
  return _tokenCache.token;
}

function aepHeaders(token, extraAccept) {
  return {
    Authorization: `Bearer ${token}`,
    'x-api-key': AJO_KEY,
    'x-gw-ims-org-id': AJO_ORG,
    'x-sandbox-name': AJO_SBX,
    Accept: extraAccept || 'application/json',
    'Content-Type': 'application/json',
  };
}

// ─── Fetchers ──────────────────────────────────────────────────────────────────

async function fetchSegments(token) {
  const res = await axios.get(
    'https://platform.adobe.io/data/core/ups/segment/definitions',
    { headers: aepHeaders(token), params: { limit: 100 } }
  );
  const raw = res.data.segments || [];
  return raw.map(s => ({
    name: s.name,
    id: s.id,
    description: s.description || '',
  }));
}

async function fetchJourneys(token) {
  const res = await axios.get(
    'https://journey.adobe.io/authoring/journeys',
    { headers: aepHeaders(token), params: { limit: 200 } }
  );
  const raw = res.data.results || [];
  return raw.map(j => ({
    name: j.name,
    uid: j.uid,
    state: j.state || 'unknown',
  }));
}

async function fetchDatasets(token) {
  const res = await axios.get(
    'https://platform.adobe.io/data/foundation/catalog/dataSets',
    { headers: aepHeaders(token), params: { limit: 100 } }
  );
  // Filter out AJO system datasets, test datasets, and snapshot exports
  const EXCLUDE = /^(AJO |JO|Adhoc|Profile-Snapshot|Profile Export|Segmentdefinition-Snapshot|AOOutput|identityMap|untitled|tvTest|testing |Test profile)/i;
  const EXCLUDE_EXACT = new Set(['Journeys', 'Journey Inbound', 'Journey Step Events', 'JOtestmode']);
  return Object.values(res.data)
    .map(ds => ds.name || ds.title)
    .filter(name => name && !EXCLUDE.test(name) && !EXCLUDE_EXACT.has(name))
    .sort();
}

// ─── Cache ────────────────────────────────────────────────────────────────────
let _cache = null;
let _cacheTime = 0;
let _refreshing = false;

async function refreshCache() {
  if (_refreshing) return;
  _refreshing = true;

  const result = { segments: null, journeys: null, datasets: null, fetchedAt: new Date().toISOString(), errors: [] };

  try {
    const token = await getToken();

    const [seg, jrn, ds] = await Promise.allSettled([
      fetchSegments(token),
      fetchJourneys(token),
      fetchDatasets(token),
    ]);

    if (seg.status === 'fulfilled') {
      result.segments = seg.value;
      console.log(`[AEP] ✓ Segments: ${seg.value.length} loaded`);
    } else {
      result.errors.push(`segments: ${seg.reason?.message}`);
      console.warn('[AEP] ✗ Segments failed:', seg.reason?.message);
    }

    if (jrn.status === 'fulfilled') {
      result.journeys = jrn.value;
      console.log(`[AEP] ✓ Journeys: ${jrn.value.length} loaded`);
    } else {
      result.errors.push(`journeys: ${jrn.reason?.message}`);
      console.warn('[AEP] ✗ Journeys failed:', jrn.reason?.message);
    }

    if (ds.status === 'fulfilled') {
      result.datasets = ds.value;
      console.log(`[AEP] ✓ Datasets: ${ds.value.length} loaded`);
    } else {
      result.errors.push(`datasets: ${ds.reason?.message}`);
      console.warn('[AEP] ✗ Datasets failed:', ds.reason?.message);
    }

  } catch (err) {
    result.errors.push(`auth: ${err.message}`);
    console.warn('[AEP] ✗ Auth failed:', err.message);
  }

  _cache = result;
  _cacheTime = Date.now();
  _refreshing = false;
  return result;
}

/**
 * Returns enriched live data. Always resolves — falls back to null fields on failure.
 * Triggers a background refresh when cache is stale.
 */
async function getLiveData() {
  const stale = Date.now() - _cacheTime > CACHE_TTL_MS;

  if (!_cache) {
    // First call — wait for data
    await refreshCache();
  } else if (stale) {
    // Stale — refresh in background, return current cache immediately
    refreshCache();
  }

  return _cache;
}

/**
 * Merges live AEP data with static telus-config.js.
 * Live data takes precedence where available; static config is the fallback.
 */
async function getEnrichedConfig(staticConfig) {
  const live = await getLiveData();

  return {
    // Segments: use live AEP data if available, fall back to static
    segments: live?.segments?.length ? live.segments : staticConfig.segments,
    segmentsSource: live?.segments?.length ? 'live' : 'static',

    // Events: always static (no live event schema API available with current creds)
    events: staticConfig.events,
    eventsSource: 'static',

    // Offers: always static (offer API needs additional permissions)
    offers: staticConfig.offers,
    offersSource: 'static',

    // Rules, brand, channels: always static
    rules: staticConfig.rules,
    brand: staticConfig.brand,
    channels: staticConfig.channels,

    // Live extras
    existingJourneys: live?.journeys || [],
    datasets: live?.datasets || [],

    // Meta
    fetchedAt: live?.fetchedAt || null,
    errors: live?.errors || [],
  };
}

module.exports = { getLiveData, getEnrichedConfig, refreshCache };
