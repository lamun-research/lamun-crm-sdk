/** Minimal synchronous key/value storage (localStorage-compatible). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

/** localStorage when usable (it throws in some private modes / sandboxed iframes), else memory. */
export function defaultStorage(): StorageLike {
  try {
    const ls = globalThis.localStorage;
    const k = '__lamun_crm_test__';
    ls.setItem(k, '1');
    ls.removeItem(k);
    return ls;
  } catch {
    return memoryStorage();
  }
}

/** Swallows storage write errors (quota, disabled storage). */
export function safe(s: StorageLike): StorageLike {
  return {
    getItem: (k) => {
      try {
        return s.getItem(k);
      } catch {
        return null;
      }
    },
    setItem: (k, v) => {
      try {
        s.setItem(k, v);
      } catch {
        /* ignore */
      }
    },
    removeItem: (k) => {
      try {
        s.removeItem(k);
      } catch {
        /* ignore */
      }
    },
  };
}

/** URL-safe random id, `[A-Za-z0-9_-]`, from crypto.getRandomValues when present. */
export function randomId(length = 32): string {
  const a = new Uint8Array(length);
  const c = globalThis.crypto;
  if (c && c.getRandomValues) c.getRandomValues(a);
  else for (let i = 0; i < length; i++) a[i] = (Math.random() * 256) | 0;
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let s = '';
  for (let i = 0; i < length; i++) s += abc[a[i] & 63]; // 256 % 64 == 0: unbiased
  return s;
}
