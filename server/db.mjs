import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.join(__dirname, 'data');

export function resolveSecret(dataDir = DEFAULT_DATA_DIR) {
  if (process.env.DRISHTI_AUTH_SECRET?.trim()) {
    return process.env.DRISHTI_AUTH_SECRET.trim();
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const secretFile = path.join(dataDir, '.secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  return generated;
}

export function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyPasswordScrypt(password, salt, expectedHex) {
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signSessionToken(uid, secret, ttlSeconds = 60 * 60 * 24 * 30) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({ uid, iat: nowSec, exp: nowSec + ttlSeconds }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'string') return null;
    if (typeof parsed.exp === 'number' && parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function serializePublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    company: row.company || 'Independent Security Integrator',
    provider: row.provider === 'google' ? 'google' : 'local',
    avatarUrl: row.avatar_url || null,
    createdAt: row.created_at,
  };
}

export function createDrishtiDatabase(dbPath = process.env.DRISHTI_DB_PATH) {
  const resolvedPath =
    dbPath || path.join(DEFAULT_DATA_DIR, 'drishti.db');
  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      company TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT 'local',
      google_sub TEXT UNIQUE,
      avatar_url TEXT,
      password_salt TEXT,
      password_hash TEXT,
      created_at TEXT NOT NULL,
      last_login_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      client_name TEXT NOT NULL DEFAULT '',
      camera_count INTEGER NOT NULL DEFAULT 0,
      wall_count INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projects_user_updated
      ON projects (user_id, updated_at DESC);
  `);

  const stmtFindByEmail = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1');
  const stmtFindById = db.prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
  const stmtFindByGoogleSub = db.prepare('SELECT * FROM users WHERE google_sub = ? LIMIT 1');
  const stmtInsertUser = db.prepare(`
    INSERT INTO users (id, name, email, company, provider, google_sub, avatar_url, password_salt, password_hash, created_at, last_login_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtTouchLogin = db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?');
  const stmtLinkGoogle = db.prepare(`
    UPDATE users
    SET google_sub = COALESCE(google_sub, ?),
        avatar_url = COALESCE(?, avatar_url),
        name = CASE WHEN length(trim(name)) = 0 THEN ? ELSE name END,
        last_login_at = ?
    WHERE id = ?
  `);

  const stmtListProjects = db.prepare(`
    SELECT id, user_id, name, client_name, camera_count, wall_count, updated_at
    FROM projects
    WHERE user_id = ?
    ORDER BY updated_at DESC
    LIMIT 40
  `);
  const stmtGetProject = db.prepare(
    'SELECT * FROM projects WHERE id = ? AND user_id = ? LIMIT 1'
  );
  const stmtUpsertProject = db.prepare(`
    INSERT INTO projects (id, user_id, name, client_name, camera_count, wall_count, payload_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      client_name = excluded.client_name,
      camera_count = excluded.camera_count,
      wall_count = excluded.wall_count,
      payload_json = excluded.payload_json,
      updated_at = excluded.updated_at
    WHERE projects.user_id = excluded.user_id
  `);
  const stmtDeleteProject = db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?');

  return {
    db,
    close: () => db.close(),
    findUserByEmail: (email) => stmtFindByEmail.get(email.trim().toLowerCase()) || null,
    findUserById: (id) => stmtFindById.get(id) || null,
    findUserByGoogleSub: (sub) => stmtFindByGoogleSub.get(sub) || null,
    createLocalUser: ({ name, company, email, password }) => {
      const cleanEmail = email.trim().toLowerCase();
      const existing = stmtFindByEmail.get(cleanEmail);
      if (existing) return { conflict: true, user: null };

      const now = new Date().toISOString();
      const id = `usr-${crypto.randomUUID()}`;
      const { salt, hash } = hashPasswordScrypt(password);
      stmtInsertUser.run(
        id,
        name.trim(),
        cleanEmail,
        (company || '').trim() || 'Independent Security Integrator',
        'local',
        null,
        null,
        salt,
        hash,
        now,
        now
      );
      return { conflict: false, user: serializePublicUser(stmtFindById.get(id)) };
    },
    verifyLocalLogin: ({ email, password }) => {
      const row = stmtFindByEmail.get(email.trim().toLowerCase());
      if (!row || !row.password_hash || !row.password_salt) return null;
      if (!verifyPasswordScrypt(password, row.password_salt, row.password_hash)) return null;
      stmtTouchLogin.run(new Date().toISOString(), row.id);
      return serializePublicUser(stmtFindById.get(row.id));
    },
    upsertGoogleUser: ({ sub, email, name, avatarUrl, company }) => {
      const cleanEmail = email.trim().toLowerCase();
      const now = new Date().toISOString();
      let row = (sub && stmtFindByGoogleSub.get(sub)) || stmtFindByEmail.get(cleanEmail);
      if (row) {
        stmtLinkGoogle.run(sub || null, avatarUrl || null, name || cleanEmail, now, row.id);
        return serializePublicUser(stmtFindById.get(row.id));
      }

      const id = `usr-${crypto.randomUUID()}`;
      stmtInsertUser.run(
        id,
        (name || cleanEmail.split('@')[0]).trim(),
        cleanEmail,
        (company || '').trim() || 'Google Workspace Integrator',
        'google',
        sub || `google-${crypto.randomUUID()}`,
        avatarUrl || null,
        null,
        null,
        now,
        now
      );
      return serializePublicUser(stmtFindById.get(id));
    },
    listUserProjects: (userId) => stmtListProjects.all(userId),
    getUserProject: (userId, projectId) => {
      const row = stmtGetProject.get(projectId, userId);
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        clientName: row.client_name,
        cameraCount: row.camera_count,
        wallCount: row.wall_count,
        updatedAt: row.updated_at,
        payload: JSON.parse(row.payload_json),
      };
    },
    upsertUserProject: (userId, { id, name, clientName, cameraCount, wallCount, payload }) => {
      const now = new Date().toISOString();
      const projectId =
        typeof id === 'string' && id.trim().length > 0
          ? id.trim().slice(0, 64)
          : `prj-${crypto.randomUUID()}`;
      stmtUpsertProject.run(
        projectId,
        userId,
        (name || 'Untitled Site Survey').trim().slice(0, 140),
        (clientName || '').trim().slice(0, 140),
        Number(cameraCount) || 0,
        Number(wallCount) || 0,
        JSON.stringify(payload),
        now
      );
      return {
        id: projectId,
        name: (name || 'Untitled Site Survey').trim().slice(0, 140),
        clientName: (clientName || '').trim().slice(0, 140),
        cameraCount: Number(cameraCount) || 0,
        wallCount: Number(wallCount) || 0,
        updatedAt: now,
      };
    },
    deleteUserProject: (userId, projectId) => {
      const info = stmtDeleteProject.run(projectId, userId);
      return info.changes > 0;
    },
  };
}
