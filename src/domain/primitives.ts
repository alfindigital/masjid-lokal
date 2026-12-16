import { IMPORT_COMMAND_ID_MAX } from './limits';

// Scalar validators shared by the dataset validator and the commands
// (TECH_SPEC §2.1, §4). Pure functions; the device clock is never read.

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const IMPORT_COMMAND = /^csv:[0-9a-f]{64}:[1-9][0-9]*$/;
const LOCAL_DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const UTC_TIMESTAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const MEANINGFUL = /[\p{L}\p{N}]/u;

/** Lowercase UUID v4; uppercase is refused so one id cannot have two spellings. */
export function isUuidV4(value: string): boolean {
  return UUID_V4.test(value);
}

/** Interactive command id (UUID v4) or import command id `csv:<sha256hex>:<rowNumber>`. */
export function isCommandId(value: string): boolean {
  if (isUuidV4(value)) return true;
  return value.length <= IMPORT_COMMAND_ID_MAX && IMPORT_COMMAND.test(value);
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Business date YYYY-MM-DD that exists in the Gregorian calendar. */
export function isLocalDate(value: string): boolean {
  const match = LOCAL_DATE.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Metadata timestamp in canonical `Date.prototype.toISOString` UTC form. */
export function isUtcTimestamp(value: string): boolean {
  if (!UTC_TIMESTAMP.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

/** Character count in code points, so emoji count as one character. */
export function textLength(value: string): number {
  return Array.from(value).length;
}

/** A reason needs at least one letter or digit, not only spaces or punctuation. */
export function isMeaningfulReason(value: string): boolean {
  return MEANINGFUL.test(value);
}
