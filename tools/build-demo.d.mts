import type { Server } from "node:http";
export function serve(port?: number): Promise<{ server: Server; port: number }>;
