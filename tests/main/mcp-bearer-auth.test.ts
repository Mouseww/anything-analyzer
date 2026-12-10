import { createServer } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ session: {} }));
vi.mock("../../src/main/ipc", () => ({ loadLLMConfig: vi.fn() }));
vi.mock("../../src/main/capture/replay-engine", () => ({ ReplayEngine: class {} }));

const timingSafeEqual = vi.hoisted(() => vi.fn());
vi.mock("node:crypto", async (importActual) => {
  const actual = await importActual<typeof import("node:crypto")>();
  timingSafeEqual.mockImplementation(actual.timingSafeEqual);
  return { ...actual, default: actual, timingSafeEqual };
});

import { isValidBearer } from "../../src/main/mcp/bearer-auth";
import { initMCPServer, stopMCPServer } from "../../src/main/mcp/mcp-server";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

describe("MCP bearer token check", () => {
  afterEach(async () => {
    await stopMCPServer();
    timingSafeEqual.mockClear();
  });

  it("accepts only the exact bearer token", () => {
    expect(isValidBearer("Bearer s3cret", "s3cret")).toBe(true);
    expect(isValidBearer("Bearer s3cre", "s3cret")).toBe(false);
    expect(isValidBearer("Bearer s3cret-extra", "s3cret")).toBe(false);
    expect(isValidBearer(undefined, "s3cret")).toBe(false);
  });

  it("compares the server token with timingSafeEqual and rejects a wrong one", async () => {
    const port = await freePort();
    await initMCPServer({} as never, port, true, "s3cret", "127.0.0.1");
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      headers: { authorization: "Bearer wrong" },
    });
    expect(res.status).toBe(401);
    expect(timingSafeEqual).toHaveBeenCalled();
  });
});
