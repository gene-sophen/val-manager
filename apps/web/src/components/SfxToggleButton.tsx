import { useEffect, useState } from 'react';
import { sfx } from '../audio/sfx';

export function SfxToggleButton({ compact = false }: { compact?: boolean }) {
  const [muted, setMuted] = useState<boolean>(() => sfx.isMuted());

  useEffect(() => {
    return sfx.subscribe(setMuted);
  }, []);

  return (
    <button
      type="button"
      className={`sfx-toggle-btn ${muted ? 'muted' : ''}`}
      onClick={() => sfx.toggleMute()}
      aria-pressed={!muted}
      aria-label={muted ? '开启局内音效' : '关闭局内音效'}
      title={muted ? '音效已静音，点击开启' : '音效已开启，点击静音'}
    >
      <span aria-hidden="true">{muted ? '🔇' : '🔊'}</span>
      {!compact && <span className="sfx-toggle-label">{muted ? '静音' : '音效'}</span>}
    </button>
  );
}
