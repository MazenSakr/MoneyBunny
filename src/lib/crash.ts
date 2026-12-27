import type { DB } from '../services/core';
import { getSetting, setSetting } from '../services/core';

interface ErrorUtilsShape {
  getGlobalHandler: () => (error: Error, isFatal?: boolean) => void;
  setGlobalHandler: (h: (error: Error, isFatal?: boolean) => void) => void;
}

/**
 * Remembers the last JavaScript crash (message, stack, screen) so the next launch can
 * show it. Native crashes can't be caught here; for those the device's logs are needed.
 */
export function installCrashRecorder(db: DB, currentPath: () => string) {
  const EU = (globalThis as unknown as { ErrorUtils?: ErrorUtilsShape }).ErrorUtils;
  if (!EU) return;
  const previous = EU.getGlobalHandler();
  EU.setGlobalHandler((error, isFatal) => {
    try {
      setSetting(
        db,
        'lastCrash',
        JSON.stringify({ at: new Date().toISOString(), fatal: !!isFatal, path: currentPath(), message: String(error?.message ?? error), stack: String(error?.stack ?? '').slice(0, 4000) }),
      );
    } catch {
      // never let the recorder itself fail
    }
    previous(error, isFatal);
  });
}

export function takeLastCrash(db: DB): { at: string; fatal: boolean; path: string; message: string; stack: string } | null {
  const raw = getSetting(db, 'lastCrash');
  if (!raw) return null;
  setSetting(db, 'lastCrash', '');
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
