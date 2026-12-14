/**
 * The one way out of a confined Trial (ADR 0017). Neither sandbox can filter by host name, so the sandbox lets a
 * process reach nothing but this HTTP proxy, and the proxy reaches nothing but the hosts the Benchmark lists. A program
 * that doesn't use a proxy reaches no network at all.
 */
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect, type ListenOptions, type Socket } from "node:net";
import type { Duplex } from "node:stream";

/** A host name or address as URLs spell it, so that what is listed and what is asked for compare alike. */
function hostName(host: string): string {
  return new URL(`http://${host}`).hostname.replace(/\.$/, "");
}

/** `host:port` or `host`, an IPv6 address in brackets. */
const HOST_AND_PORT = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::(\d{1,5}))?$/;

/** An allowed host as a Benchmark lists it: a name or address, held to one port if it names one. */
export function parseHost(listed: string): { host: string; port?: number } | undefined {
  const found = HOST_AND_PORT.exec(listed);
  if (!found) return undefined;
  const port = found[2] === undefined ? undefined : Number(found[2]);
  try {
    return { host: hostName(found[1]!), ...(port === undefined ? {} : { port }) };
  } catch {
    return undefined;
  }
}

const REFUSED = "Telemachus: this host is not among the Benchmark's allowedHosts.";

/** Headers meant for the proxy, or for one connection, which are not passed on. */
const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authorization", "proxy-connection", "te", "upgrade"];
const passedOn = (headers: IncomingHttpHeaders): IncomingHttpHeaders =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.includes(name)));

export interface FilteringProxy {
  /** The port it took, when it was asked to listen on one. */
  port: number;
  close(): Promise<void>;
}

/** Whether a host and port are among those a Benchmark lists. */
export function permitted(hosts: string[]): (host: string, port: number) => boolean {
  const allowed = hosts.map(parseHost).filter((h) => h !== undefined);
  return (host, port) => {
    const name = host.replace(/\.$/, "");
    return allowed.some((a) => a.host === name && (a.port === undefined || a.port === port));
  };
}

/**
 * `fetch` held to the listed hosts, for what Telemachus itself asks for on a Trial's behalf, outside the sandbox: a
 * remote MCP server. No redirect is followed, as it would not be checked.
 */
export function listedOnlyFetch(hosts: string[]): (url: string | URL, init?: RequestInit) => Promise<Response> {
  const permits = permitted(hosts);
  return async (url, init) => {
    const { protocol, hostname, port } = new URL(url);
    if (!permits(hostname, Number(port || (protocol === "https:" ? 443 : 80)))) throw new Error(REFUSED);
    return fetch(url, { ...init, redirect: "error" });
  };
}

/** Listens at `at` (a port of this machine, or a unix socket) and passes on only what is asked of a listed host. */
export async function startProxy(hosts: string[], at: ListenOptions): Promise<FilteringProxy> {
  const permits = permitted(hosts);
  const open = new Set<Duplex>();
  const track = (socket: Duplex) => {
    open.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => open.delete(socket));
    return socket;
  };

  const server = createServer((incoming, answer) => {
    let url: URL | undefined;
    try {
      url = new URL(incoming.url!);
    } catch {
      // Not a request to a proxy.
    }
    if (!url || url.protocol !== "http:" || !permits(url.hostname, Number(url.port || 80))) {
      answer.writeHead(403, { "content-type": "text/plain" }).end(REFUSED);
      return;
    }
    const outgoing = httpRequest(
      url,
      // The Host is the URL's, never the client's: what was checked is what is asked for.
      { method: incoming.method, headers: { ...passedOn(incoming.headers), host: url.host } },
      (response) => {
        answer.writeHead(response.statusCode!, passedOn(response.headers));
        response.pipe(answer);
      },
    );
    outgoing.on("error", (e) => {
      if (!answer.headersSent) answer.writeHead(502, { "content-type": "text/plain" });
      answer.end(`Telemachus: ${e.message}`);
    });
    incoming.pipe(outgoing);
  });
  server.on("connection", (socket: Socket) => track(socket));
  server.on("upgrade", (_request, socket) => socket.destroy());
  server.on("connect", (incoming, client: Duplex, head: Buffer) => {
    const target = parseHost(incoming.url ?? "");
    if (!target?.port || !permits(target.host, target.port)) {
      client.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\n${REFUSED}`);
      return;
    }
    const upstream = connect(target.port, target.host.replace(/^\[|\]$/g, ""), () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    track(upstream);
    upstream.on("close", () => client.destroy());
    client.on("close", () => upstream.destroy());
  });

  await new Promise<void>((listening, failed) => {
    server.once("error", failed);
    server.listen(at, () => listening());
  });
  const address = server.address();
  return {
    port: typeof address === "object" && address ? address.port : 0,
    close: () =>
      new Promise((closed) => {
        server.close(() => closed());
        for (const socket of open) socket.destroy();
      }),
  };
}
