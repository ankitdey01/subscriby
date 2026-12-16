import type { ChatInputCommandInteraction } from 'discord.js';
import { replyEmbed } from '../reply.ts';

export const ping = {
  data: { name: 'ping', description: 'Check if the bot is online.' },
  execute(interaction: ChatInputCommandInteraction) {
    return interaction.reply(replyEmbed('pong'));
  },
};
