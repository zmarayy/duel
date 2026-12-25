// Smoke test: node test.js
const {spawn}=require('child_process'),fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'duel-')),wait=t=>new Promise(r=>setTimeout(r,t));
function start(env,args=[]){return spawn(process.execPath,[...args,path.join(__dirname,'server.js')],{cwd:dir,env:{...process.env,ADMIN_PASS:env.DEMO?'pw':'long-test-password',...env},stdio:'inherit'})}
(async()=>{
  let srv=start({DEMO:'1',PORT:'3911',TURN_MS:'1500'});await wait(700);
  const post=async(p,d,port=3911)=>{const r=await fetch(`http://localhost:${port}/api/${p}`,{method:'POST',body:JSON.stringify(d)});return{code:r.status,...await r.json()}};
  const enter=async token=>{await post('mode',{token,type:'public'});return post('demo-pay',{token})};
  try{
    const a=(await post('login',{key:'a'})).token,b=(await post('login',{key:'b'})).token;
    await enter(a);assert.equal((await post('state',{token:a})).state,'waiting');
    await post('refund',{token:a});assert.equal((await post('state',{token:a})).state,'home');
    await enter(a);await enter(a);let s=await enter(b);assert.equal(s.state,'match');
    const id=s.match.id;
    for(const round of [1,2]){
      await post('pick',{token:a,move:'rock',id,round:round+5});await post('pick',{token:a,move:'dynamite',id,round});
      await post('pick',{token:a,move:'rock',id,round});await post('pick',{token:a,move:'paper',id,round});
      assert.equal((await post('state',{token:b})).match.last?.them,round>1?'rock':undefined,'pick leaked');
      await post('pick',{token:b,move:'scissors',id,round});
    }
    s=await post('state',{token:a});assert(s.match.done&&s.match.won);
    await post('again',{token:a,id});await post('again',{token:b,id});
    await enter(a);s=await enter(b);
    await post('pick',{token:b,move:'paper',id:s.match.id,round:1});await wait(3000);
    assert((await post('state',{token:b})).match.won,'timeout');
    assert.equal((await post('state',{token:'__proto__'})).code,401);
    assert.equal((await post('admin',{pass:'no'})).code,403);
    let owed=(await post('admin',{pass:'pw'})).payouts;assert.equal(owed.length,4,'double entry must be refunded, not paired');
    await post('admin',{pass:'pw',paid:[owed[3].n,owed[3].n,999]});
    owed=(await post('admin',{pass:'pw',paid:[owed[0].n]})).payouts;assert.equal(owed.length,2);
    let last;for(let n=0;n<25;n++)last=await post('admin',{pass:'guess'+n});assert.equal(last.code,429,'password spam');
    srv.kill();await wait(300);
    // friend games, on a fresh server
    fs.rmSync(path.join(dir,'demo.json'));
    srv=start({DEMO:'1',PORT:'3913'});await wait(700);
    const p=(u,d)=>post(u,d,3913),join=async k=>(await p('login',{key:k})).token;
    const h=await join('host'),f=await join('friend'),r=await join('random'),u=await join('undecided');
    const code=(await p('state',{token:h})).code;
    assert.equal(code.length,6);assert.notEqual(code,(await p('state',{token:f})).code,'codes must be unique');
    assert.equal((await p('state',{token:h})).code,code,'code must not change');
    assert.equal((await p('mode',{token:f,type:'friend',code:'ZZZZZZZ'})).code,400);
    assert.equal((await p('mode',{token:h,type:'friend',code})).code,400,'own code');
    assert.equal((await p('demo-pay',{token:u})).state,'home','paid without choosing must not be matched');
    await p('mode',{token:h,type:'friend'});assert.equal((await p('demo-pay',{token:h})).state,'waiting');
    await p('mode',{token:r,type:'public'});assert.equal((await p('demo-pay',{token:r})).state,'waiting','random joined a friend game');
    await p('mode',{token:f,type:'friend',code:code.toLowerCase()});
    assert.equal((await p('demo-pay',{token:f})).state,'match');
    assert.equal((await p('state',{token:h})).match.foe,'friend');
    assert.equal((await p('state',{token:r})).state,'waiting');
    assert.equal((await p('mode',{token:u,type:'public'})).state,'match','public players should pair');
    srv.kill();await wait(300);fs.rmSync(path.join(dir,'demo.json'));
    // live mode with a fake Torn API: one good deposit, one wrong amount, repeated polls
    fs.writeFileSync(path.join(dir,'mock.js'),`const real=fetch;const t=Math.floor(Date.now()/1000)+5;
      const e=(sender,qty)=>({log:4103,timestamp:t,data:{sender,items:[{id:206,qty}]}});
      global.fetch=(u,o)=>String(u).includes('torn.com')?Promise.resolve({json:async()=>({log:{x:e(11,3),y:e(22,2)}})}):real(u,o);`);
    srv=start({DEMO:'',TORN_KEY:'fake',PORT:'3912'},['-r',path.join(dir,'mock.js')]);await wait(12000);
    const st=JSON.parse(fs.readFileSync(path.join(dir,'state.json')));
    assert.equal(st.queue.length,1);assert.equal(st.payouts.length,1);assert.equal(st.payouts[0].qty,2);
    console.log('ALL TESTS PASSED');
  }catch(e){console.log('FAILED:',e.message);process.exitCode=1}
  srv.kill();
})();
