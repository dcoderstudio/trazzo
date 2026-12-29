'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDocFromServer,updateDoc,runTransaction,onSnapshot}=require('firebase/firestore');
const W=require('../workspace-safe.js');
const host=process.env.FIRESTORE_EMULATOR_HOST||'';
const local=/^127\.0\.0\.1:\d+$/.test(host);
const project='demo-trazzo-ui';
function adapter(db,ref) {
 const adapt=s=>({exists:s.exists(),data:()=>s.data(),metadata:s.metadata});
 return {
  doc:{onSnapshot(opts,cb,err){return onSnapshot(ref,opts,s=>cb(adapt(s)),err);},get:async()=>adapt(await getDocFromServer(ref))},
  db:{runTransaction(fn){return runTransaction(db,tx=>fn({get:async()=>adapt(await tx.get(ref)),update:(_,patch)=>tx.update(ref,patch)}));}}
 };
}
async function waitFor(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Timed out waiting for emulator snapshot');}
test('real Firestore emulator: old clients fail, simultaneous UI edits preserve changes', {skip:!local},async(t)=>{
 const env=await initializeTestEnvironment({projectId:project,firestore:{host:'127.0.0.1',port:Number(host.split(':')[1]),rules:fs.readFileSync(path.join(__dirname,'emulator/firestore.rules'),'utf8')}});
 t.after(async()=>{await env.cleanup();});
 await env.clearFirestore();
 const seed={projects:[{id:1,name:'Ficticio',stage:'Diseño',stageTasks:{Diseño:[{id:'a',text:'A',done:false,notes:'conservar'},{id:'b',text:'B',done:false}]}}],standaloneTasks:[],unrelated:{value:true},[W.REV]:1,__trazzo_safe_writes:'safe-v1'};
 await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),'workspace','proyectos'),seed));
 const a=env.authenticatedContext('a',{email:'editor-a@example.test',email_verified:true}).firestore();
 const b=env.authenticatedContext('b',{email:'editor-b@example.test',email_verified:true}).firestore();
 const outside=env.authenticatedContext('outside',{email:'outside@example.test',email_verified:true}).firestore();
 const unverified=env.authenticatedContext('a-unverified',{email:'editor-a@example.test',email_verified:false}).firestore();
 const ar=doc(a,'workspace','proyectos'),br=doc(b,'workspace','proyectos');
 await assertFails(getDocFromServer(doc(outside,'workspace','proyectos')));
 await assertFails(getDocFromServer(doc(unverified,'workspace','proyectos')));
 await assertFails(updateDoc(ar,{standaloneTasks:[{id:'legacy',text:'old'}]}));
 await assertFails(setDoc(ar,{...seed,projects:[]}));
 await assertFails(updateDoc(ar,{[W.REV]:2,__trazzo_safe_writes:false}));
 const A=adapter(a,ar),B=adapter(b,br);let va,vb,errors=[];
 // Hold each synthetic user's view, as if both already opened task forms.
 const sa=W.makeStore(A.db,A.doc,{isEditing:()=>true,onError:m=>errors.push(m)});
 const sb=W.makeStore(B.db,B.doc,{isEditing:()=>true,onError:m=>errors.push(m)});
 const unsubA=sa.subscribe(s=>{va=s.data();}),unsubB=sb.subscribe(s=>{vb=s.data();});
 t.after(()=>{unsubA();unsubB();});
 await waitFor(()=>va&&vb);
 va.projects[0].stageTasks.Diseño[0].done=true;
 vb.projects[0].stageTasks.Diseño[1].text='B editada';
 await Promise.all([sa.commit({projects:va.projects}),sb.commit({projects:vb.projects})]);
 const actual=(await getDocFromServer(ar)).data();
 assert.equal(actual[W.REV],3);assert.equal(actual.projects[0].stageTasks.Diseño[0].done,true);assert.equal(actual.projects[0].stageTasks.Diseño[1].text,'B editada');assert.equal(actual.projects[0].stageTasks.Diseño[0].notes,'conservar');assert.deepEqual(actual.unrelated,seed.unrelated);assert.deepEqual(errors,[]);
 // Old UI retains revision 1: neither a merge nor a full stale set can overwrite.
 await assertFails(updateDoc(br,{projects:seed.projects,[W.REV]:2}));
 await assertFails(setDoc(br,seed));
 await assertSucceeds(getDocFromServer(ar));
});
