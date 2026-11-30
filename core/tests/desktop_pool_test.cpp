#include "jarvis/DesktopPool.h"

#include <cstdio>

using namespace jarvis;

int main()
{
    int failures = 0;
    auto check = [&](bool pass, const char *message) {
        if (!pass) {
            std::fprintf(stderr, "FAIL: %s\n", message);
            ++failures;
        }
    };
    DesktopPool pool(2);
    check(pool.evictionFor("a", {}) == QString(), "free slot accepts a desktop");
    pool.awake("a");
    pool.awake("b");
    check(pool.evictionFor("c", {}) == QString("a"), "least recently used desktop is first to suspend");
    pool.touch("a");
    check(pool.evictionFor("c", {}) == QString("b"), "recently used desktop stays active");
    check(pool.evictionFor("c", {"b"}) == QString("a"), "work and viewers prevent eviction");
    check(!pool.evictionFor("c", {"a", "b"}), "defer if all active desktops are protected");
    check(pool.evictionFor("a", {"a", "b"}) == QString(), "an awake owner shares its existing slot");
    pool.suspended("b");
    check(pool.evictionFor("c", {}) == QString(), "suspension releases capacity");
    pool.awake("c");
    check(pool.evictionFor("b", {"a"}) == QString("c"), "resuming obeys the same cap");
    pool.remove("c");
    check(pool.evictionFor("b", {}) == QString(), "teardown releases capacity");
    return failures != 0;
}
