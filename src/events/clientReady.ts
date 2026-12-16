import type { Client } from 'discord.js';
import { commands } from '../commands/index.ts';

export async function clientReady(client: Client<true>) {
  try {
    for (const command of commands) {
      await client.application.commands.create(command.data);
    }
    console.log(`Ready as ${client.user.tag}`);
  } catch (error) {
    console.error('Failed to register slash commands', error);
    process.exitCode = 1;
    await client.destroy();
  }
}
