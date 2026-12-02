// Cryptographic Salted SHA-256 PIN Service
// PINs are never stored in plain text in localStorage.

const MAIN_PIN_HASH = 'c4cab7a55eaa37cba8c74601d08aa7d6daf6d8423987dc187a7ab48dace315a9';
const MAIN_PIN_SALT = '_eco_aventura_salt_2026';

const ADMIN_PIN_SALT = '_eco_aventura_admin_caja_salt_2026';
const DEFAULT_ADMIN_PIN_HASH = '81fc68a78b1067ffed9ac9d78c201eaea11f18235f12c7d8b4e7513c657885ac';

const STORAGE_KEY_ADMIN_PIN_HASH = 'rentflow_admin_pin_hash_v1';
export const SESSION_KEY_MAIN_PIN = 'rentflow_pin_authorized';
export const SESSION_KEY_ADMIN_PIN = 'rentflow_admin_pin_authorized';

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoder = new TextEncoder();
    const data = encoder.encode(input);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic hash only for non-HTTPS LAN dev environments where SubtleCrypto is absent
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(16, '0');
}

export async function verifyMainPin(enteredPin: string): Promise<boolean> {
  try {
    const hashHex = await sha256Hex(enteredPin + MAIN_PIN_SALT);
    return hashHex === MAIN_PIN_HASH;
  } catch (e) {
    console.error('Error verifying main PIN:', e);
    return false;
  }
}

export async function verifyAdminPin(enteredPin: string): Promise<boolean> {
  try {
    const enteredHash = await sha256Hex(enteredPin + ADMIN_PIN_SALT);
    const storedHash = localStorage.getItem(STORAGE_KEY_ADMIN_PIN_HASH);
    return enteredHash === (storedHash || DEFAULT_ADMIN_PIN_HASH);
  } catch (e) {
    console.error('Error verifying admin PIN:', e);
    return false;
  }
}

export async function updateAdminPin(
  currentPin: string,
  newPin: string
): Promise<{ ok: boolean; error?: string }> {
  if (!/^\d{4}$/.test(newPin)) {
    return { ok: false, error: 'El nuevo PIN debe tener exactamente 4 dígitos numéricos.' };
  }
  const currentValid = await verifyAdminPin(currentPin);
  if (!currentValid) {
    return { ok: false, error: 'El PIN actual de Caja y Métricas es incorrecto.' };
  }
  const nextHash = await sha256Hex(newPin + ADMIN_PIN_SALT);
  localStorage.setItem(STORAGE_KEY_ADMIN_PIN_HASH, nextHash);
  return { ok: true };
}
