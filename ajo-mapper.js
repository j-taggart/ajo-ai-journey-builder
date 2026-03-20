/**
 * ajo-mapper.js
 * Maps Claude's journey spec JSON → AJO Authoring API payload format.
 *
 * API endpoint: POST https://journey.adobe.io/authoring/journeys
 * Docs: https://developer.adobe.com/journey-optimizer-apis/
 *
 * Notes:
 * - Creates the journey shell + entry configuration
 * - Maps steps to AJO node types where possible
 * - Some details (template IDs, offer IDs) require manual wiring in the AJO UI
 *   until the full offer/template APIs are integrated
 */

const config = require('./telus-config');
const { v4: uuidv4 } = require('uuid');

// ─── Entry type mapping ──────────────────────────────────────────────────────
function mapEntryType(trigger) {
  const type = trigger?.type?.toLowerCase();
  if (type === 'api' || type === 'apitriggered') return 'apiTriggered';
  if (type === 'segment')                         return 'segment';
  if (type === 'event')                           return 'event';
  return 'apiTriggered'; // safe default
}

// ─── Parse wait duration string → milliseconds ────────────────────────────────
function parseDurationMs(durationStr) {
  if (!durationStr) return 86400000; // default 1 day
  const str = durationStr.toLowerCase();
  const num = parseFloat(str);
  if (str.includes('minute'))  return num * 60 * 1000;
  if (str.includes('hour'))    return num * 60 * 60 * 1000;
  if (str.includes('day'))     return num * 24 * 60 * 60 * 1000;
  if (str.includes('week'))    return num * 7 * 24 * 60 * 60 * 1000;
  return 86400000;
}

// ─── Find matching TELUS segment by name (fuzzy) ─────────────────────────────
function findSegment(name) {
  if (!name) return null;
  const lower = name.toLowerCase();
  return config.segments.find(s =>
    s.name.toLowerCase().includes(lower) ||
    lower.includes(s.name.toLowerCase().split(' - ')[1]?.toLowerCase() || '')
  ) || null;
}

// ─── Find matching TELUS event by name (fuzzy) ───────────────────────────────
function findEvent(name) {
  if (!name) return null;
  const lower = name.toLowerCase();
  return config.events.find(e =>
    e.name.toLowerCase().includes(lower) ||
    lower.includes(e.schema.toLowerCase())
  ) || null;
}

// ─── Map a single step to an AJO node ────────────────────────────────────────
function mapStepToNode(step) {
  const nodeId = `node_${step.order}_${uuidv4().slice(0, 8)}`;
  const d = step.details || {};

  const base = {
    id: nodeId,
    order: step.order,
    name: step.name,
    _specType: step.type,  // kept for reference, not sent to API
  };

  switch (step.type) {
    case 'email':
      return {
        ...base,
        type: 'EmailAction',
        emailConfig: {
          subject: d.subject || '(Set subject in AJO)',
          bodySummary: d.body_summary || '',
          fromAddress: config.brand.emailFrom,
          // templateId: null  — link to AJO Content Library template manually
        },
        consentCheck: config.channels.email.consentAttribute,
      };

    case 'push':
      return {
        ...base,
        type: 'PushAction',
        pushConfig: {
          title: d.subject || step.name,
          body: d.body_summary || '',
          // templateId: null — link to AJO push template manually
        },
        consentCheck: config.channels.push.consentAttribute,
      };

    case 'sms':
      return {
        ...base,
        type: 'SmsAction',
        smsConfig: {
          body: d.body_summary || '',
          shortCode: config.brand.smsShortCode,
        },
        consentCheck: config.channels.sms.consentAttribute,
      };

    case 'wait':
      return {
        ...base,
        type: 'Wait',
        waitConfig: {
          durationMs: parseDurationMs(d.duration),
          durationLabel: d.duration || '1 day',
          waitType: 'duration', // 'duration' | 'until' | 'event'
        },
      };

    case 'condition':
      return {
        ...base,
        type: 'Condition',
        conditionConfig: {
          expression: d.condition || 'Define condition in AJO',
          yesPath: d.yes_path || '',
          noPath: d.no_path || '',
        },
      };

    case 'end':
      return { ...base, type: 'End' };

    default:
      return { ...base, type: 'CustomAction', note: `Unknown step type: ${step.type}` };
  }
}

// ─── Build edges between sequential nodes ─────────────────────────────────────
function buildEdges(nodes) {
  const edges = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const from = nodes[i];
    const to   = nodes[i + 1];
    if (from.type === 'Condition') {
      // Condition nodes fork — create yes/no edges
      edges.push({ id: uuidv4(), from: from.id, to: to.id, label: 'yes' });
      // No-path edge points to end (or next available node)
      const endNode = nodes.find(n => n.type === 'End');
      if (endNode) {
        edges.push({ id: uuidv4(), from: from.id, to: endNode.id, label: 'no' });
      }
    } else {
      edges.push({ id: uuidv4(), from: from.id, to: to.id });
    }
  }
  return edges;
}

// ─── Main mapper function ─────────────────────────────────────────────────────
function mapToAJOPayload(spec) {
  const trigger  = spec.trigger || {};
  const settings = spec.settings || {};
  const steps    = spec.steps   || [];

  // Match trigger to real TELUS assets
  const matchedSegment = trigger.type === 'segment' ? findSegment(trigger.name) : null;
  const matchedEvent   = trigger.type === 'event'   ? findEvent(trigger.name)   : null;

  // Build entry configuration
  const entry = {
    type: mapEntryType(trigger),
    ...(matchedSegment && { segmentId: matchedSegment.id, segmentName: matchedSegment.name }),
    ...(matchedEvent   && { eventSchema: matchedEvent.schema, eventName: matchedEvent.name }),
    reEntranceEnabled: settings.re_entry !== false,
    reEntranceWaitMs:  settings.re_entry_wait
      ? parseDurationMs(settings.re_entry_wait)
      : parseDurationMs(config.ajo.defaultReEntryWait),
  };

  // Map steps to nodes
  const nodes = steps.map(mapStepToNode);
  const edges = buildEdges(nodes);

  // Final AJO API payload
  const payload = {
    name:        spec.name || 'Untitled Journey',
    description: `${spec.description || ''}\n\nAudience: ${spec.audience || ''}\n\nAuto-generated by AJO Journey Builder`,
    timezoneId:  settings.timezone || config.ajo.timezone,
    entry,
    nodes,
    edges,
    // Metadata for reference in AJO UI
    metadata: {
      generatedBy: 'AJO Journey Builder POC',
      generatedAt: new Date().toISOString(),
      telusSandbox: config.ajo.sandbox,
      originalSpec: spec,
    },
  };

  return {
    payload,
    warnings: buildWarnings(spec, matchedSegment, matchedEvent, nodes),
  };
}

// ─── Warnings for things that need manual wiring ─────────────────────────────
function buildWarnings(spec, matchedSegment, matchedEvent, nodes) {
  const warnings = [];

  if (spec.trigger?.type === 'segment' && !matchedSegment) {
    warnings.push(`Segment "${spec.trigger.name}" not found in TELUS config — create it in AEP Segmentation first and add it to telus-config.js`);
  }
  if (spec.trigger?.type === 'event' && !matchedEvent) {
    warnings.push(`Event "${spec.trigger.name}" not found in TELUS config — configure it in AJO Administration > Events first`);
  }

  const messageNodes = nodes.filter(n => ['EmailAction', 'PushAction', 'SmsAction'].includes(n.type));
  if (messageNodes.length > 0) {
    warnings.push(`${messageNodes.length} message step(s) need templates linked in AJO Content Library before publishing`);
  }

  const conditionNodes = nodes.filter(n => n.type === 'Condition');
  if (conditionNodes.length > 0) {
    warnings.push(`${conditionNodes.length} condition(s) need expressions configured in the AJO journey canvas`);
  }

  return warnings;
}

module.exports = { mapToAJOPayload };
