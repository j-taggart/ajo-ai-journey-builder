/**
 * telus-config.js
 * TELUS-specific configuration for the AJO Journey Builder.
 *
 * This file defines what actually exists in TELUS's AJO/AEP environment
 * so Claude only generates journeys using real assets.
 *
 * UPDATE THIS FILE as new segments, events, and templates are created in AJO.
 */

module.exports = {

  // ─── Audience Segments ──────────────────────────────────────────────────
  // Segments defined in AEP Segmentation. Use the exact names as they appear
  // in AJO so the marketer can find them when building the journey.
  segments: [
    { name: 'Mobility - Inactive 30 Days',      id: 'SEG-MOB-001', description: 'Mobility customers with no app open in last 30 days, push opted-in' },
    { name: 'Mobility - Inactive 60 Days',      id: 'SEG-MOB-002', description: 'Mobility customers with no app open in last 60 days' },
    { name: 'Mobility - Bill Overdue 5 Days',   id: 'SEG-MOB-003', description: 'Mobility customers with unpaid bill 5+ days past due date' },
    { name: 'Mobility - Bill Overdue 15 Days',  id: 'SEG-MOB-004', description: 'Mobility customers with unpaid bill 15+ days past due, escalation risk' },
    { name: 'Mobility - Upgrade Eligible',      id: 'SEG-MOB-005', description: 'Mobility customers eligible for device or plan upgrade in next 30 days' },
    { name: 'Mobility - New Subscriber 7 Days', id: 'SEG-MOB-006', description: 'New mobility customers within first 7 days of activation' },
    { name: 'Mobility - Prepaid Low Balance',   id: 'SEG-MOB-007', description: 'Prepaid customers with balance below $10' },
    { name: 'Mobility - Roaming Enabled',       id: 'SEG-MOB-008', description: 'Customers with active international roaming add-on' },
    { name: 'Home - New Internet Subscriber',   id: 'SEG-HOME-001', description: 'New home internet customers within first 14 days' },
    { name: 'Home - Service Disruption Affected', id: 'SEG-HOME-002', description: 'Home customers in an area with active service disruption' },
    { name: 'Home - Modem Offline 24h',         id: 'SEG-HOME-003', description: 'Home internet customers with modem offline for 24+ hours' },
    { name: 'Home - Contract Expiring 60 Days', id: 'SEG-HOME-004', description: 'Home services customers with contract expiring within 60 days' },
    { name: 'All - High Value Customers',       id: 'SEG-ALL-001', description: 'Customers with ARPU above $150/month across all TELUS products' },
    { name: 'All - At Risk Churn',              id: 'SEG-ALL-002', description: 'Customers with high churn propensity score (model-driven)' },
    { name: 'All - NPS Detractors',             id: 'SEG-ALL-003', description: 'Customers who scored 0-6 in last NPS survey' },
  ],

  // ─── Events ─────────────────────────────────────────────────────────────
  // Real-time events streaming into AEP. Use the schema name exactly.
  events: [
    { name: 'App Opened',             schema: 'telus.mobile.app_open',          description: 'Fired when customer opens My TELUS mobile app' },
    { name: 'Bill Viewed',            schema: 'telus.billing.bill_viewed',       description: 'Customer views their bill in app or web' },
    { name: 'Payment Made',           schema: 'telus.billing.payment_completed', description: 'Customer completes a bill payment' },
    { name: 'Payment Failed',         schema: 'telus.billing.payment_failed',    description: 'Customer payment attempt fails' },
    { name: 'Plan Upgraded',          schema: 'telus.account.plan_upgraded',     description: 'Customer upgrades their mobility or home plan' },
    { name: 'Plan Downgraded',        schema: 'telus.account.plan_downgraded',   description: 'Customer downgrades their plan' },
    { name: 'Chat Initiated',         schema: 'telus.support.chat_started',      description: 'Customer starts a live chat session' },
    { name: 'Support Call Ended',     schema: 'telus.support.call_completed',    description: 'Customer support call ends' },
    { name: 'Account Created',        schema: 'telus.account.account_created',   description: 'New TELUS account activated' },
    { name: 'Push Notification Clicked', schema: 'telus.engagement.push_clicked', description: 'Customer taps a push notification' },
    { name: 'Email Opened',           schema: 'telus.engagement.email_opened',   description: 'Customer opens a TELUS marketing email' },
    { name: 'Email Clicked',          schema: 'telus.engagement.email_clicked',  description: 'Customer clicks a link in a TELUS email' },
    { name: 'Offer Redeemed',         schema: 'telus.offers.offer_redeemed',     description: 'Customer redeems a discount or promotional offer' },
    { name: 'Roaming Activated',      schema: 'telus.mobility.roaming_activated', description: 'Customer activates international roaming' },
    { name: 'Modem Offline',          schema: 'telus.home.modem_offline',        description: 'Home modem goes offline (streaming event from network)' },
    { name: 'Modem Online',           schema: 'telus.home.modem_online',         description: 'Home modem comes back online' },
  ],

  // ─── Channels ───────────────────────────────────────────────────────────
  channels: {
    push: {
      enabled: true,
      consentAttribute: 'profile.consents.marketing.push.val == "y"',
      note: 'Requires push opt-in. Delivered via My TELUS app (iOS + Android).'
    },
    email: {
      enabled: true,
      consentAttribute: 'profile.consents.marketing.email.val == "y"',
      note: 'CASL consent required. From: noreply@telus.com. Max 3 per week per customer.'
    },
    sms: {
      enabled: true,
      consentAttribute: 'profile.consents.marketing.sms.val == "y"',
      note: 'CASL consent required. Short code: 55555. Send window: 12:00 PM–6:00 PM Pacific Time only — add Wait Until 12pm PT if outside window.'
    }
  },

  // ─── Business Rules ──────────────────────────────────────────────────────
  rules: [
    'CASL consent is required for all email and SMS sends — always check consent before any outbound message',
    'No marketing messages between 9:00 PM and 8:00 AM Eastern Time',
    'Maximum 3 marketing touches per customer per week across all channels',
    'Bill-related and service disruption messages are transactional — CASL consent not required',
    'Push notifications require My TELUS app install AND push permission granted on device',
    'Always include unsubscribe option in emails (CASL compliance)',
    'Business customers (SMB/Enterprise): restrict sends to 8 AM–6 PM ET, Monday–Friday',
    'Do not send promotional messages to customers with active support tickets (check: open_ticket = true)',
    'High-value customers (ARPU > $150) must be reviewed by team lead before journey goes live',
    'SMS and MMS send window: 12:00 PM – 6:00 PM Pacific Time ONLY — always add a time-of-day condition gate before any SMS/MMS step; if outside window, use Wait Until 12pm PT',
  ],

  // ─── Brand Voice ────────────────────────────────────────────────────────
  brand: {
    tone: 'Friendly, clear, and helpful. Never pushy or alarmist. TELUS is a people-first brand.',
    dos: [
      'Use the customer\'s first name in subject lines where possible',
      'Lead with the benefit to the customer, not the product feature',
      'Keep SMS under 160 characters',
      'Use "we" language — TELUS speaks as a team',
    ],
    donts: [
      'Do not use urgency tactics like "Act NOW" or "Limited time!!!"',
      'Do not mention competitor names',
      'Do not use all-caps',
      'Do not make pricing promises without checking current offer validity',
    ],
    signOff: 'The TELUS Team',
    emailFrom: 'TELUS <noreply@telus.com>',
    smsShortCode: '55555',
  },

  // ─── Offer Catalog ───────────────────────────────────────────────────────
  // Offers configured in AJO Offer Decisioning
  offers: [
    { name: '10% Bill Discount',     id: 'OFFER-001', description: '10% off next month\'s bill, single use, 30-day expiry' },
    { name: 'Free Month of HBO',     id: 'OFFER-002', description: 'One free month of Optik TV HBO add-on' },
    { name: '$50 Device Credit',     id: 'OFFER-003', description: '$50 device credit on next upgrade, mobility customers only' },
    { name: 'Free Roaming Week',     id: 'OFFER-004', description: '7 days of free Easy Roam — Canada/US/Mexico' },
    { name: 'Speed Upgrade 30 Days', id: 'OFFER-005', description: 'Free internet speed tier upgrade for 30 days' },
  ],

  // ─── Sandbox & AJO Settings ─────────────────────────────────────────────
  ajo: {
    sandbox: 'telusprod',
    timezone: 'America/Toronto',
    defaultCapping: '3 messages per customer per week',
    defaultReEntryWait: '30 days',
  }
};
