import {
  useContext, useRef, useEffect, useState, useMemo, type FormEvent,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { ChatMessage } from '@monopoly/shared';
import './style/Log.css';
import stateContext from '../internal';

export default function Log() {
  const { state, socketFunctions, socket, playerId } = useContext(stateContext);
  const reduced = useReducedMotion() ?? false;
  const [tab, setTab] = useState<'log' | 'chat'>('log');
  const [unreadChat, setUnreadChat] = useState(0);
  const [whispers, setWhispers] = useState<ChatMessage[]>([]);
  const [chatText, setChatText] = useState('');
  const [recipientId, setRecipientId] = useState<string>('all');
  const scrollRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onChatMessage = (msg: ChatMessage) => {
      if (msg.isWhisper) {
        setWhispers((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      setTab((currentTab) => {
        if (currentTab === 'log') {
          setUnreadChat((c) => c + 1);
        }
        return currentTab;
      });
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

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [state.boardState.logs, mergedChat, tab]);

  const otherPlayers = Object.entries(state.players).filter(([id]) => id !== playerId);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed) return;
    if (recipientId !== 'all' && state.players[recipientId]) {
      socketFunctions.sendWhisper({ recipientId, message: trimmed });
    } else {
      socketFunctions.sendChat(trimmed);
    }
    setChatText('');
  };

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

      <section ref={scrollRef} className="center__log">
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
          mergedChat.map((m) => (
            <motion.p
              key={m.id}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className={m.isWhisper ? 'center__chat--whisper' : undefined}
            >
              {m.isWhisper ? <strong className="center__chat--whisper-badge">[ЛС]</strong> : null}
              <span className="center__chat--sender" style={{ color: m.senderColor }}>{m.senderName}</span>
              {m.isWhisper && m.recipientName ? (
                <span className="center__chat--whisper-recipient">{` → ${m.recipientName}`}</span>
              ) : null}
              {': '}
              <span>{m.text}</span>
            </motion.p>
          ))
        )}
      </section>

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
            className="center__chat--input"
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            type="text"
            name="chat"
            id="chat"
            autoComplete="off"
            maxLength={300}
            placeholder={recipientId === 'all' ? 'Сообщение всем...' : 'Личное сообщение...'}
          />
          <button className="center__chat--button" type="submit">Отправить</button>
        </form>
      </section>
    </section>
  );
}
