/**
 * Checks and cleans uploaded PDFs.
 *
 *   curl --data-binary @file.pdf http://localhost:8787/report
 *   curl --data-binary @file.pdf http://localhost:8787/clean -o clean.pdf
 */
import { LimitError, PDF, PasswordError, PdfError } from "pdfsheaf";

const MIB = 1024 * 1024;
/** Uploads are not to be trusted. A Worker has 128 MB for everything it does at the same time. */
const limits = { memory: 64 * MIB, stream: 32 * MIB, input: 10 * MIB, work: 3000 };

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== "POST" || !request.body) return new Response("Send a PDF with POST to /report or /clean", { status: 405 });
    let doc;
    try {
      doc = await PDF.open(request.body, { limits });
      if (pathname === "/report") {
        return Response.json({ pages: doc.pageCount, title: doc.metadata().title ?? null, findings: doc.audit(), warnings: doc.info().warnings });
      }
      if (pathname === "/clean") {
        const removed = doc.clean();
        return new Response(doc.save(), { headers: { "content-type": "application/pdf", "x-removed": String(removed.reduce((n, r) => n + r.count, 0)) } });
      }
      return new Response("Not found", { status: 404 });
    } catch (error) {
      if (error instanceof LimitError) return new Response("This file is too heavy", { status: 413 });
      if (error instanceof PasswordError) return new Response("This file needs a password", { status: 422 });
      if (error instanceof PdfError) return new Response(error.message, { status: 422 });
      throw error;
    } finally {
      doc?.close();
    }
  },
};
