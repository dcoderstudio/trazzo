'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const W=require('../workspace-safe.js');
const fixture=()=>({__trazzo_rev:7,projects:[{id:1,name:'Ficticio',stage:'Diseño',stageTasks:{Diseño:[{id:'a',text:'A',done:false,priority:false,notes:'conservar'},{id:'b',text:'B',done:false}]},docs:[{id:'d',title:'D'}]},{id:2,name:'Otro',stage:'Entrega',stageTasks:{Entrega:[]}}],standaloneTasks:[{id:'free',text:'Libre',done:false}],calendarEvents:[{id:'e',title:'E'}],untouched:{keep:true}});
const clone=structuredClone;
const patched=(base,ours,remote)=>({...remote,...W.patchFor(base,ours,remote)});
test('two writers edit different tasks and preserve untouched data',()=>{
 const b=fixture(),a=clone(b),r=clone(b);a.projects[0].stageTasks.Diseño[0].done=true;r.projects[0].stageTasks.Diseño[1].text='B editada';r.calendarEvents[0].title='Nuevo';
 const next=patched(b,{projects:a.projects},r);
 assert.equal(next.projects[0].stageTasks.Diseño[0].done,true);assert.equal(next.projects[0].stageTasks.Diseño[1].text,'B editada');assert.equal(next.calendarEvents[0].title,'Nuevo');assert.deepEqual(next.untouched,b.untouched);
});
test('merges separate fields of the same task; rejects conflicting same field',()=>{
 const b=fixture(),o=clone(b),r=clone(b);o.projects[0].stageTasks.Diseño[0].done=true;r.projects[0].stageTasks.Diseño[0].priority=true;
 const next=patched(b,{projects:o.projects},r).projects[0].stageTasks.Diseño[0];assert.equal(next.done,true);assert.equal(next.priority,true);assert.equal(next.notes,'conservar');
 o.projects[0].stageTasks.Diseño[0].text='one';r.projects[0].stageTasks.Diseño[0].text='two';
 assert.throws(()=>W.patchFor(b,{projects:o.projects},r),W.Conflict);
});
test('concurrent create and unrelated edit preserve all tasks; same ID collision rejected',()=>{
 const b=fixture(),o=clone(b),r=clone(b);
 o.standaloneTasks.push({id:'new-a',text:'A'});r.standaloneTasks.push({id:'new-b',text:'B'});
 assert.deepEqual(patched(b,{standaloneTasks:o.standaloneTasks},r).standaloneTasks.map(t=>t.id),['free','new-b','new-a']);
 r.standaloneTasks[1].id='new-a';
 assert.throws(()=>W.patchFor(b,{standaloneTasks:o.standaloneTasks},r),W.Conflict);
});
test('move one task while another is edited; rejects conflicting move, deletion or modification',()=>{
 const b=fixture(),o=clone(b),r=clone(b);const task=o.projects[0].stageTasks.Diseño.shift();o.projects[1].stageTasks.Entrega.push(task);
 r.projects[0].stageTasks.Diseño[1].done=true;
 const next=patched(b,{projects:o.projects},r);assert.equal(next.projects[1].stageTasks.Entrega[0].id,'a');assert.equal(next.projects[0].stageTasks.Diseño[0].done,true);
 const other=clone(b);const moved=other.projects[0].stageTasks.Diseño.shift();other.standaloneTasks.push(moved);
 assert.throws(()=>W.patchFor(b,{projects:o.projects},other),/movida|Conflicto/);
 const edit=clone(b);edit.projects[0].stageTasks.Diseño[0].text='remote';
 assert.throws(()=>W.patchFor(b,{projects:o.projects},edit),W.Conflict);
});
test('stale unchanged full arrays do not replace newer data',()=>{
 const b=fixture(),r=clone(b);r.projects[0].stageTasks.Diseño.push({id:'new',text:'Nueva'});r.standaloneTasks=[];assert.deepEqual(W.patchFor(b,{projects:b.projects,standaloneTasks:b.standaloneTasks},r),{});
});
test('revision guarded update, cannot forge or reset revision',()=>{
 const b=fixture();let sent;assert.equal(W.transactionUpdate({update(_,x){sent=x;}},{},b,{standaloneTasks:[]}),true);
 assert.equal(sent[W.REV],8);assert.deepEqual(sent.standaloneTasks,[]);assert.equal(W.nextRevision({}),1);
 assert.throws(()=>W.transactionUpdate({update(){}},{},b,{[W.REV]:10}),W.Conflict);
 assert.throws(()=>W.nextRevision({[W.REV]:"7"}),W.Conflict);
});
function fake(initial) {
 let data=clone(initial),listeners=[],queue=Promise.resolve(),writes=0;
 const snap=()=>({exists:true,data:()=>clone(data),metadata:{hasPendingWrites:false}});
 const doc={onSnapshot(_,cb){listeners.push(cb);cb(snap());return ()=>{};},get:async()=>snap()};
 const db={runTransaction(fn){let tx=queue.then(async()=>{let patch;const ret=await fn({get:async()=>snap(),update:(_,p)=>{patch=p;}});if(patch){writes++;data={...data,...clone(patch)};listeners.forEach(cb=>cb(snap()));}return ret;});queue=tx.catch(()=>{});return tx;}};
 return {db,doc,snap,get data(){return clone(data);},get writes(){return writes;},external(patch){data={...data,...patch,[W.REV]:W.nextRevision(data)};listeners.forEach(cb=>cb(snap()));}};
}
test('queued writes from same page and external task coexist',async()=>{
 const f=fake(fixture()),noticed=[],s=W.makeStore(f.db,f.doc,{onError:(...x)=>noticed.push(x)});let view;s.subscribe(snap=>{view=snap.data()});
 view.standaloneTasks[0].text='edited';const first=s.commit({standaloneTasks:view.standaloneTasks});view.standaloneTasks.push({id:'local',text:'new'});const second=s.commit({standaloneTasks:view.standaloneTasks});
 const remote=clone(f.data.projects);remote[0].stageTasks.Diseño[1].done=true;f.external({projects:remote});
 await Promise.all([first,second]);assert.equal(f.data.standaloneTasks.length,2);assert.equal(f.data.standaloneTasks[0].text,'edited');assert.equal(f.data.projects[0].stageTasks.Diseño[1].done,true);assert.equal(f.data[W.REV],10);assert.deepEqual(noticed,[]);
});
test('open editor retains original baseline; conflict freezes, does not destroy remote or draft',async()=>{
 const f=fake(fixture());let editing=true,view,notices=[];
 const s=W.makeStore(f.db,f.doc,{isEditing:()=>editing,onError:(...x)=>notices.push(x)});
 s.subscribe(snap=>{view=snap.data()});
 view.projects[0].stageTasks.Diseño[0].text='my local draft';
 const remote=clone(f.data.projects);remote[0].stageTasks.Diseño[0].text='remote change';f.external({projects:remote});
 assert.equal(view.projects[0].stageTasks.Diseño[0].text,'my local draft');
 await assert.rejects(s.commit({projects:view.projects}),W.Conflict);
 assert.equal(f.data.projects[0].stageTasks.Diseño[0].text,'remote change');assert.equal(view.projects[0].stageTasks.Diseño[0].text,'my local draft');assert.equal(s.blocked(),true);assert.ok(notices.length);await assert.rejects(s.commit({projects:view.projects}));
});
test('every live workspace writer uses a guarded save or revision-bearing transaction',()=>{
 const root=path.join(__dirname,'..');for(const filename of ['index.html','calendario.html','daily-hub.html','focus.html','mi-dia.html','tareas.html','proyectos.html','equipo.html']){
  const src=fs.readFileSync(path.join(root,filename),'utf8');assert.match(src,/workspace-safe\.js/);assert.match(src,/TrazzoWorkspace\.makeStore\(db, DOC\)/);assert.match(src,/SAVE\.subscribe\(/);assert.match(src,/SAVE\.commit\(/);assert.doesNotMatch(src,/\bDOC\.(set|update|onSnapshot)\(/);
 }
 for(const filename of ['global-fab.js','chat-tasks.js']){const src=fs.readFileSync(path.join(root,filename),'utf8');assert.match(src,/transactionUpdate\(/);assert.doesNotMatch(src,/\btx\.(set|update)\(/);}
});
test('unsafe automatic physical deletion of completed tasks removed',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../equipo.html'),'utf8');assert.doesNotMatch(src,/cleanOldDoneTasks\(/);
});
