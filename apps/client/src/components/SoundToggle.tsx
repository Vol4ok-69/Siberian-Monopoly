import { useEffect, useState } from 'react';
import { isSoundMuted, subscribeSoundMuted, toggleSoundMuted } from '../sound';

interface SoundToggleProps {
  className?: string;
}

export default function SoundToggle({ className }: SoundToggleProps) {
  const [muted, setMuted] = useState(() => isSoundMuted());

  useEffect(() => subscribeSoundMuted(setMuted), []);

  return (
    <button
      type="button"
      className={className ?? 'sound-toggle-btn'}
      onClick={toggleSoundMuted}
      aria-label={muted ? 'Включить звук' : 'Выключить звук'}
      aria-pressed={muted}
      title={muted ? 'Звук выключен (нажмите, чтобы включить)' : 'Звук включён (нажмите, чтобы выключить)'}
    >
      {muted ? '🔇' : '🔊'}
    </button>
  );
}
