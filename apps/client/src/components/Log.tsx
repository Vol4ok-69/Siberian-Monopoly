import {
  useContext, useRef, useEffect, useState, useMemo, useCallback, type FormEvent,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { ChatMessage } from '@monopoly/shared';
import './style/Log.css';
import stateContext from '../internal';

const MAX_STORED_WHISPERS = 50;
const NEAR_BOTTOM_THRESHOLD_PX = 48;

const getWhisperStorageKey = (roomId?: string): string =>
  `monopoly_whispers_${roomId ?? 'LOBBY'}`;

const isValidWhisperMessage = (item: unknown): item is ChatMessage => {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return (
    typeof candidate.id === 'string'
    && typeof candidate.text === 'string'
    && candidate.isWhisper === true
    && typeof candidate.senderName === 'string'
    && typeof candidate.senderId === 'string'
    && typeof candidate.senderColor === 'string'
    && typeof candidate.timestamp === 'string'
  );
};

const loadStoredWhispers = (roomId?: string): ChatMessage[] => {
  try {
    const raw = sessionStorage.getItem(getWhisperStorageKey(roomId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const dedup = new Map<string, ChatMessage>();
    for (const entry of parsed) {
      if (isValidWhisperMessage(entry)) {
        dedup.set(entry.id, entry);
      }
    }
    return Array.from(dedup.values()).slice(-MAX_STORED_WHISPERS);
  } catch {
    return [];
  }
};

const saveStoredWhispers = (roomId: string | undefined, items: ChatMessage[]): void => {
  try {
    sessionStorage.setItem(
      getWhisperStorageKey(roomId),
      JSON.stringify(items.slice(-MAX_STORED_WHISPERS)),
    );
  } catch {
    // Ignore storage quota or private-mode errors.
  }
};

const formatChatTime = (timestamp?: string): string => {
  if (!timestamp || typeof timestamp !== 'string') return '';
  if (/^\d{2}:\d{2}/.test(timestamp)) {
    return timestamp.slice(0, 5);
  }
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
};

export default function Log() {
  const { state, socketFunctions, socket, playerId } = useContext(stateContext);
  const reduced = useReducedMotion() ?? false;
  const roomId = state.boardState.roomId;
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const [unreadChat, setUnreadChat] = useState(0);
  const [whispers, setWhispers] = useState<ChatMessage[]>(() => loadStoredWhispers(roomId));
  const [chatText, setChatText] = useState('');
  const [recipientId, setRecipientId] = useState<string>('all');
  const [hasNewBelow, setHasNewBelow] = useState(false);

  const scrollRef = useRef<HTMLElement>(null);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(true);
  const playerIdRef = useRef(playerId);
  const roomIdRef = useRef(roomId);
  const loadedRoomRef = useRef<string | undefined>(roomId);

  useEffect(() => {
    playerIdRef.current = playerId;
  }, [playerId]);

  useEffect(() => {
    roomIdRef.current = roomId;
    if (loadedRoomRef.current !== roomId) {
      loadedRoomRef.current = roomId;
      setWhispers(loadStoredWhispers(roomId));
    }
  }, [roomId]);

  useEffect(() => {
    if (state.loaded && recipientId !== 'all' && !state.players[recipientId]) {
      setRecipientId('all');
    }
  }, [state.loaded, state.players, recipientId]);

  useEffect(() => {
    const onChatMessage = (msg: ChatMessage) => {
      if (msg.isWhisper) {
        setWhispers((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          const next = [...prev, msg].slice(-MAX_STORED_WHISPERS);
          saveStoredWhispers(roomIdRef.current, next);
          return next;
        });
      }
      const isOwn = typeof playerIdRef.current === 'string' && msg.senderId === playerIdRef.current;
      if (!isOwn) {
        setTab((currentTab) => {
          if (currentTab === 'log') {
            setUnreadChat((c) => c + 1);
          }
          return currentTab;
        });
      }
    };
    socket.on('chat message', onChatMessage);
    return () => {
      socket.off('chat message', onChatMessage);
    };
  }, [socket]);

  const mergedChat = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of state.boardState.chatMessages ?? []) map.set(m.id, m);
    for (const m of whispers) map.set(m.id, m);
    return Array.from(map.values());
  }, [state.boardState.chatMessages, whispers]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setHasNewBelow(false);
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance <= NEAR_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setHasNewBelow(false);
    }
  };

  useEffect(() => {
    forceScrollRef.current = true;
  }, [tab]);

  useEffect(() => {
    if (forceScrollRef.current || isNearBottomRef.current) {
      forceScrollRef.current = false;
      scrollToBottom();
    } else {
      setHasNewBelow(true);
    }
  }, [state.boardState.logs, mergedChat, tab, scrollToBottom]);

  const otherPlayers = Object.entries(state.players).filter(([id]) => id !== playerId);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed) return;
    forceScrollRef.current = true;
    if (recipientId !== 'all' && state.players[recipientId]) {
      socketFunctions.sendWhisper({ recipientId, message: trimmed });
    } else {
      socketFunctions.sendChat(trimmed);
    }
    setChatText('');
  };

  const isWhisperMode = recipientId !== 'all';

  return (
    <section className="center__room">
      <div className="center__tabs">
        <button
          type="button"
          onClick={() => setTab('log')}
          className={`center__tab${tab === 'log' ? ' center__tab--active' : ''}`}
        >
          Журнал
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('chat');
            setUnreadChat(0);
          }}
          className={`center__tab${tab === 'chat' ? ' center__tab--active' : ''}`}
        >
          {unreadChat > 0 ? `Чат (${unreadChat})` : 'Чат'}
        </button>
      </div>

      <div className="center__log-wrap">
        <section ref={scrollRef} className="center__log" onScroll={handleScroll}>
          {!state.loaded ? (
            <p>Загрузка...</p>
          ) : tab === 'log' ? (
            state.boardState.logs.map((e, i) => {
              const isHighlight = e.includes('обанкротился') || e.includes('объявил банкротство') || e.includes('победил в игре');
              return (
                <motion.p
                  key={i}
                  initial={reduced ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, ease: 'easeOut' }}
                  className={isHighlight ? 'bankrupt-message' : undefined}
                >
                  {e}
                </motion.p>
              );
            })
          ) : mergedChat.length === 0 ? (
            <p className="center__chat--empty">Сообщений пока нет</p>
          ) : (
            mergedChat.map((m) => {
              const timeLabel = formatChatTime(m.timestamp);
              return (
                <motion.p
                  key={m.id}
                  initial={reduced ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className={m.isWhisper ? 'center__chat--whisper' : undefined}
                >
                  {timeLabel ? <span className="center__chat--time">{timeLabel}</span> : null}
                  {m.isWhisper ? <strong className="center__chat--whisper-badge">[ЛС]</strong> : null}
                  <span className="center__chat--sender" style={{ color: m.senderColor }}>{m.senderName}</span>
                  {m.isWhisper && m.recipientName ? (
                    <span className="center__chat--whisper-recipient">{` → ${m.recipientName}`}</span>
                  ) : null}
                  {': '}
                  <span>{m.text}</span>
                </motion.p>
              );
            })
          )}
        </section>

        {hasNewBelow ? (
          <button
            type="button"
            className="center__new-messages-btn"
            onClick={scrollToBottom}
          >
            ↓ Новые сообщения
          </button>
        ) : null}
      </div>

      <section className="center__chat">
        <form className="center__chat--form center__chat--form-spaced" onSubmit={handleSubmit}>
          <select
            value={recipientId}
            onChange={(e) => setRecipientId(e.target.value)}
            aria-label="Получатель сообщения"
            className="center__chat--recipient"
          >
            <option value="all">Всем</option>
            {otherPlayers.map(([id, p]) => (
              <option key={id} value={id}>{p.name}</option>
            ))}
          </select>
          <input
            className={`center__chat--input${isWhisperMode ? ' center__chat--input-whisper' : ''}`}
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            type="text"
            name="chat"
            id="chat"
            autoComplete="off"
            maxLength={300}
            placeholder={isWhisperMode ? 'Личное сообщение...' : 'Сообщение всем...'}
          />
          <button className="center__chat--button" type="submit">Отправить</button>
        </form>
      </section>
    </section>
  );
}
