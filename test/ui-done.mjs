import { createRequire } from 'module'; const { chromium } = createRequire('/home/claude/repo/')('playwright'); import pg from 'pg';
const BASE='http://localhost:3000'; let fails=0; const ok=(n,c,d)=>{console.log((c?'PASS ':'FAIL ')+n,c?'':JSON.stringify(d));if(!c)fails++};
const tk=(await (await fetch(BASE+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'admin@test.com',password:'adminpass12'})})).json()).token;
const b=await chromium.launch(),p=await (await b.newContext({viewport:{width:420,height:900}})).newPage(),errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto(BASE);await p.evaluate(t=>localStorage.setItem('t',t),tk);await p.reload();await p.waitForSelector('nav');
await p.evaluate(()=>{S.bt='done';go('bio')});await p.waitForSelector('text=completed');
const tabs=await p.textContent('.tabs');ok('admin sees the completed button first',/^✅ Completed aging & questions/.test(tabs.trim()),tabs);
const tx=await p.textContent('#bio');ok('lists completed work with certificate buttons',/View answer/.test(tx)&&/View certificate/.test(tx)&&/Aging/.test(tx),tx.slice(0,200));
await p.click('button.sm:text-is("Questions")');await p.waitForTimeout(500);const q=await p.textContent('#bio');ok('questions filter hides aging rows',!/View certificate/.test(q),q.slice(0,150));
ok('no js errors',errs.length===0,errs);await b.close();process.exit(fails?1:0)
