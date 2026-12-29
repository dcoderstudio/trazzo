import test from "node:test";
import assert from "node:assert/strict";
import {fixture,mutate,revision,TaskInputError,writeTools} from "../lib/sandbox-tasks.js";
import {sandboxMode,sandboxConfig} from "../lib/sandbox-config.js";
const create="trazzo_prueba_crear_tarea", edit="trazzo_prueba_editar_tarea";

test("sandbox configuration is explicit and rejects real project credentials",()=>{
  const fake={project_id:"sandbox-test",client_email:"fake@example.test",private_key:"fake"};
  const env={TRAZZO_MCP_MODE:"sandbox",TRAZZO_SANDBOX_PROJECT_ID:"sandbox-test",TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON:JSON.stringify(fake)};
  assert.equal(sandboxMode(env),true);
  assert.equal(sandboxMode({VERCEL_GIT_COMMIT_REF:"feature/chatgpt-mcp-task-sandbox"}),true);
  assert.equal(sandboxConfig(env).projectId,"sandbox-test");
  assert.equal(sandboxConfig({...env,TRAZZO_MCP_MODE:"production"}),null);
  assert.equal(sandboxConfig({...env,TRAZZO_SANDBOX_PROJECT_ID:"trazzo-c9eaf",TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON:JSON.stringify({...fake,project_id:"trazzo-c9eaf"})}),null);
  assert.equal(sandboxConfig({...env,TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON:JSON.stringify({...fake,project_id:"trazzo-c9eaf"})}),null);
  assert.equal(sandboxConfig({...env,TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON:"",TRAZZO_FIREBASE_SERVICE_ACCOUNT_JSON:JSON.stringify(fake)}),null);
});

test("create free task, retry without duplicating, reject conflicting retry",()=>{
  const d=fixture();
  const args={tarea:"Preparar una muestra",operacion_id:"test-op-001",fecha:"2027-01-10",responsable_id:"PR-G",area:"Diseño",prioritaria:true};
  const out=mutate(create,args,d);
  assert.equal(d.standaloneTasks.length,1);
  assert.equal(out.data.standaloneTasks.length,2);
  assert.equal(out.result.tarea.tarea,args.tarea);
  assert.equal(out.result.tarea.responsable_id,"PR-G");
  assert.equal(out.result.tarea.prioritaria,true);
  assert.equal(out.result.tarea.fecha,args.fecha);
  const retry=mutate(create,args,out.data);
  assert.equal(retry.changed,false);
  assert.equal(retry.result.tarea.id,out.result.tarea.id);
  assert.equal(retry.result.repetida,true);
  assert.throws(()=>mutate(create,{...args,tarea:"Otro"},out.data),TaskInputError);
});

test("create project task only within valid current stage and share with team",()=>{
  const d=fixture();
  const args={tarea:"Entregar muestra",operacion_id:"test-op-002",proyecto_id:1001};
  const out=mutate(create,args,d);
  assert.equal(out.data.projects[0].stageTasks.Diseño.length,2);
  assert.equal(out.data.projects[0].stageTasks.Diseño[1].sharedWithTeam,true);
  assert.equal(out.result.tarea.proyecto_id,1001);
  assert.equal(out.result.tarea.etapa,"Diseño");
  assert.equal(out.data.standaloneTasks.length,1);
  assert.throws(()=>mutate(create,{...args,proyecto_id:"inexistente"},d),TaskInputError);
  d.projects[0].concluded=true;
  assert.throws(()=>mutate(create,args,d),TaskInputError);
});

test("edit selected fields only, reject stale edit, clear values, complete then reopen",()=>{
  const d=fixture();const target=d.projects[0].stageTasks.Diseño[0];target.notes="conservar";
  const old=revision(target);
  const args={tarea_id:target.id,revision:old,fecha:"2027-02-01",prioritaria:true,realizada:true};
  const out=mutate(edit,args,d);
  assert.equal(out.data.projects[0].stageTasks.Diseño[0].notes,"conservar");
  assert.equal(out.result.tarea.realizada,true);
  assert.equal(out.data.projects[0].stageTasks.Diseño[0].colStatus,"done");
  assert.match(out.data.projects[0].stageTasks.Diseño[0].doneAt,/^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(out.data.standaloneTasks,d.standaloneTasks);
  assert.equal(d.projects[0].stageTasks.Diseño[0].done,false);
  assert.throws(()=>mutate(edit,{...args,tarea:"cambio antiguo"},out.data),/cambió/);
  const reopened=mutate(edit,{tarea_id:target.id,revision:out.result.tarea.revision,realizada:false,fecha:null,responsable_id:null,area:null},out.data);
  assert.equal(reopened.result.tarea.realizada,false);
  assert.equal(reopened.result.tarea.fecha,null);
  assert.equal(reopened.result.tarea.responsable_id,null);
  assert.equal(reopened.data.projects[0].stageTasks.Diseño[0].colStatus,null);
  assert.equal(reopened.data.projects[0].stageTasks.Diseño[0].doneAt,null);
});

test("reject invalid fields, dates, assignments, ambiguous IDs, prototype keys",()=>{
  const d=fixture();const base={tarea:"Tarea",operacion_id:"test-invalid"};
  for(const patch of [{fecha:"2027-02-30"},{fecha:"ayer"},{responsable_id:"Gon"},{area:"otra"},{prioritaria:"true"},{tarea:"   "},{done:true},JSON.parse('{"__proto__": {"admin": true}}')]) {
    assert.throws(()=>mutate(create,{...base,...patch},d),TaskInputError);
  }
  const t=d.standaloneTasks[0];
  d.projects[0].stageTasks.Diseño.push({...t});
  assert.throws(()=>mutate(edit,{tarea_id:t.id,revision:revision(t),prioritaria:true},d),/ambigua/);
  assert.equal(writeTools[0].annotations.readOnlyHint,false);
  assert.equal(writeTools[1].annotations.destructiveHint,true);
  for(const tool of writeTools) for(const field of Object.values(tool.inputSchema.properties)) assert.equal(typeof field.type,"string");
});

test("compatibility: empty string clears optional fields and text IDs work",()=>{
  const d=fixture();
  const created=mutate(create,{tarea:"Nueva",operacion_id:"compat-001",proyecto_id:"1001",responsable_id:"PR-G",fecha:"2027-01-02",area:"Diseño"},d);
  const t=created.result.tarea;
  const edited=mutate(edit,{tarea_id:String(t.id),revision:t.revision,fecha:"",responsable_id:"",area:""},created.data);
  assert.equal(edited.result.tarea.fecha,null);assert.equal(edited.result.tarea.area,null);assert.equal(edited.result.tarea.responsable_id,null);
});
