import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseStorageAdapter } from '@/lib/storage/supabaseStorage';
import { POST as logoutPOST } from '@/app/api/auth/logout/route';
import { GET as membersGET } from '@/app/api/projects/[id]/members/route';
import { GET as contributionGET } from '@/app/api/projects/[id]/contributions/[contribId]/route';
import { createSessionToken, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import * as dbModule from '@/lib/db';
import { LocalDatabaseAdapter } from '@/lib/db/localDb';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hackmate-storage-routes-'));
const tempDbPath = path.join(tempDir, 'hackmate.json');

function createMockSupabaseClient(overrides?: {
  uploadError?: { message: string } | null;
  downloadData?: Blob | null;
  downloadError?: { message: string } | null;
  removeError?: { message: string } | null;
}) {
  const bucketApi = {
    upload: vi.fn().mockResolvedValue({ error: overrides?.uploadError ?? null }),
    download: vi.fn().mockResolvedValue({
      data: overrides?.downloadData ?? null,
      error: overrides?.downloadError ?? null,
    }),
    remove: vi.fn().mockResolvedValue({ error: overrides?.removeError ?? null }),
  };

  const client = {
    storage: {
      from: vi.fn().mockReturnValue(bucketApi),
    },
  };

  return { client: client as any, bucketApi };
}

function makeAuthRequest(url: string, userId: string): NextRequest {
  const token = createSessionToken(userId);
  return new NextRequest(url, {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
    },
  });
}

describe('SupabaseStorageAdapter project scoping & validation', () => {
  it('uploads sanitized paths and returns SHA-256 checksum and byte size', async () => {
    const { client, bucketApi } = createMockSupabaseClient();
    const adapter = new SupabaseStorageAdapter(client, 'test-bucket');
    const payload = Buffer.from('hackmate-payload');

    const result = await adapter.saveFile(
      'proj_123',
      'file_abc',
      '../../secret report.txt',
      payload,
      'text/plain'
    );

    expect(result.storagePath).toMatch(/^proj_123\/file_abc_/);
    expect(result.storagePath).not.toContain('..');
    expect(result.fileSize).toBe(payload.length);
    expect(result.checksum).toBe(
      crypto.createHash('sha256').update(payload).digest('hex')
    );
    expect(client.storage.from).toHaveBeenCalledWith('test-bucket');
    expect(bucketApi.upload).toHaveBeenCalledWith(
      result.storagePath,
      payload,
      { contentType: 'text/plain', upsert: false }
    );
  });

  it('rejects unsafe projectId or fileId values on saveFile', async () => {
    const { client, bucketApi } = createMockSupabaseClient();
    const adapter = new SupabaseStorageAdapter(client);
    const payload = Buffer.from('data');

    await expect(
      adapter.saveFile('../other', 'file_1', 'a.txt', payload, 'text/plain')
    ).rejects.toThrow('Invalid projectId');
    await expect(
      adapter.saveFile('proj_1', 'bad/id', 'a.txt', payload, 'text/plain')
    ).rejects.toThrow('Invalid fileId');
    expect(bucketApi.upload).not.toHaveBeenCalled();
  });

  it('blocks cross-project and traversal paths in getFile and deleteFile', async () => {
    const { client, bucketApi } = createMockSupabaseClient({
      downloadData: new Blob(['hello'], { type: 'text/plain' }),
    });
    const adapter = new SupabaseStorageAdapter(client);

    expect(await adapter.getFile('proj_a', 'proj_b/file_1.txt')).toBeNull();
    expect(await adapter.getFile('proj_a', 'proj_a/../proj_b/file_1.txt')).toBeNull();
    expect(await adapter.getFile('proj_a', '/proj_a/file_1.txt')).toBeNull();
    expect(await adapter.deleteFile('proj_a', 'proj_b/file_1.txt')).toBe(false);
    expect(await adapter.deleteFile('proj_a', 'proj_a\\file_1.txt')).toBe(false);
    expect(bucketApi.download).not.toHaveBeenCalled();
    expect(bucketApi.remove).not.toHaveBeenCalled();

    const fetched = await adapter.getFile('proj_a', 'proj_a/file_1.txt');
    expect(fetched?.buffer.toString('utf-8')).toBe('hello');
    expect(await adapter.deleteFile('proj_a', 'proj_a/file_1.txt')).toBe(true);
    expect(bucketApi.download).toHaveBeenCalledWith('proj_a/file_1.txt');
    expect(bucketApi.remove).toHaveBeenCalledWith(['proj_a/file_1.txt']);
  });
});

describe('Members, contribution detail, and logout routes', () => {
  let db: LocalDatabaseAdapter;

  beforeEach(() => {
    process.env.LOCAL_DB_PATH = tempDbPath;
    process.env.LOCAL_STORAGE_DIR = path.join(tempDir, 'storage');
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
    db = new LocalDatabaseAdapter();
    vi.spyOn(dbModule, 'getDatabaseAdapter').mockReturnValue(db);
  });

  afterAll(() => {
    vi.restoreAllMocks();
    fs.rmSync(tempDir, { recursive: true, force: true });
    delete process.env.LOCAL_DB_PATH;
    delete process.env.LOCAL_STORAGE_DIR;
  });

  it('enforces auth, validation, and membership on members and contribution detail routes', async () => {
    const owner = await db.createUser({
      name: 'Owner',
      email: 'owner@example.com',
      password_hash: 'hash-1',
    });
    const outsider = await db.createUser({
      name: 'Outsider',
      email: 'outsider@example.com',
      password_hash: 'hash-2',
    });
    const project = await db.createProject({
      name: 'Alpha',
      description: 'Desc',
      hackathon_name: 'Hack 2026',
      leader_id: owner.id,
    });
    const otherProject = await db.createProject({
      name: 'Beta',
      description: 'Desc',
      hackathon_name: 'Hack 2026',
      leader_id: owner.id,
    });
    const contrib = await db.createContribution(
      {
        project_id: project.id,
        contributor_id: owner.id,
        contributor_name: owner.name,
        title: 'Pitch Deck',
        description: 'Slides',
        usage_instructions: 'Open deck',
        dependencies: 'none',
      },
      []
    );

    const unauthMembers = await membersGET(
      new NextRequest(`http://localhost/api/projects/${project.id}/members`),
      { params: { id: project.id } }
    );
    expect(unauthMembers.status).toBe(401);

    const blankIdMembers = await membersGET(
      makeAuthRequest('http://localhost/api/projects/%20/members', owner.id),
      { params: { id: '   ' } }
    );
    expect(blankIdMembers.status).toBe(400);

    const outsiderMembers = await membersGET(
      makeAuthRequest(`http://localhost/api/projects/${project.id}/members`, outsider.id),
      { params: { id: project.id } }
    );
    expect(outsiderMembers.status).toBe(403);

    const okMembers = await membersGET(
      makeAuthRequest(`http://localhost/api/projects/${project.id}/members`, owner.id),
      { params: { id: project.id } }
    );
    expect(okMembers.status).toBe(200);
    const membersBody = await okMembers.json();
    expect(membersBody.members).toHaveLength(1);
    expect(membersBody.members[0].user_id).toBe(owner.id);

    const wrongProjectContrib = await contributionGET(
      makeAuthRequest(
        `http://localhost/api/projects/${otherProject.id}/contributions/${contrib.id}`,
        owner.id
      ),
      { params: { id: otherProject.id, contribId: contrib.id } }
    );
    expect(wrongProjectContrib.status).toBe(404);

    const okContrib = await contributionGET(
      makeAuthRequest(
        `http://localhost/api/projects/${project.id}/contributions/${contrib.id}`,
        owner.id
      ),
      { params: { id: project.id, contribId: contrib.id } }
    );
    expect(okContrib.status).toBe(200);
    const contribBody = await okContrib.json();
    expect(contribBody.contribution.id).toBe(contrib.id);
  });

  it('clears the session cookie on logout', async () => {
    const res = await logoutPOST();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    const cookie = res.cookies.get(SESSION_COOKIE_NAME);
    expect(cookie?.value).toBe('');
    expect(cookie?.maxAge).toBe(0);
  });
});
