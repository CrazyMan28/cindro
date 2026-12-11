// E13: TeamStore (bots, standing sessions, inbox exactly-once, links, holds,
// held queues) and ToolLabeler (every built-in tool maps).
#include "jarvis/TeamStore.h"
#include "jarvis/ToolLabeler.h"

#include <QCoreApplication>
#include <QFile>
#include <QSqlDatabase>
#include <QSqlQuery>
#include <QTemporaryDir>
#include <cstdio>

using namespace jarvis;

namespace {
int g_fail = 0;
void check(bool c, const QString &m)
{
    if (!c) { std::fprintf(stderr, "FAIL: %s\n", qPrintable(m)); ++g_fail; }
}
}

int main(int argc, char **argv)
{
    QCoreApplication app(argc, argv);
    QTemporaryDir td;
    const QString db = td.filePath("team.db");
    {
        TeamStore closed;
        check(!closed.activeWorkersChecked("exec").has_value(), "unavailable team store cannot prove that no workers are active");
        check(!closed.companionPreferencesChecked("exec").has_value(), "unavailable preference storage cannot authorize proactive work");
        check(!closed.heldExists("pending_turn", "s").has_value(),
              "an unavailable store is not mistaken for an empty queue");
        check(!closed.quarantinePendingTurns(), "an unavailable store cannot retire queued work");
        check(!closed.putHeld("pending_turn", "s", QJsonObject{{"text", "x"}}),
              "a queued turn cannot be acknowledged when its store is unavailable");
    }
    {
        TeamStore t;
        check(t.open(db), "open: " + t.lastError());
        const BotRow ex = t.ensureExecutive();
        check(ex.id == "exec" && ex.kind == "executive", "one executive");
        check(t.ensureExecutive().created == ex.created, "ensureExecutive is idempotent");
        check(!t.setArchived("exec", true), "the executive cannot be archived");

        BotRow s;
        s.name = "Scout";
        s.slug = "scout";
        s.parentId = "exec";
        s.voiceId = "en_paul_neutral";
        check(t.upsertBot(s), "specialist saved");
        const auto sc = t.bot("scout");
        check(sc && sc->id.startsWith("b_") && sc->stage == "inherit" && sc->stageSource == "global",
              "new bots inherit global security immediately, id is stable");
        check(sc && sc->memoryScope == "bot:" + sc->id, "private memory scope per bot");
        // rename keeps id + sessions linked
        t.bindSession("sess_a", sc->id, "standing");
        BotRow renamed = *sc;
        renamed.name = "Ranger";
        t.upsertBot(renamed);
        check(t.bot(sc->id)->name == "Ranger" && t.botForSession("sess_a") == sc->id, "rename keeps history linked");
        check(t.bot(sc->id)->voiceId == "en_paul_neutral", "renaming preserves the bot’s voice");
        check(t.standingSession(sc->id) == "sess_a", "one standing session");

        const auto defaults = t.companionPreferences(sc->id);
        check(defaults.value("proactivity").toString() == "proactive" &&
              defaults.value("progress").toString() == "milestones" &&
              defaults.value("style").toString() == "natural", "companion preferences have natural defaults");
        check(defaults.value("github_events") == "off" && t.companionPreferences("exec").value("github_events") == "on",
              "the executive can receive relevant GitHub signals by default while other bots opt in");
        check(defaults.value("conversation_while_working") == "on" &&
              t.setCompanionPreferences(sc->id, {{"conversation_while_working", "off"}}) &&
              !t.setCompanionPreferences(sc->id, {{"conversation_while_working", "sometimes"}}) &&
              t.companionPreferences("exec").value("conversation_while_working") == "on",
              "concurrent conversation defaults on and can be disabled per bot");
        check(defaults.value("investigation_budget") == "standard" &&
              t.setCompanionPreferences(sc->id, {{"investigation_budget", "low"}}) &&
              !t.setCompanionPreferences(sc->id, {{"investigation_budget", "unlimited"}}) &&
              t.companionPreferences("exec").value("investigation_budget") == "standard",
              "investigation budget is bounded and isolated by bot");
        {
            QSqlDatabase raw = QSqlDatabase::addDatabase("QSQLITE", "corrupt-preferences-fixture");
            raw.setDatabaseName(db);
            check(raw.open(), "open corrupt-preferences fixture");
            QSqlQuery q(raw);
            check(q.exec("INSERT INTO companion_preferences(bot_id,preferences) VALUES('exec','{')"),
                  "write a malformed saved preference");
            check(!t.companionPreferencesChecked("exec").has_value() &&
                  !t.setCompanionPreferences("exec", {{"style", "casual"}}),
                  "malformed saved settings fail closed instead of silently enabling defaults");
            check(q.exec("DELETE FROM companion_preferences WHERE bot_id='exec'"), "remove malformed fixture");
            raw.close();
        }
        QSqlDatabase::removeDatabase("corrupt-preferences-fixture");
        check(t.setCompanionPreferences(sc->id, {{"github_events", "on"}}) &&
              t.companionPreferences(sc->id).value("github_events") == "on" &&
              !t.setCompanionPreferences(sc->id, {{"github_events", "all"}}),
              "a bot's GitHub signal subscription is explicitly configurable");
        check(t.setCompanionPreferences(sc->id, {{"proactivity", "reactive"}, {"progress", "minimal"}}),
              "save per-bot communication preferences");
        check(!t.setCompanionPreferences(sc->id, {{"proactivity", "unbounded"}}), "reject invalid proactivity");
        check(!t.setCompanionPreferences(sc->id, {{"progress", "frequent"}, {"unknown", "value"}}) &&
              t.companionPreferences(sc->id).value("progress") == "minimal", "invalid patches apply no partial changes");
        check(!t.setCompanionPreferences("missing", {{"progress", "frequent"}}), "reject unknown bot");
        check(t.companionPreferences(sc->id).value("proactivity") == "reactive" &&
              t.companionPreferences("exec").value("proactivity") == "proactive", "preferences are isolated per bot");
        const QString guidance = t.companionCommunicationGuidance(sc->id);
        check(guidance.contains("minimal", Qt::CaseInsensitive) && guidance.contains("approval", Qt::CaseInsensitive),
              "communication guidance preserves essential approvals when updates are minimal");

        BotRow w;
        w.kind = "worker";
        w.parentId = sc->id;
        w.name = "worker";
        t.upsertBot(w);
        check(t.activeWorkers(sc->id) == 1, "worker counted against its parent");
        check(t.bots(false, false).size() == 2, "workers hidden from the roster list");
        check(t.bots(false, true).size() == 3, "…but listed when asked (Detailed)");

        // inbox: dedupe + exactly-once delivery
        InboxMessage m;
        m.toAgent = sc->id;
        m.from = "exec";
        m.thread = "T1";
        m.body = "check the CI";
        m.dedupeKey = "k1";
        const qint64 id = t.send(m);
        bool dup = false;
        check(id > 0 && t.send(m, &dup) == 0 && dup, "dedupe_key blocks a duplicate");
        check(t.queued().size() == 1, "one queued");
        check(!t.ack(id, sc->id), "an unstarted inbox turn cannot be acknowledged by a bot");
        check(t.markDelivered(id) && !t.markDelivered(id), "delivered exactly once");
        check(t.ack(id, sc->id) && t.ack(id, sc->id), "repeat acknowledgements are idempotent");
        check(!t.ack(id, QStringLiteral("exec")), "another bot cannot acknowledge this receipt");
        check(t.threads(sc->id).size() == 1, "thread listed");
        check(t.threadBetween("T1", sc->id, "exec") && t.threadBetween("T1", "exec", sc->id) &&
              !t.threadBetween("T1", sc->id, "other"), "the thread can only be used by its participants");
        m.dedupeKey = "inflight";
        const qint64 inFlight = t.send(m);
        check(!t.claimDelivery(inFlight, "other") && t.claimDelivery(inFlight, sc->id) &&
              !t.claimDelivery(inFlight, sc->id), "a queued delivery has at most one owner");
        check(!t.ack(inFlight, "other") && t.ack(inFlight, sc->id), "only the recipient may acknowledge an in-flight message");
        check(t.finishDelivery(inFlight, sc->id, false) == "acked" && t.message(inFlight)->deliveredAt > 0,
              "an explicitly acknowledged message is not retried after a later provider failure");

        // links
        check(!t.linked("a", "b") && t.link("b", "a") && t.linked("a", "b"), "links are symmetric");
        check(t.unlink("a", "b") && !t.linked("a", "b"), "unlink");

        // holds
        const qint64 h = t.hold(PriorityHold{0, "user", sc->id, "repo:cindro", QDateTime::currentMSecsSinceEpoch() + 60000, "you are coding"});
        check(h > 0 && t.holds(sc->id).size() == 1, "priority hold active");
        check(t.holds(sc->id, QDateTime::currentMSecsSinceEpoch() + 120000).isEmpty(), "hold expires");

        t.putHeld("pending_turn", "sess_a", QJsonObject{{"text", "hi"}});
        t.putHeld("pending_turn", "sess_race", QJsonObject{{"text", "old"}});
        t.putHeld("pending_turn", "sess_race", QJsonObject{{"text", "new"}});
        check(t.heldExists("pending_turn", "sess_race").value_or(false) &&
              t.heldExists("pending_turn", "missing") == std::optional<bool>(false),
              "saved and absent queued turns are distinguished");
        QString raw;
        bool found = false;
        check(t.readHeldRaw("pending_turn", "sess_race", &raw, &found) && found && !raw.isEmpty(),
              "read the exact saved queue value");
        check(!t.dropHeldIfRawEquals("pending_turn", "sess_race", raw + " "),
              "a stale raw value cannot remove the queued turn");
        check(!t.heldEquals("pending_turn", "sess_race", QJsonObject{{"text", "old"}}) &&
              t.heldEquals("pending_turn", "sess_race", QJsonObject{{"text", "new"}}),
              "recovery can detect a replaced held turn");
        check(!t.dropHeldIfEquals("pending_turn", "sess_race", QJsonObject{{"text", "old"}}),
              "a stale recovery cannot delete a newer queued turn");
        check(t.dropHeldIfEquals("pending_turn", "sess_race", QJsonObject{{"text", "new"}}),
              "the matching held turn can be removed");
        check(t.putHeld("pending_turn", "sess_raw", QJsonObject{{"text", "raw"}}) &&
              t.readHeldRaw("pending_turn", "sess_raw", &raw, &found) && found &&
              t.dropHeldIfRawEquals("pending_turn", "sess_raw", raw) &&
              t.heldExists("pending_turn", "sess_raw") == std::optional<bool>(false),
              "a matching raw queue value is removed atomically");
        // queue a message that must survive a restart
        InboxMessage m2 = m;
        m2.dedupeKey = "k2";
        const auto interrupted = t.send(m2);
        check(t.claimDelivery(interrupted, sc->id), "claim a message before simulated restart");
    }
    {
        TeamStore t;
        check(t.open(db, "team-2"), "reopen");
        check(t.held("pending_turn").size() == 1, "held turns survive a restart");
        check(t.recoverDeliveries(), "interrupted deliveries are recovered on restart");
        check(t.queued().size() == 1, "queued inbox message survives a restart");
        check(t.bot("scout")->voiceId == "en_paul_neutral" && t.ensureExecutive().voiceId.isEmpty(),
              "the specialist’s voice survives restart independently of the executive");
        check(t.companionPreferences(t.bot("scout")->id).value("progress") == "minimal" &&
              t.companionPreferences(t.bot("scout")->id).value("conversation_while_working") == "off" &&
              t.companionPreferences(t.bot("scout")->id).value("investigation_budget") == "low",
              "companion preferences survive restart");
        check(t.quarantinePendingTurns() && t.held("pending_turn").isEmpty(),
              "emergency stop atomically retires saved turns");
        const auto stopped = t.unreportedStoppedTurns();
        check(stopped && stopped->size() == 1 && stopped->first().second == "sess_a" &&
              t.markStoppedTurnReported(stopped->first().first) && t.unreportedStoppedTurns()->isEmpty(),
              "retired turns remain available for one durable recovery notice");
    }

    // Both branches previously used migration version 4 for different schema
    // changes. Upgrading either database must keep its existing feature and
    // install the other one without losing bot settings.
    for (const bool hadPreferences : {false, true}) {
        const QString path = td.filePath(hadPreferences ? "from-companion-v4.db" : "from-security-v4.db");
        check(QFile::copy(db, path), "copy team database for v4 migration");
        {
            QSqlDatabase raw = QSqlDatabase::addDatabase("QSQLITE", "team-migration-fixture");
            raw.setDatabaseName(path);
            check(raw.open(), "open team migration fixture");
            QSqlQuery q(raw);
            check(q.exec("UPDATE schema_version SET version=4 WHERE component='team'") &&
                  q.exec("DELETE FROM schema_migrations WHERE component='team' AND version=5"),
                  "set team migration fixture to version 4");
            check(q.exec(hadPreferences ? "ALTER TABLE bots DROP COLUMN stage_source" : "DROP TABLE companion_preferences"),
                  "create the appropriate version 4 schema shape");
            raw.close();
        }
        QSqlDatabase::removeDatabase("team-migration-fixture");
        TeamStore migrated;
        check(migrated.open(path, "team-migration-test") && migrated.bot("scout").has_value(),
              "either version 4 schema upgrades with its bot intact");
        const auto bot = migrated.bot("scout");
        check(bot && !bot->stageSource.isEmpty() && !migrated.companionPreferences(bot->id).isEmpty(),
              "upgraded schema has security provenance and companion preferences");
        if (hadPreferences && bot)
            check(migrated.companionPreferences(bot->id).value("progress") == "minimal",
                  "existing companion preferences survive migration");
    }

    // ToolLabeler: every built-in tool maps; unknown falls back to the name.
    QFile f(QStringLiteral(JARVIS_SOURCE_FIXTURES "/builtin_tools.txt"));
    check(f.open(QIODevice::ReadOnly), "fixture");
    int n = 0;
    for (const QByteArray &line : f.readAll().split('\n')) {
        const QString tool = QString::fromUtf8(line).trimmed();
        if (tool.isEmpty())
            continue;
        ++n;
        check(ToolLabeler::known(tool), "no label for built-in tool: " + tool);
    }
    check(n > 200, "fixture lists the built-ins");
    check(ToolLabeler::label("mcp__computer-use__list_schedules") == "Checking your schedule", "mcp prefix stripped");
    check(ToolLabeler::label("Read", QJsonObject{{"file_path", "/x/y/notes.md"}}) == "Reading notes.md", "file detail");
    check(ToolLabeler::label("WebFetch", QJsonObject{{"url", "https://www.example.com/a"}}) == "Reading example.com", "host detail");
    check(ToolLabeler::label("frobnicate") == "frobnicate", "unknown falls back to the name");

    if (g_fail == 0)
        std::fprintf(stderr, "team_store_test: all checks passed\n");
    return g_fail == 0 ? 0 : 1;
}
