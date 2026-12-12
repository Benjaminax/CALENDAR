import { metric } from "@vercel/functions";
import { handleAuthRequest, WorkspaceAuthError } from "./workspace.js";

export default async function handler(req: any, res: any) {
  const startedAt = performance.now();
  let outcome = "error";
  try {
    const result = await handleAuthRequest(
      req.method || "GET",
      typeof req.headers?.authorization === "string" ? req.headers.authorization : undefined,
      req.body?.portalRole,
    );
    outcome = result.status < 400 ? "success" : "error";
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.payload);
  } catch (error) {
    const status = error instanceof WorkspaceAuthError ? error.status : 500;
    if (status === 500) console.error("Google Workspace authentication failed:", error);
    outcome = "error";
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({
      error:
        error instanceof WorkspaceAuthError
          ? error.message
          : "Authentication could not be completed.",
    });
  } finally {
    metric("auth.requests", 1, { outcome });
    metric("auth.request_duration_ms", performance.now() - startedAt, { outcome });
  }
}
