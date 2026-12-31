// Run the actual login, install offer and queue locally with synthetic SDK responses.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const {chromium} = createRequire(import.meta.url)('playwright');
const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {supabase} from './services/supabaseClient';
import {AuthContext} from './context/AuthContext';
import Login from './pages/Login';
import Offer from './components/notifications/PhoneInstallOffer';
import Queue from './components/dashboard/COEQueue';
import {startPhoneInstallListener} from './services/phonePushService';
startPhoneInstallListener();
window.client = supabase;
async function login(email,password) {
  const {data,error} = await supabase.auth.signInWithPassword({email,password});
  if (error) return null;
  return data.user;
}
function Sample() {
  const [requests,setRequests] = React.useState([7,3,12,6,2,4,10,1,5,8,11,9].map(i=>({
    id:String(i),employeeName:'Example '+i,dateRequested:new Date(2026,0,i),purpose:'Job'
  })));
  return <AuthContext.Provider value={{user:null,login,forceLogin:login}}>
    <Login/><Offer/>
    <Queue requests={requests} onApprove={r=>setRequests(items=>items.filter(item=>item.id!==r.id))} />
  </AuthContext.Provider>;
}
createRoot(document.getElementById('root')).render(<MemoryRouter><Sample/></MemoryRouter>);`;
const result = await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,format:'iife',write:false,platform:'browser',define:{
    'import.meta.env.VITE_SUPABASE_URL':'"https://fixture.invalid"',
    'import.meta.env.VITE_SUPABASE_ANON_KEY':'"fixture"',
    'import.meta.env.MODE':'"test"'
  }});
const browser=await chromium.launch({executablePath:process.env.TNG_TEST_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
const url='https://fixture.invalid/';
async function open(userAgent,setup) {
  const ctx=await browser.newContext({userAgent,serviceWorkers:'block'});
  ctx.setDefaultTimeout(6000);
  if(setup) await ctx.addInitScript(setup);
  ctx.on('weberror',e=>errors.push(e.error().message));
  await ctx.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script src="/app.js"></script>'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:result.outputFiles[0].text});
    if(path==='/auth/v1/token'){
      if(route.request().postDataJSON().password!=='test-only' && route.request().postDataJSON().refresh_token!=='demo-refresh')return route.fulfill({status:400,json:{error:'invalid_grant',msg:'invalid'}});
      return route.fulfill({json:{user:{id:'sample'},access_token:'demo-access',refresh_token:'demo-refresh',token_type:'bearer',expires_in:3600}});
    }
    if(path==='/auth/v1/logout')return route.fulfill({status:204});
    if(path.startsWith('/rest/'))return route.fulfill({json:{enabled:false}});
    return route.abort();
  });
  return ctx;
}
async function visit(ctx){
  const page=await ctx.newPage();
  await page.goto(url);
  await page.locator('#email').waitFor();
  return page;
}
const session=p=>p.evaluate(async()=>Boolean((await window.client.auth.getSession()).data.session));
const offer=p=>p.locator('section[aria-label="Phone notifications and installation"]');
const phone='Mozilla/5.0 (Linux; Android 16) Chrome/141.0 Mobile Safari/537.36';
try {
  const desktop=await open();
  let p=await visit(desktop);
  assert.equal(await offer(p).count(),0);
  assert.equal(await p.locator('a[href="/install"]').count(),0);
  const names=()=>p.locator('tbody tr td:first-child').allTextContents();
  assert.deepEqual(await names(),Array.from({length:10},(_,i)=>'Example '+(12-i)));
  assert.equal(await p.getByText('View all COE requests').getAttribute('href'),'/employees/coe/requests');
  await p.getByRole('button',{name:'Approve'}).first().click();
  assert.equal((await names()).at(-1),'Example 2');
  await p.locator('#email').fill('example@example.invalid');
  await p.getByLabel('Remember me').check();
  const submit=async password=>{
    await p.locator('#password').fill(password);
    await p.getByRole('button',{name:'Sign In',exact:true}).click();
    await p.waitForFunction(()=>!document.querySelector('button[type="submit"]').disabled);
  };
  await submit('incorrect');
  assert.equal(await p.evaluate(()=>localStorage.length),0);
  await submit('test-only');
  assert.equal(await session(p),true);
  assert.equal(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('test-only')),false);
  await p.close();
  p=await visit(desktop);
  assert.equal(await session(p),true);
  await p.evaluate(()=>window.client.auth.signOut());
  await p.reload();
  assert.equal(await session(p),false);
  assert.equal(await p.locator('#email').inputValue(),'example@example.invalid');
  assert.equal(await p.getByLabel('Remember me').isChecked(),true);
  assert.equal(await p.locator('#password').inputValue(),'');
  await p.getByLabel('Remember me').uncheck();
  await submit('test-only');
  assert.equal(await p.evaluate(async()=>!(await window.client.auth.refreshSession()).error),true);
  await p.reload();
  assert.equal(await session(p),true);
  assert.equal(await p.evaluate(()=>localStorage.length),0);
  await p.close();
  p=await visit(desktop);
  assert.equal(await session(p),false);
  assert.equal(await p.locator('#email').inputValue(),'');
  const android=await visit(await open(phone));
  await offer(android).waitFor();
  await android.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
  await offer(android).waitFor({state:'hidden'});
  await android.reload();
  await android.locator('#email').waitFor();
  assert.equal(await offer(android).count(),0);
  assert.equal(await android.locator('a[href="/install"]').count(),0);
  const safari=await visit(await open('iPhone Mobile Safari'));
  await offer(safari).waitFor();
  await safari.getByText(/Already installed/).click();
  await offer(safari).waitFor({state:'hidden'});
  for(const ctx of [
    await open('iPad Mobile Safari'),
    await open('Android 14 Tablet Safari'),
    await open('iPhone Mobile Safari',()=>Object.defineProperty(navigator,'standalone',{value:true})),
    await open(phone,()=>Object.defineProperty(navigator,'getInstalledRelatedApps',{value:async()=>[{platform:'webapp',url:location.origin+'/manifest.webmanifest'}]}))
  ]){
    const page=await visit(ctx);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await offer(page).count(),0);
    assert.equal(await page.locator('a[href="/install"]').count(),0);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: remembered and tab-only sessions, rejection, sign-out, no password saved, desktop/tablet, Android, iPhone, installed and hidden offers, latest ten and queue refill.');
}finally{await browser.close();}
