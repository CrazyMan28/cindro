#pragma once

// TaskRouter — pure placement of a unit of work (E06.04, E06.11, E04.09).
//
//   route(spec, devices, lend) -> {where, ok, needs, reason, label}
//
// where ∈ server_desktop | laptop | laptop_desktop | real_screen |
//         queue_until_online | none
//
// Rules (from the prototype's routeWork, docs/redesign/prototype/engine.js):
//  * The SERVER is the default: a bot's own desktop on cindro-core.
//  * Placement comes only from the task spec (needs/placement) or the user's
//    explicit words ("on my laptop", "use my real screen") — never from a
//    per-message target picker (E06.11).
//  * Real screen: only when asked in words; Never in lend settings => none;
//    laptop offline => queued. It always asks first (policy, E08).
//  * A laptop app => the laptop's isolated desktop (not the user's screen).
//  * Laptop files => the laptop via Outpost; offline => a synced copy on the
//    server when the folder is synced, otherwise queued.
//  * Claude Code runs ONLY on the laptop (global rule 2): laptop online + lent
//    => laptop; otherwise queued. It is never placed on the server.
//  * Dual-boot laptop (E04.09): one machine, two OS identities never online
//    together. Work that needs a specific OS waits for that OS; work that any
//    laptop OS can do runs on whichever is up.
//  * Lend settings switched off => none, with the setting named.

#include <QJsonObject>
#include <QString>
#include <QStringList>

namespace jarvis {

struct RouteSpec {
    QString text;       // the user's words for the task (placement is read from here)
    QString needs;      // explicit spec need: "" | claude-code | laptop-files | laptop-app | laptop-exec | real-screen
    QString placement;  // explicit spec placement: "" | server | laptop | real
    QString os;         // required laptop OS: "" (any) | linux | windows
    QStringList syncedRoots; // folders synced to the server (e.g. "school")
};

struct RouteDevices {
    bool laptopOnline = false;
    QString laptopOs;   // the OS identity currently online: linux | windows | ""
};

struct LendSettings {
    bool files = true;     // laptop files readable by bots
    bool desktop = true;   // laptop isolated desktop lent
    bool claude = true;    // Claude Code lent
    QString real = QStringLiteral("ask"); // real screen: ask | never
    bool exec = false;     // laptop shell execution lent
};

struct RouteResult {
    QString where;
    bool ok = false;
    QString needs;   // what the work is waiting for when queued
    QString reason;
    QString label;
    QJsonObject toJson() const;
};

class TaskRouter {
public:
    static RouteResult route(const RouteSpec &spec, const RouteDevices &dev,
                             const LendSettings &lend);
    static LendSettings lendFromJson(const QJsonObject &o);
};

} // namespace jarvis
