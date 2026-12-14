import rule from "../../../../tools/lint-rules/one-primary-per-card.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/cards/VaultCard.tsx`;

tester.run("cindro/one-primary-per-card", rule, {
  valid: [
    { code: '<Card><Button variant="primary">Save</Button><Button>Later</Button></Card>', filename: f },
    { code: '<VaultCard><Button variant="primary">Save</Button><Button variant="quiet">Skip</Button></VaultCard>', filename: f },
    // A nested card counts on its own.
    { code: '<Card><Button variant="primary">A</Button><Card><Button variant="primary">B</Button></Card></Card>', filename: f },
    // Outside a card, the rule does not apply.
    { code: '<div><Button variant="primary">A</Button><Button variant="primary">B</Button></div>', filename: f },
  ],
  invalid: [
    {
      code: '<Card><Button variant="primary">Save</Button><Button variant="primary">Send</Button></Card>',
      filename: f,
      errors: [{ messageId: "many" }],
    },
    {
      code: '<SetupCard><div><Button variant="primary">A</Button></div><footer><Button variant={"primary"}>B</Button></footer></SetupCard>',
      filename: f,
      errors: [{ messageId: "many" }],
    },
  ],
});
