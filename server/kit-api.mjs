import {transaction,fail} from './store.mjs';
import {enableExamples} from './accounts.mjs';
import {kitMembers} from './kit-setup.mjs';
import {kitDesk,kitOptions} from './kit-state.mjs';

export function registerKit(app,db,admin){
  app.use(['/api/kit','/api/members/kit-trial'],(req,res,next)=>{
    if(!db.prepare("SELECT 1 FROM forms WHERE id='kit-production' AND published>0").get())fail(404,'当前工作空间未启用成套试用');
    next();
  });
  app.get('/api/kit',(req,res)=>res.json(kitDesk(db,req.user)));
  app.get('/api/kit/options/:form',(req,res)=>res.json(kitOptions(db,req.user,req.params.form)));
  app.post('/api/members/kit-trial',admin,(req,res)=>res.json({
    accounts:transaction(db,()=>enableExamples(db,kitMembers,{pristineOnly:true}))
  }));
}
