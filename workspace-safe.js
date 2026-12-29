/* Concurrency-safe Trazzo workspace saves.
 * Keep the existing document schema; write only intended changes inside
 * Firestore transactions. No optimistic overwrite of unrelated records.
 */
(function(root, factory) {
  if(typeof module === 'object' && module.exports) module.exports=factory();
  else root.TrazzoWorkspace=factory();
})(typeof globalThis !== 'undefined' ? globalThis : this,function(){
  'use strict';
  var REV='__trazzo_rev', MISSING=Symbol('missing');
  var PROD_HOSTS=new Set(['trazzo-one.vercel.app','trazzo-dcoderstudios-projects.vercel.app','trazzo-git-main-dcoderstudios-projects.vercel.app']);
  function plain(o){if(!o||typeof o!=='object')return false;var p=Object.getPrototypeOf(o);return p===null||p===Object.prototype||Object.getPrototypeOf(p)===null;}
  function safeKey(k){if(k==='__proto__'||k==='prototype'||k==='constructor')throw new Conflict('Clave de datos no válida');return k;}
  function Conflict(message){this.name='WorkspaceConflict';this.message=message||'Hay cambios simultáneos en el mismo dato.';if(Error.captureStackTrace)Error.captureStackTrace(this,Conflict);}
  Conflict.prototype=Object.create(Error.prototype);Conflict.prototype.constructor=Conflict;
  function clone(o){
    if(Array.isArray(o))return o.map(clone);
    if(plain(o)){var out={};Object.keys(o).forEach(function(k){out[safeKey(k)]=clone(o[k]);});return out;}
    if(o instanceof Date)return new Date(o.getTime());
    return o; // Firestore Timestamp, GeoPoint, DocumentReference are immutable.
  }
  function equal(a,b){
    if(a===b)return true;
    if(a instanceof Date&&b instanceof Date)return +a===+b;
    if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every(function(v,i){return equal(v,b[i]);});
    if(plain(a)&&plain(b)){var keys=Object.keys(a),bk=Object.keys(b);return keys.length===bk.length&&keys.every(function(k){return Object.prototype.hasOwnProperty.call(b,k)&&equal(a[k],b[k]);});}
    if(a&&b&&typeof a.isEqual==='function'){try{return a.isEqual(b);}catch(_){}}
    return false;
  }
  function value(o,k){return Object.prototype.hasOwnProperty.call(o,k)?o[k]:MISSING;}
  function keyed(arr){
    var m=new Map();
    for(var i=0;i<arr.length;i++){
      var t=arr[i],id=t&&t.id;
      if(!plain(t)||(typeof id!=='string'&&typeof id!=='number')||id===''||m.has(String(id)))return null;
      m.set(String(id),t);
    }
    return m;
  }
  function merge(base,ours,theirs,path){
    if(equal(ours,base))return clone(theirs);
    if(equal(theirs,base))return clone(ours);
    if(equal(ours,theirs))return clone(ours);
    if(base===MISSING||ours===MISSING||theirs===MISSING)throw new Conflict('Conflicto en '+path+'.');
    if(plain(base)&&plain(ours)&&plain(theirs)){
      var out={};
      new Set(Object.keys(base).concat(Object.keys(ours),Object.keys(theirs))).forEach(function(k){
        safeKey(k);var x=merge(value(base,k),value(ours,k),value(theirs,k),path+'.'+k);
        if(x!==MISSING)out[k]=x;
      });
      return out;
    }
    if(Array.isArray(base)&&Array.isArray(ours)&&Array.isArray(theirs)){
      var bm=keyed(base),om=keyed(ours),tm=keyed(theirs);
      if(!bm||!om||!tm)throw new Conflict('Cambios simultáneos en lista '+path+'.');
      var merged=new Map();
      new Set(Array.from(bm.keys()).concat(Array.from(om.keys()),Array.from(tm.keys()))).forEach(function(id){
        var b=bm.has(id)?bm.get(id):MISSING,o=om.has(id)?om.get(id):MISSING,t=tm.has(id)?tm.get(id):MISSING;
        var x=merge(b,o,t,path+'['+id+']');if(x!==MISSING)merged.set(id,x);
      });
      // A concurrent reorder is only compatible if the common surviving
      // ids retain the same order, or both editors requested the same order.
      var survivors=Array.from(bm.keys()).filter(function(id){return om.has(id)&&tm.has(id)&&merged.has(id);});
      var S=new Set(survivors),common=function(m){return Array.from(m.keys()).filter(function(id){return S.has(id);});};
      var bo=common(bm),oo=common(om),to=common(tm);
      var ourReorder=!equal(bo,oo),theirReorder=!equal(bo,to);
      if(ourReorder&&theirReorder&&!equal(oo,to))throw new Conflict('Orden simultáneo incompatible en '+path+'.');
      var first=ourReorder?om:tm,second=ourReorder?tm:om,order=[];
      Array.from(first.keys()).concat(Array.from(second.keys())).forEach(function(id){if(merged.has(id)&&order.indexOf(id)<0)order.push(id);});
      return order.map(function(id){return merged.get(id);});
    }
    throw new Conflict('Conflicto en '+path+'.');
  }
  function taskLocations(d){
    var map=new Map();
    function add(t,loc){if(!t||t.id===undefined||t.id===null)return;var id=String(t.id),arr=map.get(id)||[];arr.push(loc);map.set(id,arr);}
    (d.standaloneTasks||[]).forEach(function(t){add(t,'standalone');});
    (d.projects||[]).forEach(function(p){Object.keys(p.stageTasks||{}).forEach(function(st){var a=p.stageTasks[st];if(Array.isArray(a))a.forEach(function(t){add(t,JSON.stringify([String(p.id),st]));});});});
    map.forEach(function(arr){arr.sort();});return map;
  }
  function assertTaskMoves(base,ours,theirs,result){
    var b=taskLocations(base),o=taskLocations(ours),t=taskLocations(theirs),r=taskLocations(result);
    new Set(Array.from(b.keys()).concat(Array.from(o.keys()),Array.from(t.keys()),Array.from(r.keys()))).forEach(function(id){
      var bb=b.get(id)||[],oo=o.get(id)||[],tt=t.get(id)||[],rr=r.get(id)||[];
      if(!equal(oo,bb)&&!equal(tt,bb)&&!equal(oo,tt))throw new Conflict('La misma tarea fue movida o eliminada simultáneamente.');
      if(rr.length>Math.max(1,bb.length,oo.length,tt.length))throw new Conflict('Se detectó una tarea duplicada por cambios simultáneos.');
    });
  }
  function nextRevision(data){
    if(!Object.prototype.hasOwnProperty.call(data,REV))return 1;
    var n=data[REV];if(!Number.isSafeInteger(n)||n<0||n>=Number.MAX_SAFE_INTEGER)throw new Conflict('Revisión del espacio de trabajo inválida.');
    return n+1;
  }
  // Calculate only top-level fields affected by the user's intent. Inputs
  // are immutable snapshots; remote fields not present in payload never change.
  function patchFor(base,payload,current){
    if(!plain(base)||!plain(payload)||!plain(current))throw new Conflict('Espacio de trabajo inválido.');
    var out={},ours=clone(base);
    Object.keys(payload).forEach(function(k){safeKey(k);if(k===REV)throw new Conflict('La revisión es administrada por el servidor.');
      if(payload[k]===undefined)throw new Conflict('Valor no definido en '+k);
      ours[k]=clone(payload[k]);
      var b=value(base,k),o=payload[k],t=value(current,k);
      if(equal(b,o))return;
      var merged=merge(b,o,t,k);
      if(merged!==MISSING&&!equal(merged,t))out[k]=merged;
    });
    if(Object.prototype.hasOwnProperty.call(out,'projects')||Object.prototype.hasOwnProperty.call(out,'standaloneTasks'))assertTaskMoves(base,ours,current,Object.assign({},current,out));
    return out;
  }
  function transactionUpdate(tx,doc,data,patch){
    if(!Object.keys(patch).length)return false;
    if(Object.prototype.hasOwnProperty.call(patch,REV))throw new Conflict('Revisión inválida en cambios.');
    tx.update(doc,Object.assign({},patch,{[REV]:nextRevision(data)}));return true;
  }
  function notice(message,blocked){
    if(typeof document==='undefined')return;
    var el=document.getElementById('trazzo-save-status');
    if(!el){
      el=document.createElement('div');el.id='trazzo-save-status';el.setAttribute('role','alert');
      el.style.cssText='position:fixed;z-index:999999;bottom:16px;left:12px;right:12px;margin:auto;max-width:660px;padding:14px 16px;background:#852d39;color:white;border-radius:10px;box-shadow:0 6px 18px #0008;font-family:system-ui;font-size:14px;line-height:1.4;display:flex;gap:12px;align-items:center;';
      document.body.appendChild(el);
    }
    el.replaceChildren();var span=document.createElement('span');span.style.flex='1';span.textContent=message;el.appendChild(span);
    if(blocked){var b=document.createElement('button');b.textContent='Recargar';b.style.cssText='background:white;color:#852d39;border:0;border-radius:6px;padding:8px;cursor:pointer';b.onclick=function(){if(confirm('Los cambios que no se guardaron se perderán al recargar. ¿Continuar?'))location.reload();};el.appendChild(b);}
  }
  function makeStore(db,doc,options){
    options=options||{};
    var onError=options.onError||notice, shadow=null, blocked=false, pending=0, refreshing=false, generation=0, queue=Promise.resolve(), subscriber=null;
    var deferred=null, editorTimer=null, pointerActive=false, lastAppliedRev=-1;
    function editing(){
      if(options.isEditing)return options.isEditing();
      if(typeof document==='undefined')return false;
      if(pointerActive)return true;
      var active=document.activeElement;
      if(active&&active.matches&&active.matches('input,textarea,select,[contenteditable="true"]'))return true;
      // These are the app's dialog/overlay conventions. A visible editor
      // holds its original baseline until it closes, so a delayed form
      // cannot silently overwrite a newer task.
      return Array.from(document.querySelectorAll('dialog[open],[id$="Overlay"],[id$="overlay"],.modal-overlay,.eq-modal-overlay,.pdm-tem-overlay')).some(function(el){
        if(!el.getClientRects().length)return false;
        var style=getComputedStyle(el);return style.display!=='none'&&style.visibility!=='hidden'&&Number(style.opacity)!==0;
      });
    }
    function snapshotRev(snap){var d=snap&&snap.exists?snap.data():null;return d&&Number.isSafeInteger(d[REV])?d[REV]:0;}
    function consider(snap){
      if(!snap||!snap.exists||blocked||(snap.metadata&&snap.metadata.hasPendingWrites))return;
      var r=snapshotRev(snap);if(r<lastAppliedRev)return;
      if(deferred&&snapshotRev(deferred)>r)return;
      if(pending||refreshing||(shadow&&editing())) {
        deferred=snap;
        if(typeof window!=='undefined'&&!editorTimer)editorTimer=setInterval(function(){
          if(blocked||!deferred){clearInterval(editorTimer);editorTimer=null;return;}
          if(!editing()&&!pending&&!refreshing){var ready=deferred;deferred=null;clearInterval(editorTimer);editorTimer=null;consider(ready);}
        },350);
        return;
      }
      deferred=null;lastAppliedRev=r;apply(snap);
    }
    if(typeof document!=='undefined'){
      document.addEventListener('pointerdown',function(){pointerActive=true;},true);
      document.addEventListener('pointerup',function(){pointerActive=false;},true);
      document.addEventListener('pointercancel',function(){pointerActive=false;},true);
      window.addEventListener('blur',function(){pointerActive=false;});
    }
    function apply(snap){
      if(!snap||!snap.exists){shadow=null;return;}
      if(snap.metadata&&snap.metadata.hasPendingWrites)return;
      var data=snap.data();if(!data)return;
      shadow=clone(data);if(subscriber)subscriber(snap);
    }
    function subscribe(cb,err){
      subscriber=cb;
      return doc.onSnapshot({includeMetadataChanges:true},function(snap){
        consider(snap);
      },function(e){if(err)err(e);else onError('No se pudieron sincronizar los datos de Trazzo.',false);});
    }
    function freeze(e,committed){
      if(blocked)return;
      blocked=true;generation++;
      onError(committed?'El cambio se guardó, pero no se pudo sincronizar el tablero. Recarga antes de volver a editar.':'No se guardó uno o más cambios: otra sesión modificó los datos o falló la conexión. Conserva lo que escribiste y recarga antes de volver a intentar.',true,e);
    }
    function commit(payload){
      if(blocked||!shadow){var e=new Conflict('Sin una vista sincronizada no se puede guardar.');if(!blocked)freeze(e,false);return Promise.reject(e);}
      var base=clone(shadow),intent=clone(payload),gen=generation;
      try {
        if(!plain(intent)||Object.prototype.hasOwnProperty.call(intent,REV))throw new Conflict('Cambios inválidos.');
        Object.keys(intent).forEach(safeKey);
      } catch(e){freeze(e,false);return Promise.reject(e);}
      // Chain local intents without allowing incoming snapshots to replace
      // in-progress UI state. The server transaction still rereads live data.
      Object.keys(intent).forEach(function(k){shadow[k]=clone(intent[k]);});
      pending++;
      var saved=false;
      var job=queue.then(function(){
        if(blocked||gen!==generation)throw new Conflict('Hay una edición pendiente de revisar.');
        var attemptedRevision=null;
        function execute(){
          return db.runTransaction(async function(tx){
            var snap=await tx.get(doc);if(!snap.exists)throw new Conflict('No se encontró el espacio de trabajo.');
            var current=snap.data(),patch=patchFor(base,intent,current);
            attemptedRevision=current[REV]??0;
            transactionUpdate(tx,doc,current,patch);
          });
        }
        return execute().catch(async function(e){
          // Rules can reject the stale proposed revision before the SDK sees
          // an ABORTED precondition. Only retry once when a fresh authorized
          // read proves that a different revision won concurrently. A true
          // permission or configuration denial is never retried.
          if(e?.code!=='permission-denied'||attemptedRevision===null)throw e;
          var latest=await doc.get({source:'server'});
          if(!latest.exists||!Number.isSafeInteger(latest.data()[REV])||latest.data()[REV]<=attemptedRevision)throw e;
          return execute();
        });
      }).then(function(){saved=true;}).catch(function(e){freeze(e,false);throw e;}).finally(async function(){
        pending--;
        if(blocked||pending)return;
        // Get a fresh authoritative snapshot, not a stale local optimistic
        // snapshot, and don't overwrite newer input started during the fetch.
        refreshing=true;
        try{var snap=await doc.get({source:'server'});refreshing=false;if(!blocked&&!pending)consider(snap);}
        catch(e){freeze(e,saved);}
        finally{refreshing=false;}
      });
      queue=job.catch(function(){});
      return job;
    }
    if(typeof window!=='undefined'&&window.addEventListener)window.addEventListener('beforeunload',function(e){if(pending||blocked){e.preventDefault();e.returnValue='';}});
    return {subscribe:subscribe,commit:commit,blocked:function(){return blocked;},pending:function(){return pending;},flushDeferred:function(){if(deferred&&!pending&&!refreshing&&!blocked&&!editing()){var snap=deferred;deferred=null;consider(snap);}}};
  }
  // Deploy previews of this branch without production Firebase access.
  // Only the known production aliases may initialize the live project.
  // Local end-to-end tests use a demo project and loopback emulators.
  function initialize(firebase,config){
    if(typeof location==='undefined')throw new Error('Entorno no válido.');
    var host=location.hostname;
    if(PROD_HOSTS.has(host))return firebase.initializeApp(config);
    if(['localhost','127.0.0.1','[::1]'].includes(host)){
      var app=firebase.initializeApp({apiKey:'demo-trazzo-ui',authDomain:'demo-trazzo-ui.firebaseapp.com',projectId:'demo-trazzo-ui',storageBucket:'demo-trazzo-ui.appspot.com',messagingSenderId:'123456789',appId:'1:123456789:web:trazzo-ui-test'});
      firebase.firestore().useEmulator('127.0.0.1',8189);
      if(firebase.auth)firebase.auth().useEmulator('http://127.0.0.1:9199',{disableWarnings:true});
      if(firebase.storage)firebase.storage().useEmulator('127.0.0.1',9198);
      return app;
    }
    function display(){var p=document.createElement('div');p.style.cssText='position:fixed;inset:0;z-index:999999;background:#171b26;color:white;display:grid;place-content:center;padding:24px;font:16px system-ui;text-align:center';p.textContent='Versión de pruebas aislada. No se ha conectado a la base de datos real.';document.body.appendChild(p);}
    if(document.body)display();else document.addEventListener('DOMContentLoaded',display);
    throw new Error('Vista previa aislada: acceso al Firebase real deshabilitado.');
  }
  return {REV:REV,Conflict:Conflict,clone:clone,equal:equal,patchFor:patchFor,transactionUpdate:transactionUpdate,nextRevision:nextRevision,makeStore:makeStore,initialize:initialize};
});
