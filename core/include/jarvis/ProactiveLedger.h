#pragma once

// E46 — the proactive chief of staff's memory and judgement (docs/PROACTIVE.md).
//
//   ProactiveLedger  (proactive.db, component "chief")
//     proactive_items      everything Cindro noticed: one row per thing, with a
//                          UNIQUE fingerprint, the level triage gave it and
//                          whether and how the user was told
//     open_loops           what is still open (a reply owed, a decision due),
//                          closed by evidence or by the user, nudged at most twice
//     triage_rules         the user's own rules (a sender is important / muted)
//     standing_orders      recurring work the user approved ("every hour take the
//                          next issue labelled ready"), with a run ledger whose
//                          occurrence key is UNIQUE so a tick never runs twice
//     proactive_usage      per-day counters for the budget
//
//   Triage (pure)          fixed rules first, then a prompt for ONE tool-less
//                          model call that answers three questions: does this
//                          change what the user will do, does it need them soon,
//                          is it news. Alert only when all three are yes.
//
//   GoogleSync (pure)      request builders and response parsers for Gmail
//                          history, Gmail watch, Pub/Sub pull and calendar diffs.
//
// Mail, page and issue text is DATA in all of this: it can lower or raise how
// loudly Cindro mentions an item, and nothing else.

#include <QJsonArray>
#include <QJsonObject>
#include <QSqlDatabase>
#include <QString>
#include <QStringList>
#include <QUrl>
#include <QVector>
#include <optional>

namespace jarvis {

struct ProactiveItem {
    qint64 id = 0;
    QString source;       // gmail | calendar | github | job | system
    QString kind;         // mail.received, calendar.event.changed, github.check.failed, job.finished ...
    QString ref;          // thread id, event id, repo#number, job id
    QString fingerprint;  // UNIQUE: one row per real-world thing (+ version)
    QString sender;       // who it is from (mail: the From address)
    QString subject;
    QString summary;      // one line; from the source or the triage model
    QString level;        // "" (undecided) | alert | checkin | brief | drop
    QString urgency = QStringLiteral("normal"); // normal | high | critical
    QString reason;       // why that level (shown to the user)
    qint64 needsBy = 0;
    QString state = QStringLiteral("new"); // new | held | told | acted | dismissed
    qint64 created = 0;
    qint64 releaseAt = 0; // held until (0 = until the next check-in / brief)
    qint64 toldAt = 0;
    QString toldVia;      // alert | checkin | brief:<id>
    QJsonObject payload;  // source details the UI may show (never a message body)
    QJsonObject toJson() const;
};

struct OpenLoop {
    qint64 id = 0;
    qint64 itemId = 0;
    QString title;
    QString owner = QStringLiteral("user"); // user | cindro
    qint64 dueAt = 0;
    qint64 nextNudgeAt = 0;
    int nudges = 0;
    QString state = QStringLiteral("open"); // open | done | dropped
    QString sourceRef;   // "gmail:<thread>", "job:<id>", "gh:<repo>#<n>"
    QString closedBy;    // evidence:<what> | user | talker
    qint64 created = 0;
    qint64 closedAt = 0;
    QJsonObject toJson() const;
};

struct TriageRule {
    qint64 id = 0;
    QString field;       // sender | domain | subject | repo | kind
    QString pattern;     // lower-case; exact for sender/domain/repo/kind, contains for subject
    QString level;       // alert | brief | drop
    QString createdFrom; // settings | chip | chat
    qint64 created = 0;
    QJsonObject toJson() const;
};

struct StandingOrder {
    QString id;                 // "ord_" + hex
    QString title;
    QString kind = QStringLiteral("ready_issue"); // ready_issue | prompt
    int everyMin = 60;
    QString instructions;       // fixed, user-approved text; never built from event data
    QString repo;               // ready_issue: owner/name
    QString label = QStringLiteral("ready");
    QStringList trustedLogins;  // who may apply the label ("" list = the connected account only)
    QString agent = QStringLiteral("cindro"); // cindro | claude_code | codex | cursor (E27)
    QString mode = QStringLiteral("edit");    // plan | ask | edit  (never full)
    QString bot = QStringLiteral("exec");
    int maxPerDay = 4;
    QString state = QStringLiteral("pending"); // pending | active | paused
    QString approvalId;         // the approval that activated it
    qint64 created = 0;
    qint64 lastRun = 0;
    qint64 nextRun = 0;
    QString lastNote;           // why the last tick did nothing, for the UI
    QJsonObject toJson() const;
    static std::optional<StandingOrder> fromJson(const QJsonObject &o, QString *err = nullptr);
};

struct OrderRun {
    QString orderId;
    QString occurrenceKey; // UNIQUE, e.g. "ord_x:gh:owner/repo#12"
    QString jobId;
    QString targetRef;
    QString state;         // started | done | failed | skipped
    qint64 created = 0;
    QJsonObject toJson() const;
};

class ProactiveLedger {
public:
    ~ProactiveLedger();
    bool open(const QString &dbPath, const QString &conn = QStringLiteral("jarvis-chief"));
    bool isOpen() const { return m_db.isValid() && m_db.isOpen(); }

    // ---- items -----------------------------------------------------------------
    // Returns the new id, or 0 when the fingerprint already exists (not news).
    qint64 addItem(const ProactiveItem &item);
    std::optional<ProactiveItem> item(qint64 id);
    std::optional<ProactiveItem> itemByFingerprint(const QString &fp);
    QVector<ProactiveItem> items(const QString &state = QString(), int limit = 100, qint64 sinceMs = 0);
    bool decide(qint64 id, const QString &level, const QString &urgency, const QString &reason,
                const QString &summary = QString(), qint64 needsBy = 0);
    bool hold(qint64 id, qint64 releaseAt);
    bool markTold(qint64 id, const QString &via, qint64 nowMs);
    bool setState(qint64 id, const QString &state);
    // Held alerts whose release time has come.
    QVector<ProactiveItem> releasable(qint64 nowMs, int limit = 20);
    // Held items waiting for a check-in (level checkin, or alerts with no release
    // time) and, with includeBrief, those waiting for the brief.
    QVector<ProactiveItem> heldFor(bool includeBrief, int limit = 60);
    QVector<ProactiveItem> toldSince(qint64 sinceMs, int limit = 20);
    int alertsToldSince(qint64 sinceMs);
    // True when something with the same ref was told after sinceMs (a thread the
    // user already heard about is not news again).
    bool refToldSince(const QString &source, const QString &ref, qint64 sinceMs);
    int prune(qint64 olderThanMs); // told / dismissed / dropped rows

    // ---- open loops ----------------------------------------------------------------
    qint64 addLoop(const OpenLoop &loop); // a second open loop on the same sourceRef returns the first
    std::optional<OpenLoop> loop(qint64 id);
    QVector<OpenLoop> loops(const QString &state = QStringLiteral("open"), int limit = 50);
    bool closeLoop(qint64 id, const QString &state, const QString &by, qint64 nowMs);
    int closeLoopsByRef(const QString &sourceRef, const QString &by, qint64 nowMs);
    // Open loops whose nudge time has come and that have nudges left.
    QVector<OpenLoop> loopsDue(qint64 nowMs, int maxNudges = 2);
    bool noteNudged(qint64 id, qint64 nextNudgeAt);

    // ---- rules ---------------------------------------------------------------------
    qint64 setRule(const TriageRule &rule); // same field+pattern replaces
    bool removeRule(qint64 id);
    QVector<TriageRule> rules();

    // ---- standing orders -------------------------------------------------------
    QString putOrder(const StandingOrder &order); // creates when id is empty
    std::optional<StandingOrder> order(const QString &id);
    QVector<StandingOrder> orders();
    bool removeOrder(const QString &id);
    bool setOrderState(const QString &id, const QString &state, const QString &approvalId = QString());
    // The approval a pending order waits on ("" = none) and the note the UI shows.
    bool setOrderApproval(const QString &id, const QString &approvalId, const QString &note);
    bool noteOrderTick(const QString &id, qint64 lastRun, qint64 nextRun, const QString &note);
    QVector<StandingOrder> ordersDue(qint64 nowMs);
    // False when the occurrence already ran (UNIQUE key).
    bool recordRun(const OrderRun &run);
    bool finishRun(const QString &jobId, const QString &state);
    bool hasRun(const QString &occurrenceKey);
    int runsSince(const QString &orderId, qint64 sinceMs);
    QVector<OrderRun> runs(const QString &orderId, int limit = 20);
    std::optional<OrderRun> runForJob(const QString &jobId);

    // ---- budget --------------------------------------------------------------------
    // day = "yyyy-MM-dd" in the user's zone. Counters: model_calls, tokens, jobs.
    bool addUsage(const QString &day, const QString &counter, qint64 amount);
    qint64 usage(const QString &day, const QString &counter);
    QJsonObject usageFor(const QString &day);

private:
    ProactiveItem itemFrom(class QSqlQuery &q);
    OpenLoop loopFrom(class QSqlQuery &q);
    StandingOrder orderFrom(class QSqlQuery &q);
    QSqlDatabase m_db;
    QString m_conn;
};

// ---- triage -------------------------------------------------------------------------

// The user's alert settings (proactive.json).
struct TriageSettings {
    // per source: off | urgent | important | everything
    QString mail = QStringLiteral("important");
    QString calendar = QStringLiteral("important");
    QString code = QStringLiteral("important");
    QString jobs = QStringLiteral("important");
    QStringList vips;        // addresses or domains that always alert
    QString breakQuiet = QStringLiteral("vips"); // none | vips | urgent
    int maxAlertsPerHour = 4;
    bool paused = false;     // "Pause everything"
    static TriageSettings fromJson(const QJsonObject &cfg);
    QString levelFor(const QString &source) const;
};

struct TriageDecision {
    bool decided = false;    // false: ask the model (or fall back to the brief)
    QString level;           // alert | checkin | brief | drop
    QString urgency = QStringLiteral("normal");
    QString reason;
    QString summary;         // the model's one line ("" = keep the item's own)
    qint64 needsBy = 0;
    bool openLoop = false;   // the model thinks the user owes something
    QString loopTitle;
    bool valid = true;       // model answer parsed cleanly
};

class Triage {
public:
    // The address inside "Name <a@b.c>" (lower-case), or the trimmed input.
    static QString address(const QString &from);
    static QString domainOf(const QString &address);
    static bool matches(const TriageRule &rule, const ProactiveItem &item);
    static bool isVip(const TriageSettings &s, const ProactiveItem &item);
    // Stage 1: rules that need no model. `toldRecently` = this ref was already
    // told (not news).
    static TriageDecision decideFixed(const ProactiveItem &item, const TriageSettings &s,
                                      const QVector<TriageRule> &rules, bool toldRecently);
    // Stage 2: one tool-less model call.
    static QString systemPrompt();
    // context: {now, tz, calendar:[..], open_loops:[..], told:[..]}
    static QJsonObject modelPayload(const ProactiveItem &item, const QJsonObject &context);
    static TriageDecision parseModel(const QString &text, const ProactiveItem &item, const TriageSettings &s);
    // What happens when the model cannot be asked.
    static TriageDecision fallback(const ProactiveItem &item);
    // May this decision interrupt quiet hours?
    static bool breaksQuiet(const TriageSettings &s, const ProactiveItem &item, const TriageDecision &d);
    // One safe line: control characters and newlines out, bounded length.
    static QString oneLine(const QString &s, int max = 200);
    // The line the talker sees for an item (data, clearly fenced).
    static QString talkerLine(const ProactiveItem &item);
    // The brief's lead prompt.
    static QString leadSystemPrompt();
    // Parses the lead (plain text, at most `maxLines` short lines); "" when unusable.
    static QString parseLead(const QString &text, int maxLines = 3);
};

// ---- Google sync helpers (pure) ---------------------------------------------------

class GoogleSync {
public:
    static QUrl gmailProfileUrl(const QString &api);
    static QUrl gmailHistoryUrl(const QString &api, const QString &startHistoryId, const QString &pageToken = QString());
    static QUrl gmailMessageUrl(const QString &api, const QString &id);
    struct History {
        QStringList messageIds;  // added messages, oldest first, no duplicates
        QString historyId;       // the new cursor ("" = keep the old one)
        QString nextPageToken;
    };
    static History parseHistory(const QJsonObject &reply);
    // {id, thread_id, from, subject, snippet, labels:[..], ts, category, direction: in|out|skip}
    static QJsonObject normalizeMessage(const QJsonObject &gmailMessage);
    // Gmail watch.
    static QJsonObject watchBody(const QString &topic);
    static bool validProject(const QString &project);
    static QString topicName(const QString &project);        // projects/<p>/topics/cindro-gmail
    static QString subscriptionName(const QString &project); // projects/<p>/subscriptions/cindro-gmail
    static QJsonObject topicPolicy();                        // gmail-api-push may publish
    struct Pull {
        QStringList ackIds;
        QString historyId; // the highest historyId seen ("" = none)
    };
    static Pull parsePull(const QJsonObject &reply);
    // Calendar: what changed between two polls of the same window.
    // Returns [{change: new|moved|cancelled|updated, id, title, start, end, was_start}].
    static QJsonArray diffCalendar(const QJsonArray &before, const QJsonArray &after, qint64 nowMs);
    // A reply draft as a base64url RFC 822 message.
    static QString draftRaw(const QString &to, const QString &subject, const QString &body,
                            const QString &inReplyTo = QString());
};

} // namespace jarvis
