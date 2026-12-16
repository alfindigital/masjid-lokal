// Stable UUID v4 constants for fixtures. Each id ends in a distinct hex suffix:
// 0x001-0x0ff masters/book, 0x100-0x1ff entries, 0x200-0x2ff command ids,
// 0x10000+ bulk entries, 0x40000+ bulk command ids.

/** Deterministic lowercase UUID v4 (version nibble 4, variant 8). */
export function testUuid(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffffffff) throw new Error(`bad test id ${String(n)}`);
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

export const BOOK_ID = testUuid(0x001);
export const OPERATIONAL_ID = testUuid(0x002);
export const BUILDING_ID = testUuid(0x003);
export const CASH_ID = testUuid(0x004);
export const BANK_ID = testUuid(0x005);
export const DONATION_ID = testUuid(0x006);
export const MAINTENANCE_ID = testUuid(0x007);

export const BOOK_COMMAND_ID = testUuid(0x200);
export const OPENING_ID = testUuid(0x101);
export const OPENING_COMMAND_ID = testUuid(0x201);
