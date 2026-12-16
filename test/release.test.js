import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MessagePayload } from 'discord.js';
import { announcement, deliveryWorker } from '../src/announcement.ts';
import { loadVideo } from '../src/video.ts';
import { interactionCreate } from '../src/events/interactionCreate.ts';
import { Store } from '../src/store.ts';
import { renew, webhook } from '../src/websub.ts';
import { resolveChannel } from '../src/youtube.ts';

const source = 'UCabcdefghijklmnopqrstuv';
const channel = { source, name: source, icon: null };
const video = 'abc123xyz_1';
const avatar = 'https://example.org/avatar.png';

test('shared leases, signed Atom callbacks, edits and guild isolation', async t => {
  const store = new Store(':memory:');
  const id = store.add('guild', 'first', channel);
  assert.equal(store.add('guild', 'first', channel), null);
  const second = store.add('other', 'second', channel);
  assert.equal(store.remove('other', id), 0);
  assert.equal(store.due().length, 1);
  const [topic] = store.due();

  const server = webhook(store, () => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); store.db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const callback = `${base}/websub/${topic.key}`;
  const hub = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 202 }));
  await renew(store, base);
  const form = hub.mock.calls[0].arguments[1].body;
  hub.mock.restore();
  assert.equal(form.get('hub.callback'), callback);
  assert.equal(form.get('hub.secret'), topic.secret);
  assert.equal(form.get('hub.mode'), 'subscribe');
  const query = new URLSearchParams({
    'hub.mode': 'subscribe', 'hub.topic': form.get('hub.topic'),
    'hub.challenge': 'a+b', 'hub.lease_seconds': '86400',
  });
  const verify = () => fetch(`${callback}?${query}`);
  assert.equal(await (await verify()).text(), 'a+b');
  assert.ok(store.topic(topic.key).expires > Date.now());
  assert.equal(store.due().length, 0);
  store.db.exec('UPDATE topics SET renew = 0');
  assert.equal(store.due().length, 1);
  query.set('hub.mode', 'unsubscribe');
  assert.equal((await verify()).status, 404);

  const entry = (id, date, owner = source) => `<entry>
    <yt:videoId>${id}</yt:videoId><yt:channelId>${owner}</yt:channelId>
    <title>New &amp; live 🎤</title><author><name>Artist</name></author>
    <published>${date}</published></entry>`;
  const now = new Date().toISOString();
  const body = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
    ${entry(video, now)}${entry('old123xyz_1', '2020-01-01T00:00:00Z')}
    ${entry('bad123xyz_1', now, 'another-channel')}</feed>`;
  function post(xml, key = topic.secret) {
    const signature = createHmac('sha1', key).update(xml).digest('hex');
    return fetch(callback, { method: 'POST', body: xml, headers: { 'X-Hub-Signature': 'sha1=' + signature } });
  }
  assert.equal((await post(body, 'wrong')).status, 403);
  assert.equal(store.next(), undefined);
  assert.equal((await post(body)).status, 204);
  const first = store.next();
  assert.equal(first.title, 'New & live 🎤');
  assert.equal(first.video, video);
  store.finish(first, true);
  assert.equal((await post(body.replace('New', 'Edited'))).status, 204);
  const remaining = store.next();
  assert.notEqual(remaining.destination, first.destination);
  store.finish(remaining, true);
  assert.equal(store.next(), undefined);
  store.remove('guild', id);
  assert.equal(store.topic(topic.key).active, 1);
  store.remove('other', second);
  assert.equal(store.topic(topic.key).active, 0);
  assert.equal(await (await verify()).text(), 'a+b');
  assert.equal(store.topic(topic.key), undefined);
});

test('an unavailable thumbnail gets one retry, then a failed send survives restart with the same nonce', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  const dir = mkdtempSync(join(tmpdir(), 'release-test-'));
  const path = join(dir, 'test.sqlite');
  let store = new Store(path);
  t.after(() => { store.db.close(); rmSync(dir, { recursive: true }); });
  store.add('guild', 'first', channel);
  const upload = { source, video, title: 'New release', author: 'Artist', published: Date.now() };
  store.enqueue(upload);
  const messages = [];
  const client = {
    isReady: () => true, user: { displayAvatarURL: () => avatar },
    channels: { fetch: async () => ({
      isSendable: () => true,
      send: async message => {
        messages.push(message);
        if (messages.length === 1) throw new Error('offline');
      },
    }) },
  };
  t.mock.method(console, 'error', () => {});
  await deliveryWorker(client, store)();
  assert.equal(messages.length, 0);
  assert.equal(store.next(), undefined);
  store.db.exec('UPDATE deliveries SET retry = 0 WHERE retry IS NOT NULL');
  await deliveryWorker(client, store)();
  assert.equal(messages.length, 1);
  store.db.close();
  store = new Store(path);
  store.db.exec('UPDATE deliveries SET retry = 0 WHERE retry IS NOT NULL');
  const deliver = deliveryWorker(client, store);
  await Promise.all([deliver(), deliver()]);
  store.enqueue(upload);
  await deliver();
  assert.equal(messages.length, 2);
  assert.equal(messages[0].nonce, messages[1].nonce);
  const embed = messages[1].embeds[0].toJSON();
  assert.equal(embed.title, upload.title);
  assert.equal(embed.url, `https://www.youtube.com/watch?v=${video}`);
  assert.equal(messages[1].components[0].toJSON().components.length, 2);
});

test('video artwork uses the best available JPEG and a single row of real video details', async t => {
  delete process.env.YOUTUBE_API_KEY;
  const job = { source, video, title: 'New release', author: 'Artist', destination: '1', published: Date.now() };
  const videoDetails = {
    channelId: source, videoId: video, lengthSeconds: '76', viewCount: '1234',
    shortDescription: 'https://example.org\nBehind the scenes with our team.\n#news',
  };
  const jpeg = Buffer.from([255, 216, 255, 217]);
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/watch?')) return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({ videoDetails })};</script>`);
    return new Response(jpeg, { status: url.endsWith('hq720.jpg') ? 200 : 404, headers: { 'content-type': 'image/jpeg' } });
  });
  const info = await loadVideo(job);
  const message = announcement(job, null, info, true);
  const embed = message.embeds[0].toJSON();
  assert.equal(embed.description, 'Behind the scenes with our team.');
  assert.equal(embed.author.name, job.author);
  assert.equal(embed.footer.text, '1:16   •   1,234 views');
  assert.equal(embed.fields, undefined);
  assert.equal(embed.image.url, 'attachment://' + message.files[0].name);
  assert.deepEqual(message.files[0].attachment, jpeg);
  const payload = await MessagePayload.create({ client: { options: {} } }, message).resolveBody().resolveFiles();
  assert.equal(payload.body.embeds[0].image.url, 'attachment://' + payload.files[0].name);
  assert.deepEqual(payload.files[0].data, jpeg);
  const linked = announcement(job, null, info, false);
  assert.equal(linked.files.length, 0);
  assert.equal(linked.embeds[0].toJSON().image.url, `https://i.ytimg.com/vi/${video}/hq720.jpg`);
});

test('API video metadata supports long videos and skips empty counts', async t => {
  process.env.YOUTUBE_API_KEY = 'test';
  t.after(() => { delete process.env.YOUTUBE_API_KEY; });
  t.mock.method(globalThis, 'fetch', async url => url.includes('/v3/videos?')
    ? Response.json({ items: [{ snippet: { channelId: source }, contentDetails: { duration: 'PT1H2M3S' } }] })
    : new Response(null, { status: 404 }));
  const job = { source, video, title: 'Concert', author: 'Artist', destination: '1', published: Date.now() };
  const info = await loadVideo(job);
  const embed = announcement(job, null, info, false).embeds[0].toJSON();
  assert.equal(embed.footer.text, '1:02:03');
  assert.equal(embed.description, undefined);
});

test('admin commands check permissions and manage only the current guild', async t => {
  const store = new Store(':memory:');
  t.after(() => store.db.close());
  delete process.env.YOUTUBE_API_KEY;
  const data = {
    metadata: { channelMetadataRenderer: { externalId: source, title: 'Studio Music', vanityChannelUrl: 'https://youtube.com/@studio' } },
    header: { pageHeaderRenderer: { content: { pageHeaderViewModel: {
      metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ accessibilityLabel: '12K subscribers, 33 videos' }] }] } },
    } } } },
  };
  t.mock.method(globalThis, 'fetch', async () => new Response(`<script>var ytInitialData = ${JSON.stringify(data)};</script>`));
  const profile = await resolveChannel('https://www.youtube.com/@studio');
  assert.equal(profile.name, 'Studio Music');
  assert.equal(profile.stats, '12K subscribers • 33 videos');
  const replies = [];
  const capture = async msg => {
    assert.equal(msg.content, undefined);
    replies.push(msg.embeds[0].toJSON().description);
    return { createMessageComponentCollector: () => new EventEmitter() };
  };
  const interaction = {
    commandName: 'subscribe', guildId: 'guild', guild: { members: { me: {} } },
    isChatInputCommand: () => true, inCachedGuild: () => true, memberPermissions: { has: () => false },
    options: {
      getChannel: () => ({ id: 'first', permissionsFor: () => ({ has: () => true }) }),
      getString: () => source, getInteger: () => 1,
    },
    client: { emojis: { cache: new Map() } },
    deferReply: async () => {}, reply: capture, editReply: capture,
  };
  await interactionCreate(interaction, store);
  assert.match(replies.pop(), /Manage Server/);
  interaction.memberPermissions.has = () => true;
  await interactionCreate(interaction, store);
  assert.match(replies.pop(), /@studio/);
  await interactionCreate({ ...interaction, commandName: 'subscriptions' }, store);
  assert.ok(replies.pop().includes(`[Studio Music](https://www.youtube.com/channel/${source}) → <#first>`));
  await interactionCreate({ ...interaction, commandName: 'unsubscribe' }, store);
  assert.equal(store.list('guild').length, 0);
});

test('subscription buttons navigate ten rows at a time and disable on close or timeout', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const store = new Store(':memory:');
  t.after(() => store.db.close());
  for (let i = 1; i <= 21; i++) store.add('guild', String(i), channel);
  const collector = new EventEmitter();
  collector.stop = reason => collector.emit('end', [], reason);
  let page;
  const update = async message => {
    page = JSON.parse(JSON.stringify(message));
    return { createMessageComponentCollector: () => collector };
  };
  const user = { id: 'owner' };
  await interactionCreate({
    commandName: 'subscriptions', guildId: 'guild', user, client: { emojis: { cache: new Map() } },
    isChatInputCommand: () => true, inCachedGuild: () => true, memberPermissions: { has: () => true },
    options: { getInteger: () => 2 }, deferReply: async () => {}, editReply: update,
  }, store);
  const click = action => collector.listeners('collect')[0]({ user, customId: `pagination-${action}Page`, update, deferUpdate: async () => {} });
  const disabled = () => page.components[0].components.map(button => button.disabled);
  assert.match(page.embeds[0].description, /<#11>/);
  await click('previous');
  assert.deepEqual(disabled(), [true, true, false, false, false]);
  await click('last');
  assert.match(page.embeds[0].description, /<#21>/);
  assert.deepEqual(disabled(), [false, false, false, true, true]);
  await click('first');
  await click('next');
  assert.match(page.embeds[0].footer.text, /Page 2 of 3/);
  await click('close');
  assert.ok(disabled().every(Boolean));
  collector.emit('end', [], 'time');
  assert.ok(disabled().every(Boolean));
});
