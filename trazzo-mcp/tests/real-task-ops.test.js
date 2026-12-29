import test from "node:test";
import assert from "node:assert/strict";
import {realConfig,assertReleased,REV,FLAG,RELEASE_MARKER} from "../lib/real-config.js";
import {realMutation,realRead,realTeam,realTools} from "../lib/real-task-ops.js";
import {createRealWriter} from "../lib/real-firestore.js";
import {createToolCaller,availableTools,testHelpers} from "../lib/tools.js";
const fixture=()=>({
  [REV]:9,[FLAG]:RELEASE_MARKER,
  teamMembers:[{id:"G",name:"Gon ficticio"},{id:"A",name:"Ale ficticia"}],
  categories:[{id:"design",stages:["Diseño","Producción"],templates:{Producción:[{text:"Plantilla"}]}}],
  projects:[{id:1,name:"Uno ficticio",catId:"design",stage:"Diseño",client:"Ejemplo",stageTasks:{Diseño:[{id:13,text:"Inicial",done:false,priority:false,notes:"Conservar",sortOrder:4,unknownField:{x:true},sharedWithTeam:true}],Producción:[{id:"p1",text:"Otra",done:false}]},docs:[{id:"doc",url:"https://example.invalid"}]},
  {id:2,name:"Dos ficticio",catId:"design",stage:"Producción",stageTasks:{Producción:[]}}],
  standaloneTasks:[{id:"free1",text:"Libre",area:"Diseño",done:false}],unrelated:{keep:"yes"}
});
const query=(d,term)=>realRead(testHelpers.read("trazzo_tareas",{buscar:term,pendientes:false},d),d).tareas[0];
const origin=t=>({tarea_id:String(t.id),revision:t.revision,proyecto_id_origen:String(t.proyecto_id??""),etapa_origen:t.etapa??""});
test("real writes disabled without explicit feature flag and dedicated service account",()=>{
 const c={project_id:"trazzo-c9eaf",client_email:"fixture-writer@trazzo-c9eaf.iam.gserviceaccount.com",private_key:"fake"};
 const env={TRAZZO_MCP_MODE:"real-write",TRAZZO_REAL_WRITES_ENABLED:RELEASE_MARKER,TRAZZO_REAL_WRITE_SERVICE_ACCOUNT_JSON:JSON.stringify(c),TRAZZO_REAL_WRITER_EMAIL:c.client_email};
 assert.ok(realConfig(env));assert.equal(realConfig({...env,TRAZZO_REAL_WRITER_EMAIL:""}),null);assert.equal(realConfig({...env,TRAZZO_REAL_WRITER_EMAIL:"different-writer@trazzo-c9eaf.iam.gserviceaccount.com"}),null);assert.equal(realConfig({...env,TRAZZO_REAL_WRITES_ENABLED:""}),null);assert.equal(realConfig({...env,TRAZZO_MCP_MODE:"sandbox"}),null);
 assert.equal(realConfig({...env,TRAZZO_REAL_WRITE_SERVICE_ACCOUNT_JSON:JSON.stringify({...c,project_id:"sandbox"})}),null);
 assert.equal(realConfig({...env,TRAZZO_REAL_WRITE_SERVICE_ACCOUNT_JSON:JSON.stringify({...c,client_email:"firebase-adminsdk@trazzo-c9eaf.iam.gserviceaccount.com"})}),null);
 assert.equal(realConfig({...env,TRAZZO_REAL_WRITE_SERVICE_ACCOUNT_JSON:"",TRAZZO_FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify(c)}),null);
 assert.throws(()=>assertReleased({[REV]:9}));assert.throws(()=>assertReleased({[FLAG]:RELEASE_MARKER,[REV]:0}));assert.doesNotThrow(()=>assertReleased(fixture()));
});
test("create, validate target, preserve all unrelated fields and disallow hidden template suppression",()=>{
 const d=fixture();const out=realMutation("trazzo_crear_tarea",{tarea:"Nueva",operacion_id:"real-test-create-001",proyecto_id_destino:"1",responsable_id:"G",fecha:"2027-01-10",area:"Diseño"},d);
 assert.deepEqual(Object.keys(out.patch),["projects"]);assert.equal(out.result.tarea.proyecto_id,1);assert.equal(out.patch.projects[0].stageTasks.Diseño.length,2);assert.equal(out.patch.projects[0].stageTasks.Diseño[1].sharedWithTeam,true);assert.deepEqual(out.patch.projects[0].docs,d.projects[0].docs);assert.equal(d.projects[0].stageTasks.Diseño.length,1);
 assert.throws(()=>realMutation("trazzo_crear_tarea",{tarea:"No",operacion_id:"real-test-create-002",proyecto_id_destino:"2"},d),/plantilla/);
 assert.throws(()=>realMutation("trazzo_crear_tarea",{tarea:"No",operacion_id:"real-test-create-003",proyecto_id_destino:"wrong"},d),/Proyecto/);
 assert.throws(()=>realMutation("trazzo_crear_tarea",{tarea:"No",operacion_id:"real-test-create-004",fecha:"2027-02-30"},d),/Fecha/);
});
test("edit and move use exact locations and revision; preserve unknown attributes",()=>{
 const d=fixture();const t=query(d,"Inicial");assert.equal(t.id,13);
 const edit=realMutation("trazzo_editar_tarea",{...origin(t),operacion_id:"real-test-edit-001",realizada:true,prioritaria:true,responsable_id:"A"},d);
 const n={...d,...edit.patch};const t2=query(n,"Inicial");
 assert.equal(t2.realizada,true);assert.equal(t2.prioritaria,true);assert.equal(t2.responsable_id,"A");
 assert.deepEqual(n.projects[0].stageTasks.Diseño[0].unknownField,{x:true});assert.equal(n.projects[0].stageTasks.Diseño[0].notes,"Conservar");
 assert.throws(()=>realMutation("trazzo_editar_tarea",{...origin(t),operacion_id:"real-test-edit-002",prioritaria:false},n),/cambió/);
 const move=realMutation("trazzo_mover_tarea",{...origin(t2),operacion_id:"real-test-move-001",proyecto_id_destino:"",etapa_destino:""},n);
 const moved={...n,...move.patch};assert.equal(moved.projects[0].stageTasks.Diseño.length,0);
 const m=moved.standaloneTasks.find(t=>t.id===13);assert.equal(m.done,true);assert.equal(m.notes,"Conservar");assert.deepEqual(m.unknownField,{x:true});assert.equal(m.sharedWithTeam,undefined);
 assert.throws(()=>realMutation("trazzo_mover_tarea",{...origin(t2),operacion_id:"real-test-move-002",proyecto_id_destino:"1",etapa_destino:"Producción"},moved),/no encontrada/);
});
test("column completion honors customized columns and rejects contradiction",()=>{
 const d=fixture();d.taskColumns=[{id:"custom-open",label:"Abierta",isDone:false},{id:"custom-done",label:"Cerrada",isDone:true}];
 const t=query(d,"Inicial");
 const out=realMutation("trazzo_editar_tarea",{...origin(t),operacion_id:"real-status-001",columna_id:"custom-done"},d);
 assert.equal(out.result.tarea.realizada,true);assert.equal(out.result.tarea.columna_id,"custom-done");assert.equal(realTeam(d).columnas[1].terminada,true);
 assert.throws(()=>realMutation("trazzo_editar_tarea",{...origin(t),operacion_id:"real-status-002",columna_id:"custom-done",realizada:false},d),/contradicen/);
});
function dbMock(seed,release=true){
 const ref={id:"workspace"},rel={id:"release"};let map=new Map([["workspace",structuredClone(seed)]]);
 if(release)map.set("release",{version:RELEASE_MARKER,status:"active",backupId:"before-safe-v1",revision:8});
 let queue=Promise.resolve(),writes=0;
 const db={collection:()=>({doc:key=>({id:"audit/"+key})}),runTransaction(fn){const op=queue.then(async()=>{const updates=[];const out=await fn({
  get:async r=>({exists:map.has(r.id),data:()=>structuredClone(map.get(r.id))}),
  update:(r,p)=>updates.push(()=>{map.set(r.id,{...map.get(r.id),...structuredClone(p)});writes++;}),
  create:(r,p)=>updates.push(()=>{if(map.has(r.id))throw Error("exists");map.set(r.id,structuredClone(p));})
 });updates.forEach(f=>f());return out;});queue=op.catch(()=>{});return op;}};
 return {db,ref,release:rel,get value(){return structuredClone(map.get("workspace"));},get writes(){return writes;}};
}
test("real write service checks marker/backup then atomically audits and deduplicates retry",async()=>{
 const mock=dbMock(fixture()),write=createRealWriter(()=>mock);
 const args={tarea:"Ensayo",operacion_id:"real-audit-demo",proyecto_id_destino:""};
 const [a,b]=await Promise.all([write("trazzo_crear_tarea",args),write("trazzo_crear_tarea",args)]);
 assert.equal(a.tarea.id,b.tarea.id);assert.equal(mock.writes,1);assert.equal(b.repetida,true);assert.equal(mock.value[REV],10);
 await assert.rejects(write("trazzo_crear_tarea",{...args,tarea:"Otro"}),/conflicts/);
 assert.equal(mock.value.standaloneTasks.length,2);
 await assert.rejects(createRealWriter(()=>dbMock(fixture(),false))("trazzo_crear_tarea",args),/Release/);
 const notReleased=fixture();delete notReleased[FLAG];await assert.rejects(createRealWriter(()=>dbMock(notReleased))("trazzo_crear_tarea",args),/not enabled/);
});
test("real tools never appear on read-only or sandbox and no hidden delete",async()=>{
 const keys=["TRAZZO_MCP_MODE","TRAZZO_REAL_WRITES_ENABLED","TRAZZO_REAL_WRITE_SERVICE_ACCOUNT_JSON","TRAZZO_REAL_WRITER_EMAIL","VERCEL_GIT_COMMIT_REF"];
 const prev=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 try{keys.forEach(k=>delete process.env[k]);assert.deepEqual(availableTools().map(t=>t.name),["trazzo_resumen","trazzo_proyectos","trazzo_tareas"]);assert.ok(!realTools.some(t=>t.name.includes("eliminar")));let writes=0;
 const call=createToolCaller({readProduction:async()=>fixture(),writeReal:async()=>{writes++;}});
 await assert.rejects(call("trazzo_crear_tarea",{tarea:"No",operacion_id:"denied-real-123"}));assert.equal(writes,0);
 process.env.VERCEL_GIT_COMMIT_REF="feature/chatgpt-mcp-real-tasks";assert.equal(availableTools().length,0);
 process.env.TRAZZO_MCP_MODE="real-write";assert.equal(availableTools().length,0);
 }finally{for(const k of keys){if(prev[k]===undefined)delete process.env[k];else process.env[k]=prev[k];}}
});
