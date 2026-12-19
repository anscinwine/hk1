import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  collection,
  addDoc,
  getDocs,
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

  try {
    const docRef = await addDoc(collection(db, LEADERBOARD_COLLECTION), {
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
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, LEADERBOARD_COLLECTION);
  }
}

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  try {
    const subjectIds = Object.keys(ALLOWED_SUBJECTS);
    const snapshots = await Promise.all(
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

    const results: LeaderboardEntry[] = [];
    for (const snap of snapshots) {
      snap.forEach((d) => {
        results.push({ id: d.id, ...d.data() } as LeaderboardEntry);
      });
    }

    return results.sort(
      (a, b) => b.score - a.score || a.timeSpentSeconds - b.timeSpentSeconds
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, LEADERBOARD_COLLECTION);
  }
}

// ---------- Chat & Recalled Messages ----------

export type ChatChannelType = 'group' | 'dm';

export interface ChatChannel {
  channelId: string;
  channelType: ChatChannelType;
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

export async function sendChatMessage(params: {
  channelType: ChatChannelType;
  senderName: string;
  recipientName?: string;
  text: string;
}): Promise<string> {
  const cleanText = params.text.trim().slice(0, 1000);
  const cleanSender = params.senderName.trim().slice(0, 80);
  if (!cleanText || !cleanSender) {
    throw new Error('Tin nhắn hoặc tên người gửi không hợp lệ.');
  }

  const senderSlug = toSafeSlug(cleanSender);
  const isDm = params.channelType === 'dm';
  const cleanRecipient = isDm ? (params.recipientName || '').trim().slice(0, 80) : '';
  const recipientSlug = isDm && cleanRecipient ? toSafeSlug(cleanRecipient) : '';

  if (isDm && (!cleanRecipient || !recipientSlug)) {
    throw new Error('Không tìm thấy người nhận tin nhắn riêng.');
  }

  const channelId = isDm ? getDmChannelId(cleanSender, cleanRecipient) : GROUP_CHANNEL_ID;
  const nowMs = Date.now();
  const previewText = cleanText.slice(0, 160);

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

  const channelRef = doc(db, CHAT_CHANNELS_COLLECTION, channelId);
  const messagesCollectionRef = collection(db, CHAT_CHANNELS_COLLECTION, channelId, 'messages');
  const messageRef = doc(messagesCollectionRef);

  try {
    const batch = writeBatch(db);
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
    batch.set(messageRef, {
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
    });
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

  const msgRef = doc(db, CHAT_CHANNELS_COLLECTION, msg.channelId, 'messages', msg.id);
  const recallRef = doc(collection(db, RECALLED_MESSAGES_COLLECTION));
  const nowMs = Date.now();

  try {
    const batch = writeBatch(db);
    batch.update(msgRef, {
      isRecalled: true,
      text: '',
      recalledAt: serverTimestamp(),
      recalledBy: cleanRecaller,
    });
    batch.set(recallRef, {
      originalMessageId: msg.id,
      channelId: msg.channelId,
      channelType: msg.channelType,
      senderName: msg.senderName,
      senderSlug: msg.senderSlug,
      recipientName: msg.recipientName || '',
      recipientSlug: msg.recipientSlug || '',
      originalText: msg.text.slice(0, 1000) || '(Trống)',
      recalledBy: cleanRecaller,
      recalledBySlug: toSafeSlug(cleanRecaller),
      originalCreatedAtMs: msg.createdAtMs || nowMs,
      recalledAt: serverTimestamp(),
      recalledAtMs: nowMs,
    });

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
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(80));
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
    where('channelType', 'in', ['group', 'dm']),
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
    limit(60)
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
