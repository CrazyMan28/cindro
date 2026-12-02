#include "jarvis/DesktopLease.h"

#include <cstdio>

using namespace jarvis;

int main()
{
    int failures = 0;
    const auto check = [&](bool result, const char *message) {
        if (!result) { std::fprintf(stderr, "FAIL: %s\n", message); ++failures; }
    };
    DesktopLease leases;
    const auto first = leases.acquire("desk-a", "worker-a", "parent-a", 1000, 2000);
    check(first.state == DesktopLease::State::Granted && first.lease.has_value(), "first worker acquires lease");
    if (!first.lease)
        return 1;
    const auto token = first.lease->token;
    check(leases.mayControl("desk-a", "worker-a", 1001), "holder can control desktop");
    check(!leases.mayControl("desk-a", "parent-a", 1001), "parent stops competing for input");
    check(!leases.mayControl("desk-a", "worker-b", 1001), "second worker cannot control desktop");
    check(leases.acquire("desk-a", "worker-b", "parent-a", 1001, 2000).state == DesktopLease::State::Queued,
          "second worker waits");
    check(leases.acquire("desk-a", "worker-b", "parent-a", 1002, 2000).state == DesktopLease::State::Queued,
          "retry does not duplicate queue entry");
    check(leases.acquire("desk-a", "worker-c", "parent-a", 1003, 2000).state == DesktopLease::State::Queued,
          "third worker queues behind second");
    check(leases.acquire("desk-b", "worker-d", "parent-b", 1003, 2000).state == DesktopLease::State::Granted,
          "another desktop operates independently");
    check(!leases.release("desk-a", "worker-b", token), "another worker cannot release lease");
    check(!leases.release("desk-a", "worker-a", "wrong"), "stale token cannot release lease");
    check(!leases.mayControl("desk-a", "worker-a", 3000), "expired holder loses input authority");
    check(!leases.mayControl("desk-a", "parent-a", 3000), "expiry does not race an unstopped previous process");
    check(leases.acquire("desk-a", "worker-b", "parent-a", 3000, 2000).state == DesktopLease::State::Queued,
          "expired lease needs explicit stopped-process release");
    check(!leases.renew("desk-a", "worker-a", token, 3000, 2000), "expired lease cannot be resurrected");
    check(leases.expired(3000).size() == 1, "expiry identifies exact holder requiring cleanup");
    check(leases.release("desk-a", "worker-a", token), "stopped previous holder can release");
    check(leases.acquire("desk-a", "worker-c", "parent-a", 3001, 2000).state == DesktopLease::State::Queued,
          "late contender cannot bypass FIFO");
    const auto second = leases.acquire("desk-a", "worker-b", "parent-a", 3002, 2000);
    check(second.state == DesktopLease::State::Granted && second.lease->token != token,
          "next holder gets a distinct lease generation");
    check(!leases.release("desk-a", "worker-a", token), "old completion cannot release new holder");
    check(leases.renew("desk-a", "worker-b", second.lease->token, 3500, 2000), "live work renews its lease");
    leases.cancel("worker-b");
    check(leases.acquire("desk-a", "worker-c", "parent-a", 3501, 2000).state == DesktopLease::State::Granted,
          "cancellation permits next waiting worker");
    leases.cancel("worker-c");
    check(leases.mayControl("desk-a", "parent-a", 3502), "handback restores owner control");
    check(leases.acquire("", "worker", "parent", 1, 2000).state == DesktopLease::State::Invalid,
          "empty desktop rejected");
    check(leases.acquire("desk", "parent", "parent", 1, 2000).state == DesktopLease::State::Invalid,
          "worker cannot claim to be its parent");
    return failures != 0;
}
