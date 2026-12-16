import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryWorker } from '../src/announcement.ts';
import { Store } from '../src/store.ts';

function queued(t) {
  const store = new Store(':memory:');
  t.after(() => store.db.close());
  const source = 'UCabcdefghijklmnopqrstuv';
  const id = store.add('guild', 'destination', { source, name: 'Artist', icon: null });
  store.enqueue({ source, video: 'abc123xyz_1', author: 'Artist', title: 'New song', published: Date.now() });
  return { store, id };
}

test('removing a subscription while the thumbnail loads cancels the pending post', async t => {
  const { store, id } = queued(t);
  const send = t.mock.fn();
  t.mock.method(globalThis, 'fetch', async url => {
    if (!url.includes('ytimg.com')) return new Response(null, { status: 503 });
    store.remove('guild', id);
    return new Response(Buffer.from([255, 216, 255, 217]), { headers: { 'Content-Type': 'image/jpeg' } });
  });
  const client = { isReady: () => true, channels: { fetch: async () => ({ isSendable: () => true, send }) } };
  await deliveryWorker(client, store)();
  assert.equal(send.mock.callCount(), 0);
  assert.equal(store.next(), undefined);
});

test('only a confirmed deleted destination removes its subscriptions', async t => {
  const { store } = queued(t);
  t.mock.method(console, 'error', () => {});
  let code = 50001;
  const client = { isReady: () => true, channels: { fetch: async () => {
    throw Object.assign(new Error('Discord channel fetch failed'), { code });
  } } };
  const deliver = deliveryWorker(client, store);
  await deliver();
  assert.equal(store.list('guild').length, 1);
  store.db.exec('UPDATE deliveries SET retry = 0');
  code = 10003;
  await deliver();
  assert.equal(store.list('guild').length, 0);
  assert.equal(store.due()[0].active, 0);
});
