import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { ActionConflictError } from "@platform/actions";
import { MeetingBotError } from "@platform/connectors";
import { KnowledgeBackendError } from "@platform/knowledge";
import { NotFoundOrForbiddenError, NotLicensedError, UnauthenticatedError } from "@platform/security";
import type { Response } from "express";
import { ZodError } from "zod";
import type { PlatformRequest } from "./auth/http.js";
import { BootcampError } from "./bootcamp.service.js";
import type { Logger } from "./logger.js";

const BOOTCAMP_STATUS = { conflict: 409, empty_answer: 400, not_finished: 409, no_plan: 409, bad_edit: 400, map_full: 409, notes_empty: 400, notes_too_long: 413, already_preparing: 409 } as const satisfies Record<BootcampError["code"], number>;

@Catch()
export class PlatformErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(err: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<PlatformRequest>();
    const requestId = req.requestId;
    const send = (status: number, body: Record<string, unknown>) => res.status(status).json({ ...body, requestId });

    if (err instanceof ZodError) {
      // Report paths and messages only; never echo submitted values.
      return send(400, {
        error: "invalid_request",
        message: "Request validation failed",
        issues: err.issues.map((i) => ({ path: i.path.join(".") || "(body)", message: i.code === "unrecognized_keys" ? "unrecognized field(s)" : i.message })),
      });
    }
    if (err instanceof ActionConflictError) return send(409, { error: err.reason, message: err.message });
    // Licensing is about the deployment, not the user, so it is safe to say so (ADR 0014).
    if (err instanceof NotLicensedError) return send(403, { error: "not_licensed", message: err.message });
    if (err instanceof MeetingBotError) {
      // The message is written for the person who invited the bot; it never carries the link or a passcode.
      const status = {
        invalid_link: 400,
        already_in_meeting: 409,
        busy: 429,
        not_found: 404,
        unavailable: 503,
        protocol_not_ready: 409,
        invalid_protocol: 400,
        protocol_locked: 409,
        open_questions: 409,
        no_recording: 404,
        too_large: 413,
        not_audio: 422,
        empty_transcript: 422,
        unsupported_file: 422,
        agenda_not_read: 422,
        too_long: 422,
        transcriber_unavailable: 503,
      }[err.code];
      if (err.code === "unavailable" || err.code === "transcriber_unavailable") this.logger.warn({ requestId, reason: err.code }, "meeting service unavailable");
      return send(status, { error: `meeting_${err.code}`, message: err.message });
    }
    // Written for the person; never carries what they typed.
    if (err instanceof BootcampError) return send(BOOTCAMP_STATUS[err.code], { error: `bootcamp_${err.code}`, message: err.message });
    if (err instanceof NotFoundOrForbiddenError) return send(404, { error: "not_found", message: "Not found" });
    if (err instanceof UnauthenticatedError) return send(401, { error: "unauthenticated", message: "Authentication required" });
    if (err instanceof KnowledgeBackendError) {
      this.logger.error({ requestId, kind: err.kind }, "knowledge backend error");
      return send(503, { error: "knowledge_unavailable", message: "The knowledge service is unavailable" });
    }
    if (err instanceof HttpException) {
      const status = err.getStatus();
      const code = status === 401 ? "unauthenticated" : status === 403 ? "forbidden" : status === 404 ? "not_found" : "http_error";
      return send(status, { error: code, message: status === 401 ? "Authentication required" : err.message });
    }
    this.logger.error({ requestId, err: err instanceof Error ? { name: err.name, message: err.message } : {} }, "unhandled error");
    return send(500, { error: "internal_error", message: "Internal error" });
  }
}
