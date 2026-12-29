// Disabled by default. A distinct service account and explicit deployment
// mode are required. Never borrow sandbox or the normal read-only secret.
export const realMode=(env=process.env)=>env.TRAZZO_MCP_MODE==="real-write" || env.VERCEL_GIT_COMMIT_REF==="feature/chatgpt-mcp-real-tasks";
export const RELEASE_MARKER="safe-v1", REV="__trazzo_rev", FLAG="__trazzo_safe_writes";
export function realConfig(env=process.env){
  if(env.TRAZZO_MCP_MODE!=="real-write"||env.TRAZZO_REAL_WRITES_ENABLED!==RELEASE_MARKER)return null;
  try{
    const c=JSON.parse(env.TRAZZO_REAL_WRITE_SERVICE_ACCOUNT_JSON||"");
    if(c.project_id!=="trazzo-c9eaf"||!c.private_key||!c.client_email)return null;
    const writerEmail=env.TRAZZO_REAL_WRITER_EMAIL?.trim();
    if(!writerEmail || !/^[a-z][a-z0-9-]{5,29}@trazzo-c9eaf\.iam\.gserviceaccount\.com$/.test(writerEmail)
       || writerEmail.startsWith("firebase-adminsdk-") || c.client_email!==writerEmail)return null;
    return {projectId:c.project_id,serviceAccount:c};
  }catch{return null;}
}
export function assertReleased(data){
  if(data?.[FLAG]!==RELEASE_MARKER||!Number.isSafeInteger(data[REV])||data[REV]<1||data[REV]>=Number.MAX_SAFE_INTEGER)
    throw new Error("Real writes are not enabled: guard revision or release marker missing.");
}
