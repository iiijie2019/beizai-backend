const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractDestination,
  extractDestinationFromHistory,
} = require('../dist/chat/destination');

test('extracts destination from free Chinese input', () => {
  assert.equal(extractDestination('现在需要你制定一下爬山计划，我想去虞山'), '虞山');
  assert.equal(extractDestination('我想去成都玩3天'), '成都');
  assert.equal(extractDestination('元旦去杭州自驾3天'), '杭州');
  assert.equal(extractDestination('去云南玩5天'), '云南');
  assert.equal(extractDestination('我想爬泰山'), '泰山');
  assert.equal(extractDestination('现在需要你制定一下旅游计划，我想去西湖'), '西湖');
  assert.equal(extractDestination('现在需要你制定一下爬山计划，我想去报国寺'), '报国寺');
  assert.equal(extractDestination('去峨眉山报国寺'), '峨眉山报国寺');
  assert.equal(extractDestination('目的地是常熟虞山'), '常熟虞山');
  assert.equal(extractDestination('2027-01-01 Chengdu 3 days self drive 6 hours'), 'Chengdu');
});

test('does not mistake choice labels for destinations', () => {
  assert.equal(extractDestination('1天（当天往返）'), null);
  assert.equal(extractDestination('自驾前往，方便停在山脚'), null);
  assert.equal(extractDestination('本周末'), null);
  assert.equal(extractDestination('深度走遍：7-8小时'), null);
  assert.equal(extractDestination('其他时间（我再说明）'), null);
});

test('finds earliest confirmed destination in history', () => {
  const history = [
    { role: 'user', content: '现在需要你制定一下爬山计划，我想去虞山' },
    { role: 'assistant', content: '虞山在常熟，很适合爬山徒步' },
    { role: 'user', content: '1天（当天往返）' },
    { role: 'user', content: '自驾前往，方便停在山脚' },
    { role: 'user', content: '本周末' },
    { role: 'user', content: '深度走遍：7-8小时（已选择）' },
  ];
  assert.equal(extractDestinationFromHistory(history), '虞山');
});
