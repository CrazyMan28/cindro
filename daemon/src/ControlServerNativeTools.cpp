#include "ControlServer.h"

#include "jarvis/Redactor.h"
#include "jarvis/FileBroker.h"
#include "jarvis/WorkspaceExcludes.h"

#include <QCryptographicHash>
#include <QDateTime>
#include <QFile>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QScopedValueRollback>
#include <QStringDecoder>

#include <algorithm>
#include <limits>

namespace jarvis {
namespace {

enum class Family { Memory, History, Team, Schedule, Briefing, Skill, Workspace, Connector, Desktop, Tasks };
enum class Kind { String, Integer, Boolean };

struct NativeField {
    const char *key;
    Kind type;
    const char *description;
    int bound;
    bool required = false;
    QStringList choices;
    bool allowEmpty = false;
};

struct NativeTool {
    const char *name;
    const char *label;
    const char *description;
    const char *method;
    Family family;
    QList<NativeField> fields;
    bool executive = false;
    const char *scope = "";
};

NativeField word(const char *name, const char *desc, int limit, bool required = false, QStringList choices = {})
{
    return {name, Kind::String, desc, limit, required, std::move(choices)};
}
NativeField number(const char *name, const char *desc, int limit, bool required = false)
{
    return {name, Kind::Integer, desc, limit, required, {}};
}
NativeField boolean(const char *name, const char *desc)
{
    return {name, Kind::Boolean, desc, 0, false, {}};
}

const QList<NativeTool> &registry()
{
    static const auto limit = number("limit", "Maximum results. Defaults to 20.", 50);
    static const auto memoryId = word("id", "Memory ID from a search or list.", 100, true);
    static const auto name = word("name", "Short name that identifies this item.", 80, true);
    static const auto when = word("when", "A local time such as daily 09:00 or once 2027-03-24 09:00.", 100, true);
    static const auto scheduleId = word("id", "Schedule ID from your schedule list.", 80, true);
    static const auto prompt = word("prompt", "What your companion should do at that time.", 2000, true);
    static const auto root = word("root_id", "ID from List workspaces.", 96, true);
    static const auto path = word("path", "Path relative to that workspace.", 1024, true);
    static const auto kinds = word("kind", "Filter by an optional memory category.", 32);
    static const auto repo = word("repo", "An authorized repository in owner/name form.", 180, true);
    static const auto pull = number("number", "Pull request number.", std::numeric_limits<int>::max(), true);
    static const QList<NativeTool> tools = {
        {"memory_search", "Search memory", "Find relevant memories you can access.", "memory.search", Family::Memory,
         {word("q", "Search terms.", 500, true), kinds, limit}},
        {"memory_list", "List memory", "List recent memories you can access.", "memory.list", Family::Memory, {kinds, limit}},
        {"memory_expand", "Open memory details", "Read a visible memory and its revisions.", "memory.expand", Family::Memory, {memoryId}},
        {"memory_add", "Remember a fact", "Store a concise fact, preference or procedure privately in your own memory. Never include credentials.", "memory.add", Family::Memory,
         {word("text", "A durable observation.", 2000, true), kinds}},
        {"memory_correct", "Correct a memory", "Correct a visible memory you are allowed to edit and preserve its revision history.", "memory.edit", Family::Memory,
         {memoryId, word("text", "Replacement wording.", 2000, true), word("reason", "Why the correction is needed.", 300)}},
        {"memory_timeline", "Browse memory timeline", "Read recent memory episodes from this conversation.", "memory.timeline", Family::Memory, {limit}},
        {"conversation_search", "Search this conversation", "Search messages within this conversation.", "history.search", Family::History,
         {word("q", "Search terms.", 500, true), limit}},
        {"context_budget", "Check context budget", "See how much context this conversation is using.", "context.budget", Family::History, {}},
        {"team_directory", "Find teammates", "Find the active teammates you may contact and see their availability.", "bots.directory.list", Family::Team, {}},
        {"inbox_list", "Read the inbox", "Read messages in your bot inbox.", "inbox.list", Family::Team, {limit}},
        {"inbox_send", "Message a teammate", "Send a message, result or request to a linked teammate.", "inbox.send", Family::Team,
         {word("to", "Bot ID from the directory.", 80, true), word("body", "The message to your teammate.", 4000, true),
          word("kind", "An ordinary message, status, or result.", 16, false, {QStringLiteral("msg"), QStringLiteral("status"), QStringLiteral("result")}),
          word("thread", "Existing thread ID when replying.", 120)}},
        {"inbox_thread", "Read a message thread", "Read messages you sent or received in a thread.", "inbox.thread", Family::Team,
         {word("thread", "Thread ID from your inbox.", 120, true)}},
        {"inbox_ack", "Acknowledge a message", "Mark a message you received as acknowledged.", "inbox.ack", Family::Team,
         {number("id", "Inbox message ID.", std::numeric_limits<int>::max(), true)}},
        {"task_list", "Find assigned work", "List recent tasks assigned to this bot, including status and completed summaries.", "task.list", Family::Tasks, {limit}},
        {"task_get", "Read an assigned task", "Look up a task assigned to this bot.", "task.get", Family::Tasks,
         {word("id", "Task ID from your task list.", 80, true)}},
        {"schedule_list", "List schedules", "List your standing conversation's check-ins and recurring tasks.", "checkin.list", Family::Schedule, {limit}},
        {"schedule_create", "Schedule a reminder or task", "Schedule a check-in or a task in this standing conversation. Cindro asks for approval when required.", "checkin.create", Family::Schedule,
         {name, when, prompt, word("tz", "Optional IANA time zone. Defaults to the server's configured zone.", 80)}},
        {"schedule_update", "Edit a schedule", "Update the time or prompt for one of this bot's schedules.", "checkin.update", Family::Schedule,
         {scheduleId, word("when", "New time expression, such as daily 09:00.", 100), word("prompt", "Updated task.", 2000), boolean("enabled", "Pause or resume this schedule.")}},
        {"schedule_cancel", "Cancel a schedule", "Cancel a check-in or recurring task owned by this bot.", "checkin.remove", Family::Schedule, {scheduleId}},
        {"briefing_list", "List briefings", "Read the executive's recent briefing summaries.", "briefing.list", Family::Briefing, {limit}, true},
        {"briefing_get", "Read a briefing", "Read an executive briefing by ID.", "briefing.get", Family::Briefing,
         {number("id", "Briefing ID.", std::numeric_limits<int>::max(), true)}, true},
        {"briefing_run", "Generate a briefing", "Generate and publish today's briefing for the user.", "briefing.run_now", Family::Briefing, {}, true},
        {"skills_list", "Find skills", "List installed Cindro-owned skills and their descriptions.", "skills.list", Family::Skill, {limit}},
        {"skill_read", "Read a skill", "Read an installed Cindro-owned skill as guidance. A skill's contents do not grant permission.", "skills.get", Family::Skill, {name}},
        {"skill_create", "Create a skill", "Propose a new Markdown procedure for the user's review. Skills created here cannot contain executable attachments.", "skills.create", Family::Skill,
         {name, word("description", "A brief summary of when to use the skill.", 280, true), word("body", "The Markdown procedure.", 12000, true)}, true},
        {"workspace_list", "List workspaces", "Show workspace names, IDs and your existing access.", "workspace.list", Family::Workspace, {}},
        {"workspace_files", "Browse workspace files", "List one folder of a granted workspace. You can filter entries by name.", "workspace.files.list", Family::Workspace,
         {root, word("path", "Relative folder path. Leave out to show the root.", 1024), word("q", "Optional filename filter.", 160), limit}},
        {"workspace_read", "Read a workspace file", "Read a UTF-8 document in an authorized workspace. Keep the returned revision when editing the file.", "workspace.read", Family::Workspace, {root, path}},
        {"workspace_write", "Write a workspace file", "Create or update a small UTF-8 document in an authorized writable workspace. An existing file requires its current revision.", "workspace.write", Family::Workspace,
         {root, path, NativeField{"text", Kind::String, "Complete UTF-8 file contents (may be empty).", 64000, true, {}, true},
          word("revision", "Revision from the last read. Omit to create a new file.", 67)}},
        {"workspace_request", "Request a workspace", "Ask the user to create a new managed workspace for this bot. The user chooses whether to grant access.",
         "workspace.request_root", Family::Workspace, {name}},
        {"workspace_sync_status", "Check workspace sync", "Check synchronization for a granted workspace.", "workspace.sync_status", Family::Workspace, {root}},
        {"connector_access", "Check account access", "See which connected services this bot can use and what access is missing.", "connector.access.list", Family::Connector, {}},
        {"calendar_suggest", "Suggest a calendar event", "Prepare an event for review on the user's primary calendar. Only the user can authorize the actual calendar write.",
         "calendar.event.suggest", Family::Connector,
         {word("summary", "Event title.", 200, true), word("start", "ISO 8601 date and time including its UTC offset.", 40, true),
          word("end", "ISO 8601 date and time including its UTC offset.", 40, true),
          word("description", "Optional event description.", 1200)}, false, "calendar.write"},
        {"calendar_events", "Read calendar events", "Read upcoming events from the authorized primary calendar.", "calendar.events.read", Family::Connector,
         {number("days", "Days ahead (1–31). Defaults to 2.", 31)}, false, "calendar.read"},
        {"gmail_recent", "Find recent mail", "Search authorized Gmail message references. Current results may omit full message text.", "mail.messages.read", Family::Connector,
         {word("q", "Optional Gmail search terms.", 400)}, false, "gmail.read"},
        {"drive_recent", "Find recent Drive files", "List recently modified files in authorized Google Drive.", "drive.files.read", Family::Connector, {}, false, "drive.read"},
        {"github_pulls", "List GitHub pull requests", "List pull requests for an authorized repository.", "github.pulls.read", Family::Connector,
         {repo, word("state", "Filter by open, closed or all pull requests.", 8, false, {QStringLiteral("open"), QStringLiteral("closed"), QStringLiteral("all")})}, false, "github.read"},
        {"github_pull", "Read a GitHub pull request", "Read the title, description and status of a pull request in an authorized repository.", "github.pull.read", Family::Connector, {repo, pull}, false, "github.read"},
        {"canvas_courses", "List Canvas courses", "List active courses in authorized Canvas.", "canvas.courses.read", Family::Connector, {}, false, "canvas.read"},
        {"canvas_assignments", "Read Canvas assignments", "Read upcoming assignments in an authorized Canvas course.", "canvas.assignments.read", Family::Connector,
         {number("course_id", "Course ID from the course list.", std::numeric_limits<int>::max(), true)}, false, "canvas.read"},
        {"desktop_status", "Check your desktop", "Read the actual state of your own desktop without waking it.", "desktop.status", Family::Desktop, {}},
        {"core_resources", "Check Core resource usage", "Read Cindro Core's memory, storage, uptime and measured CPU usage.",
         "core.resources.metrics", Family::Desktop, {}, true}
    };
    return tools;
}

QString nameOf(const NativeTool &tool) { return QStringLiteral("native__") + QLatin1String(tool.name); }

QJsonObject waitingForApproval(const QString &id)
{
    return {{QStringLiteral("state"), QStringLiteral("needs_approval")}, {QStringLiteral("approval_id"), id},
            {QStringLiteral("next_step"), QStringLiteral(
                "Tell the user this is waiting for approval. Once they approve, repeat this call with identical arguments. "
                "Cindro matches the approval ID on the server.")}};
}

QString category(Family family)
{
    switch (family) {
    case Family::Memory: return QStringLiteral("Memory");
    case Family::History: return QStringLiteral("Conversation");
    case Family::Team: return QStringLiteral("Team");
    case Family::Schedule: return QStringLiteral("Schedules");
    case Family::Briefing: return QStringLiteral("Briefings");
    case Family::Skill: return QStringLiteral("Skills");
    case Family::Workspace: return QStringLiteral("Workspaces");
    case Family::Connector: return QStringLiteral("Connections");
    case Family::Desktop: return QStringLiteral("Computer");
    case Family::Tasks: return QStringLiteral("Tasks");
    }
    return {};
}

QJsonObject schemaFor(const NativeTool &tool)
{
    QJsonObject properties;
    QJsonArray required;
    for (const auto &field : tool.fields) {
        const QLatin1String key(field.key);
        const char *type = field.type == Kind::String ? "string" : field.type == Kind::Integer ? "integer"
                          : "boolean";
        QJsonObject property{{QStringLiteral("type"), QString::fromLatin1(type)},
                             {QStringLiteral("description"), QString::fromUtf8(field.description)}};
        if (field.type == Kind::String) {
            property.insert(QStringLiteral("maxLength"), field.bound);
            if (field.required && !field.allowEmpty)
                property.insert(QStringLiteral("minLength"), 1);
            if (!field.choices.isEmpty())
                property.insert(QStringLiteral("enum"), QJsonArray::fromStringList(field.choices));
        }
        if (field.type == Kind::Integer) {
            property.insert(QStringLiteral("minimum"), 1);
            property.insert(QStringLiteral("maximum"), field.bound);
        }
        properties.insert(key, property);
        if (field.required)
            required.append(QString::fromLatin1(field.key));
    }
    return {{QStringLiteral("type"), QStringLiteral("object")}, {QStringLiteral("additionalProperties"), false},
            {QStringLiteral("properties"), properties}, {QStringLiteral("required"), required}};
}

bool validArgs(const NativeTool &tool, const QJsonObject &args)
{
    if (QJsonDocument(args).toJson(QJsonDocument::Compact).size() > 256 * 1024)
        return false;
    qsizetype fields = 0;
    for (const auto &field : tool.fields) {
        const auto value = args.value(QLatin1String(field.key));
        if (value.isUndefined()) {
            if (field.required)
                return false;
            continue;
        }
        ++fields;
        switch (field.type) {
        case Kind::String: {
            const QString t = value.toString();
            if (!value.isString() || t.size() > field.bound || t.contains(QChar::Null)
                || (field.required && !field.allowEmpty && t.trimmed().isEmpty())
                || (!field.choices.isEmpty() && !field.choices.contains(t)))
                return false;
            break;
        }
        case Kind::Integer:
            if (!value.isDouble() || value.toInteger(0) < 1 || value.toInteger() > field.bound)
                return false;
            break;
        case Kind::Boolean:
            if (!value.isBool())
                return false;
            break;
        }
    }
    return fields == args.size();
}

QString redactedField(QString text, qsizetype limit)
{
    return Redactor::redact(text).left(limit);
}

QJsonValue redactValue(const QJsonValue &value, int depth = 0)
{
    if (depth >= 48)
        return QJsonValue::Null;
    if (value.isString())
        return Redactor::redact(value.toString());
    if (value.isArray()) {
        QJsonArray result;
        for (const auto &entry : value.toArray())
            result.append(redactValue(entry, depth + 1));
        return result;
    }
    if (value.isObject()) {
        static const QRegularExpression secretField(QStringLiteral(
            R"((?:^|[_.-])(?:passw(?:or)?d|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?code|credential|session[_-]?key|cookie)(?:$|[_.-]))"),
            QRegularExpression::CaseInsensitiveOption);
        QJsonObject result;
        const QJsonObject object = value.toObject();
        for (auto it = object.constBegin(); it != object.constEnd(); ++it) {
            const QString key = Redactor::redact(it.key());
            if (secretField.match(it.key()).hasMatch())
                result.insert(key, Redactor::marker());
            else
                result.insert(key, redactValue(it.value(), depth + 1));
        }
        return result;
    }
    return value;
}

} // namespace

QJsonObject ControlServer::redactNativeToolResult(const QJsonObject &result)
{
    return redactValue(result).toObject();
}

QString ControlServer::nativeToolPrerequisite(const SessionRow &row, const QString &family,
                                               bool executive, const QString &scope)
{
    if (m_emergency.isEngaged())
        return QStringLiteral("Emergency stop is active.");
    const auto companion = m_team.bot(row.standingBotId);
    if (!companion || companion->archived || companion->kind == QStringLiteral("worker")
        || m_store.standingSession(companion->id) != row.id)
        return QStringLiteral("Available in active standing conversations.");
    if (executive && !gatewayTeamAllowed(row))
        return QStringLiteral("Available to the executive.");
    if (m_sessionProfile.value(row.id).chatOnly)
        return QStringLiteral("This conversation's model is configured for chat only.");
    if (!scope.isEmpty())
        return m_broker.refusal(companion->id, scope);
    if (family == QStringLiteral("Memory") && !m_memory.isOpen())
        return QStringLiteral("The memory store is unavailable.");
    if (family == QStringLiteral("Tasks") && !m_kanban.isOpen())
        return QStringLiteral("The work queue is unavailable.");
    if (family == QStringLiteral("Schedules") && !m_scheduler.isOpen())
        return QStringLiteral("The scheduler is unavailable.");
    if (family == QStringLiteral("Workspaces")) {
#ifdef Q_OS_UNIX
        if (!m_workspaces.open())
            return QStringLiteral("The workspace registry is unavailable.");
#else
        return QStringLiteral("The descriptor-based workspace broker needs a Linux Core.");
#endif
    }
    if (family == QStringLiteral("Briefings") && !m_proactive.isOpen())
        return QStringLiteral("The briefing store is unavailable.");
    return {};
}

CanonicalAction ControlServer::nativeToolAction(const SessionRow &row, const QString &name,
                                                 const QJsonObject &args)
{
    CanonicalAction action;
    action.tool = name;
    action.args = args;
    action.actor = sessionBot(row.id);
    action.channel = QStringLiteral("gateway");
    return action;
}

QJsonArray ControlServer::nativeToolsForSession(const SessionRow &row)
{
    QJsonArray tools;
    for (const auto &tool : registry()) {
        if (!nativeToolPrerequisite(row, category(tool.family), tool.executive, QLatin1String(tool.scope)).isEmpty())
            continue;
        const auto decision = decideAction(nativeToolAction(row, QLatin1String(tool.method), {}), row.id, true);
        if (decision.decision == QStringLiteral("deny"))
            continue;
        QString instructions = QString::fromUtf8(tool.description);
        if (QLatin1String(tool.name) == QLatin1String("workspace_request"))
            instructions += QStringLiteral(" The workspace is created by the approval. Do not call the tool again for the same request.");
        else if (PolicyEngine::isMutation(QLatin1String(tool.method)) || decision.decision == QStringLiteral("ask"))
            instructions += QStringLiteral(" If a request needs approval, wait for the user and repeat the call with identical arguments.");
        tools.append(QJsonObject{{QStringLiteral("name"), nameOf(tool)},
                                 {QStringLiteral("description"), instructions},
                                 {QStringLiteral("inputSchema"), schemaFor(tool)}});
    }
    return tools;
}

QJsonArray ControlServer::nativeToolMatrix()
{
    QJsonArray tools;
    const auto bots = m_team.bots(false, false);
    for (const auto &tool : registry()) {
        QJsonArray access;
        for (const auto &bot : bots) {
            const auto row = m_store.get(m_store.standingSession(bot.id));
            QString status = QStringLiteral("unavailable");
            QString reason = row ? nativeToolPrerequisite(*row, category(tool.family), tool.executive, QLatin1String(tool.scope))
                                 : QStringLiteral("Open this companion's first conversation to connect its tools.");
            if (row && reason.isEmpty()) {
                const auto decision = decideAction(nativeToolAction(*row, QLatin1String(tool.method), {}), row->id, true);
                const bool alwaysReview = QLatin1String(tool.name) == QLatin1String("skill_create")
                    || (tool.family == Family::Schedule && QLatin1String(tool.name) != QLatin1String("schedule_list"));
                status = decision.decision == QStringLiteral("deny") ? QStringLiteral("blocked")
                       : decision.decision == QStringLiteral("ask") || alwaysReview ? QStringLiteral("approval") : QStringLiteral("available");
                reason = alwaysReview && decision.decision == QStringLiteral("allow")
                    ? QStringLiteral("Every change needs your approval.") : decision.reason;
            } else if (row && *tool.scope && reason == m_broker.refusal(bot.id, QLatin1String(tool.scope))) {
                const auto connection = m_broker.connection(ConnectorBroker::providerOfScope(QLatin1String(tool.scope)));
                const bool connected = connection && connection->status == QStringLiteral("connected");
                status = connected ? QStringLiteral("permission") : QStringLiteral("configuration");
                reason = connected ? QStringLiteral("Review this companion's permission in Connected accounts.")
                                   : QStringLiteral("Set up this service in Connected accounts.");
            }
            access.append(QJsonObject{{QStringLiteral("bot"), bot.name}, {QStringLiteral("bot_id"), bot.id},
                                      {QStringLiteral("status"), status},
                                      {QStringLiteral("reason"), reason}});
        }
        tools.append(QJsonObject{{QStringLiteral("id"), nameOf(tool)}, {QStringLiteral("label"), QString::fromUtf8(tool.label)},
                                 {QStringLiteral("category"), category(tool.family)}, {QStringLiteral("description"), QString::fromUtf8(tool.description)},
                                 {QStringLiteral("access"), access}});
    }
    return tools;
}

Response ControlServer::callNativeTool(const SessionRow &row, const QString &name, const QJsonObject &args,
                                       const std::function<void(const Response &)> &complete)
{
    const auto fail = [](const char *code, const QString &message) {
        return Response::failure(0, QLatin1String(code), message);
    };
    const auto ok = [](const QJsonObject &result) { return Response::success(0, result); };
    const auto &tools = registry();
    const auto found = std::find_if(tools.cbegin(), tools.cend(), [&](const auto &tool) { return name == nameOf(tool); });
    if (found == tools.cend())
        return fail("unknown_tool", QStringLiteral("Unknown native tool."));
    const auto &tool = *found;
    const QString family = category(tool.family);
    const QString scope = QLatin1String(tool.scope);
    if (const QString why = nativeToolPrerequisite(row, family, tool.executive, scope); !why.isEmpty())
        return fail("unavailable", why);
    if (!validArgs(tool, args))
        return fail("bad_arguments", QStringLiteral("Use only the arguments described in this tool's schema."));
    const QString botId = row.standingBotId;
    const QString method = QLatin1String(tool.method);
    const QLatin1String toolName(tool.name);
    const QString id = args.value(QStringLiteral("id")).toString();
    const int limit = args.value(QStringLiteral("limit")).toInt(20);
    QJsonObject params = args;
    params.insert(QStringLiteral("session_id"), row.id);

    CanonicalAction action = nativeToolAction(row, method, args);
    if (tool.family == Family::Connector && !scope.isEmpty()) {
        action.target = QStringLiteral("connector:") + scope;
        const QString repository = args.value(QStringLiteral("repo")).toString();
        if (!repository.isEmpty()) {
            static const QRegularExpression repo(QStringLiteral(R"(\A[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}\z)"));
            const QString repoName = repository.section(QLatin1Char('/'), 1);
            if (!repo.match(repository).hasMatch() || repoName == QStringLiteral(".") || repoName == QStringLiteral(".."))
                return fail("bad_repository", QStringLiteral("Choose a GitHub repository using owner/name."));
            action.target = QStringLiteral("repo:") + repository;
        }
    }
    if (tool.family == Family::Workspace && args.contains(QStringLiteral("root_id"))) {
        const QString root = args.value(QStringLiteral("root_id")).toString();
        const auto record = m_workspaces.root(root);
        const auto owner = record ? m_team.bot(record->owner) : std::nullopt;
        const bool write = toolName == QLatin1String("workspace_write");
        const WorkspaceAccess need = write ? WorkspaceAccess::Write : WorkspaceAccess::Read;
        if (!owner || owner->archived || !m_workspaces.canAccess(root, botId, need))
            return fail("forbidden", QStringLiteral("Your bot does not have access to this workspace."));
        action.dataDomain = m_domains.domainOf(QStringLiteral("agent"), owner->id);
        if (action.dataDomain.isEmpty())
            action.dataDomain = owner->trustDomain;
        action.target = QStringLiteral("workspace:") + root;
#ifdef Q_OS_UNIX
        const QString relative = args.value(QStringLiteral("path")).toString();
        if (!relative.isEmpty() && (!FileBroker::validPath(relative) || workspaceSyncExcluded(relative)))
            return fail("bad_path", QStringLiteral("Choose a relative path inside this workspace."));
        action.root = record->serverPath;
        action.path = relative;
#endif
        if (write) {
            // Bind an approval to exact file bytes without exposing a document
            // in the approval card or putting it in the policy/judge context.
            const QByteArray bytes = args.value(QStringLiteral("text")).toString().toUtf8();
            action.args.remove(QStringLiteral("text"));
            action.args.insert(QStringLiteral("content_sha256"), QString::fromLatin1(
                QCryptographicHash::hash(bytes, QCryptographicHash::Sha256).toHex()));
            action.args.insert(QStringLiteral("bytes"), static_cast<qint64>(bytes.size()));
        }
    }
    if (toolName == QLatin1String("inbox_send")) {
        const auto target = m_team.bot(args.value(QStringLiteral("to")).toString());
        if (!target || target->archived || target->id == botId || !inboxRefusal(botId, target->id).isEmpty())
            return fail("forbidden", QStringLiteral("Choose an active teammate you are allowed to message."));
        params.insert(QStringLiteral("to"), target->id);
        action.target = QStringLiteral("bot:") + target->id;
        action.dataDomain = m_domains.domainOf(QStringLiteral("agent"), target->id);
        if (action.dataDomain.isEmpty())
            action.dataDomain = target->trustDomain;
    }
    if (method == QStringLiteral("memory.edit")) {
        const auto memory = m_memory.get(id);
        if (!memory || memory->owner != botId)
            return fail("forbidden", QStringLiteral("You can only correct your own memories."));
    }
    if (toolName == QLatin1String("schedule_update") || toolName == QLatin1String("schedule_cancel")) {
        const auto schedule = m_scheduler.get(id);
        if (!schedule || schedule->kind != QStringLiteral("native_checkin") || schedule->botId != botId)
            return fail("not_found", QStringLiteral("This companion cannot manage that schedule."));
    }
    // Plain text in native mutations may be stored, rendered in an approval,
    // or forwarded. Reject known credential material before any of those.
    if (PolicyEngine::isMutation(method) || toolName == QLatin1String("calendar_suggest")) {
        for (const auto value : args)
            if (value.isString() && (MemoryStore::looksLikeCredential(value.toString())
                                   || Redactor::redact(value.toString()) != value.toString()))
                return fail("credential_refused", QStringLiteral("This tool cannot store or forward credentials."));
    }

    const Decision decision = decideAction(action, row.id);
    if (decision.decision == QStringLiteral("deny"))
        return fail("policy_denied", decision.reason);
    // New managed folders use the existing workspace approval action. The
    // model never supplies a host path or authorizes its own access.
    const bool workspaceRequest = toolName == QLatin1String("workspace_request");
    const bool forceReview = toolName == QLatin1String("skill_create")
        || (tool.family == Family::Schedule && toolName != QLatin1String("schedule_list"));
    if (workspaceRequest) {
        int pending = 0;
        for (const auto &approval : std::as_const(m_pendingApprovals))
            if (approval.askKind == QStringLiteral("workspace") && approval.sessionId == row.id &&
                approval.expiresAt > QDateTime::currentMSecsSinceEpoch())
                ++pending;
        if (pending >= 4)
            return fail("too_many_pending", QStringLiteral("Review your existing workspace requests first."));
    } else if (decision.decision == QStringLiteral("ask") || forceReview) {
        if (!m_approvalStore.isOpen())
            return fail("approval_unavailable", QStringLiteral("The approval service is unavailable."));
        const QString key = row.id + QLatin1Char('|') + action.hash();
        QString previous = m_gatewayApprovals.value(key);
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        const auto matches = [&](const ApprovalRow &record) {
            const auto binding = record.payload.value(QStringLiteral("binding")).toObject();
            return record.askKind == QStringLiteral("mcp") && record.sessionId == row.id &&
                record.expiresAt > now && !record.consumed &&
                binding.value(QStringLiteral("action_hash")).toString() == action.hash() &&
                binding.value(QStringLiteral("policy_rev")).toInteger() == decision.policyRev;
        };
        auto pending = previous.isEmpty() ? std::optional<ApprovalRow>() : m_approvalStore.get(previous);
        if (!pending || !matches(*pending)) {
            pending.reset();
            const auto candidates = m_approvalStore.pending(now);
            const auto item = std::find_if(candidates.cbegin(), candidates.cend(), matches);
            if (item != candidates.cend())
                pending = *item;
            else {
                const auto resolved = m_approvalStore.resolvedSince(now - 600000);
                const auto prior = std::find_if(resolved.cbegin(), resolved.cend(), matches);
                if (prior != resolved.cend())
                    pending = *prior;
            }
            previous = pending ? pending->id : QString();
        }
        if (pending && pending->expiresAt > now) {
            if (pending->state == QStringLiteral("allow") && !pending->consumed && redeemBound(previous, action)) {
                m_gatewayApprovals.remove(key);
            } else if (pending->isPending()) {
                return ok(waitingForApproval(previous));
            } else {
                return fail("approval_refused", QStringLiteral("This action was not approved or the approval no longer applies."));
            }
        } else {
            int outstanding = 0;
            for (const auto &item : m_approvalStore.pending(now))
                if (item.askKind == QStringLiteral("mcp") && item.sessionId == row.id)
                    ++outstanding;
            for (auto it = m_gatewayApprovals.begin(); it != m_gatewayApprovals.end();) {
                if (!it.key().startsWith(row.id + QLatin1Char('|'))) {
                    ++it;
                    continue;
                }
                const auto record = m_approvalStore.get(it.value());
                if (!record || record->expiresAt <= now || record->consumed)
                    it = m_gatewayApprovals.erase(it);
                else
                    ++it;
            }
            if (outstanding >= 12)
                return fail("too_many_pending", QStringLiteral("Review the existing approval requests first."));
            Decision ask = decision;
            ask.decision = QStringLiteral("ask");
            if (decision.decision == QStringLiteral("allow"))
                ask.reason = QStringLiteral("This change needs your approval.");
            QJsonObject card = PolicyEngine::approvalCard(action, ask, QStringLiteral("high"));
            card.insert(QStringLiteral("title"), QString::fromUtf8(tool.label));
            QStringList details;
            for (const auto &field : tool.fields) {
                const QLatin1String key(field.key);
                if (key == QLatin1String("revision") || !action.args.contains(key))
                    continue;
                const auto value = action.args.value(key);
                details << QStringLiteral("%1\n%2").arg(QString::fromUtf8(field.description), value.toVariant().toString().left(1200));
            }
            if (toolName == QLatin1String("workspace_write"))
                details << QStringLiteral("Content: %1 bytes.").arg(action.args.value(QStringLiteral("bytes")).toInt());
            if (!details.isEmpty())
                card.insert(QStringLiteral("detail"), QJsonObject{{QStringLiteral("kind"), QStringLiteral("text")},
                    {QStringLiteral("text"), details.join(QStringLiteral("\n\n"))}});
            card.insert(QStringLiteral("choices"), QJsonArray{QStringLiteral("once"), QStringLiteral("deny")});
            const QJsonObject payload{{QStringLiteral("binding"), QJsonObject{
                {QStringLiteral("action"), action.toJson()}, {QStringLiteral("action_hash"), action.hash()},
                {QStringLiteral("actor"), action.actor}, {QStringLiteral("policy_rev"), ask.policyRev}}},
                {QStringLiteral("card"), card}, {QStringLiteral("chat_transcript"), true}};
            const QString approval = registerAsk(QStringLiteral("ask"), QStringLiteral("mcp"), row.id,
                QStringLiteral("%1? %2").arg(QString::fromUtf8(tool.label), ask.reason),
                QJsonArray{QStringLiteral("Allow"), QStringLiteral("Deny")}, QStringLiteral("high"), payload, 10 * 60 * 1000);
            if (approval.isEmpty())
                return fail("approval_unavailable", QStringLiteral("Cindro could not create the approval request."));
            m_gatewayApprovals.insert(key, approval);
            return ok(waitingForApproval(approval));
        }
    }

    switch (tool.family) {
    case Family::Memory: {
        params.insert(QStringLiteral("limit"), limit);
        params.insert(QStringLiteral("session"), row.id);
        if (method == QStringLiteral("memory.add"))
            params.insert(QStringLiteral("private"), true);
        const Request request{0, method, params};
        if (auto proposed = maybeProposeWrite(request))
            return *proposed;
        Response result = dispatchMemoryV2(request);
        if (method == QStringLiteral("memory.expand") && result.ok)
            result.result.remove(QStringLiteral("entities"));
        return result;
    }
    case Family::History: {
        if (toolName == QLatin1String("context_budget"))
            return dispatchMemoryV2({0, method, params});
        QJsonArray results;
        for (const SessionSearchHit &hit : m_store.searchEvents(args.value(QStringLiteral("q")).toString(), limit * 2, 0, row.id)) {
            if (hit.ev.kind != NormalizedBrainEvent::Kind::Message)
                continue;
            const QString role = hit.ev.fields.value(QStringLiteral("role")).toString();
            if (role != QStringLiteral("user") && role != QStringLiteral("assistant"))
                continue;
            results.append(QJsonObject{{QStringLiteral("text"), redactedField(hit.ev.fields.value(QStringLiteral("text")).toString(), 1200)},
                                       {QStringLiteral("role"), role}, {QStringLiteral("sequence"), hit.seq},
                                       {QStringLiteral("time_ms"), hit.ts}});
            if (results.size() >= limit)
                break;
        }
        return ok({{QStringLiteral("matches"), results}});
    }
    case Family::Team: {
        if (toolName == QLatin1String("team_directory")) {
            QJsonArray teammates;
            const auto self = m_team.bot(botId);
            for (const auto &other : m_team.bots(false, false)) {
                if (other.id == botId || !inboxRefusal(botId, other.id).isEmpty())
                    continue;
                if (other.id != QStringLiteral("exec") && !gatewayTeamAllowed(row) && self->trustDomain != other.trustDomain)
                    continue;
                teammates.append(QJsonObject{{QStringLiteral("id"), other.id}, {QStringLiteral("name"), other.name},
                    {QStringLiteral("kind"), other.kind},
                    {QStringLiteral("state"), botFaceJson(other).value(QStringLiteral("state"))}});
                if (teammates.size() == 50)
                    break;
            }
            return ok({{QStringLiteral("teammates"), teammates}});
        }
        params.insert(QStringLiteral("limit"), limit);
        Response result = dispatchTeam({0, method, params});
        if (result.ok && toolName == QLatin1String("inbox_thread")) {
            const auto messages = result.result.value(QStringLiteral("messages")).toArray();
            QJsonArray recent;
            for (qsizetype i = qMax<qsizetype>(0, messages.size() - limit); i < messages.size(); ++i)
                recent.append(messages.at(i));
            result.result.insert(QStringLiteral("messages"), recent);
        }
        return result;
    }
    case Family::Tasks: {
        auto summary = [](const WorkItem &item) {
            QJsonObject result{{QStringLiteral("id"), item.id}, {QStringLiteral("title"), redactedField(item.title, 200)},
                               {QStringLiteral("status"), item.status}, {QStringLiteral("result"), redactedField(item.result, 2500)},
                               {QStringLiteral("updated_ms"), item.updated}};
            return result;
        };
        if (toolName == QLatin1String("task_get")) {
            const auto task = m_kanban.get(id);
            if (!task || task->ownerAgent != botId)
                return fail("not_found", QStringLiteral("No task with that ID is assigned to this bot."));
            return ok(summary(*task));
        }
        QJsonArray tasks;
        for (const auto &task : m_kanban.list({}, 250)) {
            if (task.ownerAgent == botId)
                tasks.append(summary(task));
            if (tasks.size() >= limit)
                break;
        }
        return ok({{QStringLiteral("tasks"), tasks}});
    }
    case Family::Schedule: {
        const auto validMoment = [](const QString &value, const QString &tz) {
            const CronSpec spec = CronSpec::parse(value);
            const QDateTime now = QDateTime::currentDateTime();
            const QDateTime next = spec.nextAfter(now, tz);
            if (!spec.valid() || !next.isValid() || now.secsTo(next) < 60)
                return false;
            const QDateTime following = spec.nextAfter(next, tz);
            return !following.isValid() || next.secsTo(following) >= 15 * 60;
        };
        if (toolName == QLatin1String("schedule_list")) {
            QJsonArray schedules;
            for (const auto &schedule : m_scheduler.list()) {
                if ((schedule.kind == QStringLiteral("checkin") || schedule.kind == QStringLiteral("native_checkin"))
                    && schedule.botId == botId)
                    schedules.append(schedule.toJson());
                if (schedules.size() >= limit)
                    break;
            }
            return ok({{QStringLiteral("schedules"), schedules}});
        }
        const QString cron = args.value(QStringLiteral("when")).toString();
        const QString prompt = args.value(QStringLiteral("prompt")).toString();
        if (toolName == QLatin1String("schedule_create")) {
            const QString timezone = args.value(QStringLiteral("tz")).toString(m_proactiveCfg.value(QStringLiteral("tz")).toString());
            if (!Scheduler::validTz(timezone) || !validMoment(cron, timezone))
                return fail("bad_schedule", QStringLiteral("Choose a future time. Recurring tasks must be at least 15 minutes apart."));
            int schedules = 0;
            for (const auto &existing : m_scheduler.list())
                if (existing.kind == QStringLiteral("native_checkin") && existing.botId == botId)
                    ++schedules;
            if (schedules >= 20)
                return fail("schedule_limit", QStringLiteral("This companion already has 20 schedules."));
            const QString created = m_scheduler.create(args.value(QStringLiteral("name")).toString(), cron, prompt, {}, {}, {}, false);
            if (created.isEmpty())
                return fail("store_error", m_scheduler.lastError());
            if (!m_scheduler.setOptions(created, timezone, QStringLiteral("skip"), botId, QStringLiteral("native_checkin"))
                || !m_scheduler.setEnabled(created, true)) {
                m_scheduler.remove(created);
                return fail("store_error", QStringLiteral("Could not activate that schedule."));
            }
            return ok(m_scheduler.get(created)->toJson());
        }
        const auto schedule = m_scheduler.get(id);
        if (!schedule || schedule->kind != QStringLiteral("native_checkin") || schedule->botId != botId)
            return fail("not_found", QStringLiteral("This companion cannot manage that schedule."));
        if (toolName == QLatin1String("schedule_cancel"))
            return m_scheduler.remove(id) ? ok({{QStringLiteral("cancelled"), true}}) : fail("store_error", m_scheduler.lastError());
        const bool enabledChanged = args.contains(QStringLiteral("enabled"));
        if ((!cron.isEmpty() && !validMoment(cron, schedule->tz)) || (enabledChanged && (!cron.isEmpty() || !prompt.isEmpty())))
            return fail("bad_schedule", QStringLiteral("Change the schedule's time or task separately from pausing or resuming it."));
        if (enabledChanged) {
            if (!m_scheduler.setEnabled(id, args.value(QStringLiteral("enabled")).toBool()))
                return fail("store_error", m_scheduler.lastError());
        } else if (cron.isEmpty() && prompt.isEmpty()) {
            return fail("bad_schedule", QStringLiteral("Choose what to change on this schedule."));
        } else if (!m_scheduler.update(id, std::nullopt, cron.isEmpty() ? std::nullopt : std::make_optional(cron),
                                       prompt.isEmpty() ? std::nullopt : std::make_optional(prompt))) {
            return fail("store_error", m_scheduler.lastError());
        }
        return ok(m_scheduler.get(id)->toJson());
    }
    case Family::Briefing: {
        if (toolName == QLatin1String("briefing_run")) {
            const auto result = runBriefing(QStringLiteral("briefing"), row.id);
            return result.value(QStringLiteral("id")).toInteger() > 0
                ? ok(result) : fail("store_error", QStringLiteral("Could not save the briefing."));
        }
        if (toolName == QLatin1String("briefing_get")) {
            const auto briefing = m_proactive.briefing(args.value(QStringLiteral("id")).toInteger());
            if (!briefing || briefing->value(QStringLiteral("native_session")).toString() != row.id)
                return fail("not_found", QStringLiteral("That briefing is not available in this conversation."));
            return ok(*briefing);
        }
        QJsonArray briefings;
        for (const auto &summary : m_proactive.briefings(limit * 2)) {
            const auto full = m_proactive.briefing(summary.toObject().value(QStringLiteral("id")).toInteger());
            if (!full || full->value(QStringLiteral("native_session")).toString() != row.id)
                continue;
            briefings.append(summary);
            if (briefings.size() >= limit)
                break;
        }
        return ok({{QStringLiteral("briefings"), briefings}});
    }
    case Family::Skill: {
        if (toolName == QLatin1String("skills_list")) {
            QJsonArray skills;
            for (const SkillRow &skill : m_skills.list()) {
                skills.append(QJsonObject{{QStringLiteral("name"), skill.fm.name},
                                          {QStringLiteral("description"), redactedField(skill.fm.description, 500)}});
                if (skills.size() >= limit)
                    break;
            }
            return ok({{QStringLiteral("skills"), skills}});
        }
        const QString skillName = args.value(QStringLiteral("name")).toString().trimmed();
        static const QRegularExpression namePattern(QStringLiteral("\\A[A-Za-z0-9][A-Za-z0-9 _-]{0,78}\\z"));
        if (!namePattern.match(skillName).hasMatch())
            return fail("bad_name", QStringLiteral("Use letters, numbers, spaces, hyphens or underscores for a skill's name."));
        if (toolName == QLatin1String("skill_read")) {
            for (const SkillRow &skill : m_skills.list()) {
                if (skill.fm.name.compare(skillName, Qt::CaseInsensitive) != 0)
                    continue;
                // Index paths are computed by the store. Never follow a link
                // to a file outside the Cindro skill tree.
                const QFileInfo file(skill.path);
                if (!file.isFile() || file.isSymLink() || file.canonicalFilePath() != file.absoluteFilePath())
                    break;
                QFile input(file.absoluteFilePath());
                if (!input.open(QIODevice::ReadOnly))
                    break;
                return ok({{QStringLiteral("name"), skill.fm.name},
                           {QStringLiteral("markdown"), redactedField(QString::fromUtf8(input.read(16000)), 16000)}});
            }
            return fail("not_found", QStringLiteral("No Cindro skill has that name."));
        }
        const QString slug = SkillStore::slug(skillName);
        const QFileInfo dest(m_skills.root() + QStringLiteral("/self/") + slug);
        if (dest.exists() || dest.isSymLink() || m_skills.get(skillName))
            return fail("name_in_use", QStringLiteral("A skill with that name already exists."));
        params.insert(QStringLiteral("name"), skillName);
        Response result = handleSkillsCreate({0, method, params});
        result.result.remove(QStringLiteral("path"));
        return result;
    }
    case Family::Workspace: {
        if (toolName == QLatin1String("workspace_write")) {
            QString revision = params.take(QStringLiteral("revision")).toString();
            static const QRegularExpression version(QStringLiteral(R"(\A[0-9a-f]{16}(?:\.[0-9a-f]{16}){3}\z)"));
            if (!revision.isEmpty() && !version.match(revision).hasMatch())
                return fail("bad_arguments", QStringLiteral("Use the file revision returned by your last read."));
            revision.remove(QLatin1Char('.'));
            params.insert(QStringLiteral("base_sha"), revision);
            params.insert(QStringLiteral("data_b64"),
                QString::fromLatin1(params.take(QStringLiteral("text")).toString().toUtf8().toBase64()));
        }
        Response result = dispatchWorkspace({0, method, params}, botId);
        if (result.ok && workspaceRequest)
            result.result.insert(QStringLiteral("next_step"), QStringLiteral(
                "The user needs to approve this. Cindro will create the workspace after approval without another tool call."));
        if (result.ok && toolName == QLatin1String("workspace_files")) {
            QJsonArray entries;
            for (const auto &entry : result.result.value(QStringLiteral("entries")).toArray()) {
                auto child = action;
                const QString name = entry.toObject().value(QStringLiteral("name")).toString();
                child.path = (action.path.isEmpty() ? QString() : action.path + QLatin1Char('/')) + name;
                if (decideAction(child, row.id, true).decision == QStringLiteral("allow"))
                    entries.append(entry);
            }
            result.result.insert(QStringLiteral("entries"), entries);
        }
        if (!result.ok || (toolName != QLatin1String("workspace_read") && toolName != QLatin1String("workspace_write")))
            return result;
        const QString revision = result.result.take(QStringLiteral("sha256")).toString();
        // Keep the broker digest retriable but distinguish it from bare
        // high-entropy hex credentials filtered by the generic redactor.
        QStringList segments;
        for (qsizetype i = 0; i < revision.size(); i += 16)
            segments << revision.mid(i, 16);
        const QString formatted = segments.join(QLatin1Char('.'));
        if (toolName == QLatin1String("workspace_write")) {
            result.result.insert(QStringLiteral("revision"), formatted);
            return result;
        }
        const QByteArray bytes = QByteArray::fromBase64(result.result.value(QStringLiteral("data_b64")).toString().toLatin1());
        QStringDecoder decoder(QStringDecoder::Utf8);
        const QString contents = decoder(bytes);
        if (decoder.hasError() || contents.contains(QChar::Null))
            return fail("unsupported_file", QStringLiteral("Use a UTF-8 text file with this tool."));
        if (contents.size() > 64000)
            return fail("too_large", QStringLiteral("That text is too large to edit through this tool."));
        if (MemoryStore::looksLikeCredential(contents) || Redactor::redact(contents) != contents)
            return fail("credential_refused", QStringLiteral("This file appears to contain credentials."));
        return ok({{QStringLiteral("text"), contents}, {QStringLiteral("revision"), formatted}});
    }
    case Family::Connector: {
        if (scope.isEmpty()) {
            QJsonArray capabilities;
            for (const QString &known : ConnectorBroker::knownScopes()) {
                const QString refusal = m_broker.refusal(botId, known);
                capabilities.append(QJsonObject{{QStringLiteral("scope"), known},
                    {QStringLiteral("available"), refusal.isEmpty()}, {QStringLiteral("note"), refusal}});
            }
            return ok({{QStringLiteral("services"), capabilities}});
        }
        if (toolName == QLatin1String("calendar_suggest")) {
            static const QRegularExpression offset(QStringLiteral(R"((?:[zZ]|[+-]\d{2}:\d{2})\z)"));
            const QString from = args.value(QStringLiteral("start")).toString();
            const QString to = args.value(QStringLiteral("end")).toString();
            const QDateTime start = QDateTime::fromString(from, Qt::ISODate);
            const QDateTime end = QDateTime::fromString(to, Qt::ISODate);
            if (!offset.match(from).hasMatch() || !offset.match(to).hasMatch() || !start.isValid() ||
                !end.isValid() || start.secsTo(end) <= 0 || start.secsTo(end) > 7 * 24 * 3600)
                return fail("bad_time", QStringLiteral("Choose a valid start and end time, with UTC offsets."));
            const QJsonObject event{{QStringLiteral("summary"), args.value(QStringLiteral("summary"))},
                                    {QStringLiteral("description"), args.value(QStringLiteral("description")).toString()},
                {QStringLiteral("start"), QJsonObject{{QStringLiteral("dateTime"), start.toUTC().toString(Qt::ISODate)}}},
                {QStringLiteral("end"), QJsonObject{{QStringLiteral("dateTime"), end.toUTC().toString(Qt::ISODate)}}}};
            return dispatchConnectors({0, QStringLiteral("connector.calendar.suggest"),
                                       {{QStringLiteral("event"), event}, {QStringLiteral("session_id"), row.id}}});
        }
        if (!complete)
            return fail("unavailable", QStringLiteral("This connector requires a live gateway call."));
        const QString service = scope.section(QLatin1Char('.'), 0, 0);
        static const QHash<QString, QString> operations = {
            {QStringLiteral("calendar_events"), QStringLiteral("events")},
            {QStringLiteral("gmail_recent"), QStringLiteral("recent")},
            {QStringLiteral("drive_recent"), QStringLiteral("recent")},
            {QStringLiteral("github_pulls"), QStringLiteral("pulls")},
            {QStringLiteral("github_pull"), QStringLiteral("pull")},
            {QStringLiteral("canvas_courses"), QStringLiteral("courses")},
            {QStringLiteral("canvas_assignments"), QStringLiteral("assignments")}};
        params.insert(QStringLiteral("source"), service);
        params.insert(QStringLiteral("what"), operations.value(QLatin1String(tool.name)));
        if (toolName == QLatin1String("canvas_assignments"))
            params.insert(QStringLiteral("course_id"), QString::number(args.value(QStringLiteral("course_id")).toInt()));
        const Request request{0, QStringLiteral("connector.query"), params};
        ReplyCtx reply;
        reply.req = request;
        reply.actor = QStringLiteral("engine");
        reply.nativeReply = [this, sid = row.id, family, scope, complete, action, decision](const Response &result) {
            const auto current = m_store.get(sid);
            const Decision latest = decideAction(action, sid, true);
            if (!current || !nativeToolPrerequisite(*current, family, false, scope).isEmpty()
                || latest.decision == QStringLiteral("deny") || latest.policyRev != decision.policyRev
                || (latest.decision == QStringLiteral("ask") &&
                    (decision.decision != QStringLiteral("ask") || latest.ruleIds != decision.ruleIds))) {
                complete(Response::failure(0, QStringLiteral("forbidden"), QStringLiteral("Access changed before the connector replied.")));
                return;
            }
            complete(result);
        };
        QScopedValueRollback<ReplyCtx> keep(m_replyCtx, reply);
        return dispatchConnectors(request);
    }
    case Family::Desktop: {
        if (toolName == QLatin1String("core_resources"))
            return ok(coreResourceSummary());
        const AgentDesktopInfo desktop = agentDesktopFor(row.id);
        const QString state = desktop.suspended ? QStringLiteral("asleep")
                            : desktop.up ? QStringLiteral("ready") : QStringLiteral("offline");
        return ok({{QStringLiteral("state"), state}});
    }
    }
    return fail("unknown_tool", QStringLiteral("This native capability is unavailable."));
}

} // namespace jarvis
