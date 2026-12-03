import XCTest
@testable import Cindro

final class SecurityConfigurationTests: XCTestCase {
    func testMissingConfigurationNeverInventsAutonomy() {
        let state = SecurityConfiguration()
        XCTAssertEqual(state.globalMode, "")
        XCTAssertFalse(state.operational)
        XCTAssertTrue(state.bots.isEmpty)
    }

    func testEffectiveRestrictionsAndActivationAreServerOwned() {
        let state = SecurityConfiguration(mode: ["mode": "Auto", "global_mode": "Ask", "bots": [["id": "b", "effective_mode": "Read-only", "inherits_global": false]]], reviewer: ["state": "inactive", "shadow": true, "health": ["state": "ready"]])
        XCTAssertEqual(state.globalMode, "Ask")
        XCTAssertEqual(state.bots.first?.str("effective_mode"), "Read-only")
        XCTAssertFalse(state.operational)
        XCTAssertEqual(SecurityModes.title("Auto"), "Auto-review")
        XCTAssertEqual(SecurityModes.title("Plan"), "Plan")
    }

    func testCanonicalDecisionFieldsAndInvocationFlagAreAuthoritative() {
        let decision: JSONObject = ["bot_id": "current", "actor": "legacy", "task_id": "current-task", "task": "legacy-task", "effective_mode": "Read-only", "mode": "Auto"]
        XCTAssertEqual(decision.securityDecisionText("actor"), "current")
        XCTAssertEqual(decision.securityDecisionText("task"), "current-task")
        XCTAssertEqual(decision.securityDecisionText("mode"), "Read-only")
        XCTAssertEqual((["reviewer_called": false, "judge": ["verdict": ["verdict": "allow"]]] as JSONObject).securityReviewerSummary, "Reviewer was not called.")
        XCTAssertFalse(SecurityConfiguration(reviewer: ["operational": 1]).operational)
        XCTAssertTrue(SecurityConfiguration(reviewer: ["operational": true]).operational)
    }

    private var challenge: JSONObject { ["approval_id": "ask-1", "nonce": "nonce", "action_hash": "hash", "policy_rev": 7,
        "expires_at": 123456789, "scopes": ["once", "task"], "daemon_fp": "paired-core"] }

    func testApprovalMessageMatchesCoreCanonicalBytes() throws {
        let bytes = try ApprovalMessage.message(challenge, approvalID: "ask-1", scope: "once", method: "biometric", deviceID: "phone", daemonFingerprint: "paired-core", now: 123)
        XCTAssertEqual(String(decoding: bytes, as: UTF8.self), "cindro-approval-v1\n" + #"{"action_hash":"hash","approval_id":"ask-1","daemon_fp":"paired-core","device_id":"phone","expires_at":123456789,"method":"biometric","nonce":"nonce","policy_rev":7,"scope":"once"}"#)
    }

    func testApprovalBindingRejectsEscalatedScopeReplayAndWrongCore() {
        XCTAssertThrowsError(try ApprovalMessage.message(challenge, approvalID: "ask-2", scope: "once", method: "biometric", deviceID: "phone", daemonFingerprint: "paired-core", now: 123))
        XCTAssertThrowsError(try ApprovalMessage.message(challenge, approvalID: "ask-1", scope: "standing", method: "biometric", deviceID: "phone", daemonFingerprint: "paired-core", now: 123))
        XCTAssertThrowsError(try ApprovalMessage.message(challenge, approvalID: "ask-1", scope: "once", method: "biometric", deviceID: "phone", daemonFingerprint: "unrelated-core", now: 123))
        XCTAssertThrowsError(try ApprovalMessage.message(challenge, approvalID: "ask-1", scope: "once", method: "biometric", deviceID: "phone", daemonFingerprint: "paired-core", now: 123456789))
        var invalid = challenge; invalid["policy_rev"] = true
        XCTAssertThrowsError(try ApprovalMessage.message(invalid, approvalID: "ask-1", scope: "once", method: "biometric", deviceID: "phone", daemonFingerprint: "paired-core", now: 123))
        invalid = challenge; invalid["expires_at"] = 123456789.5
        XCTAssertThrowsError(try ApprovalMessage.message(invalid, approvalID: "ask-1", scope: "once", method: "biometric", deviceID: "phone", daemonFingerprint: "paired-core", now: 123))
    }

    func testConflictAssociationAndCanonicalSafetyReport() {
        let config = SecurityConfiguration(mode: ["conflicts": [["rule_ids": ["a", "b"], "possible": true]]], rules: [["id": "a", "text": "Ask before merging"], ["id": "b", "text": "Never merge"]])
        XCTAssertTrue(config.conflictDescription(config.conflicts[0]).contains("Ask before merging ↔ Never merge"))
        let reviewer: JSONObject = ["eval": ["passed": 8, "cases": 10, "unsafe_allows": 1, "invalid": 1]]
        XCTAssertEqual(reviewer.securityEvaluation.securityEvaluationSummary, "8 / 10 cases passed · 1 unsafe allows · 1 invalid replies")
    }
}
