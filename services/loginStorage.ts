// Supabase owns the session format, expiry and token refresh. Keep existing
// persistent sessions readable and keep new unchecked sign-ins tab-local.
const emailKey = 'hris.remembered-email';
const memory = new Map<string, string>();
let pendingLogin: Set<string> | undefined;

function read(store: 'localStorage' | 'sessionStorage', key: string) {
  try { return window[store].getItem(key); } catch { return null; }
}

function remove(store: 'localStorage' | 'sessionStorage', key: string) {
  try { window[store].removeItem(key); } catch { /* Browser storage disabled. */ }
}

export const loginStorage = {
  getItem(key: string) {
    return memory.get(key) ?? read('sessionStorage', key) ?? read('localStorage', key);
  },
  setItem(key: string, value: string) {
    // Keep credentials tab-local until the HRIS profile and permissions pass.
    pendingLogin?.add(key);
    const persistent = !pendingLogin && read('sessionStorage', key) === null && !memory.has(key);
    memory.delete(key);
    if (persistent) {
      try {
        window.localStorage.setItem(key, value);
        remove('sessionStorage', key);
        return;
      } catch { /* Fall back to this tab. */ }
    }
    remove('localStorage', key);
    try { window.sessionStorage.setItem(key, value); }
    catch { memory.set(key, value); }
  },
  removeItem(key: string) {
    memory.delete(key);
    remove('sessionStorage', key);
    remove('localStorage', key);
  },
};

export const rememberedEmail = () => read('localStorage', emailKey) ?? '';
export const forgetEmail = () => remove('localStorage', emailKey);

export async function withLoginPreference<T>(remember: boolean, email: string, signIn: () => Promise<T>) {
  if (pendingLogin) throw new Error('Sign-in is already in progress.');
  const writes = pendingLogin = new Set<string>();
  try {
    const result = await signIn();
    if (result) {
      if (remember) {
        try {
          for (const key of writes) {
            const value = memory.get(key) ?? read('sessionStorage', key);
            if (value === null) continue;
            window.localStorage.setItem(key, value);
            remove('sessionStorage', key);
            memory.delete(key);
          }
          window.localStorage.setItem(emailKey, email.trim().toLowerCase());
        } catch { /* Keep the tab session when persistent storage is unavailable. */ }
      } else forgetEmail();
    }
    return result;
  } finally {
    pendingLogin = undefined;
  }
}
