# Release

Release turns [YouTube push notifications](https://developers.google.com/youtube/v3/guides/push_notifications) into Discord announcements. Each embed links the creator and video, with a large thumbnail, a short description, runtime or stream status, views and publication time when available. Counts are a snapshot at posting time.

## Run the bot

1. Use Node.js 22.18+ and run `npm ci` after cloning. Node runs the TypeScript source and SQLite directly.
2. Install your [Discord application](https://discord.com/developers/applications) with the `bot` and `applications.commands` scopes. Give it **View Channel**, **Send Messages**, and **Embed Links** in each destination. Grant **Attach Files** to upload the thumbnail with the post. Otherwise Discord fetches the image from YouTube. No privileged intents are needed.
3. Expose the bot through an HTTPS reverse proxy or tunnel. Forward public GET and POST requests under `/websub/` to the local HTTP server on port 3000. Preserve the path, query string, raw body and `X-Hub-Signature` header. Exclude this route from interactive login screens.
4. Copy `.env.example` to `.env` if needed. Fill in the following settings and run `npm start`.

| Setting | Value |
| --- | --- |
| `BOT_TOKEN` | Token from the Discord application's Bot tab |
| `PUBLIC_URL` | Public HTTPS origin such as `https://release.example.com`, without a path |
| `PORT` | Local HTTP port, default `3000` |
| `YOUTUBE_API_KEY` | Optional [YouTube Data API v3](https://developers.google.com/youtube/v3/docs/videos/list) key to prefer the official API for video details and channel profiles |

Use one running instance and persistent storage for `release.sqlite` and its sidecar files. Keep the database, callback paths and credentials private. Restart after changing the public URL.

## Discord commands

Anyone can run `/ping` to get `pong`. The other commands require **Manage Server**. Startup registers all four commands globally and preserves unrelated commands.

- `/subscribe youtube:UC… destination:#releases` adds a destination. Paste a channel ID, `@handle`, or YouTube channel or handle URL.
- `/subscriptions` shows 10 subscriptions per private embed. 🟢 means verified and ⏳ means awaiting verification. Use the optional `page` parameter to jump to a page, then navigate with the buttons. The controls expire after five minutes or when you press ✖️.
- `/unsubscribe id:1` removes that destination. The bot unsubscribes from the YouTube feed when the last destination is removed.

If a subscription stays pending, check the channel ID, proxy routing and bot logs. Without an API key, Release reads public YouTube channel pages. These can change or be unavailable. New subscriptions need a successful lookup. Lists and alerts fall back to saved names or the upload feed. Counts reflect what YouTube publishes and may be rounded or hidden.

## Delivery behavior

The bot checks signatures, ignores videos published before subscription, and saves each video ID per Discord destination. Videos, Shorts and livestreams all use the same feed. A scheduled stream can appear before it goes live. The bot announces the first eligible notification for that video, without a second alert at stream start.

Incoming notifications trigger delivery immediately. Every 15 seconds the bot checks local SQLite for pending renewals and retries. It renews at 80% of the lease and retries failed Discord sends with increasing delays up to one hour. There is no YouTube polling or historical backfill. Uploads missed during an outage depend on the hub retrying delivery.

Run `npm test` and `npm run typecheck` offline. To check a live installation, wait for 🟢, publish a new public upload, and verify that editing its title doesn't post another announcement.
