// Achievements: milestones on the way through the season, each with a greeting
// from an enduro or motocross star. This file only holds the rules; the texts
// are in i18n.js ('ach.<id>.title' and 'ach.<id>.fact').
(function(){
  // at: share (%) of the season's training that must be done. 0 = the first session.
  const TRAINING = [
    {id:'carlqvist',     at:0,   icon:'🍺', flag:'🇸🇪', sport:'mx'},
    {id:'tibblin',       at:5,   icon:'🫀', flag:'🇸🇪', sport:'mx'},
    {id:'roczen',        at:10,  icon:'👍', flag:'🇩🇪', sport:'mx'},
    {id:'karlsson',      at:15,  icon:'🙌', flag:'🇸🇪', sport:'enduro'},
    {id:'bolt',          at:20,  icon:'✅', flag:'🇬🇧', sport:'enduro'},
    {id:'garcia',        at:25,  icon:'👊', flag:'🇪🇸', sport:'enduro'},
    {id:'mikkola',       at:30,  icon:'🛫', flag:'🇫🇮', sport:'mx'},
    {id:'hallman',       at:35,  icon:'🧵', flag:'🇸🇪', sport:'mx'},
    {id:'jarvis',        at:40,  icon:'🧗', flag:'🇬🇧', sport:'enduro'},
    {id:'haarup',        at:45,  icon:'🌭', flag:'🇩🇰', sport:'mx'},
    {id:'cairoli',       at:50,  icon:'🍝', flag:'🇮🇹', sport:'mx'},
    {id:'eriksson',      at:55,  icon:'☕', flag:'🇸🇪', sport:'enduro'},
    {id:'herlings',      at:60,  icon:'👀', flag:'🇳🇱', sport:'mx'},
    {id:'salminen',      at:65,  icon:'🤐', flag:'🇫🇮', sport:'enduro'},
    {id:'lettenbichler', at:70,  icon:'🤝', flag:'🇩🇪', sport:'enduro'},
    {id:'pastrana',      at:75,  icon:'🤸', flag:'🇺🇸', sport:'mx'},
    {id:'tiainen',       at:80,  icon:'🧖', flag:'🇫🇮', sport:'enduro'},
    {id:'mcgrath',       at:85,  icon:'🦵', flag:'🇺🇸', sport:'mx'},
    {id:'everts',        at:90,  icon:'👏', flag:'🇧🇪', sport:'mx'},
    {id:'carmichael',    at:95,  icon:'🐐', flag:'🇺🇸', sport:'mx'},
    {id:'lawrence',      at:100, icon:'👑', flag:'🇦🇺', sport:'mx'}
  ].map(a => ({...a, kind:'training'}));
  // at: number of completed races in the season.
  const RACES = [
    {id:'nilsson',       at:1,  icon:'🚦', flag:'🇸🇪', sport:'mx'},
    {id:'ullevalseter',  at:2,  icon:'⛸️', flag:'🇳🇴', sport:'enduro'},
    {id:'fontanesi',     at:3,  icon:'📝', flag:'🇮🇹', sport:'mx'},
    {id:'andersson',     at:5,  icon:'🔧', flag:'🇸🇪', sport:'mx'},
    {id:'aro',           at:8,  icon:'🥽', flag:'🇫🇮', sport:'enduro'},
    {id:'stewart',       at:10, icon:'🛩️', flag:'🇺🇸', sport:'mx'},
    {id:'sanz',          at:15, icon:'🏜️', flag:'🇪🇸', sport:'enduro'},
    {id:'decoster',      at:20, icon:'🖊️', flag:'🇧🇪', sport:'mx'}
  ].map(a => ({...a, kind:'race'}));
  const LIST = [...TRAINING, ...RACES];
  const EPS = 1e-6; // hours are summed as floats

  // Progress for one season. 100 % is the planned hours, but never less than
  // the yearly goal: otherwise a plan with a single session would unlock
  // everything as soon as that session is ticked off. Races count when their
  // status is Genomförd (completed); camps are not races.
  function progress(plan, year){
    const inYear = x => x && String(x.date).startsWith(year + '-');
    let planned = 0, done = 0, count = 0;
    for(const x of (plan.trainings || []).filter(inYear)){
      const h = +x.hours || 0;
      planned += h;
      if(x.done){ done += h; count++; }
    }
    const races = (plan.comps || []).filter(c => inYear(c) && c.status === 'Genomförd' && c.type !== 'Lager').length;
    const total = Math.max(planned, (+plan.settings?.weeklyTarget || 0) * 52);
    return {done, count, total, races, pct: total ? Math.min(100, done / total * 100) : 0};
  }

  // What an achievement takes, and how much of that is done: races, hours, or
  // sessions for the very first one.
  const need = (a, p) => a.kind === 'race' ? a.at : a.at === 0 ? 1 : a.at / 100 * p.total;
  const have = (a, p) => a.kind === 'race' ? p.races : a.at === 0 ? p.count : p.done;
  const left = (a, p) => Math.max(0, need(a, p) - have(a, p));
  const reached = (a, p) => need(a, p) > 0 && left(a, p) <= EPS;

  // Compares earned achievements ({id: {at, need}}) with the progress.
  // `need` is what the achievement took when it was earned. It stays earned
  // while that much is done, so planning more training never takes it away,
  // but unticking sessions does.
  function sync(earned, p, date){
    const next = {}, fresh = [];
    let changed = false;
    for(const a of LIST){
      const old = earned?.[a.id];
      if(old && (reached(a, p) || (old.need > 0 && have(a, p) + EPS >= old.need))) next[a.id] = old;
      else if(!old && reached(a, p)){ next[a.id] = {at: date, need: need(a, p)}; fresh.push(a); changed = true; }
      else if(old) changed = true;
    }
    return {earned: next, fresh, changed};
  }

  window.ACHIEVEMENTS = {TRAINING, RACES, LIST, progress, left, sync};
})();
