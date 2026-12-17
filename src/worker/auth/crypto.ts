const ENCODER = new TextEncoder();

export const PBKDF2_ITERATIONS = 100_000;
export const PASSWORD_SALT_BYTES = 16;
export const PASSWORD_HASH_BITS = 256;
export const TOKEN_BYTES = 32;

const HEX_PATTERN = /^[0-9a-f]+$/;

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  const lower = hex.toLowerCase();
  if (lower.length === 0 || lower.length % 2 !== 0 || !HEX_PATTERN.test(lower)) {
    return null;
  }
  const bytes = new Uint8Array(lower.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(lower.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function randomToken(): string {
  return bytesToHex(randomBytes(TOKEN_BYTES));
}

export function newId(): string {
  return crypto.randomUUID();
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.byteLength ^ b.byteLength;
  const maxLen = Math.max(a.byteLength, b.byteLength);
  for (let i = 0; i < maxLen; i += 1) {
    const aByte = a[i] ?? 0;
    const bByte = b[i] ?? 0;
    diff |= aByte ^ bByte;
  }
  return diff === 0;
}

export async function sha256Hex(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', ENCODER.encode(raw));
  return bytesToHex(new Uint8Array(digest));
}

export async function hashPassword(
  password: string,
  saltInput?: Uint8Array,
): Promise<{ hashHex: string; saltHex: string }> {
  const salt = saltInput === undefined ? randomBytes(PASSWORD_SALT_BYTES) : new Uint8Array(saltInput);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    ENCODER.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    PASSWORD_HASH_BITS,
  );
  return {
    hashHex: bytesToHex(new Uint8Array(derived)),
    saltHex: bytesToHex(salt),
  };
}

export async function verifyPassword(
  password: string,
  storedHashHex: string,
  storedSaltHex: string,
): Promise<boolean> {
  const storedHash = hexToBytes(storedHashHex);
  const storedSalt = hexToBytes(storedSaltHex);
  if (storedHash === null || storedSalt?.byteLength !== PASSWORD_SALT_BYTES) {
    return false;
  }
  const computed = await hashPassword(password, storedSalt);
  const computedHash = hexToBytes(computed.hashHex);
  if (computedHash === null) return false;
  return timingSafeEqual(computedHash, storedHash);
}
