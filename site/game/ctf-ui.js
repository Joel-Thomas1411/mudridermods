// Capture the Flag HUD: scoreboard, host controls, on-screen flag markers and the team selector. Rules: server/ctf.mjs.
//
// Team selector (Mario Kart style): a RED | BLUE screen where each rider moves their own chip between the two columns.
//   Move:  click a column, the arrow buttons, Left/Right arrows or A/D.   Close: Done, Enter or Escape.
// It opens by itself when a rider first sees the CTF setup, and any time before a game via the "Teams" button.
// Messages sent:  {type:'ctf', action:'team', team}  (any rider)   {action:'shuffle'|'start'|'base'}  (host only)
const el=(tag,css,text='')=>{const e=document.createElement(tag);e.style.cssText=css;e.textContent=text;return e};
const COLOR={red:'#ff6b6b',blue:'#60a5fa'};
const FILL={red:'linear-gradient(180deg,#7a1f2b,#3a0f17)',blue:'linear-gradient(180deg,#1f4a8a,#0f2040)'};
const TEAMS=['red','blue'];
export class CtfGame{
 constructor(room,hud){
  this.room=room;this.state=null;this.active=false;this.skew=0;this.teamOpen=false;this.selShown=false;this.dead=false;this.msg='';this.msgUntil=0;
  const button=(parent,text,fn,css='background:#303744;color:#fff;border:0;border-radius:4px;padding:7px 8px;font:inherit;cursor:pointer')=>{const b=el('button',css,text);b.type='button';b.onclick=()=>{b.blur();fn()};parent.append(b);return b};
  // HUD row under the room panel: everyone gets "Teams" before a game, the host also gets the base and start controls.
  this.panel=el('div','margin-top:7px;display:none;gap:5px;flex-wrap:wrap;font:600 12px system-ui');
  button(this.panel,'Teams',()=>this.openTeams());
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
  document.body.append(this.banner,this.marks.red,this.marks.blue,this.sel);

  // Captured on the window (like room chat) so the arrow keys move your chip instead of steering the bike.
  this.key=e=>{
   if(!this.teamOpen||e.ctrlKey||e.metaKey||e.altKey)return;
   const t=e.target;if(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))return;
   const k=e.key,to=k==='ArrowLeft'||k==='a'||k==='A'?'red':k==='ArrowRight'||k==='d'||k==='D'?'blue':null;
   if(to){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)this.pickTeam(to)}
   else if(k==='Escape'||(k==='Enter'&&t?.tagName!=='BUTTON')){e.preventDefault();e.stopImmediatePropagation();this.closeTeams()}}}
 send(msg){const ws=this.room.ws;if(ws?.readyState===1)ws.send(JSON.stringify({type:'ctf',...msg}))}
 pickTeam(team){const s=this.state;if(!s||s.phase==='running'||s.teams[this.room.id]===team)return;this.send({action:'team',team})}
 openTeams(){if(!this.state||this.state.phase==='running')return;this.teamOpen=true;this.render()}
 closeTeams(){this.teamOpen=false;this.render()}
 setActive(on){this.active=!!on;if(!on){this.state=null;this.teamOpen=false}this.render()}
 update(m){
  if(!this.active||!m.state)return;
  const first=!this.state;this.state=m.state;this.skew=m.now-Date.now();
  if(first&&m.state.phase==='setup')this.teamOpen=true;   // first look at this game: choose a side
  this.render()}
 error(text){
  if(this.state)this.state.notice=text;
  this.msg=String(text).slice(0,80);this.msgUntil=Date.now()+4000;
  clearTimeout(this.msgTimer);this.msgTimer=setTimeout(()=>{if(!this.dead)this.render()},4100);this.render()}
 reset(){this.state=null;this.teamOpen=false;this.render()}
 render(){
  const s=this.active?this.state:null;
  if(s?.phase==='running')this.teamOpen=false;
  this.panel.style.display=s&&s.phase!=='running'?'flex':'none';
  this.hostButtons.style.display=s&&s.host===this.room.id?'flex':'none';
  this.banner.style.display=s?'block':'none';
  this.setSelector(!!s&&this.teamOpen,s);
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
  this.selInfo.textContent=`Bases: red ${s.bases.red?'planted ✓':'not planted'}, blue ${s.bases.blue?'planted ✓':'not planted'}`+(set?'':'. The host plants them by riding to a spot and using the Plant buttons.');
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
   const at=peer?peer.clone():pos.clone().set(...base);
   const metres=Math.round(at.distanceTo(pos));
   const v=at.setY(at.y+2).project(game.camera),behind=v.z>1;
   const x=behind?(v.x>0?-1:1):Math.max(-1,Math.min(1,v.x)),y=behind?-1:Math.max(-1,Math.min(1,v.y));
   mark.style.display='block';mark.style.left=Math.max(50,Math.min(innerWidth-50,(x+1)/2*innerWidth))+'px';mark.style.top=Math.max(70,Math.min(innerHeight-20,(1-y)/2*innerHeight))+'px';
   mark.textContent=`⚑ ${t.toUpperCase()} ${metres}m`}}
 dispose(){this.dead=true;clearTimeout(this.msgTimer);if(this.selShown){this.selShown=false;window.removeEventListener('keydown',this.key,true)}this.panel.remove();this.banner.remove();this.sel.remove();this.marks.red.remove();this.marks.blue.remove()}
}
