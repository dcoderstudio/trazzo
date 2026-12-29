import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { sandboxConfig } from "./sandbox-config.js";
import { fixture, mutate } from "./sandbox-tasks.js";

// No production workspace, no shared app singleton, and no credential fallback.
function sandboxDocument() {
  const config=sandboxConfig();
  if(!config) throw new Error("Sandbox configuration missing or invalid.");
  const name="trazzo-mcp-sandbox-"+config.projectId;
  const app=getApps().find(a=>a.name===name)||initializeApp({projectId:config.projectId,credential:cert(config.serviceAccount)},name);
  const db=getFirestore(app);
  return {db,ref:db.collection("mcp_sandbox").doc("synthetic_workspace")};
}
export async function sandboxWorkspace() {
  const {ref}=sandboxDocument();
  const s=await ref.get();
  return s.exists?s.data():fixture();
}
export async function sandboxMutation(name,args) {
  const {db,ref}=sandboxDocument();
  return db.runTransaction(async tx=>{
    const s=await tx.get(ref);
    const out=mutate(name,args,s.exists?s.data():fixture());
    if(!s.exists) tx.create(ref,out.data);
    else if(out.changed) tx.set(ref,out.data);
    return out.result;
  });
}
