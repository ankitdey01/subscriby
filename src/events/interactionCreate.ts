import { MessageFlags, PermissionFlagsBits, type Interaction } from 'discord.js';
import { commands } from '../commands/index.ts';
import { ping } from '../commands/ping.ts';
import type { Store } from '../store.ts';
import { replyEmbed } from '../reply.ts';

export async function interactionCreate(interaction: Interaction, store: Store) {
  if (!interaction.isChatInputCommand()) return;

  const command = commands.find(({ data }) => data.name === interaction.commandName);
  if (!command) return;

  try {
    if (command !== ping &&
      (!interaction.inCachedGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild))) {
      return await interaction.reply({ ...replyEmbed('🔒 You need Manage Server to do that.'), flags: MessageFlags.Ephemeral });
    }
    await command.execute(interaction, store);
  } catch (error) {
    console.error(`Failed to run /${interaction.commandName}`, error);
    const reply = replyEmbed('❌ Could not complete that command. Check the bot logs and try again.');
    if (interaction.deferred) await interaction.editReply(reply).catch(console.error);
    else if (!interaction.replied) await interaction.reply({ ...reply, flags: MessageFlags.Ephemeral }).catch(console.error);
  }
}
