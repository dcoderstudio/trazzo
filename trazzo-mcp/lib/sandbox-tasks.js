import { createHash } from "node:crypto";

export class TaskInputError extends Error {}
const fail = (message) => { throw new TaskInputError(message); };
const hash = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const today = () => new Date().toLocaleDateString("en-CA", {timeZone:"America/Mexico_City"});
const own = (o, k) => Object.hasOwn(o,k);
const idMatch = (a,b) => String(a) === String(b);
const active = p => p.catId !== "cotizaciones" && !p.concluded && !p.quoteArchived;
const areas = ["Campo","Logística","Diseño","Dirección","Administración","Taller"];
const common = {
  tarea: {type:"string",minLength:1,maxLength:500,description:"Nombre de la tarea"},
  fecha: {type:"string",description:"AAAA-MM-DD; cadena vacía quita la fecha"},
  responsable_id: {type:"string",description:"ID exacto del miembro; cadena vacía quita responsable"},
  area: {type:"string",description:"Área exacta; cadena vacía quita área"},
  prioritaria: {type:"boolean"}
};
const writeMeta = {annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},securitySchemes:[{type:"oauth2",scopes:["openid"]}],_meta:{securitySchemes:[{type:"oauth2",scopes:["openid"]}]}};
export const writeTools = [
  {name:"trazzo_prueba_crear_tarea",description:"Crear una tarea SOLO en el espacio ficticio de pruebas; jamás en Trazzo real.",inputSchema:{type:"object",properties:{
    ...common, proyecto_id:{type:"string",description:"ID exacto de proyecto ficticio escrito como texto; omitir o dejar vacío para tarea libre"},
    operacion_id:{type:"string",minLength:8,maxLength:100,description:"Clave estable única; reutilizar exactamente al reintentar la misma creación"}
  },required:["tarea","operacion_id"],additionalProperties:false},...writeMeta},
  {name:"trazzo_prueba_editar_tarea",description:"Editar o completar una tarea SOLO ficticia. Consultar primero la tarea y enviar su revisión exacta; no reutilizar una revisión vieja.",inputSchema:{type:"object",properties:{
    ...common, realizada:{type:"boolean"}, tarea_id:{type:"string",description:"ID exacto de tarea escrito como texto"}, revision:{type:"string",pattern:"^[a-f0-9]{64}$"}
  },required:["tarea_id","revision"],additionalProperties:false},...writeMeta,annotations:{...writeMeta.annotations,destructiveHint:true,idempotentHint:false}}
];

export function fixture() {
  return {
    teamMembers:[{id:"PR-G",name:"Gon (prueba)"},{id:"PR-A",name:"Colaborador (prueba)"}],
    workAreas:areas.map(name=>({name})),
    projects:[{id:1001,name:"Proyecto ficticio de prueba",client:"Cliente ficticio",catId:"fabricacion",stage:"Diseño",stageTasks:{Diseño:[{id:"pt_fixture",text:"Revisar boceto ficticio",resp:"PR-G",area:"Diseño",deadline:null,priority:false,done:false,colStatus:null,sharedWithTeam:true}]}}],
    standaloneTasks:[{id:"st_fixture",text:"Tarea libre ficticia",resp:null,area:"Administración",deadline:null,done:false,colStatus:null,priority:false}]
  };
}
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
};
export const revision = task => hash(canonical(task));
function locations(d) {
  const out = (d.standaloneTasks || []).map((t,i)=>({t, list:d.standaloneTasks, i, p:null, stage:null}));
  for (const p of (d.projects || []).filter(active)) {
    for (const [stage,list] of Object.entries(p.stageTasks || {})) {
      if (Array.isArray(list)) list.forEach((t,i)=>out.push({t,list,i,p,stage}));
    }
  }
  return out;
}
function view(d,loc) {
  const {t,p,stage}=loc;
  return {id:t.id,tarea:t.text,realizada:!!t.done,fecha:t.deadline||null,responsable:(d.teamMembers||[]).find(m=>idMatch(m.id,t.resp))?.name||null,responsable_id:t.resp||null,area:t.area||null,prioritaria:!!t.priority,proyecto_id:p?.id??null,proyecto:p?.name??null,cliente:p?.client??null,etapa:stage,revision:revision(t)};
}
export function withRevisions(result,d) {
  if (!Array.isArray(result.tareas)) return {...result, entorno:"PRUEBAS; todos los datos son ficticios"};
  const locs=locations(d);
  return {...result, entorno:"PRUEBAS; todos los datos son ficticios",tareas:result.tareas.map(row=>{
    const matching=locs.filter(loc=>idMatch(loc.t.id,row.id)&&idMatch(loc.p?.id??null,row.proyecto_id)&&loc.stage===row.etapa);
    return matching.length===1? {...row,revision:revision(matching[0].t)} : row;
  })};
}
function checkArgs(args,allowed) {
  if (!args || typeof args!=="object" || Array.isArray(args)) fail("Argumentos inválidos.");
  if (Object.keys(args).some(k=>!allowed.includes(k))) fail("Campo no permitido.");
}
function validDate(value) {
  if(value===null||value==="") return null;
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail("Fecha inválida; usa AAAA-MM-DD.");
  const d=new Date(value+"T00:00:00Z");
  if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==value) fail("Fecha inválida.");
  return value;
}
function fields(d,args) {
  const patch={};
  if(own(args,"tarea")) {
    if(typeof args.tarea!=="string"||!args.tarea.trim()||args.tarea.trim().length>500) fail("Nombre de tarea inválido.");
    patch.text=args.tarea.trim();
  }
  if(own(args,"fecha")) patch.deadline=validDate(args.fecha);
  if(own(args,"responsable_id")) {
    if(args.responsable_id!==null&&args.responsable_id!==""&&(typeof args.responsable_id!=="string"||!(d.teamMembers||[]).some(m=>m.id===args.responsable_id))) fail("Responsable no encontrado; consulta el ID exacto.");
    patch.resp=args.responsable_id||null;
  }
  if(own(args,"area")) {
    if(args.area!==null&&args.area!==""&&(typeof args.area!=="string"||![...areas,...(d.workAreas||[]).map(a=>a.name)].includes(args.area))) fail("Área no encontrada.");
    patch.area=args.area||null;
  }
  if(own(args,"prioritaria")) {
    if(typeof args.prioritaria!=="boolean") fail("Prioritaria debe ser booleano.");
    patch.priority=args.prioritaria;
  }
  return patch;
}
export function mutate(name,args,input) {
  const d=structuredClone(input);
  const baseKeys=Object.keys(common);
  if (name==="trazzo_prueba_crear_tarea") {
    checkArgs(args,[...baseKeys,"proyecto_id","operacion_id"]);
    const patch=fields(d,args);
    if(!patch.text) fail("La tarea requiere nombre.");
    if(typeof args.operacion_id!=="string"||!/^[a-zA-Z0-9_-]{8,100}$/.test(args.operacion_id)) fail("operacion_id inválida.");
    const pid=args.proyecto_id===""?null:(args.proyecto_id??null);
    const fingerprint=hash(canonical({pid:pid===null?null:String(pid),...patch}));
    const previous=locations(d).find(loc=>loc.t.mcpCreateOp===args.operacion_id);
    if(previous) {
      if(previous.t.mcpCreateHash!==fingerprint) fail("La clave de operación ya se usó con otros datos.");
      return {data:d,changed:false,result:{entorno:"PRUEBAS",repetida:true,tarea:view(d,previous)}};
    }
    if(locations(d).length>=500) fail("Límite de 500 tareas de prueba.");
    let p=null, stage=null,list=d.standaloneTasks??=[];
    if(pid!==null) {
      if(typeof pid!=="string"&&!Number.isSafeInteger(pid)) fail("ID de proyecto inválido.");
      const matches=(d.projects||[]).filter(p=>active(p)&&idMatch(p.id,pid));
      if(matches.length!==1) fail("Proyecto ficticio no encontrado o ambiguo.");
      p=matches[0];stage=p.stage;
      if(typeof stage!=="string"||!stage||["__proto__","constructor","prototype"].includes(stage)) fail("Proyecto sin etapa válida.");
      p.stageTasks??={};
      list=p.stageTasks[stage]??=[];
      if(!Array.isArray(list)) fail("Etapa inválida.");
    }
    const t={id:(p?"pt_mcp_":"st_mcp_")+hash(args.operacion_id).slice(0,32),text:"",resp:null,area:null,deadline:null,done:false,colStatus:null,priority:false,...patch,
      ...(p?{sharedWithTeam:true}:{}),mcpCreateOp:args.operacion_id,mcpCreateHash:fingerprint};
    if(locations(d).some(loc=>idMatch(loc.t.id,t.id))) fail("ID de tarea ya existe.");
    list.push(t);
    return {data:d,changed:true,result:{entorno:"PRUEBAS",repetida:false,tarea:view(d,{t,p,stage})}};
  }
  if(name==="trazzo_prueba_editar_tarea") {
    checkArgs(args,[...baseKeys,"tarea_id","revision","realizada"]);
    if((typeof args.tarea_id!=="string"&&!Number.isSafeInteger(args.tarea_id))||typeof args.revision!=="string"||! /^[a-f0-9]{64}$/.test(args.revision)) fail("ID o revisión inválidos.");
    const matches=locations(d).filter(loc=>idMatch(loc.t.id,args.tarea_id));
    if(matches.length!==1) fail("Tarea no encontrada o ambigua.");
    const loc=matches[0],t=loc.t;
    if(revision(t)!==args.revision) fail("La tarea cambió. Consulta su revisión actual antes de editar.");
    const patch=fields(d,args);
    if(own(args,"realizada")) {
      if(typeof args.realizada!=="boolean") fail("Realizada debe ser booleano.");
      if(args.realizada!==!!t.done) Object.assign(patch,{done:args.realizada,colStatus:args.realizada?"done":null,doneAt:args.realizada?today():null});
    }
    if(!baseKeys.some(k=>own(args,k))&&!own(args,"realizada")) fail("Indica al menos un cambio.");
    loc.t={...t,...patch};loc.list[loc.i]=loc.t;
    return {data:d,changed:revision(t)!==revision(loc.t),result:{entorno:"PRUEBAS",tarea:view(d,loc)}};
  }
  fail("Herramienta no reconocida.");
}
