import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { resolveConfiguration } from '../src/config/load.js';
import { createRuntime } from '../src/mcp/create-server.js';
import { JoomlaApiError } from '../src/infrastructure/api/joomla-api-error.js';

const jpeg = Buffer.from('ffd8ffe000104a464946000101ffd9', 'hex');

async function fixture(policy: Record<string, unknown> = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'media-policy-')));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'approved');
  await mkdir(root);
  const config = await resolveConfiguration({
    defaultSite: 'news',
    approval: { secretEnv: 'APPROVAL' },
    sites: {
      news: {
        toolsets: ['media.write'],
        api: { baseUrl: 'https://example.test', tokenEnv: 'TOKEN' },
        localMediaUploads: { allowedRoots: [root], ...policy },
      },
    },
  }, { resolveSecret: () => randomUUID() });
  const api = { get: vi.fn(), request: vi.fn().mockResolvedValue({ status: 200, headers: {}, data: {} }) };
  const audit = { write: vi.fn() };
  const { writes } = createRuntime(config, { api, audit });
  const grant = await writes.requestPermission({ toolsets: ['media.write'], duration: 'once', reason: 'Check photo' });
  await writes.approvePermission(grant.requestId, grant.acknowledgement);
  const sourcePath = join(root, 'photo.jpg');
  const input = { operation: 'create' as const, idempotencyKey: randomUUID(), sourcePath, destination: 'local-images:/photo.jpg' };
  const plan = (changes = {}) => writes.planMediaUpload({ ...input, ...changes });
  return { base, root, sourcePath, plan, writes, api, audit };
}

describe('local media source policy', () => {
  it.each([
    { allowedRoots: [] }, { allowedRoots: ['/'] }, { allowedRoots: ['relative'] },
    { allowedRoots: ['/var/../tmp'] }, { maxBytes: 786_433 }, { maxBytes: 0 },
    { allowedMimeTypes: ['image/svg+xml'] }, { allowedMimeTypes: [] }, { unknown: true },
  ])('rejects invalid policy %o', async policy => {
    await expect(fixture(policy)).rejects.toThrow('Invalid configuration');
  });

  it('rejects traversal, links, sibling prefixes, directories, missing and empty files without disclosing paths', async () => {
    const { root, base, sourcePath, plan, api } = await fixture();
    const sibling = join(base, 'approved-other');
    const other = join(sibling, 'other.jpg');
    await mkdir(sibling);
    await writeFile(other, jpeg);
    await symlink(other, join(root, 'alias.jpg'));
    await symlink(sibling, join(root, 'alias'));
    await link(other, join(root, 'hard.jpg'));
    await mkdir(join(root, 'directory.jpg'));
    await writeFile(sourcePath, '');
    await writeFile(join(root, 'safe.jpg'), jpeg);
    await symlink(join(root, 'safe.jpg'), join(root, 'internal.jpg'));
    for (const path of [other, root + '/../approved-other/other.jpg', root + '/./safe.jpg', sourcePath,
      'safe.jpg', 'file://' + other, ...['internal.jpg', 'alias.jpg', 'hard.jpg', 'alias/other.jpg',
        'directory.jpg', 'missing.jpg', 'bad\0.jpg'].map(name => join(root, name))]) {
      await expect(plan({ sourcePath: path })).rejects.toThrow(/source|file/i);
      await expect(plan({ sourcePath: path })).rejects.not.toThrow(base);
    }
    expect(api.request).not.toHaveBeenCalled();
  });

  it('enforces configured type, filename and byte limits, plus the serialized Joomla request limit', async () => {
    const f = await fixture({ allowedMimeTypes: ['image/jpeg'], maxBytes: jpeg.length });
    await writeFile(f.sourcePath, jpeg);
    await expect(f.plan()).resolves.toHaveProperty('confirmationToken');
    for (const destination of ['../photo.jpg', 'local-images:/../photo.jpg', 'local-images:/x%2fy.jpg',
      'local-images:/script.php.jpg', 'local-images:/photo.png', 'local-images:/photo.JPG', 'other:/photo.jpg']) {
      await expect(f.plan({ destination })).rejects.toThrow();
    }
    await expect(f.plan({ content: 'SGVsbG8=' })).rejects.toThrow();
    await writeFile(f.sourcePath, Buffer.concat([jpeg, Buffer.alloc(1)]));
    await expect(f.plan()).rejects.toThrow(/size/);
    await writeFile(f.sourcePath, 'fake');
    await expect(f.plan()).rejects.toThrow(/signature/);
    const pdf = join(f.root, 'file.pdf');
    await writeFile(pdf, '%PDF-1.7\n');
    await expect(f.plan({ sourcePath: pdf, destination: 'local-images:/file.pdf' })).rejects.toThrow(/MIME/);
    const large = await fixture();
    await writeFile(large.sourcePath, Buffer.concat([jpeg, Buffer.alloc(786_432 - jpeg.length)]));
    await expect(large.plan()).rejects.toThrow(/1048576-byte/);
  });

  it('rechecks the root and principal at apply, including a symlink to identical bytes', async () => {
    const { root, sourcePath, plan, writes, api, audit } = await fixture();
    await writeFile(sourcePath, jpeg);
    const { confirmationToken } = await plan();
    await expect(writes.apply(confirmationToken, 'remote:issuer:user:client')).rejects.toThrow(/does not match/);
    await rename(root, root + '-old');
    await symlink(root + '-old', root);
    await expect(writes.apply(confirmationToken)).rejects.toThrow(/without links/);
    expect(JSON.stringify(audit.write.mock.calls)).not.toContain(root);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('uses the native document selector and never reflects a Joomla error echo into audit or MCP', async () => {
    const { root, plan, writes, api, audit } = await fixture();
    const sourcePath = join(root, 'report.pdf');
    const pdf = Buffer.from('%PDF-1.7\nexample');
    await writeFile(sourcePath, pdf);
    const { confirmationToken } = await plan({ sourcePath, destination: 'local-images:/report.pdf' });
    const detail = pdf.toString('base64');
    api.request.mockRejectedValue(new JoomlaApiError(400, { errors: [{ detail }] }));
    await expect(writes.apply(confirmationToken)).rejects.toThrow(/^Joomla media upload failed \(HTTP 400\)\. Inspect the destination before retrying\.$/);
    expect(api.request).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      query: { mediatypes: 3 }, body: { path: 'local-images:report.pdf', override: false, content: detail },
    }));
    expect(JSON.stringify(audit.write.mock.calls)).not.toContain(detail);
  });
});
