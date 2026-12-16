import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {openSuite} from '../server/suite.mjs';
import {createApp} from '../server/main.mjs';
import {login} from './pilot-fixture.mjs';

export async function site(t,ids=[],sample=true){
  const {db,passwords}=openSuite(':memory:',{sample});
  const server=createApp(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(ok=>server.close(ok));db.close()});
  const origin='http://127.0.0.1:'+server.address().port;
  const u={};
  const add=async(...names)=>{
    for(const id of names)if(!u[id])u[id]=await login(origin,id,passwords[id]);
  };
  await add('admin','sales','a1Review','a1Finance',...ids);
  return {u,db,add,origin,passwords};
}
export const desk=u=>u.call('/life');
export const submit=(u,data,status=200)=>u.call('/life','POST',{token:randomUUID(),...data},status);
export const begin=(u,kind,source,line,payload,status)=>submit(u,{kind,source,line,payload:{reason:'隔离验收',...payload}},status);
export const act=(u,j,patch={},status,action='approve')=>submit(u,{id:j.id,rev:j.rev,action,note:'核对',patch},status);
export async function complete(job,...people){
  let j=await job;
  for(const person of people)j=await act(Array.isArray(person)?person[0]:person,j,Array.isArray(person)?person[1]:{});
  return j;
}
