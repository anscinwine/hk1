import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArrowLeft,
  MessageCircle,
  RotateCcw,
  Send,
  Users,
  X,
} from 'lucide-react';
import { CLASS_NAME } from '../data/classStudents';
import {
  ChatMessage,
  GROUP_CHANNEL_ID,
  RecalledMessage,
  getDmChannelId,
  recallChatMessage,
  sendChatMessage,
  subscribeToChannelMessages,
  subscribeToRecalledMessages,
  toSafeSlug,
} from '../firebase';

export interface ActiveChatTarget {
  type: 'group' | 'dm';
  recipientName?: string;
}

interface ChatModalProps {
  currentUserName: string;
  initialTarget?: ActiveChatTarget | null;
  onClose: () => void;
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

function getInitials(name: string): string {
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

function getAvatarTone(slug: string): string {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function ChatModal({ currentUserName, initialTarget, onClose }: ChatModalProps) {
  const mySlug = useMemo(() => toSafeSlug(currentUserName), [currentUserName]);

  const [activeTarget, setActiveTarget] = useState<ActiveChatTarget>(() =>
    initialTarget && initialTarget.type === 'dm' && initialTarget.recipientName
      ? { type: 'dm', recipientName: initialTarget.recipientName }
      : { type: 'group' }
  );

  useEffect(() => {
    setActiveTarget(
      initialTarget && initialTarget.type === 'dm' && initialTarget.recipientName
        ? { type: 'dm', recipientName: initialTarget.recipientName }
        : { type: 'group' }
    );
  }, [initialTarget]);

  const isDm = activeTarget.type === 'dm';

  const openDmWith = (name: string) => {
    const clean = name.trim();
    if (!clean || toSafeSlug(clean) === mySlug) return;
    setActiveTarget({ type: 'dm', recipientName: clean });
  };

  const [activeTab, setActiveTab] = useState<'messages' | 'recalled'>('messages');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(true);
  const [chatError, setChatError] = useState<string | null>(null);

  const [recalledItems, setRecalledItems] = useState<RecalledMessage[]>([]);
  const [isLoadingRecalled, setIsLoadingRecalled] = useState(false);

  const [draftText, setDraftText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [confirmRecallId, setConfirmRecallId] = useState<string | null>(null);
  const [recallingId, setRecallingId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const activeChannelId = useMemo(() => {
    if (isDm && activeTarget.recipientName) {
      return getDmChannelId(currentUserName, activeTarget.recipientName);
    }
    return GROUP_CHANNEL_ID;
  }, [isDm, activeTarget.recipientName, currentUserName]);

  useEffect(() => {
    setActiveTab('messages');
  }, [activeChannelId]);

  // Subscribe to active channel messages
  useEffect(() => {
    setIsLoadingMessages(true);
    setChatError(null);
    setConfirmRecallId(null);

    const unsub = subscribeToChannelMessages(
      activeChannelId,
      (list) => {
        setMessages(list);
        setIsLoadingMessages(false);
      },
      () => {
        setChatError('Không thể tải tin nhắn. Vui lòng thử lại.');
        setIsLoadingMessages(false);
      }
    );
    return () => unsub();
  }, [activeChannelId]);

  const isAdminViewer = mySlug === 'do_quy_vuong';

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

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draftText.trim();
    if (!text || isSending) return;

    setIsSending(true);
    setChatError(null);
    try {
      await sendChatMessage({
        channelType: activeTarget.type,
        senderName: currentUserName,
        recipientName: isDm ? activeTarget.recipientName : undefined,
        text,
      });
      setDraftText('');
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
      className={`fixed inset-0 ${isDm ? 'z-60' : 'z-50'} theme-backdrop backdrop-blur-xs flex items-center justify-center p-2 sm:p-4`}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 14 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
        onClick={(e) => e.stopPropagation()}
        className="pencil-box max-w-3xl w-full h-[85vh] sm:h-[80vh] flex flex-col overflow-hidden"
      >
        {/* Top Modal Header */}
        <div className="shrink-0 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 border-b pencil-divider surface-header">
          <div className="flex items-center gap-2.5 min-w-0">
            {isDm && (
              <button
                type="button"
                onClick={() => setActiveTarget({ type: 'group' })}
                aria-label="Quay lại nhóm chat"
                title="Quay lại nhóm chat"
                className="w-9 h-9 rounded-xl pencil-btn pencil-btn-secondary flex items-center justify-center cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            {isDm && activeTarget.recipientName ? (
              <div
                className={`w-9 h-9 rounded-full border font-bold text-xs flex items-center justify-center shrink-0 ${getAvatarTone(
                  toSafeSlug(activeTarget.recipientName)
                )}`}
              >
                {getInitials(activeTarget.recipientName)}
              </div>
            ) : (
              <div className="w-9 h-9 rounded-xl badge-accent flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold truncate">
                {isDm ? activeTarget.recipientName : `Nhóm Lớp ${CLASS_NAME}`}
              </h3>
              <p className="text-xs pencil-text-muted truncate">
                {isDm
                  ? `Nhắn tin riêng 1-1 · Bạn: ${currentUserName}`
                  : `Phòng chat chung cả lớp · Bạn: ${currentUserName}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng khung chat"
            className="w-9 h-9 badge-accent font-bold rounded-xl flex items-center justify-center cursor-pointer hover:opacity-85 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-bar: Messages vs Recalled Archive (admin only) */}
        {isAdminViewer && (
          <div className="shrink-0 px-4 sm:px-6 py-2.5 border-b pencil-divider-subtle surface-subtle flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('messages')}
                className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'messages'
                    ? 'badge-accent'
                    : 'surface-row pencil-text-muted surface-hover'
                }`}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>{isDm ? 'Tin nhắn riêng' : 'Tin nhắn nhóm'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('recalled')}
                className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'recalled'
                    ? 'badge-accent'
                    : 'surface-row pencil-text-muted surface-hover'
                }`}
              >
                <Archive className="w-4 h-4 shrink-0" />
                <span>Đã thu hồi</span>
              </button>
            </div>
          </div>
        )}

        {/* Tab Body */}
        <AnimatePresence mode="wait">
          {activeTab === 'messages' || !isAdminViewer ? (
            <motion.div
              key="chat-messages-pane"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.15 }}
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
                              {msg.text}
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

              {/* Composer */}
              <form
                onSubmit={handleSend}
                className="shrink-0 p-3 sm:p-4 border-t pencil-divider surface-subtle flex items-center gap-2.5"
              >
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={1000}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  placeholder={
                    isDm
                      ? `Nhắn riêng cho ${activeTarget.recipientName}...`
                      : `Nhắn vào Nhóm Lớp ${CLASS_NAME}...`
                  }
                  className="flex-1 px-4 py-2.5 pencil-input text-sm sm:text-base focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!draftText.trim() || isSending}
                  className="px-4 sm:px-5 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">Gửi</span>
                </button>
              </form>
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
              <div className="px-4 sm:px-6 py-3 border-b pencil-divider-subtle text-xs pencil-text-muted">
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
                        <p className="font-medium break-words leading-snug">{item.originalText}</p>
                      </motion.div>
                    ))
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
