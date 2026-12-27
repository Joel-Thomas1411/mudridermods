// Community levels API: /api/levels* and /api/admin/*. All community data is hostile.
import {validateRecipe,canonicalize,courseLength} from '../shared/recipe.mjs';
import {cleanChat} from './worker.mjs';

const PUBLISH_PER_PLAYER_HOUR=5,PUBLISH_PER_IP_DAY=15,REPORTS_PER_HOUR=10,MAX_BODY=65536;
const REASONS=['inappropriate','impossible','broken','copyright','other'];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Sidebar models published with a level. They are stored outside the recipe,
// so old levels and the recipe format do not change.
const MAX_PROPS=200;
const PROP_SRC=/^\/(?:game\/props|game\/models)\/[A-Za-z0-9._-]+\.glb$/;
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const round=(v,d)=>{const m=10**d;return Math.round(v*m)/m};
function cleanProps(value){
  if(value==null)return [];
  if(!Array.isArray(value)||value.length>MAX_PROPS)return null;
  const out=[];
  for(const p of value){
    if(!p||typeof p!=='object'||Array.isArray(p))return null;
    if(typeof p.src!=='string'||!PROP_SRC.test(p.src))return null;
    const pos=p.position;
    if(!Array.isArray(pos)||pos.length!==3||!pos.every(v=>finite(v,-100000,100000)))return null;
    if(!finite(p.scale,0.2,5))return null;
    if(!finite(p.rotationY,-1000,1000))return null;
    out.push({
      name:typeof p.name==='string'&&p.name.length<=80?p.name:p.src.split('/').pop(),
      src:p.src,position:pos.map(v=>round(v,3)),scale:round(p.scale,3),rotationY:round(p.rotationY,4),
    });
  }
  return out;
}
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const fail=(message,status=400)=>json({message},status);
const empty=()=>new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
const missing=()=>fail('Not found',404);
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
// Both arguments are SHA-256 hex, so they are the same length.
const same=(a,b)=>{let d=a.length^b.length;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
const isOwner=async(request,row)=>{const t=request.headers.get('X-Owner-Token');return !!t&&same(await sha(t),row.owner_token_hash)};

async function body(request){
  const reader=request.body?.getReader(),chunks=[];let size=0;
  while(reader){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BODY){await reader.cancel();return {error:fail('Request is too large',413)}}chunks.push(value)}
  try{const data=JSON.parse(await new Blob(chunks).text());if(data&&typeof data==='object'&&!Array.isArray(data))return {data}}catch{}
  return {error:fail('Bad JSON')};
}
const summary=r=>({id:r.id,name:r.name,author:r.author_name,lengthM:r.length_m,plays:r.plays,likes:r.likes,verified:!!r.verified,createdAt:r.created_at});

async function list(url,db){
  const popular=url.searchParams.get('sort')==='popular';
  const cols=popular?['likes','plays','id']:['created_at','id'];
  const limit=Math.min(50,Math.max(1,Number.parseInt(url.searchParams.get('limit'),10)||20));
  const where=["status='published'"],args=[];
  const q=(url.searchParams.get('q')||'').slice(0,40);
  if(q){where.push('instr(lower(name),lower(?))>0');args.push(q)}
  const cursor=url.searchParams.get('cursor');
  if(cursor){
    const parts=cursor.split('.'),id=parts.pop();
    if(parts.length!==cols.length-1||!parts.every(p=>/^\d{1,12}$/.test(p))||!/^[0-9a-f]{16}$/.test(id))return fail('Bad cursor');
    where.push(`(${cols})<(${cols.map(()=>'?')})`);args.push(...parts.map(Number),id);
  }
  const {results}=await db.prepare(`SELECT * FROM levels WHERE ${where.join(' AND ')} ORDER BY ${cols.map(c=>c+' DESC')} LIMIT ?`).bind(...args,limit+1).all();
  const page=results.slice(0,limit),last=page.at(-1);
  return json({items:page.map(summary),next:results.length>limit?cols.map(c=>last[c]).join('.'):null});
}

async function publish(request,env,data){
  const db=env.DB,{recipe,playerId,verifiedTimeMs,parentId}=data;
  if(typeof playerId!=='string'||!UUID.test(playerId))return fail('Bad player id');
  const problems=validateRecipe(recipe);
  if(problems.length)return json({message:'Level is not valid',problems:problems.slice(0,20)},400);
  if(cleanChat(recipe.name)!==recipe.name||(recipe.author&&cleanChat(recipe.author)!==recipe.author))return fail('That name or author is not allowed');
  const props=cleanProps(data.props);
  if(props===null)return fail('Bad sidebar models');
  const canonical=canonicalize(recipe);
  // Levels without sidebar models keep the same content-addressed id as before.
  const id=(await sha(props.length?canonical+'\n'+JSON.stringify(props):canonical)).slice(0,16);
  const find=()=>db.prepare('SELECT id,status FROM levels WHERE id=?').bind(id).first();
  const existing=await find();
  if(existing)return json(existing);
  if(!env.IP_SALT)return fail('Publishing is not set up',503);
  const ip=await sha((request.headers.get('CF-Connecting-IP')||'')+env.IP_SALT);
  const slot=await db.prepare(`INSERT INTO publish_log (player_id,ip_hash,created_at) SELECT ?1,?2,unixepoch()
    WHERE (SELECT COUNT(*) FROM publish_log WHERE player_id=?1 AND created_at>unixepoch()-3600)<?3
    AND (SELECT COUNT(*) FROM publish_log WHERE ip_hash=?2 AND created_at>unixepoch()-86400)<?4`).bind(playerId,ip,PUBLISH_PER_PLAYER_HOUR,PUBLISH_PER_IP_DAY).run();
  if(!slot.meta.changes)return fail('Publishing limit reached. Try again later.',429);
  const token=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const status=env.MODERATION==='auto'?'published':'pending';
  const verified=Number.isInteger(verifiedTimeMs)&&verifiedTimeMs>=1000&&verifiedTimeMs<=3600000;
  const parent=typeof parentId==='string'?await db.prepare('SELECT id FROM levels WHERE id=?').bind(parentId).first():null;
  const tokenHash=await sha(token),lengthM=courseLength(recipe);
  let made;
  try{
    made=props.length
      ? await db.prepare(`INSERT OR IGNORE INTO levels (id,name,author_name,author_id,owner_token_hash,recipe,props,length_m,status,verified,verified_time_ms,parent_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,recipe.name,recipe.author??'',playerId,tokenHash,canonical,JSON.stringify(props),lengthM,status,verified?1:0,verified?verifiedTimeMs:null,parent?.id??null).run()
      : await db.prepare(`INSERT OR IGNORE INTO levels (id,name,author_name,author_id,owner_token_hash,recipe,length_m,status,verified,verified_time_ms,parent_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(id,recipe.name,recipe.author??'',playerId,tokenHash,canonical,lengthM,status,verified?1:0,verified?verifiedTimeMs:null,parent?.id??null).run();
  }catch(e){
    if(props.length&&/no such column|\bprops\b/i.test(String(e?.message||'')))return fail('Sidebar models are not enabled on the server yet. Run the database migration.',503);
    throw e;
  }
  if(!made.meta.changes)return json(await find());
  return json({id,status,ownerToken:token},201);
}

async function admin(request,env,url){
  const auth=request.headers.get('Authorization')||'';
  if(!env.ADMIN_TOKEN||!same(await sha(auth),await sha('Bearer '+env.ADMIN_TOKEN)))return missing();
  if(request.method==='GET'&&url.pathname==='/api/admin/reports'){
    const {results}=await env.DB.prepare("SELECT r.id,r.level_id,l.name,l.status AS level_status,r.reason,r.details,r.created_at FROM level_reports r JOIN levels l ON l.id=r.level_id WHERE r.status='open' ORDER BY r.id DESC LIMIT 100").all();
    return json({items:results});
  }
  const m=url.pathname.match(/^\/api\/admin\/levels\/([0-9a-f]{16})\/status$/);
  if(!m||request.method!=='POST')return missing();
  const {data,error}=await body(request);if(error)return error;
  if(!['published','hidden','removed'].includes(data.status))return fail('Bad status');
  const [changed]=await env.DB.batch([
    env.DB.prepare('UPDATE levels SET status=?,updated_at=unixepoch() WHERE id=?').bind(data.status,m[1]),
    env.DB.prepare("UPDATE level_reports SET status='actioned' WHERE level_id=? AND status='open'").bind(m[1])]);
  return changed.meta.changes?json({id:m[1],status:data.status}):missing();
}

async function route(request,env){
  const url=new URL(request.url),{method}=request,db=env.DB;
  if(!db)return fail('Database is not set up',503);
  if(method!=='GET'&&request.headers.get('Origin')!==url.origin)return fail('Not allowed',403);
  if(url.pathname.startsWith('/api/admin/'))return admin(request,env,url);
  if(url.pathname==='/api/levels'){
    if(method==='GET')return list(url,db);
    if(method!=='POST')return fail('Method not allowed',405);
    const {data,error}=await body(request);return error||publish(request,env,data);
  }
  const m=url.pathname.match(/^\/api\/levels\/([0-9a-f]{16})(?:\/(play|like|report))?$/);
  if(!m)return missing();
  const [,id,action]=m;
  const row=await db.prepare('SELECT * FROM levels WHERE id=?').bind(id).first();
  if(!row)return missing();
  const live=row.status==='published';
  if(!action){
    if(method==='GET'){
      if(!live&&!(row.status==='pending'&&await isOwner(request,row)))return missing();
      const data={...summary(row),verifiedTimeMs:row.verified_time_ms,recipe:JSON.parse(row.recipe)};
      if(row.props){try{const props=JSON.parse(row.props);if(Array.isArray(props)&&props.length)data.props=props}catch{}}
      return json(data);
    }
    if(method!=='DELETE')return fail('Method not allowed',405);
    if(!await isOwner(request,row))return missing();
    await db.prepare("UPDATE levels SET status='removed',updated_at=unixepoch() WHERE id=?").bind(id).run();
    return empty();
  }
  if(!live)return missing();
  if(!(action==='like'?['PUT','DELETE']:['POST']).includes(method))return fail('Method not allowed',405);
  const {data,error}=await body(request);if(error)return error;
  const player=data.playerId;
  if(typeof player!=='string'||!UUID.test(player))return fail('Bad player id');
  if(action==='play'){
    // changes() is 1 only when this player had not played today.
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO level_plays (level_id,player_id,day) VALUES (?,?,unixepoch()/86400)').bind(id,player),
      db.prepare('UPDATE levels SET plays=plays+1 WHERE id=? AND changes()>0').bind(id)]);
    return empty();
  }
  if(action==='like'){
    await db.batch([
      db.prepare(method==='PUT'?'INSERT OR IGNORE INTO level_likes (level_id,player_id,created_at) VALUES (?,?,unixepoch())':'DELETE FROM level_likes WHERE level_id=? AND player_id=?').bind(id,player),
      db.prepare('UPDATE levels SET likes=(SELECT COUNT(*) FROM level_likes WHERE level_id=?1) WHERE id=?1').bind(id)]);
    return empty();
  }
  if(!REASONS.includes(data.reason))return fail('Bad reason');
  let details=null;
  if(data.details!=null&&data.details!==''){
    details=typeof data.details==='string'&&data.details.length<=500?data.details.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim():null;
    if(details===null)return fail('Details are up to 500 characters');
  }
  const made=await db.prepare(`INSERT INTO level_reports (level_id,reporter_id,reason,details,status,created_at) SELECT ?1,?2,?3,?4,'open',unixepoch()
    WHERE (SELECT COUNT(*) FROM level_reports WHERE reporter_id=?2 AND created_at>unixepoch()-3600)<?5`).bind(id,player,data.reason,details,REPORTS_PER_HOUR).run();
  return made.meta.changes?empty():fail('Too many reports. Try again later.',429);
}

export async function levels(request,env){
  try{return await route(request,env)}catch(e){console.error('levels',e?.message);return fail('Something went wrong',500)}
}