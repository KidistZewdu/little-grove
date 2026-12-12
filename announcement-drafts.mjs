import options from './draft-options.json' with { type: 'json' };

const allowedFields = new Set(['category', 'topic', 'date', 'time', 'location']);
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'long', timeZone: 'UTC',
});
const instructions = [
  'Draft a short, welcoming school-wide kindergarten announcement in plain English.',
  'Use only facts in the supplied choices. Keep the date, time and place accurate when supplied.',
  'Do not invent names, dates, locations, policies, requirements, or other specifics.',
  'If a detail is needed but missing, leave a short bracketed placeholder for staff.',
  'Return a plain-text title and message, with no Markdown. Staff review both before publishing.',
].join(' ');

export function draftDetails(input) {
  if (Object.keys(input).some(field => !allowedFields.has(field))) return null;

  const { category, topic, date = '', time = '', location = '' } = input;
  if (typeof category !== 'string' || !Object.hasOwn(options.topics, category)) return null;
  if (!options.topics[category].includes(topic)) return null;
  if (typeof date !== 'string' || (date && !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date))) return null;
  if (date) {
    const calendarDay = new Date(date + 'T00:00:00Z');
    if (Number.isNaN(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== date) return null;
  }
  if (typeof time !== 'string' || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  if (location !== '' && !options.locations.includes(location)) return null;

  return { category, topic, ...(date && { date }), ...(time && { time }), ...(location && { location }) };
}

export function sampleTemplate({ category, topic, date, time, location }) {
  const schedule = [
    date && 'Date: ' + dateFormat.format(new Date(date + 'T00:00:00Z')),
    time && 'Time: ' + time,
    location && 'Location: ' + location,
  ].filter(Boolean);
  const prompt = {
    Community: '[Share the update and why it matters to families.]',
    Reminder: '[Explain what families need to know or do.]',
    Event: '[Describe the event and what families should expect.]',
  }[category];
  return {
    source: 'template',
    title: topic,
    body: ['Dear families,', prompt, ...schedule, 'Thank you,', 'The Little Grove team'].join('\n\n'),
  };
}

function createOpenAiProvider() {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  const model = process.env.OPENAI_MODEL?.trim() || 'gpt-5.4-mini';

  return async details => {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        model,
        store: false,
        instructions,
        input: JSON.stringify(details),
        max_output_tokens: 500,
        text: {
          format: {
            type: 'json_schema',
            name: 'announcement_draft',
            strict: true,
            schema: {
              type: 'object',
              properties: { title: { type: 'string' }, body: { type: 'string' } },
              required: ['title', 'body'],
              additionalProperties: false,
            },
          },
        },
      }),
    });
    if (!response.ok) throw new Error('The draft service could not respond.');
    const result = await response.json();
    if (result.status !== 'completed') throw new Error('The draft service returned an incomplete response.');
    const output = result.output
      .filter(item => item.type === 'message' && item.role === 'assistant')
      .flatMap(item => item.content)
      .filter(part => part.type === 'output_text')
      .map(part => part.text)
      .join('');
    return JSON.parse(output);
  };
}

export function createAnnouncementDrafter(provider = createOpenAiProvider()) {
  const usage = new Map();
  return async (details, userId) => {
    if (!provider) return sampleTemplate(details);

    const now = Date.now();
    const recent = (usage.get(userId) ?? []).filter(at => now - at < 60_000);
    if (recent.length >= 8) return sampleTemplate(details);
    usage.set(userId, [...recent, now]);

    try {
      const draft = await provider(details);
      const title = typeof draft?.title === 'string' ? draft.title.trim() : '';
      const body = typeof draft?.body === 'string' ? draft.body.trim() : '';
      if (title && title.length <= 120 && body && body.length <= 2400) {
        return { source: 'ai', title, body };
      }
    } catch {
      // Provider failures must leave the existing announcement workflow available.
    }
    return sampleTemplate(details);
  };
}
