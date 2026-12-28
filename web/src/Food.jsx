// Food: a separate place for photos of what everyone ate, kept out of the gym feed.
import React, { useState } from 'react';
import { Utensils } from 'lucide-react';
import { fmtDay } from './lib.js';
import { useApp } from './ui.jsx';
import { PostCard, PhotoViewer } from './Feed.jsx';

export default function Food() {
  const { S, pickFood } = useApp();
  const [open, setOpen] = useState(null);
  const days = [];
  for (const c of S.food || []) {
    if (!days.length || days[days.length - 1].day !== c.day) days.push({ day: c.day, posts: [] });
    days[days.length - 1].posts.push(c);
  }
  const mineToday = (S.food || []).filter((c) => c.user_id === S.me.id && c.day === S.today).length;
  return (
    <>
      {open ? <PhotoViewer src={open} onClose={() => setOpen(null)} /> : null}
      <p className="eyebrow date">Food</p>
      <h1>What we <span className="accent">ate</span></h1>
      <section className="card hero-card">
        <div className="card-head">
          <div><p className="eyebrow">Today</p><h2>{mineToday ? `You’ve logged ${mineToday} meal${mineToday > 1 ? 's' : ''} today` : 'You haven’t logged a meal today'}</h2></div>
        </div>
        <div className="cta-row">
          <button className="btn primary" onClick={pickFood}><Utensils size={17} aria-hidden="true" />Log a meal</button>
          <span className="muted small">Taken live with the in-app camera. Meals don’t earn points; they’re here so everyone can see.</span>
        </div>
      </section>
      {days.length ? days.map((d) => (
        <React.Fragment key={d.day}>
          <p className="eyebrow day-head">{d.day === S.today ? 'Today' : fmtDay(d.day)}</p>
          <div className="feed">{d.posts.map((c) => <PostCard key={c.id} c={c} onOpen={setOpen} idPrefix="food" />)}</div>
        </React.Fragment>
      )) : <section className="card"><p className="muted">No meals yet. Be first.</p></section>}
    </>
  );
}
