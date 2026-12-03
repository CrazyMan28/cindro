#include "jarvis/TrustPolicyStore.h"

#include "jarvis/Config.h"

#include <QDir>
#include <QDateTime>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>
#include <QSet>
#include <QStandardPaths>
#include <QUuid>

namespace jarvis {

namespace {
bool validLegacyRules(const QJsonArray &rules)
{
    const QSet<QString> fields{QStringLiteral("id"), QStringLiteral("tool"), QStringLiteral("app"),
        QStringLiteral("action"), QStringLiteral("note")};
    QSet<QString> ids;
    for (const auto &value : rules) {
        if (!value.isObject()) return false;
        const auto rule = value.toObject();
        if (!rule.value(QStringLiteral("action")).isString() ||
            !TrustPolicyStore::isAction(rule.value(QStringLiteral("action")).toString())) return false;
        for (auto it = rule.constBegin(); it != rule.constEnd(); ++it)
            if (!fields.contains(it.key()) || !it.value().isString()) return false;
        // Legacy files may omit ID/tool/app; omitted or empty patterns retain
        // their documented wildcard semantics. Present IDs must be unique.
        if (rule.contains(QStringLiteral("id"))) {
            const auto id = rule.value(QStringLiteral("id")).toString();
            if (id.trimmed().isEmpty() || ids.contains(id)) return false;
            ids.insert(id);
        }
    }
    return true;
}
} // namespace

TrustPolicyStore::TrustPolicyStore(const QString &root)
{
    // Config::configDir() (not QStandardPaths) so this store honors
    // JARVIS_CONFIG_DIR profiles and never diverges from the other config
    // stores when XDG_CONFIG_HOME is set (jarvis#76 item 15).
    const QString dir = root.isEmpty() ? Config::configDir() : root;
    m_path = dir + QStringLiteral("/trust_policies.json");
    // MIGRATION: this store previously resolved via QStandardPaths, which
    // honors XDG_CONFIG_HOME — a user with that set had their rules at the
    // OLD location. Silently abandoning them would reset the policy engine
    // to allow-everything, so adopt the legacy file once if the new path is
    // still empty.
    if (root.isEmpty() && !QFileInfo::exists(m_path)) {
        const QString legacy =
            QStandardPaths::writableLocation(QStandardPaths::ConfigLocation)
            + QStringLiteral("/jarvis/trust_policies.json");
        if (legacy != m_path && QFileInfo::exists(legacy)) {
            QDir().mkpath(dir);
            QFile::copy(legacy, m_path);
        }
    }
    load();
}

void TrustPolicyStore::load()
{
    m_default = QStringLiteral("allow");
    m_rules = QJsonArray();
    m_corrupt = false;
    m_lastError.clear();
    QFile f(m_path);
    if (!f.exists()) return;
    if (!f.open(QIODevice::ReadOnly)) {
        m_corrupt = true;
        m_lastError = f.errorString();
        return;
    }
    QJsonParseError error;
    const QJsonDocument doc = QJsonDocument::fromJson(f.readAll(), &error);
    if (error.error != QJsonParseError::NoError || !doc.isObject()) {
        m_corrupt = true;
        m_lastError = QStringLiteral("Existing tool policy is corrupt; repair it before executing actions.");
        return;
    }
    const QJsonObject obj = doc.object();
    const QString def = obj.value(QStringLiteral("default")).toString();
    if (isAction(def))
        m_default = def;
    else if (obj.contains(QStringLiteral("default"))) m_corrupt = true;
    if (obj.value(QStringLiteral("rules")).isArray())
        m_rules = obj.value(QStringLiteral("rules")).toArray();
    else if (obj.contains(QStringLiteral("rules"))) m_corrupt = true;
    if (!validLegacyRules(m_rules)) m_corrupt = true;
    if (m_corrupt) m_lastError = QStringLiteral("Existing tool policy contains invalid restrictions.");
}

QJsonObject TrustPolicyStore::toJson() const
{
    QJsonObject obj;
    obj.insert(QStringLiteral("version"), 1);
    obj.insert(QStringLiteral("default"), m_default);
    obj.insert(QStringLiteral("rules"), m_rules);
    obj.insert(QStringLiteral("corrupt"), m_corrupt);
    return obj;
}

bool TrustPolicyStore::save() const
{
    if (m_corrupt || !validLegacyRules(m_rules)) {
        m_lastError = QStringLiteral("Preserve the damaged legacy tool policy and restore a known-good copy before saving changes.");
        return false;
    }
    QDir().mkpath(QFileInfo(m_path).absolutePath());
    QSaveFile f(m_path);
    if (!f.open(QIODevice::WriteOnly)) {
        m_lastError = QStringLiteral("cannot write ") + m_path;
        return false;
    }
    QJsonObject persisted = toJson();
    persisted.remove(QStringLiteral("corrupt"));
    const QByteArray bytes = QJsonDocument(persisted).toJson(QJsonDocument::Indented);
    if (f.write(bytes) != bytes.size()) {
        m_lastError = f.errorString();
        f.cancelWriting();
        return false;
    }
    if (!f.commit()) {
        m_lastError = QStringLiteral("commit failed for ") + m_path;
        return false;
    }
    m_corrupt = false;
    QFile::setPermissions(m_path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    return true;
}

QString TrustPolicyStore::addRule(const QString &tool, const QString &app,
                                  const QString &action, const QString &note,
                                  const QString &id)
{
    if (!isAction(action)) {
        m_lastError = QStringLiteral("bad action: ") + action;
        return QString();
    }
    const QString t = tool.trimmed().isEmpty() ? QStringLiteral("*") : tool.trimmed();
    const QString a = app.trimmed().isEmpty() ? QStringLiteral("*") : app.trimmed();
    QString rid = id.trimmed();
    if (rid.isEmpty()) {
        // Readable slug from the note/tool + a short random tail for uniqueness.
        QString base = (note.trimmed().isEmpty() ? t : note.trimmed()).toLower();
        base.replace(QRegularExpression(QStringLiteral("[^a-z0-9]+")), QStringLiteral("-"));
        base = base.left(24);
        while (base.startsWith(QLatin1Char('-'))) base.remove(0, 1);
        while (base.endsWith(QLatin1Char('-'))) base.chop(1);
        rid = (base.isEmpty() ? QStringLiteral("rule") : base) + QLatin1Char('-')
              + QUuid::createUuid().toString(QUuid::Id128).left(6);
    }
    // Ids are unique — replace any existing rule with the same id.
    const QJsonArray previous = m_rules;
    for (int i = m_rules.size() - 1; i >= 0; --i)
        if (m_rules.at(i).toObject().value(QStringLiteral("id")).toString() == rid) m_rules.removeAt(i);
    QJsonObject r;
    r.insert(QStringLiteral("id"), rid);
    r.insert(QStringLiteral("tool"), t);
    r.insert(QStringLiteral("app"), a);
    r.insert(QStringLiteral("action"), action);
    if (!note.trimmed().isEmpty())
        r.insert(QStringLiteral("note"), note.trimmed());
    m_rules.append(r);
    if (save()) return rid;
    m_rules = previous;
    return {};
}

bool TrustPolicyStore::updateRule(const QString &id, const QJsonObject &fields)
{
    for (int i = 0; i < m_rules.size(); ++i) {
        QJsonObject r = m_rules.at(i).toObject();
        if (r.value(QStringLiteral("id")).toString() != id)
            continue;
        for (auto it = fields.constBegin(); it != fields.constEnd(); ++it) {
            const QString key = it.key();
            if (key == QStringLiteral("id"))
                continue; // ids are stable
            if (key == QStringLiteral("action")
                && !isAction(it.value().toString())) {
                m_lastError = QStringLiteral("bad action");
                return false;
            }
            r.insert(key, it.value());
        }
        const QJsonValue previous = m_rules.at(i);
        m_rules.replace(i, r);
        if (save()) return true;
        m_rules.replace(i, previous);
        return false;
    }
    m_lastError = QStringLiteral("no rule: ") + id;
    return false;
}

bool TrustPolicyStore::removeRule(const QString &id)
{
    for (int i = 0; i < m_rules.size(); ++i) {
        if (m_rules.at(i).toObject().value(QStringLiteral("id")).toString() == id) {
            const QJsonValue previous = m_rules.at(i);
            m_rules.removeAt(i);
            if (save()) return true;
            m_rules.insert(i, previous);
            return false;
        }
    }
    return false;
}

bool TrustPolicyStore::setDefaultAction(const QString &action)
{
    if (!isAction(action)) {
        m_lastError = QStringLiteral("bad action: ") + action;
        return false;
    }
    const QString previous = m_default;
    m_default = action;
    if (save()) return true;
    m_default = previous;
    return false;
}

int TrustPolicyStore::specificity(const QJsonObject &rule)
{
    int s = 0;
    for (const auto key : {QStringLiteral("tool"), QStringLiteral("app")}) {
        QString pat = rule.value(key).toString();
        if (pat.isEmpty())
            pat = QStringLiteral("*");
        for (const QChar &ch : pat)
            if (ch != QLatin1Char('*') && ch != QLatin1Char('?')
                && ch != QLatin1Char('[') && ch != QLatin1Char(']'))
                ++s;
    }
    return s;
}

namespace {

// Escape a leading '^' at the START of a bracket expression ("[^...") so
// QRegularExpression::wildcardToRegularExpression() emits a LITERAL caret
// rather than a regex negation. Qt forwards "[...]" almost verbatim into the
// resulting regex, where "[^...]" negates (plain regex semantics). The engine
// side (computer-use/policy.py) uses Python's fnmatch.translate, which only
// negates on a leading '!' inside brackets -- a leading '^' there is literal
// text, exactly like a shell fnmatch. Leaves an already-escaped "\[" and any
// '!' negation alone.
QString neutralizeLeadingCaretInBrackets(const QString &pattern)
{
    QString out;
    out.reserve(pattern.size() + 1);
    bool escaped = false;
    for (int i = 0; i < pattern.size(); ++i) {
        const QChar c = pattern.at(i);
        out += c;
        if (escaped) {
            escaped = false;
            continue;
        }
        if (c == QLatin1Char('\\')) {
            escaped = true;
            continue;
        }
        if (c == QLatin1Char('[') && i + 1 < pattern.size()
            && pattern.at(i + 1) == QLatin1Char('^')) {
            out += QLatin1Char('\\'); // "[^" -> "[\^" (literal caret, not negation)
        }
    }
    return out;
}

} // namespace

bool TrustPolicyStore::globMatch(const QString &pattern, const QString &value,
                                 Qt::CaseSensitivity cs)
{
    const QString normalized = neutralizeLeadingCaretInBrackets(pattern);
    const QRegularExpression re(
        QRegularExpression::wildcardToRegularExpression(
            normalized, QRegularExpression::NonPathWildcardConversion),
        cs == Qt::CaseInsensitive ? QRegularExpression::CaseInsensitiveOption
                                  : QRegularExpression::NoPatternOption);
    return re.match(value).hasMatch();
}

TrustDecision TrustPolicyStore::evaluate(const QString &tool, const QString &app) const
{
    if (m_corrupt)
        return {QStringLiteral("deny"), QStringLiteral("POLICY-DOWN"), m_lastError};
    const QJsonObject *bestPtr = nullptr;
    QJsonObject best;
    int bestSpec = -1;
    for (const QJsonValue &v : m_rules) {
        const QJsonObject r = v.toObject();
        QString tpat = r.value(QStringLiteral("tool")).toString();
        QString apat = r.value(QStringLiteral("app")).toString();
        if (tpat.isEmpty()) tpat = QStringLiteral("*");
        if (apat.isEmpty()) apat = QStringLiteral("*");
        if (!globMatch(tpat, tool, Qt::CaseSensitive))
            continue;
        if (apat != QStringLiteral("*")
            && !globMatch(apat, app, Qt::CaseInsensitive))
            continue;
        if (r.value(QStringLiteral("action")).toString() == QStringLiteral("deny"))
            return {QStringLiteral("deny"), r.value(QStringLiteral("id")).toString(), r.value(QStringLiteral("note")).toString()};
        const int spec = specificity(r);
        if (spec > bestSpec) { // ties keep the EARLIEST rule
            best = r;
            bestPtr = &best;
            bestSpec = spec;
        }
    }
    TrustDecision d;
    if (!bestPtr) {
        d.action = m_default;
        return d;
    }
    const QString action = best.value(QStringLiteral("action")).toString();
    d.action = isAction(action) ? action : QStringLiteral("allow");
    d.ruleId = best.value(QStringLiteral("id")).toString();
    d.note = best.value(QStringLiteral("note")).toString();
    return d;
}

QString TrustPolicyStore::preambleClause() const
{
    if (m_rules.isEmpty() && m_default == QStringLiteral("allow"))
        return QString();
    QString out = QStringLiteral(
        "\n\nTRUST POLICIES: the user configured per-tool/per-app permission rules"
        " that are ENFORCED at the tool layer (a denied tool call fails; an 'ask'"
        " tool call pops a question the user must approve). Work WITH them:"
        " don't retry denied tools, and prefer approaches that stay inside"
        " allowed tools. Default: ");
    out += m_default + QStringLiteral(". Rules (most specific wins):");
    for (const QJsonValue &v : m_rules) {
        const QJsonObject r = v.toObject();
        out += QStringLiteral("\n- tool '") + r.value(QStringLiteral("tool")).toString()
             + QStringLiteral("' app '") + r.value(QStringLiteral("app")).toString()
             + QStringLiteral("' -> ") + r.value(QStringLiteral("action")).toString();
        const QString note = r.value(QStringLiteral("note")).toString();
        if (!note.isEmpty())
            out += QStringLiteral(" (") + note + QLatin1Char(')');
    }
    return out;
}

} // namespace jarvis
