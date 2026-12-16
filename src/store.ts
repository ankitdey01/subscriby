import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Upload } from './youtube.ts';

export type Topic = {
  source: string;
  name: string;
  icon: string | null;
  key: string;
  secret: string;
  active: number;
  expires: number;
};

export type Delivery = Upload & { destination: string; icon: string | null; attempts: number };

export class Store {
  db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS topics (
        source TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT,
        key TEXT UNIQUE NOT NULL, secret TEXT NOT NULL,
        renew INTEGER DEFAULT 0, expires INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS routes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT NOT NULL,
        destination TEXT NOT NULL, source TEXT REFERENCES topics,
        added INTEGER NOT NULL, UNIQUE(destination, source)
      );
      CREATE INDEX IF NOT EXISTS by_source ON routes(source);
      CREATE VIEW IF NOT EXISTS leases AS
        SELECT *, EXISTS(SELECT 1 FROM routes WHERE routes.source = topics.source) AS active
        FROM topics;
      CREATE TABLE IF NOT EXISTS deliveries (
        destination TEXT NOT NULL, video TEXT NOT NULL, source TEXT NOT NULL,
        title TEXT, author TEXT, published INTEGER, attempts INTEGER DEFAULT 0,
        retry INTEGER, PRIMARY KEY(destination, video)
      );
      CREATE INDEX IF NOT EXISTS pending ON deliveries(retry, published) WHERE retry IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS cleanup AFTER DELETE ON routes BEGIN
        DELETE FROM deliveries WHERE destination = OLD.destination AND source = OLD.source AND retry IS NOT NULL;
        UPDATE topics SET renew = 0 WHERE source = OLD.source
          AND NOT EXISTS(SELECT 1 FROM routes WHERE source = OLD.source);
      END;
    `);
  }

  add(guild: string, destination: string, channel: Pick<Topic, 'source' | 'name' | 'icon'>) {
    const { source, name, icon } = channel;
    const previous = this.db.prepare('SELECT active FROM leases WHERE source = ?').get(source);
    this.db.prepare(`INSERT INTO topics(source, name, icon, key, secret) VALUES(?,?,?,?,?)
      ON CONFLICT(source) DO UPDATE SET
        name = CASE WHEN excluded.name = source THEN name ELSE excluded.name END,
        icon = coalesce(excluded.icon, icon)`)
      .run(source, name, icon, randomBytes(24).toString('hex'), randomBytes(32).toString('hex'));
    const result = this.db.prepare('INSERT OR IGNORE INTO routes(guild,destination,source,added) VALUES(?,?,?,?)')
      .run(guild, destination, source, Date.now());
    if (!previous?.active) this.db.prepare('UPDATE topics SET renew = 0, expires = 0 WHERE source = ?').run(source);
    return result.changes ? Number(result.lastInsertRowid) : null;
  }

  list(guild: string) {
    return this.db.prepare(`SELECT id, destination, source, name, expires FROM routes JOIN topics USING(source)
      WHERE guild = ? ORDER BY id`).all(guild);
  }

  remember(channel: Pick<Topic, 'source' | 'name' | 'icon'>) {
    this.db.prepare('UPDATE topics SET name = ?, icon = coalesce(?, icon) WHERE source = ?')
      .run(channel.name, channel.icon, channel.source);
  }

  remove(guild: string, id: number) {
    return this.db.prepare('DELETE FROM routes WHERE guild = ? AND id = ?').run(guild, id).changes;
  }

  removeDestination(destination: string) {
    this.db.prepare('DELETE FROM routes WHERE destination = ?').run(destination);
  }

  topic(key: string) {
    return this.db.prepare('SELECT * FROM leases WHERE key = ?').get(key) as Topic | undefined;
  }

  due() {
    return this.db.prepare('SELECT * FROM leases WHERE renew <= ? ORDER BY renew LIMIT 20').all(Date.now()) as Topic[];
  }

  verified(topic: Topic, seconds: number) {
    if (!topic.active) {
      this.db.prepare('DELETE FROM topics WHERE key = ?').run(topic.key);
      return;
    }
    const now = Date.now();
    this.db.prepare('UPDATE topics SET renew = ?, expires = ? WHERE key = ?')
      .run(now + seconds * 800, now + seconds * 1000, topic.key);
  }

  enqueue(upload: Upload) {
    this.db.prepare('UPDATE topics SET name = ? WHERE source = ? AND name = source').run(upload.author, upload.source);
    this.db.prepare(`INSERT OR IGNORE INTO deliveries(destination,video,source,title,author,published,retry)
      SELECT destination, ?, source, ?, ?, ?, 0 FROM routes WHERE source = ? AND added <= ?`)
      .run(upload.video, upload.title, upload.author, upload.published, upload.source, upload.published);
  }

  next() {
    return this.db.prepare(`SELECT deliveries.*, icon FROM deliveries JOIN topics USING(source)
      WHERE retry <= ? ORDER BY retry, published LIMIT 1`).get(Date.now()) as Delivery | undefined;
  }

  pending(job: Delivery) {
    return this.db.prepare('SELECT 1 FROM deliveries WHERE destination = ? AND video = ? AND retry IS NOT NULL')
      .get(job.destination, job.video);
  }

  finish(job: Delivery, success: boolean) {
    if (success) {
      this.db.prepare('UPDATE deliveries SET retry = NULL, title = NULL, author = NULL WHERE destination = ? AND video = ?')
        .run(job.destination, job.video);
    } else {
      const delay = Math.min(3600, 15 * 2 ** job.attempts);
      this.db.prepare('UPDATE deliveries SET retry = ?, attempts = attempts + 1 WHERE destination = ? AND video = ?')
        .run(Date.now() + delay * 1000, job.destination, job.video);
    }
  }
}
