// Xanax Duel - Node 18+, no packages. Env: TORN_KEY, ADMIN_PASS, or DEMO=1
const http=require('http'),fs=require('fs'),crypto=require('crypto');
const {TORN_KEY,ADMIN_PASS,DEMO,PORT=3000}=process.env;
const XANAX=206,STAKE=3,PRIZE=5,TURN=(DEMO&&+process.env.TURN_MS)||180000;
const path=require('path');
const DIR=process.env.DATA_DIR||'.';
if(DEMO&&process.env.RAILWAY_ENVIRONMENT)throw new Error('Remove DEMO: it gives free entries');
if(!DEMO&&(ADMIN_PASS||'').length<12)throw new Error('Set ADMIN_PASS to at least 12 characters');
const file=path.join(DIR,DEMO?'demo.json':'state.json');
let S=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{since:Math.floor(Date.now()/1000),seen:{},sessions:{},queue:[],matches:[],payouts:[]};
S.log=S.log||[];
S.codes=S.codes||{};S.mode=S.mode||{}; // codes: player id -> permanent friend code. mode: chosen for the next game
const ABC='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function codeFor(id){
  while(!S.codes[id]){const c=Array.from({length:6},()=>ABC[crypto.randomInt(ABC.length)]).join('');if(!Object.values(S.codes).includes(c))S.codes[id]=c}
  return S.codes[id];
}
// can two waiting players be matched?
function fits(a,b){
  const x=S.mode[a],y=S.mode[b];
  if(!x||!y||x.type!==y.type)return false;
  if(x.type==='public')return true;
  return (x.friend===b&&(!y.friend||y.friend===a))||(y.friend===a&&!x.friend);
}
const log=(event,id,info='')=>S.log.push({t:Date.now(),event,id,info});
let backedUp=0;
const backup=()=>{if(fs.existsSync(file)){fs.mkdirSync(path.join(DIR,'backups'),{recursive:true});fs.copyFileSync(file,path.join(DIR,'backups',new Date().toISOString().slice(0,13)+'.json'))}};
const hits=new Map(),tooMany=(k,max)=>{const now=Date.now(),a=(hits.get(k)||[]).filter(t=>now-t<60000);a.push(now);hits.set(k,a.slice(-max-1));return a.length>max};
const save=()=>{fs.writeFileSync(file+'.tmp',JSON.stringify(S));fs.renameSync(file+'.tmp',file)};
// after a restart, give everyone their time back
for(const m of S.matches)if(!m.done)m.due=Date.now()+TURN;
for(const q of S.queue)q.at=Date.now();
const seenAt={},online=id=>Date.now()-(seenAt[id]||0)<15000;
const pay=(id,qty,why)=>{S.payouts.push({n:S.payouts.length,id,qty,why,paid:false});log('owed',id,qty+' Xanax, '+why)};
const active=id=>S.matches.find(m=>!m.done&&m.p.includes(id));

function deposit(id,qty){
  log('received',id,qty+' Xanax');
  if(qty!==STAKE||active(id)||S.queue.some(q=>q.id===id))return pay(id,qty,'refund: wrong amount or already in');
  S.queue.push({id,at:Date.now()});
}
let polling=false;
async function poll(){
  if(polling)return;polling=true;
  try{
    const all={};let to='';
    for(let page=0;page<20;page++){
      const r=await (await fetch(`https://api.torn.com/user/?selections=log&log=4103&from=${S.since}${to}&key=${TORN_KEY}`,{signal:AbortSignal.timeout(8000)})).json();
      if(r.error)throw new Error('Torn API: '+r.error.error);
      const rows=Object.entries(r.log||{});Object.assign(all,r.log||{});
      if(rows.length<100)break;
      to='&to='+Math.min(...rows.map(x=>x[1].timestamp));
    }
    for(const [key,e] of Object.entries(all).sort((a,b)=>a[1].timestamp-b[1].timestamp)){
      if(S.seen[key]||e.log!==4103||e.timestamp<S.since)continue;
      const qty=Object.values(e.data?.items||{}).filter(i=>i.id===XANAX).reduce((n,i)=>n+i.qty,0);
      if(qty)deposit(Number(e.data.sender),qty);
      S.seen[key]=1;
    }
    S.since=Math.max(S.since,...Object.values(all).map(e=>e.timestamp-600));
    save();
  }catch(e){console.log('Poll failed:',e.message)}
  polling=false;
}
function finish(m,winner){
  m.done=true;m.winner=winner;log('match '+m.id+' ended',winner||0,m.p.join(' v '));
  if(winner)pay(winner,PRIZE,'winner');else m.p.forEach(id=>pay(id,STAKE,'refund: no picks'));
}
function tick(){
  for(const q of S.queue.filter(q=>Date.now()-q.at>1800000&&!online(q.id))){S.queue=S.queue.filter(x=>x!==q);delete S.mode[q.id];pay(q.id,STAKE,'refund: left waiting')}
  const ready=S.queue.filter(q=>online(q.id));
  while(ready.length){
    const first=ready.shift(),i=ready.findIndex(q=>fits(first.id,q.id));
    if(i<0)continue;
    const pair=[first,ready.splice(i,1)[0]];
    for(const q of pair)delete S.mode[q.id];
    S.queue=S.queue.filter(q=>!pair.includes(q));
    S.matches.push({id:S.matches.length,p:pair.map(q=>q.id),picks:{},score:{},last:null,round:1,due:Date.now()+TURN});
  }
  for(const m of S.matches.filter(m=>!m.done&&Date.now()>m.due))
    finish(m,m.p.find(id=>m.picks[id])||null);
  save();
}
function pick(m,id,move){
  if(!['rock','paper','scissors'].includes(move)||m.picks[id])return;
  m.picks[id]=move;
  const [a,b]=m.p,x=m.picks[a],y=m.picks[b];
  if(!x||!y)return;
  const beats={rock:'scissors',paper:'rock',scissors:'paper'};
  const w=x===y?null:beats[x]===y?a:b;
  if(w)m.score[w]=(m.score[w]||0)+1;
  m.last={round:m.round,picks:m.picks,winner:w};
  m.picks={};m.round++;m.due=Date.now()+TURN;
  if(w&&m.score[w]===2)finish(m,w);
}
function view(me){
  const m=[...S.matches].reverse().find(m=>m.p.includes(me.id));
  const queued=S.queue.some(q=>q.id===me.id);
  const mode=S.mode[me.id];
  const out={me,demo:!!DEMO,paid:queued,code:codeFor(me.id),mode:mode?.type||null,
    friend:mode?.friend?Object.values(S.sessions).find(s=>s.id===mode.friend)?.name||S.codes[mode.friend]:null,
    state:m&&(!m.done||!me.cleared?.includes(m.id))&&!queued?'match':!mode?'home':queued?'waiting':'pay'};
  if(out.state==='match'){
    const foe=m.p.find(i=>i!==me.id);
    out.match={id:m.id,round:m.round,foe:Object.values(S.sessions).find(s=>s.id===foe)?.name||foe,
      mine:m.score[me.id]||0,theirs:m.score[foe]||0,picked:m.picks[me.id]||null,done:!!m.done,
      won:m.winner===me.id,refunded:m.done&&!m.winner,left:Math.max(0,Math.ceil((m.due-Date.now())/1000)),
      last:m.last&&{round:m.last.round,you:m.last.picks[me.id],them:m.last.picks[foe],result:!m.last.winner?'draw':m.last.winner===me.id?'win':'lose'}};
  }
  return out;
}
const body=req=>new Promise(res=>{let d='';req.on('data',c=>{d+=c;if(d.length>2000)req.destroy()});req.on('end',()=>{try{res(JSON.parse(d||'{}'))}catch{res({})}})});

http.createServer((req,res)=>handle(req,res).catch(e=>{console.log(e.message);res.writeHead(500);res.end('{}')})).listen(PORT,()=>console.log('Running on http://localhost:'+PORT));
async function handle(req,res){
  const send=(o,c=200)=>{res.writeHead(c,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(o))};
  const url=req.url.split('?')[0];
  res.setHeader('x-frame-options','DENY');res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');
  if(req.method==='GET'&&(url==='/'||url==='/admin')){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(__dirname+(url==='/'?'/index.html':'/admin.html')))}
  if(req.method!=='POST')return send({},404);
  const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',').pop().trim();
  if((url==='/api/login'||url==='/api/admin')&&tooMany(url+ip,20))return send({error:'Too many tries. Wait a minute.'},429);
  const b=(await body(req))||{};
  if(url==='/api/admin'){
    if(!ADMIN_PASS||b.pass!==ADMIN_PASS)return send({error:'Wrong password'},403);
    if(Array.isArray(b.paid))for(const n of b.paid){const p=S.payouts.find(p=>p.n===n&&!p.paid);if(p){p.paid=true;log('marked sent',p.id,p.qty+' Xanax')}}
    save();
    return send({payouts:S.payouts.filter(p=>!p.paid),waiting:S.queue.map(q=>q.id),playing:S.matches.filter(m=>!m.done).map(m=>m.p),log:S.log.slice(-200).reverse()});
  }
  if(url==='/api/login'){
    let id,name=String(b.key||'').trim().slice(0,40);
    if(DEMO)id=parseInt(crypto.createHash('md5').update(name).digest('hex').slice(0,6),16);
    else{
      const r=await fetch('https://api.torn.com/user/?selections=basic&key='+encodeURIComponent(name)).then(r=>r.json()).catch(()=>({}));
      id=r.player_id;name=r.name;
    }
    if(!id||!name)return send({error:'That key did not work. Copy it again and retry.'},400);
    for(const [t,s] of Object.entries(S.sessions))if(Date.now()-s.at>86400000)delete S.sessions[t];
    const token=crypto.randomBytes(24).toString('hex');
    S.sessions[token]={id,name,cleared:[],at:Date.now()};log('login',id,name);save();return send({token});
  }
  const me=Object.hasOwn(S.sessions,b.token)&&Date.now()-S.sessions[b.token].at<86400000?S.sessions[b.token]:null;
  if(!me)return send({error:'Please log in again'},401);
  if(url==='/api/logout'){delete S.sessions[b.token];save();return send({})}
  seenAt[me.id]=Date.now();
  const m=active(me.id);
  if(url==='/api/mode'&&!m){
    if(!b.type)delete S.mode[me.id];
    else if(b.type==='public')S.mode[me.id]={type:'public'};
    else if(b.type==='friend'){
      const code=String(b.code||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
      const friend=code?Number(Object.keys(S.codes).find(id=>S.codes[id]===code)):null;
      if(code&&!friend)return send({error:'No player has that code. Check it with your friend.'},400);
      if(friend===me.id)return send({error:'That is your own code. Enter your friend\'s code.'},400);
      S.mode[me.id]={type:'friend',friend};
    }
    // opening a finished match screen is no longer needed once they choose again
    for(const d of S.matches)if(d.done&&d.p.includes(me.id)&&!me.cleared.includes(d.id))me.cleared.push(d.id);
  }
  if(url==='/api/pick'&&m&&b.id===m.id&&b.round===m.round)pick(m,me.id,b.move);
  if(url==='/api/again'){const d=S.matches.find(x=>x.id===b.id&&x.done);if(d)me.cleared.push(d.id)}
  if(url==='/api/refund'){const q=S.queue.find(q=>q.id===me.id);if(q){S.queue=S.queue.filter(x=>x!==q);delete S.mode[me.id];pay(me.id,STAKE,'refund: left waiting room')}}
  if(url==='/api/demo-pay'&&DEMO)deposit(me.id,STAKE);
  tick();send(view(me));
}
if(!DEMO){if(!TORN_KEY)throw new Error('Set TORN_KEY');poll();setInterval(poll,10000)}
setInterval(tick,2000);
if(!backedUp){backup();setInterval(backup,3600000)}
