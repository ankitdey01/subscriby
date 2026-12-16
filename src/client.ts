import { Client, Events, GatewayIntentBits } from 'discord.js';
import { clientReady } from './events/clientReady.ts';
import { interactionCreate } from './events/interactionCreate.ts';
import type { Store } from './store.ts';

export function createClient(store: Store) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once(Events.ClientReady, clientReady);
  client.on(Events.InteractionCreate, interaction => interactionCreate(interaction, store));
  client.on(Events.GuildDelete, guild => store.db.prepare('DELETE FROM routes WHERE guild = ?').run(guild.id));
  client.on(Events.ChannelDelete, channel => store.db.prepare('DELETE FROM routes WHERE destination = ?').run(channel.id));
  client.on(Events.Error, console.error);
  return client;
}
