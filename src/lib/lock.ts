import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * App lock: a PIN (stored only as a salted, iterated SHA-256 hash in the Android
 * Keystore-backed secure store) plus optional fingerprint/face unlock.
 * Settings live in the secure store, not the database, so backups never carry them.
 */
const K = {
  hash: 'mb_lock_hash',
  salt: 'mb_lock_salt',
  len: 'mb_lock_len',
  bio: 'mb_lock_biometric',
  fails: 'mb_lock_fails',
  until: 'mb_lock_until',
};

const ITERATIONS = 2000;
export const MAX_ATTEMPTS = 5;
/** Lock again after the app has been in the background this long. */
export const GRACE_MS = 30_000;

const available = Platform.OS !== 'web';

async function get(key: string) {
  return available ? SecureStore.getItemAsync(key) : null;
}
async function set(key: string, value: string) {
  if (available) await SecureStore.setItemAsync(key, value);
}
async function del(key: string) {
  if (available) await SecureStore.deleteItemAsync(key);
}

async function hashPin(pin: string, salt: string): Promise<string> {
  let h = `${salt}:${pin}`;
  for (let i = 0; i < ITERATIONS; i++) h = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}${h}`);
  return h;
}

export async function lockEnabled(): Promise<boolean> {
  return (await get(K.hash)) != null;
}

export async function pinLength(): Promise<number> {
  return Number((await get(K.len)) ?? 4);
}

export async function setPin(pin: string) {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 digits.');
  const salt = Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
  await set(K.salt, salt);
  await set(K.hash, await hashPin(pin, salt));
  await set(K.len, String(pin.length));
  await del(K.fails);
  await del(K.until);
}

export async function disableLock() {
  await Promise.all(Object.values(K).map(del));
}

/** Seconds left in a lockout after too many wrong PINs (0 = can try). */
export async function lockoutRemaining(): Promise<number> {
  const until = Number((await get(K.until)) ?? 0);
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

export type PinResult = { ok: true } | { ok: false; attemptsLeft: number; lockedForSec: number };

export async function verifyPin(pin: string): Promise<PinResult> {
  const wait = await lockoutRemaining();
  if (wait > 0) return { ok: false, attemptsLeft: 0, lockedForSec: wait };
  const [hash, salt] = await Promise.all([get(K.hash), get(K.salt)]);
  if (!hash || !salt) return { ok: true };
  if ((await hashPin(pin, salt)) === hash) {
    await del(K.fails);
    return { ok: true };
  }
  const fails = Number((await get(K.fails)) ?? 0) + 1;
  await set(K.fails, String(fails));
  if (fails >= MAX_ATTEMPTS) {
    // Each further round of failures locks out for longer: 30s, 60s, 120s, … up to 15 min.
    const rounds = Math.floor(fails / MAX_ATTEMPTS);
    const sec = Math.min(900, 30 * 2 ** (rounds - 1));
    await set(K.until, String(Date.now() + sec * 1000));
    return { ok: false, attemptsLeft: 0, lockedForSec: sec };
  }
  return { ok: false, attemptsLeft: MAX_ATTEMPTS - fails, lockedForSec: 0 };
}

export async function biometricAvailable(): Promise<boolean> {
  if (!available) return false;
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

export async function biometricEnabled(): Promise<boolean> {
  return (await get(K.bio)) === '1' && (await biometricAvailable());
}

export async function setBiometricEnabled(on: boolean) {
  if (on) await set(K.bio, '1');
  else await del(K.bio);
}

/** Shows the system fingerprint/face prompt. PIN stays the fallback in our own screen. */
export async function authenticateBiometric(): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock MoneyBunny',
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
      biometricsSecurityLevel: 'strong',
    });
    if (r.success) await del(K.fails);
    return r.success;
  } catch {
    return false;
  }
}
