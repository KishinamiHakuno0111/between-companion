import test from 'node:test';
import assert from 'node:assert/strict';
import {socialCalendar} from '../social-calendar.js';

const at = (iso, zone = 'Asia/Shanghai') => socialCalendar(Date.parse(iso), zone);

test('同一时刻按当地日期、星期和时段识别新年', () => {
  const instant = '2024-12-31T16:01:00Z';
  const east = at(instant);
  const west = at(instant, 'America/Los_Angeles');
  assert.match(east, /2025年01月01日星期三/);
  assert.match(east, /00:01:00/);
  assert.match(east, /当地时段为凌晨/);
  assert.match(east, /元旦/);
  assert.match(west, /2024年12月31日星期二/);
  assert.match(west, /08:01:00/);
  assert.match(west, /当地时段为上午/);
  assert.doesNotMatch(west, /元旦/);
});

// Hong Kong Observatory Gregorian-Lunar Calendar Conversion Tables, 2009, 2024 and 2025.
// https://www.hko.gov.hk/en/gts/time/conversion.htm
test('大小月除夕与春节、元宵、端午、中秋、重阳', () => {
  for (const [date, name] of [
    ['2024-02-09','除夕'], ['2024-02-10','春节'], ['2024-02-24','元宵节'],
    ['2024-06-10','端午节'], ['2024-09-17','中秋节'], ['2024-10-11','重阳节'],
    ['2025-01-28','除夕'], ['2025-01-29','春节'],
  ]) assert.ok(at(date + 'T04:00:00Z').includes(name), date + ' 应为 ' + name);
  assert.doesNotMatch(at('2025-01-27T04:00:00Z'), /除夕/);
});

test('农历节日随当地午夜切换，闰五月初五不重复标记端午', () => {
  const instant = '2025-01-28T18:30:00Z';
  assert.match(at(instant), /春节/);
  assert.match(at(instant, 'America/New_York'), /除夕/);
  assert.match(at('2009-05-28T00:00:00Z'), /端午节/);
  assert.doesNotMatch(at('2009-06-27T00:00:00Z'), /端午节/);
});

test('季节取决于地点，节日不推断天气或假期', () => {
  const result = at('2025-10-01T10:00:00Z', 'Australia/Sydney');
  assert.match(result, /北半球为秋季，南半球为春季/);
  assert.match(result, /中国国庆节/);
  assert.match(result, /实时天气、是否放假/);
  assert.match(at('2025-06-10T10:00:00Z'), /北半球为夏季，南半球为冬季/);
});

test('时区缺省或错误时与设备时区保持一致', () => {
  const value = Date.parse('2025-03-09T07:05:00Z');
  assert.match(socialCalendar(value, 'America/New_York'), /03:05:00/);
  assert.equal(socialCalendar(value, 'bad\nzone'), socialCalendar(value));
});
