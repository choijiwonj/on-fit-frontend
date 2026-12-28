export class ApiError extends Error {
  constructor(message,status){super(message);this.status=status;}
}
let uploadLimit=50*1024*1024;
export function configureApi(config={}){uploadLimit=config.uploadMaxBytes||50*1024*1024;}
export async function request(path,{method='GET',body,version,timeout=20000}={}){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeout);
  try{
    const response=await fetch('/api'+path,{method,signal:controller.signal,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(version!==undefined?{'If-Match':String(version)}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json().catch(()=>({error:'서버 응답을 확인할 수 없어요.'}));
    if(!response.ok)throw new ApiError(data.error||'저장하지 못했어요.',response.status);
    return data;
  }catch(error){if(error.name==='AbortError')throw new ApiError('서버 응답이 늦어요. 잠시 후 다시 시도해 주세요.',408);if(error instanceof ApiError)throw error;throw new ApiError('서버에 연결할 수 없어요. 연결 상태를 확인해 주세요.',0);}
  finally{clearTimeout(timer);}
}
export async function upload(file){
  if(!file||!file.size)throw new ApiError('파일을 선택해 주세요.',422);
  if(file.size>uploadLimit)throw new ApiError(`파일은 ${Math.round(uploadLimit/1024/1024)}MB 이하로 선택해 주세요.`,413);
  const response=await fetch('/api/media',{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','X-Filename':encodeURIComponent(file.name)},body:file});
  const data=await response.json().catch(()=>({error:'업로드 응답을 확인할 수 없어요.'}));
  if(!response.ok)throw new ApiError(data.error||'파일 업로드에 실패했어요.',response.status);
  return data.media;
}
