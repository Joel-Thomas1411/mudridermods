// Capture the Flag HUD: scoreboard, host controls, on-screen flag markers and the team selector. Rules: server/ctf.mjs.
//
// Team selector (Mario Kart style): a RED | BLUE screen where each rider moves their own chip between the two columns.
//   Move:  click a column, the arrow buttons, Left/Right arrows or A/D.   Close: Done, Enter or Escape.
// It opens by itself when a rider first sees the CTF setup, and any time before a game via the "Teams" button.
// Messages sent:  {type:'ctf', action:'team', team}  (any rider)   {action:'shuffle'|'start'|'base'}  (host only)
//
// Base map (host: "Place bases", everyone else: "Base map"): a course map larger than the HUD widget. The host taps where the RED
// base goes, then BLUE; each tap snaps to the nearest point of the course line and sends {action:'base', team, pos:[x, y, z]}.
// Course data comes from room.game.track (the engine's Track: x[] / z[] per metre, the same frame as the rider's pose root, y from
// track.surfaceAt). Maps without a usable course line (harbor, hall, shore are free-roam) keep the "Plant red/blue here" buttons.
const el=(tag,css,text='')=>{const e=document.createElement(tag);e.style.cssText=css;e.textContent=text;return e};
const COLOR={red:'#ff6b6b',blue:'#60a5fa'};
const FILL={red:'linear-gradient(180deg,#7a1f2b,#3a0f17)',blue:'linear-gradient(180deg,#1f4a8a,#0f2040)'};
const TEAMS=['red','blue'];
const other=t=>t==='red'?'blue':'red';
const NS='http://www.w3.org/2000/svg';
const sv=(tag,attrs={},...kids)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);e.append(...kids);return e};
const button=(parent,text,fn,css='background:#303744;color:#fff;border:0;border-radius:4px;padding:7px 8px;font:inherit;cursor:pointer')=>{const b=el('button',css,text);b.type='button';b.onclick=()=>{b.blur();fn()};parent.append(b);return b};
const round2=v=>Math.round(v*100)/100;
// ---- course map geometry (pure, tested) ----
export const MAP_W=600,MAP_H=420,MAP_PAD=34;
// The course line to draw: the engine's Track, or null when this map has none worth drawing (free-roam maps, no data yet).
export function courseOf(game){
 const t=game?.track;if(!t||t.free||!(t.n>=20)||!(t.length>=100)||!t.x||!t.z||t.x.length<t.n||t.z.length<t.n)return null;
 for(let i=0;i<t.n;i+=Math.max(1,t.n>>6))if(!Number.isFinite(t.x[i])||!Number.isFinite(t.z[i]))return null;
 return t}
// Fit n course points into a W x H box. Top-down view: x to the right, z down the screen (not mirrored). k = pixels per metre.
export function fitMap(xs,zs,n,W=MAP_W,H=MAP_H,pad=MAP_PAD){
 let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
 for(let i=0;i<n;i++){x0=Math.min(x0,xs[i]);x1=Math.max(x1,xs[i]);z0=Math.min(z0,zs[i]);z1=Math.max(z1,zs[i])}
 const k=Math.min((W-2*pad)/Math.max(x1-x0,1),(H-2*pad)/Math.max(z1-z0,1)),ox=(W-(x1-x0)*k)/2-x0*k,oz=(H-(z1-z0)*k)/2-z0*k;
 return {k,at:(x,z)=>[x*k+ox,z*k+oz]}}
// Index (= metres along the course) of the course point nearest to a point in map pixels.
export function nearestOnCourse(xs,zs,n,fit,px,py){
 let best=0,bd=Infinity;
 for(let i=0;i<n;i++){const [a,b]=fit.at(xs[i],zs[i]),d=(a-px)**2+(b-py)**2;if(d<bd){bd=d;best=i}}
 return best}
// Pointer position (client pixels) to map pixels, allowing for the svg being scaled and letterboxed inside its box.
export function toMap(rect,cx,cy,W=MAP_W,H=MAP_H){
 const k=Math.min(rect.width/W,rect.height/H)||1;
 return [(cx-rect.left-(rect.width-W*k)/2)/k,(cy-rect.top-(rect.height-H*k)/2)/k]}
export class CtfGame{
 constructor(room,hud){
  this.room=room;this.state=null;this.active=false;this.skew=0;this.teamOpen=false;this.selShown=false;this.dead=false;this.msg='';this.msgUntil=0;this.mapOpen=false;this.mapShown=false;this.pick=null;this.awaiting=null;this.ok='';this.okUntil=0;this.fitFor=null;this.fit=null;this.path='';
  // HUD row under the room panel: everyone gets "Teams" before a game, the host also gets the base and start controls.
  this.panel=el('div','margin-top:7px;display:none;gap:5px;flex-wrap:wrap;font:600 12px system-ui');
  button(this.panel,'Teams',()=>this.openTeams());
  this.mapBtn=button(this.panel,'Place bases',()=>this.openMap());this.mapBtn.style.display='none';   // only on maps that have a course line
  this.hostButtons=el('div','display:none;gap:5px;flex-wrap:wrap');
  button(this.hostButtons,'Plant red here',()=>this.send({action:'base',team:'red'}));
  button(this.hostButtons,'Plant blue here',()=>this.send({action:'base',team:'blue'}));
  button(this.hostButtons,'Start CTF',()=>this.send({action:'start'}));
  this.panel.append(this.hostButtons);hud.append(this.panel);
  this.banner=el('div','position:fixed;z-index:30;top:12px;left:50%;transform:translateX(-50%);background:#141820e8;color:#fff;border-radius:6px;padding:6px 14px;text-align:center;font:700 13px system-ui;pointer-events:none;display:none');
  this.marks={};
  for(const t of TEAMS)this.marks[t]=el('div',`position:fixed;z-index:29;transform:translate(-50%,-100%);color:${COLOR[t]};font:800 14px system-ui;text-shadow:0 1px 3px #000;pointer-events:none;display:none;white-space:nowrap`);

  // Team selector overlay. Sits under the host's "choose a mode" menu (z-index 40) so that one always wins.
  this.sel=el('div','position:fixed;inset:0;z-index:38;background:#0b0e14d9;display:none;align-items:center;justify-content:center;padding:12px;pointer-events:auto');
  const card=el('div','background:#141820;color:#fff;border:1px solid #ffffff30;border-radius:10px;padding:14px;width:min(560px,100%);max-height:100%;overflow:auto;font:700 13px system-ui;box-shadow:0 12px 40px #000a');
  card.setAttribute('role','dialog');card.setAttribute('aria-label','Choose your team');
  card.addEventListener('keydown',e=>e.stopPropagation());   // keys typed inside the card never reach the game
  this.selTitle=el('div','font:900 20px system-ui;letter-spacing:.06em;text-align:center','CHOOSE YOUR TEAM');
  this.selSub=el('div','color:#aab4c2;text-align:center;margin:3px 0 10px;font-weight:600;line-height:1.4');
  this.cols=el('div','display:grid;grid-template-columns:1fr 1fr;gap:10px');
  const arrows=el('div','display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px');
  const arrow=(text,team,color)=>button(arrows,text,()=>this.pickTeam(team),`background:#1f2633;color:${color};border:1px solid ${color}88;border-radius:6px;padding:9px;font:800 14px system-ui;cursor:pointer`);
  arrow('◀ RED','red',COLOR.red);arrow('BLUE ▶','blue',COLOR.blue);
  this.selInfo=el('div','margin-top:9px;text-align:center;color:#c6cfdb;font-weight:600;line-height:1.5');
  this.selNote=el('div','min-height:16px;margin-top:4px;text-align:center;color:#ffc83d');
  this.selHost=el('div','display:none;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:8px');
  button(this.selHost,'Shuffle teams',()=>this.send({action:'shuffle'}));
  button(this.selHost,'Start CTF',()=>this.send({action:'start'}),'background:#facd4e;color:#141820;border:0;border-radius:4px;padding:7px 12px;font:800 12px system-ui;cursor:pointer');
  const foot=el('div','display:flex;justify-content:center;margin-top:10px');
  button(foot,'Done',()=>this.closeTeams(),'background:none;color:#aab4c2;border:1px solid #ffffff30;border-radius:4px;padding:6px 18px;font:700 12px system-ui;cursor:pointer');
  card.append(this.selTitle,this.selSub,this.cols,arrows,this.selInfo,this.selNote,this.selHost,foot);this.sel.append(card);
  button(this.selHost,'Place bases',()=>this.openMap());this.selMapBtn=this.selHost.children[2];this.selMapBtn.style.display='none';

  // Base map overlay. z-index 39: over the team selector (38), under the host's \"choose a mode\" menu (40).
  this.map=el('div','position:fixed;inset:0;z-index:39;background:#0b0e14e6;display:none;align-items:center;justify-content:center;padding:10px;pointer-events:auto');
  const mcard=el('div','background:#141820;color:#fff;border:1px solid #ffffff30;border-radius:10px;padding:12px;width:min(680px,100%);max-height:100%;overflow:auto;font:700 13px system-ui;box-shadow:0 12px 40px #000a');
  mcard.setAttribute('role','dialog');mcard.setAttribute('aria-label','Place the bases');
  mcard.addEventListener('keydown',e=>e.stopPropagation());
  this.mapTitle=el('div','font:900 18px system-ui;text-align:center','PLACE THE BASES');
  this.mapSub=el('div','color:#ffc83d;text-align:center;margin:4px 0 8px;line-height:1.4;min-height:18px');
  this.mapBox=el('div','');
  this.mapChips=el('div','display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px');
  this.mapNote=el('div','min-height:16px;margin-top:6px;text-align:center;font-weight:700');
  this.mapAct=el('div','display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:8px');
  mcard.append(this.mapTitle,this.mapSub,this.mapBox,this.mapChips,this.mapNote,this.mapAct);this.map.append(mcard);
  document.body.append(this.banner,this.marks.red,this.marks.blue,this.sel,this.map);

  // Captured on the window (like room chat) so the arrow keys move your chip instead of steering the bike.
  this.key=e=>{
   if(!this.teamOpen||this.mapOpen||e.ctrlKey||e.metaKey||e.altKey)return;   // the base map on top gets the keys
   const t=e.target;if(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))return;
   const k=e.key,to=k==='ArrowLeft'||k==='a'||k==='A'?'red':k==='ArrowRight'||k==='d'||k==='D'?'blue':null;
   if(to){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)this.pickTeam(to)}
   else if(k==='Escape'||(k==='Enter'&&t?.tagName!=='BUTTON')){e.preventDefault();e.stopImmediatePropagation();this.closeTeams()}}
  // Same idea for the base map: Escape closes it, movement keys are swallowed so they cannot steer the bike behind it.
  this.mkey=e=>{
   if(!this.mapOpen||e.ctrlKey||e.metaKey||e.altKey)return;
   const t=e.target;if(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))return;
   if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();this.closeMap()}
   else if(/^(Arrow(Up|Down|Left|Right)|[wasdWASD])$/.test(e.key)||(e.key===' '&&t?.tagName!=='BUTTON')){e.preventDefault();e.stopImmediatePropagation()}}}
 send(msg){const ws=this.room.ws;if(ws?.readyState===1)ws.send(JSON.stringify({type:'ctf',...msg}))}
 pickTeam(team){const s=this.state;if(!s||s.phase==='running'||s.teams[this.room.id]===team)return;this.send({action:'team',team})}
 openTeams(){if(!this.state||this.state.phase==='running')return;this.teamOpen=true;this.render()}
 closeTeams(){this.teamOpen=false;this.render()}
 openMap(){
  const s=this.state;if(!s||s.phase==='running'||!this.getCourse())return;
  this.pick=s.host===this.room.id?(!s.bases.red?'red':!s.bases.blue?'blue':null):null;this.awaiting=null;this.mapOpen=true;this.render()}
 closeMap(){this.mapOpen=false;this.awaiting=null;this.render()}
 // The host chooses which base the next tap places (or moves).
 setPick(team){const s=this.state;if(!s||s.host!==this.room.id||s.phase==='running')return;this.pick=team;this.render()}
 // The course line for this map, with its fitted drawing cached until the map (Track object) changes.
 getCourse(){
  const t=courseOf(this.room.game);
  if(t&&this.fitFor!==t){
   this.fitFor=t;this.fit=fitMap(t.x,t.z,t.n);
   const step=Math.max(1,Math.floor(t.n/300));let d='';
   for(let i=0;i<t.n;i+=step){const [a,b]=this.fit.at(t.x[i],t.z[i]);d+=(d?'L':'M')+a.toFixed(1)+' '+b.toFixed(1)}
   const [a,b]=this.fit.at(t.x[t.n-1],t.z[t.n-1]);this.path=d+'L'+a.toFixed(1)+' '+b.toFixed(1)}
  return t}
 // A tap on the map: snap to the nearest course point and ask the server to put the chosen base there.
 tap(e){
  const s=this.state,t=this.getCourse(),team=this.pick;
  if(!s||!t||!team||s.host!==this.room.id||s.phase==='running')return;
  const [px,py]=toMap(this.svg.getBoundingClientRect(),e.clientX,e.clientY),i=nearestOnCourse(t.x,t.z,t.n,this.fit,px,py);
  let y=null;try{const h=t.surfaceAt(i,0,{});if(Number.isFinite(h))y=round2(h)}catch{}
  const pos=[round2(t.x[i]),y,round2(t.z[i])],o=s.bases[other(team)],min=s.minBase||40;
  if(o&&Math.hypot(pos[0]-o[0],pos[2]-o[2])<min){this.error(`Too close to the ${other(team)} base: keep the bases at least ${min} m apart`);return}
  this.awaiting={team,pos};this.send({action:'base',team,pos})}
 setActive(on){this.active=!!on;if(!on){this.state=null;this.teamOpen=false;this.mapOpen=false;this.awaiting=null}this.render()}
 update(m){
  if(!this.active||!m.state)return;
  const first=!this.state;this.state=m.state;this.skew=m.now-Date.now();
  if(first&&m.state.phase==='setup')this.teamOpen=true;   // first look at this game: choose a side
  const w=this.awaiting,b=w&&m.state.bases[w.team];
  if(b&&b[0]===w.pos[0]&&b[1]===w.pos[1]&&b[2]===w.pos[2]){   // the server took our tap: confirm it and move on to the next base
   this.awaiting=null;this.msgUntil=0;this.ok=w.team.toUpperCase()+' base placed ✓';this.okUntil=Date.now()+3500;
   this.pick=!m.state.bases.red?'red':!m.state.bases.blue?'blue':null;
   clearTimeout(this.okTimer);this.okTimer=setTimeout(()=>{if(!this.dead)this.render()},3600)}
  this.render()}
 error(text){
  if(this.state)this.state.notice=text;
  this.awaiting=null;this.okUntil=0;
  this.msg=String(text).slice(0,80);this.msgUntil=Date.now()+4000;
  clearTimeout(this.msgTimer);this.msgTimer=setTimeout(()=>{if(!this.dead)this.render()},4100);this.render()}
 reset(){this.state=null;this.teamOpen=false;this.mapOpen=false;this.awaiting=null;this.render()}
 render(){
  const s=this.active?this.state:null;
  if(s?.phase==='running')this.teamOpen=this.mapOpen=false;
  this.panel.style.display=s&&s.phase!=='running'?'flex':'none';
  this.hostButtons.style.display=s&&s.host===this.room.id?'flex':'none';
  this.banner.style.display=s?'block':'none';
  const course=s?this.getCourse():null,host=!!s&&s.host===this.room.id;
  this.mapBtn.style.display=course?'':'none';this.mapBtn.textContent=host?'Place bases':'Base map';
  this.selMapBtn.style.display=course&&host?'':'none';
  this.setSelector(!!s&&this.teamOpen,s);this.setMap(!!s&&this.mapOpen&&!!course,s);
  if(!s)return;
  const me=s.teams[this.room.id]||'red',left=Math.max(0,Math.ceil((s.endsAt-Date.now()-this.skew)/1000));
  let line;
  if(s.phase==='running'){const carrying=Object.values(s.carrier).includes(this.room.id);
   line=`RED ${s.score.red} : ${s.score.blue} BLUE  ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')} | `+(carrying?'YOU HAVE THE FLAG, get home':'You are '+me.toUpperCase())}
  else if(s.phase==='ended')line=(s.winner?s.winner.toUpperCase()+' WINS':'DRAW')+` ${s.score.red}:${s.score.blue}`;
  else line=`Capture the Flag: you are ${me.toUpperCase()}. `+(s.bases.red&&s.bases.blue?'Bases set, host can start':'Host is planting the bases');
  this.banner.textContent=line+(s.notice?' | '+s.notice:'');this.banner.style.color=COLOR[me]}
 setSelector(open,s){
  if(open!==this.selShown){this.selShown=open;this.sel.style.display=open?'flex':'none';
   if(open)window.addEventListener('keydown',this.key,true);else window.removeEventListener('keydown',this.key,true)}
  if(open)this.renderTeams(s)}
 setMap(open,s){
  if(open!==this.mapShown){this.mapShown=open;this.map.style.display=open?'flex':'none';
   if(open)window.addEventListener('keydown',this.mkey,true);else window.removeEventListener('keydown',this.mkey,true)}
  if(open)this.renderMap(s)}
 renderMap(s){
  const t=this.getCourse(),me=this.room.id,host=s.host===me,pick=host?this.pick:null,k=this.fit.k,at=this.fit.at,min=s.minBase||40,both=!!(s.bases.red&&s.bases.blue);
  const svg=this.svg=sv('svg',{viewBox:`0 0 ${MAP_W} ${MAP_H}`,role:'img','aria-label':'Course map'});
  svg.style.cssText='display:block;width:100%;height:auto;max-height:max(150px,calc(100vh - 215px));background:#0f141c;border-radius:8px;touch-action:manipulation;cursor:'+(pick?'crosshair':'default');
  svg.addEventListener('click',e=>this.tap(e));
  const line=(x1,y1,x2,y2,stroke,w)=>sv('line',{x1,y1,x2,y2,stroke,'stroke-width':w,'stroke-linecap':'round'});
  const label=(x,y,text,fill)=>{const e=sv('text',{x,y,fill,'font-size':11,'font-weight':700,'font-family':'system-ui'});e.textContent=text;return e};
  svg.append(sv('path',{d:this.path,fill:'none',stroke:'#3a4455','stroke-width':11,'stroke-linecap':'round','stroke-linejoin':'round'}),
   sv('path',{d:this.path,fill:'none',stroke:'#d7dee9','stroke-width':3,'stroke-linecap':'round','stroke-linejoin':'round'}));
  // keep-clear ring: while placing one base, show how close it may go to the other
  const o=pick&&s.bases[other(pick)];
  if(o){const [a,b]=at(o[0],o[2]);svg.append(sv('circle',{cx:a,cy:b,r:min*k,fill:COLOR[other(pick)]+'18',stroke:COLOR[other(pick)],'stroke-width':1.5,'stroke-dasharray':'5 4'}))}
  const [sx,sy]=at(t.x[0],t.z[0]),[fx,fy]=at(t.x[t.n-1],t.z[t.n-1]);
  svg.append(sv('circle',{cx:sx,cy:sy,r:7,fill:'#4ade80',stroke:'#0b0e14','stroke-width':2}),label(sx+11,sy+4,'START','#9be7b4'),
   line(fx,fy,fx,fy-24,'#fff',2),sv('polygon',{points:`${fx},${fy-24} ${fx+18},${fy-18} ${fx},${fy-12}`,fill:'#fff',stroke:'#0b0e14','stroke-width':1}),label(fx+11,fy+13,'FINISH','#fff'));
  const pos=this.room.game?.model?.root?.position;
  if(pos&&Number.isFinite(pos.x)&&Number.isFinite(pos.z)){const [a,b]=at(pos.x,pos.z);svg.append(sv('circle',{cx:a,cy:b,r:5,fill:'#fff',stroke:'#2563eb','stroke-width':2.5}),label(a+9,b-7,'You','#cfe0ff'))}
  for(const team of TEAMS){const b=s.bases[team];if(!b)continue;
   const [a,c]=at(b[0],b[2]),g=sv('g',{});
   g.style.cursor=host?'pointer':'default';
   if(pick===team)g.append(sv('circle',{cx:a,cy:c,r:15,fill:'none',stroke:COLOR[team],'stroke-width':2,'stroke-dasharray':'3 3'}));
   g.append(sv('circle',{cx:a,cy:c,r:5,fill:COLOR[team],stroke:'#fff','stroke-width':2}),line(a,c,a,c-30,'#fff',2.5),
    sv('polygon',{points:`${a},${c-30} ${a+24},${c-23} ${a},${c-16}`,fill:COLOR[team],stroke:'#0b0e14','stroke-width':1.5}));
   if(host)g.addEventListener('click',e=>{e.stopPropagation?.();this.setPick(team)});   // tap a flag to move that base
   svg.append(g)}
  this.mapBox.replaceChildren(svg);
  // status line, one chip per base, confirmation / error line, actions
  const placed=team=>!!s.bases[team];
  this.mapSub.textContent=!host?'The host is placing the bases. You can look, but not change them.':pick?(placed(pick)?`Tap a new spot for the ${pick.toUpperCase()} base`:`Step ${pick==='red'?1:2} of 2: tap where the ${pick.toUpperCase()} base goes`):both?'Both bases are set. Press Start CTF, or tap a flag to move it.':'Tap Red or Blue below to choose a base';
  this.mapChips.replaceChildren();
  TEAMS.forEach((team,i)=>{
   const text=`${i+1}. ${team.toUpperCase()} base ${placed(team)?'✓ set':'not set'}`,css=`background:${pick===team?FILL[team]:'#1f2633'};color:${COLOR[team]};border:2px solid ${pick===team?COLOR[team]:COLOR[team]+'55'};border-radius:6px;padding:9px;font:800 13px system-ui;text-align:center;cursor:${host?'pointer':'default'}`;
   if(host)button(this.mapChips,text,()=>this.setPick(team),css);else this.mapChips.append(el('div',css,text))});
  const bad=Date.now()<this.msgUntil,good=Date.now()<this.okUntil;
  this.mapNote.textContent=bad?this.msg:good?this.ok:'';this.mapNote.style.color=bad?'#ff9a9a':'#7ee2a0';
  this.mapAct.replaceChildren();
  if(host)button(this.mapAct,'Start CTF',()=>this.send({action:'start'}),both?'background:#facd4e;color:#141820;border:0;border-radius:4px;padding:8px 16px;font:800 13px system-ui;cursor:pointer':'background:#303744;color:#ffffff77;border:0;border-radius:4px;padding:8px 16px;font:800 13px system-ui;cursor:pointer');
  button(this.mapAct,'Done',()=>this.closeMap(),'background:none;color:#aab4c2;border:1px solid #ffffff30;border-radius:4px;padding:7px 18px;font:700 13px system-ui;cursor:pointer')}
 label(id,s){return id===this.room.id?'You':Number.isInteger(s.riders?.[id])?'Rider '+s.riders[id]:'Rider'}
 renderTeams(s){
  const me=this.room.id,max=s.teamMax||4;
  const ids=Object.keys(s.teams).sort((a,b)=>(s.riders?.[a]??99)-(s.riders?.[b]??99));
  const size=t=>ids.filter(id=>s.teams[id]===t).length;
  this.cols.replaceChildren();
  for(const t of TEAMS){
   const mine=s.teams[me]===t,full=size(t)>=max&&!mine;
   const col=el('div',`background:${FILL[t]};border:2px solid ${mine?COLOR[t]:COLOR[t]+'44'};border-radius:8px;padding:8px;display:grid;gap:5px;align-content:start;cursor:${full?'not-allowed':'pointer'};opacity:${mine||!full?1:.7};box-shadow:${mine?'0 0 14px '+COLOR[t]+'66':'none'}`);
   col.onclick=()=>this.pickTeam(t);
   const head=el('div',`display:flex;justify-content:space-between;font:900 15px system-ui;color:${COLOR[t]};letter-spacing:.05em`);
   head.append(el('span','',t.toUpperCase()+' TEAM'),el('span','font:700 12px system-ui;color:#fff',full?'FULL':size(t)+' / '+max));
   col.append(head);
   const members=ids.filter(id=>s.teams[id]===t);
   for(let i=0;i<max;i++){
    const id=members[i];
    if(!id){col.append(el('div','border:1px dashed #ffffff33;border-radius:5px;padding:6px 8px;color:#ffffff55;font-weight:600','Open'));continue}
    const you=id===me,star=id===s.host?' ★':'';
    const chip=el('div',`border-radius:5px;padding:6px 8px;background:${you?'#ffc83d33':'#ffffff1f'};border:2px solid ${you?'#ffc83d':'transparent'};color:#fff;font-weight:${you?800:700}`,
     (you?'▶ You':this.label(id,s))+(you&&Number.isInteger(s.riders?.[id])?' (Rider '+s.riders[id]+')':'')+star);
    col.append(chip)}
   this.cols.append(col)}
  const set=s.bases.red&&s.bases.blue;
  this.selSub.textContent=s.phase==='ended'?(s.winner?s.winner.toUpperCase()+' won '+s.score.red+':'+s.score.blue+'. Swap sides for the rematch.':'Draw '+s.score.red+':'+s.score.blue+'. Swap sides for the rematch.'):'Pick a side with the arrows, A / D, or tap a column. ★ is the host.';
  this.selInfo.textContent=`Bases: red ${s.bases.red?'planted ✓':'not planted'}, blue ${s.bases.blue?'planted ✓':'not planted'}`+(set?'':this.getCourse()?'. The host places them on the course map (Place bases).':'. The host plants them by riding to a spot and using the Plant buttons.');
  this.selNote.textContent=Date.now()<this.msgUntil?this.msg:'';
  this.selHost.style.display=s.host===me?'flex':'none'}
 tick(){
  const s=this.active?this.state:null,game=this.room.game,pos=game?.model?.root?.position;
  if(s?.phase==='running')this.render();
  for(const t of TEAMS){
   const mark=this.marks[t],base=s?.bases[t];
   // The marker follows the carrier when the flag is taken.
   const holder=s?.carrier[t],peer=holder&&this.room.peers?.get(holder)?.model?.root.position;
   if(!base||!pos||!game.camera||holder===this.room.id){mark.style.display='none';continue}
   const at=peer?peer.clone():pos.clone().set(base[0],base[1]??pos.y,base[2]);   // a base with no known height is drawn at the rider's height
   const metres=Math.round(at.distanceTo(pos));
   const v=at.setY(at.y+2).project(game.camera),behind=v.z>1;
   const x=behind?(v.x>0?-1:1):Math.max(-1,Math.min(1,v.x)),y=behind?-1:Math.max(-1,Math.min(1,v.y));
   mark.style.display='block';mark.style.left=Math.max(50,Math.min(innerWidth-50,(x+1)/2*innerWidth))+'px';mark.style.top=Math.max(70,Math.min(innerHeight-20,(1-y)/2*innerHeight))+'px';
   mark.textContent=`⚑ ${t.toUpperCase()} ${metres}m`}}
 dispose(){this.dead=true;clearTimeout(this.msgTimer);clearTimeout(this.okTimer);if(this.mapShown){this.mapShown=false;window.removeEventListener('keydown',this.mkey,true)}this.map.remove();if(this.selShown){this.selShown=false;window.removeEventListener('keydown',this.key,true)}this.panel.remove();this.banner.remove();this.sel.remove();this.marks.red.remove();this.marks.blue.remove()}
}
