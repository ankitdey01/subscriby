import { EmbedBuilder } from 'discord.js';

export function replyEmbed(description: string) {
  return { embeds: [new EmbedBuilder().setColor(0xff304f).setDescription(description)] };
}
