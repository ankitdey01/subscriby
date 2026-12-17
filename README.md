<div align="center">

# Subscriby

**Announce new YouTube uploads, Shorts and livestreams in Discord.**

[![Node.js 22.18 or later](https://img.shields.io/badge/Node.js-22.18%2B-43853d?logo=nodedotjs&logoColor=white)](package.json)
[![discord.js 14](https://img.shields.io/badge/discord.js-14-5865f2?logo=discord&logoColor=white)](src/client.ts)
[![Storage SQLite](https://img.shields.io/badge/storage-SQLite-225779?logo=sqlite)](src/store.ts)

[Setup](#setup) · [Commands](#commands) · [Delivery](#delivery) · [Troubleshooting](#troubleshooting)

![YouTube sends an upload to Subscriby, which verifies it and queues an announcement for the Discord releases channel.](.github/delivery.gif)

</div>

Pick a creator and a Discord channel. Subscriby listens for [YouTube push notifications](https://developers.google.com/youtube/v3/guides/push_notifications) and posts a [rich embed](src/announcement.ts) with a thumbnail, a link to the video and a link to the creator. When available, it includes a short description, runtime or stream status, views and publication time.

## Setup

You need **Node.js 22.18+**, a Discord application and a public HTTPS endpoint. Node runs the TypeScript source directly and provides SQLite.

### 1. Install the bot

```sh
git clone https://github.com/ankitdey01/subscriby.git
cd subscriby
npm ci
cp .env.example .env
```

In the [Discord Developer Portal](https://discord.com/developers/applications), install your app on the server with the `bot` and `applications.commands` scopes. No privileged intents are required.

- Grant **View Channel**, **Send Messages** and **Embed Links** in each destination.
- Add **Attach Files** to upload thumbnails directly. Otherwise Discord fetches them from YouTube.

### 2. Connect YouTube

Forward public **GET** and **POST** requests under `/websub/` through an HTTPS reverse proxy or tunnel to the bot on port `3000`. Preserve the path, query string, raw request body and `X-Hub-Signature` header. The hub must be able to reach this route without a login screen.

Fill in [the example settings](.env.example) in your local `.env`.

| Variable | What to enter |
| --- | --- |
| `BOT_TOKEN` | Token from the **Bot** tab in Discord |
| `PUBLIC_URL` | HTTPS origin only, e.g. `https://bot.example.com`. The bot adds the callback path. |
| `PORT` | Local HTTP port, defaults to `3000` |
| `YOUTUBE_API_KEY` | Optional [YouTube Data API v3](https://developers.google.com/youtube/v3/docs/videos/list) key for video details and channel profiles |

> [!IMPORTANT]
> Run one instance with persistent storage for `release.sqlite` and its sidecar files. Keep the database, callback paths and credentials private. Restart after changing `PUBLIC_URL`.

### 3. Try a subscription

Run `npm start`. Startup registers four global commands and preserves unrelated commands. In Discord, try `/ping`, then use your creator handle and destination in place of these examples.

```text
/subscribe youtube:@studio destination:#releases
/subscriptions
```

Wait for 🟢, then publish a new public upload. Edit its title to check that Discord still has just one announcement.

## Commands

Anyone can use `/ping` to get `pong`. The other commands require **Manage Server**.

| Command | What it does |
| --- | --- |
| `/subscribe youtube:@studio destination:#releases` | Send a creator’s uploads to a text or announcement channel. Also accepts a channel ID, channel URL or handle URL. |
| `/subscriptions page:2` | Show ten subscriptions privately. Omit the page to start at the beginning. 🟢 means verified and ⏳ means pending. |
| `/unsubscribe id:1` | Remove the numbered destination from the list. Removing the last destination stops the feed subscription. |

The list buttons expire after five minutes or when you press ✖️.

## Delivery

[WebSub](src/websub.ts) verifies the signature and triggers delivery on arrival. [SQLite](src/store.ts) tracks each video ID per destination, so a title edit won’t trigger a second post. A scheduled stream can be announced before it starts. Going live won’t trigger another alert for that video.

Every 15 seconds the bot checks **local work** for retries and renewals. It renews subscriptions at 80% of the lease and retries failed Discord sends with increasing delays of up to one hour.

> [!NOTE]
> Subscriby skips uploads published before subscription. It doesn’t poll YouTube or backfill history. Recovery after downtime depends on the hub retrying missed notifications.

## Troubleshooting

<details>
<summary><strong>The subscription stays pending</strong></summary>

Check the channel ID and bot logs. Verify that the hub’s GET verification request reaches the bot with its query string intact. If the public tunnel URL changed, update `PUBLIC_URL` and restart.

</details>

<details>
<summary><strong>Channel lookup fails or counts look stale</strong></summary>

Without an API key, the bot reads public YouTube pages, which can change or become unavailable. A new subscription needs a successful lookup. Existing lists and alerts can fall back to saved names or the upload feed. Counts may be hidden or rounded and reflect the time of posting.

</details>

## Development

After installing dependencies, both checks run offline.

```sh
npm test
npm run typecheck
```
