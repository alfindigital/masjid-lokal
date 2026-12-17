/**
 * Application version written into every backup envelope (TECH_SPEC §2.2 `appVersion`).
 * Must equal package.json `version` (tests/unit/backup-view.test.ts); bump both together.
 */
export const APP_VERSION = '2.0.0-alpha.1';
