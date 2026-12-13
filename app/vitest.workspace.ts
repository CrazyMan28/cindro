import type { TestProjectConfiguration } from "vitest/config";

/**
 * Vitest projects (layers). vite.config.ts loads this list as `test.projects`.
 *
 * - unit:      pure logic (reducers, selectors, protocol pieces) in `*.test.ts`.
 * - component: React components with Testing Library in `*.test.tsx`.
 * - contract:  live tests against a real jarvisd (`tests/contract/**`), added from F04/F07 on.
 *
 * Every project may be empty while the app is young; the scripts pass `--passWithNoTests`
 * where a layer has no tests yet.
 */
export const projects: TestProjectConfiguration[] = [
  {
    extends: true,
    test: {
      name: "unit",
      environment: "node",
      include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
    },
  },
  {
    extends: true,
    test: {
      name: "component",
      environment: "happy-dom",
      include: ["src/**/*.test.tsx", "tests/unit/**/*.test.tsx"],
      setupFiles: ["tests/setup/component.ts"],
    },
  },
  {
    extends: true,
    test: {
      name: "contract",
      environment: "node",
      include: ["tests/contract/**/*.contract.test.ts"],
    },
  },
];

export default projects;
