import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,randomUUID} from "node:crypto";
import {sandboxWorkspace,sandboxMutation} from "../lib/sandbox-firestore.js";
import {revision} from "../lib/sandbox-tasks.js";
import {getApps,deleteApp} from "firebase-admin/app";

// This test may only use a loopback emulator and a randomly named demo
// project. It cannot reach the real Firebase project.
const host=process.env.FIRESTORE_EMULATOR_HOST||"";
const local=/^(127\.0\.0\.1|localhost):\d+$/.test(host);
test("Firestore emulator: persistent transactions, idempotency and concurrent conflict", {skip:!local}, async(t)=>{
  const projectId="demo-trazzo-"+randomUUID().slice(0,8);
  const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
  const keys=["TRAZZO_MCP_MODE","TRAZZO_SANDBOX_PROJECT_ID","TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON"];
  const prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env,{
    TRAZZO_MCP_MODE:"sandbox",
    TRAZZO_SANDBOX_PROJECT_ID:projectId,
    TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:projectId,client_email:"example@"+projectId+".iam.gserviceaccount.com",private_key:privateKey.export({type:"pkcs8",format:"pem"})})
  });
  t.after(async()=>{for(const k of keys) {if(prior[k]===undefined) delete process.env[k];else process.env[k]=prior[k];} for(const app of getApps().filter(a=>a.name==="trazzo-mcp-sandbox-"+projectId))await deleteApp(app);});
  const before=await sandboxWorkspace();
  assert.equal(before.standaloneTasks.length,1);
  const args={tarea:"Tarea persistente de prueba",operacion_id:"emulator-create-1"};
  const [a,b]=await Promise.all([sandboxMutation("trazzo_prueba_crear_tarea",args),sandboxMutation("trazzo_prueba_crear_tarea",args)]);
  assert.equal(a.tarea.id,b.tarea.id);
  const current=await sandboxWorkspace();
  assert.equal(current.standaloneTasks.length,2);
  const raw=current.standaloneTasks.find(t=>t.id===a.tarea.id);
  const rev=revision(raw);
  const edit=(fields)=>sandboxMutation("trazzo_prueba_editar_tarea",{tarea_id:raw.id,revision:rev,...fields});
  const competing=await Promise.allSettled([edit({fecha:"2027-01-12"}),edit({prioritaria:true})]);
  assert.equal(competing.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(competing.filter(r=>r.status==="rejected").length,1);
  assert.match(competing.find(r=>r.status==="rejected").reason.message,/cambió/);
  const after=await sandboxWorkspace();
  const modified=after.standaloneTasks.find(t=>t.id===raw.id);
  assert.ok(modified.deadline==="2027-01-12"||modified.priority===true);
  assert.deepEqual(after.projects,before.projects);
  assert.deepEqual(after.standaloneTasks[0],before.standaloneTasks[0]);
});
