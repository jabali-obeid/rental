// Cryptographic Salted SHA-256 PIN Service
// PINs are never stored in plain text.
// El PIN de Caja y Métricas se guarda en Supabase (tabla app_settings) para que
// un cambio hecho en un dispositivo valga en todos. Si nunca se cambió, es 1234.
// localStorage solo guarda una copia para cuando no hay conexión.
import { getSupabase } from './supabaseClient';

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

const ADMIN_PIN_SETTING_KEY = 'admin_pin_hash';

type OnlineHash =
  | { status: 'ok'; hash: string | null } // null = nunca se cambió online
  | { status: 'unavailable'; reason: 'not_configured' | 'missing_table' | 'error' };

async function fetchOnlineAdminPinHash(): Promise<OnlineHash> {
  const supabase = getSupabase();
  if (!supabase) return { status: 'unavailable', reason: 'not_configured' };
  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', ADMIN_PIN_SETTING_KEY)
      .maybeSingle();
    if (error) {
      const missing = error.code === '42P01' || error.code === 'PGRST205';
      return { status: 'unavailable', reason: missing ? 'missing_table' : 'error' };
    }
    return { status: 'ok', hash: data?.value ?? null };
  } catch {
    return { status: 'unavailable', reason: 'error' };
  }
}

async function getCurrentAdminPinHash(): Promise<string> {
  const online = await fetchOnlineAdminPinHash();
  if (online.status === 'ok') {
    // Lo que está online manda: se actualiza la copia local
    if (online.hash) localStorage.setItem(STORAGE_KEY_ADMIN_PIN_HASH, online.hash);
    else localStorage.removeItem(STORAGE_KEY_ADMIN_PIN_HASH);
    return online.hash || DEFAULT_ADMIN_PIN_HASH;
  }
  // Sin conexión: última copia conocida, o el PIN por defecto
  return localStorage.getItem(STORAGE_KEY_ADMIN_PIN_HASH) || DEFAULT_ADMIN_PIN_HASH;
}

export async function verifyAdminPin(enteredPin: string): Promise<boolean> {
  try {
    const enteredHash = await sha256Hex(enteredPin + ADMIN_PIN_SALT);
    return enteredHash === (await getCurrentAdminPinHash());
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
  const supabase = getSupabase();
  if (!supabase) {
    return {
      ok: false,
      error: 'Para cambiar el PIN en todos los dispositivos, primero conectá la base de datos (Supabase) en Configuración.',
    };
  }
  const online = await fetchOnlineAdminPinHash();
  if (online.status !== 'ok') {
    return {
      ok: false,
      error:
        online.reason === 'missing_table'
          ? 'Falta crear la tabla app_settings en Supabase. Ejecutá supabase_schema.sql y volvé a intentar.'
          : 'No hay conexión con la base de datos. Probá de nuevo cuando haya internet.',
    };
  }
  const currentHash = await sha256Hex(currentPin + ADMIN_PIN_SALT);
  if (currentHash !== (online.hash || DEFAULT_ADMIN_PIN_HASH)) {
    return { ok: false, error: 'El PIN actual de Caja y Métricas es incorrecto.' };
  }
  const nextHash = await sha256Hex(newPin + ADMIN_PIN_SALT);
  const { error } = await supabase.from('app_settings').upsert({
    key: ADMIN_PIN_SETTING_KEY,
    value: nextHash,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    return { ok: false, error: 'No se pudo guardar el PIN en la base de datos. Probá de nuevo.' };
  }
  localStorage.setItem(STORAGE_KEY_ADMIN_PIN_HASH, nextHash);
  return { ok: true };
}
