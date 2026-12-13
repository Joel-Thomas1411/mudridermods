// Capture the Flag HUD: scoreboard, host controls and on-screen flag markers. Rules: server/ctf.mjs.
const el=(tag,css,text='')=>{const e=document.createElement(tag);e.style.cssText=css;e.textContent=text;return e};
const COLOR={red:'#ff6b6b',blue:'#60a5fa'};
export class CtfGame{
 constructor(room,hud){
  this.room=room;this.state=null;this.active=false;this.skew=0;
  this.panel=el('div','margin-top:7px;display:none;gap:5px;flex-wrap:wrap;font:600 12px system-ui');
  const button=(text,msg)=>{const b=el('button','background:#303744;color:#fff;border:0;border-radius:4px;padding:7px 8px;font:inherit',text);b.type='button';b.onclick=()=>{b.blur();this.send(msg)};this.panel.append(b)};
  button('Plant red here',{action:'base',team:'red'});button('Plant blue here',{action:'base',team:'blue'});button('Start CTF',{action:'start'});
  hud.append(this.panel);
  this.banner=el('div','position:fixed;z-index:30;top:12px;left:50%;transform:translateX(-50%);background:#141820e8;color:#fff;border-radius:6px;padding:6px 14px;text-align:center;font:700 13px system-ui;pointer-events:none;display:none');
  this.marks={};
  for(const t of ['red','blue'])this.marks[t]=el('div',`position:fixed;z-index:29;transform:translate(-50%,-100%);color:${COLOR[t]};font:800 14px system-ui;text-shadow:0 1px 3px #000;pointer-events:none;display:none;white-space:nowrap`);
  document.body.append(this.banner,this.marks.red,this.marks.blue)}
 send(msg){const ws=this.room.ws;if(ws?.readyState===1)ws.send(JSON.stringify({type:'ctf',...msg}))}
 setActive(on){this.active=!!on;if(!on)this.state=null;this.render()}
 update(m){if(!this.active||!m.state)return;this.state=m.state;this.skew=m.now-Date.now();this.render()}
 error(text){if(this.state){this.state.notice=text;this.render()}}
 reset(){this.state=null;this.render()}
 render(){
  const s=this.active?this.state:null;
  this.panel.style.display=s&&s.host===this.room.id&&s.phase!=='running'?'flex':'none';
  this.banner.style.display=s?'block':'none';if(!s)return;
  const me=s.teams[this.room.id]||'red',left=Math.max(0,Math.ceil((s.endsAt-Date.now()-this.skew)/1000));
  let line;
  if(s.phase==='running'){const carrying=Object.values(s.carrier).includes(this.room.id);
   line=`RED ${s.score.red} : ${s.score.blue} BLUE  ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')} | `+(carrying?'YOU HAVE THE FLAG, get home':'You are '+me.toUpperCase())}
  else if(s.phase==='ended')line=(s.winner?s.winner.toUpperCase()+' WINS':'DRAW')+` ${s.score.red}:${s.score.blue}`;
  else line=`Capture the Flag: you are ${me.toUpperCase()}. `+(s.bases.red&&s.bases.blue?'Bases set, host can start':'Host is planting the bases');
  this.banner.textContent=line+(s.notice?' | '+s.notice:'');this.banner.style.color=COLOR[me]}
 tick(){
  const s=this.active?this.state:null,game=this.room.game,pos=game?.model?.root?.position;
  if(s?.phase==='running')this.render();
  for(const t of ['red','blue']){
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
 dispose(){this.panel.remove();this.banner.remove();this.marks.red.remove();this.marks.blue.remove()}
}
