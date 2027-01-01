#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveConfiguration } from '../../dist/config/load.js';
import { JoomlaApiClient } from '../../dist/infrastructure/api/joomla-api-client.js';
import { JoomlaApiError } from '../../dist/infrastructure/api/joomla-api-error.js';
import { createStdioLiveSession } from '../../dist/live-test/transports.js';

// Only the disposable Joomla installation created by run-joomengine.sh.
const [file, evidenceFile, disposable] = process.argv.slice(2);
assert.ok(file && evidenceFile && disposable === '--disposable',
  'Usage: verify-media-uploads.mjs CONFIG EVIDENCE --disposable');
const raw = JSON.parse(await readFile(file, 'utf8'));
const site = 'fixture';
const api = (await resolveConfiguration(raw)).sites.get(site)?.api;
assert.ok(api?.allowInsecureLoopback, 'The fixture must explicitly enable loopback HTTP.');
const origin = new URL(api.baseUrl);
assert.equal(origin.protocol, 'http:');
assert.equal(origin.hostname, '127.0.0.1');

const directory = await mkdtemp(join(await realpath(tmpdir()), 'joomla-mcp-media-'));
const configurationFile = join(directory, 'sites.json');
const root = join(directory, 'source');
const sourcePath = join(root, 'photo.png');
const name = `mcp-${randomUUID()}.png`;
const destination = `local-images:/${name}`;
const evidence = { issue: 87, transport: 'stdio', checks: [], status: 'FAIL' };
try {
  await mkdir(root, { mode: 0o700 });
  raw.sites[site].localMediaUploads = { allowedRoots: [root], allowedMimeTypes: ['image/png'], maxBytes: 1024 };
  await writeFile(configurationFile, JSON.stringify(raw), { mode: 0o600 });
  const session = await createStdioLiveSession({ configurationFile });
  try {
    await verify(session);
  } finally {
    await session.close();
  }
  evidence.status = 'PASS';
} finally {
  await rm(directory, { recursive: true, force: true });
  await writeFile(evidenceFile, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
}

async function verify(session) {
  const plan = operation => session.call({
    name: 'joomla_media_file_upload_plan',
    arguments: { site, operation, sourcePath, destination, idempotencyKey: randomUUID() },
  });
  const apply = ({ confirmationToken }) => session.call({ name: 'joomla_write_apply', arguments: { confirmationToken } });
  const first = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const second = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12P4//8/AAX+Av7czFnnAAAAAElFTkSuQmCC', 'base64');
  await writeFile(sourcePath, first, { mode: 0o600 });
  await assert.rejects(() => plan('create'), /No active operator permission grant/);
  evidence.checks.push('grant required');

  const request = await session.call({
    name: 'joomla_permission_request',
    arguments: { site, toolsets: ['media.write'], duration: '30-minutes', reason: 'Verify disposable media uploads.' },
  });
  await session.call({
    name: 'joomla_permission_approve',
    arguments: { requestId: request.requestId, acknowledgement: request.acknowledgement },
  });
  const create = await plan('create');
  assert.equal(create.operation.preflight.sha256, createHash('sha256').update(first).digest('hex'));
  assert.equal(await readDestination(), null, 'Planning must leave the unique destination absent.');
  try {
    await apply(create);
    assert.deepEqual(await readDestination(), first);
    evidence.checks.push('create persisted');

    const stale = await plan('update');
    await writeFile(sourcePath, second);
    await assert.rejects(() => apply(stale), /changed/i);
    assert.deepEqual(await readDestination(), first);
    evidence.checks.push('changed source rejected');

    await apply(await plan('update'));
    assert.deepEqual(await readDestination(), second);
    evidence.checks.push('update persisted');
  } finally {
    // A response failure can still leave the new file in Joomla.
    if (await readDestination() !== null) {
      await apply(await session.call({
        name: 'joomla_action_write_plan',
        arguments: { site, action: 'media.files.delete', input: { path: destination }, transport: 'api', idempotencyKey: randomUUID() },
      }));
    }
    assert.equal(await readDestination(), null, 'The uploaded fixture must be removed.');
    evidence.checks.push('cleanup verified');
  }
}

// Query the Joomla Media API independently of the mutation receipt. A static
// URL can serve the folder index with HTTP 200 when the file is missing.
async function readDestination() {
  try {
    const response = await new JoomlaApiClient().get(api, `v1/media/files/local-images%3A/${name}`, {
      content: true, v: randomUUID(),
    });
    const file = response.data.data.attributes;
    assert.equal(file.name, name);
    return Buffer.from(file.content, 'base64');
  } catch (error) {
    if (error instanceof JoomlaApiError && error.httpStatus === 404) return null;
    throw error;
  }
}
