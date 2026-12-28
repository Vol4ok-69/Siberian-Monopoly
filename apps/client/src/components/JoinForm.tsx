import { useState, type FormEvent } from 'react';
import './style/JoinForm.css';

interface JoinFormProps {
  onJoin: (name: string, roomId: string) => void;
}

export default function JoinForm({ onJoin }: JoinFormProps) {
  const [name, setName] = useState('');
  const [roomId, setRoomId] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get('room') ?? '';
    return raw.replace(/[^a-zA-Z0-9-]/g, '').trim().slice(0, 20).toUpperCase();
  });

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const room = roomId.trim().toUpperCase() || 'LOBBY';
    onJoin(trimmedName, room);
  };

  return (
    <section className="join">
      <form className="join__card" onSubmit={handleSubmit}>
        <h1 className="join__title">Monopoly</h1>
        <p className="join__subtitle">Войдите в комнату, чтобы начать игру. Поделитесь кодом комнаты с друзьями, чтобы играть вместе.</p>

        <label className="join__label" htmlFor="join-name">Ваше имя</label>
        <input
          id="join-name"
          className="join__input"
          type="text"
          value={name}
          maxLength={20}
          placeholder="например, Тимоха"
          onChange={e => setName(e.target.value)}
          autoFocus
        />

        <label className="join__label" htmlFor="join-room">Код комнаты</label>
        <input
          id="join-room"
          className="join__input"
          type="text"
          value={roomId}
          maxLength={20}
          placeholder="например, 1234 (пусто - вход в LOBBY)"
          onChange={e => setRoomId(e.target.value)}
        />

        <button className="join__button" type="submit" disabled={!name.trim()}>
          Войти в игру
        </button>
      </form>
    </section>
  );
}
