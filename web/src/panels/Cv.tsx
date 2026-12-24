import { useState } from 'react';
import type { Profile, Progress, Roadmap } from '../../../shared/protocol.ts';
import { allLevels, skillResults, totals } from '../../../shared/score.ts';

const FIELDS: { key: keyof Profile; label: string; hint: string; max: number }[] = [
  { key: 'name', label: 'Name', hint: 'Your name', max: 80 },
  { key: 'headline', label: 'Headline', hint: 'e.g. Junior network administrator', max: 120 },
  { key: 'contact', label: 'Contact', hint: 'Email, phone or website', max: 200 },
  { key: 'about', label: 'About you', hint: 'Two or three sentences', max: 1000 },
];

/** How many results of one stage are written out. */
const PER_AREA = 3;

/** A CV made from the player's results: skills with a rating, what they have shown, and the tools they used. */
export function Cv({ roadmap, progress, onSave, onRoadmap, onClose }: {
  roadmap: Roadmap;
  progress: Progress;
  onSave: (p: Profile) => void;
  onRoadmap: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Profile | null>(null);
  const me = progress.profile;
  const sum = totals(roadmap, progress);
  const skills = skillResults(roadmap, progress);
  const shown = skills.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  const missing = skills.filter((s) => !s.score);
  const finished = allLevels(roadmap).filter((l) => progress.levels[l.id]?.finishedAt);
  /** With many levels, a CV shows the best few of each area. */
  const areas = roadmap.stages
    .map((s) => ({ ...s, finished: s.levels.filter((l) => progress.levels[l.id]?.finishedAt).sort((a, b) => progress.levels[b.id].best - progress.levels[a.id].best) }))
    .filter((s) => s.finished.length);
  const tools = [...new Set(finished.flatMap((l) => l.tools))].sort();
  const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

  return (
    <div className="page" role="dialog" aria-label="CV">
      <div className="page-bar">
        <b>CV</b>
        <span className="muted">Updates by itself as you play</span>
        <button className="top-btn" onClick={() => setDraft(draft ? null : { ...me })}>{draft ? 'CANCEL' : 'EDIT DETAILS'}</button>
        <button className="top-btn" onClick={() => window.print()} disabled={!!draft}>PRINT / SAVE AS PDF</button>
        <button className="top-btn" onClick={onClose}>BACK TO THE GAME</button>
      </div>
      <div className="page-body">
        {draft && (
          <form
            className="panel cv-form"
            onSubmit={(e) => {
              e.preventDefault();
              onSave(draft);
              setDraft(null);
            }}
          >
            {FIELDS.map((f) => {
              const props = { value: draft[f.key], maxLength: f.max, placeholder: f.hint, onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [f.key]: e.target.value }) };
              return (
                <label key={f.key}>
                  <span>{f.label}</span>
                  {f.key === 'about' ? <textarea rows={3} {...props} /> : <input {...props} autoFocus={f.key === 'name'} />}
                </label>
              );
            })}
            <div><button className="btn">Save</button> <span className="muted small">Saved on this computer only.</span></div>
          </form>
        )}

        <article className="cv">
          <header>
            <h1>{me.name || <button className="cv-blank" onClick={() => setDraft({ ...me })}>Add your name</button>}</h1>
            {me.headline && <p className="cv-headline">{me.headline}</p>}
            {me.contact && <p className="cv-contact">{me.contact}</p>}
          </header>
          {me.about && <p>{me.about}</p>}

          <h2>Networking skills</h2>
          {shown.length ? (
            <ul className="cv-skills">
              {shown.map((s) => (
                <li key={s.id}>
                  <div><b>{s.name}</b><span>{s.about}</span></div>
                  <div className="cv-meter" aria-hidden="true"><span style={{ width: `${s.score}%` }} /></div>
                  <div className="cv-rating"><b>{s.rating}</b><span>{s.score}/100 · {s.finished} of {s.total} {s.total === 1 ? 'level' : 'levels'}</span></div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cv-empty">No skills yet. Finish your first task and it shows up here.</p>
          )}

          {finished.length > 0 && (
            <>
              <h2>Practical experience</h2>
              {areas.map((s) => (
                <section key={s.id} className="cv-area">
                  <h3>{s.title} <span className="cv-meta">{s.finished.length} of {s.levels.length} levels</span></h3>
                  <ul className="cv-proof">
                    {s.finished.slice(0, PER_AREA).map((l) => (
                      <li key={l.id}>
                        <span>{l.proves}.</span>
                        <span className="cv-meta">{l.title} · {progress.levels[l.id].best}/100 · {date(progress.levels[l.id].finishedAt!)}</span>
                      </li>
                    ))}
                    {s.finished.length > PER_AREA && <li className="cv-meta">and {s.finished.length - PER_AREA} more: {s.finished.slice(PER_AREA).map((l) => l.title).join(', ')}</li>}
                  </ul>
                </section>
              ))}
              <h2>Command-line tools</h2>
              <p className="cv-tools">{tools.map((t) => <code key={t}>{t}</code>)}</p>
            </>
          )}

          <footer>
            Based on {sum.finished} of {sum.levels} hands-on levels ({sum.points} of {sum.max} points) in Last Hop, a networking practice game.
            Skill scores average all levels that train the skill. This is a record of practice, not a certification.
          </footer>
        </article>

        {missing.length > 0 && (
          <div className="cv-missing">
            <span className="muted">Not on your CV yet:</span> {missing.map((s) => s.name).join(', ')}. <button className="chip" onClick={onRoadmap}>Open the roadmap</button>
          </div>
        )}
      </div>
    </div>
  );
}
