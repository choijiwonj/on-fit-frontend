// Optional: npm install --no-save playwright, then node tests/demo-browser.cjs
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const python=process.env.ONFIT_PYTHON||'python';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'onfit-demo-e2e-'));
const database=path.join(directory,'test.sqlite3');
let backend,frontend,browser;
const startBackend=()=>spawn(python,['-m','backend','--port','8104','--database',database],{stdio:'ignore'});
async function ready(url){for(let i=0;i<80;i++){try{if((await fetch(url)).ok)return;}catch{}await new Promise(resolve=>setTimeout(resolve,100));}throw new Error('Server not ready: '+url);}
async function stop(process){if(!process||process.exitCode!==null)return;await new Promise(resolve=>{process.once('exit',resolve);process.kill();});}
(async()=>{try{
  backend=startBackend();await ready('http://127.0.0.1:8104/api/health');
  frontend=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:'5174',ONFIT_API_URL:'http://127.0.0.1:8104'},stdio:'ignore'});await ready('http://127.0.0.1:5174/api/health');
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=400)console.log('API error',r.status(),r.url());});const errors=[];page.on('pageerror',error=>errors.push(error.message));
  async function go(route){console.log('Checking',route);await page.goto('http://127.0.0.1:5174/?screen='+encodeURIComponent(route)+'#/'+route);await page.waitForFunction(()=>document.documentElement.dataset.backend==='connected'&&!document.querySelector('#app').inert);}
  const read=async()=>fetch('http://127.0.0.1:8104/api/state').then(r=>r.json());
  await go('member/survey');
  await page.locator('[name=name]').fill('서버 테스트 회원');await page.locator('[name=age]').fill('29');await page.locator('[name=phone]').fill('010-0000-0000');await page.locator('[name=goal]').fill('체력 개선');await page.locator('[name=consent]').check();
  await page.getByRole('button',{name:'설문 제출',exact:true}).click();await page.waitForURL('**#/member/survey-done');
  await go('owner/registration');await page.locator('.split').filter({hasText:'서버 테스트 회원'}).getByRole('link',{name:'상담 정보 입력'}).click();await page.locator('#consult-form').waitFor();await page.getByRole('button',{name:'회원 등록',exact:true}).click();await page.waitForURL('**#/owner/detail/**');await page.waitForFunction(()=>document.querySelector('h1')?.textContent.includes('서버 테스트 회원'));assert.equal((await read()).state.members.find(m=>m.name==='서버 테스트 회원').status,'active');
  await go('owner/template');await page.locator('[name=newQuestion]').fill('추가 확인 사항');await page.locator('[name=newRequired]').selectOption('필수');await page.getByRole('button',{name:'양식 저장',exact:true}).click();await page.waitForURL('**#/owner/template-done');await go('member/survey');assert.equal(await page.getByLabel('추가 확인 사항 · 필수').count(),1);
  await go('trainer/review');const previous=(await read()).state.publishedFeedback.text;
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/feedback')&&r.request().method()==='PATCH');await page.locator('[name=feedback]').fill('서버에서 검토한 피드백입니다.');await saved;assert.equal((await read()).state.publishedFeedback.text,previous);
  await page.locator('[name=reviewed]').check();const published=page.waitForResponse(r=>r.url().endsWith('/api/feedback/publish'));await page.getByRole('button',{name:/회원에게 전달/}).click();await published;await go('member/feedback');assert.equal(await page.locator('.pre-line').textContent(),'서버에서 검토한 피드백입니다.');
  await go('member/character');assert.equal(await page.locator('[data-color=blue]').getAttribute('aria-disabled'),'true');
  await go('member/exercise');await page.getByRole('button',{name:'런지 완료하기',exact:true}).click();await page.getByRole('dialog').waitFor();await page.locator('.level-outfit-unlock').click();await page.waitForURL('**#/member/character');await page.locator('[data-color=blue]').click();await page.waitForFunction(()=>document.querySelector('.character-image')?.src.endsWith('/blue.png'));assert.equal((await read()).growth.xp,50);
  await go('member/meal');await page.locator('#meal-photo').setInputFiles('assets/characters/lime.png');const mealSaved=page.waitForResponse(r=>r.url().endsWith('/api/meals')&&r.request().method()==='POST');await page.getByRole('button',{name:'이 식단 제출하기'}).click();await mealSaved;await page.locator('.saved-meal img').waitFor();await go('member/meal');await page.locator('.saved-meal img').evaluate(el=>el.decode());
  await go('trainer/upload');const videoSaved=page.waitForResponse(r=>r.url().endsWith('/api/videos')&&r.request().method()==='POST');await page.locator('#batch-videos').setInputFiles({name:'test-workout.mp4',mimeType:'video/mp4',buffer:Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypisom'),Buffer.alloc(30)])});await videoSaved;await page.locator('#batch-list').getByRole('heading',{name:'test-workout.mp4'}).waitFor();
  await go('trainer/timeline');await page.getByRole('button',{name:'회원 정보',exact:true}).click();await page.locator('#coach-memo').fill('서버에 저장할 회원 메모');const memoSaved=page.waitForResponse(r=>r.url().endsWith('/api/coach-memo'));await page.getByRole('button',{name:'메모 저장',exact:true}).click();await memoSaved;assert.equal((await read()).state.coachMemo,'서버에 저장할 회원 메모');
  const second=await browser.newContext();const secondPage=await second.newPage();await secondPage.goto('http://127.0.0.1:5174/#/member/home');await secondPage.waitForFunction(()=>document.documentElement.dataset.backend==='connected');assert.match(await secondPage.locator('.home-character-card img').getAttribute('src'),/blue/);await second.close();
  await stop(backend);backend=startBackend();await ready('http://127.0.0.1:8104/api/health');const restored=await read();assert.equal(restored.state.meals.length,1);assert.equal(restored.state.videos.length,1);assert.equal(restored.state.publishedFeedback.text,'서버에서 검토한 피드백입니다.');assert.equal(restored.state.highestCharacterLevel,2);
  assert.equal((await fetch('http://127.0.0.1:5174/.git/config')).status,404);assert.equal((await fetch('http://127.0.0.1:5174/.data/onfit.sqlite3')).status,404);
  assert.deepEqual(errors,[]);console.log('Full-stack browser checks passed: survey, registration, template, draft/publication, XP/unlock, photo/video, memo, two browsers, restart persistence, private files.');
}finally{if(browser)await browser.close();await stop(frontend);await stop(backend);}})().catch(error=>{console.error(error);process.exitCode=1;});
