import type { LevelSummary } from '../../../shared/protocol.ts';

/** The level menu. Every level is open; finished ones show a check mark. */
export function Levels({ levels, current, doneOf, mode, onPlay, onClose }: {
  levels: LevelSummary[];
  current: string | undefined;
  doneOf: (id: string) => number;
  mode: 'sim' | 'docker' | null;
  onPlay: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="panel levels" role="dialog" aria-label="Levels" onClick={(e) => e.stopPropagation()}>
        <div className="panel-title">LEVELS <button className="x" onClick={onClose} aria-label="Close">×</button></div>
        <div className="levels-list">
          {levels.map((l, i) => {
            const done = Math.min(doneOf(l.id), l.tasks);
            const here = l.id === current;
            return (
              <div key={l.id} className={`level-row ${here ? 'on' : ''}`}>
                <span className={`task-step ${done === l.tasks ? 'done' : ''}`}>{done === l.tasks ? '✓' : i + 1}</span>
                <div className="level-text">
                  <b>{l.title}</b>
                  <span className="muted">{l.topic}</span>
                </div>
                <span className="muted small">{done}/{l.tasks}</span>
                <button className="chip" onClick={() => onPlay(l.id)}>{here ? 'Restart' : 'Play'}</button>
              </div>
            );
          })}
        </div>
        <div className="levels-foot muted small">
          Play in any order. {mode === 'docker' ? 'Changing or restarting a level creates fresh machines, which takes a few seconds.' : 'Restarting a level resets its machines.'} Finished tasks are kept.
        </div>
      </div>
    </div>
  );
}
