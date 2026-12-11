import {TAG,newRound,updatePlayer,stepRound,syncRiders,publicState,hostOf} from './tag.mjs';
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
export default {async fetch(request,env){const url=new URL(request.url);if(url.pathname==='/api/multiplayer/health')return Response.json({ok:true,version:4});if(url.pathname==='/api/multiplayer/socket'){if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required',{status:426});if(request.headers.get('Origin')!==url.origin)return new Response('Origin rejected',{status:403});const map=url.searchParams.get('map'),room=url.searchParams.get('room');if(!validRoom(map,room))return new Response('Invalid room',{status:400});return env.ROOMS.get(env.ROOMS.idFromName(map+':'+room)).fetch(request)}return env.ASSETS.fetch(request)}};
export class RideRoom {
 constructor(ctx){this.ctx=ctx;this.pos=new Map();this.tag=null;ctx.blockConcurrencyWhile?.(async()=>{this.tag=(await ctx.storage.get('tag'))??null})}
 sockets(){return this.ctx.getWebSockets().filter(s=>s.readyState===1)}
 send(s,m){try{s.send(JSON.stringify(m))}catch{}}
 broadcast(m,except){const payload=JSON.stringify(m);for(const s of this.sockets())if(s!==except)try{s.send(payload)}catch{}}

 // ---- Tag mode (rules live in tag.mjs; this is the I/O side) ----
 roster(exclude){const list=[];for(const s of this.sockets()){if(s===exclude)continue;const a=s.deserializeAttachment();if(a)list.push({id:a.id,rider:a.rider})}return list}
 saveTag(){const st=this.ctx.storage;if(!st)return;Promise.resolve(this.tag?st.put('tag',this.tag):st.delete('tag')).catch(()=>{})}
 armAlarm(){const st=this.ctx.storage,t=this.tag;if(!st?.setAlarm)return;const at=t?.phase==='waiting'?t.waitUntil:t?.phase==='running'?t.endsAt:0;Promise.resolve(at?st.setAlarm(at):st.deleteAlarm()).catch(()=>{})}
 broadcastTag(exclude){this.broadcast({type:'tag',now:Date.now(),state:publicState(this.tag,this.roster(exclude))},exclude)}
 commitTag(exclude){this.saveTag();this.armAlarm();this.broadcastTag(exclude)}
 tickTag(now){const out=stepRound(this.tag,now,this.roster().map(r=>r.id),this.pos);this.tag=out.round;if(out.changed)this.commitTag()}
 onPose(a,m,now){const [x,y,z]=m.pose[0];this.pos.set(a.id,updatePlayer(this.pos.get(a.id),[x,y,z],m.live===true,now));if(this.tag&&(this.tag.phase==='waiting'||this.tag.phase==='running'))this.tickTag(now)}
 onTagMessage(ws,a,m,now){
  if(m.action!=='start')return;
  const roster=this.roster();
  if(hostOf(roster)!==a.id){this.send(ws,{type:'tagError',message:'Only the host can start a round'});return}
  if(roster.length<TAG.MIN_RIDERS){this.send(ws,{type:'tagError',message:'Need at least 2 riders in the room'});return}
  if(this.tag&&(this.tag.phase==='waiting'||this.tag.phase==='running'))return;
  this.tag=newRound(now,m.minutes);this.commitTag();this.tickTag(now)}
 onJoin(){const roster=this.roster();if(this.tag&&roster.length<=1)this.tag=null;else this.tag=syncRiders(this.tag,roster.map(r=>r.id),this.pos,Date.now());this.commitTag()}
 onLeave(ws,a){this.pos.delete(a.id);const roster=this.roster(ws);this.tag=roster.length?syncRiders(this.tag,roster.map(r=>r.id),this.pos,Date.now()):null;this.commitTag(ws)}
 async alarm(){if(this.tag)this.tickTag(Date.now());this.armAlarm()}
 async fetch(request){const pair=new WebSocketPair(),client=pair[0],server=pair[1];if(this.sockets().length>=8){this.ctx.acceptWebSocket(server);this.send(server,{type:'error',message:'Room full (8 riders)'});server.close(1008,'Room full');return new Response(null,{status:101,webSocket:client})}const id=crypto.randomUUID(),used=new Set(this.sockets().map(s=>s.deserializeAttachment()?.rider));const rider=Array.from({length:8},(_,i)=>i+1).find(n=>!used.has(n));this.ctx.acceptWebSocket(server);server.serializeAttachment({id,rider,last:0,lastChat:0});this.send(server,{type:'welcome',id,count:this.sockets().length});this.broadcast({type:'count',count:this.sockets().length});this.onJoin();return new Response(null,{status:101,webSocket:client})}
 webSocketMessage(ws,message){if(typeof message!=='string'||message.length>16000)return;const a=ws.deserializeAttachment();if(!a)return;const now=Date.now();let m;try{m=JSON.parse(message)}catch{return}if(m?.type==='chat'){if(now-(a.lastChat??0)<1500)return;a.lastChat=now;ws.serializeAttachment(a);const text=Number.isInteger(m.message)?CHAT_MESSAGES[m.message]:cleanChat(m.message);if(!text){this.send(ws,{type:'chatError',message:'Message blocked. Keep chat respectful and avoid personal details or links.'});return}this.broadcast({type:'chat',id:a.id,rider:a.rider,message:text});return}if(m?.type==='tag'){this.onTagMessage(ws,a,m,now);return}if(now-a.last<40||!validPose(m))return;a.last=now;ws.serializeAttachment(a);this.onPose(a,m,now);this.broadcast({type:'pose',id:a.id,bike:m.bike,frame:Number.isInteger(m.frame)&&m.frame>=0&&m.frame<=0xffffff?m.frame:undefined,pose:m.pose},ws)}
 webSocketClose(ws,code,reason){const a=ws.deserializeAttachment();if(a)this.broadcast({type:'leave',id:a.id},ws);this.broadcast({type:'count',count:this.sockets().filter(s=>s!==ws).length},ws);if(a)this.onLeave(ws,a);try{ws.close(code===1006?1000:code,reason)}catch{}}
 webSocketError(ws){this.webSocketClose(ws,1011,'Connection error')}
}
