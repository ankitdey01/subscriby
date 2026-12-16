import { createClient } from './client.ts';
import { deliveryWorker } from './announcement.ts';
import { Store } from './store.ts';
import { renew, webhook } from './websub.ts';

const token = process.env.BOT_TOKEN?.trim();
if (!token) throw new Error('Set BOT_TOKEN in .env before starting the bot.');

const base = process.env.PUBLIC_URL?.trim().replace(/\/+$/, '') ?? '';
if (!base || !URL.canParse(base) || new URL(base).protocol !== 'https:' || new URL(base).origin !== base) {
  throw new Error('Set PUBLIC_URL to an HTTPS origin such as https://bot.example.com.');
}
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');

const store = new Store('release.sqlite');
// Re-register on startup in case the public callback URL changed while offline.
store.db.exec('UPDATE topics SET renew = 0');
const client = createClient(store);
const deliver = deliveryWorker(client, store);
const server = webhook(store, () => void deliver());
server.listen(port).unref();
await client.login(token);

function maintain() {
  void renew(store, base);
  void deliver();
}
maintain();
setInterval(maintain, 15_000).unref();
