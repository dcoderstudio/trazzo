import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {createHandler} from "../api/mcp.js";
import {availableTools,createToolCaller} from "../lib/tools.js";
import {fixture,mutate} from "../lib/sandbox-tasks.js";

const base="https://sandbox.example.org", issuer="https://example.authkit.app";
const keys=["TRAZZO_MCP_MODE","TRAZZO_SANDBOX_PROJECT_ID","TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON","TRAZZO_MCP_PUBLIC_URL","TRAZZO_OAUTH_ISSUER","TRAZZO_OAUTH_JWKS_URL","TRAZZO_ALLOWED_SUBJECTS","TRAZZO_FIREBASE_SERVICE_ACCOUNT_JSON","TRAZZO_ALLOWED_CLIENT_IDS","TRAZZO_REQUIRED_SCOPE","TRAZZO_ALLOWED_ORIGINS"];
const prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
function clear(){for(const key of keys) delete process.env[key];}
function config(sandbox=true){
  clear();
  Object.assign(process.env,{
    TRAZZO_MCP_PUBLIC_URL:base,TRAZZO_OAUTH_ISSUER:issuer,
    TRAZZO_OAUTH_JWKS_URL:issuer+"/jwks",TRAZZO_ALLOWED_SUBJECTS:"test_owner",
    TRAZZO_FIREBASE_SERVICE_ACCOUNT_JSON:"fake-real-credential-never-used",
    ...(sandbox?{TRAZZO_MCP_MODE:"sandbox",TRAZZO_SANDBOX_PROJECT_ID:"test-isolated-database",TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"test-isolated-database",client_email:"fake@example.org",private_key:"fake"})}:{})
  });
}
test("full MCP sequence with signed test JWT and synthetic transactional store",async(t)=>{
  config();
  const {publicKey,privateKey}=await generateKeyPair("ES256");
  const jwk={...await exportJWK(publicKey),kid:"testkey",alg:"ES256"};
  // Only the JWKS request is mocked; the actual authenticate() and JWT
  // verification path is used. The data adapter is entirely synthetic.
  const oldFetch=globalThis.fetch;
  globalThis.fetch=async url=>{
    assert.equal(String(url),issuer+"/jwks");
    return Response.json({keys:[jwk]});
  };
  t.after(()=>{globalThis.fetch=oldFetch;clear();for(const [k,v] of Object.entries(prior)) if(v!==undefined)process.env[k]=v;});
  const sign=(claims={},aud=base+"/mcp")=>new SignJWT({client_id:"https://chatgpt.com/oauth/client.json",scope:"openid",...claims}).setProtectedHeader({alg:"ES256",kid:"testkey"}).setIssuer(issuer).setAudience(aud).setSubject(claims.sub||"test_owner").setIssuedAt().setExpirationTime("5m").sign(privateKey);
  let data=fixture(),prodReads=0,writes=0;
  const call=createToolCaller({readProduction:async()=>{prodReads++;return fixture();},readSandbox:async()=>structuredClone(data),writeSandbox:async(name,args)=>{const o=mutate(name,args,data);data=o.data;writes+=o.changed?1:0;return o.result;}});
  const handler=createHandler({call});
  let id=0;
  const rpc=async(method,params,token)=>{
    const r=await handler(new Request(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},body:JSON.stringify({jsonrpc:"2.0",id:++id,method,params})}));
    return {status:r.status,body:await r.json()};
  };
  const token=await sign();
  assert.equal((await rpc("tools/list",{},null)).status,401);
  assert.equal((await rpc("tools/list",{},await sign({sub:"other"}))).status,403);
  assert.equal((await rpc("tools/list",{},await sign({sub_profile:"ai_agent"}))).status,403);
  assert.equal((await rpc("tools/list",{},await sign({scope:"email"}))).status,403);
  assert.equal((await rpc("tools/list",{},await sign({},"https://elsewhere.example/mcp"))).status,401);
  assert.equal((await rpc("initialize",{},token)).body.result.serverInfo.name,"trazzo-sandbox");
  const list=(await rpc("tools/list",{},token)).body.result.tools;
  assert.equal(list.length,6);
  const invoke=async(name,args)=> (await rpc("tools/call",{name,arguments:args},token)).body.result;
  const unpack=r=>JSON.parse(r.content[0].text);
  assert.equal(unpack(await invoke("trazzo_prueba_equipo",{})).miembros[0].id,"PR-G");
  const o=unpack(await invoke("trazzo_prueba_crear_tarea",{tarea:"Prueba integral",operacion_id:"protocol-op-1",proyecto_id:"1001"}));
  const find=unpack(await invoke("trazzo_tareas",{buscar:"Prueba integral"}));
  assert.equal(find.cantidad,1);assert.equal(find.tareas[0].revision,o.tarea.revision);
  const edited=unpack(await invoke("trazzo_prueba_editar_tarea",{tarea_id:o.tarea.id,revision:o.tarea.revision,prioritaria:true,realizada:true}));
  assert.equal(edited.tarea.realizada,true);
  const done=unpack(await invoke("trazzo_tareas",{pendientes:false,buscar:"Prueba integral"}));
  assert.equal(done.tareas[0].prioritaria,true);
  const stale=await invoke("trazzo_prueba_editar_tarea",{tarea_id:o.tarea.id,revision:o.tarea.revision,prioritaria:false});
  assert.equal(stale.isError,true);assert.match(stale.content[0].text,/cambió/);
  assert.equal(writes,2);assert.equal(prodReads,0);
  // Switch to normal configuration: writes are not exposed or callable.
  config(false);
  assert.equal(availableTools().length,3);
  const denied=await invoke("trazzo_prueba_crear_tarea",{tarea:"No",operacion_id:"denied-001"});
  assert.equal(denied.isError,true);assert.equal(writes,2);
  config();
  delete process.env.TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON;
  assert.equal((await rpc("tools/list",{},token)).status,503);
});
