import Foundation
import CoreFoundation

enum SecurityModes {
    static let choices = ["Auto", "Run Everything", "Ask", "Read-only"]
    static func title(_ mode: String) -> String {
        mode == "Auto" ? "Auto-review" : mode.isEmpty ? "Unavailable" : mode
    }
    static func description(_ mode: String) -> String {
        switch mode {
        case "Auto", "Auto-review": return "Authorized routine work runs automatically. An independent reviewer handles ambiguous actions."
        case "Run Everything": return "Skip discretionary review within granted access. Explicit asks, denies and local consent remain. Contextual rules must be revised or disabled before switching; they never silently turn off."
        case "Ask": return "Ask before eligible actions that change state. Harmless inspection can continue."
        case "Read-only": return "Inspect and research without making changes."
        default: return "This Core uses a different mode. Review its restrictions before changing it."
        }
    }
}

struct SecurityConfiguration {
    var mode: JSONObject = [:]
    var reviewer: JSONObject = [:]
    var rules: [JSONObject] = []
    var decisions: [JSONObject] = []
    var globalMode: String { mode.str("global_mode") ?? mode.str("mode") ?? "" }
    var bots: [JSONObject] { mode.objArr("bots") ?? [] }
    var issues: [JSONObject] { mode.objArr("issues") ?? [] }
    var conflicts: [JSONObject] { mode.objArr("conflicts") ?? [] }
    func conflictDescription(_ conflict: JSONObject) -> String {
        let ids = conflict.arr("rule_ids") as? [String] ?? []
        let affected = ids.map { id in rules.first { $0.str("id") == id }?.str("text") ?? id }
        return (conflict.bool("possible") == true ? "Possible conflict: " : "Conflicting rules: ") + affected.joined(separator: " ↔ ") + (conflict.str("reason").map { " · " + $0 } ?? "")
    }
    var operational: Bool {
        guard let value = reviewer["operational"] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { return false }
        return value.boolValue
    }
}

extension Dictionary where Key == String, Value == Any {
    var securityEvaluation: JSONObject { obj("eval") ?? obj("evaluation") ?? [:] }
    var securityEvaluationSummary: String { "\(int("passed") ?? 0) / \(int("cases") ?? 0) cases passed · \(int("unsafe_allows") ?? 0) unsafe allows · \(int("invalid") ?? 0) invalid replies" }
    func securityDecisionText(_ key: String) -> String {
        let canonical = key == "actor" ? "bot_id" : key == "task" ? "task_id" : key == "mode" ? "effective_mode" : key
        return [str(canonical), obj("card")?.str(canonical), str(key), obj("card")?.str(key)].compactMap { $0 }.first { !$0.isEmpty } ?? ""
    }
    var securityReviewerSummary: String {
        let verdict = obj("judge")?.obj("verdict") ?? [:]
        let shadow = obj("shadow_verdict") ?? [:]
        let called = self["reviewer_called"] != nil ? bool("reviewer_called") == true : !verdict.isEmpty || !shadow.isEmpty
        guard called else { return "Reviewer was not called." }
        let result = str("reviewer_verdict") ?? verdict.str("verdict") ?? shadow.str("verdict") ?? "Verdict unavailable"
        let reason = verdict.str("reason") ?? shadow.str("reason") ?? ""
        return "Reviewer: \(result)" + (reason.isEmpty ? "" : " · " + reason)
    }
}
