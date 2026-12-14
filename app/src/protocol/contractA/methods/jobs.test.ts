/** S07 job methods: shapes as a live jarvisd answers them (PLAN S07 build notes). */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { methodNames } from "../registry";
import "./jobs";

describe("job methods", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });

  it("declares jobs.get, jobs.cancel and jobs.respond", () => {
    expect(methodNames()).toEqual(expect.arrayContaining(["jobs.get", "jobs.cancel", "jobs.respond"]));
  });

  it("jobs.get gives the job with its steps", async () => {
    core.handle("jobs.get", (p) => ({
      job: { id: p.id, session_id: "s", title: "Fix CI", state: "running", steps: [{ job_id: p.id, seq: 1, call_id: "c1", tool: "shell", status: "done", args: { cmd: "ls" }, output: "a", started: 1, ended: 2, ok: true }] },
    }));
    const r = await link.call("jobs.get", { id: "j1" });
    expect(r.job.steps).toHaveLength(1);
    expect(r.job.steps[0]?.tool).toBe("shell");
  });

  it("jobs.get keeps no host internals (the prompt, device and worker ids, the worktree)", async () => {
    core.handle("jobs.get", (p) => ({
      job: { id: p.id, state: "running", repo: "/home/sam/cindro", instructions: "SECRET", device_id: "dev_SECRET", external_session: "cs_SECRET", worker_session_id: "ws_SECRET", worktree: "/home/sam/SECRET-wt", steps: [] },
    }));
    const r = await link.call("jobs.get", { id: "j1" });
    expect(JSON.stringify(r)).not.toContain("SECRET");
    expect(r.job).toMatchObject({ id: "j1", state: "running", repo: "/home/sam/cindro" });
  });

  it("jobs.get without steps reads as none", async () => {
    core.handle("jobs.get", (p) => ({ job: { id: p.id, state: "done" } }));
    expect((await link.call("jobs.get", { id: "j1" })).job.steps).toEqual([]);
  });

  it("jobs.cancel answers cancelled, or not for a job that already ended", async () => {
    core.handle("jobs.cancel", (p) => ({ cancelled: p.id === "j1", id: p.id, state: "cancelled" }));
    await expect(link.call("jobs.cancel", { id: "j1" })).resolves.toMatchObject({ cancelled: true });
    await expect(link.call("jobs.cancel", { id: "j2" })).resolves.toMatchObject({ cancelled: false });
  });

  it("jobs.respond sends the id and allow", async () => {
    core.handle("jobs.respond", () => ({ ok: true }));
    await link.call("jobs.respond", { id: "j1", allow: false });
    expect(core.seen("jobs.respond")[0]).toEqual({ id: "j1", allow: false });
  });
});
