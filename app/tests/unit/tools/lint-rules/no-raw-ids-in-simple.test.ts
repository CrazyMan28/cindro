import rule from "../../../../tools/lint-rules/no-raw-ids-in-simple.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/devices/Devices.tsx`;
const raw = { messageId: "raw" };

tester.run("cindro/no-raw-ids-in-simple", rule, {
  valid: [
    { code: "<li key={d.id} data-id={d.device_id}>{d.name}</li>", filename: f },
    { code: "<Detailed><code>{d.device_id}</code></Detailed>", filename: f },
    { code: "<Detailed><span title={d.fp} /></Detailed>", filename: f },
    { code: "<code>{d.fp}</code>", filename: `${SRC}/screens/devices/DeviceDetailed.tsx` },
    { code: "<p>{session.title}</p>", filename: f },
    { code: "<p>{shortName(d.id)}</p>", filename: f },
    { code: "<span title={d.name} />", filename: f },
    { code: "<li>{String(d.name)}</li>", filename: f },
    // Copy keys that merely end in a word like Fingerprint are text, not ids.
    { code: "<span>{ui.waitingForFingerprint}</span>", filename: f },
    // A route or URL hash is not a content hash.
    { code: "<li>{tab.hash}</li>", filename: f },
    { code: "<li>{window.location.hash}</li>", filename: f },
    { code: "<li>{currentUrl.hash}</li>", filename: f },
    // Tests may show anything.
    { code: "<li>{d.device_id}</li>", filename: `${SRC}/screens/devices/Devices.test.tsx` },
  ],
  invalid: [
    { code: "<li>{d.device_id}</li>", filename: f, errors: [raw] },
    { code: "<li>{job.id}</li>", filename: f, errors: [raw] },
    { code: "<li>{sessionId}</li>", filename: f, errors: [raw] },
    { code: "<li>Key {pin.fp}</li>", filename: f, errors: [raw] },
    { code: "<li>{server.fingerprint}</li>", filename: f, errors: [raw] },
    { code: "<li>{`#${call.uuid}`}</li>", filename: f, errors: [raw] },
    // Through optional chains, operators, string methods and String().
    { code: "<li>{d?.id}</li>", filename: f, errors: [raw] },
    { code: "<li>{d.fp.slice(0, 8)}</li>", filename: f, errors: [raw] },
    { code: "<li>{d.id.toString()}</li>", filename: f, errors: [raw] },
    { code: '<li>{"#" + d.id}</li>', filename: f, errors: [raw] },
    { code: "<li>{d.name ?? d.id}</li>", filename: f, errors: [raw] },
    { code: '<li>{x.request_id ?? ""}</li>', filename: f, errors: [raw] },
    { code: "<li>{d.name ? d.name : d.id}</li>", filename: f, errors: [raw] },
    { code: "<li>{String(d.seq)}</li>", filename: f, errors: [raw] },
    { code: "<li>{String(x.id)}</li>", filename: f, errors: [raw] },
    // Visible attributes.
    { code: "<span title={d.fingerprint} />", filename: f, errors: [raw] },
    { code: "<span aria-label={job.id} />", filename: f, errors: [raw] },
    { code: "<Row label={`Key ${pin.fp}`} />", filename: f, errors: [raw] },
    // A hash on anything but a route or URL is a content hash.
    { code: "<li>{commit.hash}</li>", filename: f, errors: [raw] },
    { code: "<li>{hash}</li>", filename: f, errors: [raw] },
    { code: "<li>{d.device_id}</li>", filename: "C:\\repo\\app\\src\\screens\\devices\\Devices.tsx", errors: [raw] },
  ],
});
