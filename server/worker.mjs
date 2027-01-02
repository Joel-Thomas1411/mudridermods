import {leaderboard} from './leaderboard.mjs';
import {ghosts} from './ghosts.mjs';
import {levels} from './levels.mjs';
import {TAG,newRound,updatePlayer,stepRound,syncRiders,publicState,hostOf} from './tag.mjs';
import {RACE,newRace,stepRace,recordFinish,syncRacers,cancelRace,publicRace,raceActive,raceDeadline} from './race.mjs';
import {newSession,stepSession,beginRun,recordRun,endSession,dropOpenRun,publicSession,taActive,taDeadline} from './timeattack.mjs';
import * as T from './tricks.mjs';
import {newCtf,startCtf,stepCtf,publicCtf,syncTeams,pickTeam,shuffleTeams,setBase} from './ctf.mjs';
// Game modes. null = the host has not chosen yet (the room behaves as free roam until they do).
export const MODES=Object.freeze(['freeroam','night','race','timeattack','tag','ctf','tricks']);
const MOVE_MS=90000;
export function validMode(m){return MODES.includes(m)}
export const CHAT_MESSAGES=Object.freeze(['Nice trick!','Hey!','Wait up!','Follow me!','Ready?','Let’s go!','One more run?','Good run!','Thanks!','See you!']);
// Basic room chat safety: no contact details, external links or common abuse.
// This is a small defensive filter, not a comprehensive moderation service.
export function cleanChat(value){if(typeof value!=="string")return null;const text=value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu,'').trim().replace(/\s+/g,' ');if(!text||text.length>140)return null;
 if(/https?:|www\.|\b(?:discord\.gg|t\.me|bit\.ly)\b|[\w-]+\.(?:com|net|org|io|gg|me|app|au|dev)\b|@|\b(?:snapchat|instagram|whatsapp|telegram|phone number|home address|send nudes|kill yourself)\b/i.test(text)||/(?:\d[\s().+-]*){7,}/.test(text))return null;
 if(/\b(?:fuck\w*|shit\w*|bitch\w*|cunt\w*|nigg\w*|fagg\w*|retard\w*|kys|nudes?|porn\w*)\b/i.test(text))return null;return text}
const MAPS=new Set(['ground','hall','harbor','shore','city','skills','rampage','valparaiso','snow','natural','dream','aline']);
const BIKES=new Set(['atherton','bmx','city','dh','dj','enduro','eurus','fat','hardtail','kids','klunker','raaw','sego','stumpjumper','superv','trail','trials','v10','yeti','yt','zaskar']);
export function validRoom(map,room){return MAPS.has(map)&&(room==='public'||/^[A-Z2-9]{10}$/.test(room||'')||(/^[0-9]{8}$/.test(room||'')&&[...MAPS][Number(room.slice(0,2))-1]===map))}
export function validPose(m){return m&&m.type==='pose'&&BIKES.has(m.bike)&&Array.isArray(m.pose)&&m.pose.length===32&&m.pose[0]!==null&&m.pose.every((a,i)=>a===null?i!==0:Array.isArray(a)&&a.length===10&&a.every((v,j)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<(j<3?(i===0?100000:20):j<7?1.001:20))&&a.slice(3,7).reduce((s,x)=>s+x*x,0)>.8&&a.slice(3,7).reduce((s,x)=>s+x*x,0)<1.2&&a.slice(7).every(x=>x>=0));}
// Short room codes for community maps: 6 characters from 32 unambiguous symbols (no 0, 1, I or O).
export const ROOM_CODE_ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_RE=/^[A-HJ-NP-Z2-9]{6}$/;
export function makeShortCode(){const bytes=crypto.getRandomValues(new Uint8Array(6));return Array.from(bytes,n=>ROOM_CODE_ALPHABET[n%ROOM_CODE_ALPHABET.length]).join('')}
// Published community levels, cached ~60 s, so a removed level stops accepting joins within a minute.
const liveLevels=new Map();
async function isLive(db,id){if(!db)return false;if(liveLevels.get(id)>Date.now())return true;const ok=!!await db.prepare("SELECT 1 FROM levels WHERE id=?1 AND status='published'").bind(id).first();if(ok){if(liveLevels.size>500)liveLevels.clear();liveLevels.set(id,Date.now()+60000)}return ok}
// A short code identifies one community level. The code is stored in a small Durable Object (name prefix code:).
async function roomCodes(request,env,url){
 try{
  if(request.method==='POST'&&url.pathname==='/api/rooms'){
   let data;try{data=await request.json()}catch{return Response.json({message:'Bad request'},{status:400})}
   const level=typeof data?.level==='string'?data.level:'';
   if(!/^[0-9a-f]{16}$/.test(level))return Response.json({message:'Invalid level ID'},{status:400});
   if(!await isLive(env.DB,level))return Response.json({message:'Level not available'},{status:404});
   for(let i=0;i<8;i++){
    const code=makeShortCode();
    const res=await env.ROOMS.get(env.ROOMS.idFromName('code:'+code)).fetch('https://room-code/claim',{method:'POST',body:JSON.stringify({level})});
    if(res.ok)return Response.json({code,level},{status:201});
    if(res.status!==409)break;
   }
   return Response.json({message:'Could not create a room code. Try again.'},{status:503});
  }
  const m=/^\/api\/rooms\/([A-Za-z0-9]+)$/.exec(url.pathname);
  if(request.method==='GET'&&m){
   const code=m[1].toUpperCase();
   if(!ROOM_CODE_RE.test(code))return Response.json({message:'Invalid room code'},{status:400});
   const res=await env.ROOMS.get(env.ROOMS.idFromName('code:'+code)).fetch('https://room-code/get');
   if(!res.ok)return Response.json({message:'Room code not found'},{status:404});
   const data=await res.json().catch(()=>null);
   if(!data?.level||!await isLive(env.DB,data.level))return Response.json({message:'Room code not found'},{status:404});
   return Response.json({code,level:data.level});
  }
  return Response.json({message:'Not found'},{status:404});
 }catch(e){console.error('rooms',e?.message);return Response.json({message:'Something went wrong'},{status:500})}
}
// Server health: checks the bindings and the database. 200 when every check passes, 503 otherwise.
export async function health(request,env){
 const checks={worker:true,assets:!!env?.ASSETS,rooms:!!env?.ROOMS&&typeof env.ROOMS.idFromName==='function'};
 try{
  if(!env?.DB)throw new Error('DB binding missing');
  const one=await env.DB.prepare('SELECT 1 AS ok').first();
  checks.database=one?.ok===1;
  const table=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='levels'").first();
  checks.levels=!!table;
 }catch{checks.database=false;checks.levels=false}
 const ok=Object.values(checks).every(Boolean);
 return Response.json({ok,checks,now:new Date().toISOString()},{status:ok?200:503});
}
export default {async fetch(request,env){const url=new URL(request.url);if(url.pathname==='/health')return health(request,env);if(url.pathname==='/api/rooms'||url.pathname.startsWith('/api/rooms/'))return roomCodes(request,env,url);if(url.pathname==='/api/leaderboard')return leaderboard(request,env);if(url.pathname==='/api/ghosts'||url.pathname.startsWith('/game-replays/'))return ghosts(request,env);if(/^\/api\/(levels|admin)(\/|$)/.test(url.pathname))return levels(request,env);// Serve the game page for custom maps directly: the _redirects rewrite answers 307 and drops ?level=.
  if(url.pathname==='/game/custom'||url.pathname==='/game/custom/')return env.ASSETS.fetch(new Request(new URL('/game/',url),request));
  if(url.pathname==='/api/multiplayer/health')return Response.json({ok:true,version:4});if(url.pathname==='/api/multiplayer/scooter.glb')return env.ASSETS.fetch(new Request(new URL('/private/mobility.glb',url)));if(url.pathname==='/api/multiplayer/socket'){if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required',{status:426});if(request.headers.get('Origin')!==url.origin)return new Response('Origin rejected',{status:403});const map=url.searchParams.get('map'),room=url.searchParams.get('room');let name=map+':'+room;if(map==='custom'){const level=url.searchParams.get('level');if(!/^[0-9a-f]{16}$/.test(level||'')||!(room==='public'||/^[A-Z2-9]{10}$/.test(room||'')||ROOM_CODE_RE.test(room||'')))return new Response('Invalid room',{status:400});if(!await isLive(env.DB,level))return new Response('Level not available',{status:404});name='custom:'+level+':'+room}else if(!validRoom(map,room))return new Response('Invalid room',{status:400});return env.ROOMS.get(env.ROOMS.idFromName(name)).fetch(request)}if(url.pathname.toLowerCase().startsWith('/private')){if(!env.BIKE_CODE||request.headers.get('X-Bike-Code')!==env.BIKE_CODE)return new Response('Not found',{status:404});return env.ASSETS.fetch(new Request(url,{method:'GET'}))}return env.ASSETS.fetch(request)}};
export class RideRoom {
 constructor(ctx){this.ctx=ctx;this.pos=new Map();this.tag=null;this.race=null;this.ta=null;this.mode=null;this.ctf=null;this.tricks=null;this.nightCollide=false;this.map=null;this.move=null;ctx.blockConcurrencyWhile?.(async()=>{this.nightCollide=(await ctx.storage.get('nightCollide'))===true;this.map=(await ctx.storage.get('map'))??null;this.move=(await ctx.storage.get('move'))??null;this.tricks=(await ctx.storage.get('tricks'))??null;this.tag=(await ctx.storage.get('tag'))??null;this.race=(await ctx.storage.get('race'))??null;this.ta=(await ctx.storage.get('ta'))??null;this.ctf=(await ctx.storage.get('ctf'))??null;const m=await ctx.storage.get('mode');this.mode=validMode(m)?m:null})}
 sockets(){return this.ctx.getWebSockets().filter(s=>s.readyState===1)}
 send(s,m){try{s.send(JSON.stringify(m))}catch{}}
 broadcast(m,except){const payload=JSON.stringify(m);for(const s of this.sockets())if(s!==except)try{s.send(payload)}catch{}}

 // ---- Game modes: free roam (default), race (race.mjs) and tag (tag.mjs). Rules live in those files; this is the I/O side. ----
 roster(exclude){const list=[];for(const s of this.sockets()){if(s===exclude)continue;const a=s.deserializeAttachment();if(a)list.push({id:a.id,rider:a.rider})}return list}
 saveState(){const st=this.ctx.storage;if(!st)return;const keep=(k,v)=>Promise.resolve(v==null?st.delete(k):st.put(k,v)).catch(()=>{});keep('tag',this.tag);keep('race',this.race);keep('ta',this.ta);keep('mode',this.mode);keep('ctf',this.ctf);keep('tricks',this.tricks);keep('nightCollide',this.nightCollide?true:null);keep('map',this.map);keep('move',this.move)}
 armAlarm(){const st=this.ctx.storage,t=this.tag;if(!st?.setAlarm)return;let at=0;if(this.mode==='tag')at=t?.phase==='waiting'?t.waitUntil:t?.phase==='running'?t.endsAt:0;else if(this.mode==='race')at=raceDeadline(this.race);else if(this.mode==='timeattack')at=taDeadline(this.ta);else if(this.mode==='tricks')at=T.tricksDeadline(this.tricks);else if(this.mode==='ctf')at=this.ctf?.phase==='running'?this.ctf.endsAt:0;Promise.resolve(at?st.setAlarm(at):st.deleteAlarm()).catch(()=>{})}
 broadcastTag(exclude){this.broadcast({type:'tag',now:Date.now(),state:publicState(this.tag,this.roster(exclude))},exclude)}
 broadcastRace(exclude){this.broadcast({type:'race',now:Date.now(),state:publicRace(this.race,this.roster(exclude))},exclude)}
 broadcastTricks(exclude){this.broadcast({type:'tricks',now:Date.now(),state:T.publicSession(this.tricks,this.roster(exclude))},exclude)}
 broadcastTa(exclude){this.broadcast({type:'ta',now:Date.now(),state:publicSession(this.ta,this.roster(exclude))},exclude)}
 broadcastMode(exclude){this.broadcast({type:'mode',now:Date.now(),mode:this.mode,host:hostOf(this.roster(exclude)),collisions:this.mode==='night'&&this.nightCollide},exclude)}
 // Save, re-arm the alarm and tell everyone. Free roam has no game state, so it only ever sends the mode.
 commit(exclude,withMode){if(this.mode==='ctf'){this.ctf??=newCtf();syncTeams(this.ctf,this.roster(exclude))}this.saveState();this.armAlarm();if(withMode)this.broadcastMode(exclude);if(this.mode==='tag')this.broadcastTag(exclude);else if(this.mode==='race')this.broadcastRace(exclude);else if(this.mode==='timeattack')this.broadcastTa(exclude);else if(this.mode==='tricks')this.broadcastTricks(exclude);else if(this.mode==='ctf')this.broadcast({type:'ctf',now:Date.now(),state:publicCtf(this.ctf,this.roster(exclude))},exclude)}
 tickCtf(now){if(stepCtf(this.ctf,this.roster(),this.pos,now))this.commit()}
 onCtfMessage(ws,a,m,now){
  if(this.mode!=='ctf')return;
  const roster=this.roster(),host=hostOf(roster)===a.id;let error=null;
  // Any rider may move themselves between teams (Mario Kart style team select); everything else is host-only.
  if(m.action==='team'){this.ctf??=newCtf();error=pickTeam(this.ctf,roster,a.id,m.team)}
  else{
   if(!host||(this.ctf?.phase==='running'&&m.action!=='base'))return;   // a base message while running still gets a clear error from setBase
   this.ctf??=newCtf();syncTeams(this.ctf,roster);
   // Plant a base: at the position sent with the message (map tap), or else where the host is riding right now.
   if(m.action==='base'){const p=this.pos.get(a.id),pos=m.pos==null?(p?[p.x,p.y,p.z]:null):m.pos;error=pos?setBase(this.ctf,m.team,pos):'Start riding first'}
   else if(m.action==='shuffle')error=shuffleTeams(this.ctf,roster);
   else if(m.action==='start')error=startCtf(this.ctf,roster,now)}
  if(error)this.send(ws,{type:'ctfError',message:error});else this.commit()}
 tickTag(now){const out=stepRound(this.tag,now,this.roster().map(r=>r.id),this.pos);this.tag=out.round;if(out.changed)this.commit()}
 tickTricks(now){const out=T.stepSession(this.tricks,now);this.tricks=out.session;if(out.changed)this.commit()}
 tickTa(now){const out=stepSession(this.ta,now);this.ta=out.session;if(out.changed)this.commit()}
 tickRace(now){const out=stepRace(this.race,now);this.race=out.race;if(out.changed)this.commit()}
 onPose(a,m,now){const [x,y,z]=m.pose[0];this.pos.set(a.id,updatePlayer(this.pos.get(a.id),[x,y,z],m.live===true,now));if(this.mode==='tag'&&this.tag&&(this.tag.phase==='waiting'||this.tag.phase==='running'))this.tickTag(now);else if(this.mode==='race'&&raceActive(this.race))this.tickRace(now);else if(this.mode==='timeattack'&&taActive(this.ta))this.tickTa(now);else if(this.mode==='tricks'&&T.tricksActive(this.tricks))this.tickTricks(now);else if(this.mode==='ctf')this.tickCtf(now)}
 onModeMessage(ws,a,m){
  if(hostOf(this.roster())!==a.id){this.send(ws,{type:'modeError',message:'Only the host can change the game mode'});return}
  if(!validMode(m.mode))return;
  const col=m.mode==='night'&&m.collisions===true;   // Night Ride's optional collisions switch
  if(m.mode===this.mode&&col===this.nightCollide)return;
  if(m.mode===this.mode){this.nightCollide=col;this.commit(undefined,true);return}   // same mode, only the switch changed: keep the round
  this.nightCollide=col;this.mode=m.mode;this.tag=null;this.race=null;this.ta=null;this.tricks=null;this.ctf=m.mode==='ctf'?newCtf():null;this.commit(undefined,true)}
 // True for a while after a map change, while everyone reloads: the room must not reset just because it looks empty.
 moving(){return !!this.move&&Date.now()<this.move.until}
 // Private (numeric code) rooms only. The room keeps its code and mode; rounds restart because they belong to the old map.
 onMapMessage(ws,a,m,now){
  if(!a.priv)return;
  if(hostOf(this.roster())!==a.id){this.send(ws,{type:'modeError',message:'Only the host can change the map'});return}
  if(!MAPS.has(m.map)||m.map===(this.map??a.home))return;
  this.map=m.map;this.tag=null;this.race=null;this.ta=null;this.tricks=null;this.ctf=this.mode==='ctf'?newCtf():null;this.pos.clear();
  this.move={until:now+MOVE_MS,tickets:{}};
  for(const s of this.sockets()){const b=s.deserializeAttachment();if(!b)continue;const ticket=crypto.randomUUID();this.move.tickets[ticket]=b.rider;this.send(s,{type:'map',map:this.map,ticket})}
  this.saveState();this.armAlarm()}
 onTricksMessage(ws,a,m,now){
  if(this.mode!=='tricks'){this.send(ws,{type:'tricksError',message:'Trick Attack is not the active mode'});return}
  const host=hostOf(this.roster())===a.id;
  if(m.action==='start'){
   if(!host){this.send(ws,{type:'tricksError',message:'Only the host can start a session'});return}
   if(T.tricksActive(this.tricks))return;
   this.tricks=T.newSession(now,m.minutes);this.commit();return}
  if(m.action==='end'){
   if(!host){this.send(ws,{type:'tricksError',message:'Only the host can end the session'});return}
   if(!T.tricksActive(this.tricks))return;
   this.tricks=T.endSession(this.tricks,'host',now);this.commit();return}
  if(m.action==='begin'){T.beginRun(this.tricks,a.id,now);return}
  if(m.action==='score'){T.reportScore(this.tricks,a.id,m.points,now);return}
  if(m.action==='run'){
   const out=T.recordRun(this.tricks,a.id,m.points,now);
   if(out.changed){this.tricks=out.session;this.commit()}else if(out.error)this.send(ws,{type:'tricksError',message:out.error})}}
 onTaMessage(ws,a,m,now){
  if(this.mode!=='timeattack'){this.send(ws,{type:'taError',message:'Time Attack is not the active mode'});return}
  const host=hostOf(this.roster())===a.id;
  if(m.action==='start'){
   if(!host){this.send(ws,{type:'taError',message:'Only the host can start a session'});return}
   if(taActive(this.ta))return;
   this.ta=newSession(now,m.minutes);this.commit();return}
  if(m.action==='end'){
   if(!host){this.send(ws,{type:'taError',message:'Only the host can end the session'});return}
   if(!taActive(this.ta))return;
   this.ta=endSession(this.ta,'host');this.commit();return}
  if(m.action==='begin'){beginRun(this.ta,a.id,now);return}
  if(m.action==='run'){
   const out=recordRun(this.ta,a.id,m.ms,now);
   if(out.changed){this.ta=out.session;this.commit()}else if(out.error)this.send(ws,{type:'taError',message:out.error})}}
 onRaceMessage(ws,a,m,now){
  if(this.mode!=='race'){this.send(ws,{type:'raceError',message:'Race is not the active mode'});return}
  const roster=this.roster(),host=hostOf(roster)===a.id;
  if(m.action==='start'){
   if(!host){this.send(ws,{type:'raceError',message:'Only the host can start a race'});return}
   if(raceActive(this.race))return;
   if(roster.length<RACE.MIN_RIDERS){this.send(ws,{type:'raceError',message:'Need at least '+RACE.MIN_RIDERS+' rider in the room'});return}
   this.race=newRace(now,roster.map(r=>r.id));this.commit();return}
  if(m.action==='cancel'){
   if(!host){this.send(ws,{type:'raceError',message:'Only the host can cancel a race'});return}
   if(!raceActive(this.race))return;
   this.race=cancelRace('Race cancelled by the host');this.commit();return}
  if(m.action==='finish'){
   const out=recordFinish(this.race,a.id,m.ms,now);
   if(out.changed){this.race=out.race;this.commit()}else if(out.error)this.send(ws,{type:'raceError',message:out.error})}}
 onTagMessage(ws,a,m,now){
  if(this.mode!=='tag'){this.send(ws,{type:'tagError',message:'Tag is not the active mode'});return}
  if(m.action!=='start')return;
  const roster=this.roster();
  if(hostOf(roster)!==a.id){this.send(ws,{type:'tagError',message:'Only the host can start a round'});return}
  if(roster.length<TAG.MIN_RIDERS){this.send(ws,{type:'tagError',message:'Need at least 2 riders in the room'});return}
  if(this.tag&&(this.tag.phase==='waiting'||this.tag.phase==='running'))return;
  this.tag=newRound(now,m.minutes);this.commit();this.tickTag(now)}
 // A room with one rider in it is a new room: the mode and any old game state are cleared so the host picks afresh.
 onJoin(){const roster=this.roster(),ids=roster.map(r=>r.id),now=Date.now();if(roster.length<=1&&!this.moving()){this.tag=null;this.race=null;this.ta=null;this.ctf=null;this.tricks=null;this.mode=null;this.nightCollide=false}else{this.tag=syncRiders(this.tag,ids,this.pos,now);this.race=syncRacers(this.race,ids,now)}this.commit(undefined,true)}
 onLeave(ws,a){this.pos.delete(a.id);const roster=this.roster(ws),ids=roster.map(r=>r.id),now=Date.now();if(!roster.length&&!this.moving()){this.tag=null;this.race=null;this.ta=null;this.ctf=null;this.tricks=null;this.mode=null;this.nightCollide=false}else{this.tag=syncRiders(this.tag,ids,this.pos,now);this.race=syncRacers(this.race,ids,now);dropOpenRun(this.ta,a.id);T.dropOpenRun(this.tricks,a.id)}this.commit(ws,true)}
 async alarm(){const now=Date.now();if(this.mode==='tag'&&this.tag)this.tickTag(now);else if(this.mode==='race')this.tickRace(now);else if(this.mode==='timeattack')this.tickTa(now);else if(this.mode==='ctf')this.tickCtf(now);else if(this.mode==='tricks')this.tickTricks(now);this.armAlarm()}
 async fetch(request){const u=new URL(request.url);if(u.hostname==='room-code'){try{if(u.pathname==='/claim'&&request.method==='POST'){const data=await request.json().catch(()=>null),level=typeof data?.level==='string'?data.level:'';if(!/^[0-9a-f]{16}$/.test(level))return Response.json({message:'Invalid level'},{status:400});if(await this.ctx.storage.get('level'))return Response.json({message:'Code in use'},{status:409});await this.ctx.storage.put('level',level);return Response.json({ok:true})}if(u.pathname==='/get'){const level=await this.ctx.storage.get('level');return level?Response.json({level}):Response.json({message:'Unknown code'},{status:404})}return new Response('Not found',{status:404})}catch{return Response.json({message:'Bad request'},{status:400})}}const pair=new WebSocketPair(),client=pair[0],server=pair[1];if(this.sockets().length>=8){this.ctx.acceptWebSocket(server);this.send(server,{type:'error',message:'Room full (8 riders)'});server.close(1008,'Room full');return new Response(null,{status:101,webSocket:client})}const id=crypto.randomUUID(),query=new URL(request.url).searchParams,home=query.get('map'),priv=/^[0-9]{8}$/.test(query.get('room')||'');if(!this.sockets().length&&!this.moving()){this.map=null;this.move=null}const ticket=query.get('ticket'),kept=this.moving()?this.move.tickets[ticket]:undefined;if(kept!==undefined)delete this.move.tickets[ticket];const used=new Set(this.sockets().map(s=>s.deserializeAttachment()?.rider)),held=new Set(this.moving()?Object.values(this.move.tickets):[]),free=Array.from({length:8},(_,i)=>i+1).filter(n=>!used.has(n));const rider=free.includes(kept)?kept:free.find(n=>!held.has(n))??free[0];this.ctx.acceptWebSocket(server);server.serializeAttachment({id,rider,home,priv,last:0,lastChat:0});this.send(server,{type:'welcome',id,count:this.sockets().length,map:priv?this.map??home:null});this.broadcast({type:'count',count:this.sockets().length});this.onJoin();return new Response(null,{status:101,webSocket:client})}
 webSocketMessage(ws,message){if(typeof message!=='string'||message.length>16000)return;const a=ws.deserializeAttachment();if(!a)return;const now=Date.now();let m;try{m=JSON.parse(message)}catch{return}if(m?.type==='chat'){if(now-(a.lastChat??0)<1500)return;a.lastChat=now;ws.serializeAttachment(a);const text=Number.isInteger(m.message)?CHAT_MESSAGES[m.message]:cleanChat(m.message);if(!text){this.send(ws,{type:'chatError',message:'Message blocked. Keep chat respectful and avoid personal details or links.'});return}this.broadcast({type:'chat',id:a.id,rider:a.rider,message:text});return}if(m?.type==='tag'){this.onTagMessage(ws,a,m,now);return}if(m?.type==='ctf'){this.onCtfMessage(ws,a,m,now);return}if(m?.type==='map'){this.onMapMessage(ws,a,m,now);return}if(m?.type==='mode'){this.onModeMessage(ws,a,m);return}if(m?.type==='race'){this.onRaceMessage(ws,a,m,now);return}if(m?.type==='ta'){this.onTaMessage(ws,a,m,now);return}if(m?.type==='tricks'){this.onTricksMessage(ws,a,m,now);return}if(now-a.last<40||!validPose(m))return;a.last=now;ws.serializeAttachment(a);this.onPose(a,m,now);this.broadcast({type:'pose',id:a.id,bike:m.bike,skin:m.skin===true&&m.bike==='city'||undefined,frame:Number.isInteger(m.frame)&&m.frame>=0&&m.frame<=0xffffff?m.frame:undefined,pose:m.pose},ws)}
 webSocketClose(ws,code,reason){const a=ws.deserializeAttachment();if(a)this.broadcast({type:'leave',id:a.id},ws);this.broadcast({type:'count',count:this.sockets().filter(s=>s!==ws).length},ws);if(a)this.onLeave(ws,a);try{ws.close(code===1006?1000:code,reason)}catch{}}
 webSocketError(ws){this.webSocketClose(ws,1011,'Connection error')}
}
