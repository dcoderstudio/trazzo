const productionProject = "trazzo-c9eaf";
export function sandboxMode(env = process.env) {
  return env.TRAZZO_MCP_MODE === "sandbox" || env.VERCEL_GIT_COMMIT_REF === "feature/chatgpt-mcp-task-sandbox";
}

// The sandbox never accepts production credentials, even if somebody
// accidentally configures the production service-account secret here.
export function sandboxConfig(env = process.env) {
  if (!sandboxMode(env)) return null;
  const projectId = env.TRAZZO_SANDBOX_PROJECT_ID?.trim();
  if (!projectId || projectId === productionProject) return null;
  try {
    const serviceAccount = JSON.parse(env.TRAZZO_SANDBOX_SERVICE_ACCOUNT_JSON || "");
    if (serviceAccount.project_id !== projectId || !serviceAccount.client_email || !serviceAccount.private_key) return null;
    return { projectId, serviceAccount };
  } catch {
    return null;
  }
}
