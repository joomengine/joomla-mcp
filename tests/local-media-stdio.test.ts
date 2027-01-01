import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it, onTestFinished } from 'vitest';

import { resolveConfiguration } from '../src/config/load.js';
import { createHttpLiveSession } from '../src/live-test/transports.js';

const planner = 'joomla_media_file_upload_plan';
const destination = 'local-images:/news/photo.jpg';
const secrets = { TOKEN: 'fixture-token', APPROVAL: randomUUID() };

// Pad a one-pixel JPEG with valid comment segments to reproduce the reported
// 300,439-byte upload without shipping a photograph or an image dependency.
function editorialJpeg(): Buffer {
  const jpeg = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AJ//Z',
    'base64',
  );
  const comments = Buffer.alloc(300_439 - jpeg.length, 0x61);
  for (let offset = 0; offset < comments.length; offset += 60_000) {
    comments.writeUInt16BE(0xfffe, offset);
    comments.writeUInt16BE(Math.min(60_000, comments.length - offset) - 2, offset + 2);
  }
  return Buffer.concat([jpeg.subarray(0, 20), comments, jpeg.subarray(20)]);
}

async function workspace() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mcp-photo-')));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

function configuration(baseUrl: string, root?: string) {
  const site = { toolsets: ['discovery', 'media.write'], api: { baseUrl, tokenEnv: 'TOKEN', allowInsecureLoopback: true } };
  return {
    defaultSite: 'news',
    approval: { secretEnv: 'APPROVAL' },
    sites: {
      news: { ...site, ...(root ? { localMediaUploads: { allowedRoots: [root] } } : {}) },
      other: site,
    },
  };
}

async function stdio(root: string, config: ReturnType<typeof configuration>) {
  const file = join(root, 'sites.json');
  await writeFile(file, JSON.stringify(config));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/bin/joomla-mcp.ts'],
    env: { ...secrets, JOOMLA_MCP_CONFIG: file },
    stderr: 'pipe',
  });
  let audit = '';
  transport.stderr?.on('data', chunk => { audit += String(chunk); });
  const client = new Client({ name: 'media-test', version: '1.0.0' });
  onTestFinished(() => client.close());
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown>) =>
    CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
  const grant = async (site = 'news') => {
    const request = await call('joomla_permission_request', {
      site, toolsets: ['media.write'], duration: '30-minutes', reason: 'Upload an editorial photo.',
    });
    const { requestId, acknowledgement } = request.structuredContent!;
    const approved = await call('joomla_permission_approve', { requestId, acknowledgement });
    expect(approved.structuredContent).toMatchObject({ site, toolsets: ['media.write'] });
    return approved.structuredContent!['id'];
  };
  return { client, call, grant, audit: () => audit };
}

async function joomlaFixture() {
  const requests: unknown[] = [];
  const server = createServer(async (req, res) => {
    let json = '';
    for await (const chunk of req) json += chunk;
    const body = json ? JSON.parse(json) : null;
    requests.push({ method: req.method, url: req.url, key: req.headers['idempotency-key'], body });
    // Even an upstream echo must not bring the content back into the model context.
    res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/vnd.api+json' });
    res.end(JSON.stringify({ data: { attributes: body } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => new Promise<void>(resolve => server.close(() => resolve())));
  return { requests, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe('local media MCP boundary', () => {
  it('keeps the local planner out of default stdio discovery', async () => {
    const root = await workspace();
    const { client } = await stdio(root, configuration('https://example.test'));
    expect((await client.listTools()).tools.map(tool => tool.name)).not.toContain(planner);
  }, 15_000);

  it('keeps even fully scoped HTTP clients out of local media uploads with the same configuration', async () => {
    const root = await workspace();
    const config = await resolveConfiguration(configuration('https://example.test', root), {
      resolveSecret: ({ name }) => secrets[name as keyof typeof secrets],
    });
    const remote = await createHttpLiveSession(config);
    onTestFinished(() => remote.close());
    const sourcePath = join(root, 'photo.jpg');
    await writeFile(sourcePath, editorialJpeg());
    await expect(remote.call({
      name: planner, arguments: { operation: 'create', sourcePath, destination, idempotencyKey: randomUUID() },
    })).rejects.toThrow(`Tool ${planner} not found`);
    await expect(remote.call({
      name: 'joomla_action_write_plan', arguments: {
        action: 'media.files.create', input: { data: { path: destination, sourcePath } },
        idempotencyKey: randomUUID(), dryRun: true,
      },
    })).rejects.toThrow('Unsupported media.files.create data properties: sourcePath');
    await expect(remote.call({
      name: 'joomla_action_write_plan', arguments: {
        action: 'media.files.create', input: { data: { path: destination, content: 'SGVsbG8=' } },
        idempotencyKey: randomUUID(), dryRun: true,
      },
    })).resolves.toMatchObject({ dryRun: true, operation: { action: 'media.files.create' } });
  });

  it('sends the original bytes only to Joomla on apply and rejects stale or unapproved uploads', async () => {
    const root = await workspace();
    const { baseUrl, requests } = await joomlaFixture();
    const { client, call, grant, audit } = await stdio(root, configuration(baseUrl, root));
    const tools = await client.listTools();
    expect(tools.tools.map(tool => tool.name)).toContain(planner);
    expect(JSON.stringify(tools)).not.toContain(root);
    const sourcePath = join(root, 'original.jpg');
    const photo = editorialJpeg();
    const content = photo.toString('base64');
    expect(content.length).toBe(400_588);
    const create = { sourcePath, destination, operation: 'create', idempotencyKey: randomUUID() };
    const apply = (confirmationToken: unknown) => call('joomla_write_apply', { confirmationToken });
    const unapproved = await call(planner, create);
    expect(unapproved.isError).toBe(true);
    expect(JSON.stringify(unapproved)).toContain('No active operator permission grant');
    await writeFile(sourcePath, photo);
    await grant('other');
    expect((await call(planner, { ...create, site: 'other' })).isError).toBe(true);
    const grantId = await grant();
    const plan = await call(planner, create);
    expect(plan.structuredContent).toMatchObject({
      confirmationToken: expect.any(String),
      operation: {
        action: 'media.files.create', method: 'POST', idempotencyKey: create.idempotencyKey,
        preflight: { destination, bytes: photo.length, mime: 'image/jpeg', sha256: createHash('sha256').update(photo).digest('hex') },
      },
    });
    expect(requests).toHaveLength(0);
    const token = plan.structuredContent!['confirmationToken'];
    const created = await apply(token);
    expect(created.structuredContent).toMatchObject({ action: 'media.files.create', idempotentReplay: false });
    expect((await apply(token)).isError).toBe(true);
    const retry = await call(planner, create);
    const replay = await apply(retry.structuredContent!['confirmationToken']);
    expect(replay.structuredContent).toMatchObject({ idempotentReplay: true });

    const update = { ...create, operation: 'update', idempotencyKey: randomUUID() };
    const stale = await call(planner, update);
    photo[50] = 0x62; // Same size, same media type, different digest.
    await writeFile(sourcePath, photo);
    expect((await apply(stale.structuredContent!['confirmationToken'])).isError).toBe(true);
    const changed = await call(planner, create);
    const conflict = await apply(changed.structuredContent!['confirmationToken']);
    expect(conflict.isError).toBe(true);
    expect(JSON.stringify(conflict)).toContain('idempotency key');
    const revoked = await call(planner, update);
    await call('joomla_permission_revoke', { grantId });
    expect((await apply(revoked.structuredContent!['confirmationToken'])).isError).toBe(true);
    expect(requests).toHaveLength(1);

    await grant();
    const patch = await call(planner, update);
    const updated = await apply(patch.structuredContent!['confirmationToken']);
    expect(updated.structuredContent).toMatchObject({ action: 'media.files.update', idempotentReplay: false });
    expect(requests).toEqual([
      { method: 'POST', url: '/api/index.php/v1/media/files', key: create.idempotencyKey,
        body: { path: 'local-images:news/photo.jpg', override: false, content } },
      { method: 'PATCH', url: '/api/index.php/v1/media/files/news/photo.jpg', key: update.idempotencyKey,
        body: { path: 'local-images:', override: true, content: photo.toString('base64') } },
    ]);
    const visible = JSON.stringify([plan, created, replay, patch, updated, audit()]);
    expect(visible).not.toContain(root);
    expect(visible).not.toContain(content.slice(0, 64));
    expect(visible).not.toContain(secrets.TOKEN);
    expect(audit()).toContain('write.applied');
    expect(audit()).toContain('write.failed');
  }, 15_000);
});
