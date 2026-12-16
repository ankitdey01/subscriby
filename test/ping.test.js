import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { Events } from 'discord.js';
import { createClient } from '../src/client.ts';
import { Store } from '../src/store.ts';

test('registers /ping and replies only to that slash command', async () => {
  const client = createClient(new Store(':memory:'));
  const registered = [];
  client.emit(Events.ClientReady, {
    application: { commands: { create: data => registered.push(data.name) } },
    user: { tag: 'test' },
  });

  const replies = [];
  const ping = {
    isChatInputCommand: () => true,
    commandName: 'ping',
    reply(text) {
      replies.push([this, text]);
    },
  };
  client.emit(Events.InteractionCreate, { ...ping, isChatInputCommand: () => false });
  client.emit(Events.InteractionCreate, { ...ping, commandName: 'unknown' });
  client.emit(Events.InteractionCreate, ping);
  await setImmediate();

  assert.deepEqual(registered, ['ping', 'subscribe', 'unsubscribe', 'subscriptions']);
  assert.equal(replies.length, 1);
  assert.equal(replies[0][0], ping);
  assert.equal(replies[0][1].content, undefined);
  assert.equal(replies[0][1].embeds[0].toJSON().description, 'pong');
});
