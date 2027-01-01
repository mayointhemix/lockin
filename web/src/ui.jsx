// Small shared pieces used by every screen.
import React, { createContext, useContext } from 'react';
import NumberFlow from '@number-flow/react';
import { Check, Camera, Play, Flag } from 'lucide-react';
import { DOW, post, media, fmtTaken, fmtWeekday } from './lib.js';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// The admin's how-to video. `v` is the upload's version number (0 = none uploaded).
export function HelpVideo({ v }) {
  if (!v) return null;
  return <video className="help-video" src={`/help-video?v=${v}`} controls playsInline preload="metadata" aria-label="How to add Lock In to your Home Screen" />;
}

export function Money({ cents }) {
  return <NumberFlow value={cents / 100} format={{ style: 'currency', currency: 'USD', minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }} />;
}

export function Stat({ label, icon: Icon, children, sub }) {
  return (
    <div className="stat">
      <div className="stat-top"><span className="eyebrow">{label}</span><Icon size={16} aria-hidden="true" /></div>
      <div className="stat-num">{children}</div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </div>
  );
}

export function DayStrip({ days }) {
  const { S } = useApp();
  return (
    <div className="days">
      {S.weekDays.map((d, i) => (
        <div key={d} className={`day ${days.includes(d) ? 'hit' : ''} ${d === S.today ? 'today' : ''} ${d > S.today ? 'future' : ''}`}>
          <b>{days.includes(d) ? <Check size={15} aria-label="done" /> : null}</b>{DOW[i]}
        </div>
      ))}
    </div>
  );
}

export function GoalRow({ g, mine, onProof }) {
  const each = g.mode === 'each';
  const done = g.count >= g.target;
  const earned = each ? Math.min(g.count, g.target) * g.points : (done ? g.points : 0);
  return (
    <div className="goal">
      <div className="goal-head">
        <span className="goal-title">{g.title}</span>
        {each
          ? <><span className={`pill ${earned ? 'good' : ''}`}>+<NumberFlow value={earned} /></span><span className="muted small">{g.points} pt each</span></>
          : (done ? <span className="pill good">+{g.points}</span> : <span className="muted small">{g.points} pts when done</span>)}
        <span className="mono count"><NumberFlow value={g.count} /> / {g.target}</span>
      </div>
      <div className={`bar ${done ? 'done' : ''}`}><i style={{ width: `${Math.min(100, (g.count / g.target) * 100)}%` }} /></div>
      {mine ? (
        <div className="goal-actions">
          <span className="muted small">Each proof photo counts as one.</span>
          <button className="btn primary small" onClick={() => onProof(g)} aria-label={`Add proof: ${g.title}`}><Camera size={14} aria-hidden="true" />Add proof</button>
        </div>
      ) : null}
    </div>
  );
}

export function CommentForm({ checkinId }) {
  const { act } = useApp();
  const submit = (ev) => {
    ev.preventDefault();
    const inp = ev.currentTarget.elements.text;
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    act(() => post('/api/comments', { text, checkin_id: checkinId || null }));
  };
  return (
    <form className="cmtform" onSubmit={submit}>
      <input name="text" maxLength={500} placeholder={checkinId ? 'Add a comment…' : 'Message the group…'} aria-label={checkinId ? 'Comment' : 'Group message'} autoComplete="off" required />
      <button className="btn primary">Send</button>
    </form>
  );
}

// One square in the week grid or proof strip.
export function Cell({ posts, label, extra = '', onOpen }) {
  if (!posts.length) return <div className={`cell ${extra}`} aria-label={`${label}: nothing`} />;
  const c = posts.find((x) => x.status === 'ok') || posts[0];
  const vid = c.mime.startsWith('video/');
  const flagged = c.status !== 'ok';
  return (
    <button className={`cell ${flagged ? 'flag' : 'hit'} ${extra}`} onClick={() => onOpen(c.id)} aria-label={`${label}: open post`} style={c.thumb ? { backgroundImage: `url('${media(c.thumb)}')` } : undefined}>
      {vid ? <Play size={14} /> : (c.thumb ? null : <Check size={14} />)}
      {flagged ? <em><Flag size={10} /></em> : (posts.length > 1 ? <em>×{posts.length}</em> : null)}
    </button>
  );
}

// Shown on any post that was picked from the phone rather than taken in the app: what the photo
// itself says about when and on what it was taken, so the group can judge it.
export function UploadInfo({ c, who }) {
  if (c.source !== 'upload') return null;
  return (
    <div className="upinfo">
      <b>Uploaded photo, not taken in the app</b>
      {c.kind === 'proof' ? <span>{who} says it was done {fmtWeekday(c.day)}.</span> : null}
      {c.kind === 'gym' ? <span>Counts for {fmtWeekday(c.day)}, the day the photo was taken.</span> : null}
      <span>{c.taken_at ? `Photo’s own date: ${fmtTaken(c.taken_at)}${c.camera ? ` · ${c.camera}` : ''}` : 'This photo has no date saved in it (screenshots and edited photos usually don’t).'}</span>
    </div>
  );
}
