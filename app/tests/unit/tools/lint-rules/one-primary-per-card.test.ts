import rule from "../../../../tools/lint-rules/one-primary-per-card.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/cards/VaultCard.tsx`;
const screen = `${SRC}/screens/home/Home.tsx`;
const many = { messageId: "many" };

tester.run("cindro/one-primary-per-card", rule, {
  valid: [
    { code: '<Card><Button variant="primary">Save</Button><Button>Later</Button></Card>', filename: f },
    { code: '<VaultCard><Button variant="primary">Save</Button><Button variant="quiet">Skip</Button></VaultCard>', filename: f },
    // A nested card counts on its own.
    { code: '<Card><Button variant="primary">A</Button><Card><Button variant="primary">B</Button></Card></Card>', filename: f },
    // Outside a card, the rule does not apply.
    { code: '<div><Button variant="primary">A</Button><Button variant="primary">B</Button></div>', filename: f },
    { code: 'export function Home() { return <div><Button variant="primary">A</Button><Button variant="primary">B</Button></div>; }', filename: screen },
    // A secondary CommitButton is not a primary.
    { code: '<Card><CommitButton variant="secondary" effect="x" onClick={f}>a</CommitButton><Button variant="primary">b</Button></Card>', filename: f },
    // Only one branch of a ternary renders; a secondary under && is fine.
    { code: '<Card>{b ? <Button variant="primary">a</Button> : <Button variant="primary">b</Button>}</Card>', filename: f },
    { code: '<Card><Button variant="primary">a</Button>{b && <Button>b</Button>}</Card>', filename: f },
    { code: "<Card>{xs.map((x) => <Button key={x}>{x}</Button>)}</Card>", filename: f },
    // A card's own definition with one primary, or one per return branch.
    { code: 'export function VaultCard() { return <div><Button variant="primary">Save</Button><Button>Later</Button></div>; }', filename: f },
    {
      code: 'export function VaultCard({ ok }: { ok: boolean }) { if (ok) return <div><Button variant="primary">A</Button></div>; return <div><Button variant="primary">B</Button></div>; }',
      filename: f,
    },
    // Tests may render anything.
    { code: 'render(<Card><Button variant="primary">a</Button><Button variant="primary">b</Button></Card>);', filename: `${SRC}/ui/Card.test.tsx` },
    { code: 'export function ApprovalCard() { return <div><Button variant="primary">A</Button><Button variant="primary">B</Button></div>; }', filename: `${SRC}/cards/ApprovalCard.test.tsx` },
  ],
  invalid: [
    {
      code: '<Card><Button variant="primary">Save</Button><Button variant="primary">Send</Button></Card>',
      filename: f,
      errors: [many],
    },
    {
      code: '<SetupCard><div><Button variant="primary">A</Button></div><footer><Button variant={"primary"}>B</Button></footer></SetupCard>',
      filename: f,
      errors: [many],
    },
    // Conditional children, JSX-valued props and aliases still count.
    { code: '<Card><Button variant="primary">a</Button>{b && <Button variant="primary">b</Button>}</Card>', filename: f, errors: [many] },
    { code: '<Card><Button variant="primary">a</Button>{b ? <Button variant="primary">b</Button> : null}</Card>', filename: f, errors: [many] },
    { code: '<Card actions={<><Button variant="primary">a</Button><Button variant="primary">b</Button></>} />', filename: f, errors: [many] },
    { code: '<Card><Footer end={<Button variant="primary">b</Button>} /><Button variant="primary">a</Button></Card>', filename: f, errors: [many] },
    { code: 'const B = Button; const x = <Card><B variant="primary">a</B><B variant="primary">b</B></Card>;', filename: f, errors: [many] },
    // CommitButton (primary by default), HoldButton, EmptyState and ErrorState are primaries.
    { code: '<Card><CommitButton effect="x" onClick={f}>a</CommitButton><Button variant="primary">b</Button></Card>', filename: f, errors: [many] },
    { code: '<Card><CommitButton variant="primary" effect="x" onClick={f}>a</CommitButton><Button variant="primary">b</Button></Card>', filename: f, errors: [many] },
    { code: '<Card><HoldButton onHold={f}>STOP</HoldButton><Button variant="primary">b</Button></Card>', filename: f, errors: [many] },
    { code: '<Card><EmptyState title="x" action={a} /><Button variant="primary">b</Button></Card>', filename: f, errors: [many] },
    { code: '<Card><ErrorState what="x" why="y" action={a} /><EmptyState title="x" action={a} /></Card>', filename: f, errors: [many] },
    // A primary repeated by .map is a primary per item.
    { code: '<Card>{xs.map((x) => <Button key={x} variant="primary">{x}</Button>)}</Card>', filename: f, errors: [{ messageId: "repeated" }] },
    { code: '<Card>{xs.map((x) => { return <Button key={x} variant="primary">{x}</Button>; })}</Card>', filename: f, errors: [{ messageId: "repeated" }] },
    // A card's own definition in *Card.tsx: what it returns is the card.
    {
      code: 'export function ApprovalCard() { return <div><Button variant="primary">Approve</Button><Button variant="primary">Deny</Button></div>; }',
      filename: `${SRC}/cards/ApprovalCard.tsx`,
      errors: [many],
    },
    {
      code: 'export const ApprovalCard = () => (<section><CommitButton effect="x" onClick={f}>Approve</CommitButton><HoldButton onHold={g}>Stop</HoldButton></section>);',
      filename: `${SRC}/cards/ApprovalCard.tsx`,
      errors: [many],
    },
    {
      code: 'export const ApprovalCard = memo(function ApprovalCard() { return <div><Button variant="primary">A</Button><Button variant="primary">B</Button></div>; });',
      filename: `${SRC}/cards/ApprovalCard.tsx`,
      errors: [many],
    },
    // A <Card> root is checked once, not twice.
    {
      code: 'export function VaultCard() { return <Card><Button variant="primary">A</Button><Button variant="primary">B</Button></Card>; }',
      filename: f,
      errors: [many],
    },
    {
      code: 'export function ApprovalCard() { return <div><Button variant="primary">A</Button><Button variant="primary">B</Button></div>; }',
      filename: "C:\\repo\\app\\src\\cards\\ApprovalCard.tsx",
      errors: [many],
    },
  ],
});
