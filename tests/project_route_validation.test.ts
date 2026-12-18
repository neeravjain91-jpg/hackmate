import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { createSessionToken, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { sanitizeDownloadHeaders } from '@/lib/api/validation';

describe('HackMate — Project Join, Settings & Download Route Validation', () => {
  let tempDir: string;
  let registerHandler: typeof import('@/app/api/auth/register/route').POST;
  let createProjectHandler: typeof import('@/app/api/projects/route').POST;
  let joinByIdHandler: typeof import('@/app/api/projects/[id]/join/route').POST;
  let joinByCodeHandler: typeof import('@/app/api/projects/join/route').POST;
  let patchProjectHandler: typeof import('@/app/api/projects/[id]/route').PATCH;
  let downloadFileHandler: typeof import('@/app/api/projects/[id]/files/[fileId]/download/route').GET;
  let getDatabaseAdapter: typeof import('@/lib/db').getDatabaseAdapter;
  let getStorageAdapter: typeof import('@/lib/storage').getStorageAdapter;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hackmate-route-val-'));
    process.env.LOCAL_DB_PATH = path.join(tempDir, 'hackmate.json');
    process.env.LOCAL_STORAGE_DIR = path.join(tempDir, 'storage');

    ({ POST: registerHandler } = await import('@/app/api/auth/register/route'));
    ({ POST: createProjectHandler } = await import('@/app/api/projects/route'));
    ({ POST: joinByIdHandler } = await import('@/app/api/projects/[id]/join/route'));
    ({ POST: joinByCodeHandler } = await import('@/app/api/projects/join/route'));
    ({ PATCH: patchProjectHandler } = await import('@/app/api/projects/[id]/route'));
    ({ GET: downloadFileHandler } = await import(
      '@/app/api/projects/[id]/files/[fileId]/download/route'
    ));
    ({ getDatabaseAdapter } = await import('@/lib/db'));
    ({ getStorageAdapter } = await import('@/lib/storage'));
  });

  afterAll(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  function authedJsonRequest(url: string, userId: string, method: string, body?: unknown): NextRequest {
    const token = createSessionToken(userId);
    const headers = new Headers({
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
      'Content-Type': 'application/json',
    });
    return new NextRequest(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async function registerUser(email: string, name: string) {
    const req = new NextRequest('http://localhost:3000/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'password123', name }),
    });
    const res = await registerHandler(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    return data.user as { id: string; email: string; name: string };
  }

  it('sanitizeDownloadHeaders neutralizes quotes, CR/LF, path segments, and non-ASCII fallback', () => {
    const clean = sanitizeDownloadHeaders('clean.py', 'text/x-python');
    expect(clean.contentType).toBe('text/x-python');
    expect(clean.contentDisposition).toBe(
      'attachment; filename="clean.py"; filename*=UTF-8\'\'clean.py'
    );

    const adversarial = sanitizeDownloadHeaders(
      '../../evil"name;\r\nfile café.txt',
      'text/plain\r\nX-Injected: 1'
    );
    expect(adversarial.contentType).toBe('text/plainX-Injected: 1');
    expect(adversarial.contentDisposition).not.toMatch(/[\r\n]/);
    expect(adversarial.contentDisposition).toContain('filename="evil_name_file caf_.txt"');
    expect(adversarial.contentDisposition).toContain(
      `filename*=UTF-8''${encodeURIComponent('evil"name;file café.txt')}`
    );

    const fallback = sanitizeDownloadHeaders('', null);
    expect(fallback.contentType).toBe('application/octet-stream');
    expect(fallback.contentDisposition).toContain('filename="download"');
  });

  it('POST /api/projects/[id]/join requires valid inviteCode, enforces team cap, and rejects malformed payloads', async () => {
    const leader = await registerUser('join-leader@team.io', 'Join Leader');
    const outsider = await registerUser('join-outsider@team.io', 'Join Outsider');

    const createRes = await createProjectHandler(
      authedJsonRequest('http://localhost:3000/api/projects', leader.id, 'POST', {
        name: 'Private Team',
        description: 'Invite-protected project',
      })
    );
    expect(createRes.status).toBe(201);
    const { project } = await createRes.json();

    // Unauthenticated request
    const unauthRes = await joinByIdHandler(
      new NextRequest(`http://localhost:3000/api/projects/${project.id}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteCode: project.invite_code }),
      }),
      { params: { id: project.id } }
    );
    expect(unauthRes.status).toBe(401);

    // Missing / blank / non-string / null inviteCode must all be rejected (no bypass)
    for (const badBody of [{}, { inviteCode: '' }, { inviteCode: '   ' }, { inviteCode: 12345 }, null]) {
      const res = await joinByIdHandler(
        authedJsonRequest(
          `http://localhost:3000/api/projects/${project.id}/join`,
          outsider.id,
          'POST',
          badBody
        ),
        { params: { id: project.id } }
      );
      expect(res.status).toBe(400);
    }

    // Wrong invite code
    const wrongCodeRes = await joinByIdHandler(
      authedJsonRequest(
        `http://localhost:3000/api/projects/${project.id}/join`,
        outsider.id,
        'POST',
        { inviteCode: 'WRONGCODE' }
      ),
      { params: { id: project.id } }
    );
    expect(wrongCodeRes.status).toBe(400);

    // Nonexistent project with valid-looking string code -> 404
    const missingProjRes = await joinByIdHandler(
      authedJsonRequest(
        'http://localhost:3000/api/projects/nonexistent-id/join',
        outsider.id,
        'POST',
        { inviteCode: project.invite_code }
      ),
      { params: { id: 'nonexistent-id' } }
    );
    expect(missingProjRes.status).toBe(404);

    // Valid invite code (lowercase/whitespace) succeeds
    const validRes = await joinByIdHandler(
      authedJsonRequest(
        `http://localhost:3000/api/projects/${project.id}/join`,
        outsider.id,
        'POST',
        { inviteCode: ` ${project.invite_code.toLowerCase()} ` }
      ),
      { params: { id: project.id } }
    );
    expect(validRes.status).toBe(200);
    const validData = await validRes.json();
    expect(validData.membership.role).toBe('member');

    // Fill remaining 4 seats (total 6) and confirm 7th returns 409
    for (let i = 1; i <= 4; i++) {
      const mate = await registerUser(`mate${i}@team.io`, `Mate ${i}`);
      const mateRes = await joinByIdHandler(
        authedJsonRequest(
          `http://localhost:3000/api/projects/${project.id}/join`,
          mate.id,
          'POST',
          { inviteCode: project.invite_code }
        ),
        { params: { id: project.id } }
      );
      expect(mateRes.status).toBe(200);
    }

    const extra = await registerUser('extra7@team.io', 'Extra Member');
    const fullRes = await joinByIdHandler(
      authedJsonRequest(
        `http://localhost:3000/api/projects/${project.id}/join`,
        extra.id,
        'POST',
        { inviteCode: project.invite_code }
      ),
      { params: { id: project.id } }
    );
    expect(fullRes.status).toBe(409);
  });

  it('POST /api/projects/join rejects malformed JSON and non-object/non-string payloads with 400', async () => {
    const user = await registerUser('globaljoin@team.io', 'Global Joiner');
    const token = createSessionToken(user.id);

    const invalidJsonReq = new NextRequest('http://localhost:3000/api/projects/join', {
      method: 'POST',
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${token}`,
        'Content-Type': 'application/json',
      },
      body: '{invalid-json',
    });
    const invalidJsonRes = await joinByCodeHandler(invalidJsonReq);
    expect(invalidJsonRes.status).toBe(400);

    const nullBodyRes = await joinByCodeHandler(
      authedJsonRequest('http://localhost:3000/api/projects/join', user.id, 'POST', null)
    );
    expect(nullBodyRes.status).toBe(400);

    const numericCodeRes = await joinByCodeHandler(
      authedJsonRequest('http://localhost:3000/api/projects/join', user.id, 'POST', {
        inviteCode: 99999,
      })
    );
    expect(numericCodeRes.status).toBe(400);
  });

  it('PATCH /api/projects/[id] validates leader authorization and update fields', async () => {
    const leader = await registerUser('patch-leader@team.io', 'Patch Leader');
    const member = await registerUser('patch-member@team.io', 'Patch Member');

    const createRes = await createProjectHandler(
      authedJsonRequest('http://localhost:3000/api/projects', leader.id, 'POST', {
        name: 'Original Project',
        description: 'Initial description',
      })
    );
    const { project } = await createRes.json();

    await joinByCodeHandler(
      authedJsonRequest('http://localhost:3000/api/projects/join', member.id, 'POST', {
        inviteCode: project.invite_code,
      })
    );

    // Member cannot PATCH settings
    const forbiddenRes = await patchProjectHandler(
      authedJsonRequest(`http://localhost:3000/api/projects/${project.id}`, member.id, 'PATCH', {
        name: 'Hijacked',
      }),
      { params: { id: project.id } }
    );
    expect(forbiddenRes.status).toBe(403);

    // Empty / invalid fields return 400 instead of 500
    for (const invalidPayload of [
      null,
      {},
      { name: '   ' },
      { name: 123 },
      { description: 456 },
      { hackathon_name: 789 },
    ]) {
      const badRes = await patchProjectHandler(
        authedJsonRequest(
          `http://localhost:3000/api/projects/${project.id}`,
          leader.id,
          'PATCH',
          invalidPayload
        ),
        { params: { id: project.id } }
      );
      expect(badRes.status).toBe(400);
    }

    // Valid leader update succeeds
    const okRes = await patchProjectHandler(
      authedJsonRequest(`http://localhost:3000/api/projects/${project.id}`, leader.id, 'PATCH', {
        name: ' Updated Project ',
        hackathon_name: 'HackMIT 2026',
      }),
      { params: { id: project.id } }
    );
    expect(okRes.status).toBe(200);
    const okData = await okRes.json();
    expect(okData.project.name).toBe('Updated Project');
    expect(okData.project.hackathon_name).toBe('HackMIT 2026');
  });

  it('GET /api/projects/[id]/files/[fileId]/download serves sanitized Content-Disposition headers', async () => {
    const leader = await registerUser('dl-leader@team.io', 'DL Leader');
    const createRes = await createProjectHandler(
      authedJsonRequest('http://localhost:3000/api/projects', leader.id, 'POST', {
        name: 'Download Safety',
        description: 'Testing download header sanitization',
      })
    );
    const { project } = await createRes.json();

    const db = getDatabaseAdapter();
    const storage = getStorageAdapter();
    const fileId = '11111111-1111-4111-8111-111111111111';
    const fileBytes = Buffer.from('safe payload', 'utf-8');
    const unsafeName = 'report"v1;test.txt';
    const stored = await storage.saveFile(project.id, fileId, unsafeName, fileBytes, 'text/plain');

    await db.createContribution(
      {
        project_id: project.id,
        title: 'Header Test',
        description: 'Verifies Content-Disposition sanitization',
        contributor_id: leader.id,
        contributor_name: leader.name,
        usage_instructions: 'Read file',
        dependencies: 'None',
      },
      [
        {
          id: fileId,
          file_name: unsafeName,
          file_size: stored.fileSize,
          mime_type: 'text/plain',
          storage_path: stored.storagePath,
          checksum: stored.checksum,
        },
      ]
    );

    const req = authedJsonRequest(
      `http://localhost:3000/api/projects/${project.id}/files/${fileId}/download`,
      leader.id,
      'GET'
    );
    const res = await downloadFileHandler(req, { params: { id: project.id, fileId } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toBe(
      `attachment; filename="report_v1_test.txt"; filename*=UTF-8''${encodeURIComponent(unsafeName)}`
    );
    expect(await res.text()).toBe('safe payload');
  });
});
