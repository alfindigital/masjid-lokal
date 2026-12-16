// Canonical limits: PRODUCT_SPEC §1.2/§3.6 and TECH_SPEC §4.

/** Absolute cap of every posting and every aggregate balance, in rupiah. */
export const MAX_RUPIAH = 1_000_000_000_000;

export const NAME_MAX = 100;
export const PUBLIC_NOTE_MAX = 250;
export const PRIVATE_NOTE_MAX = 500;
export const REASON_MAX = 500;
export const IMPORT_COMMAND_ID_MAX = 96;

export const MIB = 1024 * 1024;
/** Intake quota: income/expense/transfer with replacesId=null. */
export const REGULAR_TRANSACTION_QUOTA = 10_000;
/** Whole serialized backup cap. */
export const BACKUP_MAX_BYTES = 20 * MIB;
/** From this size on, new intake stops so corrections keep the remaining reserve. */
export const INTAKE_BYTE_LIMIT = 18 * MIB;
export const CSV_MAX_BYTES = 5 * MIB;
/** Capacity warnings at 80% and 95% of the intake budget (integer percent). */
export const CAPACITY_WARNING_PERCENT = 80;
export const CAPACITY_CRITICAL_PERCENT = 95;
/**
 * Bytes reserved for the BackupEnvelope wrapper around the dataset JSON
 * (format, schemaVersion, appVersion, exportedAt). Assumes compact JSON.
 */
export const ENVELOPE_RESERVE_BYTES = 1024;
