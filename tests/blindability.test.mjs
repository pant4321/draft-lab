import {test} from 'vitest';
import assert from 'node:assert/strict';
import {groupSpread,estimateBlindSpread,estimateCounterSafety,roleBlindability,remainingCounters,suggestedPoolBans} from '../web/src/domain/blindability.ts';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MatchupChart} from '../web/src/components/Spread.tsx';
import {stackMatchups} from '../web/src/domain/matchup-spread.ts';
import {ROLES,emptyDraft,rankDraft} from '../web/src/domain/draft-math.ts';
const matchupSpreadGraph=(info,roster,id,kind,role)=>renderToStaticMarkup(createElement(MatchupChart,{info,roster,champion:roster.get(id),kind,role})).replaceAll('<!-- -->','');

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const champions=[1,2,3,4,5].map(id=>({id,roles:Object.fromEntries(ROLES.map(r=>[r,{pickRate:20}]))}));
function fixture(id,scale=1,n=10001){
 const pairs=Object.fromEntries([1,2,3,4,5].map((cid,i)=>[cid,[(i-2)*scale,n,.5]]));
 return {id,role:'jungle',wr:.5,enemy:Object.fromEntries(ROLES.map(r=>[r,structuredClone(pairs)])),ally:Object.fromEntries(ROLES.filter(r=>r!=='jungle').map(r=>[r,structuredClone(pairs)]))};
}
test('group variance removes binomial sampling variance with the centering correction',()=>{
 const p=fixture(99),weights=Object.fromEntries([1,2,3,4,5].map(id=>[id,20]));
 const r=groupSpread(p.enemy.top,weights);assert.equal(r.resolved,true);
 near(r.observedVariance,2);near(r.noiseVariance,.2);near(r.trueVariance,1.8);
 const total=estimateBlindSpread(p,champions);assert.equal(total.groups.length,9);near(total.spread,Math.sqrt(1.8));
});
test('lower downside ranks higher and ties share a percentile across different base win rates',()=>{
 const p={99:fixture(99),98:fixture(98),97:fixture(97,2)};
 p[99].wr=.48;p[98].wr=.55;
 const scores=roleBlindability(p,champions);
 assert.equal(scores[99].score,75);assert.equal(scores[98].score,75);assert.equal(scores[97].score,0);
});

test('counter risk uses the role spread and discounts a favorable matchup mean',()=>{
 const profile=fixture(99);
 const safety=estimateCounterSafety(profile,champions,{openRoles:['top','jungle']});
 const [top,jungle]=safety.roleRisks;
 near(top.risk,.5641895835*Math.sqrt(1.8));
 near(jungle.risk,1.1629644736*Math.sqrt(1.8));
 near(safety.counterRisk,top.risk+jungle.risk);
 for(const pair of Object.values(profile.enemy.top))pair[0]+=1;
 near(estimateCounterSafety(profile,champions,{openRoles:['top']}).counterRisk,0);
});

test('counter risk ignores sub-0.5% opponents and requires five covered opponents',()=>{
 const profile=fixture(99);
 const options={openRoles:['top']};
 profile.enemy.top[6]=[-20,10001,.3];
 const rare={id:6,roles:{top:{pickRate:.1}}};
 const ordinary=estimateCounterSafety(profile,champions,options);
 near(estimateCounterSafety(profile,[...champions,rare],options).counterRisk,ordinary.counterRisk);
 assert.equal(estimateCounterSafety(profile,[...champions.slice(1),rare],options).counterRisk,null);
});

test('remaining counters rank available threats by role share and give more weight to severe matchups',()=>{
 const pool=[
  {id:1,roles:{top:{pickRate:10},jungle:{pickRate:2},middle:{pickRate:5}}},
  ...[[2,20],[3,20],[4,20],[5,20],[6,.49],[7,20],[8,20],[9,.5],[10,20],[11,10],[99,20]]
   .map(([id,pickRate])=>({id,roles:{jungle:{pickRate}}}))
 ];
 const profile={id:99,enemy:{
  top:{1:[-12,5000]},middle:{1:[-1.8,5000]},
  jungle:{1:[-2.4,5000],2:[-.6,5000],3:[-4.8,5000],4:[-4.2,5000],5:[-12,4999],6:[-12,5000],
   7:[-6,5000],8:[.6,5000],9:[-4.2,5000],11:[-.9,5000],99:[-6,5000]}
 }};
 const draft=emptyDraft();
 draft.bans=[3];draft.allies.support=4;draft.enemies.top=7;
 const threats=remainingCounters(profile,pool,draft);
 assert.deepEqual(threats.map(({id,role})=>[id,role]),[[1,'middle'],[2,'jungle'],[11,'jungle']]);
 near(threats[1].adjusted,-.5);near(threats[1].risk,.1*Math.exp(.2));
 near(threats[2].adjusted,-.75);
 assert.equal(threats[2].games,5000);
 draft.enemies.middle=12;
 assert.deepEqual(remainingCounters(profile,pool,draft).map(({id,role})=>[id,role]),[[2,'jungle'],[11,'jungle'],[1,'jungle']]);
 draft.bans.push(11);
 assert.deepEqual(remainingCounters(profile,pool,draft).map(({id})=>id),[2,1,9]);
});

test('the severity boost tops out so even a large downside competes on pick share',()=>{
 const draft=emptyDraft();
 const pool=[
  {id:1,roles:{support:{pickRate:4.49}}},
  {id:2,roles:{jungle:{pickRate:1.39}}},
  {id:3,roles:{jungle:{pickRate:3.08}}},
  {id:4,roles:{bottom:{pickRate:8.69}}},
  {id:5,roles:{bottom:{pickRate:.55}}}
 ];
 const profile={id:99,enemy:{
  support:{1:[-2.652,5000]},
  jungle:{2:[-4.392,5000],3:[-3.06,5000]},
  bottom:{4:[-1.116,5000],5:[-9,5000]}
 }};
 assert.deepEqual(remainingCounters(profile,pool,draft).map(({id})=>id),[1,2,3]);
 draft.bans=[1,2,3];
 const [rare]=remainingCounters(profile,pool,draft);
 assert.equal(rare.id,5);
 near(rare.adjusted,-7.5);
 near(rare.risk,.0055*7.5*Math.exp(1.6));
});

test('remaining counters distinguish filled enemy roles from no qualifying matchups',()=>{
 const draft=emptyDraft();
 const profile=fixture(99,0);
 assert.deepEqual(remainingCounters(profile,champions,draft),[]);
 draft.enemies={top:1,jungle:2,middle:3,bottom:4,support:5};
 assert.equal(remainingCounters(profile,champions,draft),null);
});

test('the imported own pick is unavailable as an enemy counter for a different preview',()=>{
 const draft=emptyDraft();
 const profile=fixture(99);
 assert.ok(remainingCounters(profile,champions,draft).some(row=>row.id===1));
 assert.deepEqual(remainingCounters(profile,champions,draft,{ownChampion:1}).map(row=>row.id),[2]);
});

test('pool ban suggestions rank by uncovered harm against the best available pool answer',()=>{
 const draft=emptyDraft();
 draft.allies.support=4;draft.enemies.top=6;draft.bans=[5];
 const catalog=[1,2,3,4,5,6,7,90,91].map(id=>({id,roles:{jungle:{pickRate:10},top:{pickRate:10}}}));
 const roleProfiles={
  90:{id:90,enemy:{
   top:{1:[-20,5000]},jungle:{1:[-4.8,5000],2:[-3.6,5000],3:[-10,5000],4:[-10,5000],
    5:[-10,5000],6:[-10,5000],7:[-10,5000],91:[-10,5000]}
  }},
  91:{id:91,enemy:{jungle:{
   1:[1.2,5000],2:[-3.6,5000],3:[-10,4999],4:[-10,5000],5:[-10,5000],6:[-10,5000],7:[-10,5000],90:[-10,5000]
  }}}
 };
 // Champion 1 is answered by pool pick 91 (+1.0 adjusted), so only champion 2 has uncovered harm.
 const suggestions=suggestedPoolBans(roleProfiles,[90,91],catalog,draft,{ownChampion:7});
 assert.deepEqual(suggestions.map(({id,role})=>[id,role]),[[2,'jungle']]);
 near(suggestions[0].risk,.1*3*Math.exp(1.2));
 assert.equal(suggestions[0].affected,2);
 assert.equal(suggestions[0].poolSize,2);
 assert.equal(suggestions[0].best.id,90);
 near(suggestions[0].best.adjusted,-3);
 assert.equal(suggestions[0].contributions[0].isBest,true);
 // Banning 91 removes the answer to champion 1, exposing 3, 1, and 2.
 draft.bans.push(91);
 const withoutSecond=suggestedPoolBans(roleProfiles,[90,91],catalog,draft,{ownChampion:7});
 assert.deepEqual(withoutSecond.map(({id})=>id),[3,1,2]);
 assert.deepEqual(suggestedPoolBans(roleProfiles,[],catalog,draft),[]);
});

test('pool bans list five threats and the preview lists three',()=>{
 const draft=emptyDraft();
 const catalog=[1,2,3,4,5,6].map(id=>({id,roles:{jungle:{pickRate:10}}}));
 const profile={id:99,enemy:{jungle:Object.fromEntries(catalog.map(({id})=>[id,[id-7,5000]]))}};
 assert.deepEqual(suggestedPoolBans({99:profile},[99],catalog,draft).map(({id})=>id),[1,2,3,4,5]);
 assert.deepEqual(remainingCounters(profile,catalog,draft).map(({id})=>id),[1,2,3]);
});

test('role WR and ally synergy cannot affect counter risk, and dynamic openRoles drops revealed enemy roles',()=>{
 const original=fixture(99),before=estimateCounterSafety(original,champions);
 const modified=structuredClone(original);
 for(const pairs of Object.values(modified.ally))for(const pair of Object.values(pairs))pair[0]*=1000;
 modified.wr=.9;
 const changed=estimateCounterSafety(modified,champions);
 near(changed.counterRisk,before.counterRisk);
 delete modified.ally;
 assert.equal(estimateCounterSafety(modified,champions).resolved,true);
 near(estimateCounterSafety(modified,champions).counterRisk,before.counterRisk);
 // Locking enemy jungle (own lane) removes the largest risk term.
 const withoutLane=estimateCounterSafety(original,champions,{openRoles:['top','middle','bottom','support']});
 assert.ok(withoutLane.counterRisk<before.counterRisk);
 assert.equal(withoutLane.roleRisks.length,4);
 // When all five enemy roles are revealed, counter risk clears.
 const full=estimateCounterSafety(original,champions,{openRoles:[]});
 assert.equal(full.resolved,false);
 assert.equal(full.counterRisk,null);
 assert.equal(roleBlindability({99:original,98:fixture(98,2)},champions,{openRoles:[]})[99].score,null);
});

test('spread graph uses one role’s exact deltas, meta weights and corrected variance',()=>{
 const p=fixture(99),weighted=champions.map((c,i)=>({...c,name:'Champion '+c.id,key:'Test',roles:Object.fromEntries(ROLES.map(r=>[r,{pickRate:(i+1)*10}]))}));
 // Shift one role; the graph must show raw deltas and center its curve at this role's mean.
 for(const pair of Object.values(p.enemy.top))pair[0]+=3;
 const estimate=estimateBlindSpread(p,weighted),group=estimate.groups.find(g=>g.kind==='enemy'&&g.role==='top');
 near(group.rows.reduce((s,r)=>s+r.weight,0),1);
 near(group.mean,11/3);
 near(group.rows.reduce((s,r)=>s+r.weight*(r.delta-group.mean)**2,0),group.observedVariance);
 near(group.trueVariance,group.observedVariance-group.noiseVariance);
 assert.deepEqual(group.rows.map(r=>r.id),[1,2,3,4,5]);
 assert.deepEqual(group.rows.map(r=>r.delta),[1,2,3,4,5]);
 const metadata=new Map([...weighted.map(c=>[c.id,c]),[99,{name:'Example',key:'Example'}]]);
 const graph=matchupSpreadGraph(estimate,metadata,99,'enemy','top');
 assert.equal((graph.match(/data-spread-champion=/g)||[]).length,5);
 assert.match(graph,/data-delta="5"/);assert.match(graph,/Example true spread/);
 assert.match(graph,/spread-cutoff/);assert.match(graph,/spread-curve/);
 assert.doesNotMatch(graph,/NaN|Infinity|blindability z/);
 assert.match(matchupSpreadGraph(estimate,metadata,99,'ally','jungle'),/Not enough common matchup data/);
 const flat=estimateBlindSpread(fixture(99,0),weighted);
 const unresolved=matchupSpreadGraph(flat,metadata,99,'enemy','top');
 assert.match(unresolved,/true spread unresolved/);assert.doesNotMatch(unresolved,/<path class="spread-curve"/);
});

test('portrait stacking preserves exact x positions and prevents overlap or clipping',()=>{
 const rows=Array.from({length:45},(_,i)=>({id:i,delta:(i%9-4)*.2}));
 const before=JSON.stringify(rows),layout=stackMatchups(rows),{points,left,right,bound,size,gap,baseline,top}=layout;
 assert.equal(points.length,rows.length);assert.equal(JSON.stringify(rows),before);
 for(const p of points){
  near(p.cx,left+(p.delta+bound)/(2*bound)*(right-left));
  assert.ok(p.cx-size/2>=left&&p.cx+size/2<=right);
  assert.ok(baseline-size-3-p.level*(size+gap)>=top+40);
  for(const other of points)if(p.id!==other.id&&p.level===other.level)assert.ok(Math.abs(p.cx-other.cx)>=size+gap-1e-9);
 }
});

test('safety scores require enemy coverage, while graph noise and role WR are separate',()=>{
 const missing=fixture(99);delete missing.enemy.top;
 const flat=fixture(98,0);
 const scores=roleBlindability({99:missing,98:flat,97:fixture(97)},champions);
 assert.equal(scores[99].resolved,false);assert.equal(scores[99].score,null);
 assert.equal(scores[98].resolved,true);assert.equal(scores[98].score,100);
 assert.equal(scores[98].spread,null); // A graph with unresolved variance does not erase a valid downside estimate.
 assert.equal(scores[97].score,0);
 assert.equal(roleBlindability({99:missing,97:fixture(97)},champions)[97].score,null);
 const invalid=fixture(96);invalid.wr=NaN;
 assert.equal(estimateCounterSafety(invalid,champions).resolved,true);
 const weights={1:20,2:20,3:20,4:20,5:20,6:100};
 assert.equal(groupSpread(fixture(99).enemy.top,weights).resolved,false);
});
test('blindability leaves draft ranking and input profiles intact',()=>{
 const profiles={99:fixture(99),98:fixture(98,2)},original=structuredClone(profiles);
 const draft=emptyDraft();draft.enemies.top=1;
 const before=rankDraft(draft,profiles);
 assert.equal(before.ranked.length,2);
 roleBlindability(profiles,champions);
 assert.deepEqual(rankDraft(draft,profiles),before);
 assert.deepEqual(profiles,original);
});
