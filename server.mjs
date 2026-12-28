import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd();
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
const backend=new URL(process.env.ONFIT_API_URL||'http://127.0.0.1:8000');
http.createServer(async(req,res)=>{
  if(req.url.startsWith('/api/')){
    const proxy=http.request({hostname:backend.hostname,port:backend.port||80,path:req.url,method:req.method,headers:req.headers},upstream=>{res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);});
    proxy.on('error',()=>{if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'Python 백엔드를 먼저 실행해 주세요.'}));});
    req.pipe(proxy);return;
  }
  try{
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    const allowed=file===path.join(root,'index.html')||file.startsWith(path.join(root,'src')+path.sep)||file.startsWith(path.join(root,'assets')+path.sep);
    if(!allowed){res.writeHead(404);return res.end('Not found');}
    const body=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});res.end(body);
  }catch{res.writeHead(404);res.end('Not found');}
}).listen(Number(process.env.PORT||5173),'127.0.0.1',()=>console.log('ON-FIT: http://localhost:'+(process.env.PORT||5173)));
