import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArrowLeft,
  Clock,
  MessageCircle,
  RotateCcw,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import { CLASS_NAME, CLASS_STUDENTS, normalizeVietnameseName } from '../data/classStudents';
import {
  ChatChannel,
  ChatMessage,
  GROUP_CHANNEL_ID,
  RecalledMessage,
  getDmChannelId,
  recallChatMessage,
  sendChatMessage,
  subscribeToRecalledMessages,
  toSafeSlug,
} from '../firebase';
import { splitProfanitySegments } from '../utils/profanityFilter';

export interface ActiveChatTarget {
  type: 'group' | 'dm';
  recipientName?: string;
}

export interface DmSidebarEntry {
  channelId: string;
  partnerName: string;
  partnerSlug: string;
  lastMessageText: string;
  lastMessageAtMs: number;
}

interface ChatModalProps {
  currentUserName: string;
  initialTarget?: ActiveChatTarget | null;
  groupChannel: ChatChannel | null;
  dmEntries: DmSidebarEntry[];
  messagesByChannel: Record<string, ChatMessage[]>;
  loadingByChannel: Record<string, boolean>;
  unreadByChannel: Record<string, number>;
  onMarkChannelRead: (channelId: string, latestMessageMs?: number) => void;
  onActiveChannelChange?: (channelId: string | null) => void;
  onDmOpened?: (recipientName: string) => void;
  onClose: () => void;
}

const SEND_COOLDOWN_MS = 3000;

function getCooldownStorageKey(userSlug: string): string {
  return `on-tap-lop-8-chat-cooldown-${userSlug}`;
}

function readCooldownRemaining(userSlug: string): number {
  try {
    const raw = window.localStorage.getItem(getCooldownStorageKey(userSlug));
    const lastSent = raw ? Number(raw) : 0;
    if (!Number.isFinite(lastSent) || lastSent <= 0) return 0;
    return Math.max(0, SEND_COOLDOWN_MS - (Date.now() - lastSent));
  } catch {
    return 0;
  }
}

function saveLastSentTime(userSlug: string, timestampMs: number): void {
  try {
    window.localStorage.setItem(getCooldownStorageKey(userSlug), String(timestampMs));
  } catch {
    // Ignore storage errors
  }
}

function formatClockTime(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDateTime(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatRelativeTime(ms: number): string {
  if (!ms) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} ngày`;
  try {
    return new Date(ms).toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '';
  }
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const AVATAR_TONES = [
  'bg-blue-500/18 text-blue-400 border-blue-500/30',
  'bg-emerald-500/18 text-emerald-400 border-emerald-500/30',
  'bg-amber-500/18 text-amber-400 border-amber-500/30',
  'bg-purple-500/18 text-purple-400 border-purple-500/30',
  'bg-rose-500/18 text-rose-400 border-rose-500/30',
  'bg-cyan-500/18 text-cyan-400 border-cyan-500/30',
];

export function getAvatarTone(slug: string): string {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function ProfanityText({
  text,
  disableReveal = false,
}: {
  text: string;
  disableReveal?: boolean;
}) {
  const segments = useMemo(() => splitProfanitySegments(text), [text]);
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});

  if (segments.length === 0) return null;

  return (
    <>
      {segments.map((seg, idx) => {
        if (!seg.isProfane) {
          return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
        }
        if (disableReveal) {
          return (
            <span key={idx} className="inline-block blur-[4px] select-none px-0.5">
              {seg.text}
            </span>
          );
        }
        const isOpen = Boolean(revealed[idx]);
        return (
          <span
            key={idx}
            role="button"
            tabIndex={0}
            title="Di chuột hoặc chạm để xem"
            onClick={(e) => {
              e.stopPropagation();
              setRevealed((prev) => ({ ...prev, [idx]: !prev[idx] }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                setRevealed((prev) => ({ ...prev, [idx]: !prev[idx] }));
              }
            }}
            className={`inline-block rounded px-0.5 transition-[filter,background-color] duration-200 cursor-pointer ${
              isOpen
                ? 'blur-0 select-auto'
                : 'blur-[5px] hover:blur-0 focus:blur-0 select-none hover:select-auto bg-current/10 hover:bg-transparent'
            }`}
          >
            {seg.text}
          </span>
        );
      })}
    </>
  );
}

export function ChatModal({
  currentUserName,
  initialTarget,
  groupChannel,
  dmEntries,
  messagesByChannel,
  loadingByChannel,
  unreadByChannel,
  onMarkChannelRead,
  onActiveChannelChange,
  onDmOpened,
  onClose,
}: ChatModalProps) {
  const mySlug = useMemo(() => toSafeSlug(currentUserName), [currentUserName]);
  const isAdminViewer = mySlug === 'do_quy_vuong';

  const [activeTarget, setActiveTarget] = useState<ActiveChatTarget>(() =>
    initialTarget && initialTarget.type === 'dm' && initialTarget.recipientName
      ? { type: 'dm', recipientName: initialTarget.recipientName }
      : { type: 'group' }
  );

  // On mobile screens, show the left conversation list first unless a specific DM was passed
  const [mobileShowList, setMobileShowList] = useState<boolean>(
    () => !(initialTarget && initialTarget.type === 'dm' && initialTarget.recipientName)
  );

  useEffect(() => {
    if (initialTarget && initialTarget.type === 'dm' && initialTarget.recipientName) {
      setActiveTarget({ type: 'dm', recipientName: initialTarget.recipientName });
      setMobileShowList(false);
    } else if (initialTarget && initialTarget.type === 'group') {
      setActiveTarget({ type: 'group' });
    }
  }, [initialTarget]);

  const isDm = activeTarget.type === 'dm';

  const [activeTab, setActiveTab] = useState<'messages' | 'recalled'>('messages');
  const [showMembersPanel, setShowMembersPanel] = useState(false);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);

  const [recalledItems, setRecalledItems] = useState<RecalledMessage[]>([]);
  const [isLoadingRecalled, setIsLoadingRecalled] = useState(false);

  const [draftText, setDraftText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [cooldownMs, setCooldownMs] = useState(() => readCooldownRemaining(mySlug));
  const [confirmRecallId, setConfirmRecallId] = useState<string | null>(null);
  const [recallingId, setRecallingId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const memberSearchRef = useRef<HTMLInputElement | null>(null);

  const activeChannelId = useMemo(() => {
    if (isDm && activeTarget.recipientName) {
      return getDmChannelId(currentUserName, activeTarget.recipientName);
    }
    return GROUP_CHANNEL_ID;
  }, [isDm, activeTarget.recipientName, currentUserName]);

  const messages = messagesByChannel[activeChannelId] ?? [];
  const isLoadingMessages = Boolean(loadingByChannel[activeChannelId]) && messages.length === 0;

  // Notify parent of active channel so it stays subscribed & excluded from badge
  useEffect(() => {
    onActiveChannelChange?.(activeChannelId);
    return () => onActiveChannelChange?.(null);
  }, [activeChannelId, onActiveChannelChange]);

  // Reset sub-tab / popovers when switching channel
  useEffect(() => {
    setActiveTab('messages');
    setConfirmRecallId(null);
    setChatError(null);
  }, [activeChannelId]);

  // Mark active channel as read whenever viewing messages
  const latestMsgMs = messages.length > 0 ? messages[messages.length - 1].createdAtMs : 0;
  useEffect(() => {
    if (activeTab === 'messages') {
      onMarkChannelRead(activeChannelId, latestMsgMs);
    }
  }, [activeChannelId, activeTab, latestMsgMs, messages.length, onMarkChannelRead]);

  // Re-sync cooldown if user changes
  useEffect(() => {
    setCooldownMs(readCooldownRemaining(mySlug));
  }, [mySlug]);

  // Tick 3-second cooldown smoothly only while active
  useEffect(() => {
    if (cooldownMs <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownMs(readCooldownRemaining(mySlug));
    }, 100);
    return () => window.clearInterval(timer);
  }, [cooldownMs > 0, mySlug]);

  const cooldownLeftSec = Math.ceil(cooldownMs / 1000);
  const cooldownPct = Math.min(100, Math.max(0, (cooldownMs / SEND_COOLDOWN_MS) * 100));

  // Focus member search when opening drawer
  useEffect(() => {
    if (showMembersPanel) {
      const t = window.setTimeout(() => memberSearchRef.current?.focus(), 140);
      return () => window.clearTimeout(t);
    }
  }, [showMembersPanel]);

  const selectGroup = () => {
    setShowMembersPanel(false);
    setActiveTarget({ type: 'group' });
    setMobileShowList(false);
  };

  const openDmWith = (name: string) => {
    const clean = name.trim();
    if (!clean || toSafeSlug(clean) === mySlug) return;
    setShowMembersPanel(false);
    setMemberSearch('');
    onDmOpened?.(clean);
    setActiveTarget({ type: 'dm', recipientName: clean });
    setMobileShowList(false);
  };

  // Subscribe to recalled messages archive when admin is viewing recalled tab
  useEffect(() => {
    if (!isAdminViewer || activeTab !== 'recalled') return;
    setIsLoadingRecalled(true);
    const unsub = subscribeToRecalledMessages(
      (list) => {
        setRecalledItems(list);
        setIsLoadingRecalled(false);
      },
      () => {
        setIsLoadingRecalled(false);
      }
    );
    return () => unsub();
  }, [activeTab, isAdminViewer]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (activeTab === 'messages') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeChannelId, activeTab]);

  const relevantRecalledItems = useMemo(
    () =>
      isAdminViewer
        ? recalledItems.filter((item) => item.channelId === activeChannelId)
        : [],
    [recalledItems, activeChannelId, isAdminViewer]
  );

  // Filter sidebar DM list
  const normalizedSidebarQuery = normalizeVietnameseName(sidebarSearch.trim());
  const showGroupInSidebar =
    !normalizedSidebarQuery ||
    normalizeVietnameseName(`Nhóm Lớp ${CLASS_NAME} Chat chung`).includes(normalizedSidebarQuery);
  const filteredDmEntries = useMemo(() => {
    if (!normalizedSidebarQuery) return dmEntries;
    return dmEntries.filter((entry) =>
      normalizeVietnameseName(entry.partnerName).includes(normalizedSidebarQuery)
    );
  }, [dmEntries, normalizedSidebarQuery]);

  // Filter class members list
  const filteredMembers = useMemo(() => {
    const q = normalizeVietnameseName(memberSearch.trim());
    if (!q) return CLASS_STUDENTS;
    return CLASS_STUDENTS.filter((s) => normalizeVietnameseName(s.name).includes(q));
  }, [memberSearch]);

  const groupUnreadCount = unreadByChannel[GROUP_CHANNEL_ID] || 0;
  const totalDmUnread = useMemo(() => {
    let total = 0;
    for (const entry of dmEntries) {
      total += unreadByChannel[entry.channelId] || 0;
    }
    return total;
  }, [dmEntries, unreadByChannel]);

  const totalSidebarUnread = groupUnreadCount + totalDmUnread;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draftText.trim();
    if (!text || isSending) return;

    const rem = readCooldownRemaining(mySlug);
    if (rem > 0) {
      setCooldownMs(rem);
      return;
    }

    setIsSending(true);
    setChatError(null);
    try {
      await sendChatMessage({
        channelType: activeTarget.type,
        senderName: currentUserName,
        recipientName: isDm ? activeTarget.recipientName : undefined,
        text,
      });
      const sentAt = Date.now();
      saveLastSentTime(mySlug, sentAt);
      setCooldownMs(SEND_COOLDOWN_MS);
      setDraftText('');
      onMarkChannelRead(activeChannelId, sentAt);
      inputRef.current?.focus();
    } catch {
      setChatError('Không thể gửi tin nhắn lúc này. Vui lòng thử lại.');
    } finally {
      setIsSending(false);
    }
  };

  const handleRecall = async (msg: ChatMessage) => {
    if (recallingId) return;
    setRecallingId(msg.id);
    setChatError(null);
    try {
      const latestMsg = messages[messages.length - 1];
      const isLatest = Boolean(latestMsg && latestMsg.id === msg.id);
      await recallChatMessage(msg, currentUserName, isLatest);
      setConfirmRecallId(null);
    } catch {
      setChatError('Không thể thu hồi tin nhắn. Vui lòng thử lại.');
    } finally {
      setRecallingId(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      className="fixed inset-0 z-50 theme-backdrop backdrop-blur-xs flex items-center justify-center p-1.5 sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94, y: 12 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
        onClick={(e) => e.stopPropagation()}
        className="relative pencil-box max-w-5xl w-full h-[90vh] sm:h-[84vh] flex overflow-hidden"
      >
        {/* LEFT SIDEBAR: Conversation List (Zalo-style) */}
        <aside
          className={`${
            mobileShowList ? 'flex' : 'hidden'
          } sm:flex w-full sm:w-72 md:w-80 shrink-0 flex-col border-r pencil-divider surface-header`}
        >
          {/* Sidebar Header */}
          <div className="shrink-0 h-[65px] px-4 flex items-center justify-between gap-2 border-b pencil-divider">
            <div className="flex items-center gap-2 min-w-0">
              <MessageCircle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-bold truncate">Đoạn chat</h3>
              {totalSidebarUnread > 0 && (
                <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0">
                  {totalSidebarUnread > 99 ? '99+' : totalSidebarUnread}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng khung chat"
              className="sm:hidden w-8 h-8 badge-accent rounded-xl flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Sidebar Search */}
          <div className="shrink-0 p-2.5 border-b pencil-divider-subtle">
            <div className="relative">
              <Search className="w-4 h-4 pencil-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={sidebarSearch}
                onChange={(e) => setSidebarSearch(e.target.value)}
                placeholder="Tìm đoạn chat..."
                className="w-full pl-9 pr-3 py-2 pencil-input text-sm focus:outline-none"
              />
            </div>
          </div>

          {/* Conversation Rows */}
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {showGroupInSidebar && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.985 }}
                onClick={selectGroup}
                className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl transition cursor-pointer text-left ${
                  activeChannelId === GROUP_CHANNEL_ID
                    ? 'surface-row ring-1 ring-blue-500/40 bg-blue-500/10'
                    : 'surface-hover'
                }`}
              >
                <div className="relative shrink-0">
                  <div className="w-11 h-11 rounded-full badge-accent flex items-center justify-center">
                    <Users className="w-5 h-5" />
                  </div>
                  {groupUnreadCount > 0 && activeChannelId !== GROUP_CHANNEL_ID && (
                    <span className="absolute -bottom-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow-sm tabular-nums">
                      {groupUnreadCount > 99 ? '99+' : groupUnreadCount}
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold truncate">Nhóm Lớp {CLASS_NAME}</span>
                    {groupChannel?.lastMessageAtMs ? (
                      <span className="text-[10px] pencil-text-muted shrink-0 tabular-nums">
                        {formatRelativeTime(groupChannel.lastMessageAtMs)}
                      </span>
                    ) : null}
                  </div>
                  <p
                    className={`text-xs truncate mt-0.5 ${
                      groupUnreadCount > 0 && activeChannelId !== GROUP_CHANNEL_ID
                        ? 'font-semibold'
                        : 'pencil-text-muted'
                    }`}
                  >
                    {groupChannel?.lastMessageText ? (
                      <>
                        {groupChannel.lastSenderName}:{' '}
                        <ProfanityText text={groupChannel.lastMessageText} disableReveal />
                      </>
                    ) : (
                      'Phòng chat chung cả lớp'
                    )}
                  </p>
                </div>
              </motion.button>
            )}

            {/* Divider if DMs exist */}
            {filteredDmEntries.length > 0 && (
              <div className="px-2.5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider pencil-text-muted">
                Chat riêng
              </div>
            )}

            {filteredDmEntries.map((entry) => {
              const isSelected = activeChannelId === entry.channelId;
              const unread = isSelected ? 0 : unreadByChannel[entry.channelId] || 0;

              return (
                <motion.button
                  key={entry.channelId}
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => openDmWith(entry.partnerName)}
                  className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl transition cursor-pointer text-left ${
                    isSelected
                      ? 'surface-row ring-1 ring-blue-500/40 bg-blue-500/10'
                      : 'surface-hover'
                  }`}
                >
                  <div className="relative shrink-0">
                    <div
                      className={`w-11 h-11 rounded-full border font-bold text-xs flex items-center justify-center ${getAvatarTone(
                        entry.partnerSlug
                      )}`}
                    >
                      {getInitials(entry.partnerName)}
                    </div>
                    {unread > 0 && (
                      <span className="absolute -bottom-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow-sm tabular-nums">
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm truncate ${
                          unread > 0 ? 'font-bold' : 'font-semibold'
                        }`}
                      >
                        {entry.partnerName}
                      </span>
                      {entry.lastMessageAtMs > 0 && (
                        <span className="text-[10px] pencil-text-muted shrink-0 tabular-nums">
                          {formatRelativeTime(entry.lastMessageAtMs)}
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-xs truncate mt-0.5 ${
                        unread > 0 ? 'font-semibold' : 'pencil-text-muted'
                      }`}
                    >
                      {entry.lastMessageText ? (
                        <ProfanityText text={entry.lastMessageText} disableReveal />
                      ) : (
                        'Chưa có tin nhắn'
                      )}
                    </p>
                  </div>
                </motion.button>
              );
            })}

            {!showGroupInSidebar && filteredDmEntries.length === 0 && (
              <p className="text-center py-8 text-xs pencil-text-muted italic">
                Không tìm thấy đoạn chat.
              </p>
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Active Conversation */}
        <section
          className={`${
            mobileShowList ? 'hidden' : 'flex'
          } sm:flex relative flex-1 min-w-0 flex-col`}
        >
          {/* Conversation Header */}
          <div className="shrink-0 h-[65px] px-3 sm:px-5 flex items-center justify-between gap-2.5 border-b pencil-divider surface-header">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeChannelId}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="flex items-center gap-2.5 min-w-0"
              >
                {/* Mobile Back to Conversation List */}
                <button
                  type="button"
                  onClick={() => setMobileShowList(true)}
                  aria-label="Quay lại danh sách chat"
                  className="relative sm:hidden w-9 h-9 rounded-xl pencil-btn pencil-btn-secondary flex items-center justify-center cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  {totalSidebarUnread > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {totalSidebarUnread > 99 ? '99+' : totalSidebarUnread}
                    </span>
                  )}
                </button>

                {isDm && activeTarget.recipientName ? (
                  <div
                    className={`w-9 h-9 rounded-full border font-bold text-xs flex items-center justify-center shrink-0 ${getAvatarTone(
                      toSafeSlug(activeTarget.recipientName)
                    )}`}
                  >
                    {getInitials(activeTarget.recipientName)}
                  </div>
                ) : (
                  <div className="w-9 h-9 rounded-full badge-accent flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </div>
                )}

                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold truncate">
                    {isDm ? activeTarget.recipientName : `Nhóm Lớp ${CLASS_NAME}`}
                  </h3>
                  <p className="text-[11px] sm:text-xs pencil-text-muted truncate">
                    {isDm
                      ? `Tin nhắn riêng 1-1 · Bạn: ${currentUserName}`
                      : `${CLASS_STUDENTS.length} thành viên · Bạn: ${currentUserName}`}
                  </p>
                </div>
              </motion.div>
            </AnimatePresence>

            <div className="flex items-center gap-2 shrink-0">
              {!isDm && (
                <button
                  type="button"
                  onClick={() => setShowMembersPanel((prev) => !prev)}
                  aria-label="Thành viên lớp"
                  title="Thành viên lớp"
                  className={`px-2.5 sm:px-3 h-9 rounded-xl font-semibold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer transition shrink-0 ${
                    showMembersPanel ? 'badge-accent' : 'pencil-btn pencil-btn-secondary'
                  }`}
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span className="hidden md:inline">Thành viên</span>
                  <span className="text-[11px] opacity-80 tabular-nums">
                    {CLASS_STUDENTS.length}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng khung chat"
                className="w-9 h-9 badge-accent font-bold rounded-xl flex items-center justify-center cursor-pointer hover:opacity-85 transition shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Sub-bar: Messages vs Recalled Archive (admin only) */}
          {isAdminViewer && (
            <div className="shrink-0 px-4 sm:px-5 py-2 border-b pencil-divider-subtle surface-subtle flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('messages')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'messages'
                    ? 'badge-accent'
                    : 'surface-row pencil-text-muted surface-hover'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{isDm ? 'Tin nhắn riêng' : 'Tin nhắn nhóm'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('recalled')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'recalled'
                    ? 'badge-accent'
                    : 'surface-row pencil-text-muted surface-hover'
                }`}
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span>Đã thu hồi</span>
              </button>
            </div>
          )}

          {/* Tab Body */}
          <AnimatePresence mode="wait">
            {activeTab === 'messages' || !isAdminViewer ? (
              <motion.div
                key={`chat-messages-pane-${activeChannelId}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="flex-1 min-h-0 flex flex-col"
              >
                {/* Messages Scroll Area */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
                  {chatError && (
                    <div className="p-3 rounded-xl status-err text-xs sm:text-sm font-semibold text-center">
                      {chatError}
                    </div>
                  )}

                  {isLoadingMessages ? (
                    <div className="h-full flex items-center justify-center text-sm pencil-text-muted">
                      Đang tải tin nhắn...
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2 pencil-text-muted">
                      <MessageCircle className="w-10 h-10 opacity-40" />
                      <p className="text-sm font-semibold">Chưa có tin nhắn nào</p>
                      {isDm && (
                        <p className="text-xs">
                          Gửi tin nhắn riêng cho {activeTarget.recipientName}.
                        </p>
                      )}
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = msg.senderSlug === mySlug;
                      const showConfirm = confirmRecallId === msg.id;

                      return (
                        <motion.div
                          key={msg.id}
                          initial={{ opacity: 0, y: 8, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                          className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                        >
                          {!isMine && !isDm && (
                            <button
                              type="button"
                              onClick={() => openDmWith(msg.senderName)}
                              title={`Nhắn tin riêng cho ${msg.senderName}`}
                              className="text-[11px] font-semibold pencil-text-muted hover:underline mb-1 pl-10 text-left cursor-pointer"
                            >
                              {msg.senderName}
                            </button>
                          )}

                          <div
                            className={`group flex items-end gap-2 max-w-[85%] sm:max-w-[75%] ${
                              isMine ? 'flex-row-reverse' : 'flex-row'
                            }`}
                          >
                            {!isMine && !isDm && (
                              <button
                                type="button"
                                onClick={() => openDmWith(msg.senderName)}
                                title={`Nhắn tin riêng cho ${msg.senderName}`}
                                aria-label={`Nhắn tin riêng cho ${msg.senderName}`}
                                className={`w-8 h-8 rounded-full border font-bold text-[11px] flex items-center justify-center shrink-0 cursor-pointer transition-transform hover:scale-105 hover:ring-2 hover:ring-current/30 ${getAvatarTone(
                                  msg.senderSlug
                                )}`}
                              >
                                {getInitials(msg.senderName)}
                              </button>
                            )}

                            {msg.isRecalled ? (
                              <div className="px-3.5 py-2 rounded-2xl border border-dashed pencil-divider text-xs sm:text-sm pencil-text-muted italic flex items-center gap-1.5">
                                <RotateCcw className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                <span>Tin nhắn đã được thu hồi</span>
                              </div>
                            ) : (
                              <div
                                className={`px-4 py-2.5 rounded-2xl text-sm sm:text-base break-words leading-snug ${
                                  isMine
                                    ? 'badge-accent rounded-br-sm'
                                    : 'pencil-box-muted rounded-bl-sm'
                                }`}
                              >
                                <ProfanityText text={msg.text} />
                              </div>
                            )}

                            <div className="flex flex-col items-end gap-1 shrink-0 pb-0.5">
                              {isMine && !msg.isRecalled && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmRecallId((prev) => (prev === msg.id ? null : msg.id))
                                  }
                                  className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 px-2 py-1 rounded-lg text-[11px] font-semibold pencil-text-muted surface-hover transition flex items-center gap-1 cursor-pointer"
                                  title="Thu hồi tin nhắn"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Thu hồi</span>
                                </button>
                              )}
                              <span className="text-[10px] pencil-text-muted tabular-nums">
                                {formatClockTime(msg.createdAtMs)}
                              </span>
                            </div>
                          </div>

                          {/* Animated Recall Popover */}
                          <AnimatePresence>
                            {showConfirm && !msg.isRecalled && (
                              <motion.div
                                initial={{ opacity: 0, scale: 0.92, y: -4 }}
                                animate={{ opacity: 1, scale: 1, y: 0 }}
                                exit={{ opacity: 0, scale: 0.92, y: -4 }}
                                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                                className="mt-1.5 p-2 rounded-xl border pencil-divider surface-row shadow-lg flex items-center gap-2 text-xs"
                              >
                                <span className="pencil-text-muted pl-1">Thu hồi tin nhắn này?</span>
                                <button
                                  type="button"
                                  disabled={recallingId === msg.id}
                                  onClick={() => handleRecall(msg)}
                                  className="px-2.5 py-1 rounded-lg status-err font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
                                >
                                  {recallingId === msg.id ? 'Đang thu hồi...' : 'Xác nhận'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRecallId(null)}
                                  className="px-2 py-1 rounded-lg pencil-text-muted surface-hover font-semibold cursor-pointer"
                                >
                                  Hủy
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Composer with 3-second cooldown bar */}
                <div className="shrink-0 relative border-t pencil-divider surface-subtle">
                  {cooldownMs > 0 && (
                    <div
                      className="h-[2px] bg-blue-500 transition-all duration-100 ease-linear"
                      style={{ width: `${cooldownPct}%` }}
                    />
                  )}
                  <form onSubmit={handleSend} className="p-3 sm:p-3.5 flex items-center gap-2.5">
                    <input
                      ref={inputRef}
                      type="text"
                      maxLength={1000}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder={
                        cooldownLeftSec > 0
                          ? `Đợi ${cooldownLeftSec}s để gửi tiếp...`
                          : isDm
                            ? `Nhắn riêng cho ${activeTarget.recipientName}...`
                            : `Nhắn vào Nhóm Lớp ${CLASS_NAME}...`
                      }
                      className="flex-1 px-4 py-2.5 pencil-input text-sm sm:text-base focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!draftText.trim() || isSending || cooldownLeftSec > 0}
                      className="min-w-[46px] sm:min-w-[82px] px-3.5 sm:px-4 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 tabular-nums"
                      title={
                        cooldownLeftSec > 0
                          ? `Chờ ${cooldownLeftSec} giây để gửi tin nhắn tiếp theo`
                          : 'Gửi tin nhắn'
                      }
                    >
                      {cooldownLeftSec > 0 ? (
                        <>
                          <Clock className="w-4 h-4 shrink-0" />
                          <span>{cooldownLeftSec}s</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4 shrink-0" />
                          <span className="hidden sm:inline">Gửi</span>
                        </>
                      )}
                    </button>
                  </form>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="chat-recalled-pane"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15 }}
                className="flex-1 min-h-0 flex flex-col"
              >
                <div className="px-4 sm:px-5 py-3 border-b pencil-divider-subtle text-xs pencil-text-muted">
                  Các tin nhắn đã thu hồi trong cuộc trò chuyện này được lưu riêng ở mục{' '}
                  <strong>recalled_messages</strong> trên Firebase.
                </div>
                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
                  {isLoadingRecalled ? (
                    <p className="text-center py-10 text-sm pencil-text-muted">Đang tải...</p>
                  ) : relevantRecalledItems.length === 0 ? (
                    <div className="pencil-box-muted p-8 text-center text-sm pencil-text-muted italic">
                      Chưa có tin nhắn nào được thu hồi trong cuộc trò chuyện này.
                    </div>
                  ) : (
                    relevantRecalledItems.map((item) => (
                      <motion.div
                        key={item.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="surface-row border pencil-divider-subtle rounded-xl p-3.5 space-y-1.5 text-sm"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs pencil-text-muted">
                          <span className="font-semibold truncate">
                            {isDm
                              ? `${item.senderName} → ${item.recipientName}`
                              : `${item.senderName} · Nhóm Lớp ${CLASS_NAME}`}
                          </span>
                          <span className="tabular-nums shrink-0">
                            {formatDateTime(item.recalledAtMs)}
                          </span>
                        </div>
                        <p className="font-medium break-words leading-snug">
                          <ProfanityText text={item.originalText} />
                        </p>
                      </motion.div>
                    ))
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Animated Members Drawer Overlay (inside right Group Chat pane) */}
          <AnimatePresence>
            {showMembersPanel && !isDm && (
              <>
                <motion.div
                  key="members-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={() => setShowMembersPanel(false)}
                  className="absolute inset-0 z-20 bg-black/35 backdrop-blur-[1px]"
                />
                <motion.aside
                  key="members-drawer"
                  initial={{ x: '100%', opacity: 0.85 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: '100%', opacity: 0.85 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.8 }}
                  className="absolute top-0 right-0 bottom-0 z-30 w-full sm:w-80 surface-header border-l pencil-divider shadow-2xl flex flex-col"
                >
                  <div className="shrink-0 h-[65px] px-4 border-b pencil-divider flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Users className="w-4 h-4 shrink-0" />
                      <h4 className="font-bold text-sm sm:text-base truncate">
                        Thành viên ({CLASS_STUDENTS.length})
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowMembersPanel(false)}
                      aria-label="Đóng danh sách thành viên"
                      className="w-8 h-8 rounded-lg surface-row surface-hover flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="shrink-0 p-3 border-b pencil-divider-subtle">
                    <div className="relative">
                      <Search className="w-4 h-4 pencil-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={memberSearchRef}
                        type="text"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Tìm tên thành viên..."
                        className="w-full pl-9 pr-3 py-2 pencil-input text-sm focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-2 space-y-1">
                    {filteredMembers.length === 0 ? (
                      <p className="text-center py-8 text-xs pencil-text-muted italic">
                        Không tìm thấy thành viên phù hợp.
                      </p>
                    ) : (
                      filteredMembers.map((student) => {
                        const studentSlug = toSafeSlug(student.name);
                        const isSelf = studentSlug === mySlug;
                        const dmId = isSelf ? null : getDmChannelId(currentUserName, student.name);
                        const unreadCount = dmId ? unreadByChannel[dmId] || 0 : 0;

                        return (
                          <div
                            key={student.stt}
                            className="flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl surface-hover transition"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-full border font-bold text-[11px] flex items-center justify-center shrink-0 ${getAvatarTone(
                                  studentSlug
                                )}`}
                              >
                                {getInitials(student.name)}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold truncate">{student.name}</p>
                                <p className="text-[11px] pencil-text-muted">
                                  {isSelf ? 'Bạn' : `STT ${student.stt}`}
                                </p>
                              </div>
                            </div>

                            {!isSelf && (
                              <motion.button
                                type="button"
                                whileTap={{ scale: 0.9 }}
                                whileHover={{ scale: 1.06 }}
                                onClick={() => openDmWith(student.name)}
                                aria-label={`Nhắn tin riêng cho ${student.name}`}
                                title={`Nhắn tin riêng cho ${student.name}`}
                                className="relative w-9 h-9 rounded-xl badge-accent flex items-center justify-center cursor-pointer shrink-0 hover:opacity-90 transition"
                              >
                                <MessageCircle className="w-4 h-4" />
                                {unreadCount > 0 && (
                                  <span className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow-sm tabular-nums">
                                    {unreadCount > 99 ? '99+' : unreadCount}
                                  </span>
                                )}
                              </motion.button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </motion.aside>
              </>
            )}
          </AnimatePresence>
        </section>
      </motion.div>
    </motion.div>
  );
}
