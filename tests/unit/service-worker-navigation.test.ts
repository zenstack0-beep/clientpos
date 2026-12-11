import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const origin = 'https://blue-water.test';
type Navigate = { request: { url: string; mode: string; method: string }; respondWith: (response: Promise<Response>) => void; waitUntil: (task: Promise<unknown>) => void };

function fixture({ online = false, ready = true } = {}) {
  let onFetch: (event: Navigate) => void;
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    URL, Response, fetch: async () => { if (!online) throw new Error('offline'); return new Response('network'); },
    self: { location: { origin }, addEventListener: (event: string, handler: (event: Navigate) => void) => { if (event === 'fetch') onFetch = handler; } },
    caches: { open: async () => ({
      match: async (path: string) => path === '/offline' ? (ready ? new Response('cached offline app') : undefined) : new Response('cached public page'),
      put: async () => undefined
    }) }
  });
  return (path: string) => new Promise<Response>(resolve => onFetch({ request: { url: origin + path, mode: 'navigate', method: 'GET' }, respondWith: task => void task.then(resolve), waitUntil: () => undefined }));
}

describe('automatic offline launch', () => {
  it.each(['/', '/login', '/dashboard/pos'])('opens the cached workspace from %s when connectivity is lost', async path => {
    const response = await fixture()(path);
    const target = new URL(response.headers.get('Location')!);
    expect(response.status).toBe(302);
    expect(target.pathname).toBe('/offline');
    expect(target.searchParams.get('from')).toBe(path.startsWith('/dashboard') ? path : null);
  });

  it('keeps setup separate and keeps the online sign-in or first-use fallback', async () => {
    expect(await (await fixture()('/offline')).text()).toBe('cached offline app');
    expect(await (await fixture()('/setup')).text()).toBe('cached public page');
    expect(await (await fixture({ ready: false })('/')).text()).toBe('cached public page');
    expect(await (await fixture({ online: true })('/')).text()).toBe('network');
  });
});
