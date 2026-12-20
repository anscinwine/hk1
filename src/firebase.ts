import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  collection,
  setDoc,
  getDoc,
  getDocs,
  increment,
  query,
  where,
  orderBy,
  limit,
  doc,
  getDocFromServer,
  serverTimestamp,
  onSnapshot,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { normalizeVietnameseName } from './data/classStudents';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

const STUDENTS_COLLECTION = 'students';
const LEADERBOARD_COLLECTION = 'leaderboard';
const CHAT_CHANNELS_COLLECTION = 'chat_channels';
const RECALLED_MESSAGES_COLLECTION = 'recalled_messages';
export const GROUP_CHANNEL_ID = 'group_8a39';

const ALLOWED_SUBJECTS: Record<string, { name: string; total: number }> = {
  'lich-su': { name: 'Lịch Sử 8', total: 17 },
  'dia-li': { name: 'Địa Lí 8', total: 17 },
  'gdcd': { name: 'Giáo Dục Công Dân 8', total: 34 },
  'tin-hoc': { name: 'Tin Học 8', total: 57 },
  'vat-li': { name: 'Vật Lí 8', total: 15 },
  'hoa-hoc': { name: 'Hóa Học 8', total: 42 },
  'sinh-hoc': { name: 'Sinh Học 8', total: 12 },
};

export interface LeaderboardEntry {
  id?: string;
  subjectId: string;
  subjectName: string;
  score: number;
  total: number;
  date: string;
  timeSpentSeconds: number;
  userName: string;
  difficultyLabel?: string;
  difficultyValue?: number;
  createdAt?: unknown;
}

function formatReadableTimestamp(ms: number = Date.now()): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = pad(d.getDate());
  const month = pad(d.getMonth() + 1);
  const year = d.getFullYear();
  const hours = pad(d.getHours());
  const mins = pad(d.getMinutes());
  const secs = pad(d.getSeconds());
  return `${day}-${month}-${year}_${hours}h${mins}m${secs}s`;
}

export async function saveTestResult(
  entry: Omit<LeaderboardEntry, 'id' | 'createdAt'>
): Promise<string> {
  const subjectMeta = ALLOWED_SUBJECTS[entry.subjectId];
  if (!subjectMeta) {
    throw new Error(`Invalid subjectId: ${entry.subjectId}`);
  }

  const sanitizedUserName = entry.userName.trim().slice(0, 80);
  if (!sanitizedUserName) {
    throw new Error('userName cannot be empty');
  }

  const total = subjectMeta.total;
  const score = Math.max(0, Math.min(total, Math.round(entry.score)));
  const timeSpentSeconds = Math.max(0, Math.min(3600, Math.round(entry.timeSpentSeconds)));
  const date = (entry.date || new Date().toLocaleDateString('vi-VN')).slice(0, 30);
  const difficultyLabel = (entry.difficultyLabel || 'Dễ').slice(0, 20);
  const difficultyValue =
    typeof entry.difficultyValue === 'number'
      ? Math.max(0, Math.min(100, Math.round(entry.difficultyValue)))
      : 0;

  const nowMs = Date.now();
  const studentSlug = toSafeSlug(sanitizedUserName).slice(0, 60);
  const attemptId = `${entry.subjectId}__${formatReadableTimestamp(nowMs)}`.slice(0, 128);
  const studentRef = doc(db, STUDENTS_COLLECTION, studentSlug);
  const attemptRef = doc(db, STUDENTS_COLLECTION, studentSlug, 'attempts', attemptId);

  try {
    const existingStudent = await getDoc(studentRef);
    const batch = writeBatch(db);

    if (existingStudent.exists()) {
      const prevData = existingStudent.data();
      const prevCompleted: string[] = Array.isArray(prevData.completedSubjects)
        ? prevData.completedSubjects.filter((s: unknown): s is string => typeof s === 'string')
        : typeof prevData.lastSubjectName === 'string' && prevData.lastSubjectName
          ? [prevData.lastSubjectName]
          : [];
      const nextCompleted = Array.from(new Set([...prevCompleted, subjectMeta.name])).slice(0, 10);

      batch.update(studentRef, {
        userName: sanitizedUserName,
        totalAttempts: increment(1),
        completedSubjects: nextCompleted,
        completedCount: nextCompleted.length,
        lastSubjectId: entry.subjectId,
        lastSubjectName: subjectMeta.name,
        lastScore: score,
        lastTotal: total,
        lastDate: date,
        updatedAt: serverTimestamp(),
        updatedAtMs: nowMs,
      });
    } else {
      batch.set(studentRef, {
        studentSlug,
        userName: sanitizedUserName,
        totalAttempts: 1,
        completedSubjects: [subjectMeta.name],
        completedCount: 1,
        lastSubjectId: entry.subjectId,
        lastSubjectName: subjectMeta.name,
        lastScore: score,
        lastTotal: total,
        lastDate: date,
        updatedAt: serverTimestamp(),
        updatedAtMs: nowMs,
      });
    }

    batch.set(attemptRef, {
      studentSlug,
      subjectId: entry.subjectId,
      subjectName: subjectMeta.name,
      score,
      total,
      date,
      timeSpentSeconds,
      userName: sanitizedUserName,
      difficultyLabel,
      difficultyValue,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return attemptId;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `${STUDENTS_COLLECTION}/${studentSlug}/attempts/${attemptId}`
    );
  }
}

function buildAttemptFingerprint(entry: {
  userName?: string;
  subjectId?: string;
  score?: number;
  total?: number;
  timeSpentSeconds?: number;
  date?: string;
  difficultyLabel?: string;
}): string {
  const slug = toSafeSlug(entry.userName || '');
  return [
    slug,
    entry.subjectId || '',
    entry.score ?? 0,
    entry.total ?? 0,
    entry.timeSpentSeconds ?? 0,
    entry.date || '',
    entry.difficultyLabel || 'Dễ',
  ].join('|');
}

const ALL_SUBJECT_META: Record<string, { name: string; total: number }> = {
  ...ALLOWED_SUBJECTS,
  khtn: { name: 'Khoa Học Tự Nhiên 8', total: 69 },
};

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  const results: LeaderboardEntry[] = [];
  const existingCounts = new Map<string, number>();

  try {
    // Primary: read per-student folders (/students/{studentSlug}/attempts)
    const studentSnap = await getDocs(
      query(collection(db, STUDENTS_COLLECTION), limit(100))
    );
    const attemptSnaps = await Promise.all(
      studentSnap.docs.map((studentDoc) =>
        getDocs(
          query(
            collection(db, STUDENTS_COLLECTION, studentDoc.id, 'attempts'),
            orderBy('createdAt', 'desc'),
            limit(100)
          )
        )
      )
    );
    for (const snap of attemptSnaps) {
      snap.forEach((d) => {
        const entry = { id: d.id, ...d.data() } as LeaderboardEntry;
        results.push(entry);
        const fp = buildAttemptFingerprint(entry);
        existingCounts.set(fp, (existingCounts.get(fp) || 0) + 1);
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, STUDENTS_COLLECTION);
  }

  // Backward-compatible read of legacy /leaderboard entries (deduplicated against migrated attempts)
  try {
    const subjectIds = Object.keys(ALLOWED_SUBJECTS);
    const legacySnapshots = await Promise.all(
      subjectIds.map((subjectId) =>
        getDocs(
          query(
            collection(db, LEADERBOARD_COLLECTION),
            where('subjectId', '==', subjectId),
            limit(50)
          )
        )
      )
    );
    for (const snap of legacySnapshots) {
      snap.forEach((d) => {
        const entry = { id: `legacy_${d.id}`, ...d.data() } as LeaderboardEntry;
        const fp = buildAttemptFingerprint(entry);
        const alreadyMigrated = existingCounts.get(fp) || 0;
        if (alreadyMigrated > 0) {
          existingCounts.set(fp, alreadyMigrated - 1);
          return;
        }
        results.push(entry);
      });
    }
  } catch {
    // Ignore if legacy collection is inaccessible or removed
  }

  return results.sort(
    (a, b) => b.score - a.score || a.timeSpentSeconds - b.timeSpentSeconds
  );
}

/**
 * Safely copies all legacy flat /leaderboard records into the per-student structure
 * /students/{studentSlug}/attempts/{subjectId__DD-MM-YYYY_HHhMMmSSs}.
 * Idempotent: skips entries already present in /students/{studentSlug}/attempts.
 */
export async function migrateLegacyLeaderboardToStudents(): Promise<{
  migratedCount: number;
  studentCount: number;
}> {
  const subjectIds = Object.keys(ALL_SUBJECT_META);
  const legacyByStudent = new Map<
    string,
    Array<{
      userName: string;
      subjectId: string;
      subjectName: string;
      score: number;
      total: number;
      date: string;
      timeSpentSeconds: number;
      difficultyLabel: string;
      difficultyValue: number;
      createdAtMs: number;
      fp: string;
    }>
  >();

  const legacySnapshots = await Promise.all(
    subjectIds.map((subjectId) =>
      getDocs(
        query(
          collection(db, LEADERBOARD_COLLECTION),
          where('subjectId', '==', subjectId),
          limit(50)
        )
      )
    )
  );

  for (const snap of legacySnapshots) {
    snap.forEach((d) => {
      const data = d.data();
      const subjectId = typeof data.subjectId === 'string' ? data.subjectId : '';
      const meta = ALL_SUBJECT_META[subjectId];
      const userName = typeof data.userName === 'string' ? data.userName.trim().slice(0, 80) : '';
      if (!meta || !userName) return;

      const studentSlug = toSafeSlug(userName).slice(0, 60);
      const score =
        typeof data.score === 'number'
          ? Math.max(0, Math.min(meta.total, Math.round(data.score)))
          : 0;
      const timeSpentSeconds =
        typeof data.timeSpentSeconds === 'number'
          ? Math.max(0, Math.min(3600, Math.round(data.timeSpentSeconds)))
          : 0;
      const date =
        typeof data.date === 'string' && data.date.trim()
          ? data.date.trim().slice(0, 30)
          : new Date().toLocaleDateString('vi-VN');
      const difficultyLabel =
        typeof data.difficultyLabel === 'string' && data.difficultyLabel.trim()
          ? data.difficultyLabel.trim().slice(0, 20)
          : 'Dễ';
      const difficultyValue =
        typeof data.difficultyValue === 'number'
          ? Math.max(0, Math.min(100, Math.round(data.difficultyValue)))
          : 0;
      const createdAtMs =
        data.createdAt && typeof data.createdAt.toMillis === 'function'
          ? data.createdAt.toMillis()
          : Date.now();

      const item = {
        userName,
        subjectId,
        subjectName: meta.name,
        score,
        total: meta.total,
        date,
        timeSpentSeconds,
        difficultyLabel,
        difficultyValue,
        createdAtMs,
        fp: buildAttemptFingerprint({
          userName,
          subjectId,
          score,
          total: meta.total,
          timeSpentSeconds,
          date,
          difficultyLabel,
        }),
      };

      const list = legacyByStudent.get(studentSlug) || [];
      list.push(item);
      legacyByStudent.set(studentSlug, list);
    });
  }

  let migratedCount = 0;
  let studentCount = 0;

  for (const [studentSlug, items] of legacyByStudent.entries()) {
    const studentRef = doc(db, STUDENTS_COLLECTION, studentSlug);
    const existingStudentSnap = await getDoc(studentRef);
    const existingAttemptsSnap = await getDocs(
      query(collection(db, STUDENTS_COLLECTION, studentSlug, 'attempts'), limit(100))
    );

    const existingCounts = new Map<string, number>();
    const usedIds = new Set<string>();
    existingAttemptsSnap.forEach((d) => {
      usedIds.add(d.id);
      const fp = buildAttemptFingerprint(d.data());
      existingCounts.set(fp, (existingCounts.get(fp) || 0) + 1);
    });

    const toInsert = items
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
      .filter((item) => {
        const count = existingCounts.get(item.fp) || 0;
        if (count > 0) {
          existingCounts.set(item.fp, count - 1);
          return false;
        }
        return true;
      });

    if (toInsert.length === 0) continue;

    const completedSet = new Set<string>();
    existingAttemptsSnap.forEach((d) => {
      const sn = d.data().subjectName;
      if (typeof sn === 'string' && sn) completedSet.add(sn);
    });
    for (const item of toInsert) {
      completedSet.add(item.subjectName);
    }
    const nextCompleted = Array.from(completedSet).slice(0, 10);

    const latest = toInsert[toInsert.length - 1];
    const nextTotal = Math.min(10000, existingAttemptsSnap.size + toInsert.length);
    const batch = writeBatch(db);

    if (existingStudentSnap.exists()) {
      batch.update(studentRef, {
        userName: latest.userName,
        totalAttempts: nextTotal,
        completedSubjects: nextCompleted,
        completedCount: nextCompleted.length,
        lastSubjectId: latest.subjectId,
        lastSubjectName: latest.subjectName,
        lastScore: latest.score,
        lastTotal: latest.total,
        lastDate: latest.date,
        updatedAt: serverTimestamp(),
        updatedAtMs: latest.createdAtMs,
      });
    } else {
      batch.set(studentRef, {
        studentSlug,
        userName: latest.userName,
        totalAttempts: nextTotal,
        completedSubjects: nextCompleted,
        completedCount: nextCompleted.length,
        lastSubjectId: latest.subjectId,
        lastSubjectName: latest.subjectName,
        lastScore: latest.score,
        lastTotal: latest.total,
        lastDate: latest.date,
        updatedAt: serverTimestamp(),
        updatedAtMs: latest.createdAtMs,
      });
    }

    for (const item of toInsert) {
      const baseId = `${item.subjectId}__${formatReadableTimestamp(item.createdAtMs)}`.slice(
        0,
        120
      );
      let attemptId = baseId;
      let suffix = 2;
      while (usedIds.has(attemptId)) {
        attemptId = `${baseId}-${suffix}`.slice(0, 128);
        suffix += 1;
      }
      usedIds.add(attemptId);

      const attemptRef = doc(db, STUDENTS_COLLECTION, studentSlug, 'attempts', attemptId);
      batch.set(attemptRef, {
        studentSlug,
        subjectId: item.subjectId,
        subjectName: item.subjectName,
        score: item.score,
        total: item.total,
        date: item.date,
        timeSpentSeconds: item.timeSpentSeconds,
        userName: item.userName,
        difficultyLabel: item.difficultyLabel,
        difficultyValue: item.difficultyValue,
        createdAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
      migratedCount += toInsert.length;
      studentCount += 1;
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.CREATE,
        `${STUDENTS_COLLECTION}/${studentSlug}/attempts`
      );
    }
  }

  return { migratedCount, studentCount };
}

// ---------- Chat & Recalled Messages ----------

export type ChatChannelType = 'group' | 'dm' | 'custom_group';

export interface ChatChannel {
  channelId: string;
  channelType: ChatChannelType;
  groupName?: string;
  createdBy?: string;
  createdBySlug?: string;
  participants: string[];
  participantNames: string[];
  lastMessageText: string;
  lastSenderName: string;
  lastMessageAt?: unknown;
  lastMessageAtMs: number;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  channelType: ChatChannelType;
  senderName: string;
  senderSlug: string;
  recipientName: string;
  recipientSlug: string;
  text: string;
  imageData?: string;
  isRecalled: boolean;
  createdAt?: unknown;
  createdAtMs: number;
  recalledAt?: unknown;
  recalledBy?: string;
}

export interface RecalledMessage {
  id: string;
  originalMessageId: string;
  channelId: string;
  channelType: ChatChannelType;
  senderName: string;
  senderSlug: string;
  recipientName: string;
  recipientSlug: string;
  originalText: string;
  originalImageData?: string;
  recalledBy: string;
  recalledBySlug: string;
  originalCreatedAtMs: number;
  recalledAt?: unknown;
  recalledAtMs: number;
}

export function toSafeSlug(name: string): string {
  const normalized = normalizeVietnameseName(name)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 45);
  if (normalized.length > 0) return normalized;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return `user_${hash.toString(36)}`;
}

export function getDmChannelId(nameA: string, nameB: string): string {
  const slugA = toSafeSlug(nameA);
  const slugB = toSafeSlug(nameB);
  const [first, second] = [slugA, slugB].sort();
  return `dm_${first}__${second}`.slice(0, 128);
}

export async function createCustomGroupChat(params: {
  groupName: string;
  creatorName: string;
  memberNames: string[];
}): Promise<ChatChannel> {
  const cleanGroupName = params.groupName.trim().slice(0, 60);
  const cleanCreator = params.creatorName.trim().slice(0, 80);
  if (!cleanGroupName || !cleanCreator) {
    throw new Error('Tên nhóm hoặc người tạo không hợp lệ.');
  }

  const creatorSlug = toSafeSlug(cleanCreator);
  const memberMap = new Map<string, string>();
  memberMap.set(creatorSlug, cleanCreator);
  for (const name of params.memberNames) {
    const clean = name.trim().slice(0, 80);
    if (!clean) continue;
    const slug = toSafeSlug(clean);
    if (!memberMap.has(slug) && memberMap.size < 60) {
      memberMap.set(slug, clean);
    }
  }

  if (memberMap.size < 2) {
    throw new Error('Vui lòng chọn ít nhất 1 thành viên khác.');
  }

  const sorted = Array.from(memberMap.entries())
    .map(([slug, name]) => ({ slug, name }))
    .sort((a, b) => a.slug.localeCompare(b.slug));

  const participants = sorted.map((m) => m.slug);
  const participantNames = sorted.map((m) => m.name);

  const nowMs = Date.now();
  const groupSlug = toSafeSlug(cleanGroupName).slice(0, 40);
  const channelId = `nhom_${groupSlug}__${formatReadableTimestamp(nowMs)}`.slice(0, 128);
  const channelRef = doc(db, CHAT_CHANNELS_COLLECTION, channelId);

  try {
    await setDoc(channelRef, {
      channelId,
      channelType: 'custom_group',
      groupName: cleanGroupName,
      createdBy: cleanCreator,
      createdBySlug: creatorSlug,
      participants,
      participantNames,
      lastMessageText: '',
      lastSenderName: cleanCreator,
      lastMessageAt: serverTimestamp(),
      lastMessageAtMs: nowMs,
    });
    return {
      channelId,
      channelType: 'custom_group',
      groupName: cleanGroupName,
      createdBy: cleanCreator,
      createdBySlug: creatorSlug,
      participants,
      participantNames,
      lastMessageText: '',
      lastSenderName: cleanCreator,
      lastMessageAtMs: nowMs,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${CHAT_CHANNELS_COLLECTION}/${channelId}`);
  }
}

function truncateUtf8(str: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let bytes = 0;
  let result = '';
  for (const ch of str) {
    const chBytes = encoder.encode(ch).length;
    if (bytes + chBytes > maxBytes) break;
    result += ch;
    bytes += chBytes;
  }
  return result;
}

const VALID_IMAGE_PREFIXES = [
  'data:image/jpeg;base64,',
  'data:image/jpg;base64,',
  'data:image/png;base64,',
  'data:image/webp;base64,',
];

function validateImageDataUrl(raw?: string): string {
  if (!raw) return '';
  if (raw.length < 30 || !VALID_IMAGE_PREFIXES.some((p) => raw.startsWith(p))) {
    throw new Error('Định dạng ảnh không hợp lệ.');
  }
  if (raw.length > 260000) {
    throw new Error('Ảnh quá lớn để gửi, vui lòng chụp vùng nhỏ hơn.');
  }
  return raw;
}

export async function sendChatMessage(params: {
  channelType: ChatChannelType;
  channelId?: string;
  senderName: string;
  recipientName?: string;
  text: string;
  imageData?: string;
}): Promise<string> {
  const cleanText = truncateUtf8(params.text.trim(), 980);
  const cleanSender = truncateUtf8(params.senderName.trim(), 80);
  const cleanImage = validateImageDataUrl(params.imageData);

  if ((!cleanText && !cleanImage) || !cleanSender) {
    throw new Error('Tin nhắn hoặc tên người gửi không hợp lệ.');
  }

  const senderSlug = toSafeSlug(cleanSender);
  const isDm = params.channelType === 'dm';
  const isCustomGroup = params.channelType === 'custom_group';
  const cleanRecipient = isDm ? truncateUtf8((params.recipientName || '').trim(), 80) : '';
  const recipientSlug = isDm && cleanRecipient ? toSafeSlug(cleanRecipient) : '';

  if (isDm && (!cleanRecipient || !recipientSlug)) {
    throw new Error('Không tìm thấy người nhận tin nhắn riêng.');
  }

  const channelId = isCustomGroup
    ? (params.channelId || '').trim()
    : isDm
      ? getDmChannelId(cleanSender, cleanRecipient)
      : GROUP_CHANNEL_ID;

  if (!channelId) {
    throw new Error('Không tìm thấy nhóm chat.');
  }

  const nowMs = Date.now();
  const previewText = truncateUtf8(cleanText || '[Hình ảnh]', 190);

  const channelRef = doc(db, CHAT_CHANNELS_COLLECTION, channelId);
  const messageId = `${senderSlug}__${formatReadableTimestamp(nowMs)}`.slice(0, 128);
  const messageRef = doc(db, CHAT_CHANNELS_COLLECTION, channelId, 'messages', messageId);

  const messagePayload: Record<string, unknown> = {
    channelId,
    channelType: params.channelType,
    senderName: cleanSender,
    senderSlug,
    recipientName: cleanRecipient,
    recipientSlug,
    text: cleanText,
    isRecalled: false,
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
  };
  if (cleanImage) {
    messagePayload.imageData = cleanImage;
  }

  try {
    const batch = writeBatch(db);
    if (isCustomGroup) {
      batch.update(channelRef, {
        lastMessageText: previewText,
        lastSenderName: cleanSender,
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
      });
    } else {
      let participants: string[];
      let participantNames: string[];
      if (isDm) {
        const sorted = [
          { slug: senderSlug, name: cleanSender },
          { slug: recipientSlug, name: cleanRecipient },
        ].sort((a, b) => a.slug.localeCompare(b.slug));
        participants = sorted.map((p) => p.slug);
        participantNames = sorted.map((p) => p.name);
      } else {
        participants = ['all'];
        participantNames = ['Nhóm Lớp 8A3.9'];
      }
      batch.set(channelRef, {
        channelId,
        channelType: params.channelType,
        participants,
        participantNames,
        lastMessageText: previewText,
        lastSenderName: cleanSender,
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
      });
    }

    batch.set(messageRef, messagePayload);
    await batch.commit();
    return messageRef.id;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `${CHAT_CHANNELS_COLLECTION}/${channelId}/messages`
    );
  }
}

export async function recallChatMessage(
  msg: ChatMessage,
  recalledByName: string,
  maskChannelPreview = false
): Promise<void> {
  if (!msg.id || msg.isRecalled) return;
  const cleanRecaller = recalledByName.trim().slice(0, 80);
  if (!cleanRecaller) return;

  const nowMs = Date.now();
  const msgRef = doc(db, CHAT_CHANNELS_COLLECTION, msg.channelId, 'messages', msg.id);
  const recallId = `${msg.senderSlug.slice(0, 35)}__${msg.channelId.slice(0, 40)}__${formatReadableTimestamp(nowMs)}`.slice(0, 128);
  const recallRef = doc(db, RECALLED_MESSAGES_COLLECTION, recallId);

  try {
    const batch = writeBatch(db);
    const updatePayload: Record<string, unknown> = {
      isRecalled: true,
      text: '',
      recalledAt: serverTimestamp(),
      recalledBy: cleanRecaller,
    };
    if (msg.imageData) {
      updatePayload.imageData = '';
    }
    batch.update(msgRef, updatePayload);

    const recallPayload: Record<string, unknown> = {
      originalMessageId: msg.id,
      channelId: msg.channelId,
      channelType: msg.channelType,
      senderName: msg.senderName,
      senderSlug: msg.senderSlug,
      recipientName: msg.recipientName || '',
      recipientSlug: msg.recipientSlug || '',
      originalText: msg.text.slice(0, 1000),
      recalledBy: cleanRecaller,
      recalledBySlug: toSafeSlug(cleanRecaller),
      originalCreatedAtMs: msg.createdAtMs || nowMs,
      recalledAt: serverTimestamp(),
      recalledAtMs: nowMs,
    };
    if (msg.imageData) {
      recallPayload.originalImageData = msg.imageData.slice(0, 300000);
    }
    batch.set(recallRef, recallPayload);

    if (maskChannelPreview) {
      const channelRef = doc(db, CHAT_CHANNELS_COLLECTION, msg.channelId);
      batch.update(channelRef, {
        lastMessageText: 'Tin nhắn đã được thu hồi',
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `${CHAT_CHANNELS_COLLECTION}/${msg.channelId}/messages/${msg.id}`
    );
  }
}

export function subscribeToChannelMessages(
  channelId: string,
  onUpdate: (messages: ChatMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `${CHAT_CHANNELS_COLLECTION}/${channelId}/messages`;
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(30));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ChatMessage[] = [];
      snapshot.forEach((d) => {
        const data = d.data();
        items.push({
          id: d.id,
          channelId: data.channelId,
          channelType: data.channelType,
          senderName: data.senderName,
          senderSlug: data.senderSlug,
          recipientName: data.recipientName || '',
          recipientSlug: data.recipientSlug || '',
          text: data.text || '',
          imageData: typeof data.imageData === 'string' && data.imageData ? data.imageData : undefined,
          isRecalled: Boolean(data.isRecalled),
          createdAt: data.createdAt,
          createdAtMs: typeof data.createdAtMs === 'number' ? data.createdAtMs : 0,
          recalledAt: data.recalledAt,
          recalledBy: data.recalledBy,
        });
      });
      items.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onUpdate(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Error already logged cleanly
      }
    }
  );
}

export function subscribeToChatChannels(
  onUpdate: (channels: ChatChannel[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, CHAT_CHANNELS_COLLECTION),
    where('channelType', 'in', ['group', 'dm', 'custom_group']),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const channels: ChatChannel[] = [];
      snapshot.forEach((d) => {
        const data = d.data();
        channels.push({
          channelId: data.channelId || d.id,
          channelType: data.channelType,
          groupName: typeof data.groupName === 'string' ? data.groupName : undefined,
          createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
          createdBySlug: typeof data.createdBySlug === 'string' ? data.createdBySlug : undefined,
          participants: Array.isArray(data.participants) ? data.participants : [],
          participantNames: Array.isArray(data.participantNames) ? data.participantNames : [],
          lastMessageText: data.lastMessageText || '',
          lastSenderName: data.lastSenderName || '',
          lastMessageAt: data.lastMessageAt,
          lastMessageAtMs: typeof data.lastMessageAtMs === 'number' ? data.lastMessageAtMs : 0,
        });
      });
      channels.sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
      onUpdate(channels);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, CHAT_CHANNELS_COLLECTION);
      } catch {
        // Logged cleanly
      }
    }
  );
}

export function subscribeToRecalledMessages(
  onUpdate: (items: RecalledMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, RECALLED_MESSAGES_COLLECTION),
    orderBy('recalledAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: RecalledMessage[] = [];
      snapshot.forEach((d) => {
        const data = d.data();
        items.push({
          id: d.id,
          originalMessageId: data.originalMessageId,
          channelId: data.channelId,
          channelType: data.channelType,
          senderName: data.senderName,
          senderSlug: data.senderSlug,
          recipientName: data.recipientName || '',
          recipientSlug: data.recipientSlug || '',
          originalText: data.originalText || '',
          originalImageData:
            typeof data.originalImageData === 'string' && data.originalImageData
              ? data.originalImageData
              : undefined,
          recalledBy: data.recalledBy || '',
          recalledBySlug: data.recalledBySlug || '',
          originalCreatedAtMs:
            typeof data.originalCreatedAtMs === 'number' ? data.originalCreatedAtMs : 0,
          recalledAt: data.recalledAt,
          recalledAtMs: typeof data.recalledAtMs === 'number' ? data.recalledAtMs : 0,
        });
      });
      items.sort((a, b) => b.recalledAtMs - a.recalledAtMs);
      onUpdate(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, RECALLED_MESSAGES_COLLECTION);
      } catch {
        // Logged cleanly
      }
    }
  );
}
