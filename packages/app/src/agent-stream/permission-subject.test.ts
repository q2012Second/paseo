import type { AgentPermissionRequest, ToolCallDetail } from "@getpaseo/protocol/agent-types";
import { describe, expect, it } from "vitest";
import { permissionRequestSubject } from "./permission-subject";

function request(
  call: Pick<AgentPermissionRequest, "name"> & Partial<AgentPermissionRequest>,
): AgentPermissionRequest {
  return { id: "permission-1", provider: "claude", kind: "tool", ...call };
}

const PATH = "/Users/dev/.claude/settings.json";

describe("permissionRequestSubject", () => {
  it("names the file of a read that has no content yet", () => {
    const subject = permissionRequestSubject(
      request({
        name: "Read",
        detail: { type: "read", filePath: PATH },
        input: { file_path: PATH },
      }),
    );

    expect(subject).toEqual({ target: PATH });
  });

  it("shows the arguments a read detail dropped", () => {
    const subject = permissionRequestSubject(
      request({
        name: "Read",
        detail: { type: "read", filePath: PATH },
        input: { file_path: PATH, offset: 200 },
      }),
    );

    expect(subject).toEqual({
      target: PATH,
      body: { type: "unknown", input: { offset: 200 }, output: null },
    });
  });

  it("names the file of an edit and keeps the diff", () => {
    const detail = { type: "edit", filePath: PATH, oldString: "a", newString: "b" } as const;

    const subject = permissionRequestSubject(
      request({
        name: "Edit",
        detail,
        input: { file_path: PATH, old_string: "a", new_string: "b" },
      }),
    );

    expect(subject).toEqual({ target: PATH, body: detail });
  });

  it("shows the edits of an edit detail that carries no text", () => {
    const edits = [{ old_string: "a", new_string: "b" }];

    const subject = permissionRequestSubject(
      request({
        name: "MultiEdit",
        detail: { type: "edit", filePath: PATH },
        input: { file_path: PATH, edits },
      }),
    );

    expect(subject).toEqual({
      target: PATH,
      body: { type: "unknown", input: { edits }, output: null },
    });
  });

  it("keeps the diff of an edit that carries only a unified diff", () => {
    const unifiedDiff = `diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a\n+b`;
    const detail = { type: "edit", filePath: "a.ts", unifiedDiff } as const;

    const subject = permissionRequestSubject(request({ name: "CodexFileChange", detail }));

    expect(subject).toEqual({ target: "a.ts", body: detail });
  });

  it("does not name one file of a diff that changes several", () => {
    const unifiedDiff = [
      "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a\n+b",
      "diff --git a/b.ts b/b.ts\n@@ -1 +1 @@\n-a\n+b",
    ].join("\n\n");
    const detail = { type: "edit", filePath: "a.ts", unifiedDiff } as const;

    const subject = permissionRequestSubject(request({ name: "CodexFileChange", detail }));

    expect(subject).toEqual({ body: detail });
  });

  it("names the file of a write and keeps the content", () => {
    const detail = { type: "write", filePath: PATH, content: "{}" } as const;

    const subject = permissionRequestSubject(
      request({ name: "Write", detail, input: { file_path: PATH, content: "{}" } }),
    );

    expect(subject).toEqual({ target: PATH, body: detail });
  });

  it("shows the searched path beside the pattern", () => {
    const subject = permissionRequestSubject(
      request({
        name: "Grep",
        detail: { type: "search", query: "API_KEY", toolName: "grep" },
        input: { pattern: "API_KEY", path: "/Users/dev/.config" },
      }),
    );

    expect(subject).toEqual({
      target: "API_KEY",
      body: { type: "unknown", input: { path: "/Users/dev/.config" }, output: null },
    });
  });

  it("shows the searched path when it equals the pattern", () => {
    const input = { pattern: "migrations", path: "migrations" };

    const subject = permissionRequestSubject(
      request({
        name: "Grep",
        detail: { type: "search", query: "migrations", toolName: "grep" },
        input,
      }),
    );

    expect(subject).toEqual({
      target: "migrations",
      body: { type: "unknown", input, output: null },
    });
  });

  it("keeps the text of a request that has a label and a text", () => {
    const detail = { type: "plain_text", label: "Pick a branch", text: "main or beta" } as const;

    const subject = permissionRequestSubject(request({ name: "other", detail }));

    expect(subject).toEqual({ target: "Pick a branch", body: detail });
  });

  it("draws no empty body under a description", () => {
    const described = permissionRequestSubject(request({ name: "shell", description: "pwd" }));
    const blank = permissionRequestSubject(request({ name: "shell", description: " " }));

    expect(described).toEqual({});
    expect(blank).toEqual({ body: { type: "unknown", input: null, output: null } });
  });

  it("names the query of a search that lists files", () => {
    const detail: ToolCallDetail = { type: "search", query: "API_KEY", filePaths: [PATH] };

    const subject = permissionRequestSubject(request({ name: "search", detail }));

    expect(subject).toEqual({ target: "API_KEY", body: detail });
  });

  it("names a skill and shows its arguments", () => {
    const subject = permissionRequestSubject(
      request({
        name: "Skill",
        detail: { type: "plain_text", label: "html-report" },
        input: { skill: "html-report", args: "weekly" },
      }),
    );

    expect(subject).toEqual({
      target: "html-report",
      body: { type: "unknown", input: { args: "weekly" }, output: null },
    });
  });

  it("names a sub-agent by its description, else by its type", () => {
    const described = permissionRequestSubject(
      request({
        name: "Task",
        detail: { type: "sub_agent", description: "Find the config", subAgentType: "Explore" },
      }),
    );
    const undescribed = permissionRequestSubject(
      request({ name: "Task", detail: { type: "sub_agent", subAgentType: "Explore" } }),
    );

    expect(described).toEqual({ target: "Find the config" });
    expect(undescribed).toEqual({ target: "Explore" });
  });

  it("names the worktree of a worktree setup", () => {
    const subject = permissionRequestSubject(
      request({
        name: "worktree_setup",
        detail: {
          type: "worktree_setup",
          worktreePath: "/repo/wt",
          branchName: "fix",
          log: "",
          commands: [],
        },
      }),
    );

    expect(subject).toEqual({ target: "/repo/wt" });
  });

  it.each([
    { name: "Bash", detail: { type: "shell", command: "ls" } },
    { name: "WebFetch", detail: { type: "fetch", url: "https://example.com" } },
    { name: "mcp_tool", detail: { type: "unknown", input: { id: 1 }, output: null } },
  ] as const)("keeps the $detail.type body without a target line", ({ name, detail }) => {
    const subject = permissionRequestSubject(request({ name, detail }));

    expect(subject).toEqual({ body: detail });
  });

  it("does not repeat a target that the title already is", () => {
    const subject = permissionRequestSubject(
      request({
        name: "read",
        title: PATH,
        detail: { type: "read", filePath: PATH },
        input: { file_path: PATH },
      }),
    );

    expect(subject).toEqual({});
  });

  it("shows the target when the title only contains it", () => {
    const subject = permissionRequestSubject(
      request({
        name: "read",
        title: `Read ${PATH}.example`,
        detail: { type: "read", filePath: PATH },
      }),
    );

    expect(subject).toEqual({ target: PATH });
  });

  it("keeps the detail when it names nothing and the input is empty", () => {
    const detail = { type: "read", filePath: " " } as const;

    const subject = permissionRequestSubject(request({ name: "Read", detail, input: {} }));

    expect(subject).toEqual({ body: detail });
  });

  it("shows the raw input of a request without a detail", () => {
    const subject = permissionRequestSubject(request({ name: "tool", input: { id: 1 } }));

    expect(subject).toEqual({ body: { type: "unknown", input: { id: 1 }, output: null } });
  });
});
