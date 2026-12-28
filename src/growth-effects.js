export function growthCompanion(state,growth){return `<div class="exercise-character"><img src="/assets/characters/${state.outfit==='blue'?'blue':'lime'}.png" width="194" height="215" alt="내 캐릭터"><div><span class="growth-level">Lv. ${growth.level} · 하체 성장</span><b>${growth.progress} / ${growth.goal} XP</b><progress value="${growth.progress}" max="${growth.goal}" aria-label="운동 화면 캐릭터 성장 진행도"></progress><small>이전 운동 ${growth.previousXp} XP · 오늘 ${growth.completed*10} XP</small></div></div>`;}

export function clearGrowthEffects(){document.querySelectorAll('.growth-level-dialog,.growth-announcement').forEach(el=>el.remove());}

export function showGrowthReward(reward,{levelDialog=true}={}){
  const anchor=document.querySelector('.exercise-character,.home-character-card');
  if(!anchor)return;
  const leveledUp=reward.after.level>reward.before.level;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const gain=reward.after.xp-reward.before.xp;
  if(gain<=0)return;
  anchor.querySelector('.growth-xp-pop')?.remove();
  anchor.classList.remove('is-growing','just-leveled-up');
  void anchor.offsetWidth;
  anchor.classList.add('is-growing');
  if(leveledUp)anchor.classList.add('just-leveled-up');
  const pop=document.createElement('span');pop.className='growth-xp-pop';pop.textContent=`+${gain} XP`;pop.setAttribute('aria-hidden','true');anchor.append(pop);
  const announcement=document.createElement('span');announcement.className='growth-announcement';announcement.setAttribute('role','status');announcement.textContent=`캐릭터가 ${gain} XP를 얻었어요.${leveledUp?` 레벨 ${reward.after.level}로 성장했어요!`:''}`;document.body.append(announcement);
  const progress=anchor.querySelector('progress');
  if(progress&&!leveledUp&&!reduced){
    const start=performance.now();
    progress.value=reward.before.progress;
    function tick(now){if(!progress.isConnected)return;const t=Math.min((now-start)/900,1);progress.value=reward.before.progress+(reward.after.progress-reward.before.progress)*(1-Math.pow(1-t,3));if(t<1)requestAnimationFrame(tick);}
    requestAnimationFrame(tick);
  }
  setTimeout(()=>{pop.remove();anchor.classList.remove('is-growing','just-leveled-up');announcement.remove();},2400);
  if(!leveledUp||!levelDialog)return;
  document.querySelector('.growth-level-dialog')?.remove();
  const dialog=document.createElement('dialog');dialog.className='growth-level-dialog';dialog.setAttribute('aria-labelledby','growth-level-title');
  dialog.innerHTML=`<div class="level-confetti" aria-hidden="true">${Array.from({length:16},(_,i)=>`<i style="--n:${i};--x:${(i%8-3.5)*29}px;--delay:${i%4*.08}s;--rotate:${i*47}deg"></i>`).join('')}</div><p class="level-kicker">LEVEL UP!</p><div class="level-character"><img src="/assets/characters/${reward.outfit==='blue'?'blue':'lime'}.png" width="194" height="215" alt="성장한 내 캐릭터"><span aria-hidden="true">✦</span></div><h2 id="growth-level-title">Lv. ${reward.before.level} <span>→</span> <strong>Lv. ${reward.after.level}</strong></h2><p class="level-description">꾸준한 운동으로 한 단계 성장했어요.</p><p class="level-xp">+${gain} XP · 새로운 레벨 달성</p><a href="#/member/home" class="button level-home">성장한 캐릭터 보기</a><form method="dialog"><button class="level-continue">계속 운동하기</button></form>`;
  if(reward.unlocked?.length){const note=document.createElement('a');note.className='level-outfit-unlock';note.href='#/member/character';note.innerHTML='<span>새 운동복 해금!</span><b>'+reward.unlocked.map(item=>item.name).join(' · ')+' 입어보기 →</b>';note.addEventListener('click',()=>dialog.close());dialog.querySelector('.level-home').before(note);}
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.querySelector('.level-home').addEventListener('click',()=>dialog.close());dialog.showModal();
}
