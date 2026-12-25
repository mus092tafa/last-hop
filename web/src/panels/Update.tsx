import type { UpdateInfo } from '../../../shared/protocol.ts';
import { Inline } from './Tutor.tsx';

/** "There's a new version": what's in it, and the button that downloads it. */
export function Update({ update, connected, onInstall, onClose }: {
  update: UpdateInfo;
  connected: boolean;
  onInstall: () => void;
  onClose: () => void;
}) {
  if (update.state === 'installing')
    return (
      <div className="modal-back">
        <div className="panel update" role="status">
          <b>Updating the game…</b>
          <p>{connected ? 'Downloading the new version.' : 'Installing it and starting again. This page comes back by itself.'}</p>
          <p className="muted">Usually this takes less than a minute, and a few minutes if the machines changed. If nothing happens, look at the terminal where you started the game.</p>
        </div>
      </div>
    );
  const { count = 0, changes = [] } = update;
  return (
    <div className="modal-back" onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="panel update" role="dialog" aria-label="Update">
        <b>A new version of Last Hop is ready</b>
        {update.state === 'error' && <pre>The update didn't work, and your game is unchanged.{'\n'}{update.text}</pre>}
        <p className="muted">What's new:</p>
        <ul>
          {changes.map((c, i) => <li key={i}>{c}</li>)}
          {count > changes.length && <li className="muted">and {count - changes.length} more</li>}
        </ul>
        {update.blocked
          ? <p><Inline text={update.blocked} /></p>
          : <p className="muted">Your scores are kept. The game restarts, and the level you're playing gets fresh machines.</p>}
        <div className="update-actions">
          {!update.blocked && <button className="top-btn on" autoFocus onClick={onInstall}>{update.state === 'error' ? 'TRY AGAIN' : 'UPDATE NOW'}</button>}
          <button className="top-btn" autoFocus={!!update.blocked} onClick={onClose}>{update.blocked ? 'CLOSE' : 'LATER'}</button>
        </div>
      </div>
    </div>
  );
}
