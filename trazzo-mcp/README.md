# Trazo MCP — solo lectura

Integración independiente de Trazo con ChatGPT. No modifica la aplicación existente.

## Estado

Primer prototipo de **solo lectura**; existe un despliegue aislado y protegido en Vercel, pero **no está autorizado ni conectado a ChatGPT**, ni puede acceder a Firestore sin configuración adicional. Requiere completar configuración de seguridad, autenticación OAuth y pruebas. El código se mantiene en la rama `feature/chatgpt-mcp-readonly`.

## Datos

La versión actual de `trazzo-one.vercel.app` utiliza **Firebase Firestore** (proyecto `trazzo-c9eaf`), no Supabase. Las tareas y proyectos residen principalmente en `workspace/proyectos`, como campos `projects`, `standaloneTasks`, `teamMembers`. Las tareas de proyecto están agrupadas en `project.stageTasks[stage]`.

## Endpoints

- `POST /mcp` (JSON-RPC MCP con Streamable HTTP)
- `GET /.well-known/oauth-protected-resource`

Herramientas: `trazzo_resumen`, `trazzo_proyectos`, `trazzo_tareas`.

## Seguridad

- No hay rutas de escritura ni endpoints públicos de datos sin autenticación.
- Verifica tokens JWT firmados mediante JWKS de un emisor OAuth propio, con issuer, audiencia, scope `trazzo:read` y allowlist de `sub`.
- Configuración incompleta => respuesta 503, sin accesos a datos.
- El backend utiliza Firebase Admin únicamente del lado del servidor.
- **Nunca** copiar la cuenta de servicio en el repositorio, ni entregar su JSON por chat.
- Usar un emisor OAuth compatible con ChatGPT, como WorkOS AuthKit con CIMD, flujo authorization code + PKCE, discovery, tokens de duración corta y revocación. Configurar un solo usuario autorizado para comenzar.
- Validar autorización al nivel de usuario y Firestore antes de abrir a otros colaboradores; este prototipo es de un solo propietario.
- Evitar un dominio MCP bajo la misma app de producción hasta validar permisos, límites y logs.

## Variables del proyecto MCP en Vercel

- `TRAZZO_MCP_PUBLIC_URL`: origen HTTPS propio, sin ruta final.
- `TRAZZO_OAUTH_ISSUER`: emisor HTTPS de tokens y metadata OAuth.
- Audiencia OAuth JWT: la URL exacta de `TRAZZO_MCP_PUBLIC_URL` + `/mcp`; no hay variable independiente.
- `TRAZZO_OAUTH_JWKS_URL`: URL HTTPS del conjunto de claves de firma.
- `TRAZZO_ALLOWED_SUBJECTS`: lista separada por comas de sujetos OAuth autorizados, obtenidos del proveedor OAuth (no asumir el correo).
- `TRAZZO_ALLOWED_CLIENT_IDS` (opcional): identificadores de clientes OAuth autorizados; por defecto `https://chatgpt.com/oauth/client.json` (confirmar el cliente real en la primera autorización).
- `TRAZZO_REQUIRED_SCOPE` (opcional): scope exigido, por defecto `openid`. Ajustar si el proveedor admite un scope propio `trazzo:read`.
- `TRAZZO_ALLOWED_ORIGINS` (opcional): orígenes explícitos permitidos.
- `TRAZZO_FIREBASE_SERVICE_ACCOUNT_JSON`: credencial de cuenta de servicio del proyecto Firebase correcto, configurada **solo** en Vercel.

## Despliegue de pruebas y puesta en marcha

Ya se creó el proyecto separado **`trazzo-chatgpt-mcp`**, vinculado a la rama de pruebas, con raíz `trazzo-mcp`, Node 22 y **protección SSO en todos los entornos**. No se modificó el proyecto `trazzo` existente. El primer despliegue compiló correctamente. Se agregó un workflow de GitHub Actions para los tests de solo lectura; su ejecución sobre el commit de creación resultó exitosa. Conectar mediante un emisor OAuth que permita a ChatGPT obtener un token firmado verificable. Configurar la app personalizada en ChatGPT solo después de probar `initialize`, `tools/list`, `tools/call`, autorización válida y rechazos 401/403.

## Pasos de autorización que requieren configuración en las cuentas del propietario

1. En Firebase/Google Cloud, crear una **cuenta de servicio exclusiva para este conector**, con permisos de **solo lectura en Firestore** (principio de mínimo privilegio). Crear o usar credenciales por la interfaz privada del proveedor; **no pegarlas en ChatGPT ni subirlas a GitHub**.
2. En **Vercel > proyecto `trazzo-chatgpt-mcp` > Settings > Environment Variables**, establecer `TRAZZO_FIREBASE_SERVICE_ACCOUNT_JSON` como variable sensible y las variables OAuth listadas arriba. Si el proveedor de Firebase permite federación de identidades en lugar de claves persistentes, preferirla en una iteración de seguridad.
3. Configurar un **proveedor OAuth/OIDC** que permita autorización interactiva de ChatGPT y entregue JWT verificables por JWKS, audiencia y scope `trazzo:read`. El código que valida tokens **no implementa por sí solo** el servidor de autorización OAuth.
4. Después, validar 401/403 de forma segura y comprobar lectura con una cuenta autorizada. Ajustar protección Vercel (actualmente SSO `all`) solo cuando OAuth esté operativo; con SSO `all` ChatGPT no puede llamar al MCP.
5. En ChatGPT, registrar el conector MCP personalizado solo después de las pruebas anteriores.

## Plan OAuth con WorkOS AuthKit

1. Crear un proyecto/entorno en [WorkOS](https://dashboard.workos.com/) y activar AuthKit y su opción de soporte para clientes MCP externos/CIMD.
2. Configurar dominio de AuthKit y cliente permitido. La URL pública estable del MCP debe ser **la URL de Preview de la rama**; no utilizar un URL efímero de cada despliegue ni el dominio de producción de Trazo.
3. Configurar `TRAZZO_OAUTH_ISSUER` y `TRAZZO_OAUTH_JWKS_URL` según metadata real de WorkOS; registrar `TRAZZO_ALLOWED_SUBJECTS` tras confirmar el sujeto real del usuario.
4. Configurar `TRAZZO_MCP_PUBLIC_URL` con el origen HTTPS estable de MCP, y `TRAZZO_ALLOWED_CLIENT_IDS` según el client ID validado. Los tokens deben llevar audiencia **exactamente** `https://<dominio-mcp>/mcp`. La conexión permanecerá cerrada si faltan variables o claims.
5. Verificar el `/.well-known/oauth-protected-resource`, los rechazos 401/403, el alta OAuth y la lectura real; solo después evaluar reducir protección Vercel `all` a `preview` o excepción limitada según riesgos. **No hacer pública la base de datos.**

## Pruebas pendientes

1. Validar el funcionamiento en Vercel con Node runtime y formato de handler compatible; ajustar implementación con documentación del runtime.
2. Prueba de descubrimiento OAuth, autorización y conexión desde ChatGPT.
3. Confirmar exactamente cómo se filtran las tareas activas y su estado con datos reales.
4. Aplicar controles de cuotas, registro de auditoría y tests de regresión antes de permitir cambios.
5. Revisar funcionalidad de MCP con voz en el plan y cliente de ChatGPT del usuario.

Este servidor es un **punto de partida**, no una conexión lista para utilizar.

## Segunda etapa: edición aislada (no habilitada en producción)

Esta rama de prueba añade creación de tareas libres o de proyectos,
edición de nombre, fecha, responsable, área, prioridad y estado realizado.
**Los tres comandos de lectura existentes y su conexión permanecen intactos.**
No se añade ningún comando de escritura a la conexión de lectura normal.

### Activación de un entorno separado

En un proyecto de Vercel separado o un entorno preview configurado exclusivamente
para esta rama, establecer:

- `TRAZZO_MCP_MODE=sandbox`
- `TRAZZO_SANDBOX_PROJECT_ID`: ID de un proyecto Firestore **distinto de
  trazzo-c9eaf**, reservado exclusivamente para datos sintéticos.
- `TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON`: credencial sensible de una cuenta
  de servicio exclusiva del proyecto de pruebas. No subirla al repositorio.
- Las mismas variables de seguridad OAuth correspondientes a este servidor,
  con una URL de recurso y audiencia específicas de la nueva instancia.
  No copiar la credencial Firebase de producción.

La aplicación rechaza al proyecto real, no utiliza su cuenta de servicio ni
tiene fallback a producción; configuración incompleta devuelve 503. Los
datos ficticios iniciales se leen sin escribir hasta la primera mutación.
Todas las mutaciones se ejecutan en una transacción sobre
`mcp_sandbox/synthetic_workspace` del proyecto separado. Si se activa el modo
sandbox, también las tres lecturas consultan únicamente esos datos ficticios.
El cliente OAuth debe volver a autorizar el endpoint separado.

Herramientas adicionales:

- `trazzo_prueba_equipo`: responsables y áreas de ejemplo.
- `trazzo_prueba_crear_tarea`: utilizar un `operacion_id` estable y único;
  repetirlo con los mismos argumentos no duplica la tarea.
- `trazzo_prueba_editar_tarea`: primero buscar la tarea en `trazzo_tareas`,
  usar ID y revisión exactos; si cambió, volver a consultar y revisar la
  modificación. Una edición cambia solo los campos solicitados; no borra
  tareas o proyectos.

### Antes de cualquier escritura sobre el Trazzo real

En el frontend actual, `equipo.html` guarda arrays completos de proyectos y
tareas; otros clientes o pestañas pueden guardar copias desactualizadas.
Una transacción solo en MCP NO evita esas sobrescrituras. Hay que inventariar
todos los escritores actuales (incluido el frontend de proyectos), migrarlos
a operaciones transaccionales con detección explícita de conflictos o a
documentos individuales, y rechazar escrituras antiguas/incompatibles en la
capa de almacenamiento. Verificar simultaneidad, tareas de fase, estados,
asignación, importación y persistencia antes de habilitar una credencial de
escritura de producción. Mantener snapshots/backups y rollback. Por ahora
esta rama no modifica HTML, datos, reglas Firebase ni credenciales reales.

Pruebas: ejecutar `npm install` y `npm test`. El test integral ejecuta
initialize, tools/list, tools/call, JWT firmado de prueba, rechazo de tokens y
lectura/escritura sobre un adaptador sintético; no contacta Firestore real.
