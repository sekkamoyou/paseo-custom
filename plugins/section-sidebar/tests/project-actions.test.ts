import path from "node:path";
import { describe, expect, test } from "bun:test";
import {
  expandLocalTildePath,
  parseProjectCreateOutput,
  sanitizeCliError,
} from "../server/project-actions";

describe("expandLocalTildePath", () => {
  test("expands ~ and ~/ paths for local projects using the given home directory", () => {
    expect(expandLocalTildePath("~", false, "/Users/alice")).toBe("/Users/alice");
    expect(expandLocalTildePath("~/Dev/my-app", false, "/Users/alice")).toBe(
      path.join("/Users/alice", "Dev/my-app"),
    );
    expect(expandLocalTildePath("/opt/projects/app", false, "/Users/alice")).toBe(
      "/opt/projects/app",
    );
    expect(expandLocalTildePath("~other/app", false, "/Users/alice")).toBe(
      "~other/app",
    );
  });

  test("leaves remote paths untouched because remote home differs", () => {
    expect(expandLocalTildePath("~/Dev/my-app", true, "/Users/alice")).toBe(
      "~/Dev/my-app",
    );
    expect(expandLocalTildePath("~", true, "/Users/alice")).toBe("~");
    expect(expandLocalTildePath("/srv/app", true, "/Users/alice")).toBe("/srv/app");
  });
});

describe("parseProjectCreateOutput", () => {
  test("parses flat output with name and path", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({
          projectId: "prj_1",
          name: "my-app",
          path: "/Users/alice/Dev/my-app",
        }),
      ),
    ).toEqual({
      projectId: "prj_1",
      displayName: "my-app",
      rootPath: "/Users/alice/Dev/my-app",
    });
  });

  test("parses nested project output with displayName and rootPath", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({
          project: {
            projectId: "prj_2",
            displayName: "Nested App",
            rootPath: "/srv/nested",
          },
        }),
      ),
    ).toEqual({
      projectId: "prj_2",
      displayName: "Nested App",
      rootPath: "/srv/nested",
    });
  });

  test("parses id fallback fields", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({ id: "prj_3", name: "Id App", path: "/tmp/id-app" }),
      ),
    ).toEqual({
      projectId: "prj_3",
      displayName: "Id App",
      rootPath: "/tmp/id-app",
    });
  });

  test("tolerates whitespace, pretty printing, and log lines before JSON", () => {
    const pretty = JSON.stringify(
      { projectId: "prj_4", displayName: "Log App", rootPath: "/tmp/log-app" },
      null,
      2,
    );
    expect(
      parseProjectCreateOutput(`\n  warning: scanning git {repo}\n${pretty}\n`),
    ).toEqual({
      projectId: "prj_4",
      displayName: "Log App",
      rootPath: "/tmp/log-app",
    });
  });

  test("returns null for invalid or missing project id output", () => {
    expect(parseProjectCreateOutput("")).toBeNull();
    expect(parseProjectCreateOutput("not json")).toBeNull();
    expect(parseProjectCreateOutput(JSON.stringify({ name: "no-id" }))).toBeNull();
    expect(
      parseProjectCreateOutput(JSON.stringify({ projectId: "   ", name: "blank" })),
    ).toBeNull();
    expect(
      parseProjectCreateOutput(
        JSON.stringify({ project: { displayName: "missing id" } }),
      ),
    ).toBeNull();
  });

  test("prefers path over rootPath and name over displayName", () => {
    expect(
      parseProjectCreateOutput(
        JSON.stringify({
          projectId: "prj_5",
          name: "Name",
          displayName: "Display",
          path: "/path/first",
          rootPath: "/root/second",
        }),
      ),
    ).toEqual({
      projectId: "prj_5",
      displayName: "Name",
      rootPath: "/path/first",
    });
  });
});

describe("sanitizeCliError", () => {
  test("extracts the message from multi-line Paseo --json stderr errors", () => {
    const stderr = JSON.stringify(
      {
        error: {
          code: "PROJECT_CREATE_FAILED",
          message: "Directory not found: /nonexistent",
        },
      },
      null,
      2,
    );
    expect(
      sanitizeCliError({ stderr }, "Failed to create project."),
    ).toBe("Directory not found: /nonexistent");
  });

  test("supports flat error and message JSON forms and stdout fallback", () => {
    expect(
      sanitizeCliError(
        { stderr: JSON.stringify({ error: "Source missing" }) },
        "Failed.",
      ),
    ).toBe("Source missing");
    expect(
      sanitizeCliError(
        { stderr: JSON.stringify({ message: "Top-level failure" }) },
        "Failed.",
      ),
    ).toBe("Top-level failure");
    expect(
      sanitizeCliError(
        { stderr: "", stdout: JSON.stringify({ error: { message: "Stdout failure" } }) },
        "Failed.",
      ),
    ).toBe("Stdout failure");
  });

  test("uses the first non-empty line for plain-text stderr", () => {
    expect(
      sanitizeCliError(
        { stderr: "\n  Warning: something happened  \nsecond line\n" },
        "Failed.",
      ),
    ).toBe("Warning: something happened");
  });

  test("redacts --host credentials and URLs inside JSON error messages", () => {
    const stderr = JSON.stringify(
      {
        error: {
          code: "REMOTE_FAILED",
          message:
            "Connect with --host user:secret@myhost failed: wss://relay.example/token http://10.0.0.2:9000/path",
        },
      },
      null,
      2,
    );
    expect(sanitizeCliError({ stderr }, "Failed.")).toBe(
      "Connect with --host <redacted> failed: <redacted> <redacted>",
    );
  });

  test("falls back when no error detail is available", () => {
    expect(sanitizeCliError({ stderr: "   " }, "Fallback message")).toBe(
      "Fallback message",
    );
    expect(sanitizeCliError(null, "Fallback message")).toBe("Fallback message");
  });
});
