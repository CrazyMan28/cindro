import QtQuick
import QtTest
import "../qml/Lists.js" as Lists

// Event fields from the daemon reach QML through Bridge as QVariantMaps, so a
// nested list is a Qt sequence wrapper, not a JS Array: Array.isArray() is false.
// Qt.application.arguments (a QStringList) is such a wrapper on every Qt 6, so it
// stands in for an event's suggested_replies here.
TestCase {
    name: "Lists"

    function test_wrapperIsNotAnArray() {
        // The trap the old code fell into: keep this so a Qt change is noticed.
        verify(!Array.isArray(Qt.application.arguments))
        verify(Qt.application.arguments instanceof Array)
    }

    function test_toArray() {
        const args = Lists.toArray(Qt.application.arguments)
        verify(Array.isArray(args))
        compare(args.length, Qt.application.arguments.length)
        compare(Lists.toArray(["a", "b"]), ["a", "b"])
        compare(Lists.toArray(null), [])
        compare(Lists.toArray(undefined), [])
        compare(Lists.toArray("abc"), [])
        compare(Lists.toArray({length: 2, 0: "x", 1: "y"}), ["x", "y"])
        compare(Lists.toArray(42), [])
        // Untrusted lengths: never loop on garbage, and cap huge lists.
        compare(Lists.toArray({length: 1e12}).length, 10000)
        compare(Lists.toArray({length: 2.5}), [])
        compare(Lists.toArray({length: -1}), [])
        compare(Lists.toArray(["a", "b", "c"], 2), ["a", "b"])
    }

    function test_suggestedRepliesFromWrapper() {
        // An event exactly as Bridge hands it over: the list is a Qt wrapper.
        const wrapped = Qt.application.arguments   // a QStringList wrapper
        verify(!Array.isArray(wrapped) && wrapped.length > 0)
        const replies = Lists.suggestedReplies({kind: "message", role: "assistant", suggested_replies: wrapped})
        compare(replies.length, Math.min(4, wrapped.length))
        compare(replies[0], wrapped[0])
    }

    function test_suggestedRepliesFilters() {
        compare(Lists.suggestedReplies({suggested_replies: ["Yes", " ", 3, "No", "Later", "Maybe", "Too many"]}),
                ["Yes", "No", "Later", "Maybe"])
        compare(Lists.suggestedReplies({suggested_replies: "Yes"}), [])
        compare(Lists.suggestedReplies({}), [])
        compare(Lists.suggestedReplies(null), [])
    }

    function test_joinForDisplay() {
        compare(Lists.join(Qt.application.arguments, ", ").split(", ").length, Qt.application.arguments.length)
        compare(Lists.join(["a", "b"], ", "), "a, b")
        compare(Lists.join("plain", ", "), "plain")
        compare(Lists.join(null, ", "), "")
    }
}
