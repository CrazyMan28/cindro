import rule from "../../../../tools/lint-rules/no-raw-ids-in-simple.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/devices/Devices.tsx`;

tester.run("cindro/no-raw-ids-in-simple", rule, {
  valid: [
    { code: "<li key={d.id} data-id={d.device_id}>{d.name}</li>", filename: f },
    { code: "<Detailed><code>{d.device_id}</code></Detailed>", filename: f },
    { code: "<code>{d.fp}</code>", filename: `${SRC}/screens/devices/DeviceDetailed.tsx` },
    { code: "<p>{session.title}</p>", filename: f },
    { code: "<p>{shortName(d.id)}</p>", filename: f },
    // Copy keys that merely end in a word like Fingerprint are text, not ids.
    { code: "<span>{ui.waitingForFingerprint}</span>", filename: f },
  ],
  invalid: [
    { code: "<li>{d.device_id}</li>", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<li>{job.id}</li>", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<li>{sessionId}</li>", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<li>Key {pin.fp}</li>", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<li>{server.fingerprint}</li>", filename: f, errors: [{ messageId: "raw" }] },
    { code: "<li>{`#${call.uuid}`}</li>", filename: f, errors: [{ messageId: "raw" }] },
  ],
});
