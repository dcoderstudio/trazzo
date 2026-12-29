import {createHash} from "node:crypto";
import {TaskInputError} from "./sandbox-tasks.js";
const fail=msg=>{throw new TaskInputError(msg)};
const own=(o,k)=>Object.hasOwn(o,k);
const active=p=>p.catId!=="cotizaciones"&&!p.concluded&&!p.quoteArchived;
const id=(a,b)=>String(a)===String(b);
const today=()=>new Date().toLocaleDateString("en-CA",{timeZone:"America/Mexico_City"});
const defaultAreas=["Campo","Logística","Diseño","Dirección","Administración","Taller"];
const standardColumns=[{id:"notstarted",label:"Sin iniciar",isDone:false},{id:"inprogress",label:"En proceso",isDone:false},{id:"done",label:"Terminadas",isDone:true}];
const canonical=x=>Array.isArray(x)?x.map(canonical):x instanceof Date?x.toISOString():x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const digest=x=>createHash("sha256").update(JSON.stringify(canonical(x))).digest("hex");
const safeKey=k=>typeof k==="string"&&k.length>0&&!["__proto__","prototype","constructor"].includes(k);
const common={
 tarea:{type:"string",description:"Nombre exacto de la tarea"},
 fecha:{type:"string",description:"AAAA-MM-DD; vacío para quitar"},
 responsable_id:{type:"string",description:"ID exacto de responsable; vacío para quitar"},
 area:{type:"string",description:"Área exacta; vacío para quitar"},
 prioritaria:{type:"boolean"},
 columna_id:{type:"string",description:"ID de columna de tareas; consultar trazzo_equipo"},
 realizada:{type:"boolean"}
};
const locateFields={
 tarea_id:{type:"string",description:"ID exacto devuelto por trazzo_tareas"},
 proyecto_id_origen:{type:"string",description:"ID del proyecto de origen, vacío si tarea libre"},
 etapa_origen:{type:"string",description:"Etapa de origen exacta, vacío si libre"},
 revision:{type:"string",description:"Revisión devuelta por trazzo_tareas"},
 operacion_id:{type:"string",description:"Identificador único y estable para reintentos"}
};
const destination={
 proyecto_id_destino:{type:"string",description:"ID exacto de proyecto o '' para tarea libre"},
 etapa_destino:{type:"string",description:"Etapa destino; si se omite, etapa actual del proyecto"}
};
const readMeta={annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},securitySchemes:[{type:"oauth2",scopes:["openid"]}],_meta:{securitySchemes:[{type:"oauth2",scopes:["openid"]}]}};
const writeMeta={...readMeta,annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:true,openWorldHint:false}};
const op={operacion_id:locateFields.operacion_id};
const schema=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
export const realTools=[
 {name:"trazzo_equipo",description:"Consultar IDs exactos de responsables, áreas y columnas reales de Trazzo.",inputSchema:schema({}),...readMeta},
 {name:"trazzo_crear_tarea",description:"Crear una tarea real, libre o en etapa de proyecto activo. Confirmar con el usuario el proyecto, nombre y alcance antes de ejecutar.",inputSchema:schema({...common,...destination,...op},["tarea","operacion_id"]),...writeMeta,annotations:{...writeMeta.annotations,destructiveHint:false}},
 {name:"trazzo_editar_tarea",description:"Editar únicamente los campos solicitados de una tarea real; consultar primero la revisión y la ubicación exactas.",inputSchema:schema({...common,...locateFields},["tarea_id","revision","operacion_id","proyecto_id_origen","etapa_origen"]),...writeMeta},
 {name:"trazzo_mover_tarea",description:"Mover una tarea real de proyecto/etapa o a tareas libres, preservando atributos y evitando duplicados. No modifica la etapa del proyecto.",inputSchema:schema({...locateFields,...destination},["tarea_id","revision","operacion_id","proyecto_id_origen","etapa_origen","proyecto_id_destino"]),...writeMeta}
];
const cols=d=>Array.isArray(d.taskColumns)&&d.taskColumns.length?d.taskColumns:standardColumns;
const areaNames=d=>[...new Set([...defaultAreas,...(d.workAreas||[]).map(a=>a.name).filter(Boolean)])];
export function realTeam(d){return {entorno:"REAL",miembros:(d.teamMembers||[]).map(m=>({id:m.id,nombre:m.name})),areas:areaNames(d),columnas:cols(d).map(c=>({id:c.id,nombre:c.label,terminada:!!c.isDone}))};}
function locations(d){
 const out=[];
 (d.standaloneTasks||[]).forEach((t,i)=>out.push({t,i,p:null,stage:null}));
 (d.projects||[]).filter(active).forEach(p=>Object.entries(p.stageTasks||{}).forEach(([stage,list])=>{if(Array.isArray(list))list.forEach((t,i)=>out.push({t,i,p,stage}));}));
 return out;
}
function revision(loc){return digest({t:loc.t,p:loc.p?.id??null,stage:loc.stage});}
function view(d,loc){const t=loc.t;return {id:t.id,tarea:t.text,realizada:!!t.done,fecha:t.deadline||null,responsable:(d.teamMembers||[]).find(m=>id(m.id,t.resp))?.name||null,responsable_id:t.resp||null,area:t.area||null,prioritaria:!!t.priority,columna_id:t.colStatus||null,proyecto_id:loc.p?.id??null,proyecto:loc.p?.name??null,etapa:loc.stage,revision:revision(loc)};}
export function realRead(result,d){
 if(Array.isArray(result.tareas)){const locs=locations(d);return {...result,entorno:"REAL",tareas:result.tareas.map(row=>{const m=locs.filter(l=>id(l.t.id,row.id)&&id(l.p?.id??null,row.proyecto_id)&&l.stage===row.etapa);return m.length===1?{...row,revision:revision(m[0]),columna_id:m[0].t.colStatus||null}:row;})};}
 if(Array.isArray(result.proyectos))return {...result,entorno:"REAL",proyectos:result.proyectos.map(p=>({...p,etapas:(d.categories||[]).find(c=>c.id===p.categoria)?.stages||[]}))};
 return {...result,entorno:"REAL"};
}
function assertArgs(name,args){const tool=realTools.find(t=>t.name===name);if(!tool||!args||typeof args!=="object"||Array.isArray(args))fail("Argumentos inválidos.");for(const k of Object.keys(args)){const spec=tool.inputSchema.properties[k];if(!spec||typeof args[k]!==spec.type)fail("Campo inválido o no permitido.");}for(const k of tool.inputSchema.required)if(!own(args,k))fail("Falta un campo requerido: "+k);if(!/^[A-Za-z0-9_-]{8,100}$/.test(args.operacion_id))fail("operacion_id inválida.");}
function validDate(s){if(s==="")return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(s))fail("Fecha inválida.");const date=new Date(s+"T00:00:00Z");if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==s)fail("Fecha inválida.");return s;}
function fields(d,args,t={}){
 const o={};
 if(own(args,"tarea")){if(!args.tarea.trim()||args.tarea.trim().length>500)fail("Nombre inválido.");o.text=args.tarea.trim();}
 if(own(args,"fecha"))o.deadline=validDate(args.fecha);
 if(own(args,"responsable_id")){const m=(d.teamMembers||[]).filter(m=>id(m.id,args.responsable_id));if(args.responsable_id!==""&&m.length!==1)fail("Responsable inexistente o ambiguo.");o.resp=args.responsable_id===""?null:m[0].id;}
 if(own(args,"area")){if(args.area!==""&&!areaNames(d).includes(args.area))fail("Área no encontrada.");o.area=args.area||null;}
 if(own(args,"prioritaria"))o.priority=args.prioritaria;
 let done=null,column=null;
 if(own(args,"columna_id")){const matches=cols(d).filter(c=>c.id===args.columna_id);if(matches.length!==1)fail("Columna no encontrada.");column=matches[0];done=!!column.isDone;}
 if(own(args,"realizada")){if(done!==null&&done!==args.realizada)fail("Columna y realizada se contradicen.");done=args.realizada;if(!column){const list=cols(d).filter(c=>!!c.isDone===done);if(!list.length)fail("No existe una columna compatible.");column=list.find(c=>c.id===t.colStatus)||list[0];}}
 if(done!==null){o.done=done;o.colStatus=column.id;if(done!==!!t.done)o.doneAt=done?today():null;}
 return o;
}
// Copy only the arrays/records being changed; preserve Firestore-specific
// objects and unknown unrelated fields without JSON roundtripping.
function copyWorkspace(d){return {...d,standaloneTasks:[...(d.standaloneTasks||[])],projects:(d.projects||[]).map(p=>p.stageTasks&&typeof p.stageTasks==="object"&&!Array.isArray(p.stageTasks)?{...p,stageTasks:Object.fromEntries(Object.entries(p.stageTasks).map(([k,v])=>[k,Array.isArray(v)?[...v]:v]))}:{...p})};}
function source(d,args){
 if(!/^[a-f0-9]{64}$/.test(args.revision))fail("Revisión inválida.");
 const m=locations(d).filter(l=>id(l.t.id,args.tarea_id)&&id(l.p?.id??"",args.proyecto_id_origen)&&String(l.stage??"")===args.etapa_origen);
 if(m.length!==1)fail("Tarea no encontrada o ambigua. Vuelve a consultarla.");
 if(revision(m[0])!==args.revision)fail("La tarea cambió. Consulta antes de continuar.");
 return m[0];
}
function target(d,args){
 const pid=args.proyecto_id_destino||"";
 if(!pid){if(args.etapa_destino)fail("Una tarea libre no tiene etapa.");return {p:null,stage:null,list:d.standaloneTasks};}
 const m=d.projects.filter(p=>active(p)&&id(p.id,pid));if(m.length!==1)fail("Proyecto no activo o ambiguo.");
 const p=m[0],stage=args.etapa_destino||p.stage;
 const cat=(d.categories||[]).find(c=>c.id===p.catId);
 if(!safeKey(stage)||!cat||!Array.isArray(cat.stages)||!cat.stages.includes(stage))fail("Etapa no válida del proyecto.");
 const old=p.stageTasks?.[stage];
 if((!old||old.length===0)&&Array.isArray(cat.templates?.[stage])&&cat.templates[stage].length)
   fail("Esta etapa tiene una plantilla sin inicializar. Ábrela primero en Trazzo para no omitir sus tareas predeterminadas.");
 p.stageTasks??={};if(typeof p.stageTasks!=="object"||Array.isArray(p.stageTasks))fail("Estructura de etapas inválida.");p.stageTasks[stage]??=[];
 if(!Array.isArray(p.stageTasks[stage]))fail("Etapa inválida.");
 return {p,stage,list:p.stageTasks[stage]};
}
function listFor(d,loc){return loc.p?loc.p.stageTasks[loc.stage]:d.standaloneTasks;}
function safeProjects(d){return d.projects.map(p=>{if(p.stageTasks===undefined){const {stageTasks,...rest}=p;return rest;}return p;});}
function patchForLoc(d,...locs){const patch={};if(locs.some(l=>!l.p))patch.standaloneTasks=d.standaloneTasks;if(locs.some(l=>l.p))patch.projects=safeProjects(d);return patch;}
export function operationHash(name,args){assertArgs(name,args);return digest({name,args});}
export function realMutation(name,args,input){
 assertArgs(name,args);const d=copyWorkspace(input);
 if(name==="trazzo_crear_tarea"){
   const patch=fields(d,args);if(!patch.text)fail("La tarea requiere nombre.");
   const dst=target(d,args);
   const tid=(dst.p?"pt_mcp_":"st_mcp_")+digest(args.operacion_id).slice(0,32);
   if(locations(d).some(l=>id(l.t.id,tid)))fail("La tarea ya existe; vuelve a consultar.");
   const order=dst.list.reduce((n,t)=>Number.isFinite(t.sortOrder)?Math.max(n,t.sortOrder):n,-1)+1;
   const t={id:tid,text:patch.text,resp:null,area:null,deadline:null,done:false,colStatus:null,priority:false,notes:"",sortOrder:order,...patch,...(dst.p?{sharedWithTeam:true}:{})};
   dst.list.push(t);const loc={t,p:dst.p,stage:dst.stage};
   return {patch:patchForLoc(d,loc),result:{entorno:"REAL",tarea:view(d,loc)}};
 }
 const src=source(d,args),list=listFor(d,src);
 if(name==="trazzo_editar_tarea"){
   if(!Object.keys(common).some(k=>own(args,k)))fail("Indica al menos un cambio.");
   const t={...src.t,...fields(d,args,src.t)};list[src.i]=t;
   return {patch:patchForLoc(d,src),result:{entorno:"REAL",tarea:view(d,{...src,t})}};
 }
 if(name==="trazzo_mover_tarea"){
   if(id(src.p?.id??"",args.proyecto_id_destino)&&String(src.stage??"")===String(args.etapa_destino||src.p?.stage||""))return {patch:{},result:{entorno:"REAL",tarea:view(d,src)}};
   const dst=target(d,args);
   if(dst.list.some(t=>id(t.id,src.t.id)))fail("El destino ya contiene ese ID.");
   const t={...src.t};if(dst.p)t.sharedWithTeam=true;else delete t.sharedWithTeam;
   list.splice(src.i,1);dst.list.push(t);
   return {patch:patchForLoc(d,src,dst),result:{entorno:"REAL",tarea:view(d,{t,p:dst.p,stage:dst.stage})}};
 }
 fail("Herramienta desconocida.");
}
export function lookupReplay(data,audit){const m=locations(data).filter(l=>id(l.t.id,audit.taskId)&&id(l.p?.id??null,audit.projectId??null)&&l.stage===(audit.stage??null));return {entorno:"REAL",repetida:true,revision_confirmada:audit.revision,tarea:m.length===1?view(data,m[0]):null};}
