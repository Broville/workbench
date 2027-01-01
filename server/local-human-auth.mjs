// Local HTTP is intentionally loopback-only. Optional explicit owner sign-in
// never changes the legacy default and cannot authenticate machine bearer keys.
import {readFileSync} from 'node:fs';
import {randomBytes,timingSafeEqual,createHash} from 'node:crypto';
const cookieName='__Host-workbench-session',ttl=86400000;
const hash=x=>createHash('sha256').update(x).digest();
const cookie=(token,age)=>`${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const loginHTML=bad=>'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Workbench Sign In</title></head><body><main><h1>Workbench Sign In</h1>'+(bad?'<p role="alert">Sign-in failed. Try again.</p>':'')+'<form method="POST" action="/login"><input type="hidden" name="username" value="owner"><label>Owner Password <input name="password" type="password" autocomplete="current-password" required></label><button type="submit">Sign In</button></form></main></body></html>';
export function createLocalHumanAuth(env=process.env){
 if(env.WORKBENCH_LOCAL_AUTH!=='1')return null;
 if(!env.WORKBENCH_LOCAL_OWNER_SECRET_FILE)throw Error('Configured local sign-in requires a private owner secret file');
 const secret=readFileSync(env.WORKBENCH_LOCAL_OWNER_SECRET_FILE,'utf8').trim();if(secret.length<24||secret.length>512)throw Error('Configured local owner password must be 24–512 characters');
 const expected=hash(secret),sessions=new Map();let failureBucket=0,failures=0;
 const equal=x=>typeof x==='string'&&x.length<=512&&timingSafeEqual(hash(x),expected);
 function session(req){const values=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));if(values.length!==1)return null;const k=values[0].slice(cookieName.length+1);if(!/^[A-Za-z0-9_-]{43}$/.test(k))return null;const id=hash(k).toString('hex'),expires=sessions.get(id);if(!expires||expires<=Date.now()){sessions.delete(id);return null}return id}
 function human(req){const auth=req.headers.authorization||'';if(/^Bearer\s/i.test(auth))return null;let verified=Boolean(session(req));if(!verified&&auth.startsWith('Basic ')&&auth.length<=1500){let decoded;try{decoded=Buffer.from(auth.slice(6),'base64').toString('utf8')}catch{}if(decoded?.startsWith('owner:'))verified=equal(decoded.slice(6))}return verified?{provider:'local',id:'owner:local'}:null}
 async function route(req,res,u,respond){
  if(!['/login','/logout'].includes(u.pathname))return false;
  if(u.pathname==='/login'&&req.method==='GET'){respond(res,200,loginHTML(false),'text/html; charset=utf-8',{'Referrer-Policy':'same-origin'});return true}
  const origin='http://'+req.headers.host;
  if(req.method!=='POST'||req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site'){respond(res,403,{error:'Same-origin sign-in required'});return true}
  if(u.pathname==='/logout'){const id=session(req);if(id)sessions.delete(id);res.writeHead(303,{'Location':'/login','Set-Cookie':cookie('',0),'Cache-Control':'no-store'});res.end();return true}
  if(!(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded')){respond(res,415,{error:'Expected form'});return true}
  let n=0,parts=[];for await(const chunk of req){n+=chunk.length;if(n>4096){respond(res,413,{error:'Request too large'});return true}parts.push(chunk)}
  const form=new URLSearchParams(Buffer.concat(parts).toString('utf8'));const bucket=Math.floor(Date.now()/60000);if(bucket!==failureBucket){failureBucket=bucket;failures=0}
  if(failures>=10){respond(res,429,{error:'Too many sign-in attempts'});return true}
  if(form.getAll('username').length!==1||form.getAll('password').length!==1||form.get('username')!=='owner'||!equal(form.get('password'))){failures++;respond(res,401,loginHTML(true),'text/html; charset=utf-8',{'Referrer-Policy':'same-origin'});return true}
  failures=0;for(const [id,at] of sessions)if(at<=Date.now())sessions.delete(id);if(sessions.size>=32)sessions.delete(sessions.keys().next().value);
  const token=randomBytes(32).toString('base64url');sessions.set(hash(token).toString('hex'),Date.now()+ttl);res.writeHead(303,{'Location':'/','Set-Cookie':cookie(token,86400),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();return true;
 }
 return {human,route};
}
