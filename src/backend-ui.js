import {request,upload,configureApi} from './api.js';
import {escape as e} from './store.js';
import {showGrowthReward} from './growth-effects.js';

export function refreshStoredVideos(state){
  const list=document.querySelector('#batch-list');
  if(!list||!state.videos?.length)return;
  list.innerHTML=state.videos.map(video=>`<section class="card"><h3>${e(video.name)}</h3><small class="lime">업로드 완료 · 검토 가능</small><video class="uploaded-image" controls preload="metadata" src="${e(video.url)}"></video></section>`).join('');
  const title=document.querySelector('.page-upload .section-heading h3');
  if(title)title.textContent=`저장된 수업 영상 ${state.videos.length}개`;
}

export async function connectBackend({getState,setState,save,render,toast,setReward,setConfig=()=>{}}){
  let version=0;
  try{const result=await request('/state',{timeout:20000});version=result.version;setState(result.state);configureApi(result.config);setConfig(result.config||{});save();}
  catch{document.documentElement.dataset.backend='offline';return false;}
  document.documentElement.dataset.backend='connected';
  let queue=Promise.resolve(),draftTimer;
  const busy=new Set();
  function mutate(path,method,body){
    const operation=queue.then(async()=>{
      try{const result=await request(path,{method,body,version});version=result.version;setState(result.state);save();return result;}
      catch(error){if(error.status===409){const current=await request('/state');version=current.version;setState(current.state);save();}throw error;}
    });
    queue=operation.catch(()=>{});
    return operation;
  }

  document.addEventListener('click',async event=>{
    const target=event.target.closest('[data-action]');
    if(!target||!['exercise','outfit','memo'].includes(target.dataset.action))return;
    event.preventDefault();event.stopImmediatePropagation();
    const action=target.dataset.action,key=action==='exercise'?action+target.dataset.index:action;
    if(busy.has(key))return;
    busy.add(key);target.disabled=true;
    try{
      if(action==='exercise'){
        const index=Number(target.dataset.index),completed=!getState().exercise[index];
        const result=await mutate('/exercises/'+index,'PUT',{completed});
        setReward(result.reward);render();
        if(result.reward){document.querySelector('#toast').classList.remove('visible');showGrowthReward(result.reward);}
        else toast('완료를 취소하고 성장 진행도를 반영했어요.');
      }
      if(action==='outfit'){await mutate('/character/outfit','PUT',{outfit:target.dataset.color});render();}
      if(action==='memo'){await mutate('/coach-memo','PATCH',{memo:document.querySelector('#coach-memo').value});toast('관리 메모를 저장했습니다.');}
    }catch(error){toast(error.message);}
    finally{busy.delete(key);target.disabled=false;}
  },true);

  document.addEventListener('input',event=>{
    const form=event.target.closest('#feedback-form');
    if(!form||!['title','feedback'].includes(event.target.name))return;
    event.stopImmediatePropagation();
    const body={title:form.elements.title.value,feedback:form.elements.feedback.value};
    getState().feedback=body.feedback;getState().feedbackTitle=body.title;
    clearTimeout(draftTimer);
    const status=document.querySelector('#save-status');if(status)status.textContent='저장 중…';
    draftTimer=setTimeout(async()=>{
      try{await mutate('/feedback','PATCH',body);const status=document.querySelector('#save-status');if(status)status.textContent='자동 저장됨';}
      catch(error){const status=document.querySelector('#save-status');if(status)status.textContent='저장 실패';toast(error.message);}
    },450);
  },true);

  document.addEventListener('submit',async event=>{
    const form=event.target;
    if(!['survey-form','consult-form','template-form','feedback-form','meal-form'].includes(form.id))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(busy.has(form.id))return;
    busy.add(form.id);
    const submit=form.querySelector('button[type=submit]');if(submit)submit.disabled=true;
    const data=Object.fromEntries(new FormData(form));
    try{
      if(form.id==='survey-form'){
        await mutate('/surveys','POST',{...data,consent:data.consent==='on'});
        location.hash='/member/survey-done';
      }
      if(form.id==='consult-form'){
        await mutate('/members/'+encodeURIComponent(form.dataset.id)+'/register','POST',data);
        location.hash='/'+location.hash.slice(2).split('/')[0]+'/detail/'+form.dataset.id;
      }
      if(form.id==='template-form'){
        const fields=getState().template.fields.map((f,i)=>data[`label-${i}`]===undefined?f:{...f,label:data[`label-${i}`],required:data[`required-${i}`]==='필수'||data[`required-${i}`]==='on'});
        if(data.newQuestion.trim())fields.push({key:'custom-'+crypto.randomUUID(),label:data.newQuestion.trim(),required:data.newRequired==='필수',type:data.newType==='긴 답변'?'textarea':'text',group:2});
        await mutate('/survey-template','PATCH',{title:data.title,fields});location.hash='/owner/template-done';
      }
      if(form.id==='feedback-form'){
        clearTimeout(draftTimer);
        await mutate('/feedback/publish','POST',{title:data.title,feedback:data.feedback,reviewed:data.reviewed==='on'});
        render();toast('피드백을 회원에게 전달했습니다.');
      }
      if(form.id==='meal-form'){
        const media=await upload(data.photo);
        await mutate('/meals','POST',{mediaId:media.id,memo:data.memo||''});
        render();toast('식단과 사진을 서버에 저장했습니다.');
      }
    }catch(error){toast(error.message);}
    finally{busy.delete(form.id);if(submit)submit.disabled=false;}
  },true);

  document.addEventListener('change',async event=>{
    const input=event.target;
    if(!['batch-videos','exercise-video'].includes(input.id))return;
    event.stopImmediatePropagation();
    const files=[...input.files];if(!files.length)return;
    if(files.length>10){toast('영상은 한 번에 10개까지 선택해 주세요.');input.value='';return;}
    const list=document.querySelector(input.id==='batch-videos'?'#batch-list':'#video-preview');
    input.disabled=true;
    try{
      for(let i=0;i<files.length;i++){
        if(!files[i].type.startsWith('video/'))throw new Error('영상 파일을 선택해 주세요.');
        list.innerHTML=`<p role="status">${e(files[i].name)} 업로드 중 · ${i+1} / ${files.length}</p>`;
        const media=await upload(files[i]);
        await mutate('/videos','POST',{mediaIds:[media.id]});
        if(input.id==='exercise-video')list.innerHTML=`<video class="uploaded-image" src="${e(media.url)}" controls></video><p class="lime">서버에 저장했어요.</p>`;
      }
      refreshStoredVideos(getState());toast('수업 영상을 서버에 저장했습니다.');
    }catch(error){refreshStoredVideos(getState());toast(error.message);}
    finally{input.disabled=false;}
  },true);
  render();
  return true;
}
