// Independent regression probes for real typed-text loss, with deliberately delayed reads/writes.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=process.argv[2],ctx=vm.createContext({setTimeout,clearTimeout});
vm.runInContext(fs.readFileSync(path.join(dir,'rough-drafts.js'),'utf8'),ctx);
const R=ctx.PajoeRoughDrafts;
const id='10000000-0000-4000-8000-000000000001';
const item={id,kind:'working',agreement:'supplemental',title:'Saved title',body:'Older saved body',version:1,updatedAt:'2026-11-24T00:00:00Z'};
const ok=v=>({ok:true,status:200,data:{item:v}});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};}
function controller(request,remember=false){return R.createController({request,agreements:['supplemental','isaias','ale','flood'],newId:()=>id,
 storage:{getItem:()=>remember?JSON.stringify({supplemental:id}):null,setItem:()=>{}},timers:{set:()=>1,clear:()=>{}}});}
async function restoreWhileTyping(){
 const wait=deferred();const c=controller(()=>wait.promise,true);const pending=c.restore();c.edit('supplemental',{body:'New typing during restore'});wait.resolve(ok(item));await pending;
 return c.working('supplemental').body==='New typing during restore';
}
async function loadWhileTyping(){
 const wait=deferred();const c=controller(()=>wait.promise);c.edit('supplemental',{body:'Initial local wording'});const pending=c.load('supplemental',id);c.edit('supplemental',{body:'New typing during load'});wait.resolve(ok(item));await pending;
 return c.working('supplemental').body==='New typing during load';
}
async function failedDeleteKeepsText(){
 let fail=false;
 const c=controller(async(name,body)=>{if(fail)return{ok:false,status:503,data:{}};if(name==='create')return ok({...item,...body});return ok(item);});
 c.edit('supplemental',{body:'First text'});await c.save('supplemental');c.edit('supplemental',{body:'Newest unsaved text'});fail=true;await c.remove(id);
 return c.working('supplemental').body==='Newest unsaved text';
}
async function flushWaitsForInflight(){
 const first=deferred();let creates=0;
 const c=controller(async(name,body)=>{if(name==='create'&&creates++===0)return first.promise;return ok({...item,...body,version:2});});
 c.edit('supplemental',{body:'Before'});const saving=c.save('supplemental');c.edit('supplemental',{body:'After'});
 let drained=false;const drain=Promise.resolve(c.save('supplemental')).then(()=>{drained=true;});await Promise.resolve();await Promise.resolve();const waited=!drained;
 first.resolve(ok({...item,body:'Before'}));await saving;await drain;
 return waited&&c.working('supplemental').body==='After'&&!c.working('supplemental').dirty;
}
(async()=>{const result={restore_preserves_new_typing:await restoreWhileTyping(),load_preserves_new_typing:await loadWhileTyping(),failed_delete_preserves_unsaved:await failedDeleteKeepsText(),flush_waits_for_latest_text:await flushWaitsForInflight()};process.stdout.write(JSON.stringify(result,null,2));})().catch(e=>{process.stderr.write(e.stack);process.exitCode=1;});
