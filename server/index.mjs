import http from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  createDrishtiDatabase,
  resolveSecret,
  serializePublicUser,
  signSessionToken,
  verifySessionToken,
} from './db.mjs';

const COOKIE_NAME = 'drishti_sid';
const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB for project floor plans + vector layouts

function parseCookies(headerValue) {
  const result = {};
  if (!headerValue || typeof headerValue !== 'string') return result;
  for (const part of headerValue.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function buildSessionCookie(token, rememberMe) {
  const base = `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax`;
  if (!rememberMe) return base;
  return `${base}; Max-Age=${60 * 60 * 24 * 30}`;
}

function buildClearCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

async function verifyGoogleIdToken(idToken, expectedClientId) {
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Google ID token verification failed.');
  }
  const info = await res.json();
  if (expectedClientId && info.aud !== expectedClientId) {
    throw new Error('Google token audience mismatch.');
  }
  if (info.email_verified !== 'true' && info.email_verified !== true) {
    throw new Error('Google account email is not verified.');
  }
  return {
    sub: String(info.sub || ''),
    email: String(info.email || ''),
    name: String(info.name || info.given_name || 'Google User'),
    avatarUrl: info.picture ? String(info.picture) : null,
  };
}

export function createDrishtiServer(options = {}) {
  const store = createDrishtiDatabase(options.dbPath);
  const secret = options.secret || resolveSecret();
  const googleClientId =
    options.googleClientId ??
    process.env.GOOGLE_CLIENT_ID ??
    process.env.VITE_GOOGLE_CLIENT_ID ??
    '';

  const getAuthenticatedUser = (req) => {
    const cookies = parseCookies(req.headers.cookie);
    const authHeader = req.headers.authorization;
    const bearer =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const token = cookies[COOKIE_NAME] || bearer;
    const decoded = verifySessionToken(token, secret);
    if (!decoded) return null;
    const row = store.findUserById(decoded.uid);
    return serializePublicUser(row);
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          db: 'sqlite',
          googleConfigured: Boolean(googleClientId),
        });
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const user = getAuthenticatedUser(req);
        return sendJson(res, 200, { user });
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const company = String(body.company || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const rememberMe = body.rememberMe !== false;

        if (name.length < 2) {
          return sendJson(res, 400, { error: 'Full name must be at least 2 characters.' });
        }
        if (!isValidEmail(email)) {
          return sendJson(res, 400, { error: 'Please enter a valid email address.' });
        }
        if (password.length < 6) {
          return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        }

        const created = store.createLocalUser({ name, company, email, password });
        if (created.conflict) {
          return sendJson(res, 409, {
            error: 'An account with this email already exists. Sign in instead.',
          });
        }

        const token = signSessionToken(created.user.id, secret);
        return sendJson(
          res,
          201,
          { user: created.user },
          { 'Set-Cookie': buildSessionCookie(token, rememberMe) }
        );
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const rememberMe = body.rememberMe !== false;

        if (!isValidEmail(email) || !password) {
          return sendJson(res, 400, { error: 'Email and password are required.' });
        }

        const user = store.verifyLocalLogin({ email, password });
        if (!user) {
          return sendJson(res, 401, { error: 'Invalid email or password.' });
        }

        const token = signSessionToken(user.id, secret);
        return sendJson(
          res,
          200,
          { user },
          { 'Set-Cookie': buildSessionCookie(token, rememberMe) }
        );
      }

      if (method === 'POST' && pathname === '/api/auth/google') {
        const body = await readJsonBody(req);
        const rememberMe = body.rememberMe !== false;
        let googleProfile;

        if (typeof body.credential === 'string' && body.credential.trim().length > 20) {
          googleProfile = await verifyGoogleIdToken(body.credential.trim(), googleClientId);
        } else if (!googleClientId && isValidEmail(body.email)) {
          // Local Google Sign-In flow when VITE_GOOGLE_CLIENT_ID / GOOGLE_CLIENT_ID is not set
          const cleanEmail = String(body.email).trim().toLowerCase();
          googleProfile = {
            sub: String(body.sub || `google-local-${cleanEmail}`),
            email: cleanEmail,
            name: String(body.name || cleanEmail.split('@')[0]).trim(),
            avatarUrl: body.avatarUrl ? String(body.avatarUrl) : null,
          };
        } else {
          return sendJson(res, 400, {
            error: googleClientId
              ? 'Missing Google OAuth credential token.'
              : 'Valid Google email is required.',
          });
        }

        const user = store.upsertGoogleUser({
          ...googleProfile,
          company: String(body.company || '').trim(),
        });
        const token = signSessionToken(user.id, secret);
        return sendJson(
          res,
          200,
          { user },
          { 'Set-Cookie': buildSessionCookie(token, rememberMe) }
        );
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearCookie() });
      }

      // ==================== PROTECTED USER PROJECT ROUTES ====================
      if (pathname === '/api/projects' || pathname.startsWith('/api/projects/')) {
        const user = getAuthenticatedUser(req);
        if (!user) {
          return sendJson(res, 401, {
            error: 'Authentication required. Guest workspaces are never saved to server.',
          });
        }

        if (method === 'GET' && pathname === '/api/projects') {
          const projects = store.listUserProjects(user.id);
          return sendJson(res, 200, { projects });
        }

        if ((method === 'POST' || method === 'PUT') && pathname === '/api/projects') {
          const body = await readJsonBody(req);
          if (!body || typeof body.payload !== 'object' || body.payload === null) {
            return sendJson(res, 400, { error: 'Project payload object is required.' });
          }
          const saved = store.upsertUserProject(user.id, {
            id: body.id,
            name: body.name || body.payload.projectName,
            clientName: body.clientName || body.payload.clientName,
            cameraCount: Array.isArray(body.payload.cameras) ? body.payload.cameras.length : 0,
            wallCount: Array.isArray(body.payload.walls) ? body.payload.walls.length : 0,
            payload: body.payload,
          });
          return sendJson(res, 200, { project: saved });
        }

        const projectIdMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
        if (projectIdMatch) {
          const projectId = decodeURIComponent(projectIdMatch[1]);
          if (method === 'GET') {
            const project = store.getUserProject(user.id, projectId);
            if (!project) return sendJson(res, 404, { error: 'Project not found.' });
            return sendJson(res, 200, { project });
          }
          if (method === 'PUT') {
            const body = await readJsonBody(req);
            if (!body || typeof body.payload !== 'object' || body.payload === null) {
              return sendJson(res, 400, { error: 'Project payload object is required.' });
            }
            const saved = store.upsertUserProject(user.id, {
              id: projectId,
              name: body.name || body.payload.projectName,
              clientName: body.clientName || body.payload.clientName,
              cameraCount: Array.isArray(body.payload.cameras) ? body.payload.cameras.length : 0,
              wallCount: Array.isArray(body.payload.walls) ? body.payload.walls.length : 0,
              payload: body.payload,
            });
            return sendJson(res, 200, { project: saved });
          }
          if (method === 'DELETE') {
            const deleted = store.deleteUserProject(user.id, projectId);
            if (!deleted) return sendJson(res, 404, { error: 'Project not found.' });
            return sendJson(res, 200, { ok: true });
          }
        }
      }

      return sendJson(res, 404, { error: 'API route not found.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status =
        msg === 'PAYLOAD_TOO_LARGE' ? 413 : msg === 'INVALID_JSON' ? 400 : 500;
      return sendJson(res, status, { error: msg });
    }
  });

  server.on('close', () => {
    store.close();
  });

  return { server, store };
}

const isEntryPoint =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  const port = Number.parseInt(process.env.PORT || '4000', 10) || 4000;
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createDrishtiServer();
  server.listen(port, host, () => {
    console.log(`[DrishtiCAD API] SQLite auth & project server running on http://${host}:${port}`);
  });
}
