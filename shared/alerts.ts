/** Storage key and vocabulary of the alert read model (scripts/seed-alerts.mjs, get-alerts RPC). */
export const ALERTS_KEY = 'alerts:v1';
export const ALERTS_SCHEMA_VERSION = 1;
export const ALERT_KINDS = ['strike', 'clash', 'maritime', 'outage', 'policy'] as const;
export const ALERT_STATUSES = ['confirmed', 'likely', 'single', 'party-only', 'contradicted', 'expired'] as const;
export type AlertKind = typeof ALERT_KINDS[number];
export type AlertStatus = typeof ALERT_STATUSES[number];
