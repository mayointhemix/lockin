// Bonus goals are agreed by everyone in the competition. Adding, changing or removing one
// creates a proposal; it only counts once every other member has agreed.
import React from 'react';
import { toast } from 'sonner';
import { Check, X, Hourglass } from 'lucide-react';
import { del, formData, post } from './lib.js';
import { useApp } from './ui.jsx';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const scoringText = (g) => (g.mode === 'each' ? `${plural(g.points, 'point')} each, up to ${g.target} a week` : (g.target === 1 ? `${plural(g.points, 'point')} when it’s done` : `${plural(g.points, 'point')} when all ${g.target} are done`));

function describe(p, nameOf, meId) {
  const whose = p.owner_id === 0 ? 'everyone' : p.owner_id === meId ? 'you' : nameOf(p.owner_id);
  if (p.action === 'remove') return <>Remove <b>{p.match_title}</b> ({whose})</>;
  if (p.action === 'edit') return <>Change <b>{p.match_title}</b> ({whose}) to <b>{p.title}</b>: {scoringText(p)}</>;
  return <>New goal for {whose}: <b>{p.title}</b>, {scoringText(p)}</>;
}

// Goals waiting for agreement, plus the last few that were decided.
export function Proposals() {
  const { S, act, nameOf } = useApp();
  const list = S.proposals || [];
  if (!list.length) return null;
  const pending = list.filter((p) => p.status === 'pending');
  const decided = list.filter((p) => p.status !== 'pending');
  const vote = (p, yes) => act(() => post(`/api/proposals/${p.id}/vote`, { yes }), yes ? 'Agreed' : 'Rejected');
  return (
    <section className="card" id="goals-agree">
      <div><p className="eyebrow">Goal changes</p><h2>{pending.length ? 'Waiting for everyone to agree' : 'Recently decided'}</h2></div>
      {pending.map((p) => {
        const mine = p.created_by === S.me.id;
        const myVote = p.votes[S.me.id];
        const needMe = !mine && !myVote;
        return (
          <div className="proposal" key={p.id}>
            <p>{describe(p, nameOf, S.me.id)}</p>
            <p className="muted small">Proposed by {mine ? 'you' : nameOf(p.created_by)}. {p.waiting.length ? `Waiting on ${p.waiting.map((id) => (id === S.me.id ? 'you' : nameOf(id))).join(', ')}.` : ''}</p>
            <div className="btns">
              {needMe ? <><button className="btn good" onClick={() => vote(p, true)}><Check size={15} aria-hidden="true" />Agree</button><button className="btn danger" onClick={() => vote(p, false)}><X size={15} aria-hidden="true" />Reject</button></> : null}
              {!needMe && !mine ? <span className="pill good"><Check size={12} aria-hidden="true" />You agreed</span> : null}
              {mine ? <><span className="pill warn"><Hourglass size={12} aria-hidden="true" />Not counting yet</span><button className="btn ghost small" onClick={() => act(() => del(`/api/proposals/${p.id}`), 'Withdrawn')}>Withdraw</button></> : null}
            </div>
          </div>
        );
      })}
      {decided.length ? (
        <div>{decided.map((p) => (
          <div className="proposal" key={p.id}>
            <p>{describe(p, nameOf, S.me.id)}</p>
            <div className="btns"><span className={`pill ${p.status === 'approved' ? 'good' : 'bad'}`}>{p.status === 'approved' ? 'Agreed, now counting' : p.status === 'rejected' ? 'Rejected' : 'Withdrawn'}</span></div>
          </div>
        ))}</div>
      ) : null}
    </section>
  );
}

// Propose a new goal: for yourself, for someone else in the group, or for everyone.
export function GoalForm({ goal }) {
  const { S, act } = useApp();
  const others = S.users.filter((u) => u.id !== S.me.id);
  const solo = others.length === 0;
  const submit = (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const d = formData(f);
    const body = goal
      ? { action: 'edit', goalId: goal.id, title: d.title, target: d.target, points: d.points, mode: d.mode }
      : { action: 'add', ownerId: Number(d.ownerId), title: d.title, target: d.target, points: d.points, mode: d.mode, allGroups: !!d.allGroups };
    if (!goal) f.reset();
    act(async () => {
      const r = await post('/api/proposals', body);
      toast.success(r.pending ? 'Sent. It counts once everyone agrees.' : 'Saved. It counts now.', r.also?.length ? { description: `Also proposed in ${r.also.join(', ')}.` } : undefined);
    });
  };
  return (
    <form className="stack" onSubmit={submit}>
      <input name="title" defaultValue={goal?.title || ''} placeholder="e.g. Post a reel" aria-label="Goal name" maxLength={60} required />
      {!goal ? (
        <label>Who is it for?
          <select name="ownerId" defaultValue={S.me.id}>
            <option value={S.me.id}>Me</option>
            {others.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            {S.me.is_admin ? <option value={0}>Everyone (group challenge)</option> : null}
          </select>
        </label>
      ) : null}
      <div className="grid2">
        <label>How many a week<input name="target" type="number" min="1" defaultValue={goal?.target || 1} inputMode="numeric" /></label>
        <label>Points<input name="points" type="number" min="0" defaultValue={goal?.points ?? 1} inputMode="numeric" /></label>
      </div>
      <label>How points are earned
        <select name="mode" defaultValue={goal?.mode || 'each'}>
          <option value="each">Points for each one done</option>
          <option value="all">All the points only when the full number is done</option>
        </select>
      </label>
      {!goal && S.me.otherGroups.length ? <label className="check"><input type="checkbox" name="allGroups" /> If it’s for me, add it to my other groups too ({S.me.otherGroups.join(', ')})</label> : null}
      <button className="btn primary full">{goal ? 'Propose this change' : solo ? 'Add goal' : 'Propose goal'}</button>
      {!solo ? <p className="muted small">Everyone else in {S.group.name} has to agree before it counts.</p> : null}
    </form>
  );
}

// A person's current goals with "change" and "remove", each of which is a proposal too.
export function GoalManager({ list }) {
  const { act, ask } = useApp();
  const remove = async (g) => {
    if (await ask({ title: 'Propose removing this goal?', description: `${g.title}. Everyone else has to agree first.`, confirmLabel: 'Propose removal', danger: true })) act(() => post('/api/proposals', { action: 'remove', goalId: g.id }), 'Sent. It stays until everyone agrees.');
  };
  return (
    <>
      {list.map((g) => (
        <details className="goal-edit" key={`${g.id}-${g.title}-${g.target}-${g.points}-${g.mode}`}>
          <summary><span><b>{g.title}</b> <span className="muted small">{scoringText(g)}</span></span></summary>
          <GoalForm goal={g} />
          <button type="button" className="btn ghost small danger" onClick={() => remove(g)}>Remove this goal</button>
        </details>
      ))}
      <details open={!list.length}><summary>Add a goal</summary><GoalForm /></details>
    </>
  );
}
