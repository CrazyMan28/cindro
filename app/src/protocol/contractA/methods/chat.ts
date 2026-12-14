/**
 * What the chat thread calls (S04): stop a turn, and fetch a file Core offered or an image
 * attachment. Daemon: ControlServer session.cancel, handleFileGet, handleAttachmentGet.
 * `session.send` goes through F06's outbox (CoreLink.send), not through here.
 */
import { z } from "zod";
import { defineMethod } from "../registry";

export const sessionCancel = defineMethod("session.cancel", z.object({ session_id: z.string() }).loose(), z.object({}).loose());

/** A file's bytes, base64 (Core reads the whole file; Contract C inlines small ones on the offer). */
const fileBytes = z.object({ file_id: z.string().optional(), name: z.string().optional(), mime: z.string().optional(), b64: z.string() }).loose();

export const fileGet = defineMethod("file.get", z.object({ file_id: z.string(), session_id: z.string().optional() }), fileBytes);
export const attachmentGet = defineMethod("attachment.get", z.object({ file_id: z.string(), session_id: z.string() }), fileBytes);

declare module "../registry" {
  interface Methods {
    "session.cancel": typeof sessionCancel;
    "file.get": typeof fileGet;
    "attachment.get": typeof attachmentGet;
  }
}
