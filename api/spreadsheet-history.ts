import { metric } from "@vercel/functions";
import { handleSpreadsheetHistoryRequest, WorkspaceAuthError } from "./workspace.js";

export default async function handler(req: any, res: any) {
  const startedAt = performance.now();
  const method = typeof req.method === "string" ? req.method : "GET";
  const operation = method === "GET" ? "read" : method === "POST" ? "append" : "other";
  let outcome = "error";
  try {
    const result = await handleSpreadsheetHistoryRequest(
      method,
      req.body,
      typeof req.headers?.authorization === "string" ? req.headers.authorization : undefined,
      req.headers?.["x-workspace-role"],
    );
    outcome = result.status < 400 ? "success" : "error";
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.payload);
  } catch (error) {
    const status = error instanceof WorkspaceAuthError ? error.status : 500;
    if (status === 500) console.error("Spreadsheet history request failed:", error);
    outcome = "error";
    res.setHeader("Cache-Control", "no-store");
    res.status(status).json({
      error:
        error instanceof WorkspaceAuthError
          ? error.message
          : "Spreadsheet history could not be accessed.",
    });
  } finally {
    metric("workspace.spreadsheet_history_requests", 1, { operation, outcome });
    metric("workspace.spreadsheet_history_duration_ms", performance.now() - startedAt, {
      operation,
      outcome,
    });
  }
}
