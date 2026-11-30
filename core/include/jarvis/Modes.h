#pragma once

// E17 — personal modes (focus, sleep, school, driving, away, ... or your own).
//
//   ModeStore     modes(name, channels, urgency threshold, quiet, digest, budget,
//                 layout preset, cadence) + mode_rules(manual | schedule |
//                 calendar | signal, priority, expiry). modes.json.
//   ModeResolver  pure: precedence manual > rule > suggestion, highest rule
//                 priority wins, hysteresis (an automatic switch only after the
//                 previous one settled), IANA time zones + DST. Its output feeds
//                 ONLY the NotificationRouter, the AdmissionController and the
//                 UI — a mode never touches the security policy.

#include <QJsonArray>
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QVector>
#include <optional>

namespace jarvis {

struct PersonalMode {
    QString name;
    QString label;
    QStringList channels = {QStringLiteral("phone"), QStringLiteral("desktop")};
    QString allowFrom = QStringLiteral("high");     // urgency that still interrupts
    bool holdBackground = false;                   // AdmissionController defers background work
    int digestEveryMin = 0;                        // 0 = keep the normal digest cadence
    int backgroundBudgetTokens = 0;                // 0 = no extra budget limit
    QString layoutPreset;                          // UI hint ("minimal", ...)
    QString cadence;                               // check-in cadence hint ("none", "hourly")
    QJsonObject toJson() const;
    static PersonalMode fromJson(const QJsonObject &o);
};

struct ModeRule {
    QString id;
    QString mode;
    QString kind = QStringLiteral("schedule"); // schedule | calendar | signal
    int priority = 0;
    // schedule: days (1=Mon..7=Sun) + HH:MM window (overnight allowed)
    QVector<int> days;
    int startMin = -1, endMin = -1;
    QString calendarMatch;  // calendar: event title contains this (case-insensitive)
    QString signal;         // signal: e.g. "driving" reported by the phone
    bool enabled = true;
    QJsonObject toJson() const;
    static ModeRule fromJson(const QJsonObject &o);
};

struct ModeOverride {
    QString mode;
    qint64 until = 0;   // 0 = until cleared
    QString by;         // device / "user"
    QString reason;
};

struct ResolverInput {
    qint64 nowMs = 0;
    QString tz;
    std::optional<ModeOverride> manual;
    QVector<ModeRule> rules;
    QJsonArray calendarNow;          // events happening now [{title}]
    QStringList activeSignals;       // active device signals
    QString lastMode = QStringLiteral("normal");
    qint64 lastSwitchMs = 0;
    int hysteresisMin = 5;
};

struct ResolvedMode {
    QString mode = QStringLiteral("normal");
    QString source = QStringLiteral("default"); // manual | rule | suggestion | default | hysteresis
    QString reason;
    QString ruleId;
    qint64 until = 0;            // when this mode ends (0 = unknown / manual)
    qint64 nextTransition = 0;   // next scheduled change
    QString nextMode;
    QJsonObject toJson() const;
};

class ModeResolver {
public:
    static ResolvedMode resolve(const ResolverInput &in);
};

class ModeStore {
public:
    static QVector<PersonalMode> builtins();
    void setPath(const QString &p) { m_path = p; load(); }
    bool load();
    bool save() const;
    QVector<PersonalMode> modes() const;
    std::optional<PersonalMode> mode(const QString &name) const;
    bool define(const PersonalMode &m, QString *err = nullptr);
    QVector<ModeRule> rules() const { return m_rules; }
    bool setRule(const ModeRule &r, QString *err = nullptr);
    bool removeRule(const QString &id);
    std::optional<ModeOverride> manual() const { return m_manual; }
    void setManual(const std::optional<ModeOverride> &o) { m_manual = o; save(); }
    QString lastMode() const { return m_lastMode; }
    qint64 lastSwitch() const { return m_lastSwitch; }
    void noteSwitch(const QString &mode, qint64 at) { m_lastMode = mode; m_lastSwitch = at; save(); }

private:
    QString m_path;
    QVector<PersonalMode> m_custom;
    QVector<ModeRule> m_rules;
    std::optional<ModeOverride> m_manual;
    QString m_lastMode = QStringLiteral("normal");
    qint64 m_lastSwitch = 0;
};

} // namespace jarvis
