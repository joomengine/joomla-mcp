import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { extname, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod/v4';

import { getJoomlaWriteAction, resolveJoomlaWriteRequest } from '../catalog/action-catalog.js';
import type { SiteConfig } from '../config/schema.js';
import { resolveReadActionRoute } from '../contracts/route-resolution.js';
import type { PlannedOperation } from '../security/confirmation-service.js';

export const MediaUploadSchema = z.strictObject({
  site: z.string().min(1).optional(),
  operation: z.enum(['create', 'update']),
  sourcePath: z.string().min(1).max(4096).describe('Absolute file inside an operator-approved local staging directory.'),
  destination: z.string().max(1024).regex(/^local-images:\/(?:[A-Za-z0-9][A-Za-z0-9_-]*\/)*[A-Za-z0-9][A-Za-z0-9_-]*\.[a-z]+$/)
    .describe('Joomla target, e.g. local-images:/news/photo.jpg. Use a lowercase extension.'),
  idempotencyKey: z.uuid(),
});

export type MediaUploadInput = z.infer<typeof MediaUploadSchema>;
type MediaType = NonNullable<SiteConfig['localMediaUploads']>['allowedMimeTypes'][number];

const formats = new Map<string, MediaType>([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.pdf', 'application/pdf'],
]);

function signature(bytes: Buffer): MediaType | undefined {
  const head = bytes.toString('latin1', 0, 12);
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  return undefined;
}

async function readSource(site: SiteConfig, sourcePath: string, destination: string) {
  const policy = site.localMediaUploads;
  if (!site.api || !policy || !site.toolsets.has('media.write')) {
    throw new Error('Local media uploads are disabled for this site.');
  }
  if (!isAbsolute(sourcePath) || resolve(sourcePath) !== sourcePath || /[\x00-\x1f\x7f]/.test(sourcePath)
    || (sep === '/' ? sourcePath.includes('\\') : !/^[A-Za-z]:\\[^:]+$/.test(sourcePath))
    || !policy.allowedRoots.some(root => sourcePath.startsWith(root + sep))) {
    throw new Error('The source must be an absolute file inside an allowed staging directory.');
  }
  const mime = formats.get(extname(sourcePath).toLowerCase());
  if (!mime || !policy.allowedMimeTypes.includes(mime) || formats.get(extname(destination)) !== mime) {
    throw new Error('Both file extensions must match an allowed MIME type.');
  }

  // Native filesystem errors can contain sensitive paths. Do not expose them to MCP or the audit sink.
  const content = await readBoundedFile(sourcePath, policy.maxBytes).catch(() => {
    throw new Error('Local media requires a readable, non-empty regular file within the size limit, without links.');
  });
  if (signature(content) !== mime) {
    throw new Error('Media signature and file extensions must agree.');
  }
  return { content, mime, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') };
}

async function readBoundedFile(path: string, maximum: number): Promise<Buffer> {
  // Reject symlinked parents too. Compare the opened descriptor with the checked
  // inode, and read at most one byte beyond its original size even if it grows.
  if (await realpath(path) !== path) throw new Error('Noncanonical source.');
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n || before.size < 1n || before.size > maximum) {
    throw new Error('Invalid file or size.');
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await file.stat({ bigint: true });
    if (!opened.isFile() || opened.nlink !== 1n || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || await realpath(path) !== path) {
      throw new Error('Source changed during open.');
    }
    const bytes = Buffer.alloc(Number(opened.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== Number(opened.size)) throw new Error('Source changed during read.');
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}

export async function prepareMediaUpload(site: SiteConfig, input: MediaUploadInput): Promise<PlannedOperation> {
  const { destination, sourcePath, operation, idempotencyKey } = input;
  const action = getJoomlaWriteAction('media.files.' + operation);
  if (!action || action.toolset !== 'media.write') throw new Error('Media write action unavailable.');
  const { bytes, mime, sha256 } = await readSource(site, sourcePath, destination);
  const relative = destination.slice('local-images:/'.length);
  const update = operation === 'update';
  // A new path in PATCH would move the item. Select only the adapter in the body.
  const path = resolveReadActionRoute(action, update ? { path: relative } : {});
  const body = { path: update ? 'local-images:' : 'local-images:' + relative, override: update };
  const overhead = Buffer.byteLength(JSON.stringify({ ...body, content: '' }));
  if (overhead + 4 * Math.ceil(bytes / 3) > 1_048_576) {
    throw new Error('Encoded media and destination exceed the 1048576-byte Joomla request limit.');
  }

  return {
    site: site.id, action: action.id, method: action.method, path, body, transport: 'api', toolset: action.toolset,
    idempotencyKey, summary: (update ? 'Replace ' : 'Create ') + destination + ' via Joomla Media.',
    localMedia: { sourcePath, destination, bytes, sha256 },
    preflight: { destination, bytes, mime, sha256 },
  };
}

export async function mediaUploadBody(site: SiteConfig, operation: PlannedOperation) {
  const source = operation.localMedia!;
  const file = await readSource(site, source.sourcePath, source.destination);
  if (file.bytes !== source.bytes || file.sha256 !== source.sha256) {
    throw new Error('Local media changed after planning. Review the file and create a new plan.');
  }
  const request = resolveJoomlaWriteRequest(operation.action, {
    ...(operation.method === 'PATCH' ? { path: source.destination.slice('local-images:/'.length) } : {}),
    data: { ...operation.body, content: file.content.toString('base64') },
  });
  if (request.path !== operation.path || request.method !== operation.method || !request.body) {
    throw new Error('The approved media route is no longer available.');
  }
  return request.body;
}
