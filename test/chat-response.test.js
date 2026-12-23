require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAiMessages, normalizeAiContent } = require('../dist/chat/chat-response');

const resultPayload = {
  title: '成都三日游',
  summary: '城市与周边结合',
  totalDays: 3,
  travelMode: '公共交通',
  days: [{
    day: 1,
    theme: '市区漫游',
    activities: [{
      time: '09:00',
      name: '宽窄巷子',
      location: '成都市区',
      duration: '2小时',
    }],
  }],
  tips: ['提前预约'],
};

test('accepts the fixed object contract', () => {
  const messages = parseAiMessages(JSON.stringify({
    messages: [
      { type: 'text', payload: { text: '路线如下' } },
      { type: 'result', payload: resultPayload },
    ],
  }));

  assert.equal(messages.length, 2);
  assert.equal(messages[0].type, 'text');
  assert.equal(messages[1].type, 'result');
});

test('keeps compatibility with legacy arrays and wrapped responses', () => {
  const legacy = JSON.stringify([{ type: 'text', payload: { text: '你好' } }]);
  assert.equal(parseAiMessages(legacy)[0].type, 'text');

  const wrapped = parseAiMessages(JSON.stringify({ result: resultPayload }));
  assert.equal(wrapped[0].type, 'result');
});

test('extracts valid objects from prose and multiple blocks', () => {
  const raw = [
    '说明[如下]：',
    JSON.stringify({ type: 'text', payload: { text: '开场' } }),
    JSON.stringify({ type: 'result', payload: resultPayload }),
  ].join('\n');

  const messages = parseAiMessages(raw);
  assert.deepEqual(messages.map((item) => item.type), ['text', 'result']);
});

test('normalizes content parts and string choice options', () => {
  const raw = [{
    type: 'text',
    text: JSON.stringify({
      messages: [{
        type: 'choice',
        payload: { question: '玩几天？', options: ['1天', '2天'] },
      }],
    }),
  }];

  assert.match(normalizeAiContent(raw), /messages/);
  const messages = parseAiMessages(raw);
  assert.equal(messages[0].type, 'choice');
  assert.equal(messages[0].payload.options[0].value, '1天');
});

test('rejects invalid payload shapes instead of leaking them downstream', () => {
  const invalid = JSON.stringify([{
    type: 'result',
    payload: { title: '错误结果' },
  }]);

  assert.deepEqual(parseAiMessages(invalid), []);
});

test('unwraps a JSON message nested inside a text payload', () => {
  const raw = JSON.stringify([{
    type: 'text',
    payload: {
      text: JSON.stringify({ type: 'text', payload: { text: '真正的文字' } }),
    },
  }]);

  const messages = parseAiMessages(raw);
  assert.deepEqual(messages, [{ type: 'text', payload: { text: '真正的文字' } }]);
});

test('repairs trailing commas and full-width punctuation', () => {
  const raw = '{"messages":[{"type":"text","payload":{"text":"你好"，},},]}';
  const messages = parseAiMessages(raw);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'text');
  assert.equal(messages[0].payload.text, '你好');
});

test('recovers complete messages from a truncated JSON output', () => {
  const truncated = '{"messages":[{"type":"text","payload":{"text":"开场白"}},{"type":"result","payload":{"title":"未写完的行程';
  const messages = parseAiMessages(truncated);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'text');
  assert.equal(messages[0].payload.text, '开场白');
});

test('keeps at most one choice message per reply', () => {
  const raw = JSON.stringify({
    messages: [
      { type: 'text', payload: { text: '先确认一下' } },
      { type: 'choice', payload: { question: '玩几天？', options: ['2天', '3天'] } },
      { type: 'choice', payload: { question: '怎么去？', options: ['自驾游', '公共交通'] } },
    ],
  });

  const messages = parseAiMessages(raw);
  assert.deepEqual(messages.map((item) => item.type), ['text', 'choice']);
  assert.equal(messages[1].payload.question, '玩几天？');
});
