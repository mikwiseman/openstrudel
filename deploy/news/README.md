# Wai News on Wolf

One editor and one active schedule serve the Telegram group and OpenStrudel. Install `soul.md` as the News employee's instructions, `radar.md` as the existing Breaking request and `SKILL.md` in its workspace. Preserve the skill's scripts and collector state. The five-minute gate can wake that same schedule. Disable the old Daily Digest and Deep Dive requests, keeping their history. Fold analysis into individual stories.

Set `news.sharedChat.<conversationId>` to the existing Telegram destination, `news.telegramDailyCap` to `14` and `news.telegramEdition` to `off`. This desk overrides the Home's alerts-only selection. A paused chat or Home-wide app-only setting stops publication. The usual pace is 8–12 original stories, with quieter days allowed. Ordinary cards arrive silently as standard photos, albums or text. This keeps the caption and source links readable in the Telegram archive. Only the first two qualifying daytime alerts can make sound.

Shared readers use completed Telegram deliveries. Unconfirmed posts, older app-only stories and editions stay out of the feed. Stored history is preserved. A material development is a reply on Telegram and a new version of the same article in the app. A reader can still ask a question, view the sources and request an unsent draft for another channel.

## Rollout

1. Test the Telegram adapter with fake transport. Stage the matching Home image and compare the live News profile, schedule IDs, destinations, time zone, skill and gate with the previous deployment.
2. Wait for idle, take a consistent SQLite backup and retain the previous image, Compose settings, workspace skill and gate. Apply only the News settings and prompts above. Keep the Breaking schedule ID, delivery chat, model and time zone. Restart only the target Home.
3. Check database integrity, Home and Telegram health, the collector and wake timer. Compare the compact and full stories endpoints with distinct completed first posts in the same window. Check the next run and actual Telegram post against the reader. Never replay the backlog.
