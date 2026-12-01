import {currentEnvironment} from './capabilities.js';

const solarFestivals = {
  '1-1': '元旦', '2-14': '情人节', '3-8': '国际妇女节', '3-12': '中国植树节',
  '5-1': '劳动节', '6-1': '儿童节', '9-10': '中国教师节', '10-1': '中国国庆节',
  '12-24': '平安夜', '12-25': '圣诞节', '12-31': '公历跨年夜',
};
const lunarFestivals = {
  '1-1': '春节', '1-15': '元宵节', '5-5': '端午节', '7-7': '七夕',
  '8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八节',
};
const seasons = ['冬季', '春季', '夏季', '秋季'];
const lunarFormat = new Intl.DateTimeFormat('en-u-ca-chinese-nu-latn', {timeZone:'UTC', month:'numeric', day:'numeric'});

function dateParts(format, date) {
  return Object.fromEntries(format.formatToParts(date).map(({type, value}) => [type, value]));
}

function lunarFestival(year, month, day) {
  if (lunarFormat.resolvedOptions().calendar !== 'chinese') return;
  // Interpret the user's civil date, including New Year's Eve, independently of local DST transitions.
  const civil = new Date(0);
  civil.setUTCFullYear(year, month - 1, day);
  civil.setUTCHours(12);
  const today = dateParts(lunarFormat, civil);
  // Numeric Chinese leap months have a suffix (e.g. "5bis"). They intentionally do not match "5".
  const festival = lunarFestivals[today.month + '-' + today.day];
  if (festival || Number(today.day) < 29) return festival;
  civil.setUTCDate(civil.getUTCDate() + 1);
  const tomorrow = dateParts(lunarFormat, civil);
  if (tomorrow.month === '1' && tomorrow.day === '1') return '除夕';
}

function dayPeriod(hour) {
  if (hour < 5) return '凌晨';
  if (hour < 8) return '清晨';
  if (hour < 11) return '上午';
  if (hour < 14) return '中午';
  if (hour < 18) return '下午';
  if (hour < 20) return '傍晚';
  if (hour < 23) return '晚上';
  return '深夜';
}

export function socialCalendar(timeMillis = Date.now(), timeZone) {
  const now = new Date(timeMillis);
  const options = {year:'numeric', month:'numeric', day:'numeric', hour:'numeric', hourCycle:'h23'};
  let format;
  try {
    format = new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', {...options, timeZone});
  } catch {
    format = new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', options);
  }
  const {year, month, day, hour} = dateParts(format, now);
  const season = Math.floor(Number(month) / 3) % 4;
  const festivals = [solarFestivals[month + '-' + day], lunarFestival(Number(year), Number(month), Number(day))].filter(Boolean);
  const lines = [
    currentEnvironment(format.resolvedOptions().timeZone, null, now),
    '当地时段为' + dayPeriod(Number(hour)) + '。结合角色的作息、职业和已经发生的事，选择此刻说得通的生活片段，给睡眠与忙碌留出时间。',
    '按温带气象季节，北半球为' + seasons[season] + '，南半球为' + seasons[(season + 2) % 4] + '。若故事地点未定或另有气候、历法，以人设和已有情境为准。',
  ];
  if (festivals.length) lines.push('这个日期的节日有' + festivals.join('、') + '。只在符合角色的文化背景、经历和心情时自然提及。');
  lines.push('日期本身无法确定当地实时天气、是否放假或他人的安排，不要据此编造。');
  return lines.join('\n');
}
