import {cert,getApps,initializeApp} from "firebase-admin/app";
import {getFirestore} from "firebase-admin/firestore";
import {realConfig,assertReleased,RELEASE_MARKER,REV} from "./real-config.js";
import {realMutation,operationHash,lookupReplay,digest} from "./real-task-ops.js";
export function realDatabase(){
 const c=realConfig();if(!c)throw new Error("Real writer disabled.");
 const name="trazzo-mcp-real-task-writer";
 const app=getApps().find(a=>a.name===name)||initializeApp({projectId:c.projectId,credential:cert(c.serviceAccount)},name);
 const db=getFirestore(app);
 return {db,ref:db.collection("workspace").doc("proyectos"),release:db.collection("mcp_admin").doc("real_write_release")};
}
export async function realWorkspace(){
 const {ref}=realDatabase(),s=await ref.get();if(!s.exists)throw new Error("Workspace missing.");
 return s.data();
}
export function createRealWriter(database=realDatabase){
 return async(name,args)=>{
   const hash=operationHash(name,args);
   const {db,ref,release}=database();
   const audit=db.collection("mcp_task_audit").doc(digest(args.operacion_id));
   return db.runTransaction(async tx=>{
     // All reads precede writes. Check activation marker and backup
     // metadata every time; admin SDK bypasses client security rules.
     const [s,rel,previous]=await Promise.all([tx.get(ref),tx.get(release),tx.get(audit)]);
     if(!s.exists||!rel.exists)throw new Error("Release not initialized.");
     const d=s.data(),r=rel.data();assertReleased(d);
     if(r.version!==RELEASE_MARKER||r.status!=="active"||typeof r.backupId!=="string"||!r.backupId||!Number.isSafeInteger(r.revision)||r.revision>d[REV])throw new Error("Release backup missing.");
     if(previous.exists){
       const p=previous.data();if(p.hash!==hash)throw new Error("Operation ID conflicts with previous operation.");
       return lookupReplay(d,p);
     }
     const out=realMutation(name,args,d),task=out.result.tarea;
     if(Object.keys(out.patch).length)tx.update(ref,{...out.patch,[REV]:d[REV]+1});
     tx.create(audit,{version:RELEASE_MARKER,hash,action:name,taskId:task.id,projectId:task.proyecto_id,stage:task.etapa,revision:task.revision,workspaceRevision:d[REV]+(Object.keys(out.patch).length?1:0),at:new Date().toISOString()});
     return out.result;
   });
 };
}
export const realWrite=createRealWriter();
