# News editorial contract

The News employee finds, checks and writes stories; the application writes and sends its Telegram posts. These files are the standing profile (`soul.md`), the three schedule prompts (`radar.md`, `razbor.md`, `morning.md`) and the workspace skill (`SKILL.md`). They do not create services or schedules.

On Wolf, set `news.telegramMode=alerts_only`, `news.telegramDailyCap=3` and `news.telegramEdition=off`. Send a Telegram alert only when a major new frontier model is actually available to use, or a verified change requires action today to keep our tools, data or services working. Link the original release or advisory, confirm scope and availability independently, and explain what the reader can do now. No rumors, demos, incremental features, funding rounds, routine research or follow-up posts. A quiet day is normal. Three is a hard daily limit, never a target. Publish verified stories throughout the day in OpenStrudel. Use `telegram: null` for the general feed and `telegram: "card"` for a few exceptional in-app picks. Aim for roughly 160 useful stories across categories on busy days. Skip filler. Keep updates under the original story ID.

The hourly radar reads the collectors’ queue and checks primary sources. The daily analysis covers a detail the headlines missed. Keep the existing schedules and time zone.

The morning digest stays disabled. An edition, if prepared, is only visible inside the app. In alerts-only mode the scheduler also suppresses automatic copies of final answers and removes the ordinary Telegram send tool from scheduled desk turns.

Every story carries a picture when its source has one of its own (`image`): what proves the story first, then the product's own picture, then the page's preview picture, which `SKILL.md` shows how to read. It opens the story in the app and stands on top of the Telegram post. A story without one is set in words in the app.

The owner can ask for a post draft for their own channel from a story, or a few: in the app's story page, or with the «✍️ Пост» button under a card in the desk's chat. The Home sends the desk's employee the stories and the rules as a turn of its own (`src/news-posts.ts`); the employee answers with the post text alone, in the owner's voice. The voice guide is a skill installed on the Home for the desk's chat and named in `soul.md`; its text is private and never part of this repository. Nothing publishes a draft.

`read_news` gives one line per story with stable story IDs, whether the application has posted it and what readers left on the post; with a `storyId` it gives the complete story, and with `query` it finds the stories of the last year that hold those words. The main assistant has no reader of its own: in the owner's private chat, on the owner's own turn or in a schedule he approved for his private sources, it reads a desk by the employee's name (`desk`), so a question about the news is answered from stories a desk already checked. Telegram delivers reactions from a group only to a bot that is an administrator there. The collectors' claim commands are no longer part of the work.

Apply only to the selected News profile and its existing schedules, with a snapshot and a comparison against the current values. Preserve the schedule IDs, time zone, delivery destination and enabled state. The runtime must expose `publish_story` with the `telegram` field before the prompts are applied. Keep the existing skill's scripts in place when replacing SKILL.md.

Exercise the delivery adapter with a fake transport before deployment. Check the live settings, the app feed, the next scheduled run and actual delivery counts. Send any live previews only with separate authorization.
