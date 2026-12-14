import { describe, expect, it } from "vitest";
import { appPath, isDetailedFile, isTest } from "../../../../tools/lint-rules/util.js";

describe("appPath: the linted file's path from the app root", () => {
  it("is the path from the cwd when ESLint runs in app/", () => {
    expect(appPath({ filename: "/home/me/cindro/app/src/ui/Button.tsx", cwd: "/home/me/cindro/app" })).toBe("src/ui/Button.tsx");
    expect(appPath({ filename: "/home/me/cindro/app/tests/fake-daemon/server.ts", cwd: "/home/me/cindro/app" })).toBe("tests/fake-daemon/server.ts");
    expect(appPath({ filename: "/home/me/cindro/app/eslint.config.js", cwd: "/home/me/cindro/app" })).toBe("eslint.config.js");
  });

  it("reads from src/ when the cwd is above the app or elsewhere", () => {
    expect(appPath({ filename: "/home/ci/tests/cindro/app/src/copy/strings.ts", cwd: "/" })).toBe("src/copy/strings.ts");
    expect(appPath({ filename: "/home/ci/tests/cindro/app/src/copy/strings.ts", cwd: "/home/ci" })).toBe("src/copy/strings.ts");
    expect(appPath({ filename: "/opt/src/services/cindro/app/src/screens/Home.tsx", cwd: "/opt" })).toBe("src/screens/Home.tsx");
    expect(appPath({ filename: "/srv/x/app/src/ui/Button.tsx", cwd: "/somewhere/else" })).toBe("src/ui/Button.tsx");
  });

  it("reads Windows paths, whatever the cwd", () => {
    expect(appPath({ filename: "C:\\repo\\app\\src\\copy\\strings.ts", cwd: "/" })).toBe("src/copy/strings.ts");
    expect(appPath({ filename: "C:\\repo\\app\\src\\copy\\strings.ts", cwd: "/home/me/app" })).toBe("src/copy/strings.ts");
  });

  it("feeds isTest and isDetailedFile, so folders above the app change nothing", () => {
    const at = (filename: string) => appPath({ filename, cwd: "/" });
    expect(isTest(at("/home/ci/tests/cindro/app/src/copy/strings.ts"))).toBe(false);
    expect(isTest(at("C:\\repo\\app\\src\\ui\\Card.test.tsx"))).toBe(true);
    expect(isDetailedFile(at("/home/me/detailed/cindro/app/src/screens/Home.tsx"))).toBe(false);
    expect(isDetailedFile(at("/x/app/src/screens/bot/WorkerDetailed.tsx"))).toBe(true);
    expect(isDetailedFile(at("/x/app/src/screens/detailed/Workers.tsx"))).toBe(true);
    expect(isDetailedFile(at("/x/app/src/ui/DetailedToggle.tsx"))).toBe(false);
  });
});
