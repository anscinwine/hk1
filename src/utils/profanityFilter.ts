export interface TextSegment {
  text: string;
  isProfane: boolean;
}

// Sexual, explicit, and heavy vulgar terms across languages (no mild insults like "ngu", "đần", "idiot", etc.)
const EXACT_TERMS: string[] = [
  // Vietnamese (explicit/sexual & severe vulgar curses)
  'địt', 'đụ', 'đéo', 'đĩ', 'lồn', 'cặc', 'kặc', 'buồi', 'nứng', 'dâm', 'dâm đãng',
  'đm', 'đmm', 'đcm', 'đkm', 'dkm', 'dmm', 'dcm', 'dm', 'vcl', 'vkl', 'vlon', 'vl',
  'clm', 'cmm', 'cl', 'cc', 'duma', 'du ma', 'đụ má', 'đù má', 'đụ mẹ', 'địt mẹ',
  'địt con mẹ', 'địt cụ', 'địt bố', 'dit me', 'ditme', 'dit con me', 'dit cu',
  'vãi lồn', 'vai lon', 'vãi cặc', 'vai cac', 'vãi cả lồn', 'vai ca lon',
  'cái lồn', 'cai lon', 'con cặc', 'con cac', 'con đĩ', 'con điếm', 'điếm',
  'phò', 'đĩ thõa', 'cave', 'làm đĩ', 'bú lồn', 'bú cặc', 'bú cu', 'chịch', 'nện',
  'địt nhau', 'đụ nhau', 'làm tình', 'thủ dâm', 'quay tay', 'sục cặc', 'xuất tinh',
  'tinh trùng', 'âm đạo', 'âm hộ', 'dương vật', 'bao cao su', 'kích dục', 'loạn luân',
  'hiếp dâm', 'hiep dam', 'ấu dâm', 'au dam', 'xàm lồn', 'xam lon', 'mặt lồn',
  'mat lon', 'đầu buồi', 'dau buoi', 'ngu lồn', 'ngu vl', 'đéo hiểu', 'deo hieu',
  'đéo biết', 'deo biet', 'đéo có', 'cái đéo', 'sex', 'xxx', 'sextape', 'jav',
  'l0n', 'l*n', 'c*c', 'c4c', 'cak', 'bu0i', 'đ*t', 'd*t', 'd1t', 'd!t', 'đ!t',

  // English (sexual / explicit / heavy vulgar)
  'fuck', 'fucker', 'fucking', 'fucked', 'fucks', 'fck', 'fuk', 'fuking', 'fkn',
  'motherfucker', 'motherfucking', 'mofo', 'mf', 'f*ck', 'f**k',
  'bitch', 'bitches', 'pussy', 'cunt', 'twat', 'dick', 'dickhead', 'cock',
  'cocksucker', 'dildo', 'slut', 'slutty', 'whore', 'hoe', 'skank', 'wanker',
  'porn', 'porno', 'pornhub', 'xnxx', 'xvideos', 'hentai', 'nsfw', 'blowjob',
  'handjob', 'footjob', 'rimjob', 'boobs', 'boobies', 'tits', 'titties', 'nipples',
  'penis', 'vagina', 'clit', 'clitoris', 'vulva', 'orgasm', 'masturbate',
  'masturbation', 'nude', 'nudes', 'naked', 'horny', 'cum', 'cumming', 'jizz',
  'semen', 'erection', 'boner', 'rape', 'rapist', 'incest', 'threesome', 'orgy',
  'bdsm', 'anal', 'doggystyle', 'fetish', 'milf', 'striptease', 'escort', 'fap',
  'd*ck', 'p*ssy', 'c*nt', 'b*tch',

  // Spanish
  'puta', 'puto', 'puta madre', 'chingar', 'chinga', 'chingatumadre', 'coño',
  'verga', 'polla', 'pito', 'tetas', 'zorra', 'hijodeputa', 'hdp', 'porno', 'sexo',

  // French
  'putain', 'salope', 'encule', 'enculé', 'fdp', 'nique', 'bite', 'chatte',
  'couille', 'baise', 'baiser', 'porno', 'sexe',

  // German
  'ficken', 'fick', 'hurensohn', 'fotze', 'wichser', 'schlampe', 'schwanz',
  'muschi', 'titten', 'porno',

  // Portuguese
  'caralho', 'buceta', 'puta', 'filho da puta', 'foda-se', 'fodase', 'xoxota',
  'pau no cu', 'porra',

  // Russian / Polish (Cyrillic & Latin)
  'блять', 'блядь', 'бля', 'пизда', 'пиздец', 'хуй', 'ебать', 'ебал', 'нахуй',
  'минет', 'дрочить', 'секс', 'порно', 'blyat', 'pizda', 'pizdec', 'khui',
  'nahui', 'kurwa', 'chuj', 'pierdol',

  // Indonesian / Malay
  'kontol', 'memek', 'ngentot', 'pepek', 'bokep', 'colmek', 'coli', 'jancok',

  // Tagalog
  'putangina', 'putang ina', 'pakyu', 'titi', 'puke', 'kantot', 'jakol',

  // Arabic transliterations
  'sharmuta', 'sharmouta', 'kos omak', 'ibn el sharmuta', 'ayri', 'nik',

  // Transliterated CJK/Korean
  'cnm', 'ssibal', 'shibal',
];

// Non-space script sexual / heavy explicit terms
const CJK_AND_THAI_TERMS: string[] = [
  // Chinese
  '操你妈', '草你妈', '我操', '做爱', '性交', '鸡巴', '逼', '阴茎', '阴道', '色情',
  '自慰', '强奸', '口交', '肛交', '嫖娼', '婊子', '贱人',
  // Japanese
  'ちんこ', 'まんこ', 'ちんぽ', 'セックス', 'エロ', 'ポルノ', 'オナニー', 'フェラ',
  'ファック', 'やりまん', 'ヤリマン', '強姦', '中出し',
  // Korean
  '씨발', '시발', 'ㅅㅂ', 'ㅆㅂ', '섹스', '자지', '보지', '야동', '자위', '강간', '좆',
  // Thai
  'ควย', 'หี', 'เย็ด', 'แตด', 'เงี่ยน', 'หนังโป๊', 'ชักว่าว',
];

// Unambiguous single-token leetspeak patterns (sexual / heavy vulgar only)
const LEET_CANONICAL_SET = new Set<string>([
  'fuck', 'fucker', 'fucking', 'fucked', 'fck', 'fuk', 'motherfucker',
  'bitch', 'dick', 'dickhead', 'cock', 'pussy', 'cunt', 'slut', 'whore',
  'porn', 'porno', 'pornhub', 'hentai', 'penis', 'vagina', 'rape', 'dildo',
  'boobs', 'tits', 'nude', 'nudes', 'horny', 'orgasm', 'sex',
  'dit', 'ditme', 'duma', 'vcl', 'vkl', 'vlon', 'dkm', 'dmm', 'dcm', 'clm', 'cmm',
  'puta', 'puto', 'putain', 'kurwa', 'blyat', 'putangina', 'kontol', 'memek', 'ngentot',
]);

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SORTED_EXACT = Array.from(new Set(EXACT_TERMS))
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp);

const EXACT_REGEX = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${SORTED_EXACT.join('|')})(?![\\p{L}\\p{N}])`,
  'giu'
);

const CJK_REGEX = new RegExp(
  CJK_AND_THAI_TERMS.sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|'),
  'gu'
);

const CHAR_FOLD_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  '$': 's',
  '7': 't',
};

function foldLeetToken(token: string): string {
  let out = '';
  for (const ch of token.toLowerCase()) {
    out += CHAR_FOLD_MAP[ch] ?? ch;
  }
  return out.replace(/([a-z])\1{2,}/g, '$1$1');
}

function isLeetProfane(token: string): boolean {
  if (token.length < 3 || token.length > 24) return false;
  if (!/[013457@!$*]/.test(token)) return false;
  const folded = foldLeetToken(token);
  const singleCollapsed = folded.replace(/([a-z])\1+/g, '$1');
  if (LEET_CANONICAL_SET.has(folded) || LEET_CANONICAL_SET.has(singleCollapsed)) {
    return true;
  }
  const cleanedWild = token.toLowerCase().replace(/[^a-zđ*]/g, '');
  if (cleanedWild.includes('*') && cleanedWild.length >= 3 && cleanedWild.length <= 12) {
    const pattern = new RegExp(`^${cleanedWild.split('*').map(escapeRegExp).join('[a-z0-9]')}$`);
    for (const bad of LEET_CANONICAL_SET) {
      if (bad.length === cleanedWild.length && pattern.test(bad)) return true;
    }
    if (/^(l\*n|c\*c|d\*t|đ\*t|d\*m|đ\*m|b\*oi|f\*k)$/.test(cleanedWild)) return true;
  }
  return false;
}

export function splitProfanitySegments(input: string): TextSegment[] {
  if (!input) return [];

  const ranges: Array<[number, number]> = [];

  EXACT_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = EXACT_REGEX.exec(input)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }

  CJK_REGEX.lastIndex = 0;
  while ((m = CJK_REGEX.exec(input)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }

  const tokenRegex = /[\p{L}\p{N}@!$*]+/gu;
  tokenRegex.lastIndex = 0;
  while ((m = tokenRegex.exec(input)) !== null) {
    if (isLeetProfane(m[0])) {
      ranges.push([m.index, m.index + m[0].length]);
    }
  }

  if (ranges.length === 0) {
    return [{ text: input, isProfane: false }];
  }

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [ranges[0]];
  for (let i = 1; i < ranges.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }

  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: input.slice(cursor, start), isProfane: false });
    }
    segments.push({ text: input.slice(start, end), isProfane: true });
    cursor = end;
  }
  if (cursor < input.length) {
    segments.push({ text: input.slice(cursor), isProfane: false });
  }

  return segments;
}

export function hasProfanity(input: string): boolean {
  return splitProfanitySegments(input).some((seg) => seg.isProfane);
}
