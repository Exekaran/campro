import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { ProjectBackupFile } from '../export/projectBackup.ts';

const AUTH_STORAGE_KEY = 'drishti-auth-v2';

export interface AuthSession {
  id: string;
  mode: 'account' | 'google' | 'guest';
  provider: 'local' | 'google' | 'guest';
  name: string;
  email: string | null;
  company: string;
  avatarUrl: string | null;
  signedInAt: string;
}

export interface CloudProjectMeta {
  id: string;
  name: string;
  client_name: string;
  camera_count: number;
  wall_count: number;
  updated_at: string;
}

export interface StoredAuthUser {
  id: string;
  name: string;
  email: string;
  company: string;
  provider?: 'local' | 'google';
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface AuthState {
  session: AuthSession | null;
  users: StoredAuthUser[];
  rememberMe: boolean;
  backendOnline: boolean;
  googleOAuthConfigured: boolean;
  authChecked: boolean;
  savedProjects: CloudProjectMeta[];
  activeCloudProjectId: string | null;
  cloudSaving: boolean;
  lastCloudSyncAt: string | null;

  bootstrapSession: () => Promise<void>;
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
  signInWithGoogle: (input: {
    credential?: string;
    email?: string;
    name?: string;
    sub?: string;
    avatarUrl?: string;
    company?: string;
    remember?: boolean;
  }) => Promise<{ ok: true; session: AuthSession } | { ok: false; error: string }>;
  continueAsGuest: (guestName?: string) => AuthSession;
  signOut: () => Promise<void>;

  setActiveCloudProjectId: (id: string | null) => void;
  refreshCloudProjects: () => Promise<CloudProjectMeta[]>;
  saveCloudProject: (
    payload: ProjectBackupFile,
    explicitId?: string | null
  ) => Promise<{ ok: true; project: CloudProjectMeta } | { ok: false; error: string }>;
  loadCloudProject: (projectId: string) => Promise<ProjectBackupFile | null>;
  deleteCloudProject: (projectId: string) => Promise<boolean>;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fallbackDigestHex(input: string): string {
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

function backendUserToSession(u: {
  id: string;
  name: string;
  email: string;
  company?: string;
  provider?: 'local' | 'google';
  avatarUrl?: string | null;
}): AuthSession {
  const provider = u.provider === 'google' ? 'google' : 'local';
  return {
    id: u.id,
    mode: provider === 'google' ? 'google' : 'account',
    provider,
    name: u.name,
    email: u.email,
    company: u.company || 'Independent Security Integrator',
    avatarUrl: u.avatarUrl ?? null,
    signedInAt: new Date().toISOString(),
  };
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
      // Ignore storage quota errors
    }
  },
  removeItem: (name) => {
    memoryFallback.delete(name);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Ignore removal errors
    }
  },
};

async function apiJson<T>(
  path: string,
  init?: RequestInit
): Promise<{ ok: true; status: number; data: T } | { ok: false; status: number; error: string }> {
  const res = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    return { ok: false, status: res.status, error: data.error || `HTTP ${res.status}` };
  }
  return { ok: true, status: res.status, data };
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      session: null,
      users: [],
      rememberMe: true,
      backendOnline: false,
      googleOAuthConfigured: Boolean(
        typeof import.meta !== 'undefined' &&
          (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GOOGLE_CLIENT_ID
      ),
      authChecked: false,
      savedProjects: [],
      activeCloudProjectId: null,
      cloudSaving: false,
      lastCloudSyncAt: null,

      bootstrapSession: async () => {
        if (typeof window === 'undefined') {
          set({ authChecked: true });
          return;
        }
        try {
          const [healthRes, meRes] = await Promise.all([
            fetch('/api/health', { credentials: 'include' }),
            fetch('/api/auth/me', { credentials: 'include' }),
          ]);
          if (healthRes.ok && meRes.ok) {
            const health = (await healthRes.json()) as { googleConfigured?: boolean };
            const me = (await meRes.json()) as {
              user: {
                id: string;
                name: string;
                email: string;
                company?: string;
                provider?: 'local' | 'google';
                avatarUrl?: string | null;
              } | null;
            };
            const current = get().session;
            const nextSession =
              current?.mode === 'guest'
                ? current
                : me.user
                ? backendUserToSession(me.user)
                : null;
            set({
              backendOnline: true,
              googleOAuthConfigured:
                Boolean(health.googleConfigured) || get().googleOAuthConfigured,
              session: nextSession,
              authChecked: true,
            });
            return;
          }
        } catch {
          // Backend unreachable (e.g. offline/static mode); fall back cleanly
        }
        set({ backendOnline: false, authChecked: true });
      },

      signIn: async (email, password, remember = true) => {
        const cleanEmail = normalizeEmail(email);
        if (!cleanEmail || !isValidEmail(cleanEmail)) {
          return { ok: false, error: 'Please enter a valid email address.' };
        }
        if (!password) {
          return { ok: false, error: 'Please enter your password.' };
        }

        if (typeof window !== 'undefined') {
          try {
            const res = await apiJson<{ user: Parameters<typeof backendUserToSession>[0] }>(
              '/api/auth/login',
              {
                method: 'POST',
                body: JSON.stringify({ email: cleanEmail, password, rememberMe: remember }),
              }
            );
            if (res.ok) {
              const session = backendUserToSession(res.data.user);
              set({
                session,
                rememberMe: remember,
                backendOnline: true,
                activeCloudProjectId: null,
              });
              return { ok: true, session };
            }
            if (res.status < 500) {
              return { ok: false, error: res.error };
            }
          } catch {
            // Fall back to offline browser credential check when backend is offline
          }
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
          provider: 'local',
          name: user.name,
          email: user.email,
          company: user.company,
          avatarUrl: null,
          signedInAt: new Date().toISOString(),
        };
        set({ session, rememberMe: remember, activeCloudProjectId: null });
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

        if (typeof window !== 'undefined') {
          try {
            const res = await apiJson<{ user: Parameters<typeof backendUserToSession>[0] }>(
              '/api/auth/register',
              {
                method: 'POST',
                body: JSON.stringify({
                  name: trimmedName,
                  company: trimmedCompany,
                  email: cleanEmail,
                  password,
                  rememberMe: remember,
                }),
              }
            );
            if (res.ok) {
              const session = backendUserToSession(res.data.user);
              set({
                session,
                rememberMe: remember,
                backendOnline: true,
                savedProjects: [],
                activeCloudProjectId: null,
              });
              return { ok: true, session };
            }
            if (res.status < 500) {
              return { ok: false, error: res.error };
            }
          } catch {
            // Fall back to offline registration when backend is unreachable
          }
        }

        if (get().users.some((u) => u.email === cleanEmail)) {
          return { ok: false, error: 'An account with this email already exists. Sign in instead.' };
        }
        const salt = createRandomSalt();
        const passwordHash = await hashPassword(password, salt);
        const newUser: StoredAuthUser = {
          id: `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: trimmedName,
          email: cleanEmail,
          company: trimmedCompany || 'Independent Security Integrator',
          provider: 'local',
          salt,
          passwordHash,
          createdAt: new Date().toISOString(),
        };
        const session: AuthSession = {
          id: newUser.id,
          mode: 'account',
          provider: 'local',
          name: newUser.name,
          email: newUser.email,
          company: newUser.company,
          avatarUrl: null,
          signedInAt: new Date().toISOString(),
        };
        set((s) => ({
          users: [...s.users, newUser],
          session,
          rememberMe: remember,
          activeCloudProjectId: null,
        }));
        return { ok: true, session };
      },

      signInWithGoogle: async ({
        credential,
        email = '',
        name = '',
        sub,
        avatarUrl,
        company = '',
        remember = true,
      }) => {
        const cleanEmail = normalizeEmail(email);
        if (!credential && (!cleanEmail || !isValidEmail(cleanEmail))) {
          return { ok: false, error: 'Please select or enter a valid Google email address.' };
        }

        if (typeof window !== 'undefined') {
          try {
            const res = await apiJson<{ user: Parameters<typeof backendUserToSession>[0] }>(
              '/api/auth/google',
              {
                method: 'POST',
                body: JSON.stringify({
                  credential,
                  email: cleanEmail,
                  name: name.trim(),
                  sub,
                  avatarUrl,
                  company: company.trim(),
                  rememberMe: remember,
                }),
              }
            );
            if (res.ok) {
              const session = backendUserToSession(res.data.user);
              set({
                session,
                rememberMe: remember,
                backendOnline: true,
                activeCloudProjectId: null,
              });
              return { ok: true, session };
            }
            if (res.status < 500) {
              return { ok: false, error: res.error };
            }
          } catch {
            // Fall back to offline Google profile session if backend is unreachable
          }
        }

        if (!cleanEmail) {
          return { ok: false, error: 'Backend server is required to verify Google token.' };
        }
        const resolvedName = name.trim() || cleanEmail.split('@')[0];
        const userId = `usr-g-${cleanEmail.replace(/[^a-z0-9]/g, '-')}`;
        const session: AuthSession = {
          id: userId,
          mode: 'google',
          provider: 'google',
          name: resolvedName,
          email: cleanEmail,
          company: company.trim() || 'Google Workspace Integrator',
          avatarUrl: avatarUrl ?? null,
          signedInAt: new Date().toISOString(),
        };
        set({ session, rememberMe: remember, activeCloudProjectId: null });
        return { ok: true, session };
      },

      continueAsGuest: (guestName = 'Guest Integrator') => {
        // Guest sessions stay strictly ephemeral in memory — zero disk or backend persistence.
        const session: AuthSession = {
          id: `guest-${Date.now().toString(36)}`,
          mode: 'guest',
          provider: 'guest',
          name: guestName.trim() || 'Guest Integrator',
          email: null,
          company: 'Temporary Guest Session (Unsaved)',
          avatarUrl: null,
          signedInAt: new Date().toISOString(),
        };
        set({
          session,
          rememberMe: false,
          savedProjects: [],
          activeCloudProjectId: null,
          lastCloudSyncAt: null,
        });
        return session;
      },

      signOut: async () => {
        set({
          session: null,
          savedProjects: [],
          activeCloudProjectId: null,
          lastCloudSyncAt: null,
        });
        if (typeof window !== 'undefined') {
          try {
            await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
          } catch {
            // Ignore network failures on logout
          }
        }
      },

      setActiveCloudProjectId: (activeCloudProjectId) => set({ activeCloudProjectId }),

      refreshCloudProjects: async () => {
        const session = get().session;
        if (!session || session.mode === 'guest' || typeof window === 'undefined') {
          set({ savedProjects: [] });
          return [];
        }
        try {
          const res = await apiJson<{ projects: CloudProjectMeta[] }>('/api/projects');
          if (res.ok) {
            set({ savedProjects: res.data.projects, backendOnline: true });
            return res.data.projects;
          }
        } catch {
          // Offline mode keeps local user cache only
        }
        return get().savedProjects;
      },

      saveCloudProject: async (payload, explicitId) => {
        const session = get().session;
        if (!session || session.mode === 'guest') {
          return {
            ok: false,
            error: 'Guest sessions do not save project data. Sign in to save securely.',
          };
        }
        if (typeof window === 'undefined') {
          return { ok: false, error: 'Window unavailable.' };
        }
        set({ cloudSaving: true });
        try {
          const id = explicitId !== undefined ? explicitId : get().activeCloudProjectId;
          const res = await apiJson<{ project: CloudProjectMeta }>('/api/projects', {
            method: 'POST',
            body: JSON.stringify({
              id: id || undefined,
              name: payload.projectName,
              clientName: payload.clientName,
              payload,
            }),
          });
          if (!res.ok) {
            set({ cloudSaving: false });
            return { ok: false, error: res.error };
          }
          const saved = res.data.project;
          set((s) => ({
            cloudSaving: false,
            backendOnline: true,
            activeCloudProjectId: saved.id,
            lastCloudSyncAt: saved.updated_at,
            savedProjects: [saved, ...s.savedProjects.filter((p) => p.id !== saved.id)],
          }));
          return { ok: true, project: saved };
        } catch {
          set({ cloudSaving: false });
          return { ok: false, error: 'Backend server unavailable — changes cached locally.' };
        }
      },

      loadCloudProject: async (projectId) => {
        const session = get().session;
        if (!session || session.mode === 'guest' || typeof window === 'undefined') return null;
        try {
          const res = await apiJson<{ project: { id: string; payload: ProjectBackupFile } }>(
            `/api/projects/${encodeURIComponent(projectId)}`
          );
          if (res.ok) {
            set({ activeCloudProjectId: res.data.project.id });
            return res.data.project.payload;
          }
        } catch {
          // Ignore unreachable backend
        }
        return null;
      },

      deleteCloudProject: async (projectId) => {
        const session = get().session;
        if (!session || session.mode === 'guest' || typeof window === 'undefined') return false;
        try {
          const res = await apiJson<{ ok: boolean }>(
            `/api/projects/${encodeURIComponent(projectId)}`,
            { method: 'DELETE' }
          );
          if (res.ok) {
            set((s) => ({
              savedProjects: s.savedProjects.filter((p) => p.id !== projectId),
              activeCloudProjectId:
                s.activeCloudProjectId === projectId ? null : s.activeCloudProjectId,
            }));
            return true;
          }
        } catch {
          // Ignore error
        }
        return false;
      },
    }),
    {
      name: AUTH_STORAGE_KEY,
      storage: createJSONStorage(() => safeAuthStorage),
      // Never persist Guest sessions to browser storage
      partialize: (state) => ({
        users: state.users,
        rememberMe: state.rememberMe,
        session:
          state.session && state.session.mode !== 'guest' && state.rememberMe
            ? state.session
            : null,
      }),
    }
  )
);
