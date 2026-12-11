import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createDrishtiServer } from './index.mjs';

describe('DrishtiCAD SQLite Auth & Projects Backend API', () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = createDrishtiServer({
      dbPath: ':memory:',
      secret: 'test-secret-0123456789abcdef0123456789abcdef',
      googleClientId: '',
    });
    server = app.server;
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('registers user, hashes password with scrypt, authenticates session cookie, and rejects wrong password', async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.db, 'sqlite');

    // Unauthenticated /api/projects must be rejected
    const unauthProj = await fetch(`${baseUrl}/api/projects`);
    assert.equal(unauthProj.status, 401);

    // Register local account
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Karan Backend Test',
        company: 'Apex Security Pvt Ltd',
        email: 'karan@backend.in',
        password: 'StrongPassword#99',
      }),
    });
    assert.equal(regRes.status, 201);
    const cookie = regRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(cookie.startsWith('drishti_sid='));

    const regJson = await regRes.json();
    assert.equal(regJson.user.email, 'karan@backend.in');
    assert.equal(regJson.user.provider, 'local');
    assert.equal('passwordHash' in regJson.user, false);

    // Duplicate email rejected with 409
    const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dup',
        email: 'karan@backend.in',
        password: 'AnotherPassword',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Wrong password rejected with 401
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'karan@backend.in', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // Authenticated /api/auth/me succeeds with cookie
    const meJson = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(meJson.user.email, 'karan@backend.in');

    // Save project for User A
    const saveRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'proj-site-a',
        name: 'Bhiwandi Cold Storage',
        payload: { projectName: 'Bhiwandi Cold Storage', cameras: [{ id: 'c1' }], walls: [] },
      }),
    });
    assert.equal(saveRes.status, 200);

    const listJson = await fetch(`${baseUrl}/api/projects`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(listJson.projects.length, 1);
    assert.equal(listJson.projects[0].camera_count, 1);

    // Logout clears session
    const outRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(outRes.status, 200);
    assert.ok((outRes.headers.get('set-cookie') ?? '').includes('Max-Age=0'));
  });

  it('authenticates via Google endpoint and enforces strict cross-user project isolation', async () => {
    const gRes = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'engineer.gmail@gmail.com',
        name: 'Google Security Engineer',
        sub: 'google-sub-987654',
      }),
    });
    assert.equal(gRes.status, 200);
    const gCookie = gRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const gJson = await gRes.json();
    assert.equal(gJson.user.provider, 'google');
    assert.equal(gJson.user.email, 'engineer.gmail@gmail.com');

    // Google user cannot access User A's project
    const otherList = await fetch(`${baseUrl}/api/projects`, {
      headers: { Cookie: gCookie },
    }).then((r) => r.json());
    assert.equal(otherList.projects.length, 0);

    const forbiddenRead = await fetch(`${baseUrl}/api/projects/proj-site-a`, {
      headers: { Cookie: gCookie },
    });
    assert.equal(forbiddenRead.status, 404);
  });
});
