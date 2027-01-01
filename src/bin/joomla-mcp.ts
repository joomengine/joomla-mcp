#!/usr/bin/env node

import { resolve } from 'node:path';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { MediaUploadSchema } from '../application/local-media-upload.js';
import { loadConfiguration } from '../config/load.js';
import { createJoomlaMcp } from '../library.js';

async function main(): Promise<void> {
  const configFile = resolve(process.env['JOOMLA_MCP_CONFIG'] ?? 'config/sites.json');
  const configuration = await loadConfiguration(configFile);
  const app = createJoomlaMcp({ configuration });
  const server = app.createServer();
  const transport = new StdioServerTransport();

  // Keep this out of the shared protocol factory, including authenticated HTTP
  // sessions that happen to load the same site configuration.
  if (configuration.approval && [...configuration.sites.values()].some(
    site => site.api && site.localMediaUploads && site.toolsets.has('media.write'),
  )) {
    server.registerTool('joomla_media_file_upload_plan', {
      title: 'Plan a local Joomla media upload',
      description: 'With an active media.write grant, plan a new file or replace an existing file in place. ' +
        'Review the destination, size and SHA-256 before calling joomla_write_apply. Do not send Base64.',
      inputSchema: MediaUploadSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async input => {
      const plan = await app.runtime.writes.planMediaUpload(input);
      return { content: [{ type: 'text', text: JSON.stringify(plan) }], structuredContent: { ...plan } };
    });
  }

  await server.connect(transport);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`JoomEngine MCP for Joomla failed: ${message}\n`);
  process.exitCode = 1;
});
