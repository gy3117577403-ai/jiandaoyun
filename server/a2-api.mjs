import {transaction,fail} from './store.mjs';
import {enableExamples} from './accounts.mjs';
import {assemblyMembers} from './a2-setup.mjs';
import {hasAssembly,assemblyDesk,assemblyOptions} from './a2-state.mjs';

export function registerAssembly(app,db,admin){
  app.use(['/api/assembly','/api/members/assembly-trial'],(req,res,next)=>{
    if(!hasAssembly(db))fail(404,'当前工作空间未启用成套订单试用');
    next();
  });
  app.get('/api/assembly',(req,res)=>res.json(assemblyDesk(db,req.user)));
  app.get('/api/assembly/options/:form',(req,res)=>res.json(assemblyOptions(db,req.user,req.params.form)));
  app.post('/api/members/assembly-trial',admin,(req,res)=>res.json({
    accounts:transaction(db,()=>enableExamples(db,assemblyMembers,{pristineOnly:true}))
  }));
}
