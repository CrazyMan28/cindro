import rule from "../../../../tools/lint-rules/empty-state-action.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/home/Home.tsx`;
const missing = { messageId: "missing" };

// Fixtures follow the real API (src/ui): action={{ label, onClick }}; ErrorState takes what/why.
tester.run("cindro/empty-state-action", rule, {
  valid: [
    { code: '<EmptyState title="No bots yet" action={{ label: "Hire a bot", onClick: hire }} />', filename: f },
    { code: '<EmptyState title="No bots yet" body="Hire one to start" action={hireAction} />', filename: f },
    { code: "<ErrorState what=\"Couldn't load\" why=\"Cindro Core didn't answer\" action={{ label: \"Retry\", onClick: retry }} />", filename: f },
    { code: '<ErrorState what="x" why="y" action={retry} />', filename: f },
    // A spread with an explicit action is fine.
    { code: "<EmptyState {...props} action={a} />", filename: f },
    { code: "<Other />", filename: f },
    // Tests may render one without an action to check the type error.
    { code: '<EmptyState title="x" />', filename: `${SRC}/ui/EmptyState.test.tsx` },
    { code: '<EmptyState title="x" />', filename: "C:\\repo\\app\\src\\ui\\EmptyState.test.tsx" },
  ],
  invalid: [
    { code: '<EmptyState title="Nothing here" />', filename: f, errors: [missing] },
    { code: '<ErrorState what="Broke" why="x"></ErrorState>', filename: f, errors: [missing] },
    { code: '<EmptyState title="x" action={undefined} />', filename: f, errors: [missing] },
    { code: '<ui.EmptyState title="x" action={null} />', filename: f, errors: [missing] },
    { code: '<EmptyState title="x" action={false} />', filename: f, errors: [missing] },
    { code: '<EmptyState title="x" action={void 0} />', filename: f, errors: [missing] },
    // A spread no longer hides a missing action: say it explicitly.
    { code: "<EmptyState {...props} />", filename: f, errors: [missing] },
    { code: '<ErrorState {...p} what="x" why="y" />', filename: f, errors: [missing] },
    // Aliases.
    { code: 'const E = EmptyState; const x = <E title="x" />;', filename: f, errors: [missing] },
    { code: 'const Oops = ErrorState; const x = <Oops what="x" why="y" />;', filename: f, errors: [missing] },
    { code: '<EmptyState title="Nothing here" />', filename: "C:\\repo\\app\\src\\screens\\home\\Home.tsx", errors: [missing] },
    { code: '<EmptyState title="Nothing here" />', filename: "/home/ci/tests/cindro/app/src/screens/home/Home.tsx", errors: [missing] },
  ],
});
