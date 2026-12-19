export interface ClassStudent {
  stt: number;
  name: string;
}

export const CLASS_NAME = '8A3.9';

// Only non-sensitive roster fields (STT and full name) are stored.
export const CLASS_STUDENTS: ClassStudent[] = [
  { stt: 1, name: 'Hồ Hoài An' },
  { stt: 2, name: 'Nguyễn Hà Bảo An' },
  { stt: 3, name: 'Nguyễn Ngọc Bảo An' },
  { stt: 4, name: 'Nguyễn Ngọc My Anh' },
  { stt: 5, name: 'Nguyễn Phạm Bảo Anh' },
  { stt: 6, name: 'Trần Minh Anh' },
  { stt: 7, name: 'Phạm Huy Ân' },
  { stt: 8, name: 'Nguyễn Ngọc Gia Bảo' },
  { stt: 9, name: 'Nguyễn Quỳnh Chi' },
  { stt: 10, name: 'Lê Nguyễn Ngọc Diễm' },
  { stt: 11, name: 'Lê Nguyễn Linh Đan' },
  { stt: 12, name: 'Nguyễn Sỹ Đức' },
  { stt: 13, name: 'Nguyễn Minh Hằng' },
  { stt: 14, name: 'Nguyễn Trần Gia Hân' },
  { stt: 15, name: 'Hoàng Gia Hưng' },
  { stt: 16, name: 'Lê Đoàn Khánh Lâm' },
  { stt: 17, name: 'Lương Duy Lâm' },
  { stt: 18, name: 'Bùi Phạm Việt Linh' },
  { stt: 19, name: 'Nguyễn Hoàng My' },
  { stt: 20, name: 'Ngô Hoàng Nam' },
  { stt: 21, name: 'Bùi Hoàng Phúc Nguyên' },
  { stt: 22, name: 'Trần Liên Nguyên' },
  { stt: 23, name: 'Võ Thành Gia Phú' },
  { stt: 24, name: 'Khuất Nhật Quang' },
  { stt: 25, name: 'Phạm Minh Quang' },
  { stt: 27, name: 'Nguyễn Đình Bắc Sơn' },
  { stt: 28, name: 'Ưng Sỹ Thành' },
  { stt: 29, name: 'Bùi Minh Thư' },
  { stt: 30, name: 'Nghiêm Bá Minh Thư' },
  { stt: 31, name: 'Trần Nguyễn Bảo Trân' },
  { stt: 32, name: 'Đỗ Quý Vương' },
  { stt: 33, name: 'Tạ Quang Hải Thanh' },
];

export function normalizeVietnameseName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ');
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function stringSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

export function scoreStudentMatch(rawQuery: string, studentName: string): number {
  const q = normalizeVietnameseName(rawQuery);
  if (!q) return 0;
  const target = normalizeVietnameseName(studentName);

  if (q === target) return 1000;

  let score = 0;

  if (target.startsWith(q)) {
    score = Math.max(score, 850 + (q.length / target.length) * 100);
  } else if (target.includes(q)) {
    const idx = target.indexOf(q);
    score = Math.max(score, 720 + (q.length / target.length) * 80 - idx * 2);
  }

  const qTokens = q.split(' ').filter(Boolean);
  const tTokens = target.split(' ').filter(Boolean);

  if (qTokens.length > 0 && tTokens.length > 0) {
    let matchedTokenScore = 0;
    let exactTokenHits = 0;
    let ordered = true;
    let lastPos = -1;

    for (const qt of qTokens) {
      let bestSim = 0;
      let bestIdx = -1;
      for (let i = 0; i < tTokens.length; i++) {
        const tt = tTokens[i];
        let sim = 0;
        if (tt === qt) sim = 1;
        else if (tt.startsWith(qt)) sim = 0.92;
        else if (tt.includes(qt)) sim = 0.78;
        else sim = stringSimilarity(qt, tt);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = i;
        }
      }
      if (bestSim >= 0.72) {
        exactTokenHits += 1;
        if (bestIdx < lastPos) ordered = false;
        lastPos = bestIdx;
      }
      matchedTokenScore += bestSim;
    }

    const avgTokenSim = matchedTokenScore / qTokens.length;
    if (exactTokenHits === qTokens.length) {
      score = Math.max(
        score,
        580 + avgTokenSim * 100 + (ordered ? 40 : 0) - Math.max(0, tTokens.length - qTokens.length) * 5
      );
    } else {
      score = Math.max(score, avgTokenSim * 420);
    }

    // Bonus for matching last given name directly
    const lastQ = qTokens[qTokens.length - 1];
    const lastT = tTokens[tTokens.length - 1];
    if (lastQ === lastT) score += 25;
    else if (lastT.startsWith(lastQ)) score += 12;
  }

  // Overall fuzzy similarity as a tie-breaker / typo catcher
  score = Math.max(score, stringSimilarity(q, target) * 500);

  return score;
}

export function findMatchingStudents(rawQuery: string, limit = 6): ClassStudent[] {
  const q = normalizeVietnameseName(rawQuery);
  if (!q) return [];

  return CLASS_STUDENTS.map((student) => ({
    student,
    score: scoreStudentMatch(q, student.name),
  }))
    .filter((item) => item.score >= 220)
    .sort((a, b) => b.score - a.score || a.student.stt - b.student.stt)
    .slice(0, limit)
    .map((item) => item.student);
}

export function findBestStudentMatch(rawQuery: string): ClassStudent | null {
  const q = normalizeVietnameseName(rawQuery);
  if (!q || CLASS_STUDENTS.length === 0) return null;

  let best = CLASS_STUDENTS[0];
  let bestScore = -1;
  for (const student of CLASS_STUDENTS) {
    const score = scoreStudentMatch(q, student.name);
    if (score > bestScore) {
      bestScore = score;
      best = student;
    }
  }
  return best;
}

