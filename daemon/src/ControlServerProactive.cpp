// E15 — the proactive executive: notification routing + delivery (replayed on
// reconnect), briefings / recap / prep (no brain needed — they work with the
// laptop off), check-ins, the event bus + webhook ingest (HMAC, delivery
// dedupe), the review queue for unattended memory / skill writes, the command
// center. See core/include/jarvis/Proactive.h.

#include "ControlServer.h"

#include "jarvis/Brain.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/Config.h"
#include "jarvis/DataPaths.h"
#include "jarvis/Redactor.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QFile>
#include <QJsonDocument>
#include <QMessageAuthenticationCode>
#include <QSaveFile>
#include <QScopedValueRollback>
#include <QRegularExpression>
#include <QTimeZone>
#include <QTimer>
#include <sodium.h>

namespace jarvis {

namespace {
bool isHuman(const QString &a) { return a == QStringLiteral("admin") || a.startsWith(QStringLiteral("device:")); }
QString str(const QJsonObject &o, const char *k) { return o.value(QString::fromLatin1(k)).toString(); }

QByteArray githubEventAttestation(const BusEvent &event)
{
    QJsonObject payload = event.payload;
    payload.remove(QStringLiteral("_cindro_attestation"));
    return QJsonDocument(QJsonObject{{QStringLiteral("domain"), QStringLiteral("cindro.github-event.v1")},
        {QStringLiteral("source"), event.source}, {QStringLiteral("kind"), event.kind},
        {QStringLiteral("key"), event.key}, {QStringLiteral("subject"), event.subject},
        {QStringLiteral("payload"), payload}, {QStringLiteral("timestamp"), event.ts}}).toJson(QJsonDocument::Compact);
}

QString videoResource(const QString &name)
{
    QFile file(QStringLiteral(":/cindro/skills/video/") + name);
    if (!file.open(QIODevice::ReadOnly))
        return {};
    // Git can check out the resource with CRLF on Windows. The former Python
    // seed wrote LF, so normalize before comparing the persisted payload.
    return QString::fromUtf8(file.readAll()).replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
}

QJsonObject legacyVideoSeed()
{
    SkillFrontmatter fm;
    QString body;
    if (!SkillStore::parse(videoResource(QStringLiteral("SKILL.md")), &fm, &body)
        || fm.name != QStringLiteral("video") || !body.startsWith(QStringLiteral("[video skill v1]")))
        return {};
    // Old engines sent the exact bundled v1 text, terminated by one newline.
    return {{QStringLiteral("name"), fm.name}, {QStringLiteral("description"), fm.description},
            {QStringLiteral("group"), fm.group}, {QStringLiteral("tags"), QJsonArray::fromStringList(fm.tags)},
            {QStringLiteral("body"), body.trimmed() + QLatin1Char('\n')}};
}

int hhmmToMin(const QString &s)
{
    const QStringList p = s.split(QLatin1Char(':'));
    if (p.size() != 2)
        return -1;
    bool a = false, b = false;
    const int h = p[0].toInt(&a), m = p[1].toInt(&b);
    return a && b && h >= 0 && h < 24 && m >= 0 && m < 60 ? h * 60 + m : -1;
}
QJsonObject defaultProactive()
{
    return QJsonObject{{QStringLiteral("tz"), QString()},
                       {QStringLiteral("briefing_time"), QStringLiteral("07:00")},
                       {QStringLiteral("recap_time"), QStringLiteral("18:30")},
                       {QStringLiteral("prep_time"), QStringLiteral("21:30")},
                       {QStringLiteral("quiet_start"), QStringLiteral("22:00")},
                       {QStringLiteral("quiet_end"), QStringLiteral("07:00")},
                       {QStringLiteral("digest_every_min"), 120},
                       {QStringLiteral("background_budget_tokens"), 0},
                       {QStringLiteral("wake_signal"), false},
                       // every rule can be paused (from the phone too)
                       {QStringLiteral("rules"), QJsonObject{{QStringLiteral("briefing"), true},
                                                             {QStringLiteral("recap"), false},
                                                             {QStringLiteral("prep"), false},
                                                             {QStringLiteral("task_done"), true},
                                                             {QStringLiteral("events"), true},
                                                             {QStringLiteral("digest"), true}}}};
}
} // namespace

bool ControlServer::isProactiveMethod(const QString &m)
{
    return m.startsWith(QStringLiteral("briefing.")) || m.startsWith(QStringLiteral("checkin."))
           || m.startsWith(QStringLiteral("notify.")) || m.startsWith(QStringLiteral("proactive."))
           || m == QStringLiteral("events.list") || m == QStringLiteral("events.ingest")
           || m.startsWith(QStringLiteral("review.")) || m == QStringLiteral("command.center");
}

void ControlServer::seedVideoSkill()
{
    SkillFrontmatter fm;
    QString body;
    if (!SkillStore::parse(videoResource(QStringLiteral("SKILL.md")), &fm, &body)
        || fm.name != QStringLiteral("video") || body.trimmed().isEmpty()
        || (!m_skills.get(fm.name) && m_skills.create(fm.name, fm.description, body, fm.group, fm.tags).isEmpty())) {
        qWarning("jarvisd: could not install the bundled video skill");
        return;
    }

    const QPair<QString, QString> commands[] = {
        {QStringLiteral("watch-video"),
         QStringLiteral("Watch a video file or YouTube URL and answer a question about it (or give a structured summary).")},
        {QStringLiteral("setup-video-vision"),
         QStringLiteral("Interactive wizard to configure the video backend/model and verify ffmpeg/whisper are ready.")},
    };
    for (const auto &[name, description] : commands) {
        if (m_commandStore.get(name))
            continue; // keep an existing user customization
        const QString prompt = videoResource(name + QStringLiteral(".md")).trimmed();
        if (prompt.isEmpty() || !m_commandStore.create(name, description, QStringLiteral("prompt"), QString(), prompt, true))
            qWarning("jarvisd: could not install bundled command %s", qPrintable(name));
    }
}

void ControlServer::initProactive()
{
    if (!m_proactive.open(dataDir() + QStringLiteral("/proactive.db")))
        qWarning("jarvisd: proactive store unavailable");
    else if (auto legacy = legacyVideoSeed(); !legacy.isEmpty()) {
        legacy.insert(QStringLiteral("_method"), QStringLiteral("skills.create"));
        if (!m_proactive.retireSessionlessProposals(QStringLiteral("skill"), legacy))
            qWarning("jarvisd: could not retire legacy video skill seed proposals");
    }
    // A claimed wake may have reached the provider before a crash. Never retry
    // it automatically; retain a durable notice until the conversation records it.
    m_proactive.recoverInvestigations();
    QFile f(Config::configDir() + QStringLiteral("/proactive.json"));
    m_proactiveCfg = f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject();
    // Older Core saved its ambient zone even when the user edited an unrelated
    // option. Release that default so a paired device can supply its own zone.
    if (!m_proactiveCfg.contains(QStringLiteral("tz_selected"))) {
        const QString saved = str(m_proactiveCfg, "tz");
        const QString system = QString::fromUtf8(QTimeZone::systemTimeZoneId());
        const QStringList utcNames{QStringLiteral("UTC"), QStringLiteral("Etc/UTC"), QStringLiteral("Etc/UCT"),
                                   QStringLiteral("GMT"), QStringLiteral("Etc/GMT")};
        if (saved == system || (utcNames.contains(saved) && utcNames.contains(system)))
            m_proactiveCfg.remove(QStringLiteral("tz"));
    }
    const QJsonObject def = defaultProactive();
    for (auto it = def.begin(); it != def.end(); ++it)
        if (!m_proactiveCfg.contains(it.key()))
            m_proactiveCfg.insert(it.key(), it.value());
    // Existing events predate this subscriber and must not cause a burst of
    // unsolicited work when the feature is first enabled.
    for (const auto &bot : m_team.bots(false, false))
        m_proactive.initializeInvestigationCursor(bot.id);
    QTimer::singleShot(0, this, [this] { reportUnconfirmedInvestigations(); });
    auto *t = new QTimer(this);
    t->setInterval(10000);
    connect(t, &QTimer::timeout, this, [this] { deliverNotifications(); processCompanionInvestigations(); });
    t->start();
    auto *dg = new QTimer(this);
    dg->setInterval(60000);
    connect(dg, &QTimer::timeout, this, [this] {
        const int every = m_proactiveCfg.value(QStringLiteral("digest_every_min")).toInt(120);
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (m_proactiveCfg.value(QStringLiteral("rules")).toObject().value(QStringLiteral("digest")).toBool(true)
            && now - m_lastDigestAt >= qint64(every) * 60000) {
            m_lastDigestAt = now;
            Notification d = m_proactive.buildDigest(now);
            if (!d.title.isEmpty())
                m_proactive.route(d, deliveryPolicy(), now);
        }
    });
    dg->start();
}

void ControlServer::saveProactiveCfg()
{
    QSaveFile f(Config::configDir() + QStringLiteral("/proactive.json"));
    if (f.open(QIODevice::WriteOnly)) {
        f.write(QJsonDocument(m_proactiveCfg).toJson(QJsonDocument::Indented));
        f.commit();
    }
}

QString ControlServer::preferredTimeZone(const QString &sessionId) const
{
    const QString configured = str(m_proactiveCfg, "tz");
    if (!configured.isEmpty() && Scheduler::validTz(configured))
        return configured;
    const QString client = m_clientTimeZones.value(sessionId);
    if (!client.isEmpty())
        return client;
    const QString system = QString::fromUtf8(QTimeZone::systemTimeZoneId());
    return !system.isEmpty() && Scheduler::validTz(system) ? system : QStringLiteral("UTC");
}

QJsonObject ControlServer::currentTimeContext(const QString &sessionId) const
{
    const QDateTime utc = QDateTime::currentDateTimeUtc();
    const QString zoneId = preferredTimeZone(sessionId);
    const QDateTime local = utc.toTimeZone(QTimeZone(zoneId.toUtf8()));
    return {{QStringLiteral("local_time"), local.toString(Qt::ISODateWithMs)},
            {QStringLiteral("utc_time"), utc.toString(Qt::ISODateWithMs)},
            {QStringLiteral("time_zone"), zoneId},
            {QStringLiteral("abbreviation"), local.timeZoneAbbreviation()},
            {QStringLiteral("unix_ms"), utc.toMSecsSinceEpoch()}};
}

QString ControlServer::withCurrentTime(const QString &sessionId, const QString &text) const
{
    const QJsonObject clock = currentTimeContext(sessionId);
    return QStringLiteral("[Cindro Core clock for this turn] Local time is %1 (%2, %3). UTC is %4. "
                          "Use the current local time for dates and times you present to the user. For a relative "
                          "reminder, use native__schedule_reminder when available, with a relative `when` such as "
                          "`in 5 minutes`. Core resolves the deadline. Use native__time_now to refresh the clock.\n---\n%5")
        .arg(str(clock, "local_time"), str(clock, "time_zone"), str(clock, "abbreviation"), str(clock, "utc_time"), text);
}

DeliveryPolicy ControlServer::deliveryPolicy()
{
    DeliveryPolicy p;
    p.tz = preferredTimeZone();
    p.quietStartMin = hhmmToMin(str(m_proactiveCfg, "quiet_start"));
    p.quietEndMin = hhmmToMin(str(m_proactiveCfg, "quiet_end"));
    p.digestEveryMin = m_proactiveCfg.value(QStringLiteral("digest_every_min")).toInt(120);
    // E17: the active personal mode may hold notifications (ModeResolver).
    p.modeHold = [this](const Notification &n, qint64 now) { return modeHoldFor(n, now); };
    return p;
}

// Keep the built-in briefing / recap / prep schedules in step with the settings.
void ControlServer::syncBriefingSchedules()
{
    if (!m_scheduler.isOpen())
        return;

    const QJsonObject rules = m_proactiveCfg.value(QStringLiteral("rules")).toObject();
    const QString tz = preferredTimeZone();
    for (const char *k : {"briefing", "recap", "prep"}) {
        const QString kind = QString::fromLatin1(k);
        QString when = str(m_proactiveCfg, (kind + QStringLiteral("_time")).toLatin1().constData());
        if (kind == QStringLiteral("briefing") && str(m_proactiveCfg, "briefing_days") == QStringLiteral("weekdays")
            && hhmmToMin(when) >= 0) {
            const int minutes = hhmmToMin(when);
            when = QStringLiteral("%1 %2 * * 1-5").arg(minutes % 60).arg(minutes / 60);
        }
        std::optional<ScheduleRow> cur;
        for (const ScheduleRow &r : m_scheduler.list())
            if (r.kind == kind)
                cur = r;
        const bool on = rules.value(kind).toBool(kind == QStringLiteral("briefing"));
        QString id;
        if (!cur) {
            id = m_scheduler.create(kind == QStringLiteral("briefing") ? QStringLiteral("Morning briefing")
                                    : kind == QStringLiteral("recap") ? QStringLiteral("Evening recap")
                                                                      : QStringLiteral("Tomorrow prep"),
                                    when, QStringLiteral("(built-in %1)").arg(kind), QString(), QString(), QString(), on);
            if (!id.isEmpty())
                m_scheduler.setOptions(id, tz, QStringLiteral("within:90"), QStringLiteral("exec"), kind);
            continue;
        }
        // Touch only what changed: update()/setOptions() recompute next_run from
        // now, which would throw away an overdue briefing's catch-up.
        id = cur->id;
        if (cur->cron != when)
            m_scheduler.update(id, std::nullopt, when);
        if (cur->enabled != on)
            m_scheduler.setEnabled(id, on);
        if (cur->tz != tz || cur->catchup != QStringLiteral("within:90") || cur->botId != QStringLiteral("exec"))
            m_scheduler.setOptions(id, tz, QStringLiteral("within:90"), QStringLiteral("exec"), kind);
    }
}

qint64 ControlServer::modeHoldFor(const Notification &n, qint64 nowMs)
{
    const QJsonObject m = activeModeJson(nowMs);
    if (m.isEmpty())
        return 0;
    // a mode holds notifications up to (not including) its allow level
    static const QStringList order = {QStringLiteral("low"), QStringLiteral("normal"), QStringLiteral("high"), QStringLiteral("critical")};
    const int allowFrom = order.indexOf(m.value(QStringLiteral("allow_from")).toString(QStringLiteral("high")));
    if (order.indexOf(n.urgency) >= allowFrom)
        return 0;
    const qint64 until = qint64(m.value(QStringLiteral("until")).toDouble());
    return until > nowMs ? until : nowMs + 3600000;
}

// Everything the user is told goes through here (E15.05).
qint64 ControlServer::notifyUser(const QString &agent, const QString &kind, const QString &urgency, const QString &title,
                                 const QString &body, const QJsonObject &payload, const QString &dedupe)
{
    const QJsonObject rules = m_proactiveCfg.value(QStringLiteral("rules")).toObject();
    if (rules.contains(kind) && !rules.value(kind).toBool(true) && urgency != QStringLiteral("critical"))
        return 0; // that rule is paused
    Notification n;
    n.agent = agent;
    n.kind = kind;
    n.urgency = urgency;
    n.title = title;
    n.body = body;
    n.payload = payload;
    n.dedupeKey = dedupe;
    const qint64 id = m_proactive.route(n, deliveryPolicy(), QDateTime::currentMSecsSinceEpoch());
    QTimer::singleShot(0, this, [this] { deliverNotifications(); });
    return id;
}

void ControlServer::deliverNotifications()
{
    if (!m_proactive.isOpen())
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (Notification n : m_proactive.due(now, 50)) {
        if (!m_proactive.markSent(n.id, now))
            continue;
        n.state = QStringLiteral("sent");
        n.sentAt = now;
        const QJsonObject j = notificationJson(n);
        emit notifyEvent(j); // DeviceServer: notify.event frame + FCM
        broadcastAdminEvent(QStringLiteral("notify.event"), j);
    }
}

// E19.09: the notification plus the sending bot's face, so phones draw the
// bot's own face as the notification icon (not always the executive's).
QJsonObject ControlServer::notificationJson(const Notification &n)
{
    QJsonObject j = n.toJson();
    if (m_team.isOpen() && !n.agent.isEmpty()) {
        if (const auto b = m_team.bot(n.agent)) {
            j.insert(QStringLiteral("face"), botFaceJson(*b));
            const QString sid = n.payload.value(QStringLiteral("session_id")).toString();
            if (!b->archived && b->kind != QStringLiteral("worker") &&
                (sid.isEmpty() || m_store.standingBot(sid) == b->id))
                j.insert(QStringLiteral("bot_id"), b->id);
        }
    }
    return j;
}

QJsonArray ControlServer::notificationsForReplay(const QString &deviceId)
{
    QJsonArray a;
    const qint64 yesterday = QDateTime::currentMSecsSinceEpoch() - 24LL * 3600000;
    for (const Notification &n : m_proactive.unacked(100, deviceId, yesterday))
        a.append(notificationJson(n));
    return a;
}

// E15.01: notify for the user's turns via the router. Child and unattended
// turns have separate delivery rules.
void ControlServer::noteTurnDone(const QString &sid, const NormalizedBrainEvent &ev)
{
    if (ev.fields.value(QStringLiteral("cancelled")).toBool())
        return;
    const auto row = m_store.get(sid);
    if (!row || !row->parentSessionId.isEmpty() || m_queueItemBySession.contains(sid) || m_sessionSchedule.contains(sid))
        return;
    const QString role = m_team.isOpen() ? m_team.roleForSession(sid) : QString();
    if (role == QStringLiteral("worker"))
        return;
    if (!row->standingBotId.isEmpty()) {
        const auto intent = m_intents.constFind(sid);
        if (intent == m_intents.constEnd() || intent->unattended())
            return;
    }
    notifyUser(botOf(sid).isEmpty() ? QStringLiteral("exec") : botOf(sid), QStringLiteral("task_done"), QStringLiteral("low"),
               row->title.isEmpty() ? QStringLiteral("Reply ready") : row->title, QStringLiteral("Cindro answered."),
               QJsonObject{{QStringLiteral("session_id"), sid}},
               QStringLiteral("done:%1:%2").arg(sid).arg(ev.seq));
}

// ---- briefings -----------------------------------------------------------------
QJsonObject ControlServer::runBriefing(const QString &kind, const QString &nativeSession)
{
    const bool native = !nativeSession.isEmpty();
    const QString nativeBot = native ? botOf(nativeSession) : QString();
    if (native && nativeBot.isEmpty())
        return {};
    BriefingInputs in;
    in.kind = kind == QStringLiteral("briefing") ? QStringLiteral("morning") : kind;
    in.userName = m_settings.userName();
    in.tz = preferredTimeZone(nativeSession);
    in.nowMs = QDateTime::currentMSecsSinceEpoch();
    const qint64 since = qMax(m_proactive.lastBriefingAt(in.kind), in.nowMs - 24LL * 3600 * 1000);
    // calendar (the broker's last poll; the server reads it — the laptop can be off)
    const qint64 horizon = in.nowMs + ((in.kind == QStringLiteral("recap") || in.kind == QStringLiteral("prep")) ? 36LL : 18LL) * 3600 * 1000;
    for (const QJsonValue &v : native ? QJsonArray() : m_calendarCache) {
        const qint64 st = qint64(v.toObject().value(QStringLiteral("start")).toDouble());
        if (st >= in.nowMs - 3600000 && st <= horizon)
            in.calendar.append(v);
    }
    // CI + newly assigned issues since the last briefing (the event bus)
    for (const BusEvent &e : native ? QVector<BusEvent>() : m_proactive.since(0, 500, QStringLiteral("github"))) {
        if (e.ts < since)
            continue;
        if (e.kind == QStringLiteral("github.check.failed"))
            in.ci.append(QJsonObject{{QStringLiteral("repo"), e.payload.value(QStringLiteral("repo"))},
                                     {QStringLiteral("title"), e.subject},
                                     {QStringLiteral("conclusion"), e.payload.value(QStringLiteral("conclusion"))}});
        else if (e.kind == QStringLiteral("github.issue.assigned"))
            in.issues.append(QJsonObject{{QStringLiteral("repo"), e.payload.value(QStringLiteral("repo"))},
                                         {QStringLiteral("title"), e.subject}});
    }
    // overnight / today outcomes (the task fabric)
    for (const WorkItem &w : m_kanban.list(QString(), 300))
        if ((!native || w.ownerAgent == nativeBot) && w.ended >= since &&
            (w.status == QStringLiteral("done") || w.status == QStringLiteral("error")))
            in.outcomes.append(QJsonObject{{QStringLiteral("title"), w.title}, {QStringLiteral("status"), w.status}});
    // what needs the user
    for (auto it = m_pendingApprovals.cbegin(); it != m_pendingApprovals.cend(); ++it)
        if ((!native || it->sessionId == nativeSession) && it->expiresAt > in.nowMs)
            in.approvals.append(QJsonObject{{QStringLiteral("question"), it->question}, {QStringLiteral("risk"), it->risk}});
    // goals: open objective tasks
    for (const WorkItem &w : m_kanban.list(QString(), 300))
        if ((!native || w.ownerAgent == nativeBot) && w.type == QStringLiteral("objective") && w.status != QStringLiteral("done"))
            in.objectives.append(QJsonObject{{QStringLiteral("title"), w.title}, {QStringLiteral("status"), w.status}});
    // capacity: expired sign-ins, reported limits
    const QJsonObject problems = native ? QJsonObject() : authProblems();
    for (auto it = problems.begin(); it != problems.end(); ++it)
        in.capacity.append(QJsonObject{{QStringLiteral("provider"), it.key()},
                                       {QStringLiteral("note"), it.value().toObject().value(QStringLiteral("detail"))}});
    if (!native && m_usage.isOpen()) {
        const QJsonObject rl = m_usage.rateLimits(in.nowMs);
        for (auto it = rl.begin(); it != rl.end(); ++it)
            in.capacity.append(QJsonObject{{QStringLiteral("provider"), it.key()}, {QStringLiteral("note"), QStringLiteral("rate-limited")}});
    }
    QJsonObject b = BriefingBuilder::build(in);
    if (native)
        b.insert(QStringLiteral("native_session"), nativeSession);
    const qint64 id = m_proactive.saveBriefing(native ? QStringLiteral("native") : in.kind, b);
    if (!id)
        return {};

    b.insert(QStringLiteral("id"), id);
    // Into the executive's ONE chat (no brain needed), and to the phone.
    QString err;
    const QString sid = ensureStanding(QStringLiteral("exec"), &err);
    if (!sid.isEmpty()) {
        NormalizedBrainEvent ev = NormalizedBrainEvent::message(QStringLiteral("assistant"), b.value(QStringLiteral("text")).toString());
        ev.fields.insert(QStringLiteral("briefing_id"), id);
        publishLifecycleEvent(sid, ev);
        b.insert(QStringLiteral("session_id"), sid);
    }
    const QString day = QDateTime::currentDateTime().toString(QStringLiteral("yyyy-MM-dd"));
    notifyUser(QStringLiteral("exec"), QStringLiteral("briefing"), QStringLiteral("normal"), b.value(QStringLiteral("title")).toString(),
               b.value(QStringLiteral("text")).toString().section(QLatin1Char('\n'), 1, 8).trimmed(),
               QJsonObject{{QStringLiteral("briefing_id"), id}, {QStringLiteral("session_id"), sid}},
               QStringLiteral("briefing:%1:%2:%3").arg(in.kind, day).arg(id));
    m_audit.record(QStringLiteral("briefing.run"), true, QStringLiteral("low"), QStringLiteral("%1 briefing #%2").arg(in.kind).arg(id));
    return b;
}

// ---- webhook ingest (E15.08 / E45.11) ------------------------------------------
qint64 ControlServer::publishTrustedGithubEvent(BusEvent event)
{
    if (event.source != QStringLiteral("github") || event.key.isEmpty()) return 0;
    event.subject = event.subject.left(300);
    if (event.ts <= 0) event.ts = QDateTime::currentMSecsSinceEpoch();
    event.payload.remove(QStringLiteral("_cindro_attestation"));
    const QByteArray signature = m_deviceReg.signWithIdentity(githubEventAttestation(event));
    if (!signature.isEmpty())
        event.payload.insert(QStringLiteral("_cindro_attestation"), QString::fromLatin1(signature.toBase64()));
    // Notifications still work if identity signing is unavailable; an unsigned
    // event is never allowed to start an autonomous investigation.
    return m_proactive.publish(event);
}

bool ControlServer::verifyTrustedGithubEvent(const BusEvent &event) const
{
    const QByteArray signature = QByteArray::fromBase64(event.payload.value(QStringLiteral("_cindro_attestation")).toString().toLatin1());
    const QByteArray key = m_deviceReg.identityPublicKey();
    const QByteArray bytes = githubEventAttestation(event);
    return signature.size() == crypto_sign_BYTES && key.size() == crypto_sign_PUBLICKEYBYTES &&
        crypto_sign_verify_detached(reinterpret_cast<const unsigned char *>(signature.constData()),
            reinterpret_cast<const unsigned char *>(bytes.constData()), static_cast<unsigned long long>(bytes.size()),
            reinterpret_cast<const unsigned char *>(key.constData())) == 0;
}

bool ControlServer::matchesInvestigationTask(const WorkItem &task, const BusEvent &event) const
{
    const QJsonObject record = task.spec.value(QStringLiteral("proactive_event")).toObject();
    return task.type == QStringLiteral("agent") &&
        task.idempotencyKey == QStringLiteral("companion-event:%1:%2").arg(task.ownerAgent).arg(event.seq) &&
        record.value(QStringLiteral("source")) == event.source &&
        record.value(QStringLiteral("sequence")).toInteger() == event.seq &&
        record.value(QStringLiteral("kind")) == event.kind &&
        record.value(QStringLiteral("repo")) == event.payload.value(QStringLiteral("repo")) &&
        record.value(QStringLiteral("sha")) == event.payload.value(QStringLiteral("sha")) &&
        record.value(QStringLiteral("number")) == event.payload.value(QStringLiteral("number"));
}

bool ControlServer::proactiveToolAllowed(const QString &sessionId, const QString &name, const QJsonObject &args)
{
    const auto intent = effectiveIntent(sessionId);
    const QJsonObject scope = intent.proactiveScope;
    const auto active = m_activeCompanionInvestigations.constFind(sessionId);
    if (scope.isEmpty() && active == m_activeCompanionInvestigations.constEnd()) return true;
    if (scope.isEmpty() || active == m_activeCompanionInvestigations.constEnd() ||
        intent.trigger != QStringLiteral("event") || active->first != scope.value(QStringLiteral("bot")).toString() ||
        active->second != scope.value(QStringLiteral("event_seq")).toInteger() ||
        m_activeInvestigationTasks.value(sessionId) != scope.value(QStringLiteral("task_id")).toString()) return false;
    const auto bot = m_team.bot(active->first);
    const auto session = m_store.get(sessionId);
    const auto prefs = m_team.companionPreferencesChecked(active->first);
    const auto event = m_proactive.event(active->second);
    const auto connection = m_broker.connection(QStringLiteral("github"));
    const auto task = m_kanban.get(scope.value(QStringLiteral("task_id")).toString());
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (!bot || bot->archived || !session || session->standingBotId != bot->id || intent.actor != bot->id ||
        !task || task->status != QStringLiteral("running") || task->sessionId != sessionId || task->ownerAgent != bot->id ||
        !event || !matchesInvestigationTask(*task, *event) ||
        scope.value(QStringLiteral("task_fingerprint")).toString() != ActionCanon::hash(QJsonArray{
            task->id, task->ownerAgent, task->sessionId, task->title, task->prompt, task->type,
            task->priority, task->spec, task->budget, task->idempotencyKey}) ||
        !prefs || !event || !connection || connection->status != QStringLiteral("connected") ||
        (prefs->value(QStringLiteral("proactivity")) != QStringLiteral("proactive") &&
         prefs->value(QStringLiteral("proactivity")) != QStringLiteral("highly_proactive")) ||
        prefs->value(QStringLiteral("github_events")) != QStringLiteral("on") ||
        !m_broker.refusal(bot->id, QStringLiteral("github.read")).isEmpty() ||
        connection->account != scope.value(QStringLiteral("account")).toString() ||
        connection->created != scope.value(QStringLiteral("connection_since")).toInteger() ||
        event->source != QStringLiteral("github") || event->ts <= 0 || event->ts > now + 60000 ||
        now - event->ts > 6LL * 60 * 60 * 1000 || !verifyTrustedGithubEvent(*event) ||
        event->kind != scope.value(QStringLiteral("kind")).toString() ||
        event->payload.value(QStringLiteral("repo")) != scope.value(QStringLiteral("repo")) ||
        event->payload.value(QStringLiteral("sha")) != scope.value(QStringLiteral("sha")) ||
        event->payload.value(QStringLiteral("number")) != scope.value(QStringLiteral("number"))) return false;
    const QString repo = scope.value(QStringLiteral("repo")).toString();
    bool watched = false;
    for (const auto &entry : connection->config.value(QStringLiteral("watch_repos")).toArray())
        if (entry.isString() && entry.toString().compare(repo, Qt::CaseInsensitive) == 0) watched = true;
    if (!watched || args.value(QStringLiteral("repo")).toString() != repo) return false;
    if (event->kind == QStringLiteral("github.check.failed") && name == QStringLiteral("native__github_checks")) {
        static const QRegularExpression sha(QStringLiteral(R"(\A[0-9a-f]{40}\z)"));
        const QString head = scope.value(QStringLiteral("sha")).toString();
        return sha.match(head).hasMatch() && args.value(QStringLiteral("sha")).toString() == head;
    }
    if (event->kind == QStringLiteral("github.issue.assigned") && name == QStringLiteral("native__github_issue")) {
        const qint64 number = scope.value(QStringLiteral("number")).toInteger();
        return number > 0 && args.value(QStringLiteral("number")).toInteger() == number;
    }
    return false;
}

Response ControlServer::ingestEvent(const Request &req)
{
    const QJsonObject p = req.params;
    const QString source = str(p, "source");
    const QJsonObject headers = p.value(QStringLiteral("headers")).toObject();
    auto hdr = [&](const char *name) {
        for (auto it = headers.begin(); it != headers.end(); ++it)
            if (it.key().compare(QString::fromLatin1(name), Qt::CaseInsensitive) == 0)
                return it.value().toString();
        return QString();
    };
    const QByteArray body = str(p, "body").toUtf8();
    if (body.size() > 1024 * 1024)
        return Response::failure(req.id, QStringLiteral("too_large"), QStringLiteral("webhook body over 1 MB"));
    if (source == QStringLiteral("github")) {
        const QString secret = m_broker.secret(QStringLiteral("github"), QStringLiteral("webhook_secret"));
        if (secret.isEmpty())
            return Response::failure(req.id, QStringLiteral("unauthorized"), QStringLiteral("no GitHub webhook secret configured"));
        const QByteArray want = "sha256=" + QMessageAuthenticationCode::hash(body, secret.toUtf8(), QCryptographicHash::Sha256).toHex();
        const QByteArray got = hdr("X-Hub-Signature-256").toUtf8();
        // constant-time compare
        bool same = got.size() == want.size();
        int diff = 0;
        for (int i = 0; same && i < want.size(); ++i)
            diff |= got[i] ^ want[i];
        if (!same || diff != 0) {
            m_audit.record(QStringLiteral("events.ingest"), false, QStringLiteral("high"), QStringLiteral("github: bad signature"));
            return Response::failure(req.id, QStringLiteral("unauthorized"), QStringLiteral("401: bad signature"));
        }
        const QString delivery = hdr("X-GitHub-Delivery");
        const QString ghEvent = hdr("X-GitHub-Event");
        const QJsonObject j = QJsonDocument::fromJson(body).object();
        const QList<BusEvent> evs = githubWebhookEvents(ghEvent, delivery, j);
        int fresh = 0;
        for (const BusEvent &e : evs)
            if (publishTrustedGithubEvent(e) > 0)
                ++fresh;
        onBusPublished();
        return Response::success(req.id, QJsonObject{{QStringLiteral("accepted"), true},
                                                     {QStringLiteral("duplicate"), !evs.isEmpty() && fresh == 0},
                                                     {QStringLiteral("events"), fresh}});
    }
    // other sources: the per-source bearer was checked by the engine webhook; keep the body
    const qint64 seq = m_proactive.publish(BusEvent{0, source.isEmpty() ? QStringLiteral("webhook") : source,
                                                    QStringLiteral("webhook.received"),
                                                    QStringLiteral("webhook:%1:%2").arg(source, hdr("X-Delivery-Id").isEmpty()
                                                        ? QString::fromLatin1(QCryptographicHash::hash(body, QCryptographicHash::Sha256).toHex().left(24))
                                                        : hdr("X-Delivery-Id")),
                                                    str(p, "subject").left(200), QJsonDocument::fromJson(body).object(), 0});
    onBusPublished();
    return Response::success(req.id, QJsonObject{{QStringLiteral("accepted"), true}, {QStringLiteral("duplicate"), seq == 0}});
}

QList<BusEvent> ControlServer::githubWebhookEvents(const QString &ghEvent, const QString &delivery, const QJsonObject &j)
{
    QList<BusEvent> out;
    const QString repo = j.value(QStringLiteral("repository")).toObject().value(QStringLiteral("full_name")).toString();
    const QString action = str(j, "action");
    // Keys match the poller's (E45.11: webhook and polling dedupe against each other).
    if (ghEvent == QStringLiteral("issues") && action == QStringLiteral("assigned")) {
        const QJsonObject is = j.value(QStringLiteral("issue")).toObject();
        out << BusEvent{0, QStringLiteral("github"), QStringLiteral("github.issue.assigned"),
                        QStringLiteral("gh:issue:%1#%2:assigned").arg(repo).arg(is.value(QStringLiteral("number")).toInt()),
                        str(is, "title"), QJsonObject{{QStringLiteral("repo"), repo}, {QStringLiteral("number"), is.value(QStringLiteral("number"))},
                                                      {QStringLiteral("url"), is.value(QStringLiteral("html_url"))}}, 0};
    } else if (ghEvent == QStringLiteral("check_run") && action == QStringLiteral("completed")) {
        const QJsonObject cr = j.value(QStringLiteral("check_run")).toObject();
        const QString concl = str(cr, "conclusion");
        if (concl == QStringLiteral("failure") || concl == QStringLiteral("timed_out"))
            out << BusEvent{0, QStringLiteral("github"), QStringLiteral("github.check.failed"),
                            QStringLiteral("gh:check:%1:%2").arg(cr.value(QStringLiteral("id")).toVariant().toString(), concl),
                            str(cr, "name"), QJsonObject{{QStringLiteral("repo"), repo}, {QStringLiteral("sha"), cr.value(QStringLiteral("head_sha"))}, {QStringLiteral("conclusion"), concl},
                                                         {QStringLiteral("url"), cr.value(QStringLiteral("html_url"))}}, 0};
    }
    if (out.isEmpty() && !delivery.isEmpty())
        out << BusEvent{0, QStringLiteral("github"), QStringLiteral("github.") + ghEvent,
                        QStringLiteral("gh:delivery:") + delivery, action, QJsonObject{{QStringLiteral("repo"), repo}}, 0};
    return out;
}

// New bus events -> notifications (low urgency: they arrive in the digest /
// briefing unless they are failures that block work).
void ControlServer::onBusPublished()
{
    for (const BusEvent &e : m_proactive.read(QStringLiteral("notifier"), 100)) {
        if (e.kind == QStringLiteral("github.check.failed"))
            notifyUser(QStringLiteral("exec"), QStringLiteral("events"), QStringLiteral("normal"),
                       QStringLiteral("CI failed: ") + e.subject, e.payload.value(QStringLiteral("repo")).toString(), e.toJson(),
                       QStringLiteral("bus:%1").arg(e.key));
        else if (e.kind == QStringLiteral("github.issue.assigned") || e.kind == QStringLiteral("calendar.event.changed")
                 || e.kind == QStringLiteral("mail.received"))
            notifyUser(QStringLiteral("exec"), QStringLiteral("events"), QStringLiteral("low"), e.subject,
                       e.payload.value(QStringLiteral("repo")).toString(), e.toJson(), QStringLiteral("bus:%1").arg(e.key));
        m_proactive.ack(QStringLiteral("notifier"), e.seq);
    }
    processCompanionInvestigations();
}

void ControlServer::processCompanionInvestigations()
{
    if (m_processingCompanionInvestigations || m_shuttingDown || !m_proactive.isOpen() ||
        !m_team.isOpen() || !m_kanban.isOpen() || !m_actions.isOpen())
        return;
    QScopedValueRollback processing(m_processingCompanionInvestigations, true);
    reportUnconfirmedInvestigations();
    if (m_emergency.isEngaged()) return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const bool quiet = ProactiveStore::quietUntil(deliveryPolicy(), now) > now;
    const auto allowedEvent = [this](const BotRow &bot, const QJsonObject &prefs, const BusEvent &event) {
        const QString level = prefs.value(QStringLiteral("proactivity")).toString();
        const qint64 currentTime = QDateTime::currentMSecsSinceEpoch();
        if ((level != QStringLiteral("proactive") && level != QStringLiteral("highly_proactive")) ||
            prefs.value(QStringLiteral("github_events")).toString() != QStringLiteral("on") ||
            event.ts <= 0 || event.ts > currentTime + 60000 || currentTime - event.ts > 6LL * 60 * 60 * 1000 ||
            event.source != QStringLiteral("github") ||
            (event.kind != QStringLiteral("github.check.failed") && event.kind != QStringLiteral("github.issue.assigned")) ||
            !verifyTrustedGithubEvent(event) ||
            !m_broker.refusal(bot.id, QStringLiteral("github.read")).isEmpty())
            return false;
        const QString repo = event.payload.value(QStringLiteral("repo")).toString();
        static const QRegularExpression validRepo(QStringLiteral("\\A[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}\\z"));
        const auto connection = m_broker.connection(QStringLiteral("github"));
        if (!connection || !validRepo.match(repo).hasMatch()) return false;
        for (const auto &entry : connection->config.value(QStringLiteral("watch_repos")).toArray())
            if (entry.isString() && entry.toString().compare(repo, Qt::CaseInsensitive) == 0)
                return true;
        return false;
    };
    for (const BotRow &bot : m_team.bots(false, false)) {
        if (!m_proactive.initializeInvestigationCursor(bot.id)) continue;
        const QString consumer = QStringLiteral("companion:") + bot.id;
        const auto checkedPrefs = m_team.companionPreferencesChecked(bot.id);
        if (!checkedPrefs) continue;
        const QJsonObject prefs = *checkedPrefs;
        for (const BusEvent &event : m_proactive.read(consumer, 32)) {
            if (allowedEvent(bot, prefs, event) && !m_proactive.reserveInvestigation(bot.id, event.seq, now))
                break; // full or unavailable: leave the cursor for a later retry
            if (!m_proactive.ack(consumer, event.seq)) break;
        }
        for (qint64 sequence : m_proactive.pendingInvestigations(bot.id)) {
            const auto event = m_proactive.event(sequence);
            if (!event) break; // unavailable or corrupt: fail closed without consuming it
            if (!allowedEvent(bot, prefs, *event)) {
                m_proactive.dismissInvestigation(bot.id, sequence);
                continue;
            }
            if (quiet) break;
            QString err;
            const QString sid = ensureStanding(bot.id, &err);
            const auto session = m_store.get(sid);
            const auto workers = m_team.activeWorkersChecked(bot.id);
            const auto tasks = m_kanban.hasOpenTaskForOwner(bot.id);
            const auto continuations = m_actions.continuationWorkExists(sid);
            if (sid.isEmpty() || !session || session->standingBotId != bot.id || session->state != QStringLiteral("idle") ||
                !workers || *workers != 0 || !tasks || *tasks || !continuations || *continuations ||
                !structuredTurnReady(sid) ||
                !admitWork(QStringLiteral("background"), bot.id, QStringLiteral("Proactive investigation"), nullptr).admit)
                break;
            const auto policyPermits = [this, &sid, &event](const SessionRow &row) {
                const QString method = event->kind == QStringLiteral("github.check.failed")
                    ? QStringLiteral("github.checks.read") : QStringLiteral("github.issues.read");
                const QString repo = event->payload.value(QStringLiteral("repo")).toString();
                auto action = nativeToolAction(row, method, {{QStringLiteral("repo"), repo}});
                action.source = QStringLiteral("event");
                action.target = QStringLiteral("repo:") + repo;
                action.verifiedNativeScope = false;
                return decideAction(action, sid, true).decision == QStringLiteral("allow");
            };
            if (!policyPermits(*session)) {
                m_proactive.dismissInvestigation(bot.id, sequence);
                continue;
            }
            const bool highly = prefs.value(QStringLiteral("proactivity")).toString() == QStringLiteral("highly_proactive");
            const QString budget = prefs.value(QStringLiteral("investigation_budget")).toString();
            if (budget != QStringLiteral("low") && budget != QStringLiteral("standard")) break;
            const int dailyLimit = budget == QStringLiteral("low") ? 1 : (highly ? 8 : 3);
            const auto claim = m_proactive.claimInvestigation(bot.id, sequence, now, dailyLimit,
                highly ? 15LL * 60 * 1000 : 60LL * 60 * 1000);
            if (claim != ProactiveStore::WakeClaim::Claimed) break;
            // Claim is durable before the provider call. A crash or ambiguous
            // send is never automatically replayed as another investigation.
            const auto freshBot = m_team.bot(bot.id);
            const auto freshPrefs = m_team.companionPreferencesChecked(bot.id);
            const auto liveWorkers = m_team.activeWorkersChecked(bot.id);
            const auto liveTasks = m_kanban.hasOpenTaskForOwner(bot.id);
            const auto liveContinuations = m_actions.continuationWorkExists(sid);
            const auto liveSession = m_store.get(sid);
            if (!freshBot || freshBot->archived || !freshPrefs || !allowedEvent(*freshBot, *freshPrefs, *event) ||
                freshPrefs->value(QStringLiteral("investigation_budget")) != prefs.value(QStringLiteral("investigation_budget")) ||
                freshPrefs->value(QStringLiteral("proactivity")) != prefs.value(QStringLiteral("proactivity")) ||
                !liveSession || liveSession->standingBotId != bot.id || liveSession->state != QStringLiteral("idle") ||
                !liveWorkers || *liveWorkers || !liveTasks || *liveTasks || !liveContinuations || *liveContinuations ||
                ProactiveStore::quietUntil(deliveryPolicy(), QDateTime::currentMSecsSinceEpoch()) > QDateTime::currentMSecsSinceEpoch() ||
                !structuredTurnReady(sid) || !policyPermits(*liveSession)) {
                m_audit.record(QStringLiteral("companion.investigation"), false, QStringLiteral("low"),
                               QStringLiteral("Event claim held because authorization or work changed"), sid);
                m_proactive.abandonInvestigationClaim(bot.id, sequence);
                break;
            }
            QJsonObject data{{QStringLiteral("type"), QStringLiteral("companion.investigation")},
                             {QStringLiteral("source"), QStringLiteral("github")},
                             {QStringLiteral("kind"), event->kind},
                             {QStringLiteral("body"), Redactor::redact(event->subject).left(300)},
                             {QStringLiteral("repo"), event->payload.value(QStringLiteral("repo"))}};
            static const QRegularExpression sha(QStringLiteral(R"(\A[0-9a-f]{40}\z)"));
            const QString head = event->payload.value(QStringLiteral("sha")).toString();
            if (sha.match(head).hasMatch()) data.insert(QStringLiteral("sha"), head);
            const int number = event->payload.value(QStringLiteral("number")).toInt();
            if (number > 0) data.insert(QStringLiteral("number"), number);
            TaskSpec task;
            task.title = event->kind == QStringLiteral("github.check.failed")
                ? QStringLiteral("Investigate failed GitHub check") : QStringLiteral("Investigate assigned GitHub issue");
            task.prompt = QStringLiteral("Retrieve the authorized GitHub event evidence and report the finding or any limitation.");
            task.ownerAgent = bot.id;
            task.idempotencyKey = QStringLiteral("companion-event:%1:%2").arg(bot.id).arg(sequence);
            task.spec = {{QStringLiteral("proactive_event"), QJsonObject{
                {QStringLiteral("source"), QStringLiteral("github")}, {QStringLiteral("sequence"), sequence},
                {QStringLiteral("kind"), event->kind}, {QStringLiteral("repo"), event->payload.value(QStringLiteral("repo"))},
                {QStringLiteral("sha"), event->payload.value(QStringLiteral("sha"))},
                {QStringLiteral("number"), event->payload.value(QStringLiteral("number"))}}},
                {QStringLiteral("completion_criteria"), QStringLiteral("Retrieve the authorized evidence and report the finding; otherwise the outcome is unconfirmed.")}};
            task.budget = {{QStringLiteral("provider_turns"), 1}, {QStringLiteral("wake_limit"), dailyLimit}};
            bool existed = false;
            const QString taskId = m_kanban.createRunningInvestigation(task, sid, &existed);
            if (taskId.isEmpty() || existed) {
                m_proactive.finishInvestigation(bot.id, sequence, false);
                reportUnconfirmedInvestigations();
                break;
            }
            broadcastAdminEvent(QStringLiteral("task.changed"), {{QStringLiteral("id"), taskId}});
            data.insert(QStringLiteral("task_id"), taskId);
            data.insert(QStringLiteral("objective"), task.prompt);
            data.insert(QStringLiteral("completion_criteria"), task.spec.value(QStringLiteral("completion_criteria")));
            m_activeCompanionInvestigations.insert(sid, qMakePair(bot.id, sequence));
            m_activeInvestigationTasks.insert(sid, taskId);
            const bool sent = sendStructuredTurn(sid, QJsonArray{data}, &err);
            if (!sent && m_activeCompanionInvestigations.remove(sid)) {
                m_activeInvestigationTasks.remove(sid);
                m_investigationStartSeq.remove(sid);
                m_investigationEvidenceRead.remove(sid);
                if (m_kanban.finishRunningInvestigation(taskId, sid, {}, false))
                    broadcastAdminEvent(QStringLiteral("task.changed"), {{QStringLiteral("id"), taskId}});
                m_proactive.finishInvestigation(bot.id, sequence, false);
                reportUnconfirmedInvestigations();
            }
            m_audit.record(QStringLiteral("companion.investigation"), sent, QStringLiteral("low"),
                sent ? QStringLiteral("Started a bounded GitHub event investigation") : Redactor::redact(err).left(160), sid);
            break; // at most one per bot per pass; the durable budget governs later passes
        }
    }
}

void ControlServer::reportUnconfirmedInvestigations()
{
    if (!m_proactive.isOpen() || !m_team.isOpen() || !m_store.isOpen()) return;
    for (const auto &[bot, sequence] : m_proactive.unreportedInvestigations()) {
        QString sid = m_team.standingSession(bot);
        if (sid.isEmpty() || !m_store.get(sid)) sid = m_team.standingSession(QStringLiteral("exec"));
        if (sid.isEmpty() || !m_store.get(sid)) continue;
        const QString id = QStringLiteral("proactive-recovery:") + bot + QLatin1Char(':') + QString::number(sequence);
        const auto exists = m_store.userMessageExists(sid, id);
        if (!exists) continue;
        if (!*exists) {
            auto event = NormalizedBrainEvent::message(QStringLiteral("assistant"), QStringLiteral(
                "A background investigation was interrupted. Its outcome is unconfirmed; check the work before retrying."));
            event.fields.insert(QStringLiteral("source"), QStringLiteral("proactive_recovery"));
            event.fields.insert(QStringLiteral("message_id"), id);
            if (publishLifecycleEvent(sid, event) < 0) continue;
        }
        m_proactive.markInvestigationReported(bot, sequence);
    }
}

// ---- command center (E15.11) -----------------------------------------------------
QJsonObject ControlServer::commandCenter()
{
    QJsonArray active, blockers, milestones;
    for (auto it = m_brains.cbegin(); it != m_brains.cend(); ++it)
        if (it.value() && it.value()->isBusy()) {
            const auto row = m_store.get(it.key());
            active.append(QJsonObject{{QStringLiteral("session_id"), it.key()},
                                      {QStringLiteral("title"), row ? row->title : QString()},
                                      {QStringLiteral("bot"), botOf(it.key())},
                                      {QStringLiteral("activity"), m_lastToolLabel.value(it.key(), QStringLiteral("Thinking"))}});
        }
    for (const WorkItem &w : m_kanban.list(QString(), 300)) {
        if (w.status == QStringLiteral("running"))
            active.append(QJsonObject{{QStringLiteral("task_id"), w.id}, {QStringLiteral("title"), w.title},
                                      {QStringLiteral("activity"), QStringLiteral("running")}});
        else if (w.status == QStringLiteral("blocked"))
            blockers.append(QJsonObject{{QStringLiteral("kind"), QStringLiteral("task")}, {QStringLiteral("title"), w.title},
                                        {QStringLiteral("why"), w.result.left(200)}});
        if (w.type == QStringLiteral("objective"))
            milestones.append(QJsonObject{{QStringLiteral("id"), w.id}, {QStringLiteral("title"), w.title},
                                          {QStringLiteral("status"), w.status}});
    }
    for (auto it = m_pendingApprovals.cbegin(); it != m_pendingApprovals.cend(); ++it)
        blockers.append(QJsonObject{{QStringLiteral("kind"), QStringLiteral("approval")}, {QStringLiteral("title"), it->question.left(160)},
                                    {QStringLiteral("approval_id"), it.key()}});
    for (int di = 0; di < qMin(5, int(m_deferrals.size())); ++di) {
        const QJsonObject d = m_deferrals.at(di).toObject();
        blockers.append(QJsonObject{{QStringLiteral("kind"), QStringLiteral("capacity")},
                                    {QStringLiteral("title"), d.value(QStringLiteral("title"))},
                                    {QStringLiteral("why"), d.value(QStringLiteral("reason"))}});
    }
    const QJsonObject problems = authProblems();
    for (auto it = problems.begin(); it != problems.end(); ++it)
        blockers.append(QJsonObject{{QStringLiteral("kind"), QStringLiteral("auth")}, {QStringLiteral("title"), it.key()},
                                    {QStringLiteral("why"), it.value().toObject().value(QStringLiteral("detail"))}});
    QJsonArray recent;
    for (const BusEvent &e : m_proactive.since(qMax<qint64>(0, m_proactive.cursor(QStringLiteral("notifier")) - 20), 20))
        recent.append(e.toJson());
    return QJsonObject{{QStringLiteral("active"), active}, {QStringLiteral("blockers"), blockers},
                       {QStringLiteral("milestones"), milestones}, {QStringLiteral("events"), recent},
                       {QStringLiteral("briefings"), m_proactive.briefings(3)},
                       {QStringLiteral("next"), QJsonObject{{QStringLiteral("recap"), str(m_proactiveCfg, "recap_time")},
                                                            {QStringLiteral("prep"), str(m_proactiveCfg, "prep_time")},
                                                            {QStringLiteral("briefing"), str(m_proactiveCfg, "briefing_time")}}}};
}

Response ControlServer::dispatchProactive(const Request &req)
{
    const QString &m = req.method;
    const QJsonObject p = req.params;
    const bool human = isHuman(currentActor());
    auto ok = [&](const QJsonObject &o) { return Response::success(req.id, o); };
    auto fail = [&](const QString &c, const QString &w) { return Response::failure(req.id, c, w); };
    // Agents may run/read briefings, create/list check-ins for the user, read
    // events, and ingest webhooks (the engine's webhook server). Settings, rule
    // changes and the review queue are the user's.
    static const QSet<QString> agentOk = {QStringLiteral("briefing.list"), QStringLiteral("briefing.get"),
                                          QStringLiteral("briefing.run_now"), QStringLiteral("checkin.create"),
                                          QStringLiteral("checkin.list"), QStringLiteral("events.list"),
                                          QStringLiteral("events.ingest"), QStringLiteral("proactive.get"),
                                          QStringLiteral("command.center"), QStringLiteral("notify.list")};
    // From chat: while the USER is talking to the bot (an attended intent), the
    // bot may change the user's own proactive settings on their behalf.
    static const QSet<QString> attendedOk = {QStringLiteral("proactive.set"), QStringLiteral("checkin.update"),
                                             QStringLiteral("checkin.remove")};
    bool attended = false;
    if (!human && attendedOk.contains(m))
        if (auto it = m_intents.constFind(str(p, "session_id")); it != m_intents.constEnd())
            attended = !it->unattended();
    if (!human && !agentOk.contains(m) && !attended)
        return fail(QStringLiteral("forbidden"), QStringLiteral("forbidden: %1 is the user's (only while they are talking to you)").arg(m));

    if (m == QStringLiteral("briefing.run_now")) {
        const QString kind = str(p, "kind").isEmpty() ? QStringLiteral("briefing") : str(p, "kind");
        if (!QStringList{QStringLiteral("briefing"), QStringLiteral("morning"), QStringLiteral("recap"), QStringLiteral("prep"),
                         QStringLiteral("checkin")}.contains(kind))
            return fail(QStringLiteral("bad_request"), QStringLiteral("kind: briefing | recap | prep | checkin"));
        return ok(runBriefing(kind));
    }
    if (m == QStringLiteral("briefing.list"))
        return ok(QJsonObject{{QStringLiteral("briefings"), m_proactive.briefings(p.value(QStringLiteral("limit")).toInt(30))}});
    if (m == QStringLiteral("briefing.get")) {
        const auto b = m_proactive.briefing(p.value(QStringLiteral("id")).toInteger());
        return b ? ok(*b) : fail(QStringLiteral("not_found"), QStringLiteral("no such briefing"));
    }
    if (m == QStringLiteral("checkin.create")) {
        const QString when = str(p, "when");
        const QString prompt = str(p, "prompt").isEmpty() ? QStringLiteral("Check in with me: how is it going?") : str(p, "prompt");
        const QString tz = str(p, "tz").isEmpty() ? preferredTimeZone(str(p, "session_id")) : str(p, "tz");
        if (!Scheduler::validTz(tz))
            return fail(QStringLiteral("bad_request"), QStringLiteral("unknown time zone"));
        // An agent's check-in runs as ITSELF — never as the executive or another bot.
        QString runAs = str(p, "bot").isEmpty() ? QStringLiteral("exec") : str(p, "bot");
        if (!isHuman(currentActor())) {
            runAs = botOf(str(p, "session_id"));
            if (runAs.isEmpty())
                return fail(QStringLiteral("forbidden"), QStringLiteral("this call needs the session it runs in (session_id)"));
        }
        const QString id = m_scheduler.create(str(p, "name").isEmpty() ? QStringLiteral("Check-in") : str(p, "name"), when,
            prompt, {}, {}, {}, true, {}, {}, {}, tz,
            str(p, "catchup").isEmpty() ? QStringLiteral("within:60") : str(p, "catchup"), runAs, QStringLiteral("checkin"));
        if (id.isEmpty())
            return fail(QStringLiteral("bad_request"), m_scheduler.lastError());
        return ok(m_scheduler.get(id)->toJson());
    }
    if (m == QStringLiteral("checkin.list")) {
        QJsonArray a;
        for (const ScheduleRow &r : m_scheduler.list())
            if (r.kind != QStringLiteral("job") && (human || !Scheduler::isDurableKind(r.kind)))
                a.append(r.toJson());
        return ok(QJsonObject{{QStringLiteral("checkins"), a}});
    }
    if (m == QStringLiteral("checkin.update")) {
        const QString id = str(p, "id");
        const auto existing = m_scheduler.get(id);
        if (!existing || (!human && Scheduler::isDurableKind(existing->kind)))
            return fail(QStringLiteral("not_found"), QStringLiteral("no such check-in"));
        const bool failedUpdate = (p.contains(QStringLiteral("when")) || p.contains(QStringLiteral("prompt"))) &&
            !m_scheduler.update(id, std::nullopt,
                                p.contains(QStringLiteral("when")) ? std::optional<QString>(str(p, "when")) : std::nullopt,
                                p.contains(QStringLiteral("prompt")) ? std::optional<QString>(str(p, "prompt")) : std::nullopt);
        if (failedUpdate || (p.contains(QStringLiteral("enabled")) &&
                             !m_scheduler.setEnabled(id, p.value(QStringLiteral("enabled")).toBool())))
            return fail(QStringLiteral("bad_request"), m_scheduler.lastError());
        const auto r = m_scheduler.get(id);
        return ok(r->toJson());
    }
    if (m == QStringLiteral("checkin.remove")) {
        const QString id = str(p, "id");
        const auto existing = m_scheduler.get(id);
        if (!existing || (!human && Scheduler::isDurableKind(existing->kind)))
            return ok(QJsonObject{{QStringLiteral("ok"), false}});
        return ok(QJsonObject{{QStringLiteral("ok"), m_scheduler.remove(id)}});
    }
    if (m == QStringLiteral("notify.list")) {
        QJsonArray a;
        for (const Notification &n : m_proactive.list(p.value(QStringLiteral("limit")).toInt(50)))
            if (human || n.kind != QStringLiteral("reminder"))
                a.append(n.toJson());
        return ok(QJsonObject{{QStringLiteral("notifications"), a}});
    }
    if (m == QStringLiteral("notify.ack")) {
        const QString actor = currentActor();
        const QString device = actor.startsWith(QStringLiteral("device:")) ? actor.mid(7) : QString();
        return ok(QJsonObject{{QStringLiteral("ok"), m_proactive.ackNotification(p.value(QStringLiteral("id")).toInteger(), device)}});
    }
    if (m == QStringLiteral("notify.send")) {
        // the user's own test notification / "wake me" signal
        return ok(QJsonObject{{QStringLiteral("id"), notifyUser(QStringLiteral("exec"), str(p, "kind").isEmpty() ? QStringLiteral("checkin") : str(p, "kind"),
                                                                str(p, "urgency").isEmpty() ? QStringLiteral("normal") : str(p, "urgency"),
                                                                str(p, "title"), str(p, "body"), {}, str(p, "dedupe_key"))}});
    }
    if (m == QStringLiteral("proactive.get") || m == QStringLiteral("notify.rules.get"))
        return ok(m_proactiveCfg);
    if (m == QStringLiteral("proactive.set") || m == QStringLiteral("notify.rules.set")) {
        QJsonObject c = m_proactiveCfg;
        for (const char *k : {"briefing_time", "recap_time", "prep_time", "quiet_start", "quiet_end"})
            if (p.contains(QString::fromLatin1(k))) {
                const QString v = str(p, k);
                if (!v.isEmpty() && hhmmToMin(v) < 0)
                    return fail(QStringLiteral("bad_request"), QStringLiteral("%1 must be HH:MM").arg(QString::fromLatin1(k)));
                c.insert(QString::fromLatin1(k), v);
            }
        if (p.contains(QStringLiteral("briefing_days"))) {
            const QString days = str(p, "briefing_days");
            if (days != QStringLiteral("weekdays") && days != QStringLiteral("daily"))
                return fail(QStringLiteral("bad_request"), QStringLiteral("briefing_days must be daily or weekdays"));
            c.insert(QStringLiteral("briefing_days"), days);
        }
        if (p.contains(QStringLiteral("tz"))) {
            if (!p.value(QStringLiteral("tz")).isString() || !Scheduler::validTz(str(p, "tz")))
                return fail(QStringLiteral("bad_request"), QStringLiteral("unknown time zone"));
            c.insert(QStringLiteral("tz"), str(p, "tz"));
            c.insert(QStringLiteral("tz_selected"), !str(p, "tz").isEmpty());
        }
        for (const char *k : {"digest_every_min", "background_budget_tokens"})
            if (p.contains(QString::fromLatin1(k)))
                c.insert(QString::fromLatin1(k), qMax(0, p.value(QString::fromLatin1(k)).toInt()));
        if (p.contains(QStringLiteral("wake_signal")))
            c.insert(QStringLiteral("wake_signal"), p.value(QStringLiteral("wake_signal")).toBool());
        if (p.value(QStringLiteral("rules")).isObject()) {
            QJsonObject r = c.value(QStringLiteral("rules")).toObject();
            const QJsonObject in = p.value(QStringLiteral("rules")).toObject();
            for (auto it = in.begin(); it != in.end(); ++it)
                r.insert(it.key(), it.value().toBool());
            c.insert(QStringLiteral("rules"), r);
        }
        m_proactiveCfg = c;
        saveProactiveCfg();
        syncBriefingSchedules();
        // background budget (E14) for the executive's unattended work
        if (p.contains(QStringLiteral("background_budget_tokens"))) {
            QJsonObject b = m_capacity.value(QStringLiteral("agent_budgets")).toObject();
            const int t = c.value(QStringLiteral("background_budget_tokens")).toInt();
            if (t > 0)
                b.insert(QStringLiteral("exec"), t);
            else
                b.remove(QStringLiteral("exec"));
            m_capacity.insert(QStringLiteral("agent_budgets"), b);
        }
        m_audit.record(m, true, QStringLiteral("low"), QString::fromUtf8(QJsonDocument(p).toJson(QJsonDocument::Compact)).left(300));
        return ok(c);
    }
    if (m == QStringLiteral("events.list")) {
        QJsonArray a;
        for (const BusEvent &e : m_proactive.since(p.value(QStringLiteral("since")).toInteger(), p.value(QStringLiteral("limit")).toInt(100),
                                                   str(p, "source")))
            a.append(e.toJson());
        return ok(QJsonObject{{QStringLiteral("events"), a}});
    }
    if (m == QStringLiteral("events.ingest"))
        return ingestEvent(req);
    if (m == QStringLiteral("review.list")) {
        QJsonArray a;
        for (const Proposal &x : m_proactive.proposals(str(p, "state").isEmpty() ? QStringLiteral("pending") : str(p, "state")))
            a.append(x.toJson());
        return ok(QJsonObject{{QStringLiteral("proposals"), a}});
    }
    if (m == QStringLiteral("review.approve") || m == QStringLiteral("review.reject")) {
        const qint64 id = p.value(QStringLiteral("id")).toInteger();
        const auto pr = m_proactive.proposal(id);
        if (!pr || pr->state != QStringLiteral("pending"))
            return fail(QStringLiteral("not_found"), QStringLiteral("no pending proposal"));
        const bool approve = m == QStringLiteral("review.approve");
        if (approve && pr->kind == QStringLiteral("calendar")) {
            // E45.08: approving a suggestion starts the write — itself a bound
            // approval that writes exactly once.
            Request w;
            w.id = req.id;
            w.method = QStringLiteral("connector.action");
            w.params = QJsonObject{{QStringLiteral("source"), QStringLiteral("calendar")}, {QStringLiteral("what"), QStringLiteral("create")},
                                   {QStringLiteral("args"), QJsonObject{{QStringLiteral("event"), pr->payload}}}};
            m_proactive.resolveProposal(id, QStringLiteral("approved"));
            return connectorAction(w);
        }
        if (approve) {
            // apply exactly what was proposed, as the user
            // Replay AS THE PROPOSING BOT (engine actor + its session), with an
            // allowlist of fields: approving never upgrades provenance, owner,
            // domain or pinning the agent could not have set itself.
            Request apply;
            apply.id = 0;
            apply.method = pr->payload.value(QStringLiteral("_method")).toString(
                pr->kind == QStringLiteral("skill") ? QStringLiteral("skills.create") : QStringLiteral("memory.add"));
            static const QSet<QString> memKeys = {QStringLiteral("text"), QStringLiteral("kind"), QStringLiteral("tags"),
                                                  QStringLiteral("id"), QStringLiteral("reason"), QStringLiteral("project"),
                                                  QStringLiteral("evidence"), QStringLiteral("verified"), QStringLiteral("source"),
                                                  QStringLiteral("replaces"), QStringLiteral("private")};
            for (auto it = pr->payload.constBegin(); it != pr->payload.constEnd(); ++it) {
                if (it.key().startsWith(QLatin1Char('_')) || it.key() == QStringLiteral("session_id"))
                    continue;
                if (pr->kind == QStringLiteral("memory") && !memKeys.contains(it.key()))
                    continue;
                apply.params.insert(it.key(), it.value());
            }
            if (!pr->session.isEmpty())
                apply.params.insert(QStringLiteral("session_id"), pr->session);
            Response r = Response::failure(0, QStringLiteral("apply_failed"), QString());
            {
                ActorScope as(this, QStringLiteral("engine"));
                m_applyingReview = true;
                r = dispatchRequest(nullptr, apply);
                m_applyingReview = false;
            }
            if (!r.ok)
                return fail(QStringLiteral("apply_failed"), r.errorMessage);
        }
        m_proactive.resolveProposal(id, approve ? QStringLiteral("approved") : QStringLiteral("rejected"));
        m_audit.record(m, true, QStringLiteral("medium"), QStringLiteral("%1 proposal #%2").arg(pr->kind).arg(id));
        return ok(QJsonObject{{QStringLiteral("ok"), true}});
    }
    if (m == QStringLiteral("command.center"))
        return ok(commandCenter());
    return fail(QStringLiteral("unknown_method"), m);
}

// E15.12: memory / skill writes from unattended executive work are proposals.
std::optional<Response> ControlServer::maybeProposeWrite(const Request &req)
{
    const QString &m = req.method;
    static const QSet<QString> writes = {
        // memory.capture is NOT here: laptop captures are low-confidence candidates by
        // design (provenance claude_code/codex, recallable at once, E16.19).
        QStringLiteral("memory.add"), QStringLiteral("memory.edit"),
        QStringLiteral("memory.supersede"), QStringLiteral("memory.remove"), QStringLiteral("memory.life.set"),
        QStringLiteral("skills.create"), QStringLiteral("skills.edit")};
    if (!writes.contains(m))
        return std::nullopt;
    // An older engine can keep attempting its startup seed until it is upgraded.
    // Recognize only its exact bundled request; Core owns the actual skill now.
    if (currentActor() == QStringLiteral("engine") && m == QStringLiteral("skills.create")
        && req.params.value(QStringLiteral("name")).toString() == QStringLiteral("video")
        && req.params == legacyVideoSeed())
        return Response::failure(req.id, QStringLiteral("managed_by_core"), QStringLiteral("Core installs the bundled video skill"));
    // Only an in-process replay of an approved proposal skips review — never a
    // request param (an agent could send one).
    if (isHuman(currentActor()) || m_applyingReview || !m_proactive.isOpen())
        return std::nullopt;
    const QString sid = req.params.value(QStringLiteral("session_id")).toString();
    bool unattended = sid.isEmpty(); // no session to vouch for it -> treat as unattended
    if (auto it = m_intents.constFind(sid); it != m_intents.constEnd())
        unattended = it->unattended();
    else if (!sid.isEmpty())
        unattended = true;
    if (!unattended)
        return std::nullopt;
    // E16.20: a credential never reaches the review queue either.
    {
        QString blob;
        for (auto it = req.params.constBegin(); it != req.params.constEnd(); ++it)
            if (it.value().isString())
                blob += it.value().toString() + QLatin1Char('\n');
        if (MemoryStore::looksLikeCredential(blob))
            return Response::failure(req.id, QStringLiteral("credential_refused"),
                                     QStringLiteral("credential: passwords, tokens and keys are never stored (keep them in the vault)"));
    }
    Proposal pr;
    pr.kind = m.startsWith(QStringLiteral("memory.")) ? QStringLiteral("memory") : QStringLiteral("skill");
    pr.by = botOf(sid).isEmpty() ? QStringLiteral("exec") : botOf(sid);
    pr.session = sid;
    pr.payload = req.params;
    pr.payload.remove(QStringLiteral("_reviewed"));
    pr.payload.insert(QStringLiteral("_method"), m);
    const qint64 id = m_proactive.propose(pr);
    if (!id)
        return Response::failure(req.id, QStringLiteral("store_error"), QStringLiteral("Could not save the review proposal."));
    notifyUser(QStringLiteral("exec"), QStringLiteral("review"), QStringLiteral("low"),
               QStringLiteral("Review a proposed %1").arg(pr.kind),
               req.params.value(QStringLiteral("text")).toString(req.params.value(QStringLiteral("name")).toString()).left(160),
               QJsonObject{{QStringLiteral("proposal_id"), id}}, QStringLiteral("proposal:%1").arg(id));
    return Response::success(req.id, QJsonObject{{QStringLiteral("proposed"), true}, {QStringLiteral("proposal_id"), id},
                                                 {QStringLiteral("note"), QStringLiteral("Saved for the user's review; it is not written yet.")}});
}

} // namespace jarvis
