import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { Store, Topic } from './store.ts';
import { uploads } from './youtube.ts';

const feed = (source: string) => `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${source}`;

export async function renew(store: Store, base: string) {
  await Promise.all(store.due().map(async topic => {
    // Only the hub's verification callback confirms a lease. Retry unconfirmed requests.
    store.db.prepare('UPDATE topics SET renew = ? WHERE key = ?').run(Date.now() + 300_000, topic.key);
    const mode = topic.active ? 'subscribe' : 'unsubscribe';
    try {
      const response = await fetch('https://pubsubhubbub.appspot.com/subscribe', {
        method: 'POST',
        body: new URLSearchParams({
          'hub.mode': mode,
          'hub.callback': `${base}/websub/${topic.key}`,
          'hub.topic': feed(topic.source),
          'hub.verify': 'async',
          'hub.secret': topic.secret,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      console.error(`WebSub ${mode} failed for ${topic.source}`, error);
    }
  }));
}

function signed(topic: Topic, body: Buffer, signature: string) {
  const match = /^(sha1|sha256|sha384|sha512)=([a-f\d]+)$/i.exec(signature);
  if (!match) return false;
  const digest = createHmac(match[1], topic.secret).update(body).digest();
  return digest.length * 2 === match[2].length && timingSafeEqual(digest, Buffer.from(match[2], 'hex'));
}

export function webhook(store: Store, notify: () => void) {
  return createServer(async (request, response) => {
    const end = (code: number, text = '') => response.writeHead(code, { 'Content-Type': 'text/plain' }).end(text);
    try {
      const url = new URL(request.url!, 'http://localhost');
      const key = /^\/websub\/([a-f0-9]{48})$/.exec(url.pathname)?.[1];
      const topic = key && store.topic(key);
      if (!topic) return end(404);

      if (request.method === 'GET') {
        const query = url.searchParams;
        const mode = query.get('hub.mode');
        const challenge = query.get('hub.challenge');
        const lease = Number(query.get('hub.lease_seconds'));
        if (query.get('hub.topic') !== feed(topic.source)) return end(404);
        if (mode === 'denied') {
          console.error(`WebSub denied subscription for ${topic.source}`);
          return end(204);
        }
        if (!challenge || mode !== (topic.active ? 'subscribe' : 'unsubscribe')) return end(404);
        if (topic.active && (!Number.isSafeInteger(lease) || lease <= 0)) return end(400);
        store.verified(topic, lease);
        return end(200, challenge);
      }

      if (request.method !== 'POST') return end(405);
      if (!topic.active) return end(410);
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 1_048_576) return end(413);
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (!signed(topic, body, String(request.headers['x-hub-signature']))) return end(403);

      let entries;
      try {
        entries = uploads(body.toString('utf8'), topic.source);
      } catch {
        return end(400);
      }
      for (const entry of entries) store.enqueue(entry);
      end(204);
      notify();
    } catch (error) {
      console.error('Webhook failed', error);
      if (!response.headersSent) end(500);
    }
  });
}
