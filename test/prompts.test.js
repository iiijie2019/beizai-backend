require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SYSTEM_PROMPT,
  buildSystemPrompt,
  RESPONSE_SCHEMA,
} = require('../dist/chat/prompts');

test('buildSystemPrompt injects date, known slots and reference info', () => {
  const prompt = buildSystemPrompt({
    currentDate: '2026-12-24',
    knownSlots: { destination: '西湖', timeWindow: '本周末', days: 1 },
    referenceInfo: '天气：晴，18~25℃',
  });

  assert.match(prompt, /当前日期：2026-12-24/);
  assert.match(prompt, /"destination":"西湖"/);
  assert.match(prompt, /"timeWindow":"本周末"/);
  assert.match(prompt, /天气：晴，18~25℃/);
  assert.match(prompt, /\{"messages":\[/);
});

test('default SYSTEM_PROMPT uses China local date and has no reference data', () => {
  assert.equal(typeof SYSTEM_PROMPT, 'string');
  assert.match(SYSTEM_PROMPT, /当前日期：\d{4}-\d{2}-\d{2}/);
  assert.match(SYSTEM_PROMPT, /无（未提供外部实时数据）/);
});

test('RESPONSE_SCHEMA strictly locks text/choice/result payloads', () => {
  assert.equal(RESPONSE_SCHEMA.additionalProperties, false);
  assert.deepEqual(RESPONSE_SCHEMA.required, ['messages']);

  const variants = RESPONSE_SCHEMA.properties.messages.items.anyOf;
  assert.equal(variants.length, 3);
  const byType = Object.fromEntries(variants.map((v) => [v.properties.type.const, v]));

  assert.deepEqual(Object.keys(byType).sort(), ['choice', 'result', 'text']);
  assert.equal(byType.choice.properties.payload.properties.options.maxItems, 5);
  assert.deepEqual(byType.result.properties.payload.required, [
    'title', 'summary', 'totalDays', 'travelMode', 'days', 'tips',
  ]);
});
