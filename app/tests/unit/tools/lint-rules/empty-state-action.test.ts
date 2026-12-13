import rule from "../../../../tools/lint-rules/empty-state-action.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/home/Home.tsx`;

tester.run("cindro/empty-state-action", rule, {
  valid: [
    { code: '<EmptyState title="No bots yet" action={<Button>Hire a bot</Button>} />', filename: f },
    { code: '<ErrorState title="Couldn\'t load" action={retry} />', filename: f },
    { code: "<EmptyState {...props} />", filename: f },
    { code: "<Other />", filename: f },
    // Tests may render one without an action to check the type error.
    { code: '<EmptyState title="x" />', filename: `${SRC}/ui/EmptyState.test.tsx` },
  ],
  invalid: [
    { code: '<EmptyState title="Nothing here" />', filename: f, errors: [{ messageId: "missing" }] },
    { code: '<ErrorState title="Broke"></ErrorState>', filename: f, errors: [{ messageId: "missing" }] },
    { code: "<EmptyState action={undefined} />", filename: f, errors: [{ messageId: "missing" }] },
    { code: "<ui.EmptyState action={null} />", filename: f, errors: [{ messageId: "missing" }] },
  ],
});
