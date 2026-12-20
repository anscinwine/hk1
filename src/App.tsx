import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Scroll,
  Globe,
  ShieldCheck,
  Monitor,
  User,
  BookOpen,
  CheckCircle2,
  Award,
  Clock,
  ArrowRight,
  FileText,
  Check,
  Trophy,
  BarChart3,
  Play,
  X,
  LogOut,
  Sun,
  Moon,
  MoreVertical,
  MessageCircle,
  FlaskConical,
  Zap,
  HeartPulse,
  Lock,
} from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  EXAM_SUBJECTS,
  SubjectData,
  Question,
  QuestionTableData,
  QuestionBarChartData,
} from './data/examData';
import {
  CLASS_NAME,
  CLASS_STUDENTS,
  normalizeVietnameseName,
  findMatchingStudents,
  findBestStudentMatch,
} from './data/classStudents';
import {
  fetchLeaderboard,
  migrateLegacyLeaderboardToStudents,
  saveTestResult,
  LeaderboardEntry,
  ChatChannel,
  ChatMessage,
  GROUP_CHANNEL_ID,
  getDmChannelId,
  subscribeToChatChannels,
  subscribeToChannelMessages,
  toSafeSlug,
} from './firebase';
import {
  ChatModal,
  ActiveChatTarget,
} from './components/ChatModal';

type DifficultyLevel = 'easy' | 'medium' | 'hard';

const LOCKED_HARD_SUBJECT_IDS = new Set<SubjectData['id']>(['vat-li', 'hoa-hoc', 'sinh-hoc']);
const isLockedHardSubject = (subjectId: SubjectData['id']) =>
  LOCKED_HARD_SUBJECT_IDS.has(subjectId);
type ThemeMode = 'dark' | 'light';

function lerpColor(a: [number, number, number], b: [number, number, number], t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * clamped);
  const g = Math.round(a[1] + (b[1] - a[1]) * clamped);
  const bl = Math.round(a[2] + (b[2] - a[2]) * clamped);
  return `rgb(${r}, ${g}, ${bl})`;
}

function getDifficultyColor(value: number): string {
  const green: [number, number, number] = [34, 197, 94]; // #22c55e
  const blue: [number, number, number] = [59, 130, 246]; // #3b82f6
  const red: [number, number, number] = [239, 68, 68]; // #ef4444
  if (value <= 50) {
    return lerpColor(green, blue, value / 50);
  }
  return lerpColor(blue, red, (value - 50) / 50);
}

function getDifficultyMeta(value: number): {
  level: DifficultyLevel;
  label: string;
  desc: string;
  color: string;
} {
  const color = getDifficultyColor(value);
  if (value <= 33) {
    return {
      level: 'easy',
      label: 'Dễ',
      desc: 'Theo đề cương',
      color,
    };
  }
  if (value <= 66) {
    return {
      level: 'medium',
      label: 'Trung bình',
      desc: 'Xáo trộn một vài câu',
      color,
    };
  }
  return {
    level: 'hard',
    label: 'Khó',
    desc: 'Xáo trộn hết câu hỏi & đáp án',
    color,
  };
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildQuizQuestions(sourceQuestions: Question[], level: DifficultyLevel): Question[] {
  const cloned = sourceQuestions.map((q) => ({
    ...q,
    options: q.options ? [...q.options] : undefined,
    subQuestions: q.subQuestions ? q.subQuestions.map((sq) => ({ ...sq })) : undefined,
  }));

  if (level === 'easy') {
    return cloned;
  }

  if (level === 'medium') {
    const countToShuffle = Math.max(2, Math.round(cloned.length * 0.45));
    const indices = shuffleArray(cloned.map((_, idx) => idx)).slice(0, countToShuffle);
    const picked = shuffleArray(indices.map((idx) => cloned[idx]));
    indices.forEach((targetIdx, i) => {
      cloned[targetIdx] = picked[i];
    });
    return cloned;
  }

  // Hard: shuffle ALL questions AND all answer options / sub-questions
  const shuffledQs = shuffleArray(cloned);
  return shuffledQs.map((q) => {
    if (q.type === 'multiple-choice' && q.options && typeof q.correctAnswer === 'number') {
      const tagged = q.options.map((text, idx) => ({
        text,
        isCorrect: idx === q.correctAnswer,
      }));
      const shuffledOpts = shuffleArray(tagged);
      return {
        ...q,
        options: shuffledOpts.map((o) => o.text),
        correctAnswer: shuffledOpts.findIndex((o) => o.isCorrect),
      };
    }
    if (q.type === 'true-false' && q.subQuestions) {
      return {
        ...q,
        subQuestions: shuffleArray(q.subQuestions),
      };
    }
    return q;
  });
}

function formatDurationLabel(minutes: number): string {
  const totalSeconds = Math.round(minutes * 60);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return s > 0 ? `${m} phút ${s} giây` : `${m} phút`;
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function getResultFeedback(
  subjectId: SubjectData['id'],
  score: number,
  total: number
): { text: string; tone: 'ok' | 'err' | 'neutral' } {
  if (score >= total && total > 0) {
    return { text: 'Chúc bạn thi tốt!', tone: 'ok' };
  }

  if (subjectId === 'gdcd') {
    return { text: 'Bạn cần cố gắng hơn!', tone: 'err' };
  }

  if (subjectId === 'tin-hoc') {
    if (score > 50) {
      return { text: 'Xuất sắc!', tone: 'ok' };
    }
    if (score > 40) {
      return { text: 'Bạn cần học thuộc lại', tone: 'neutral' };
    }
    return { text: 'Bạn cần cố gắng!', tone: 'err' };
  }

  if (subjectId === 'vat-li') {
    if (score >= 13) {
      return { text: 'Xuất sắc!', tone: 'ok' };
    }
    if (score >= 10) {
      return { text: 'Khá tốt, cố gắng thêm chút nữa nhé!', tone: 'neutral' };
    }
    return { text: 'Bạn cần cố gắng hơn!', tone: 'err' };
  }

  if (subjectId === 'hoa-hoc') {
    if (score >= 36) {
      return { text: 'Xuất sắc!', tone: 'ok' };
    }
    if (score >= 29) {
      return { text: 'Khá tốt, cố gắng thêm chút nữa nhé!', tone: 'neutral' };
    }
    return { text: 'Bạn cần cố gắng hơn!', tone: 'err' };
  }

  if (subjectId === 'sinh-hoc') {
    if (score >= 10) {
      return { text: 'Xuất sắc!', tone: 'ok' };
    }
    if (score >= 8) {
      return { text: 'Khá tốt, cố gắng thêm chút nữa nhé!', tone: 'neutral' };
    }
    return { text: 'Bạn cần cố gắng hơn!', tone: 'err' };
  }

  // Địa Lí & Lịch Sử
  if (score < 15) {
    return { text: 'Bạn cần cố gắng hơn!', tone: 'err' };
  }
  return { text: 'Sắp đạt điểm tối đa rồi, cố gắng thêm chút nữa nhé!', tone: 'neutral' };
}

function QuestionTableView({ tableData }: { tableData: QuestionTableData }) {
  return (
    <div className="mb-5 surface-table">
      {tableData.title && (
        <div className="px-4 py-2.5 surface-header border-b pencil-divider font-semibold text-sm sm:text-base text-center">
          {tableData.title}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="surface-thead">
              {tableData.headers.map((header, idx) => (
                <th
                  key={idx}
                  className="px-3.5 py-2.5 border pencil-divider-subtle font-semibold text-left whitespace-nowrap"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tableData.rows.map((row, rIdx) => (
              <tr key={rIdx} className={rIdx % 2 === 0 ? 'surface-row' : 'surface-row-alt'}>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className="px-3.5 py-2 border pencil-divider-subtle whitespace-nowrap"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {tableData.caption && (
        <div className="px-4 py-2 surface-subtle border-t pencil-divider-subtle text-xs pencil-text-muted italic">
          {tableData.caption}
        </div>
      )}
    </div>
  );
}

function QuestionBarChartView({ chartData }: { chartData: QuestionBarChartData }) {
  const maxValue = Math.max(...chartData.items.map((item) => item.value), 1);
  return (
    <div className="mb-5 surface-table p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pencil-divider-subtle pb-2.5">
        <h5 className="font-semibold text-sm sm:text-base">{chartData.title}</h5>
        <span className="text-xs pencil-text-muted">Đơn vị: {chartData.unit}</span>
      </div>
      <div className="h-48 flex items-end justify-around gap-3 pt-6 px-2">
        {chartData.items.map((item) => {
          const heightPct = Math.max(12, Math.round((item.value / maxValue) * 100));
          return (
            <div key={item.label} className="flex-1 flex flex-col items-center justify-end h-full">
              <span className="text-xs font-bold mb-1.5">{item.displayValue}</span>
              <div
                className="w-full max-w-[52px] rounded-t-md bg-blue-500 transition-all"
                style={{ height: `${heightPct}%` }}
              />
              <span className="text-xs font-medium mt-2 pencil-text-muted">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LiquidVesselsDiagram() {
  return (
    <div className="mb-5 surface-table p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pencil-divider-subtle pb-2.5 mb-3">
        <h5 className="font-semibold text-sm sm:text-base">
          Hình minh họa: 4 bình cùng đựng một loại chất lỏng
        </h5>
        <span className="text-xs pencil-text-muted">p = d · h</span>
      </div>
      <svg
        viewBox="0 0 460 155"
        className="w-full max-w-lg mx-auto block"
        role="img"
        aria-label="Bốn bình 1, 2, 3, 4 cùng đựng một loại chất lỏng với độ sâu khác nhau"
      >
        {/* Baseline */}
        <line x1="16" y1="126" x2="444" y2="126" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" />

        {/* Vessel 1: Round-bottom flask with tall narrow neck (tallest liquid column) */}
        <g>
          <path
            d="M42 126 C26 118 26 92 42 84 L48 80 L48 22 L66 22 L66 80 L72 84 C88 92 88 118 72 126 Z"
            fill="rgba(59,130,246,0.28)"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line x1="48" y1="22" x2="66" y2="22" stroke="#3b82f6" strokeWidth="2.5" />
          <line x1="48" y1="42" x2="66" y2="42" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="3 2" strokeWidth="1.2" />
          <line x1="48" y1="62" x2="66" y2="62" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="3 2" strokeWidth="1.2" />
          <line x1="36" y1="100" x2="78" y2="100" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <text x="57" y="146" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
            (1)
          </text>
        </g>

        {/* Vessel 2: Tall cylindrical beaker */}
        <g>
          <rect
            x="132"
            y="36"
            width="44"
            height="90"
            rx="2"
            fill="rgba(59,130,246,0.28)"
            stroke="currentColor"
            strokeWidth="2"
          />
          <line x1="132" y1="36" x2="176" y2="36" stroke="#3b82f6" strokeWidth="2.5" />
          <line x1="134" y1="58" x2="174" y2="58" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <line x1="134" y1="80" x2="174" y2="80" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <line x1="134" y1="102" x2="174" y2="102" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <text x="154" y="146" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
            (2)
          </text>
        </g>

        {/* Vessel 3: Wide shallow bowl */}
        <g>
          <path
            d="M220 74 L306 74 L286 126 L240 126 Z"
            fill="rgba(59,130,246,0.28)"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line x1="220" y1="74" x2="306" y2="74" stroke="#3b82f6" strokeWidth="2.5" />
          <line x1="228" y1="92" x2="298" y2="92" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <line x1="235" y1="109" x2="291" y2="109" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <text x="263" y="146" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
            (3)
          </text>
        </g>

        {/* Vessel 4: Shortest wide-base trapezoid */}
        <g>
          <path
            d="M358 92 L412 92 L434 126 L336 126 Z"
            fill="rgba(59,130,246,0.28)"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <line x1="358" y1="92" x2="412" y2="92" stroke="#3b82f6" strokeWidth="2.5" />
          <line x1="348" y1="109" x2="422" y2="109" stroke="#3b82f6" strokeOpacity="0.6" strokeDasharray="4 3" strokeWidth="1.2" />
          <text x="385" y="146" textAnchor="middle" fill="currentColor" fontSize="13" fontWeight="700">
            (4)
          </text>
        </g>
      </svg>
    </div>
  );
}

interface StudentHistoryModalProps {
  studentName: string;
  leaderboard: LeaderboardEntry[];
  onClose: () => void;
}

function StudentHistoryModal({
  studentName,
  leaderboard,
  onClose,
}: StudentHistoryModalProps) {
  const historyEntries = leaderboard.filter(
    (item) => normalizeVietnameseName(item.userName) === normalizeVietnameseName(studentName)
  );

  const completedSubjects = EXAM_SUBJECTS.filter((sub) =>
    historyEntries.some((e) => e.subjectId === sub.id)
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      className="fixed inset-0 z-60 theme-backdrop backdrop-blur-xs flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 14 }}
        transition={{ type: 'spring', stiffness: 420, damping: 30, mass: 0.85 }}
        onClick={(e) => e.stopPropagation()}
        className="pencil-box max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden"
      >
        <div className="shrink-0 p-5 sm:px-6 flex items-center justify-between border-b pencil-divider surface-header">
          <div className="space-y-1">
            <h3 className="text-lg sm:text-xl font-bold">Lịch sử làm bài</h3>
            <p className="text-sm pencil-text-muted">
              Học sinh: <strong className="opacity-100">{studentName}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 badge-accent font-bold rounded-xl flex items-center justify-center cursor-pointer hover:opacity-85 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto flex-1 min-h-0 space-y-6">
          <div className="surface-table p-3.5 sm:p-4 space-y-2">
            <p className="text-xs font-semibold pencil-text-muted">
              Đã hoàn thành ({completedSubjects.length}/{EXAM_SUBJECTS.length} môn)
            </p>
            {completedSubjects.length === 0 ? (
              <p className="text-xs pencil-text-muted italic">Chưa hoàn thành môn nào.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {completedSubjects.map((sub) => (
                  <span
                    key={sub.id}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold status-ok"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{sub.name}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {historyEntries.length === 0 ? (
            <div className="pencil-box-muted p-8 text-center text-sm pencil-text-muted italic">
              Học sinh này chưa thực hiện bài ôn tập nào trên hệ thống.
            </div>
          ) : (
            <div className="space-y-6">
              {EXAM_SUBJECTS.map((sub) => {
                const subAttempts = historyEntries.filter((e) => e.subjectId === sub.id);
                if (subAttempts.length === 0) return null;

                return (
                  <div key={sub.id} className="surface-table p-4 space-y-3">
                    <div className="flex items-center justify-between border-b pencil-divider-subtle pb-2">
                      <h4 className="font-bold text-base">{sub.name}</h4>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold badge-accent">
                        Đã làm {subAttempts.length} lần
                      </span>
                    </div>

                    <div className="space-y-2">
                      {subAttempts.map((attempt, aIdx) => {
                        const diffLabel = attempt.difficultyLabel || 'Dễ';
                        const diffColorClass =
                          diffLabel === 'Khó'
                            ? 'bg-red-500/15 text-red-500'
                            : diffLabel === 'Trung bình'
                              ? 'bg-blue-500/15 text-blue-500'
                              : 'bg-green-500/15 text-green-500';
                        return (
                          <div
                            key={attempt.id || aIdx}
                            className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl surface-row-alt border pencil-divider-subtle text-sm"
                          >
                            <div className="flex items-center gap-3">
                              <span className="font-semibold">Lần {subAttempts.length - aIdx}</span>
                              <span className={`px-2 py-0.5 rounded-md text-xs font-bold ${diffColorClass}`}>
                                {diffLabel}
                              </span>
                              <span className="pencil-text-muted text-xs">{attempt.date}</span>
                            </div>
                            <div className="flex items-center gap-4 font-semibold">
                              <span className="text-ok">Đúng: {attempt.score}/{attempt.total}</span>
                              <span className="pencil-text-muted font-mono">{formatTime(attempt.timeSpentSeconds)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="shrink-0 p-4 px-5 border-t pencil-divider flex items-center justify-end gap-3 surface-subtle">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

interface UserProfile {
  name: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Đã xảy ra lỗi không mong muốn.' };
  }

  componentDidCatch(error: Error) {
    console.error('UI ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full theme-shell flex items-center justify-center p-6">
          <div className="pencil-box max-w-md w-full p-8 text-center space-y-4">
            <h2 className="text-2xl font-bold">Có lỗi xảy ra</h2>
            <p className="text-sm pencil-text-muted break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-6 py-3 pencil-btn pencil-btn-primary font-bold"
            >
              Tải lại trang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function QuizApp() {
  const [user, setUser] = useState<UserProfile | null>(() => {
    const saved = localStorage.getItem('hk1_user_firebase');
    return saved ? JSON.parse(saved) : null;
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('hk1_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [showThemePicker, setShowThemePicker] = useState(false);

  const effectiveTheme: ThemeMode = !user || showThemePicker ? 'dark' : theme;

  useEffect(() => {
    document.documentElement.classList.toggle('theme-light', effectiveTheme === 'light');
  }, [effectiveTheme]);

  const selectTheme = (mode: ThemeMode) => {
    setTheme(mode);
    localStorage.setItem('hk1_theme', mode);
    setShowThemePicker(false);
  };

  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('hk1_theme', next);
  };

  const [inputName, setInputName] = useState('');
  const [showNameSuggestions, setShowNameSuggestions] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const [displayedTitle, setDisplayedTitle] = useState('');
  const fullTitle = 'TÊN BẠN LÀ GÌ?';

  const [selectedSubject, setSelectedSubject] = useState<SubjectData | null>(null);
  const [showKnowledgeModal, setShowKnowledgeModal] = useState(false);
  const [showLeaderboardModal, setShowLeaderboardModal] = useState(false);
  const [showChatModal, setShowChatModal] = useState(false);
  const [chatTarget, setChatTarget] = useState<ActiveChatTarget | null>(null);
  const [activeChatChannelId, setActiveChatChannelId] = useState<string | null>(null);
  const [chatChannels, setChatChannels] = useState<ChatChannel[]>([]);
  const [messagesByChannel, setMessagesByChannel] = useState<Record<string, ChatMessage[]>>({});
  const [loadingByChannel, setLoadingByChannel] = useState<Record<string, boolean>>({});
  const [lastReadMap, setLastReadMap] = useState<Record<string, number>>({});
  const [localCreatedDms, setLocalCreatedDms] = useState<Record<string, string>>({});
  const channelUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const [selectedStudentHistoryName, setSelectedStudentHistoryName] = useState<string | null>(null);
  const isAdminViewer = Boolean(user && normalizeVietnameseName(user.name) === 'do quy vuong');
  const [chosenDifficulty, setChosenDifficulty] = useState<{ label: string; value: number }>({ label: 'Dễ', value: 0 });
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [difficultyValue, setDifficultyValue] = useState<number>(0);
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const [difficultyLockAlert, setDifficultyLockAlert] = useState(false);
  const [difficultyLockShake, setDifficultyLockShake] = useState(0);
  const lockAlertTimerRef = useRef<number | null>(null);
  const [activeLeaderboardTab, setActiveLeaderboardTab] = useState<SubjectData['id']>('lich-su');

  const [testState, setTestState] = useState<'idle' | 'testing' | 'result'>('idle');
  const [currentQuestions, setCurrentQuestions] = useState<Question[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [userAnswers, setUserAnswers] = useState<Record<number, any>>({});
  const [testStartTime, setTestStartTime] = useState<number>(0);
  const [timeLeft, setTimeLeft] = useState(930);

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [isLoadingLeaderboard, setIsLoadingLeaderboard] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [isMigratingLegacy, setIsMigratingLegacy] = useState(false);
  const [migrationMessage, setMigrationMessage] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  // Pen writing effect for title when user is not logged in
  useEffect(() => {
    if (user) return;
    let i = 0;
    setDisplayedTitle('');
    const timer = setInterval(() => {
      if (i <= fullTitle.length) {
        setDisplayedTitle(fullTitle.substring(0, i));
        i++;
      } else {
        clearInterval(timer);
      }
    }, 95);
    return () => clearInterval(timer);
  }, [user]);

  const loadLeaderboard = useCallback(async () => {
    setIsLoadingLeaderboard(true);
    setLeaderboardError(null);
    try {
      const data = await fetchLeaderboard();
      setLeaderboard(data);
    } catch (error) {
      console.error('Failed to load leaderboard:', error);
      setLeaderboardError('Không thể tải bảng xếp hạng lúc này. Vui lòng thử lại.');
    } finally {
      setIsLoadingLeaderboard(false);
    }
  }, []);

  const hasLegacyEntries = useMemo(
    () => leaderboard.some((entry) => Boolean(entry.id && entry.id.startsWith('legacy_'))),
    [leaderboard]
  );

  const handleMigrateLegacy = useCallback(async () => {
    if (isMigratingLegacy) return;
    setIsMigratingLegacy(true);
    setMigrationMessage(null);
    try {
      const { migratedCount, studentCount } = await migrateLegacyLeaderboardToStudents();
      await loadLeaderboard();
      setMigrationMessage(
        migratedCount > 0
          ? `Đã chuyển ${migratedCount} bản ghi (${studentCount} học sinh) sang mục students.`
          : 'Tất cả bản ghi đã được chuyển sang mục students.'
      );
    } catch (error) {
      console.error('Migration failed:', error);
      setMigrationMessage('Chuyển dữ liệu chưa thành công. Vui lòng thử lại.');
    } finally {
      setIsMigratingLegacy(false);
    }
  }, [isMigratingLegacy, loadLeaderboard]);

  // Load leaderboard from Firestore on mount
  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  const nameSuggestions = findMatchingStudents(inputName, 6);

  const completeLogin = (chosenName: string) => {
    const profile = { name: chosenName.trim().slice(0, 80) };
    setUser(profile);
    localStorage.setItem('hk1_user_firebase', JSON.stringify(profile));
    setShowNameSuggestions(false);
    setActiveSuggestionIdx(-1);
    setShowThemePicker(true);
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputName.trim();
    if (!trimmed) return;
    if (activeSuggestionIdx >= 0 && nameSuggestions[activeSuggestionIdx]) {
      completeLogin(nameSuggestions[activeSuggestionIdx].name);
      return;
    }
    const bestMatch = findBestStudentMatch(trimmed);
    completeLogin(bestMatch ? bestMatch.name : trimmed);
  };

  const handleLogout = () => {
    setUser(null);
    localStorage.removeItem('hk1_user_firebase');
    setTestState('idle');
    setSelectedSubject(null);
    setShowLeaderboardModal(false);
    setShowChatModal(false);
    setChatTarget(null);
    setActiveChatChannelId(null);
    setSelectedStudentHistoryName(null);
    setShowExitConfirm(false);
    setShowNameSuggestions(false);
    setShowThemePicker(false);
    setActiveSuggestionIdx(-1);
    setInputName('');
  };

  const mySlug = useMemo(() => (user ? toSafeSlug(user.name) : ''), [user]);

  // Load persisted last-read timestamps for this user
  useEffect(() => {
    if (!mySlug) {
      setLastReadMap({});
      return;
    }
    const storageKey = `on-tap-lop-8-chat-read-${mySlug}`;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setLastReadMap(parsed as Record<string, number>);
          return;
        }
      }
    } catch {
      // Ignore parse errors
    }
    const seeded: Record<string, number> = { __init: Date.now() };
    setLastReadMap(seeded);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(seeded));
    } catch {
      // Ignore storage errors
    }
  }, [mySlug]);

  const markChannelRead = useCallback(
    (channelId: string, latestMessageMs?: number) => {
      if (!mySlug || !channelId) return;
      const nextTs = Math.max(Date.now(), latestMessageMs || 0);
      setLastReadMap((prev) => {
        if ((prev[channelId] || 0) >= nextTs) return prev;
        const updated = { ...prev, [channelId]: nextTs };
        try {
          window.localStorage.setItem(`on-tap-lop-8-chat-read-${mySlug}`, JSON.stringify(updated));
        } catch {
          // Ignore storage errors
        }
        return updated;
      });
    },
    [mySlug]
  );

  // Load persisted locally opened DM partners for this user
  useEffect(() => {
    if (!mySlug) {
      setLocalCreatedDms({});
      return;
    }
    const storageKey = `on-tap-lop-8-created-dms-${mySlug}`;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setLocalCreatedDms(parsed as Record<string, string>);
          return;
        }
      }
    } catch {
      // Ignore parse errors
    }
    setLocalCreatedDms({});
  }, [mySlug]);

  const recordCreatedDm = useCallback(
    (recipientName: string) => {
      if (!mySlug) return;
      const clean = recipientName.trim();
      const slug = toSafeSlug(clean);
      if (!clean || !slug || slug === mySlug) return;
      setLocalCreatedDms((prev) => {
        if (prev[slug] === clean) return prev;
        const updated = { ...prev, [slug]: clean };
        try {
          window.localStorage.setItem(
            `on-tap-lop-8-created-dms-${mySlug}`,
            JSON.stringify(updated)
          );
        } catch {
          // Ignore storage errors
        }
        return updated;
      });
    },
    [mySlug]
  );

  // Subscribe to all chat channels while logged in
  useEffect(() => {
    if (!mySlug) {
      setChatChannels([]);
      return;
    }
    const unsub = subscribeToChatChannels(
      (list) => setChatChannels(list),
      () => {
        // Keep previous state on transient error
      }
    );
    return () => unsub();
  }, [mySlug]);

  const groupChannel = useMemo(
    () => chatChannels.find((ch) => ch.channelId === GROUP_CHANNEL_ID) || null,
    [chatChannels]
  );

  const myDmChannels = useMemo(
    () =>
      chatChannels
        .filter((ch) => ch.channelType === 'dm' && ch.participants.includes(mySlug))
        .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs),
    [chatChannels, mySlug]
  );

  const myCustomGroups = useMemo(
    () =>
      chatChannels
        .filter((ch) => ch.channelType === 'custom_group' && ch.participants.includes(mySlug))
        .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs),
    [chatChannels, mySlug]
  );

  const getDmPartnerName = useCallback(
    (ch: ChatChannel) => {
      const idx = ch.participants.findIndex((p) => p !== mySlug);
      if (idx >= 0 && ch.participantNames[idx]) return ch.participantNames[idx];
      return ch.participantNames[0] || ch.lastSenderName || 'Học sinh';
    },
    [mySlug]
  );

  const desiredChannelIdsKey = useMemo(() => {
    if (!mySlug) return '';
    const ids = new Set<string>([GROUP_CHANNEL_ID]);
    for (const ch of myDmChannels) {
      ids.add(ch.channelId);
    }
    for (const ch of myCustomGroups) {
      ids.add(ch.channelId);
    }
    if (activeChatChannelId) {
      ids.add(activeChatChannelId);
    }
    return Array.from(ids).sort().join('|');
  }, [mySlug, myDmChannels, myCustomGroups, activeChatChannelId]);

  // Maintain persistent realtime message subscriptions per active/relevant channel
  useEffect(() => {
    const map = channelUnsubsRef.current;
    if (!desiredChannelIdsKey) {
      map.forEach((unsub) => unsub());
      map.clear();
      setMessagesByChannel({});
      setLoadingByChannel({});
      return;
    }

    const desiredSet = new Set(desiredChannelIdsKey.split('|'));

    // Unsubscribe removed channels
    for (const [id, unsub] of Array.from(map.entries())) {
      if (!desiredSet.has(id)) {
        unsub();
        map.delete(id);
      }
    }

    // Subscribe new channels
    desiredSet.forEach((channelId) => {
      if (map.has(channelId)) return;
      setLoadingByChannel((prev) => ({ ...prev, [channelId]: true }));
      const unsub = subscribeToChannelMessages(
        channelId,
        (msgs) => {
          setMessagesByChannel((prev) => ({ ...prev, [channelId]: msgs }));
          setLoadingByChannel((prev) => ({ ...prev, [channelId]: false }));
        },
        () => {
          setLoadingByChannel((prev) => ({ ...prev, [channelId]: false }));
        }
      );
      map.set(channelId, unsub);
    });
  }, [desiredChannelIdsKey]);

  // Clean up all channel subscriptions on unmount
  useEffect(() => {
    const map = channelUnsubsRef.current;
    return () => {
      map.forEach((unsub) => unsub());
      map.clear();
    };
  }, []);

  // Compute exact unread message counts per channel and total
  const unreadByChannel = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!mySlug) return counts;
    const baselineMs = lastReadMap.__init || 0;
    const ids = [
      GROUP_CHANNEL_ID,
      ...myDmChannels.map((c) => c.channelId),
      ...myCustomGroups.map((c) => c.channelId),
    ];
    for (const id of ids) {
      if (showChatModal && activeChatChannelId === id) {
        counts[id] = 0;
        continue;
      }
      const cutoff = Math.max(lastReadMap[id] || 0, baselineMs);
      const msgs = messagesByChannel[id] || [];
      let n = 0;
      for (const m of msgs) {
        if (!m.isRecalled && m.senderSlug !== mySlug && m.createdAtMs > cutoff) {
          n += 1;
        }
      }
      counts[id] = n;
    }
    return counts;
  }, [
    mySlug,
    myDmChannels,
    myCustomGroups,
    messagesByChannel,
    lastReadMap,
    showChatModal,
    activeChatChannelId,
  ]);

  const totalUnreadCount = useMemo(() => {
    let sum = unreadByChannel[GROUP_CHANNEL_ID] || 0;
    for (const ch of myDmChannels) {
      sum += unreadByChannel[ch.channelId] || 0;
    }
    for (const ch of myCustomGroups) {
      sum += unreadByChannel[ch.channelId] || 0;
    }
    return sum;
  }, [unreadByChannel, myDmChannels, myCustomGroups]);

  const allDmEntries = useMemo(() => {
    if (!mySlug) return [] as Array<{
      channelId: string;
      partnerName: string;
      partnerSlug: string;
      lastMessageText: string;
      lastMessageAtMs: number;
    }>;

    const byChannelId = new Map<
      string,
      {
        channelId: string;
        partnerName: string;
        partnerSlug: string;
        lastMessageText: string;
        lastMessageAtMs: number;
      }
    >();

    for (const ch of myDmChannels) {
      const partnerName = getDmPartnerName(ch);
      const partnerSlug = toSafeSlug(partnerName);
      byChannelId.set(ch.channelId, {
        channelId: ch.channelId,
        partnerName,
        partnerSlug,
        lastMessageText: ch.lastMessageText || '',
        lastMessageAtMs: ch.lastMessageAtMs || 0,
      });
    }

    for (const [partnerSlug, partnerName] of Object.entries(localCreatedDms)) {
      if (partnerSlug === mySlug) continue;
      const channelId = getDmChannelId(user?.name || '', partnerName);
      if (!byChannelId.has(channelId)) {
        byChannelId.set(channelId, {
          channelId,
          partnerName,
          partnerSlug,
          lastMessageText: '',
          lastMessageAtMs: 0,
        });
      }
    }

    return Array.from(byChannelId.values()).sort(
      (a, b) => b.lastMessageAtMs - a.lastMessageAtMs || a.partnerName.localeCompare(b.partnerName, 'vi')
    );
  }, [mySlug, user?.name, myDmChannels, localCreatedDms, getDmPartnerName]);

  const handleHeaderChatClick = () => {
    setChatTarget({ type: 'group' });
    setShowChatModal(true);
  };

  const triggerDifficultyLock = () => {
    setDifficultyValue(100);
    setDifficultyLockAlert(true);
    setDifficultyLockShake((prev) => prev + 1);
    if (lockAlertTimerRef.current) {
      window.clearTimeout(lockAlertTimerRef.current);
    }
    lockAlertTimerRef.current = window.setTimeout(() => {
      setDifficultyLockAlert(false);
    }, 3000);
  };

  useEffect(() => {
    return () => {
      if (lockAlertTimerRef.current) {
        window.clearTimeout(lockAlertTimerRef.current);
      }
    };
  }, []);

  const handleSelectSubject = (subject: SubjectData) => {
    setSelectedSubject(subject);
    setDifficultyValue(isLockedHardSubject(subject.id) ? 100 : 0);
    setDifficultyLockAlert(false);
    setShowKnowledgeModal(true);
  };

  const handleStartQuiz = () => {
    if (!selectedSubject) return;
    const isHardLocked = isLockedHardSubject(selectedSubject.id);
    const effectiveValue = isHardLocked ? 100 : difficultyValue;
    const meta = getDifficultyMeta(effectiveValue);
    setChosenDifficulty({ label: meta.label, value: effectiveValue });
    const qs = buildQuizQuestions(selectedSubject.questions, meta.level);
    setCurrentQuestions(qs);
    setCurrentIndex(0);
    setUserAnswers({});
    setSaveStatus('idle');
    setShowExitConfirm(false);
    setDifficultyLockAlert(false);
    setTimeLeft(Math.round(selectedSubject.durationMinutes * 60));
    setTestStartTime(Date.now());
    setShowKnowledgeModal(false);
    setTestState('testing');
  };

  const handleAnswerChange = (questionId: number, answer: any) => {
    setUserAnswers((prev) => ({
      ...prev,
      [questionId]: answer,
    }));
  };

  const calculateScore = useCallback(
    (questions: Question[], answers: Record<number, any>) => {
      let score = 0;
      questions.forEach((q) => {
        if (q.type === 'multiple-choice') {
          if (answers[q.id] === q.correctAnswer) {
            score += 1;
          }
        } else if (q.type === 'true-false' && q.subQuestions) {
          const subAns = answers[q.id] || {};
          if (q.subQuestions.every((sq) => subAns[sq.id] === sq.correct)) {
            score += 1;
          }
        }
      });
      return score;
    },
    []
  );

  const handleSubmitTest = useCallback(async () => {
    setShowExitConfirm(false);
    setTestState('result');
    const score = calculateScore(currentQuestions, userAnswers);
    const timeSpent = Math.max(0, Math.round((Date.now() - testStartTime) / 1000));

    if (selectedSubject && user) {
      setSaveStatus('saving');
      try {
        await saveTestResult({
          subjectId: selectedSubject.id,
          subjectName: selectedSubject.name,
          score,
          total: currentQuestions.length,
          date: new Date().toLocaleDateString('vi-VN'),
          timeSpentSeconds: timeSpent,
          userName: user.name,
          difficultyLabel: chosenDifficulty.label,
          difficultyValue: chosenDifficulty.value,
        });
        setSaveStatus('saved');
        await loadLeaderboard();
      } catch (err) {
        console.error('Failed to save score to Firestore:', err);
        setSaveStatus('error');
      }
    }
  }, [calculateScore, chosenDifficulty, currentQuestions, loadLeaderboard, selectedSubject, testStartTime, user, userAnswers]);

  const submitRef = useRef(handleSubmitTest);
  useEffect(() => {
    submitRef.current = handleSubmitTest;
  }, [handleSubmitTest]);

  // Quiz countdown timer
  useEffect(() => {
    if (testState !== 'testing') return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          submitRef.current();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [testState]);

  const handleConfirmExit = () => {
    setShowExitConfirm(false);
    setTestState('idle');
    setSelectedSubject(null);
    setSaveStatus('idle');
  };


  // 1) Render Login Screen
  if (!user) {
    return (
      <div className="min-h-screen w-full theme-shell flex flex-col justify-center items-start pl-8 sm:pl-20 lg:pl-32 pr-6 py-10 overflow-y-auto overflow-x-hidden">
        <div className="w-full max-w-xl space-y-8">
          <form onSubmit={handleLogin} className="space-y-6">
            <div className="space-y-4">
              <h2 className="text-3xl sm:text-4xl font-bold tracking-wider min-h-[48px] flex items-center">
                <span>{displayedTitle}</span>
                <span className="inline-block w-2 h-8 ml-1 animate-pulse badge-accent rounded-xs"></span>
              </h2>

              <div className="relative max-w-lg animate-in slide-in-from-top-[180px] duration-1000 fill-mode-backwards z-20">
                <input
                  type="text"
                  required
                  maxLength={80}
                  autoComplete="off"
                  placeholder="Nhập tên của bạn..."
                  value={inputName}
                  onFocus={() => setShowNameSuggestions(true)}
                  onBlur={() => {
                    // Delay closing slightly so clicking a suggestion registers first
                    setTimeout(() => setShowNameSuggestions(false), 140);
                  }}
                  onChange={(e) => {
                    setInputName(e.target.value);
                    setShowNameSuggestions(true);
                    setActiveSuggestionIdx(-1);
                  }}
                  onKeyDown={(e) => {
                    if (!showNameSuggestions || nameSuggestions.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setActiveSuggestionIdx((prev) =>
                        prev < nameSuggestions.length - 1 ? prev + 1 : 0
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveSuggestionIdx((prev) =>
                        prev > 0 ? prev - 1 : nameSuggestions.length - 1
                      );
                    } else if (e.key === 'Escape') {
                      setShowNameSuggestions(false);
                    }
                  }}
                  className="w-full px-6 py-4 pencil-input text-xl focus:outline-none"
                />

                <AnimatePresence>
                  {showNameSuggestions && inputName.trim().length > 0 && nameSuggestions.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -8, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8, scale: 0.97 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute left-0 right-0 mt-2 rounded-2xl border pencil-divider surface-row shadow-2xl overflow-hidden max-h-64 overflow-y-auto z-30 origin-top"
                    >
                      {nameSuggestions.map((student, idx) => {
                        const isHighlighted = idx === activeSuggestionIdx;
                        return (
                          <button
                            key={student.stt}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setInputName(student.name);
                              setShowNameSuggestions(false);
                              setActiveSuggestionIdx(-1);
                            }}
                            className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer border-b pencil-divider-subtle last:border-b-0 ${
                              isHighlighted
                                ? 'badge-accent font-semibold'
                                : 'surface-hover'
                            }`}
                          >
                            <span className="text-base truncate">{student.name}</span>
                            <span
                              className={`text-xs font-semibold shrink-0 ${
                                isHighlighted ? 'opacity-75' : 'pencil-text-muted'
                              }`}
                            >
                              STT {student.stt}
                            </span>
                          </button>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div className="animate-in slide-in-from-top-[240px] duration-1000 delay-300 fill-mode-backwards">
              <button
                type="submit"
                className="px-8 py-4 pencil-btn pencil-btn-primary font-semibold text-lg flex items-center gap-3 cursor-pointer"
              >
                <span>Vào Làm Bài</span>
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // 1.5) Post-login Theme Picker Screen
  if (user && showThemePicker) {
    return (
      <div className="min-h-screen w-full theme-shell flex items-center justify-center p-6 animate-in fade-in duration-300">
        <div className="max-w-2xl w-full space-y-8">
          <div className="text-center space-y-2.5">
            <p className="text-sm font-medium pencil-text-muted">Xin chào, {user.name}</p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Chọn giao diện bạn thích
            </h2>
            <p className="text-sm sm:text-base pencil-text-muted">
              Bạn có thể đổi lại bất cứ lúc nào ở góc trên màn hình.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Dark Mode Card */}
            <button
              type="button"
              onClick={() => selectTheme('dark')}
              className="group text-left rounded-2xl border border-[#2f3847] bg-[#171b22] hover:border-[#f3f5f8] p-5 space-y-4 transition-all duration-200 hover:-translate-y-1 shadow-xl cursor-pointer"
            >
              <div className="rounded-xl bg-[#0f1115] border border-[#242b37] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#f3f5f8]" />
                    <span className="h-2.5 w-20 rounded-full bg-[#2f3847]" />
                  </div>
                  <span className="h-2.5 w-8 rounded-full bg-[#242b37]" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-10 rounded-lg bg-[#1e242e] border border-[#2f3847]" />
                  <div className="h-10 rounded-lg bg-[#1e242e] border border-[#2f3847]" />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#252c38] text-[#f3f5f8] flex items-center justify-center">
                    <Moon className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-base text-[#f3f5f8]">Nền tối</div>
                    <div className="text-xs text-[#9ca6b8]">Dịu mắt khi học lâu</div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#9ca6b8] group-hover:text-[#f3f5f8] group-hover:translate-x-0.5 transition" />
              </div>
            </button>

            {/* Light Mode Card */}
            <button
              type="button"
              onClick={() => selectTheme('light')}
              className="group text-left rounded-2xl border border-[#d5dce6] bg-white hover:border-[#111827] p-5 space-y-4 transition-all duration-200 hover:-translate-y-1 shadow-xl cursor-pointer"
            >
              <div className="rounded-xl bg-[#f4f6f9] border border-[#e5e9f0] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#111827]" />
                    <span className="h-2.5 w-20 rounded-full bg-[#cbd5e1]" />
                  </div>
                  <span className="h-2.5 w-8 rounded-full bg-[#d5dce6]" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-10 rounded-lg bg-white border border-[#e5e9f0]" />
                  <div className="h-10 rounded-lg bg-white border border-[#e5e9f0]" />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#eef2f6] text-[#111827] flex items-center justify-center">
                    <Sun className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-base text-[#111827]">Nền sáng</div>
                    <div className="text-xs text-[#526071]">Sáng rõ như trang vở</div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#526071] group-hover:text-[#111827] group-hover:translate-x-0.5 transition" />
              </div>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen theme-shell flex flex-col animate-in fade-in duration-300">
      {/* Header */}
      <header className="theme-shell border-b pencil-divider sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="font-bold text-lg sm:text-xl tracking-tight truncate">Ôn Tập Lớp 8</h1>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 pencil-box-muted text-sm font-semibold">
              <User className="w-4 h-4 pencil-text-muted" />
              <span className="max-w-[160px] truncate">{user.name}</span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'}
              title={theme === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'}
              className="w-9 h-9 pencil-btn pencil-btn-secondary flex items-center justify-center cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleHeaderChatClick}
              aria-label="Đoạn chat"
              title="Đoạn chat"
              className={`relative w-9 h-9 pencil-btn flex items-center justify-center cursor-pointer ${
                showChatModal ? 'pencil-btn-primary' : 'pencil-btn-secondary'
              }`}
            >
              <MessageCircle className="w-4 h-4" />
              <AnimatePresence>
                {totalUnreadCount > 0 && (
                  <motion.span
                    key={`total-badge-${totalUnreadCount}`}
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 520, damping: 24 }}
                    className="absolute -top-1.5 -right-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow-md tabular-nums pointer-events-none"
                  >
                    {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                  </motion.span>
                )}
              </AnimatePresence>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowLeaderboardModal(true);
                loadLeaderboard();
              }}
              aria-label="Bảng xếp hạng và tiến độ lớp"
              title="Bảng xếp hạng & tiến độ lớp"
              className="w-9 h-9 pencil-btn pencil-btn-primary flex items-center justify-center cursor-pointer"
            >
              <BarChart3 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        <AnimatePresence mode="wait">
        {testState === 'idle' && (
          <motion.div
            key="home-screen"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-8"
          >
            {/* Welcome banner */}
            <div className="pencil-box p-6 sm:p-7">
              <div className="max-w-2xl space-y-2.5">
                <span className="px-2.5 py-1 rounded-md text-xs font-semibold tracking-wide inline-block badge-accent">
                  Học kì I
                </span>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                  Chào {user.name}
                </h2>
                <p className="pencil-text-muted text-sm sm:text-base leading-relaxed">
                  Chọn môn học bên dưới để xem trọng tâm kiến thức và bắt đầu ôn tập.
                </p>
              </div>
            </div>

            {/* Subject Cards */}
            <div className="space-y-4">
              <h3 className="text-base sm:text-lg font-bold flex items-center gap-2">
                <BookOpen className="w-5 h-5 pencil-text-muted" />
                <span>Danh mục môn học</span>
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {EXAM_SUBJECTS.map((sub) => (
                  <div
                    key={sub.id}
                    onClick={() => handleSelectSubject(sub)}
                    className="group pencil-box p-6 cursor-pointer flex flex-col justify-between hover:-translate-y-1 transition-all duration-200"
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="w-11 h-11 flex items-center justify-center rounded-xl badge-accent shrink-0">
                          {sub.id === 'lich-su' && <Scroll className="w-5 h-5" />}
                          {sub.id === 'dia-li' && <Globe className="w-5 h-5" />}
                          {sub.id === 'gdcd' && <ShieldCheck className="w-5 h-5" />}
                          {sub.id === 'tin-hoc' && <Monitor className="w-5 h-5" />}
                          {sub.id === 'vat-li' && <Zap className="w-5 h-5" />}
                          {sub.id === 'hoa-hoc' && <FlaskConical className="w-5 h-5" />}
                          {sub.id === 'sinh-hoc' && <HeartPulse className="w-5 h-5" />}
                        </div>
                        <span className="text-xs font-semibold pencil-text-muted pt-1">
                          {sub.questions.length} câu
                        </span>
                      </div>

                      <div>
                        <h4 className="text-xl font-bold mb-2">{sub.name}</h4>
                        <div className="flex items-center gap-2 text-sm pencil-text-muted">
                          <Clock className="w-4 h-4" />
                          <span>Thời gian: {formatDurationLabel(sub.durationMinutes)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 pt-4 border-t pencil-divider-subtle flex items-center justify-between font-semibold text-sm sm:text-base group-hover:translate-x-0.5 transition-transform">
                      <span>Vào ôn tập</span>
                      <ArrowRight className="w-4 h-4" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
        </AnimatePresence>

        {/* Class Progress & Leaderboard Modal (4 subject tabs) */}
        <AnimatePresence>
        {showLeaderboardModal && (() => {
          const totalStudents = CLASS_STUDENTS.length;
          const activeSub =
            EXAM_SUBJECTS.find((s) => s.id === activeLeaderboardTab) || EXAM_SUBJECTS[0];

          const getSubjectStats = (sub: SubjectData) => {
            const subEntries = leaderboard.filter((item) => item.subjectId === sub.id);
            const bestByNormalizedName = new Map<string, LeaderboardEntry>();
            for (const entry of subEntries) {
              const key = normalizeVietnameseName(entry.userName);
              const existing = bestByNormalizedName.get(key);
              if (
                !existing ||
                entry.score > existing.score ||
                (entry.score === existing.score &&
                  entry.timeSpentSeconds < existing.timeSpentSeconds)
              ) {
                bestByNormalizedName.set(key, entry);
              }
            }

            const rosterKeys = new Set<string>();
            const completed: { stt: number; name: string; entry: LeaderboardEntry }[] = [];
            const incomplete: { stt: number; name: string }[] = [];

            for (const student of CLASS_STUDENTS) {
              const key = normalizeVietnameseName(student.name);
              rosterKeys.add(key);
              const match = bestByNormalizedName.get(key);
              if (match) {
                completed.push({ stt: student.stt, name: student.name, entry: match });
              } else {
                incomplete.push({ stt: student.stt, name: student.name });
              }
            }

            completed.sort(
              (a, b) =>
                b.entry.score - a.entry.score ||
                a.entry.timeSpentSeconds - b.entry.timeSpentSeconds
            );

            const otherEntries = Array.from(bestByNormalizedName.entries())
              .filter(([key]) => !rosterKeys.has(key))
              .map(([, entry]) => entry)
              .sort((a, b) => b.score - a.score || a.timeSpentSeconds - b.timeSpentSeconds);

            return { completed, incomplete, otherEntries };
          };

          const activeStats = getSubjectStats(activeSub);
          const completedCount = activeStats.completed.length;
          const incompleteCount = activeStats.incomplete.length;
          const completionPct =
            totalStudents > 0 ? Math.round((completedCount / totalStudents) * 100) : 0;

          return (
            <motion.div
              key="leaderboard-modal"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setShowLeaderboardModal(false)}
              className="fixed inset-0 z-50 theme-backdrop backdrop-blur-xs flex items-center justify-center p-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.92, y: 18 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: 14 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
                onClick={(e) => e.stopPropagation()}
                className="pencil-box max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden"
              >
                <div className="shrink-0 p-5 sm:px-6 flex flex-wrap items-center justify-between gap-3 border-b pencil-divider surface-header">
                  <div className="flex items-center gap-3 min-w-0">
                    <BarChart3 className="w-6 h-6 shrink-0" />
                    <h3 className="text-lg sm:text-xl font-bold truncate">
                      Bảng Tiến Độ & Xếp Hạng Lớp {CLASS_NAME}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isAdminViewer && hasLegacyEntries && (
                      <button
                        type="button"
                        disabled={isMigratingLegacy}
                        onClick={handleMigrateLegacy}
                        className="px-3 py-2 rounded-xl pencil-btn pencil-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {isMigratingLegacy ? 'Đang gom dữ liệu...' : 'Gom sang students'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowLeaderboardModal(false)}
                      aria-label="Đóng"
                      className="w-9 h-9 badge-accent font-bold rounded-xl flex items-center justify-center cursor-pointer hover:opacity-85 transition shrink-0"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>
                {isAdminViewer && migrationMessage && (
                  <div className="shrink-0 px-5 sm:px-6 py-2.5 border-b pencil-divider-subtle status-ok text-xs font-semibold">
                    {migrationMessage}
                  </div>
                )}

                {/* 7 Subject Tabs */}
                <div className="shrink-0 px-4 sm:px-6 py-3 border-b pencil-divider-subtle surface-subtle">
                  <div className="flex flex-wrap gap-2">
                    {EXAM_SUBJECTS.map((sub) => {
                      const stats = getSubjectStats(sub);
                      const isActive = sub.id === activeSub.id;
                      const shortName = sub.id === 'gdcd' ? 'GDCD 8' : sub.name;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setActiveLeaderboardTab(sub.id)}
                          className={`flex-1 min-w-[130px] px-3 py-2.5 rounded-xl font-semibold text-sm flex items-center justify-between gap-2 transition cursor-pointer border ${
                            isActive
                              ? 'badge-accent border-transparent'
                              : 'surface-row pencil-text-muted pencil-divider surface-hover'
                          }`}
                        >
                          <span className="truncate">{shortName}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
                              isActive
                                ? 'bg-current/15'
                                : 'track-bg'
                            }`}
                          >
                            {stats.completed.length}/{totalStudents}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-5 sm:p-6 overflow-y-auto flex-1 min-h-0 space-y-6">
                  {isLoadingLeaderboard ? (
                    <p className="text-center py-12 pencil-text-muted font-semibold text-base">
                      Đang tải dữ liệu lớp...
                    </p>
                  ) : leaderboardError ? (
                    <div className="text-center py-10 space-y-4">
                      <p className="font-semibold text-base">{leaderboardError}</p>
                      <button
                        type="button"
                        onClick={loadLeaderboard}
                        className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold cursor-pointer"
                      >
                        Thử lại
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Subject Completion Summary */}
                      <div className="pencil-box-muted p-4 sm:p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h4 className="font-bold text-lg">{activeSub.name}</h4>
                            <p className="text-sm pencil-text-muted">
                              Tổng số: {activeSub.questions.length} câu hỏi
                            </p>
                          </div>
                          <div className="flex items-center gap-2.5 text-sm font-semibold">
                            <span className="px-3 py-1.5 rounded-lg status-ok">
                              Đã xong: {completedCount}/{totalStudents}
                            </span>
                            <span className="px-3 py-1.5 rounded-lg status-err">
                              Chưa xong: {incompleteCount}/{totalStudents}
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-2.5 rounded-full track-bg overflow-hidden">
                          <div
                            className="h-full rounded-full bg-green-500 transition-all duration-300"
                            style={{ width: `${completionPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Completed Students Table */}
                      <div className="space-y-3">
                        <div className="flex items-center gap-2">
                          <Trophy className="w-5 h-5 text-ok" />
                          <h5 className="font-bold text-base">
                            Học sinh đã hoàn thành ({completedCount}/{totalStudents})
                          </h5>
                        </div>

                        {activeStats.completed.length === 0 ? (
                          <div className="pencil-box-muted p-6 text-center text-sm pencil-text-muted italic">
                            Chưa có học sinh nào trong lớp hoàn thành môn {activeSub.name}.
                          </div>
                        ) : (
                          <div className="surface-table">
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm border-collapse">
                                <thead>
                                  <tr className="surface-thead border-b pencil-divider text-left">
                                    <th className="px-3.5 py-2.5 font-semibold w-14 text-center">Hạng</th>
                                    <th className="px-3.5 py-2.5 font-semibold w-14 text-center">STT</th>
                                    <th className="px-3.5 py-2.5 font-semibold">Họ và tên</th>
                                    <th className="px-3.5 py-2.5 font-semibold text-center text-ok">
                                      Đúng
                                    </th>
                                    <th className="px-3.5 py-2.5 font-semibold text-center text-err">
                                      Sai
                                    </th>
                                    <th className="px-3.5 py-2.5 font-semibold text-right">Thời gian</th>
                                    {isAdminViewer && (
                                      <th className="px-3.5 py-2.5 font-semibold text-center whitespace-nowrap">Thao tác</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody>
                                  {activeStats.completed.map((row, idx) => {
                                    const wrongCount = Math.max(
                                      0,
                                      row.entry.total - row.entry.score
                                    );
                                    return (
                                      <tr
                                        key={row.stt}
                                        className={`border-b pencil-divider-subtle last:border-b-0 ${
                                          idx % 2 === 0 ? 'surface-row' : 'surface-row-alt'
                                        }`}
                                      >
                                        <td className="px-3.5 py-2.5 text-center font-bold">
                                          {idx + 1}
                                        </td>
                                        <td className="px-3.5 py-2.5 text-center pencil-text-muted">
                                          {row.stt}
                                        </td>
                                        <td className="px-3.5 py-2.5 font-semibold">{row.name}</td>
                                        <td className="px-3.5 py-2.5 text-center font-semibold text-ok">
                                          {row.entry.score} câu
                                        </td>
                                        <td className="px-3.5 py-2.5 text-center font-semibold text-err">
                                          {wrongCount} câu
                                        </td>
                                        <td className="px-3.5 py-2.5 text-right font-mono pencil-text-muted">
                                          {formatTime(row.entry.timeSpentSeconds)}
                                        </td>
                                        {isAdminViewer && (
                                          <td className="px-3.5 py-2.5 text-center">
                                            <button
                                              type="button"
                                              onClick={() => setSelectedStudentHistoryName(row.name)}
                                              className="p-1.5 rounded-lg pencil-btn pencil-btn-secondary hover:badge-accent cursor-pointer inline-flex items-center justify-center"
                                              title="Xem lịch sử làm bài"
                                            >
                                              <MoreVertical className="w-4 h-4" />
                                            </button>
                                          </td>
                                        )}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Incomplete Students Table */}
                      <div className="space-y-3">
                        <div className="flex items-center gap-2">
                          <Clock className="w-5 h-5 text-err" />
                          <h5 className="font-bold text-base">
                            Học sinh chưa hoàn thành ({incompleteCount}/{totalStudents})
                          </h5>
                        </div>

                        {activeStats.incomplete.length === 0 ? (
                          <div className="pencil-box-muted p-6 text-center text-sm font-semibold text-ok">
                            Cả lớp đã hoàn thành môn {activeSub.name}!
                          </div>
                        ) : (
                          <div className="surface-table">
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm border-collapse">
                                <thead>
                                  <tr className="surface-thead border-b pencil-divider text-left">
                                    <th className="px-3.5 py-2.5 font-semibold w-14 text-center">STT</th>
                                    <th className="px-3.5 py-2.5 font-semibold">Họ và tên</th>
                                    <th className="px-3.5 py-2.5 font-semibold text-center text-ok">
                                      Đúng
                                    </th>
                                    <th className="px-3.5 py-2.5 font-semibold text-center text-err">
                                      Sai
                                    </th>
                                    <th className="px-3.5 py-2.5 font-semibold text-right">Trạng thái</th>
                                    {isAdminViewer && (
                                      <th className="px-3.5 py-2.5 font-semibold text-center whitespace-nowrap">Thao tác</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody>
                                  {activeStats.incomplete.map((student, idx) => (
                                    <tr
                                      key={student.stt}
                                      className={`border-b pencil-divider-subtle last:border-b-0 ${
                                        idx % 2 === 0 ? 'surface-row' : 'surface-row-alt'
                                      }`}
                                    >
                                      <td className="px-3.5 py-2.5 text-center pencil-text-muted">
                                        {student.stt}
                                      </td>
                                      <td className="px-3.5 py-2.5 font-medium">{student.name}</td>
                                      <td className="px-3.5 py-2.5 text-center pencil-text-muted">
                                        0 câu
                                      </td>
                                      <td className="px-3.5 py-2.5 text-center pencil-text-muted">
                                        0 câu
                                      </td>
                                      <td className="px-3.5 py-2.5 text-right text-err font-semibold">
                                        Chưa làm
                                      </td>
                                      {isAdminViewer && (
                                        <td className="px-3.5 py-2.5 text-center">
                                          <button
                                            type="button"
                                            onClick={() => setSelectedStudentHistoryName(student.name)}
                                            className="p-1.5 rounded-lg pencil-btn pencil-btn-secondary hover:badge-accent cursor-pointer inline-flex items-center justify-center"
                                            title="Xem lịch sử làm bài"
                                          >
                                            <MoreVertical className="w-4 h-4" />
                                          </button>
                                        </td>
                                      )}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Other entries outside official class roster */}
                      {activeStats.otherEntries.length > 0 && (
                        <div className="space-y-3 pt-2">
                          <h5 className="font-semibold text-sm pencil-text-muted">
                            Lượt làm khác ngoài danh sách lớp ({activeStats.otherEntries.length})
                          </h5>
                          <div className="surface-table">
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm border-collapse">
                                <thead>
                                  <tr className="surface-thead border-b pencil-divider-subtle text-left">
                                    <th className="px-3.5 py-2 font-semibold">Tên hiển thị</th>
                                    <th className="px-3.5 py-2 font-semibold text-center text-ok">
                                      Đúng
                                    </th>
                                    <th className="px-3.5 py-2 font-semibold text-center text-err">
                                      Sai
                                    </th>
                                    <th className="px-3.5 py-2 font-semibold text-right">Thời gian</th>
                                    {isAdminViewer && (
                                      <th className="px-3.5 py-2 font-semibold text-center whitespace-nowrap">Thao tác</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody>
                                  {activeStats.otherEntries.map((entry, idx) => (
                                    <tr
                                      key={entry.id || idx}
                                      className={`border-b pencil-divider-subtle last:border-b-0 ${
                                        idx % 2 === 0 ? 'surface-row' : 'surface-row-alt'
                                      }`}
                                    >
                                      <td className="px-3.5 py-2 font-medium">{entry.userName}</td>
                                      <td className="px-3.5 py-2 text-center font-semibold text-ok">
                                        {entry.score} câu
                                      </td>
                                      <td className="px-3.5 py-2 text-center font-semibold text-err">
                                        {Math.max(0, entry.total - entry.score)} câu
                                      </td>
                                      <td className="px-3.5 py-2 text-right font-mono pencil-text-muted">
                                        {formatTime(entry.timeSpentSeconds)}
                                      </td>
                                      {isAdminViewer && (
                                        <td className="px-3.5 py-2 text-center">
                                          <button
                                            type="button"
                                            onClick={() => setSelectedStudentHistoryName(entry.userName)}
                                            className="p-1.5 rounded-lg pencil-btn pencil-btn-secondary hover:badge-accent cursor-pointer inline-flex items-center justify-center"
                                            title="Xem lịch sử làm bài"
                                          >
                                            <MoreVertical className="w-4 h-4" />
                                          </button>
                                        </td>
                                      )}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="shrink-0 p-4 px-5 border-t pencil-divider flex items-center justify-between gap-3 surface-subtle">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="px-4 py-2.5 pencil-btn pencil-btn-secondary font-semibold text-sm sm:text-base flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Đăng xuất (Log Out)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLeaderboardModal(false)}
                    className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm sm:text-base cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
        </AnimatePresence>

        {/* Student History Modal */}
        <AnimatePresence>
          {isAdminViewer && selectedStudentHistoryName && (
            <StudentHistoryModal
              key={selectedStudentHistoryName}
              studentName={selectedStudentHistoryName}
              leaderboard={leaderboard}
              onClose={() => setSelectedStudentHistoryName(null)}
            />
          )}
        </AnimatePresence>

        {/* Unified Split-Pane Group & Private Chat Modal */}
        <AnimatePresence>
          {showChatModal && (
            <ChatModal
              key="chat-modal"
              currentUserName={user.name}
              initialTarget={chatTarget}
              groupChannel={groupChannel}
              customGroups={myCustomGroups}
              dmEntries={allDmEntries}
              messagesByChannel={messagesByChannel}
              loadingByChannel={loadingByChannel}
              unreadByChannel={unreadByChannel}
              onMarkChannelRead={markChannelRead}
              onActiveChannelChange={setActiveChatChannelId}
              onDmOpened={recordCreatedDm}
              onCustomGroupCreated={(ch) =>
                setChatChannels((prev) => [ch, ...prev.filter((x) => x.channelId !== ch.channelId)])
              }
              onClose={() => setShowChatModal(false)}
            />
          )}
        </AnimatePresence>

        {/* Knowledge Modal */}
        <AnimatePresence>
        {showKnowledgeModal && selectedSubject && (
          <motion.div
            key="knowledge-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowKnowledgeModal(false)}
            className="fixed inset-0 z-50 theme-backdrop backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 14 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }}
              onClick={(e) => e.stopPropagation()}
              className="pencil-box max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden"
            >
              <div className="shrink-0 p-5 sm:px-6 flex items-center justify-between border-b pencil-divider surface-header">
                <div>
                  <h3 className="text-xl sm:text-2xl font-bold">{selectedSubject.name}</h3>
                  <p className="text-sm pencil-text-muted">Trọng tâm kiến thức cần nhớ</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowKnowledgeModal(false)}
                  className="w-9 h-9 badge-accent font-bold rounded-xl flex items-center justify-center cursor-pointer hover:opacity-85 transition shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 sm:p-6 overflow-y-auto flex-1 min-h-0 space-y-5">
                <div className="pencil-box-muted p-4 text-sm sm:text-base">
                  <span className="font-semibold">Ghi nhớ cốt lõi:</span> Nội dung trọng tâm ngắn gọn để ôn thi học kì 1.
                </div>

                <div className="space-y-4">
                  <h4 className="font-bold text-lg">{selectedSubject.knowledgeSummary.title}</h4>

                  {selectedSubject.knowledgeSummary.sections.map((sec, sIdx) => (
                    <div key={sIdx} className="surface-table p-4 sm:p-5">
                      <h5 className="font-bold text-base mb-2">{sec.heading}</h5>
                      <ul className="space-y-1.5 pl-5 list-disc text-sm sm:text-base pencil-text-muted">
                        {sec.content.map((pt, pIdx) => (
                          <li key={pIdx}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>

              {(() => {
                const isDifficultyLocked = isLockedHardSubject(selectedSubject.id);
                const effectiveDifficultyValue = isDifficultyLocked ? 100 : difficultyValue;
                const diffMeta = getDifficultyMeta(effectiveDifficultyValue);
                const fillGradient =
                  effectiveDifficultyValue <= 50
                    ? `linear-gradient(90deg, #16a34a 0%, ${diffMeta.color} 100%)`
                    : `linear-gradient(90deg, #16a34a 0%, #2563eb 50%, ${diffMeta.color} 100%)`;
                const thumbCenter = `calc(14px + (100% - 28px) * ${effectiveDifficultyValue / 100})`;
                const fillWidth =
                  effectiveDifficultyValue <= 0
                    ? '28px'
                    : `calc(28px + (100% - 28px) * ${effectiveDifficultyValue / 100})`;
                return (
                  <div className="shrink-0 p-4 px-5 border-t pencil-divider surface-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="w-full sm:w-76 space-y-2.5 select-none">
                      <motion.div
                        key={difficultyLockShake}
                        animate={
                          difficultyLockShake > 0 && difficultyLockAlert
                            ? { x: [0, -7, 7, -5, 5, 0] }
                            : { x: 0 }
                        }
                        transition={{ duration: 0.34, ease: 'easeInOut' }}
                        className="relative h-8 flex items-center group"
                      >
                        {/* Clean borderless pill track with inset fill so white thumb never overhangs */}
                        <div className="relative w-full h-5 rounded-full track-bg overflow-hidden">
                          <div
                            className={`difficulty-fill-bar h-full rounded-full ${
                              isDraggingSlider ? 'is-dragging' : ''
                            }`}
                            style={{
                              width: fillWidth,
                              background: fillGradient,
                            }}
                          />
                          {/* Subtle zone marker dots */}
                          <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-3.5 w-1.5 h-1.5 rounded-full bg-white/45" />
                          <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-white/45" />
                          <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-3.5 w-1.5 h-1.5 rounded-full bg-white/45" />

                          {/* Lock icon only inside the slider bar when attempting to lower KHTN */}
                          <AnimatePresence>
                            {isDifficultyLocked && difficultyLockAlert && (
                              <motion.div
                                initial={{ opacity: 0, scale: 0.7 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.7 }}
                                transition={{ duration: 0.16 }}
                                className="pointer-events-none absolute inset-0 flex items-center justify-center text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]"
                                aria-hidden="true"
                              >
                                <Lock className="w-3.5 h-3.5" />
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        {/* Clean borderless solid white thumb aligned inside track caps */}
                        <div
                          className={`difficulty-thumb-orb pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-white shadow-[0_2px_10px_rgba(0,0,0,0.35)] flex items-center justify-center ${
                            isDraggingSlider ? 'is-dragging scale-110' : 'group-hover:scale-105'
                          }`}
                          style={{
                            left: thumbCenter,
                          }}
                        >
                          {isDifficultyLocked && (
                            <Lock
                              className={`w-3.5 h-3.5 transition-colors ${
                                difficultyLockAlert ? 'text-red-600' : 'text-red-500/80'
                              }`}
                            />
                          )}
                        </div>

                        {/* Interactive native range overlay */}
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={effectiveDifficultyValue}
                          onChange={(e) => {
                            const nextVal = Number(e.target.value);
                            if (isDifficultyLocked) {
                              if (nextVal < 100) {
                                triggerDifficultyLock();
                              }
                              return;
                            }
                            setDifficultyValue(nextVal);
                          }}
                          onPointerDown={() => setIsDraggingSlider(true)}
                          onPointerUp={() => setIsDraggingSlider(false)}
                          onPointerCancel={() => setIsDraggingSlider(false)}
                          onBlur={() => setIsDraggingSlider(false)}
                          aria-label="Chọn mức độ khó"
                          className={`absolute inset-0 w-full h-full opacity-0 z-10 ${
                            isDifficultyLocked
                              ? 'cursor-not-allowed'
                              : 'cursor-grab active:cursor-grabbing'
                          }`}
                        />
                      </motion.div>

                      <div className="flex items-center justify-between text-xs sm:text-sm font-semibold gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (isDifficultyLocked) {
                              triggerDifficultyLock();
                              return;
                            }
                            setDifficultyValue(0);
                          }}
                          className={`px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-all duration-150 ${
                            isDifficultyLocked
                              ? 'pencil-text-muted opacity-55 cursor-not-allowed'
                              : diffMeta.level === 'easy'
                                ? theme === 'light'
                                  ? 'bg-green-500/15 text-green-700 cursor-pointer'
                                  : 'bg-green-500/20 text-green-300 cursor-pointer'
                                : 'pencil-text-muted hover:opacity-100 cursor-pointer'
                          }`}
                        >
                          {isDifficultyLocked && difficultyLockAlert ? (
                            <Lock className="w-3.5 h-3.5 text-red-500" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-green-500" />
                          )}
                          <span>Dễ</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isDifficultyLocked) {
                              triggerDifficultyLock();
                              return;
                            }
                            setDifficultyValue(50);
                          }}
                          className={`px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-all duration-150 ${
                            isDifficultyLocked
                              ? 'pencil-text-muted opacity-55 cursor-not-allowed'
                              : diffMeta.level === 'medium'
                                ? theme === 'light'
                                  ? 'bg-blue-500/15 text-blue-700 cursor-pointer'
                                  : 'bg-blue-500/20 text-blue-300 cursor-pointer'
                                : 'pencil-text-muted hover:opacity-100 cursor-pointer'
                          }`}
                        >
                          {isDifficultyLocked && difficultyLockAlert ? (
                            <Lock className="w-3.5 h-3.5 text-red-500" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-blue-500" />
                          )}
                          <span>Trung bình</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDifficultyValue(100)}
                          className={`px-2.5 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all duration-150 ${
                            diffMeta.level === 'hard'
                              ? theme === 'light'
                                ? 'bg-red-500/15 text-red-700'
                                : 'bg-red-500/20 text-red-300'
                              : 'pencil-text-muted hover:opacity-100'
                          }`}
                        >
                          <span className="w-2 h-2 rounded-full bg-red-500" />
                          <span>Khó</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowKnowledgeModal(false)}
                        className="px-5 py-2.5 pencil-btn pencil-btn-secondary font-semibold text-sm sm:text-base cursor-pointer"
                      >
                        Quay lại
                      </button>
                      <button
                        type="button"
                        onClick={handleStartQuiz}
                        className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm sm:text-base flex items-center gap-2 cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Bắt đầu làm bài</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>

        {/* Quiz Testing Interface */}
        {testState === 'testing' && selectedSubject && (
          <motion.div
            key="quiz-testing"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start"
          >
            <div className="lg:col-span-3 space-y-5">
              {/* Top status bar */}
              <div className="pencil-box p-4 px-5 flex items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-semibold pencil-text-muted uppercase tracking-wider">
                    {selectedSubject.name}
                  </span>
                  <h3 className="text-lg sm:text-xl font-bold">
                    Câu hỏi {currentIndex + 1} / {currentQuestions.length}
                  </h3>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5 pencil-box-muted px-3.5 py-2 font-mono font-bold text-base">
                    <Clock className="w-4 h-4 pencil-text-muted" />
                    <span>{formatTime(timeLeft)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExitConfirm(true)}
                    className="px-4 py-2 pencil-btn pencil-btn-secondary font-semibold text-sm cursor-pointer"
                  >
                    Thoát
                  </button>
                </div>
              </div>

              {/* Question Card */}
              <div className="pencil-box p-6 sm:p-7 space-y-6">
                <AnimatePresence mode="wait">
                {(() => {
                  const q = currentQuestions[currentIndex];
                  return (
                    <motion.div
                      key={q.id}
                      initial={{ opacity: 0, x: 12 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -12 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    >
                      <div className="flex items-start gap-3.5 mb-5">
                        <span className="w-9 h-9 font-bold flex items-center justify-center rounded-xl text-base shrink-0 badge-accent">
                          {currentIndex + 1}
                        </span>
                        <h4 className="text-lg sm:text-xl font-semibold leading-snug pt-0.5">
                          {q.question}
                        </h4>
                      </div>

                      {q.context && (
                        <div className="mb-5 p-4 pencil-box-muted text-sm sm:text-base leading-relaxed">
                          {q.context}
                        </div>
                      )}

                      {q.tableData && <QuestionTableView tableData={q.tableData} />}
                      {q.barChartData && <QuestionBarChartView chartData={q.barChartData} />}
                      {q.diagramType === 'liquid-vessels' && <LiquidVesselsDiagram />}

                      {q.type === 'multiple-choice' && q.options && (
                        <div className="space-y-3 pl-0 sm:pl-12">
                          {q.options.map((opt, oIdx) => {
                            const isSelected = userAnswers[q.id] === oIdx;
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                onClick={() => handleAnswerChange(q.id, oIdx)}
                                className={`w-full text-left p-4 pencil-btn flex items-center gap-3.5 cursor-pointer ${
                                  isSelected ? 'pencil-btn-primary font-semibold' : 'pencil-btn-secondary'
                                }`}
                              >
                                <div
                                  className={`w-7 h-7 rounded-full border flex items-center justify-center text-xs font-bold shrink-0 ${
                                    isSelected
                                      ? 'border-current/30 bg-current/15'
                                      : 'pencil-divider'
                                  }`}
                                >
                                  {String.fromCharCode(65 + oIdx)}
                                </div>
                                <span className="flex-1 text-base leading-snug">{opt}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {q.type === 'true-false' && q.subQuestions && (
                        <div className="space-y-3.5 pl-0 sm:pl-12">
                          <p className="text-xs font-semibold pencil-text-muted uppercase tracking-wider">
                            Xác định Đúng (Đ) hoặc Sai (S) cho từng nhận định:
                          </p>
                          {q.subQuestions.map((sq) => {
                            const currentSubAns = userAnswers[q.id]?.[sq.id];
                            return (
                              <div key={sq.id} className="pencil-box-muted p-4 space-y-3">
                                <p className="text-base font-medium leading-snug">{sq.text}</p>
                                <div className="flex gap-3">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const prev = userAnswers[q.id] || {};
                                      handleAnswerChange(q.id, { ...prev, [sq.id]: true });
                                    }}
                                    className={`px-4 py-2 pencil-btn text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                                      currentSubAns === true ? 'pencil-btn-primary' : 'pencil-btn-secondary'
                                    }`}
                                  >
                                    <Check className="w-4 h-4" />
                                    <span>Đúng (Đ)</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const prev = userAnswers[q.id] || {};
                                      handleAnswerChange(q.id, { ...prev, [sq.id]: false });
                                    }}
                                    className={`px-4 py-2 pencil-btn text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                                      currentSubAns === false ? 'pencil-btn-primary' : 'pencil-btn-secondary'
                                    }`}
                                  >
                                    <span>Sai (S)</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </motion.div>
                  );
                })()}
                </AnimatePresence>

                {/* Navigation buttons */}
                <div className="pt-5 border-t pencil-divider-subtle flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                    className="px-5 py-2.5 pencil-btn pencil-btn-secondary font-semibold disabled:opacity-40 disabled:cursor-not-allowed text-sm sm:text-base cursor-pointer"
                  >
                    Câu trước
                  </button>

                  {currentIndex < currentQuestions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentIndex((prev) => Math.min(currentQuestions.length - 1, prev + 1))
                      }
                      className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm sm:text-base flex items-center gap-2 cursor-pointer"
                    >
                      <span>Câu tiếp</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSubmitTest}
                      className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold text-sm sm:text-base flex items-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Nộp bài ngay</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Question Palette */}
            <div className="lg:col-span-1">
              <div className="pencil-box p-4 sm:p-5 space-y-4 lg:sticky lg:top-20">
                <h4 className="font-bold text-base border-b pencil-divider-subtle pb-2.5">
                  Danh sách câu hỏi
                </h4>
                <div className="grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-4 gap-2 max-h-[60vh] overflow-y-auto pr-0.5">
                  {currentQuestions.map((q, idx) => {
                    const isAnswered =
                      userAnswers[q.id] !== undefined &&
                      (q.type === 'multiple-choice' ||
                        (q.type === 'true-false' &&
                          Object.keys(userAnswers[q.id] || {}).length > 0));
                    const isCurrent = currentIndex === idx;

                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setCurrentIndex(idx)}
                        className={`h-10 rounded-xl font-semibold text-sm flex items-center justify-center transition cursor-pointer ${
                          isCurrent
                            ? 'ring-2 ring-current ring-offset-2 ring-offset-transparent badge-accent font-bold'
                            : isAnswered
                              ? 'badge-accent opacity-80 hover:opacity-100'
                              : 'surface-subtle border pencil-divider pencil-text-muted surface-hover'
                        }`}
                        title={`Câu ${idx + 1}`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
                <div className="pt-3 border-t pencil-divider-subtle text-xs pencil-text-muted flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-md border pencil-divider inline-block surface-subtle"></span>
                    <span>Chưa làm</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-md inline-block badge-accent"></span>
                    <span>Đã làm</span>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {/* Exit Confirmation Modal */}
        <AnimatePresence>
        {showExitConfirm && (
          <motion.div
            key="exit-confirm-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowExitConfirm(false)}
            className="fixed inset-0 z-50 theme-backdrop backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 12 }}
              transition={{ type: 'spring', stiffness: 440, damping: 32, mass: 0.8 }}
              onClick={(e) => e.stopPropagation()}
              className="pencil-box max-w-md w-full p-6 sm:p-7 text-center space-y-5"
            >
              <h3 className="text-xl sm:text-2xl font-bold">
                Bạn có chắc chắn muốn thoát không?
              </h3>
              <p className="text-sm sm:text-base pencil-text-muted">
                Bài làm hiện tại sẽ không được lưu.
              </p>
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowExitConfirm(false)}
                  className="px-6 py-2.5 pencil-btn pencil-btn-secondary font-semibold text-base cursor-pointer"
                >
                  Không
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExit}
                  className="px-6 py-2.5 pencil-btn pencil-btn-primary font-semibold text-base cursor-pointer"
                >
                  Có, thoát
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>

        {/* Result Screen */}
        {testState === 'result' && selectedSubject && (
          <motion.div
            key="result-screen"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="max-w-3xl mx-auto space-y-6"
          >
            <div className="pencil-box p-7 sm:p-8 text-center space-y-5">
              <div className="w-20 h-20 rounded-2xl flex items-center justify-center mx-auto badge-accent">
                <Award className="w-10 h-10" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-2xl sm:text-3xl font-bold">Kết Quả Bài Ôn Tập</h2>
                <p className="pencil-text-muted text-base">
                  Chúc mừng {user.name} đã hoàn thành môn{' '}
                  <strong className="opacity-100">{selectedSubject.name}</strong>!
                </p>
              </div>

              {(() => {
                const finalScore = calculateScore(currentQuestions, userAnswers);
                const feedback = getResultFeedback(
                  selectedSubject.id,
                  finalScore,
                  currentQuestions.length
                );
                const toneClass =
                  feedback.tone === 'ok'
                    ? 'status-ok'
                    : feedback.tone === 'err'
                      ? 'status-err'
                      : 'surface-header';
                return (
                  <>
                    <div className="inline-block pencil-box-muted px-8 py-4">
                      <span className="text-xs pencil-text-muted font-semibold uppercase tracking-wider block mb-1">
                        Số câu đúng
                      </span>
                      <span className="text-4xl font-bold">
                        {finalScore} / {currentQuestions.length}
                      </span>
                    </div>

                    <div className={`max-w-md mx-auto px-5 py-3 rounded-xl font-bold text-base sm:text-lg ${toneClass}`}>
                      {feedback.text}
                    </div>
                  </>
                );
              })()}

              {saveStatus === 'saving' && (
                <p className="text-sm pencil-text-muted">Đang lưu điểm lên bảng xếp hạng...</p>
              )}
              {saveStatus === 'saved' && (
                <p className="text-sm font-semibold text-ok">Đã lưu điểm lên bảng xếp hạng.</p>
              )}
              {saveStatus === 'error' && (
                <p className="text-sm text-err">
                  Chưa thể lưu điểm lên bảng xếp hạng. Vui lòng thử lại sau.
                </p>
              )}

              <div className="pt-2 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setTestState('idle')}
                  className="px-7 py-3 pencil-btn pencil-btn-primary font-semibold text-base cursor-pointer"
                >
                  Về trang chủ
                </button>
                <button
                  type="button"
                  onClick={handleStartQuiz}
                  className="px-7 py-3 pencil-btn pencil-btn-secondary font-semibold text-base cursor-pointer"
                >
                  Làm lại
                </button>
              </div>
            </div>

            {/* Review answers detail */}
            <div className="pencil-box p-6 sm:p-7 space-y-5">
              <h3 className="font-bold text-xl border-b pencil-divider-subtle pb-3">
                Chi tiết đáp án & giải thích
              </h3>

              <div className="space-y-4">
                {currentQuestions.map((q, qIdx) => {
                  let isCorrect = false;
                  if (q.type === 'multiple-choice') {
                    isCorrect = userAnswers[q.id] === q.correctAnswer;
                  } else if (q.type === 'true-false' && q.subQuestions) {
                    const subAns = userAnswers[q.id] || {};
                    isCorrect = q.subQuestions.every((sq) => subAns[sq.id] === sq.correct);
                  }

                  return (
                    <div key={q.id} className="pencil-box-muted p-4 sm:p-5 space-y-3">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <span className="w-8 h-8 font-bold flex items-center justify-center rounded-lg text-sm shrink-0 badge-accent">
                            {qIdx + 1}
                          </span>
                          <h4 className="font-semibold text-base leading-snug pt-0.5">{q.question}</h4>
                        </div>
                        <div className="shrink-0">
                          {isCorrect ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold status-ok">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Đúng
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold status-err">
                              Chưa đúng
                            </span>
                          )}
                        </div>
                      </div>

                      {q.context && (
                        <div className="pl-11 text-sm pencil-text-muted italic">{q.context}</div>
                      )}
                      {q.tableData && (
                        <div className="pl-0 sm:pl-11">
                          <QuestionTableView tableData={q.tableData} />
                        </div>
                      )}
                      {q.barChartData && (
                        <div className="pl-0 sm:pl-11">
                          <QuestionBarChartView chartData={q.barChartData} />
                        </div>
                      )}
                      {q.diagramType === 'liquid-vessels' && (
                        <div className="pl-0 sm:pl-11">
                          <LiquidVesselsDiagram />
                        </div>
                      )}

                      {q.type === 'multiple-choice' && q.options && (
                        <div className="pl-11 space-y-1.5 text-sm sm:text-base">
                          {q.options.map((opt, oIdx) => {
                            const isUserPick = userAnswers[q.id] === oIdx;
                            const isRightPick = q.correctAnswer === oIdx;
                            let style = 'pencil-text-muted';
                            if (isRightPick) style = 'font-semibold text-ok';
                            else if (isUserPick) style = 'italic text-err';

                            return (
                              <div key={oIdx} className={`flex items-center gap-2 ${style}`}>
                                <span>{String.fromCharCode(65 + oIdx)}.</span>
                                <span>{opt}</span>
                                {isRightPick && (
                                  <span className="text-xs font-semibold">(Đáp án đúng)</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {q.type === 'true-false' && q.subQuestions && (
                        <div className="pl-11 space-y-2">
                          {q.subQuestions.map((sq) => {
                            const userSub = userAnswers[q.id]?.[sq.id];
                            return (
                              <div key={sq.id} className="text-sm sm:text-base surface-table p-3 space-y-1">
                                <p className="font-semibold">{sq.text}</p>
                                <p className="pencil-text-muted">
                                  Bạn chọn:{' '}
                                  <strong>
                                    {userSub === undefined
                                      ? 'Chưa chọn'
                                      : userSub
                                        ? 'Đúng'
                                        : 'Sai'}
                                  </strong>{' '}
                                  | Đáp án chuẩn: <strong className="text-ok">{sq.correct ? 'Đúng' : 'Sai'}</strong>
                                </p>
                                <p className="text-xs sm:text-sm pencil-text-muted italic mt-1">
                                  {sq.explanation}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="pl-11 pt-2 border-t pencil-divider-subtle text-sm pencil-text-muted">
                        <strong className="opacity-100">Giải thích:</strong> {q.explanation}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <QuizApp />
      </ErrorBoundary>
    </MotionConfig>
  );
}
