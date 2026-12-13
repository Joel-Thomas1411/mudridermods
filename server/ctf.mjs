// Capture the Flag rules: pure functions of (state, riders, positions, time). worker.mjs does the I/O.
// The host plants both bases by riding to a spot, so it works on any map.
import {isLive,hostOf} from './tag.mjs';
export const CTF=Object.freeze({GRAB_M:4,TAG_M:3,SCORE:3,MINUTES:5,JUMP_M:30});
export const teamOf=rider=>rider%2?'red':'blue';
const other=t=>t==='red'?'blue':'red';
const dist=(p,q)=>Math.hypot(p.x-q[0],p.y-q[1],p.z-q[2]);
export const newCtf=()=>({phase:'setup',bases:{red:null,blue:null},carrier:{red:null,blue:null},last:{},score:{red:0,blue:0},endsAt:0,winner:null,notice:null});
export function startCtf(s,roster,now){
 if(!s.bases.red||!s.bases.blue)return 'Plant both bases first';
 if(!['red','blue'].every(t=>roster.some(r=>teamOf(r.rider)===t)))return 'Need a rider on each team';
 Object.assign(s,{phase:'running',carrier:{red:null,blue:null},last:{},score:{red:0,blue:0},endsAt:now+CTF.MINUTES*60000,winner:null});return null}
function end(s){s.phase='ended';s.carrier={red:null,blue:null};s.winner=s.score.red===s.score.blue?null:s.score.red>s.score.blue?'red':'blue'}
// carrier[t] is the rider holding team t's flag. Returns true when clients need an update.
export function stepCtf(s,roster,players,now){
 if(s?.phase!=='running')return false;
 if(now>=s.endsAt){end(s);return true}
 let changed=false;const say=text=>{s.notice=text;changed=true};
 for(const flag of ['red','blue']){const id=s.carrier[flag];if(!id)continue;
  const p=players.get(id),was=s.last[id];
  // Crash, pause, disconnect or respawn: the flag goes home.
  if(!roster.some(r=>r.id===id)||!isLive(p,now)||(was&&dist(p,was)>CTF.JUMP_M)){s.carrier[flag]=null;say(flag+' flag returned');continue}
  s.last[id]=[p.x,p.y,p.z];
  const tagger=roster.find(r=>{const q=players.get(r.id);return teamOf(r.rider)===flag&&now>=(q?.immuneUntil??0)&&isLive(q,now)&&dist(q,s.last[id])<=CTF.TAG_M});
  if(tagger){s.carrier[flag]=null;p.immuneUntil=now+3000;say(flag+' flag returned by a tag');continue}
  const mine=other(flag);
  if(!s.carrier[mine]&&dist(p,s.bases[mine])<=CTF.GRAB_M){s.carrier[flag]=null;s.score[mine]++;say(mine+' team scores');if(s.score[mine]>=CTF.SCORE){end(s);return true}}}
 for(const r of roster){const flag=other(teamOf(r.rider)),p=players.get(r.id);
  if(s.carrier[flag]||!isLive(p,now)||now<p.immuneUntil||dist(p,s.bases[flag])>CTF.GRAB_M)continue;
  s.carrier[flag]=r.id;s.last[r.id]=[p.x,p.y,p.z];say(flag+' flag taken')}
 return changed}
export const publicCtf=(s,roster)=>({...(s||newCtf()),last:undefined,teams:Object.fromEntries(roster.map(r=>[r.id,teamOf(r.rider)])),host:hostOf(roster)});
