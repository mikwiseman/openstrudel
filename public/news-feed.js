// Match the native feed. A copy edit changes the article, a reported development changes its date.
globalThis.StrudelNews = {
  timeline(messages) {
    const stories = new Map();
    for (const message of [...messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
      const story = message.story;
      if (!story?.id) continue;
      const key = JSON.stringify([message.conversationId, story.id]);
      const previous = stories.get(key);
      const eventTime = !previous || story.change?.trim() ? message.createdAt : previous.eventTime;
      const weight = Math.max(previous?.weight || 0, story.telegram === 'alert' ? 2 : story.telegram === 'card' ? 1 : 0);
      stories.set(key, { ...message, eventTime, weight });
    }
    return [...stories.values()].sort((a, b) => Date.parse(b.eventTime) - Date.parse(a.eventTime) || a.id.localeCompare(b.id));
  },
  highlights(items, now = Date.now()) {
    return items.filter(item => {
      const age = now - Date.parse(item.eventTime);
      return age >= 0 && age < 86400000 && (item.weight > 0 || item.story.rank != null);
    }).sort((a,b) => b.weight - a.weight || Date.parse(b.eventTime) - Date.parse(a.eventTime)
      || a.story.id.localeCompare(b.story.id)).slice(0, 5);
  },
  matches(story, query) {
    const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu);
    if (!words) return true;
    const text = [story.title, story.summary, story.body, story.view, story.section, story.status, story.change, story.check,
      ...(story.topics || []), ...(story.sources || []).flatMap(x => [x.title, x.url]),
      ...(story.numbers || []).flatMap(x => [x.label, x.value])].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  },
};
