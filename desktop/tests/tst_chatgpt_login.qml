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
        // The pages tell "ended" from "unchanged" by identity (next !== shown).
        verify(Models.chatgptLogin(live, {loginId: "L1", success: false, error: "Login was not completed"}, "") === live)
    }

    function test_aNewCodeBroadcastReplacesTheShownOne() {
        // The daemon broadcasts every new code to all clients.
        const next = {loginId: "L3", userCode: "ZZ99-YY888", verificationUrl: "https://auth.openai.com/codex/device"}
        compare(Models.chatgptLogin(live, next, "").userCode, "ZZ99-YY888")
    }

    function test_anRpcErrorWhileACodeIsShownClearsIt() {
        const next = Models.chatgptLogin(live, {}, "ChatGPT did not answer. Check the internet connection and try again.")
        compare(next, ({}))
        verify(next !== live)
    }

    function test_aCodePastItsExpiryIsNotShown() {
        verify(!Models.chatgptLoginExpired(live, 1000))
        verify(!Models.chatgptLoginExpired({loginId: "L2", userCode: "X", expiresAt: 5000}, 4999))
        verify(Models.chatgptLoginExpired({loginId: "L2", userCode: "X", expiresAt: 5000}, 5000))
        verify(!Models.chatgptLoginExpired({}, 99999999))
    }

    function test_onlyHttpsSignInPagesOpen() {
        verify(Models.chatgptSignInUrl(live) === "https://auth.openai.com/codex/device")
        compare(Models.chatgptSignInUrl({verificationUrl: "file:///etc/passwd"}), "")
        compare(Models.chatgptSignInUrl({verificationUrl: "smb://host/share"}), "")
        compare(Models.chatgptSignInUrl({}), "")
    }

    function test_signOutOrFailedStartShowsNoCode() {
        compare(Models.chatgptLogin(live, {}, ""), ({}))
        compare(Models.chatgptLogin(live, {}, "failed to request device code"), ({}))
        compare(Models.chatgptLogin(undefined, undefined, "unavailable"), ({}))
    }
}
