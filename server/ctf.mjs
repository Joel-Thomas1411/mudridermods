// Capture the Flag rules: pure functions of (state, riders, positions, time). worker.mjs does the I/O.
// The host plants both bases by riding to a spot, so it works on any map.
// Teams: every rider picks red or blue (Mario Kart style team select). Riders who have not picked are
// balanced onto the smaller team automatically, so a room works even if nobody opens the selector.
import {isLive,hostOf} from './tag.mjs';
export const CTF=Object.freeze({GRAB_M:4,TAG_M:3,SCORE:3,MINUTES:5,JUMP_M:30,TEAM_MAX:4});
export const TEAMS=Object.freeze(['red','blue']);
export const teamOf=rider=>rider%2?'red':'blue';   // default side for a rider number, used to break ties
// A rider's team: their pick if they have one, otherwise the default for their rider number.
export const teamFor=(s,r)=>s?.picks?.[r.id]??teamOf(r.rider);
const other=t=>t==='red'?'blue':'red';
const dist=(p,q)=>Math.hypot(p.x-q[0],p.y-q[1],p.z-q[2]);
export const newCtf=()=>({phase:'setup',bases:{red:null,blue:null},picks:{},carrier:{red:null,blue:null},last:{},score:{red:0,blue:0},endsAt:0,winner:null,notice:null});
// Keep picks in step with who is in the room: forget leavers, put riders without a pick on the smaller team.
export function syncTeams(s,roster){
 const picks=s.picks=s.picks&&typeof s.picks==='object'?s.picks:{},here=new Set(roster.map(r=>r.id));
 for(const id of Object.keys(picks))if(!here.has(id)||!TEAMS.includes(picks[id]))delete picks[id];
 const size=t=>Object.values(picks).filter(x=>x===t).length;
 for(const r of [...roster].sort((a,b)=>(a.rider??99)-(b.rider??99)))if(!picks[r.id]){
  const red=size('red'),blue=size('blue');picks[r.id]=red<blue?'red':blue<red?'blue':teamOf(r.rider)}}
// A rider moves themselves to a side. Returns an error message, or null when it worked.
export function pickTeam(s,roster,id,team){
 if(!TEAMS.includes(team))return 'Pick red or blue';
 if(s.phase==='running')return 'Teams are locked during a game';
 if(!roster.some(r=>r.id===id))return 'You are not in this room';
 syncTeams(s,roster);
 if(s.picks[id]===team)return null;
 if(roster.filter(r=>s.picks[r.id]===team).length>=CTF.TEAM_MAX)return team+' team is full';
 s.picks[id]=team;return null}
// Host: deal everyone out at random into two even teams.
export function shuffleTeams(s,roster,rand=Math.random){
 if(s.phase==='running')return 'Teams are locked during a game';
 const ids=roster.map(r=>r.id);
 for(let i=ids.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]]}
 const first=rand()<.5?'red':'blue';s.picks={};
 ids.forEach((id,i)=>{s.picks[id]=i%2?other(first):first});return null}
export function startCtf(s,roster,now){
 if(!s.bases.red||!s.bases.blue)return 'Plant both bases first';
 syncTeams(s,roster);
 if(!TEAMS.every(t=>roster.some(r=>teamFor(s,r)===t)))return 'Need a rider on each team';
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
  const tagger=roster.find(r=>{const q=players.get(r.id);return teamFor(s,r)===flag&&now>=(q?.immuneUntil??0)&&isLive(q,now)&&dist(q,s.last[id])<=CTF.TAG_M});
  if(tagger){s.carrier[flag]=null;p.immuneUntil=now+3000;say(flag+' flag returned by a tag');continue}
  const mine=other(flag);
  if(!s.carrier[mine]&&dist(p,s.bases[mine])<=CTF.GRAB_M){s.carrier[flag]=null;s.score[mine]++;say(mine+' team scores');if(s.score[mine]>=CTF.SCORE){end(s);return true}}}
 for(const r of roster){const flag=other(teamFor(s,r)),p=players.get(r.id);
  if(s.carrier[flag]||!isLive(p,now)||now<p.immuneUntil||dist(p,s.bases[flag])>CTF.GRAB_M)continue;
  s.carrier[flag]=r.id;s.last[r.id]=[p.x,p.y,p.z];say(flag+' flag taken')}
 return changed}
export const publicCtf=(s,roster)=>{const st=s||newCtf();return {...st,last:undefined,picks:undefined,teams:Object.fromEntries(roster.map(r=>[r.id,teamFor(st,r)])),riders:Object.fromEntries(roster.map(r=>[r.id,r.rider])),teamMax:CTF.TEAM_MAX,host:hostOf(roster)}};
