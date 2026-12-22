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
      <div style={{ display: 'flex', gap: '4px', padding: '4px 6px 0 6px' }}>
        <button
          type="button"
          onClick={() => setTab('log')}
          style={{
            flex: 1,
            padding: '4px 6px',
            borderRadius: '4px 4px 0 0',
            border: '1px solid #ccc',
            background: tab === 'log' ? '#fff' : '#e9e9e9',
            fontWeight: tab === 'log' ? 'bold' : 'normal',
            cursor: 'pointer',
          }}
        >
          Журнал
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('chat');
            setUnreadChat(0);
          }}
          style={{
            flex: 1,
            padding: '4px 6px',
            borderRadius: '4px 4px 0 0',
            border: '1px solid #ccc',
            background: tab === 'chat' ? '#fff' : '#e9e9e9',
            fontWeight: tab === 'chat' ? 'bold' : 'normal',
            cursor: 'pointer',
          }}
        >
          {unreadChat > 0 ? `Чат (${unreadChat})` : 'Чат'}
        </button>
      </div>

      <section ref={scrollRef} className="center__log">
        {!state.loaded ? (
          <p>Loading...</p>
        ) : tab === 'log' ? (
          state.boardState.logs.map((e, i) => (
            <motion.p
              key={i}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              dangerouslySetInnerHTML={{ __html: e }}
            />
          ))
        ) : mergedChat.length === 0 ? (
          <p style={{ color: '#888', fontStyle: 'italic' }}>Сообщений пока нет</p>
        ) : (
          mergedChat.map((m) => (
            <motion.p
              key={m.id}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              style={m.isWhisper ? { background: '#f3e5f5', padding: '2px 5px', borderRadius: '4px' } : undefined}
            >
              {m.isWhisper ? <strong style={{ color: '#6a1b9a', marginRight: '4px' }}>[ЛС]</strong> : null}
              <span style={{ color: m.senderColor, fontWeight: 'bold' }}>{m.senderName}</span>
              {m.isWhisper && m.recipientName ? <span style={{ color: '#6a1b9a' }}>{` → ${m.recipientName}`}</span> : null}
              {': '}
              <span dangerouslySetInnerHTML={{ __html: m.text }} />
            </motion.p>
          ))
        )}
      </section>

      <section className="center__chat">
        <form className="center__chat--form" onSubmit={handleSubmit} style={{ gap: '4px' }}>
          <select
            value={recipientId}
            onChange={(e) => setRecipientId(e.target.value)}
            aria-label="Получатель сообщения"
            style={{ maxWidth: '90px', fontSize: '12px' }}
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
          <button className="center__chat--button" type="submit">Send</button>
        </form>
      </section>
    </section>
  );
}
