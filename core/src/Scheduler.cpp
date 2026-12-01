#include "jarvis/Scheduler.h"
#include "jarvis/SchemaMigrator.h"
#include "jarvis/DataPaths.h"

#include <QDir>
#include <QFileInfo>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSqlError>
#include <QSqlQuery>
#include <QStringList>
#include <QTimeZone>
#include <QTimer>
#include <QVariant>

#include <limits>

namespace jarvis {

// --- CronSpec parsing -------------------------------------------------------

namespace {

// Parse one cron field into the set of permitted integer values in [lo,hi].
// "*" => empty (matches any). Supports lists (a,b), ranges (a-b), steps (*/n,
// a-b/n). Returns false on a malformed field.
bool parseCronField(const QString &field, int lo, int hi, QVector<int> *out)
{
    out->clear();
    const QString f = field.trimmed();
    if (f.isEmpty())
        return false;
    if (f == QStringLiteral("*"))
        return true; // any

    const QStringList parts = f.split(QLatin1Char(','), Qt::SkipEmptyParts);
    for (const QString &partRaw : parts) {
        QString part = partRaw;
        int step = 1;
        const int slash = part.indexOf(QLatin1Char('/'));
        if (slash >= 0) {
            bool ok = false;
            step = part.mid(slash + 1).toInt(&ok);
            if (!ok || step <= 0)
                return false;
            part = part.left(slash);
        }
        int a = lo, b = hi;
        if (part == QStringLiteral("*")) {
            // */step handled by a..b with step.
        } else if (part.contains(QLatin1Char('-'))) {
            const QStringList range = part.split(QLatin1Char('-'));
            if (range.size() != 2)
                return false;
            bool ok1 = false, ok2 = false;
            a = range[0].toInt(&ok1);
            b = range[1].toInt(&ok2);
            if (!ok1 || !ok2)
                return false;
        } else {
            bool ok = false;
            a = b = part.toInt(&ok);
            if (!ok)
                return false;
        }
        if (a < lo || b > hi || a > b)
            return false;
        for (int v = a; v <= b; v += qMin(step, b - a + 1))
            if (!out->contains(v))
                out->push_back(v);
    }
    return true;
}

} // namespace

CronSpec CronSpec::parse(const QString &expr)
{
    CronSpec s;
    s.raw = expr.trimmed();
    const QString e = s.raw;
    if (e.isEmpty())
        return s;

    const QString lower = e.toLower();

    if (lower == QStringLiteral("webhook")) {
        s.kind = Kind::Webhook;
        return s;
    }

    // One-off: explicit offset (absolute), or a wall time in the schedule's zone.
    static const QRegularExpression absoluteRe(QStringLiteral(
        R"(^(?:once|at)\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))$)"),
        QRegularExpression::CaseInsensitiveOption);
    if (const auto match = absoluteRe.match(e); match.hasMatch()) {
        s.onceAt = QDateTime::fromString(match.captured(1).toUpper(), Qt::ISODateWithMs);
        if (s.onceAt.isValid()) {
            s.kind = Kind::Once;
            s.onceAbsolute = true;
        }
        return s;
    }
    static const QRegularExpression onceRe(
        QStringLiteral(R"(^(?:once|at)\s+(\d{4}-\d{2}-\d{2})[ t](\d{1,2}):(\d{2})$)"));
    if (const auto om = onceRe.match(lower); om.hasMatch()) {
        const QDate d = QDate::fromString(om.captured(1), QStringLiteral("yyyy-MM-dd"));
        const QTime t(om.captured(2).toInt(), om.captured(3).toInt());
        if (!d.isValid() || !t.isValid())
            return s;
        s.kind = Kind::Once;
        s.onceAt = QDateTime(d, t, QTimeZone::utc());
        return s;
    }

    // "every Nm" / "every N minutes/min/m" / "Nh/hours" / "Ns/seconds".
    static const QRegularExpression everyRe(
        QStringLiteral(R"(^every\s+(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$)"));
    const auto em = everyRe.match(lower);
    if (em.hasMatch()) {
        const qint64 n = em.captured(1).toLongLong();
        const QString unit = em.captured(2);
        qint64 mult = 60; // default minutes
        if (unit.startsWith(QLatin1Char('s')))
            mult = 1;
        else if (unit.startsWith(QLatin1Char('h')))
            mult = 3600;
        else
            mult = 60;
        if (n <= 0 || n > std::numeric_limits<qint64>::max() / mult)
            return s;
        s.kind = Kind::Interval;
        s.intervalSecs = n * mult;
        return s;
    }

    // Daily at a clock time (24h). Accepts the natural forms users actually type:
    //   "at HH:MM", "HH:MM", "daily HH:MM", "every day HH:MM", "each day at HH:MM"…
    static const QRegularExpression atRe(
        QStringLiteral(R"(^(?:(?:every\s*day|each\s*day|daily)\s+)?(?:at\s+)?(\d{1,2}):(\d{2})$)"));
    const auto am = atRe.match(lower);
    if (am.hasMatch()) {
        const int h = am.captured(1).toInt();
        const int mn = am.captured(2).toInt();
        if (h < 0 || h > 23 || mn < 0 || mn > 59)
            return s;
        s.kind = Kind::DailyAt;
        s.atHour = h;
        s.atMinute = mn;
        return s;
    }

    // 5-field cron "min hour dom mon dow".
    const QStringList fields = e.split(QRegularExpression(QStringLiteral("\\s+")),
                                       Qt::SkipEmptyParts);
    if (fields.size() == 5) {
        bool ok = true;
        ok &= parseCronField(fields[0], 0, 59, &s.minutes);
        ok &= parseCronField(fields[1], 0, 23, &s.hours);
        ok &= parseCronField(fields[2], 1, 31, &s.doms);
        ok &= parseCronField(fields[3], 1, 12, &s.months);
        ok &= parseCronField(fields[4], 0, 7, &s.dows); // 0 and 7 both = Sunday
        if (ok) {
            s.kind = Kind::Cron;
            return s;
        }
    }

    return s; // Invalid
}

QString CronSpec::resolveWhen(const QString &expr, const QDateTime &from, const QString &tz)
{
    static const QRegularExpression relativeRe(QStringLiteral(
        R"(^in\s+(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$)"),
        QRegularExpression::CaseInsensitiveOption);
    const auto relative = relativeRe.match(expr.trimmed());
    QDateTime at;
    if (relative.hasMatch()) {
        const qint64 value = relative.captured(1).toLongLong();
        const QChar unit = relative.captured(2).front().toLower();
        const qint64 multiplier = unit == QLatin1Char('s') ? 1 : unit == QLatin1Char('m') ? 60
                                  : unit == QLatin1Char('h') ? 3600 : 86400;
        if (value <= 0 || value > 365 * 86400 / multiplier)
            return {};
        at = from.addSecs(value * multiplier);
    } else {
        const CronSpec spec = parse(expr);
        if (spec.kind != Kind::Once || spec.onceAbsolute)
            return expr;
        at = spec.nextAfter(from, tz);
    }
    return at.isValid() ? QStringLiteral("once ") + at.toUTC().toString(Qt::ISODateWithMs) : QString();
}

QDateTime CronSpec::nextAfter(const QDateTime &from, const QString &tz) const
{
    if (tz.isEmpty())
        return nextAfter(from);
    const QTimeZone zone(tz.toUtf8());
    if (!zone.isValid())
        return nextAfter(from);
    const QDateTime next = nextAfter(from.toTimeZone(zone));
    return next.isValid() ? next.toTimeZone(from.timeZone()) : next;
}

QDateTime CronSpec::nextAfter(const QDateTime &from) const
{
    switch (kind) {
    case Kind::Once: {
        if (onceAbsolute)
            return onceAt > from ? onceAt : QDateTime();
#if QT_VERSION >= QT_VERSION_CHECK(6, 7, 0)
        const QDateTime at(onceAt.date(), onceAt.time(), from.timeZone(), QDateTime::TransitionResolution::Reject);
#else
        const QDateTime at(onceAt.date(), onceAt.time(), from.timeZone());
#endif
        return at.isValid() && at.date() == onceAt.date() && at.time() == onceAt.time() && at > from ? at : QDateTime();
    }
    case Kind::Interval:
        return from.addSecs(intervalSecs);

    case Kind::DailyAt: {
        const QTime wallTime(atHour, atMinute);
        for (int days = 0; days < 3; ++days) {
            const QDate date = from.date().addDays(days);
            const QDateTime cand(date, wallTime, from.timeZone());
            // A spring-forward gap may normalize the wall time to an hour later.
            if (cand.isValid() && cand.date() == date && cand.time() == wallTime && cand > from)
                return cand;
        }
        return {};
    }

    case Kind::Cron: {
        // Step minute-by-minute from the next whole minute until all fields
        // match. Bounded to ~366 days so a never-matching spec still terminates.
        auto matches = [](const QVector<int> &set, int v) {
            return set.isEmpty() || set.contains(v);
        };
        QDateTime cand = from.addMSecs(60000 - 1000 * from.time().second() - from.time().msec());
        const qint64 limit = 366LL * 24 * 60;
        for (qint64 i = 0; i < limit; ++i, cand = cand.addSecs(60)) {
            const QDate d = cand.date();
            const QTime t = cand.time();
            // Qt dayOfWeek: 1=Mon..7=Sun. Cron uses 0..6 with Sun=0, and also
            // accepts 7 for Sunday. Map Qt Sunday(7) -> cron 0.
            const int cronDow = (d.dayOfWeek() == 7) ? 0 : d.dayOfWeek();
            const bool dowOk = dows.isEmpty() || dows.contains(cronDow) ||
                               (cronDow == 0 && dows.contains(7));
            if (matches(minutes, t.minute()) && matches(hours, t.hour()) &&
                matches(doms, d.day()) && matches(months, d.month()) && dowOk)
                return cand;
        }
        return QDateTime();
    }

    case Kind::Webhook:
        return QDateTime(); // externally triggered only — never timer-scheduled

    case Kind::Invalid:
    default:
        return QDateTime();
    }
}

// --- ScheduleRow ------------------------------------------------------------

QJsonObject ScheduleRow::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("name"), name);
    o.insert(QStringLiteral("cron"), cron);
    o.insert(QStringLiteral("prompt"), prompt);
    if (!brain.isEmpty())
        o.insert(QStringLiteral("brain"), brain);
    if (!model.isEmpty())
        o.insert(QStringLiteral("model"), model);
    if (!profile.isEmpty())
        o.insert(QStringLiteral("profile"), profile);
    o.insert(QStringLiteral("enabled"), enabled);
    o.insert(QStringLiteral("next_run"), nextRun);
    o.insert(QStringLiteral("last_run"), lastRun);
    o.insert(QStringLiteral("created"), created);
    if (nextRun > 0) {
        const QTimeZone zone = tz.isEmpty() ? QTimeZone::systemTimeZone() : QTimeZone(tz.toUtf8());
        const QDateTime local = QDateTime::fromMSecsSinceEpoch(nextRun, zone);
        o.insert(QStringLiteral("next_run_local"), local.toString(Qt::ISODateWithMs));
        o.insert(QStringLiteral("next_run_display"), local.toString(QStringLiteral("ddd, MMM d 'at' h:mm AP t")));
    }
    if (!targetRef.isEmpty())
        o.insert(QStringLiteral("target"), targetRef);
    if (!reportThread.isEmpty())
        o.insert(QStringLiteral("report_thread"), reportThread);
    o.insert(QStringLiteral("tz"), tz);
    o.insert(QStringLiteral("catchup"), catchup);
    o.insert(QStringLiteral("bot_id"), botId);
    o.insert(QStringLiteral("kind"), kind);
    if (kind == QStringLiteral("reminder"))
        o.insert(QStringLiteral("one_off"), CronSpec::parse(cron).kind == CronSpec::Kind::Once);
    return o;
}

// --- Scheduler --------------------------------------------------------------

Scheduler::Scheduler(QObject *parent) : QObject(parent) {}

Scheduler::~Scheduler()
{
    stop();
    close();
}

QString Scheduler::genId()
{
    auto *rng = QRandomGenerator::system();
    QByteArray bytes(8, Qt::Uninitialized);
    for (int i = 0; i < bytes.size(); ++i)
        bytes[i] = char(rng->bounded(256));
    return QStringLiteral("sched_") + QString::fromLatin1(bytes.toHex());
}

bool Scheduler::open(const QString &dbPath, const QString &connectionName)
{
    const QString path =
        dbPath.isEmpty() ? dataDir() + QStringLiteral("/jarvis.db") : dbPath;

    const QFileInfo fi(path);
    QDir dir = fi.absoluteDir();
    if (!dir.exists() && !dir.mkpath(QStringLiteral("."))) {
        m_lastError = QStringLiteral("failed to create db directory: ") + dir.absolutePath();
        return false;
    }

    m_connectionName = connectionName;
    if (QSqlDatabase::contains(m_connectionName))
        QSqlDatabase::removeDatabase(m_connectionName);

    m_db = QSqlDatabase::addDatabase(QStringLiteral("QSQLITE"), m_connectionName);
    m_db.setDatabaseName(path);
    if (!m_db.open()) {
        m_lastError = m_db.lastError().text();
        return false;
    }
    exec(QStringLiteral("PRAGMA journal_mode=WAL"));
    if (!migrate())
        return false;

    // Compute an initial next_run for any enabled row that lacks one (e.g. after
    // a restart where the row was created but never ticked).
    const QDateTime now = QDateTime::currentDateTime();
    for (const ScheduleRow &r : list()) {
        if (r.enabled && r.nextRun <= 0) {
            const CronSpec spec = CronSpec::parse(r.cron);
            const QDateTime next = spec.nextAfter(now);
            if (next.isValid())
                persistRunTimes(r.id, r.lastRun, next.toMSecsSinceEpoch());
        }
    }
    return true;
}

bool Scheduler::isOpen() const
{
    return m_db.isValid() && m_db.isOpen();
}

void Scheduler::close()
{
    if (m_db.isOpen())
        m_db.close();
    m_db = QSqlDatabase();
    if (!m_connectionName.isEmpty() && QSqlDatabase::contains(m_connectionName)) {
        QSqlDatabase::removeDatabase(m_connectionName);
        m_connectionName.clear();
    }
}

bool Scheduler::exec(const QString &sql, QString *err)
{
    QSqlQuery q(m_db);
    if (!q.exec(sql)) {
        const QString e = q.lastError().text();
        m_lastError = e;
        if (err)
            *err = e;
        return false;
    }
    return true;
}

bool Scheduler::migrate()
{
    // E06.01: versioned migrations (component "scheduler"); step 1 is the
    // idempotent baseline that adopts older jarvis.db shapes.
    SchemaMigrator mig(m_db, QStringLiteral("scheduler"));
    mig.setBaselineProbeTable(QStringLiteral("schedules"));
    mig.addStep(1, QStringLiteral("baseline: schedules(+target_ref,report_thread,webhook_token)"),
                [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        if (!M::exec(db, QStringLiteral(
                "CREATE TABLE IF NOT EXISTS schedules ("
                " id TEXT PRIMARY KEY,"
                " name TEXT,"
                " cron TEXT NOT NULL,"
                " prompt TEXT NOT NULL,"
                " brain TEXT,"
                " model TEXT,"
                " profile TEXT,"
                " enabled INTEGER NOT NULL DEFAULT 1,"
                " next_run INTEGER NOT NULL DEFAULT 0,"
                " last_run INTEGER NOT NULL DEFAULT 0,"
                " created INTEGER)"), err))
            return false;
        // Additive workflow columns (target ref, inbox report thread, webhook
        // token). Existing schedule rows keep NULL for all three.
        return M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("target_ref"), QStringLiteral("TEXT"), err) &&
               M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("report_thread"), QStringLiteral("TEXT"), err) &&
               M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("webhook_token"), QStringLiteral("TEXT"), err);
    });
    mig.addStep(2, QStringLiteral("E15: tz, catch-up, target bot, kind + the fire-once ledger"),
                [](QSqlDatabase &db, QString *err) {
        using M = SchemaMigrator;
        return M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("tz"), QStringLiteral("TEXT DEFAULT ''"), err) &&
               M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("catchup"), QStringLiteral("TEXT DEFAULT 'once'"), err) &&
               M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("bot_id"), QStringLiteral("TEXT DEFAULT ''"), err) &&
               M::addColumnIfMissing(db, QStringLiteral("schedules"), QStringLiteral("kind"), QStringLiteral("TEXT DEFAULT 'job'"), err) &&
               M::exec(db, QStringLiteral("CREATE TABLE IF NOT EXISTS schedule_fires (id TEXT NOT NULL, scheduled_ts INTEGER NOT NULL,"
                                          " fired_at INTEGER, PRIMARY KEY(id, scheduled_ts))"), err);
    });
    const SchemaMigrator::Result r = mig.run();
    if (!r.ok)
        m_lastError = r.error;
    return r.ok;
}

void Scheduler::start(int tickMs)
{
    if (!m_timer) {
        m_timer = new QTimer(this);
        connect(m_timer, &QTimer::timeout, this, &Scheduler::onTick);
    }
    m_timer->start(tickMs);
}

void Scheduler::stop()
{
    if (m_timer)
        m_timer->stop();
}

void Scheduler::onTick()
{
    tick(QDateTime::currentDateTime());
}

QString Scheduler::create(const QString &name, const QString &cronExpr, const QString &prompt,
                          const QString &brain, const QString &model,
                          const QString &profile, bool enabled,
                          const QString &targetRef, const QString &reportThread,
                          const QString &webhookToken, const QString &tz, const QString &catchup,
                          const QString &botId, const QString &kind)
{
    if (prompt.trimmed().isEmpty()) {
        m_lastError = QStringLiteral("prompt is required");
        return QString();
    }

    if (!validTz(tz)) {
        m_lastError = QStringLiteral("Choose a valid time zone.");
        return QString();
    }
    if (!validCatchup(catchup)) {
        m_lastError = QStringLiteral("Choose a valid catch-up policy.");
        return QString();
    }
    const QDateTime now = QDateTime::currentDateTime();
    const CronSpec spec = CronSpec::parse(CronSpec::resolveWhen(cronExpr, now, tz));
    if (!spec.valid()) {
        m_lastError = QStringLiteral("Choose a valid future time or recurrence. Use an explicit UTC offset for an ambiguous local time.");
        return QString();
    }
    const QDateTime next = spec.nextAfter(now, tz);
    if (spec.kind == CronSpec::Kind::Once && !next.isValid()) {
        m_lastError = QStringLiteral("Choose a future time. This one-off time has passed.");
        return QString();
    }

    ScheduleRow r;
    r.id = genId();
    r.name = name.isEmpty() ? cronExpr : name;
    r.cron = spec.raw;
    r.prompt = prompt;
    r.brain = brain;
    r.model = model;
    r.profile = profile;
    r.enabled = enabled;
    r.created = now.toMSecsSinceEpoch();
    r.lastRun = 0;
    r.nextRun = (enabled && next.isValid()) ? next.toMSecsSinceEpoch() : 0;
    r.targetRef = targetRef;
    r.reportThread = reportThread;
    r.webhookToken = webhookToken;

    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "INSERT INTO schedules"
        " (id,name,cron,prompt,brain,model,profile,enabled,next_run,last_run,created,"
        "  target_ref,report_thread,webhook_token,tz,catchup,bot_id,kind)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"));
    q.addBindValue(r.id);
    q.addBindValue(r.name);
    q.addBindValue(r.cron);
    q.addBindValue(r.prompt);
    q.addBindValue(r.brain);
    q.addBindValue(r.model);
    q.addBindValue(r.profile);
    q.addBindValue(r.enabled ? 1 : 0);
    q.addBindValue(r.nextRun);
    q.addBindValue(r.lastRun);
    q.addBindValue(r.created);
    q.addBindValue(r.targetRef);
    q.addBindValue(r.reportThread);
    q.addBindValue(r.webhookToken);
    q.addBindValue(tz);
    q.addBindValue(catchup);
    q.addBindValue(botId);
    q.addBindValue(kind);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return QString();
    }
    return r.id;
}

static ScheduleRow rowFromQuery(QSqlQuery &q)
{
    ScheduleRow r;
    r.id = q.value(0).toString();
    r.name = q.value(1).toString();
    r.cron = q.value(2).toString();
    r.prompt = q.value(3).toString();
    r.brain = q.value(4).toString();
    r.model = q.value(5).toString();
    r.profile = q.value(6).toString();
    r.enabled = q.value(7).toInt() != 0;
    r.nextRun = q.value(8).toLongLong();
    r.lastRun = q.value(9).toLongLong();
    r.created = q.value(10).toLongLong();
    r.targetRef = q.value(11).toString();
    r.reportThread = q.value(12).toString();
    r.webhookToken = q.value(13).toString();
    r.tz = q.value(14).toString();
    r.catchup = q.value(15).toString().isEmpty() ? QStringLiteral("once") : q.value(15).toString();
    r.botId = q.value(16).toString();
    r.kind = q.value(17).toString().isEmpty() ? QStringLiteral("job") : q.value(17).toString();
    return r;
}

QVector<ScheduleRow> Scheduler::list()
{
    QVector<ScheduleRow> out;
    QSqlQuery q(m_db);
    if (!q.exec(QStringLiteral(
            "SELECT id,name,cron,prompt,brain,model,profile,enabled,next_run,last_run,created,"
            "target_ref,report_thread,webhook_token,tz,catchup,bot_id,kind"
            " FROM schedules ORDER BY created ASC"))) {
        m_lastError = q.lastError().text();
        return out;
    }
    while (q.next())
        out.push_back(rowFromQuery(q));
    return out;
}

std::optional<ScheduleRow> Scheduler::get(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "SELECT id,name,cron,prompt,brain,model,profile,enabled,next_run,last_run,created,"
        "target_ref,report_thread,webhook_token,tz,catchup,bot_id,kind"
        " FROM schedules WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return std::nullopt;
    }
    if (!q.next())
        return std::nullopt;
    return rowFromQuery(q);
}

bool Scheduler::setEnabled(const QString &id, bool enabled)
{
    auto row = get(id);
    if (!row)
        return false;

    qint64 nextRun = row->nextRun;
    if (enabled) {
        // Re-enabling: (re)compute next_run from now.
        const CronSpec spec = CronSpec::parse(row->cron);
        const QDateTime next = spec.nextAfter(QDateTime::currentDateTime(), row->tz);
        if (spec.kind == CronSpec::Kind::Once && !next.isValid()) {
            m_lastError = QStringLiteral("Choose a new time before enabling this past one-off schedule.");
            return false;
        }
        nextRun = next.isValid() ? next.toMSecsSinceEpoch() : 0;
    } else {
        nextRun = 0; // disabled jobs are not scheduled
    }

    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE schedules SET enabled=?, next_run=? WHERE id=?"));
    q.addBindValue(enabled ? 1 : 0);
    q.addBindValue(nextRun);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool Scheduler::update(const QString &id, const std::optional<QString> &name,
                       const std::optional<QString> &cronExpr,
                       const std::optional<QString> &prompt,
                       const std::optional<QString> &brain,
                       const std::optional<QString> &model,
                       const std::optional<QString> &profile,
                       const std::optional<QString> &targetRef,
                       const std::optional<QString> &reportThread)
{
    auto row = get(id);
    if (!row) {
        m_lastError = QStringLiteral("unknown schedule: ") + id;
        return false;
    }

    ScheduleRow r = *row;

    // A changed cron re-parses and recomputes next_run the same way create()
    // does (respecting the row's CURRENT enabled state); leaving cron unset
    // leaves next_run untouched entirely. Processed BEFORE `name` below so a
    // fallback name reflects the row's FINAL cron, not a stale one.
    if (cronExpr) {
        const QDateTime now = QDateTime::currentDateTime();
        const CronSpec spec = CronSpec::parse(CronSpec::resolveWhen(*cronExpr, now, r.tz));
        if (!spec.valid()) {
            m_lastError = QStringLiteral("unrecognized schedule expression: ") + *cronExpr;
            return false;
        }
        // webhook_token is only ever MINTED by create() (see the class comment
        // / the constructor param list above, which has no webhookToken
        // parameter at all). A row with no stored token can never legitimately
        // become a webhook trigger via update — doing so would silently
        // produce an unfireable webhook (fire_webhook() in tools_workflows.py
        // always 404s with no stored token to compare against), with no way
        // to mint one after the fact short of deleting and recreating the
        // row. Reject the conversion outright instead.
        if (spec.kind == CronSpec::Kind::Webhook && r.webhookToken.isEmpty()) {
            m_lastError = QStringLiteral(
                "cannot change trigger to webhook via update — webhook tokens "
                "are minted only at creation (use workflow_create instead)");
            return false;
        }
        // The REVERSE direction: converting a row's trigger AWAY from webhook
        // must invalidate its stored token in the SAME update. Nothing
        // downstream (fire_webhook() in tools_workflows.py, via
        // schedule.webhook_token) ever re-checks the row's current trigger
        // kind before honoring a stored token — it only checks token-match +
        // enabled. Left untouched, the old token/URL would keep firing this
        // row indefinitely even after it's no longer "a webhook workflow", and
        // if the row also has no target/report_thread it silently vanishes
        // from the Workflows web page's isWorkflowShaped filter, leaving the
        // owner with no UI surface to even discover/revoke it. Compare against
        // the row's CURRENT (pre-update) cron, not the new `spec`, and clear
        // (not merely leave stored) the token so the existing token-less
        // guard above correctly rejects a later webhook -> other -> webhook
        // round trip via update() alone (re-minting requires workflow_create).
        const CronSpec currentSpec = CronSpec::parse(row->cron);
        if (currentSpec.kind == CronSpec::Kind::Webhook && spec.kind != CronSpec::Kind::Webhook)
            r.webhookToken.clear();
        r.cron = spec.raw;
        const QDateTime next = spec.nextAfter(now, r.tz);
        if (spec.kind == CronSpec::Kind::Once && !next.isValid()) {
            m_lastError = QStringLiteral("Choose a future time. This one-off time has passed.");
            return false;
        }
        r.nextRun = (r.enabled && next.isValid()) ? next.toMSecsSinceEpoch() : 0;
    }

    // A blank name falls back to the (possibly just-updated) cron expression,
    // mirroring create()'s "name.isEmpty() ? cronExpr : name" convention — a
    // schedule row's name is never left blank.
    if (name) r.name = name->isEmpty() ? r.cron : *name;

    if (prompt) {
        if (prompt->trimmed().isEmpty()) {
            m_lastError = QStringLiteral("prompt cannot be blank");
            return false;
        }
        r.prompt = *prompt;
    }
    if (brain) r.brain = *brain;
    if (model) r.model = *model;
    if (profile) r.profile = *profile;
    if (targetRef) r.targetRef = *targetRef;
    if (reportThread) r.reportThread = *reportThread;

    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE schedules SET name=?, cron=?, prompt=?, brain=?, model=?, profile=?,"
        " next_run=?, target_ref=?, report_thread=?, webhook_token=? WHERE id=?"));
    q.addBindValue(r.name);
    q.addBindValue(r.cron);
    q.addBindValue(r.prompt);
    q.addBindValue(r.brain);
    q.addBindValue(r.model);
    q.addBindValue(r.profile);
    q.addBindValue(r.nextRun);
    q.addBindValue(r.targetRef);
    q.addBindValue(r.reportThread);
    q.addBindValue(r.webhookToken);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool Scheduler::remove(const QString &id)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("DELETE FROM schedules WHERE id=?"));
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return q.numRowsAffected() > 0;
}

bool Scheduler::persistRunTimes(const QString &id, qint64 lastRun, qint64 nextRun)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral(
        "UPDATE schedules SET last_run=?, next_run=? WHERE id=?"));
    q.addBindValue(lastRun);
    q.addBindValue(nextRun);
    q.addBindValue(id);
    if (!q.exec()) {
        m_lastError = q.lastError().text();
        return false;
    }
    return true;
}

int Scheduler::tick(const QDateTime &now)
{
    if (m_paused)
        return 0;
    const qint64 nowMs = now.toMSecsSinceEpoch();
    int fired = 0;

    for (const ScheduleRow &r : list()) {
        if (!r.enabled || r.nextRun <= 0 || r.nextRun > nowMs)
            continue;
        const CronSpec spec = CronSpec::parse(r.cron);
        const qint64 scheduledTs = r.nextRun;

        // Advance next_run from the SCHEDULED time (no drift); skip past 'now'.
        QDateTime next = spec.nextAfter(QDateTime::fromMSecsSinceEpoch(scheduledTs), r.tz);
        int guard = 0;
        while (next.isValid() && next <= now && guard++ < 100000)
            next = spec.nextAfter(next, r.tz);

        // E15.02 catch-up: a job that came due long ago (daemon was down, a
        // 06:58 briefing at 15:00) follows its policy instead of firing stale.
        const qint64 lateMin = (nowMs - scheduledTs) / 60000;
        bool fire = true;
        if (lateMin > 2) {
            if (r.catchup == QStringLiteral("skip"))
                fire = false;
            else if (r.catchup.startsWith(QStringLiteral("within:")))
                fire = lateMin <= r.catchup.mid(7).toInt();
        }
        // E15.02 fire-once: persist the advance AND claim the (id, scheduled
        // time) key BEFORE firing — a crash between them can never double-fire.
        const bool once = spec.kind == CronSpec::Kind::Once;
        persistRunTimes(r.id, fire ? nowMs : r.lastRun, (!once && next.isValid()) ? next.toMSecsSinceEpoch() : 0);
        if (once)
            setEnabled(r.id, false);
        if (!fire || !claimFire(r.id, scheduledTs))
            continue;

        QString sessionId;
        if (m_fire)
            sessionId = m_fire(r);
        emit jobFired(r, sessionId);
        ++fired;
    }
    return fired;
}

bool Scheduler::claimFire(const QString &id, qint64 scheduledTs)
{
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("INSERT INTO schedule_fires (id, scheduled_ts, fired_at) VALUES (?,?,?)"));
    q.addBindValue(id);
    q.addBindValue(scheduledTs);
    q.addBindValue(QDateTime::currentMSecsSinceEpoch());
    return q.exec(); // PRIMARY KEY(id, scheduled_ts): a second claim fails
}

bool Scheduler::validTz(const QString &tz)
{
    return tz.isEmpty() || QTimeZone(tz.toUtf8()).isValid();
}

bool Scheduler::validCatchup(const QString &c)
{
    if (c == QStringLiteral("skip") || c == QStringLiteral("once"))
        return true;
    return c.startsWith(QStringLiteral("within:")) && c.mid(7).toInt() > 0;
}

bool Scheduler::setOptions(const QString &id, const QString &tz, const QString &catchup, const QString &botId,
                           const QString &kind)
{
    if (!validTz(tz) || !validCatchup(catchup))
        return false;
    auto r = get(id);
    if (!r)
        return false;
    const CronSpec spec = CronSpec::parse(r->cron);
    const QDateTime next = spec.nextAfter(QDateTime::currentDateTime(), tz);
    QSqlQuery q(m_db);
    q.prepare(QStringLiteral("UPDATE schedules SET tz=?, catchup=?, bot_id=?, kind=?, next_run=? WHERE id=?"));
    q.addBindValue(tz);
    q.addBindValue(catchup);
    q.addBindValue(botId);
    q.addBindValue(kind.isEmpty() ? QStringLiteral("job") : kind);
    q.addBindValue((r->enabled && next.isValid()) ? next.toMSecsSinceEpoch() : 0);
    q.addBindValue(id);
    return q.exec();
}

int Scheduler::setPaused(bool paused, const QDateTime &now)
{
    const bool wasPaused = m_paused;
    m_paused = paused;
    if (paused || !wasPaused)
        return 0;
    // Resuming: skip (don't fire) everything that came due while paused.
    int skipped = 0;
    const qint64 nowMs = now.toMSecsSinceEpoch();
    for (const ScheduleRow &r : list()) {
        if (!r.enabled || r.nextRun <= 0 || r.nextRun > nowMs)
            continue;
        const CronSpec spec = CronSpec::parse(r.cron);
        QDateTime next = spec.nextAfter(QDateTime::fromMSecsSinceEpoch(r.nextRun), r.tz);
        int guard = 0;
        while (next.isValid() && next <= now && guard++ < 100000)
            next = spec.nextAfter(next, r.tz);
        persistRunTimes(r.id, r.lastRun, next.isValid() ? next.toMSecsSinceEpoch() : 0);
        ++skipped;
    }
    return skipped;
}

std::optional<QString> Scheduler::runNow(const QString &id, const QDateTime &now)
{
    const std::optional<ScheduleRow> row = get(id);
    if (!row)
        return std::nullopt;

    // Explicit user action: fire regardless of enabled/next_run state.
    QString sessionId;
    if (m_fire) {
        ScheduleRow occurrence = *row;
        if (occurrence.kind == QStringLiteral("reminder"))
            occurrence.nextRun = now.toMSecsSinceEpoch();
        sessionId = m_fire(occurrence);
    }

    // Stamp last_run but leave next_run exactly as stored — tick() owns
    // next_run advancement, and a manual run must not shift the cadence.
    persistRunTimes(id, now.toMSecsSinceEpoch(), row->nextRun);
    emit jobFired(*row, sessionId);
    return sessionId;
}

} // namespace jarvis
