export const fields = [
  {key:'name',label:'이름',required:true,placeholder:'이름을 입력해 주세요',group:0},
  {key:'age',label:'나이',required:true,type:'number',placeholder:'만 나이를 입력해 주세요',group:0},
  {key:'phone',label:'연락처',required:true,type:'tel',placeholder:'휴대폰 번호를 입력해 주세요',group:0},
  {key:'address',label:'주소',placeholder:'시 · 군 · 구',group:0},
  {key:'job',label:'직업',placeholder:'직업을 입력해 주세요',group:0},
  {key:'goal',label:'운동 목표',required:true,placeholder:'예: 근력 향상, 체력 개선',group:1},
  {key:'experience',label:'운동 경험',placeholder:'예: 웨이트 6개월',group:1},
  {key:'time',label:'희망 운동 시간',placeholder:'예: 평일 저녁',group:1},
  {key:'injury',label:'이전에 치료받은 부위',placeholder:'예: 오른쪽 발목',group:2},
  {key:'treatment',label:'치료 기간',placeholder:'예: 2026년 8월부터 4주간',group:2},
  {key:'pain',label:'현재 아픈 부위',placeholder:'예: 무릎을 굽힐 때 왼쪽 무릎이 아파요.',group:2},
  {key:'other',label:'기타',placeholder:'트레이너가 알아둘 사항이나 궁금한 점을 적어주세요.',type:'textarea',group:2}
];
export const sample = {id:'demo',name:'김민지',age:'28',phone:'010-****-1234',address:'천안시',job:'사무직',goal:'근력 향상',experience:'웨이트 6개월',time:'평일 저녁',status:'pending'};
export const dummyMembers = () => ['김민지','박현우','김서연','최윤아','정다은','이도현'].map((name,i)=>({...sample,id:'seed-'+i,name,phone:'010-****-'+['1248','5621','8934','2097','4702','7713'][i],status:'active',trainer:['박지훈','이하늘','박지훈','배정 필요','한지훈','배정 필요'][i],plan:'헬스 + PT 24회',duration:'3개월',startDate:'2026-12-21',locker:'사용 · 12번',clothing:'대여 · 3개월',memo:'평일 저녁 수업으로 안내'}));
export const initialState = () => ({seedVersion:2,growthBaseXp:20,highestCharacterLevel:1,members:[{...sample},...dummyMembers()],template:{title:'신규 회원 등록 설문',fields:fields.map(f=>({...f}))},feedback:'무릎과 발끝 방향이 잘 맞아요.\n올라올 때 발바닥 전체로 바닥을\n밀어내는 느낌을 유지해보세요.',feedbackTitle:'스쿼트',feedbackSent:false,exercise:[true,true,false],meals:[],outfit:'lime'});
export function load(storage) { try { const saved=JSON.parse(storage.getItem('onfit-v1'));if(!saved)return initialState();const result={...initialState(),...saved};if(!saved.seedVersion){result.members=[...saved.members,...dummyMembers().filter(d=>!saved.members.some(m=>m.id===d.id))];result.seedVersion=2;}updateOutfitUnlocks(result);if(!isOutfitUnlocked(result,result.outfit))result.outfit='lime';return result; } catch {return initialState();} }
export const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function registerMember(state,id,plan) {const member=state.members.find(m=>m.id===id);if(!member)throw new Error('회원을 찾을 수 없습니다.');Object.assign(member,plan,{status:'active'});return member;}
export function characterGrowth(state) {
  const completed=state.exercise.filter(Boolean).length;
  const previousXp=Number.isFinite(state.growthBaseXp)?Math.max(0,Math.floor(state.growthBaseXp)):0;
  const xp=previousXp+completed*10;
  const goal=50;
  return {completed,total:state.exercise.length,xp,previousXp,goal,level:Math.floor(xp/goal)+1,progress:xp%goal,remaining:goal-xp%goal,routineComplete:state.exercise.length>0&&completed===state.exercise.length};
}
export const outfits=[{id:'lime',name:'라임',level:1,xp:0},{id:'blue',name:'스카이 블루',level:2,xp:50}];
export function highestCharacterLevel(state){return Math.max(1,Number.isFinite(state.highestCharacterLevel)?Math.floor(state.highestCharacterLevel):1,characterGrowth(state).level);}
export function isOutfitUnlocked(state,id){const outfit=outfits.find(item=>item.id===id);return !!outfit&&highestCharacterLevel(state)>=outfit.level;}
export function updateOutfitUnlocks(state){const previous=Number.isFinite(state.highestCharacterLevel)?Math.max(1,state.highestCharacterLevel):1;state.highestCharacterLevel=highestCharacterLevel(state);return outfits.filter(item=>item.level>previous&&item.level<=state.highestCharacterLevel);}
