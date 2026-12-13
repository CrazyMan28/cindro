import QtQuick
import QtTest
import "../qml/ModelSettings.js" as Models

// F1: the ChatGPT device code the desktop shows (Models page and onboarding
// chat) must be one Codex is still polling for. auth.chatgpt.login arrives both
// as the RPC reply (with the code) and as the broadcast event when a sign-in
// ends; an ended sign-in's code can never sign anyone in.
TestCase {
    name: "ChatgptLogin"

    readonly property var live: ({loginId: "L2", userCode: "AB12-CD345", type: "chatgptDeviceCode",
                                  verificationUrl: "https://auth.openai.com/codex/device"})

    function test_replyShowsTheCode() {
        compare(Models.chatgptLogin({}, live, "").userCode, "AB12-CD345")
    }

    function test_endedSignInDropsItsCode() {
        compare(Models.chatgptLogin(live, {loginId: "L2", success: true, error: null}, ""), ({}))
        compare(Models.chatgptLogin(live, {loginId: "L2", success: false, error: "Login was not completed"}, ""), ({}))
        compare(Models.chatgptLogin(live, {loginId: "L2", success: false,
            error: "ChatGPT sign-in stopped because Codex exited. Start it again for a new code."}, ""), ({}))
        compare(Models.chatgptLogin(live, {loginId: "L2", success: false,
            error: "device auth timed out after 15 minutes"}, ""), ({}))
    }

    function test_anOlderSignInEndingKeepsTheLiveCode() {
        compare(Models.chatgptLogin(live, {loginId: "L1", success: false, error: "Login was not completed"}, ""), live)
    }

    function test_signOutOrFailedStartShowsNoCode() {
        compare(Models.chatgptLogin(live, {}, ""), ({}))
        compare(Models.chatgptLogin(live, {}, "failed to request device code"), ({}))
        compare(Models.chatgptLogin(undefined, undefined, "unavailable"), ({}))
    }
}
