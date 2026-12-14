// Capture the Flag rules: pure functions of (state, riders, positions, time). worker.mjs does the I/O.
// The host plants both bases, either by riding to a spot or by tapping the course map (a position sent with the message).
// Teams: every rider picks red or blue (Mario Kart style team select). Riders who have not picked are
// balanced onto the smaller team automatically, so a room works even if nobody opens the selector.
import {isLive,hostOf} from './tag.mjs';
// GRAB_M is the horizontal grab/score radius; GRAB_Y the vertical slack (bike on a jump, or a base tapped on a map).
// MIN_BASE_M: two grab zones (2 x GRAB_M) leave 40 - 8 = 32 m between them, which is more than JUMP_M, so a carrier cannot hop
// from one zone to the other in one step without tripping the teleport guard, and nobody can grab and score from one spot.
export const CTF=Object.freeze({GRAB_M:4,GRAB_Y:6,TAG_M:3,SCORE:3,MINUTES:5,JUMP_M:30,TEAM_MAX:4,MIN_BASE_M:40});
export const TEAMS=Object.freeze(['red','blue']);
export const teamOf=rider=>rider%2?'red':'blue';   // default side for a rider number, used to break ties
// A rider's team: their pick if they have one, otherwise the default for their rider number.
export const teamFor=(s,r)=>s?.picks?.[r.id]??teamOf(r.rider);
const other=t=>t==='red'?'blue':'red';
const dist=(p,q)=>Math.hypot(p.x-q[0],p.y-q[1],p.z-q[2]);
// Inside a base's grab zone: close on the ground plane, and (when the base has a height) not wildly above or below it.
// A base with y === null (position unknown) skips the vertical check; old saved bases are plain [x,y,z] and still work.
const inZone=(p,b)=>Math.hypot(p.x-b[0],p.z-b[2])<=CTF.GRAB_M&&(b[1]==null||Math.abs(p.y-b[1])<=CTF.GRAB_Y);
const apart=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const BOUND=100000;   // same limit validPose puts on a root position
const num=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<BOUND;
// Host: put a team's base at pos = [x, y|null, z]. Returns an error message, or null when it worked.
export function setBase(s,team,pos){
 if(!TEAMS.includes(team))return 'Pick red or blue';
 if(s.phase==='running')return 'Bases are locked during a game';
 if(!Array.isArray(pos)||pos.length!==3||!num(pos[0])||!num(pos[2])||!(pos[1]===null||num(pos[1])))return 'That base position is not valid';
 const o=s.bases?.[other(team)];
 if(o&&apart(pos,o)<CTF.MIN_BASE_M)return `Too close to the ${other(team)} base: keep the bases at least ${CTF.MIN_BASE_M} m apart`;
 s.bases={...(s.bases||{red:null,blue:null}),[team]:[pos[0],pos[1],pos[2]]};s.phase='setup';s.notice=team+' base planted';return null}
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
 if(apart(s.bases.red,s.bases.blue)<CTF.MIN_BASE_M)return `Bases are too close: move them at least ${CTF.MIN_BASE_M} m apart`;   // also catches states saved before the rule
 syncTeams(s,roster);
 if(!TEAMS.every(t=>roster.some(r=>teamFor(s,r)===t)))return 'Need a rider on each team';
 Object.assign(s,{phase:'running',carrier:{red:null,blue:null},last:{},score:{red:0,blue:0},endsAt:now+CTF.MINUTES*60000,winner:null,notice:null});return null}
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
  if(!s.carrier[mine]&&inZone(p,s.bases[mine])){s.carrier[flag]=null;s.score[mine]++;say(mine+' team scores');if(s.score[mine]>=CTF.SCORE){end(s);return true}}}
 for(const r of roster){const flag=other(teamFor(s,r)),p=players.get(r.id);
  if(s.carrier[flag]||!isLive(p,now)||now<p.immuneUntil||!inZone(p,s.bases[flag]))continue;
  s.carrier[flag]=r.id;s.last[r.id]=[p.x,p.y,p.z];say(flag+' flag taken')}
 return changed}
export const publicCtf=(s,roster)=>{const st=s||newCtf();return {...st,last:undefined,picks:undefined,teams:Object.fromEntries(roster.map(r=>[r.id,teamFor(st,r)])),riders:Object.fromEntries(roster.map(r=>[r.id,r.rider])),teamMax:CTF.TEAM_MAX,minBase:CTF.MIN_BASE_M,host:hostOf(roster)}};
