import { useEffect, useRef, useState } from 'react';
import type { LevelSummary, Progress, Roadmap as RoadmapData } from '../../../shared/protocol.ts';
import { allLevels, levelScore, stars, totals } from '../../../shared/score.ts';

export function Stars({ score }: { score: number }) {
  const n = stars(score);
  return <span className="stars" aria-label={`${n} of 3 stars`}>{'★'.repeat(n)}<i>{'★'.repeat(3 - n)}</i></span>;
}

/** Every stage and level in order, with scores. Nothing is locked; the first unfinished level is suggested. */
export function Roadmap({ roadmap, progress, current, mode, onPlay, onClose }: {
  roadmap: RoadmapData;
  progress: Progress;
  current: string | undefined;
  mode: 'sim' | 'docker' | null;
  onPlay: (id: string, retry: boolean) => void;
  onClose: () => void;
}) {
  const levels = allLevels(roadmap);
  const sum = totals(roadmap, progress);
  const next = levels.find((l) => !progress.levels[l.id]?.finishedAt)?.id;

  // With many levels, start where the player is.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.querySelector('.here, .next')?.scrollIntoView({ block: 'center' }); }, []);

  // Every word must appear somewhere in the title, the topic or the skills.
  const [search, setSearch] = useState('');
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (l: LevelSummary) => { const text = `${l.title} ${l.topic} ${l.proves} ${l.skills.join(' ')}`.toLowerCase(); return words.every((w) => text.includes(w)); };
  const found = levels.filter(fits).length;

  const card = (l: LevelSummary) => {
    const p = progress.levels[l.id];
    const done = p?.done.length ?? 0;
    const finished = !!p?.finishedAt;
    const here = l.id === current;
    return (
      <article key={l.id} className={`road-level ${finished ? 'done' : ''} ${here ? 'here' : ''} ${l.id === next ? 'next' : ''}`}>
        <div className="road-top">
          <span className="road-no">{finished ? '✓' : levels.indexOf(l) + 1}</span>
          {here ? <span className="road-tag">Playing now</span> : l.id === next ? <span className="road-tag">Up next</span> : null}
          <span className="road-score">
            {finished && <Stars score={p.best} />} {p?.best ? <b>{p.best}</b> : <span className="muted">–</span>}
          </span>
        </div>
        <h3>{l.title}</h3>
        <p className="muted">{l.topic}</p>
        <div className="road-bar" title={`This attempt: ${done} of ${l.tasks} tasks, ${levelScore(l.tasks, p)} points`}>
          <span style={{ width: `${(100 * done) / l.tasks}%` }} />
        </div>
        <div className="road-actions">
          <span className="muted">{done}/{l.tasks} tasks</span>
          {done > 0 && <button className="chip" onClick={() => onPlay(l.id, true)} title="Starts at 0 points with fresh machines. Your best score stays.">New attempt</button>}
          {!(finished && done === l.tasks) && (
            <button className="chip main" onClick={() => onPlay(l.id, false)} title={here ? 'Fresh machines for this level. Finished tasks stay finished.' : undefined}>{here ? 'Reset' : done ? 'Continue' : 'Play'}</button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="page" role="dialog" aria-label="Roadmap">
      <div className="page-bar">
        <b>ROADMAP</b>
        <span className="muted">{sum.finished} of {sum.levels} levels · {sum.points} of {sum.max} points</span>
        <input className="road-search" type="search" value={search} placeholder="Find a level, e.g. dns or certificate" aria-label="Find a level"
          onChange={(e) => { setSearch(e.target.value); body.current?.scrollTo({ top: 0 }); }} />
        <button className="top-btn" onClick={onClose}>BACK TO THE GAME</button>
      </div>
      <div className="page-body road" ref={body}>
        {!words.length && (
          <nav className="road-jump" aria-label="Stages">
            {roadmap.stages.map((s, i) => (
              <button key={s.id} className="chip" onClick={() => document.getElementById(`stage-${s.id}`)?.scrollIntoView({ behavior: 'smooth' })}>{i + 1}. {s.title}</button>
            ))}
          </nav>
        )}
        {words.length > 0 && <p className="muted road-foot" role="status">{found ? `${found} level${found === 1 ? '' : 's'} found` : `No level matches “${search.trim()}”. Try a shorter word.`}</p>}
        {roadmap.stages.map((s, i) => {
          const shown = s.levels.filter(fits);
          if (!shown.length) return null;
          const finished = s.levels.filter((l) => progress.levels[l.id]?.finishedAt).length;
          const complete = finished === s.levels.length;
          return (
            <section key={s.id} id={`stage-${s.id}`} className={`road-stage ${complete ? 'done' : ''}`}>
              <div className="road-pin">{complete ? '✓' : i + 1}</div>
              <header>
                <h2>{s.title}</h2>
                <p className="muted">{s.about}</p>
                <p className="muted">{finished} of {s.levels.length} finished</p>
              </header>
              <div className="road-levels">{shown.map(card)}</div>
            </section>
          );
        })}
        <p className="muted road-foot">
          Every level is worth 100 points, shared by its tasks. A task counts 60% once you've looked at its command. Your best attempt is kept.
          {' '}The order is a suggestion: you can play any level now.{mode === 'docker' ? ' Changing levels creates fresh machines, which takes a few seconds.' : ''}
        </p>
      </div>
    </div>
  );
}
