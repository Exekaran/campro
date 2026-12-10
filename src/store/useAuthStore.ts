import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';

const AUTH_STORAGE_KEY = 'drishti-auth-v1';
const SESSION_STORAGE_KEY = 'drishti-auth-session-v1';

export interface AuthSession {
  id: string;
  mode: 'account' | 'guest';
  name: string;
  email: string | null;
  company: string;
  signedInAt: string;
}

export interface StoredAuthUser {
  id: string;
  name: string;
  email: string;
  company: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface AuthState {
  session: AuthSession | null;
  users: StoredAuthUser[];
  rememberMe: boolean;

  signIn: (
    email: string,
    password: string,
    remember?: boolean
  ) => Promise<{ ok: true; session: AuthSession } | { ok: false; error: string }>;
  register: (input: {
    name: string;
    company?: string;
    email: string;
    password: string;
    remember?: boolean;
  }) => Promise<{ ok: true; session: AuthSession } | { ok: false; error: string }>;
  continueAsGuest: (guestName?: string) => AuthSession;
  signOut: () => void;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fallbackDigestHex(input: string): string {
  // Deterministic 256-bit mixing fallback when WebCrypto subtle is unavailable (e.g., insecure HTTP IP context)
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    for (let j = 0; j < h.length; j++) {
      h[j] = Math.imul(h[j] ^ (ch + j * 31 + i), 0x45d9f3b) >>> 0;
      h[j] = ((h[j] << 13) | (h[j] >>> 19)) >>> 0;
    }
  }
  return h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const payload = `${salt}:${password}`;
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return `sha256:${bytesToHex(new Uint8Array(digest))}`;
  }
  return `mix256:${fallbackDigestHex(payload)}`;
}

function createRandomSalt(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const arr = new Uint8Array(12);
    globalThis.crypto.getRandomValues(arr);
    return bytesToHex(arr);
  }
  return Math.random().toString(36).slice(2, 14);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const memoryFallback = new Map<string, string>();

const safeAuthStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === 'undefined') return memoryFallback.get(name) ?? null;
    try {
      return window.localStorage.getItem(name);
    } catch {
      return memoryFallback.get(name) ?? null;
    }
  },
  setItem: (name, value) => {
    memoryFallback.set(name, value);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  },
  removeItem: (name) => {
    memoryFallback.delete(name);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Ignore storage removal errors
    }
  },
};

function readTransientSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    return parsed && typeof parsed.id === 'string' && parsed.mode ? parsed : null;
  } catch {
    return null;
  }
}

function writeTransientSession(session: AuthSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      session: readTransientSession(),
      users: [],
      rememberMe: true,

      signIn: async (email, password, remember = true) => {
        const cleanEmail = normalizeEmail(email);
        if (!cleanEmail || !isValidEmail(cleanEmail)) {
          return { ok: false, error: 'Please enter a valid email address.' };
        }
        if (!password) {
          return { ok: false, error: 'Please enter your password.' };
        }

        const user = get().users.find((u) => u.email === cleanEmail);
        if (!user) {
          return {
            ok: false,
            error: 'No account found for this email. Create an account or Continue with Guest.',
          };
        }

        const computed = await hashPassword(password, user.salt);
        if (computed !== user.passwordHash) {
          return { ok: false, error: 'Incorrect password. Please try again.' };
        }

        const session: AuthSession = {
          id: user.id,
          mode: 'account',
          name: user.name,
          email: user.email,
          company: user.company,
          signedInAt: new Date().toISOString(),
        };

        writeTransientSession(session);
        set({ session, rememberMe: remember });
        return { ok: true, session };
      },

      register: async ({ name, company = '', email, password, remember = true }) => {
        const trimmedName = name.trim();
        const trimmedCompany = company.trim();
        const cleanEmail = normalizeEmail(email);

        if (trimmedName.length < 2) {
          return { ok: false, error: 'Please enter your full name (at least 2 characters).' };
        }
        if (!cleanEmail || !isValidEmail(cleanEmail)) {
          return { ok: false, error: 'Please enter a valid work or personal email.' };
        }
        if (password.length < 6) {
          return { ok: false, error: 'Password must be at least 6 characters long.' };
        }

        const exists = get().users.some((u) => u.email === cleanEmail);
        if (exists) {
          return { ok: false, error: 'An account with this email already exists. Sign in instead.' };
        }

        const salt = createRandomSalt();
        const passwordHash = await hashPassword(password, salt);
        const userId = `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

        const newUser: StoredAuthUser = {
          id: userId,
          name: trimmedName,
          email: cleanEmail,
          company: trimmedCompany || 'Independent Security Integrator',
          salt,
          passwordHash,
          createdAt: new Date().toISOString(),
        };

        const session: AuthSession = {
          id: newUser.id,
          mode: 'account',
          name: newUser.name,
          email: newUser.email,
          company: newUser.company,
          signedInAt: new Date().toISOString(),
        };

        writeTransientSession(session);
        set((s) => ({
          users: [...s.users, newUser],
          session,
          rememberMe: remember,
        }));
        return { ok: true, session };
      },

      continueAsGuest: (guestName = 'Guest Integrator') => {
        const session: AuthSession = {
          id: `guest-${Date.now().toString(36)}`,
          mode: 'guest',
          name: guestName.trim() || 'Guest Integrator',
          email: null,
          company: 'Guest Workspace',
          signedInAt: new Date().toISOString(),
        };
        writeTransientSession(session);
        set({ session, rememberMe: false });
        return session;
      },

      signOut: () => {
        writeTransientSession(null);
        set({ session: null });
      },
    }),
    {
      name: AUTH_STORAGE_KEY,
      storage: createJSONStorage(() => safeAuthStorage),
      partialize: (state) => ({
        users: state.users,
        rememberMe: state.rememberMe,
        session: state.rememberMe ? state.session : null,
      }),
    }
  )
);
