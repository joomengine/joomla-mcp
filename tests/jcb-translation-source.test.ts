import { afterEach, describe, expect, it, vi } from 'vitest';
import { JoomlaWriteService } from '../src/application/joomla-write-service.js';
import { SiteRegistry } from '../src/application/site-registry.js';
import type { Configuration, SiteConfig } from '../src/config/schema.js';
import { JoomlaApiClient } from '../src/infrastructure/api/joomla-api-client.js';
import { readJcbApiAction } from '../src/jcb/api.js';
import { getJcbApiAction } from '../src/jcb/catalog.js';
import { JcbDiscovery } from '../src/jcb/discovery.js';
import type { ConfirmationPlan } from '../src/security/confirmation-service.js';

const resource = 'language_translations';
const path = '/api/index.php/v1/componentbuilder/' + resource;
const action = 'jcb.api.language_translations.create';
const idempotencyKey = '8c736fa8-c421-4622-b699-6d95a3d61ac9';
const source = 'Sent to %s';
const translation = {translation0: { language: 'nl-NL', translation: 'Verstuurd naar %s' }};
const components = ['1c20aec5-bf1a-44e7-9deb-d1c920ca591d'];
const input = { data: { source, translation, components } };
const create = { action, input, idempotencyKey };

function fixture() {
  const site: SiteConfig = {
    id: 'builder',
    toolsets: new Set(['jcb.read', 'jcb.write']),
    api: { baseUrl: 'https://builder.test', tokenEnv: 'TOKEN', token: 'authorized',
      timeoutMs: 1000, maxResponseBytes: 10000, maxPageSize: 10 },
  };
  const config: Configuration = {
    defaultSite: site.id,
    approval: { secret: 'local-test-confirmation-key-thirty-two-bytes', ttlMs: 60000 },
    sites: new Map([[site.id, site]]),
  };
  const api = new JoomlaApiClient();
  const discovery = new JcbDiscovery(api);
  const writes = new JoomlaWriteService(config, new SiteRegistry(config), api);
  const native = { header: 'create', source, type: 'joomla_components', list: [] as unknown[],
    selectors: {} as Record<string, unknown> };
  const post = vi.fn();
  const patch = vi.fn();
  const fetch = vi.fn(async (url: URL, request: RequestInit) => {
    const headers = new Headers(request.headers);
    const reply = (data: unknown, status = 200) => Response.json({ data }, {
      status, headers: native.header ? { 'X-JCB-Translation-Source': native.header } : {},
    });
    if (url.pathname === path && request.method === 'GET') return reply(native.list);
    if (url.pathname === path && request.method === 'POST') {
      post(JSON.parse(String(request.body)), headers.get('idempotency-key'));
      return reply({ type: resource, id: '72', attributes: input.data }, 201);
    }
    if (url.pathname === path + '/72' && request.method === 'PATCH') {
      patch(JSON.parse(String(request.body)));
      return reply({ type: resource, id: '72', attributes: {} });
    }
    if (url.pathname === path + '/72' && request.method === 'GET') {
      return reply({ type: resource, id: '72',
        attributes: { source: native.source, translation: JSON.stringify(translation), ...native.selectors },
        relationships: { components: { data: components.map(id => ({ id, type: native.type })) } },
      });
    }
    throw new Error('Unexpected native translation route');
  });
  vi.stubGlobal('fetch', fetch);
  const approve = async () => {
    const grant = await writes.requestPermission({
      duration: '30-minutes', toolsets: ['jcb.write'], reason: 'Verify approved translation creation.',
    });
    await writes.approvePermission(grant.requestId, grant.acknowledgement);
  };
  const search = (target = site) =>
    discovery.search(target, { text: action, includeWrites: true }, undefined, () => true);
  return { site, discovery, search, api, writes, fetch, native, post, patch, approve };
}

afterEach(() => vi.unstubAllGlobals());

describe('JCB translation source creation', () => {
  it('only exposes a required nonblank source on supported POSTs for the selected identity', async () => {
    const { site, discovery, search, api, fetch, native } = fixture();
    expect(await search()).toMatchObject([{ id: action }]);
    expect(await discovery.describe(site, action, undefined)).toMatchObject({
      availability: { executable: true },
      action: {
        fields: { source: { readonly: false, disabled: false, filter: 'safehtml' } },
        inputSchema: { properties: { data: { properties: { source: { type: 'string', pattern: '\\S' } }, required: ['source'] } } },
      },
    });
    expect(await discovery.describe(site, 'jcb.api.language_translations.update', undefined))
      .not.toHaveProperty('action.inputSchema.properties.data.properties.source');
    expect(getJcbApiAction(action)?.fields.source).toMatchObject({ readonly: true, disabled: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1].headers).toMatchObject({ Authorization: 'Bearer authorized' });
    const list = getJcbApiAction('jcb.api.language_translations.list')!;
    expect((await readJcbApiAction(api, site.api!, list, {})).headers).toEqual({});
    native.header = '';
    expect(await search({ ...site, api: { ...site.api!, token: 'other' } })).toEqual([]);
    expect(await search()).toHaveLength(1);
    expect(await discovery.search(site, { text: action, includeWrites: true }, undefined, t => t !== 'jcb.write'))
      .toEqual([]);
  });

  it.each(['', 'true', 'create, create', 'update'])('fails closed for header %j', async header => {
    const { search, native, post, writes, discovery, site } = fixture();
    native.header = header;
    expect(await search()).toEqual([]);
    expect(await discovery.describe(site, action, undefined)).toMatchObject({ availability: { executable: false } });
    await expect(writes.planAction({ ...create, dryRun: true })).rejects.toThrow('did not confirm translation source creation');
    expect(post).not.toHaveBeenCalled();
  });

  it('requires a valid native collection even when the header is present', async () => {
    const { search, native, writes, post } = fixture();
    native.list = [{ type: 'languages', attributes: {} }];
    expect(await search()).toEqual([]);
    await expect(writes.planAction({ ...create, dryRun: true })).rejects.toThrow('unavailable');
    expect(post).not.toHaveBeenCalled();
  });

  it('rejects missing or blank text, control fields and retargeting before mutation', async () => {
    const { writes, post } = fixture();
    for (const invalid of [
      { data: { translation } }, ...['', '  \n ', null, 123, false, []].map(source => ({ data: { source } })),
      { data: { source, id: 72 } }, { id: 72, data: { source } }, { sourceCreateDisabled: false, data: { source } },
    ]) {
      await expect(writes.planAction({ ...create, input: invalid, dryRun: true })).rejects.toThrow();
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('checks the capability again before dispatch even when discovery cached success', async () => {
    const { writes, native, post, approve, search } = fixture();
    expect(await search()).toHaveLength(1);
    await approve();
    const issued = await writes.planAction(create) as ConfirmationPlan;
    native.header = '';
    await expect(writes.apply(issued.confirmationToken)).rejects.toThrow('no longer confirms');
    expect(post).not.toHaveBeenCalled();
  });

  it.each(['components', 'plugins', 'modules'])('requires GUID arrays for %s on create and update', async name => {
    const { site, discovery, writes, post, patch } = fixture();
    for (const operation of ['create', 'update']) {
      const id = 'jcb.api.language_translations.' + operation;
      expect(await discovery.describe(site, id, undefined)).toHaveProperty(
        'action.inputSchema.properties.data.properties.' + name + '.items', { type: 'string', format: 'uuid' },
      );
      for (const invalid of [1, null, components[0], [42], [null], [''], ['bad'], [...components, 0]]) {
        const data = { [name]: invalid };
        const input = operation === 'create' ? { data: { ...data, source } } : { id: 72, data };
        await expect(writes.planAction({ action: id, input, idempotencyKey, dryRun: true }))
          .rejects.toThrow(/GUID|selection/);
      }
    }
    expect(post).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
  });

  it.each(['create', 'update'])('compares GUIDs case-insensitively in attributes and relationships on %s', async operation => {
    const { writes, native, post, patch, approve } = fixture();
    const upper = components[0]!.toUpperCase();
    const selectors = { components: [upper], modules: components, plugins: [upper] };
    native.selectors = { modules: [upper], plugins: components };
    if (operation === 'update') native.header = ''; // Legacy PATCH remains available.
    await approve();
    const input = operation === 'create' ? { data: { ...selectors, source } } : { id: 72, data: selectors };
    const plan = await writes.planAction({
      action: 'jcb.api.language_translations.' + operation, input, idempotencyKey,
    }) as ConfirmationPlan;
    await expect(writes.apply(plan.confirmationToken)).resolves.toMatchObject({ verification: { status: 'verified' } });
    const expected = { components, plugins: components, modules: components };
    if (operation === 'create') expect(post).toHaveBeenCalledWith({ ...expected, source }, idempotencyKey);
    else expect(patch).toHaveBeenCalledWith({ ...expected, source: null });
    expect(selectors.components).toEqual([upper]);
  });

  it('requires the exact GUID sequence after normalization', async () => {
    const { writes, native, approve } = fixture();
    native.selectors = { components: [idempotencyKey, ...components] };
    await approve();
    const plan = await writes.planAction({ ...create, input: {
      data: { source, components: [...components, idempotencyKey] },
    } }) as ConfirmationPlan;
    await expect(writes.apply(plan.confirmationToken)).resolves.toMatchObject({ verification: { status: 'uncertain' } });
  });

  it.each(['verified', 'wrong source', 'wrong resource type'])('checks independent item read-back and replay, %s', async run => {
    const { writes, native, post, approve, fetch } = fixture();
    await expect(writes.planAction(create)).rejects.toThrow(/grant/i);
    expect(fetch).not.toHaveBeenCalled();
    await approve();
    const plan = await writes.planAction(create) as ConfirmationPlan;
    expect(plan.operation.preflight?.fields).toEqual(['components', 'source', 'translation']);
    expect(JSON.stringify(plan)).not.toContain(source);
    if (run === 'wrong source') native.source = source + ' changed';
    if (run === 'wrong resource type') native.type = 'joomla_modules';
    const receipt = await writes.apply(plan.confirmationToken);
    expect(receipt).toMatchObject({ verification: { status: run === 'verified' ? 'verified' : 'uncertain', id: '72' } });
    expect(post).toHaveBeenCalledWith(input.data, idempotencyKey);
    const repeat = await writes.planAction(create) as ConfirmationPlan;
    expect(await writes.apply(repeat.confirmationToken)).toEqual({ ...receipt, idempotentReplay: true });
    expect(post).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
