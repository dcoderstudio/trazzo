'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDocFromServer,updateDoc,runTransaction,onSnapshot}=require('firebase/firestore');
const W=require('../workspace-safe.js');
const host=process.env.FIRESTORE_EMULATOR_HOST||'';
const local=/^127\.0\.0\.1:\d+$/.test(host);
const project='demo-trazzo-mcp-ui';
function adapter(db,ref) {
 const adapt=s=>({exists:s.exists(),data:()=>s.data(),metadata:s.metadata});
 return {
  doc:{onSnapshot(opts,cb,err){return onSnapshot(ref,opts,s=>cb(adapt(s)),err);},get:async()=>adapt(await getDocFromServer(ref))},
  db:{runTransaction(fn){return runTransaction(db,tx=>fn({get:async()=>adapt(await tx.get(ref)),update:(_,patch)=>tx.update(ref,patch)}));}}
 };
}
async function waitFor(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Timed out waiting for emulator snapshot');}
test('Firestore emulator: concurrent MCP and UI write persist with audit', {skip:!local},async(t)=>{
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
 // The actual MCP admin adapter and a browser writer modify different
 // tasks concurrently against the same real emulator document.
 const {createRequire}=require('node:module');
 const adminReq=createRequire(path.join(__dirname,'../trazzo-mcp/package.json'));
 const {initializeApp,deleteApp}=adminReq('firebase-admin/app');
 const {getFirestore}=adminReq('firebase-admin/firestore');
 const app=initializeApp({projectId:project},'demo-trazzo-mcp-admin');
 const admin=getFirestore(app),ref=admin.collection('workspace').doc('proyectos'),release=admin.collection('mcp_admin').doc('real_write_release');
 t.after(async()=>deleteApp(app));
 await release.set({version:'safe-v1',status:'active',backupId:'backup-ficticio',revision:1});
 const {createRealWriter}=await import('../trazzo-mcp/lib/real-firestore.js');
 const {digest}=await import('../trazzo-mcp/lib/real-task-ops.js');
 const writer=createRealWriter(()=>({db:admin,ref,release}));
 const c=env.authenticatedContext('c',{email:'editor-a@example.test',email_verified:true}).firestore();
 const cr=doc(c,'workspace','proyectos'),C=adapter(c,cr);let vc;
 const sc=W.makeStore(C.db,C.doc,{isEditing:()=>true,onError:m=>errors.push(m)});
 const unsubC=sc.subscribe(s=>{vc=s.data();});t.after(unsubC);
 await waitFor(()=>vc&&vc[W.REV]===3);
 const task=vc.projects[0].stageTasks.Diseño[0];
 const editArgs={tarea_id:task.id,proyecto_id_origen:'1',etapa_origen:'Diseño',revision:digest({t:task,p:1,stage:'Diseño'}),operacion_id:'emulator-real-mcp-edit',prioritaria:true};
 vc.projects[0].stageTasks.Diseño[1].deadline='2027-01-05';
 await Promise.all([writer('trazzo_editar_tarea',editArgs),sc.commit({projects:vc.projects})]);
 const persisted=(await getDocFromServer(cr)).data();
 assert.equal(persisted[W.REV],5);
 assert.equal(persisted.projects[0].stageTasks.Diseño[0].priority,true);
 assert.equal(persisted.projects[0].stageTasks.Diseño[0].done,true);
 assert.equal(persisted.projects[0].stageTasks.Diseño[1].deadline,'2027-01-05');
 assert.equal(persisted.projects[0].stageTasks.Diseño[1].text,'B editada');
 const audit=await admin.collection('mcp_task_audit').doc(digest(editArgs.operacion_id)).get();
 assert.equal(audit.exists,true);
 await assertFails(getDocFromServer(doc(c,'mcp_task_audit',audit.id)));
 assert.deepEqual(errors,[]);
});
