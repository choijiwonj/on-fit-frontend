import {load,escape as e,registerMember,characterGrowth,outfits,isOutfitUnlocked,updateOutfitUnlocks} from './store.js';
import * as V from './views.js';
import * as M from './mobile-views.js';
import {clearGrowthEffects,showGrowthReward} from './growth-effects.js';
import {connectBackend,refreshStoredVideos} from './backend-ui.js';
const app=document.querySelector('#app');
let state=load(localStorage), route=[], calendarMonth=9, calendarYear=2026, objectUrls=[], pendingHomeReward=null;
let demoConfig={};
const save=()=>{try{localStorage.setItem('onfit-v1',JSON.stringify(state));return true;}catch{toast('저장 공간이 부족합니다. 브라우저 저장 설정을 확인하세요.');return false;}};
function toast(message){const el=document.querySelector('#toast');el.textContent=message;el.classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('visible'),3500);}
const roleName=role=>({owner:'관장',trainer:'트레이너',member:'회원'}[role]);
function render(){clearGrowthEffects();objectUrls.forEach(URL.revokeObjectURL);objectUrls=[];route=(location.hash.slice(2)||'trainer/dashboard').split('/');let [role,page,id]=route;if(!['owner','trainer','member'].includes(role)){location.hash='/trainer/dashboard';return;}let content='';const m=state.members.find(m=>m.id===id);
  if(page==='registration')content=V.registrationHome(role,state);
  else if(page==='share')content=V.share(role);
  else if(page==='survey')content=V.survey(state);
  else if(page==='survey-done')content=V.complete('설문 제출 완료','설문이 전달됐습니다. 상담 시 입력한 내용을 함께 확인할게요.',V.link('회원 홈으로','member/home'));
  else if(page==='consult'&&m)content=V.consult(role,m);
  else if(page==='members')content=V.memberList(role,state);
  else if(page==='detail'&&m)content=V.memberDetail(role,m);
  else if(page==='template')content=M.ownerTemplate(state);
  else if(page==='template-done')content=V.complete('설문 양식 저장 완료','저장한 양식이 신규 회원 설문에 적용됐습니다.',V.link('회원 관리로','owner/registration',true)+V.link('회원용 설문 미리보기','member/survey'));
  else if(page==='timeline')content=V.timeline(state);
  else if(page==='upload')content=V.heading('수업 영상 올리기','김민지 회원 · 같은 수업의 영상을 한 번에 선택하세요.')+V.card(`<label class="upload">${V.icon('upload')}<b>영상 여러 개 선택하기</b><input type="file" id="batch-videos" accept="video/*" multiple></label><div id="batch-list"><p>선택된 영상이 없습니다.</p></div><p class="help">선택한 파일은 이 브라우저에서만 미리봅니다. 실제 업로드와 AI 분석에는 서버 연결이 필요합니다.</p><div class="actions">${V.link('예시 피드백 검토','trainer/review',true)}${V.link('회원으로 돌아가기','trainer/timeline',true)}</div>`);
  else if(page==='review'||page==='meal-review')content=V.review(state,page==='meal-review');
  else if(page==='coaches')content=V.coaches();
  else if(page==='home')content=V.memberHome(state);
  else if(page==='exercise')content=V.exercise(state);
  else if(page==='meal')content=V.meal(state);
  else if(page==='feedback')content=V.memberFeedback(state);
  else if(page==='history')content=V.history();
  else if(page==='character')content=V.character(state);
  else if(page==='schedule')content=V.heading('수업 일정','회원별 수업 일정을 확인하세요.')+V.card('<h3>오늘의 수업</h3><p>14:00 이준호 · 상체 루틴</p><p>16:00 김민지 · 하체 & 코어</p><p>17:00 정수빈 · 전신 운동</p>');
  else if(page==='report')content=V.heading('성과 리포트','이번 주 관리 현황')+V.card('<h3>주간 수행률 78%</h3><progress value="78" max="100"></progress><p>지난주 대비 +6%p</p><p>운동 기록 21건 · 식단 기록 35건 · 피드백 18건</p>');
  else if(page==='dashboard')content=V.dashboard(role,state);
  else content=V.complete('화면을 찾을 수 없습니다.','메뉴에서 다시 이동해 주세요.',V.link('홈으로',role+(role==='member'?'/home':'/dashboard')));
  if(role==='trainer'){if(page==='dashboard')content=M.trainerHome();else if(page==='timeline')content=M.trainerTimeline(state);else if(page==='queue')content=M.trainerQueue();else if(page==='upload')content=M.trainerUpload();else if(page==='review'||page==='meal-review')content=M.trainerReview(state,page==='meal-review');}
  if(role==='member'&&page==='home')content=M.memberHome(state);
  if(page==='survey-done')content=V.heading('설문을 제출했어요','상담자가 응답을 확인한 뒤 회원 등록을 진행합니다.')+V.card('<h3>상담을 기다려 주세요</h3><p>이용권과 PT 일정은 상담할 때 함께 정해요.</p>');
  if(page==='template-done')content=V.heading('설문 양식을 저장했어요','앞으로 새로 전달하는 설문에 변경한 양식이 적용됩니다.')+V.card('<h3>'+e(state.template.title)+'</h3><p>저장 완료</p>')+'<div class="actions end">'+V.link('회원 관리로 이동','owner/registration')+'</div>';
  if(demoConfig.publicDemo)content='<aside class="public-demo-note">체험용 데모 · 예시 정보만 입력해 주세요.<small>방문자별 데이터 · 파일 업로드 최대 3MB</small></aside>'+content;
  const mobile=(role==='member'&&!['survey','survey-done'].includes(page))||role==='trainer';const standalone=['registration','share','consult','members','detail','template','template-done'].includes(page);
  document.body.className=mobile?'member-mode '+role+'-mode':standalone||role==='member'?'form-mode '+(role==='member'?'survey-mode':''):'workspace-mode';
  const switcher=`<details class="role-switch"><summary aria-label="역할 전환">•••</summary><div>${['member','trainer','owner'].map(r=>`<a href="#/${r}/${r==='member'?'home':'dashboard'}" class="${role===r?'active':''}">${roleName(r)}</a>`).join('')}</div></details>`;
  const titles={exercise:'운동 기록',meal:'식단 기록',feedback:'피드백 상세',history:'나의 기록',character:'캐릭터 꾸미기',timeline:'회원 상세',upload:'수업 영상 올리기',review:'AI 초안 검토','meal-review':'식단 검토',registration:'신규 회원 등록',share:'설문 전달',consult:'상담 및 회원 등록',members:'담당 회원',detail:'회원 상세',schedule:'수업 일정',report:'성과 리포트',queue:'검토 대기'};
  const home=role==='member'?'home':'dashboard';
  app.innerHTML=mobile?`<div class="mobile-shell page-${page}"><div class="status-bar"><b>9:41</b>${switcher}</div><header class="mobile-header">${page===home?`<a href="#/${role}/${home}" class="logo">ON<span>—</span>FIT</a>${role==='trainer'?V.badge('코치'):''}<button class="icon-button" aria-label="알림" data-action="notifications">${V.icon('bell')}</button>`:`<a class="icon-button" href="#/${role}/${home}" aria-label="홈으로">${V.icon('back')}</a><h2>${titles[page]||'ON—FIT'}</h2>`}</header><main class="mobile-content">${content}</main>${page==='character'?'<div class="home-indicator"></div>':mobileNav(page,role)}</div>`:standalone||role==='member'?`<main class="form-shell"><div class="brand-line"><a class="logo lime" href="#/${role}/${home}">ON—FIT</a><b>${role==='member'?'신규 회원':roleName(role)}</b>${switcher}</div>${content}</main>`:`${switcher}${sidebar(role,page)}<div class="workspace"><header class="topbar"><b>온핏 강남점</b><div><small>2026. 10. 15 (목)</small><button class="icon-button" aria-label="알림" data-action="notifications">${V.icon('bell')}</button></div></header><main class="workspace-content">${content}</main></div>`;
  if(page==='history')drawCalendar();
  const memo=document.querySelector('#coach-memo');if(memo&&state.coachMemo)memo.value=state.coachMemo;
  refreshStoredVideos(state);
  document.title=`${document.querySelector('h1')?.textContent||'ON—FIT'} · ON-FIT`;
  if(role==='member'&&page==='home'&&pendingHomeReward){const reward=pendingHomeReward;pendingHomeReward=null;showGrowthReward(reward,{levelDialog:false});}
}
function sidebar(role,page){const items=role==='owner'?[['chart','센터 현황','dashboard'],['users','회원 관리','registration'],['users','코치 관리','coaches'],['calendar','수업 일정','schedule']]:[['home','관리 대시보드','dashboard'],['users','담당 회원','timeline'],['record','검토 대기 · 08','review'],['chart','성과 리포트','report']];return `<aside class="sidebar"><a class="logo" href="#/${role}/dashboard">ON<span>—</span>FIT</a><small>${role==='owner'?'CENTER':'TRAINER'} WORKSPACE</small><nav>${items.map(([i,t,p])=>`<a href="#/${role}/${p}" class="${p===page?'active':''}">${V.icon(i)}${t}</a>`).join('')}</nav><div class="profile">${V.avatar(role==='owner'?'정':'박')}<div><b>${role==='owner'?'정지원 관장':'박지훈 트레이너'}</b><small>ON-FIT 프리미엄</small></div></div></aside>`;}
function mobileNav(page,role){const items=role==='trainer'?[['dashboard','home','홈'],['timeline','users','회원'],['upload','video','업로드'],['schedule','calendar','일정']]:[['home','home','홈'],['exercise','record','운동'],['meal','meal','식단'],['feedback','message','피드백']];return '<nav class="mobile-nav" aria-label="'+roleName(role)+' 메뉴">'+items.map(([p,i,t])=>`<a href="#/${role}/${p}" class="${p===page||(p==='upload'&&page==='review')?'active':''}">${V.icon(i)}<span>${t}</span></a>`).join('')+'<i></i></nav>';}
function drawCalendar(){const first=new Date(calendarYear,calendarMonth,1),days=new Date(calendarYear,calendarMonth+1,0).getDate();document.querySelector('#calendar-title').textContent=`${calendarYear}년 ${calendarMonth+1}월`;document.querySelector('#calendar').innerHTML='월화수목금토일'.split('').map(s=>`<small>${s}</small>`).join('')+Array.from({length:(first.getDay()+6)%7},()=>'<span></span>').join('')+Array.from({length:days},(_,i)=>`<button data-action="calendar-day" class="${i===14?'active':''}">${i+1}</button>`).join('');}
document.addEventListener('click',async event=>{const target=event.target.closest('[data-action]');if(!target)return;const action=target.dataset.action;const role=route[0];
  if(action==='copy'){const input=document.querySelector('#share-link');try{await navigator.clipboard.writeText(input.value);toast('공유 링크를 복사했습니다.');}catch{input.select();toast('선택된 링크를 Ctrl+C로 복사해 주세요.');}}
  if(action==='mobile-tab'){document.querySelectorAll('[data-action="mobile-tab"]').forEach(b=>b.classList.toggle('active',b===target));document.querySelector('#mobile-timeline').innerHTML=M.trainerRecords(target.dataset.tab,state);}
  if(action==='queue-filter'){document.querySelectorAll('[data-action="queue-filter"]').forEach(b=>b.classList.toggle('active',b===target));document.querySelectorAll('[data-queue-kind]').forEach(row=>row.hidden=target.dataset.kind!=='all'&&row.dataset.queueKind!==target.dataset.kind);}
  if(action==='retry-upload'){document.querySelector('#upload-state-2').textContent='업로드 완료';target.remove();toast('영상 업로드를 완료했어요.');}
  if(action==='review-tab'){document.querySelectorAll('[data-action="review-tab"]').forEach(b=>b.classList.toggle('active',b===target));document.querySelector('[name="title"]').value=['스쿼트','레그 프레스','플랭크'][Number(target.dataset.index)];}
  if(action==='notifications')toast(state.feedbackSent?'새 피드백이 도착했습니다.':'새로운 알림이 없습니다.');
  if(action==='exercise'){
    const index=Number(target.dataset.index);
    if(!Number.isInteger(index)||index<0||index>=state.exercise.length)return;
    const before=characterGrowth(state);
    const previousHighest=state.highestCharacterLevel;
    state.exercise[index]=!state.exercise[index];
    const unlocked=updateOutfitUnlocks(state);
    if(!save()){state.exercise[index]=!state.exercise[index];state.highestCharacterLevel=previousHighest;return;}
    const after=characterGrowth(state);
    const reward=state.exercise[index]?{before,after,outfit:state.outfit,unlocked}:null;
    pendingHomeReward=reward;
    render();
    if(reward){document.querySelector('#toast').classList.remove('visible');showGrowthReward(reward);}
    else toast('완료를 취소하고 성장 진행도를 반영했어요.');
  }
  if(action==='outfit'){const outfit=outfits.find(item=>item.id===target.dataset.color);if(!outfit)return;if(!isOutfitUnlocked(state,outfit.id)){toast(`Lv. ${outfit.level} · 누적 ${outfit.xp} XP를 달성하면 해금돼요.`);return;}const previous=state.outfit;state.outfit=outfit.id;if(save())render();else state.outfit=previous;}
  if(action==='memo'){state.coachMemo=document.querySelector('#coach-memo').value;if(save())toast('관리 메모를 저장했습니다.');}
  if(action==='timeline'){document.querySelectorAll('[data-action="timeline"]').forEach(b=>b.classList.toggle('active',b===target));document.querySelector('#timeline-content').innerHTML=V.timelineItems(target.dataset.tab,state);}
  if(action==='filter'){document.querySelectorAll('[data-action="filter"]').forEach(b=>b.classList.toggle('active',b===target));document.querySelectorAll('tr[data-kind]').forEach(row=>row.hidden=target.dataset.filter!=='0'&&row.dataset.kind!==(target.dataset.filter==='1'?'exercise':'meal'));}
  if(action==='month-prev'||action==='month-next'){calendarMonth+=action==='month-prev'?-1:1;if(calendarMonth<0){calendarMonth=11;calendarYear--;}if(calendarMonth>11){calendarMonth=0;calendarYear++;}drawCalendar();}
  if(action==='calendar-day'){document.querySelectorAll('#calendar button').forEach(b=>b.classList.toggle('active',b===target));toast(`${calendarMonth+1}월 ${target.textContent}일 선택`);}
});
document.addEventListener('input',event=>{if(event.target.id==='member-search'){const q=event.target.value.trim().toLowerCase();document.querySelectorAll('.member-row').forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(q));}if(event.target.closest('#feedback-form')){const form=event.target.closest('form');state.feedback=form.elements.feedback.value;state.feedbackTitle=form.elements.title.value;state.feedbackSent=false;if(save())document.querySelector('#save-status').textContent='임시 저장됨 · 방금';}});
document.addEventListener('change',event=>{const input=event.target;if(input.id==='batch-videos'){const files=[...input.files].filter(f=>f.type.startsWith('video/'));document.querySelector('#batch-list').innerHTML=files.map(file=>{const url=URL.createObjectURL(file);objectUrls.push(url);return V.card(`<h3>${e(file.name)}</h3><small>${(file.size/1024/1024).toFixed(1)} MB · 선택 완료</small><video class="uploaded-image" controls preload="metadata" src="${url}"></video>`);}).join('')||'<p>영상 파일을 선택해 주세요.</p>';return;}if(input.id==='meal-photo'||input.id==='exercise-video'){const file=input.files[0];if(!file)return;const image=input.id==='meal-photo';if(!(file.type.startsWith(image?'image/':'video/'))){input.value='';toast('올바른 파일 형식을 선택해 주세요.');return;}const url=URL.createObjectURL(file);objectUrls.push(url);document.querySelector(image?'#meal-preview':'#video-preview').innerHTML=image?`<img class="uploaded-image" src="${url}" alt="선택한 식단 사진">`:`<video controls class="uploaded-image" src="${url}"></video>`;}});
document.addEventListener('submit',event=>{const form=event.target;if(!['survey-form','consult-form','template-form','feedback-form','meal-form','invite-form'].includes(form.id))return;event.preventDefault();const data=Object.fromEntries(new FormData(form));
  if(form.id==='survey-form'){const item={...data,id:crypto.randomUUID(),status:'pending'};delete item.consent;state.members.push(item);if(save())location.hash='/member/survey-done';}
  if(form.id==='consult-form'){registerMember(state,form.dataset.id,data);if(save())location.hash=`/${route[0]}/detail/${form.dataset.id}`;}
  if(form.id==='template-form'){state.template.title=data.title;state.template.fields=state.template.fields.map((f,i)=>(data[`label-${i}`]===undefined?f:{...f,label:data[`label-${i}`],required:data[`required-${i}`]==='필수'||data[`required-${i}`]==='on'}));if(data.newQuestion.trim())state.template.fields.push({key:'custom-'+crypto.randomUUID(),label:data.newQuestion.trim(),required:data.newRequired==='필수',type:data.newType==='긴 답변'?'textarea':'text',group:2});if(save())location.hash='/owner/template-done';}
  if(form.id==='feedback-form'){state.feedback=data.feedback;state.feedbackTitle=data.title;state.feedbackSent=true;state.publishedFeedback={title:data.title,text:data.feedback};if(save()){toast('피드백을 회원에게 전달했습니다.');render();}}
  if(form.id==='meal-form'){state.meals.push({name:data.photo.name,memo:data.memo,createdAt:new Date().toISOString()});if(save()){toast('식단을 제출했습니다.');render();}}
  if(form.id==='invite-form'){const url=location.href.split('#')[0]+'#/trainer/registration';document.querySelector('#invite-result').innerHTML=`${e(data.email)} 코치에게 공유할 링크: <a class="text-link" href="${e(url)}">${e(url)}</a><br><small>이 데모에서는 이메일을 발송하지 않습니다.</small>`;}
});
window.addEventListener('hashchange',()=>{document.querySelector('#toast').classList.remove('visible');render();window.scrollTo(0,0);});
render();
app.inert=true;
await connectBackend({getState:()=>state,setState:value=>{state=value;},save,render,toast,setReward:value=>{pendingHomeReward=value;},setConfig:value=>{demoConfig=value;}});
app.inert=false;
