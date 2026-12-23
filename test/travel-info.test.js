require('reflect-metadata');
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveDateRange, buildTravelInfo } = require('../dist/chat/travel-info');

test('resolves explicit ISO dates and ranges', () => {
  assert.deepEqual(resolveDateRange('2027-02-05', 3), { start: '2027-02-05', end: '2027-02-07' });
  assert.deepEqual(resolveDateRange('2027-02-05 ~ 2027-02-09'), { start: '2027-02-05', end: '2027-02-09' });
  assert.deepEqual(resolveDateRange('2027年10月1日至10月7日'), { start: '2027-10-01', end: '2027-10-07' });
});

test('resolves holiday aliases to official schedules', () => {
  assert.deepEqual(resolveDateRange('明年元旦'), { start: '2027-01-01', end: '2027-01-03' });
  assert.deepEqual(resolveDateRange('春节假期'), { start: '2027-02-05', end: '2027-02-13' });
  assert.deepEqual(resolveDateRange('国庆'), { start: '2027-10-01', end: '2027-10-07' });
});

test('returns null when no date can be parsed', () => {
  assert.equal(resolveDateRange(undefined), null);
  assert.equal(resolveDateRange(''), null);
  assert.equal(resolveDateRange('随便走走'), null);
});

test('detects non-toll-free holiday and real weather', async () => {
  const info = await buildTravelInfo('2027-01-01', '成都', 3);
  assert.ok(info);
  assert.equal(info.dateRange, '2027-01-01 ~ 2027-01-03');
  assert.equal(info.holidays.length, 1);
  assert.equal(info.holidays[0].name, '元旦');
  assert.equal(info.tollFree.applies, false);
  assert.match(info.tollFree.summary, /高速正常收费/);
  assert.ok(info.summaryLines.some((line) => line.includes('不涉及高速免费')));
  assert.ok(info.summaryLines.some((line) =>
    line.includes('目的地（成都）天气预报') || line.includes('不要编造天气')));
});

test('detects toll-free holiday with official free window', async () => {
  const info = await buildTravelInfo('2027-02-06', '杭州', 3);
  assert.ok(info);
  assert.equal(info.holidays[0].name, '春节');
  assert.equal(info.tollFree.applies, true);
  assert.match(info.tollFree.summary, /7 座及以下小客车免收通行费/);
  assert.match(info.tollFree.summary, /2027-02-05 00:00 至 2027-02-13 24:00/);
});

test('does not fabricate weather for unknown cities', async () => {
  const info = await buildTravelInfo('2027-05-01', '某个未知小镇', 2);
  assert.ok(info);
  assert.equal(info.weather.available, false);
  assert.equal(info.weather.days.length, 0);
  assert.equal(info.holidays[0].name, '劳动节');
  assert.equal(info.tollFree.applies, true);
});
