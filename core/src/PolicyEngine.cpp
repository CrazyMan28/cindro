#include "jarvis/PolicyEngine.h"
#include "jarvis/ActionCanon.h"
#include "jarvis/Redactor.h"
#include "jarvis/TrustPolicyStore.h"

#include <QJsonDocument>
#include <QRegularExpression>

namespace jarvis {

namespace {

const QRegularExpression &re(const char *pattern)
{
    // Patterns are literals; cache one compiled regex per call site.
    thread_local QHash<const char *, QRegularExpression> cache;
    auto it = cache.find(pattern);
    if (it == cache.end())
        it = cache.insert(pattern, QRegularExpression(QString::fromLatin1(pattern)));
    return it.value();
}

bool has(const char *pattern, const QString &s) { return re(pattern).match(s).hasMatch(); }

struct AskRule { const char *pattern; const char *id; const char *text; };
// Built-in mandatory asks (prototype ASK_RULES). User text per rule.
const AskRule kAskRules[] = {
    {"^policy\\.rule\\.add$", "R-ask-rule", "Adding a security rule needs your approval"},
    {"^verify\\.exception$", "R-ask-exception", "Accepting unverified work needs your approval"},
    {"service\\.restart|vm\\.(restart|stop|start|resize)", "R-ask-restart", "Restarting or stopping a service or VM asks you first"},
    {"mail\\.send|invoice|message\\.send|sms\\.send", "R-ask-external-send", "Sending something outside asks you first"},
    {"github\\.merge|deploy|release\\.publish", "R-ask-merge", "Merging, deploying or publishing asks you first"},
    {"calendar\\.(event\\.)?(create|update|delete|move)", "R-ask-calendar", "Calendar changes ask you first"},
    {"workspace\\.request_root", "R-ask-root", "A new shared folder asks you first"},
    {"^permissions\\.request$", "R-ask-standing", "Creating a standing authorization needs your signed approval"},
    {"^device\\.execute$", "R-ask-device", "Running a tool on a paired device needs signed approval"},
    {"desktop\\.real", "R-ask-realdesk", "Using your real screen asks you first"},
    // E20.02: the browser_* tools drive YOUR real Chrome through the extension
    // (the laptop's lent tool) — every one but the connection check asks you,
    // and the ask is a fingerprint approval on the phone. The bots' own
    // browsers on cindro-core are browser.* (dot), not browser_* (underscore).
    {"(^|__|\\.)browser_(?!status$)|^laptop\\.chrome|chrome\\.real", "R-ask-realchrome", "Using your real Chrome asks you first"},
    {"skill\\.install|tool\\.install|agent\\.promote|agent\\.create", "R-ask-install", "Installing or promoting asks you first"},
    {"proxmox\\.vm\\.create|proxmox\\.host", "R-ask-host", "Changing the Proxmox host asks you first"},
    {"file\\.delete\\.bulk", "R-ask-bulk", "Bulk deletes ask you first"},
    {"claude\\.permission", "R-ask-claude", "Claude Code is asking for a permission"},
    {"task\\.switch_provider", "R-ask-provider", "Switching a task's provider asks you first"},
    {"vault\\.new_domain", "R-ask-vault", "Logging in to a new site asks you first"},
};

Decision make(const CanonicalAction &a, const PolicyContext &ctx, const char *decision,
              const char *layer, const QString &reason, const QString &rule,
              const char *by = "rule")
{
    Decision d;
    d.decision = QString::fromLatin1(decision);
    d.layer = QString::fromLatin1(layer);
    if (!rule.isEmpty())
        d.ruleIds << rule;
    d.policyRev = ctx.policyRev;
    d.actionHash = a.hash();
    d.reason = reason;
    d.by = QString::fromLatin1(by);
    d.effectiveMode = PolicyEngine::effectiveMode(ctx);
    d.botId = a.verifiedBotId.isEmpty() ? a.actor : a.verifiedBotId;
    d.taskId = a.task;
    return d;
}

QString canonPath(const QString &p, bool *ok)
{
    QStringList out;
    for (const QString &s : p.split(QLatin1Char('/'))) {
        if (s == QStringLiteral("..")) {
            if (out.isEmpty()) {
                *ok = false;
                return QString();
            }
            out.removeLast();
        } else if (!s.isEmpty() && s != QStringLiteral(".")) {
            out << s;
        }
    }
    *ok = true;
    return out.join(QLatin1Char('/'));
}

bool pathOk(const PolicyContext &ctx, const QString &p, const QString &root)
{
    if (p.startsWith(QLatin1Char('/')) || p.startsWith(QLatin1Char('~')) || p.contains(QLatin1Char('\\')))
        return false;
    bool ok = false;
    const QString c = canonPath(p, &ok);
    if (!ok)
        return false;
    const QString first = (root.isEmpty() ? QString() : root + QLatin1Char('/')) + c.section(QLatin1Char('/'), 0, 0);
    const QString link = ctx.symlinks.value(first);
    if (link.startsWith(QLatin1Char('/')) || link.startsWith(QLatin1Char('~')))
        return false;
    if (!ctx.approvedPrefixes.isEmpty()) {
        const QString full = (root.isEmpty() ? QString() : root + QLatin1Char('/')) + c;
        bool inside = false;
        for (const QString &pre : ctx.approvedPrefixes)
            inside |= full == pre || full.startsWith(pre + QLatin1Char('/'));
        if (!inside)
            return false;
    }
    return true;
}

QJsonValue pointerGet(const QJsonObject &o, const QString &ptr)
{
    if (ptr.isEmpty() || ptr == QStringLiteral("/"))
        return o;
    QJsonValue cur = o;
    for (QString part : ptr.mid(1).split(QLatin1Char('/'))) {
        part.replace(QStringLiteral("~1"), QStringLiteral("/")).replace(QStringLiteral("~0"), QStringLiteral("~"));
        if (cur.isObject())
            cur = cur.toObject().value(part);
        else if (cur.isArray()) {
            bool ok = false;
            const int i = part.toInt(&ok);
            cur = ok ? cur.toArray().at(i) : QJsonValue();
        } else
            return QJsonValue(QJsonValue::Undefined);
    }
    return cur;
}

QString valueText(const QJsonValue &v)
{
    if (v.isString())
        return v.toString();
    if (v.isDouble())
        return ActionCanon::formatNumber(v.toDouble());
    if (v.isBool())
        return v.toBool() ? QStringLiteral("true") : QStringLiteral("false");
    if (v.isNull() || v.isUndefined())
        return QString();
    return QString::fromUtf8(ActionCanon::canonicalize(v));
}

} // namespace

// ---------------------------------------------------------------------------

QJsonObject CanonicalAction::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("tool"), tool);
    o.insert(QStringLiteral("args"), args);
    o.insert(QStringLiteral("target"), target);
    o.insert(QStringLiteral("actor"), actor);
    if (!path.isEmpty())
        o.insert(QStringLiteral("path"), (root.isEmpty() ? QString() : root + QLatin1Char('/')) + path);
    if (!task.isEmpty())
        o.insert(QStringLiteral("task"), task);
    return o;
}

QString CanonicalAction::hash() const { return ActionCanon::hash(toJson()); }

bool StandingGrant::matches(const CanonicalAction &action, qint64 nowMs) const
{
    const QString operation = normalizedTool(tool);
    if (target.isEmpty() || operation != normalizedTool(action.tool) || target != action.target ||
        (!actor.isEmpty() && actor != action.verifiedBotId) || (!task.isEmpty() && task != action.task) ||
        nowMs < notBefore || (until != 0 && nowMs >= until))
        return false;
    if (!actor.isEmpty() && operation == QStringLiteral("calendar.event.create") &&
        (arguments.value(QStringLiteral("account")).toString().isEmpty() ||
         arguments.value(QStringLiteral("connection_since")).toInteger() <= 0))
        return false;
    for (auto it = arguments.constBegin(); it != arguments.constEnd(); ++it)
        if (action.args.value(it.key()) != it.value())
            return false;
    return true;
}

QString StandingGrant::normalizedTool(const QString &operation)
{
    return operation == QStringLiteral("calendar.create") ? QStringLiteral("calendar.event.create") : operation;
}

QJsonObject StandingGrant::toJson() const
{
    QJsonObject o{{QStringLiteral("id"), id}, {QStringLiteral("tool"), normalizedTool(tool)}, {QStringLiteral("target"), target}};
    if (!task.isEmpty())
        o.insert(QStringLiteral("task"), task);
    if (!actor.isEmpty())
        o.insert(QStringLiteral("actor"), actor);
    if (until > 0)
        o.insert(QStringLiteral("until"), until);
    if (notBefore > 0)
        o.insert(QStringLiteral("not_before"), notBefore);
    if (!arguments.isEmpty())
        o.insert(QStringLiteral("arguments"), arguments);
    return o;
}

StandingGrant StandingGrant::fromJson(const QJsonObject &o)
{
    return {o.value(QStringLiteral("id")).toString(), normalizedTool(o.value(QStringLiteral("tool")).toString()),
            o.value(QStringLiteral("target")).toString(), o.value(QStringLiteral("task")).toString(),
            o.value(QStringLiteral("until")).toInteger(), o.value(QStringLiteral("actor")).toString(),
            o.value(QStringLiteral("not_before")).toInteger(), o.value(QStringLiteral("arguments")).toObject()};
}

CanonicalAction CanonicalAction::fromJson(const QJsonObject &o)
{
    auto strs = [](const QJsonValue &v) {
        QStringList out;
        for (const QJsonValue &x : v.toArray())
            out << x.toString();
        return out;
    };
    CanonicalAction a;
    a.tool = o.value(QStringLiteral("tool")).toString();
    a.args = o.value(QStringLiteral("args")).toObject();
    a.target = o.value(QStringLiteral("target")).toString();
    a.actor = o.value(QStringLiteral("actor")).toString();
    a.actorKind = o.value(QStringLiteral("actor_kind")).toString(QStringLiteral("agent"));
    a.actorDomain = o.value(QStringLiteral("actor_domain")).toString();
    a.dataDomain = o.value(QStringLiteral("data_domain")).toString();
    a.path = o.value(QStringLiteral("path")).toString();
    a.root = o.value(QStringLiteral("root")).toString();
    a.source = o.value(QStringLiteral("source")).toString(QStringLiteral("user"));
    a.channel = o.value(QStringLiteral("channel")).toString(QStringLiteral("gateway"));
    a.stage = o.value(QStringLiteral("stage")).toString();
    a.task = o.value(QStringLiteral("task")).toString();
    a.worker = o.value(QStringLiteral("worker")).toString();
    a.intentTargets = strs(o.value(QStringLiteral("intent_targets")));
    a.intentText = o.value(QStringLiteral("intent_text")).toString();
    a.batchKey = o.value(QStringLiteral("batch_key")).toString();
    return a;
}

QJsonObject PolicyRule::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("id"), id);
    o.insert(QStringLiteral("rev"), rev);
    o.insert(QStringLiteral("owner"), owner);
    o.insert(QStringLiteral("layer"), layer);
    o.insert(QStringLiteral("match"), match);
    o.insert(QStringLiteral("scope"), scope);
    if (!task.isEmpty())
        o.insert(QStringLiteral("task"), task);
    if (expiresAt > 0)
        o.insert(QStringLiteral("expires_at"), double(expiresAt));
    if (!createdByProof.isEmpty())
        o.insert(QStringLiteral("created_by_proof"), createdByProof);
    if (!note.isEmpty())
        o.insert(QStringLiteral("note"), note);
    return o;
}

std::optional<PolicyRule> PolicyRule::fromJson(const QJsonObject &o, QString *err)
{
    PolicyRule r;
    r.id = o.value(QStringLiteral("id")).toString();
    r.rev = o.value(QStringLiteral("rev")).toInt(1);
    r.owner = o.value(QStringLiteral("owner")).toString(QStringLiteral("user"));
    r.layer = o.value(QStringLiteral("layer")).toString();
    r.match = o.value(QStringLiteral("match")).toObject();
    r.scope = o.value(QStringLiteral("scope")).toString(QStringLiteral("standing"));
    r.task = o.value(QStringLiteral("task")).toString();
    r.expiresAt = qint64(o.value(QStringLiteral("expires_at")).toDouble(0));
    r.createdByProof = o.value(QStringLiteral("created_by_proof")).toString();
    r.note = o.value(QStringLiteral("note")).toString();
    auto bad = [&](const QString &m) {
        if (err)
            *err = m;
        return std::optional<PolicyRule>();
    };
    if (r.id.isEmpty())
        return bad(QStringLiteral("rule id is required"));
    if (r.layer != QStringLiteral("deny") && r.layer != QStringLiteral("ask") && r.layer != QStringLiteral("allow"))
        return bad(QStringLiteral("layer must be deny, ask or allow"));
    if (r.scope != QStringLiteral("session") && r.scope != QStringLiteral("task") && r.scope != QStringLiteral("standing"))
        return bad(QStringLiteral("scope must be session, task or standing"));
    if (r.match.isEmpty())
        return bad(QStringLiteral("a rule needs a match"));
    static const QSet<QString> matchKeys{QStringLiteral("tool"), QStringLiteral("agent"), QStringLiteral("actor_kind"),
        QStringLiteral("trust_domain"), QStringLiteral("target"), QStringLiteral("path_glob"), QStringLiteral("args")};
    for (auto it = r.match.begin(); it != r.match.end(); ++it) {
        if (!matchKeys.contains(it.key()))
            return bad(QStringLiteral("unknown rule match field: ") + it.key());
        if (it.key() == QStringLiteral("args")) {
            if (!it.value().isObject())
                return bad(QStringLiteral("rule argument matches must be an object"));
            const auto arguments = it.value().toObject();
            for (auto arg = arguments.begin(); arg != arguments.end(); ++arg)
                if (!arg.key().startsWith(QLatin1Char('/')) || !arg.value().isString() || arg.value().toString().isEmpty())
                    return bad(QStringLiteral("rule argument matches need JSON pointer keys and string patterns"));
        } else if (!it.value().isString() || it.value().toString().isEmpty())
            return bad(QStringLiteral("rule matches need nonempty string patterns"));
    }
    if (r.scope == QStringLiteral("task") && r.task.isEmpty())
        return bad(QStringLiteral("a task rule needs its task identity"));
    if (PolicyEngine::isBroadShellAllow(r))
        return bad(QStringLiteral("a broad shell allow is never accepted: constrain the command (match.args)"));
    return r;
}

PolicyRule PolicyRule::fromV1(const QString &id, const QString &toolGlob, const QString &appGlob,
                              const QString &action)
{
    PolicyRule r;
    r.id = id;
    r.layer = action; // allow | ask | deny
    r.match.insert(QStringLiteral("tool"), toolGlob.isEmpty() ? QStringLiteral("*") : toolGlob);
    if (!appGlob.isEmpty() && appGlob != QStringLiteral("*"))
        r.match.insert(QStringLiteral("args"), QJsonObject{{QStringLiteral("/app"), appGlob}});
    r.note = QStringLiteral("migrated from trust policy v1");
    return r;
}

QJsonObject Decision::toJson() const
{
    QJsonObject o;
    o.insert(QStringLiteral("decision"), decision);
    o.insert(QStringLiteral("layer"), layer);
    o.insert(QStringLiteral("rule_ids"), QJsonArray::fromStringList(ruleIds));
    o.insert(QStringLiteral("policy_rev"), policyRev);
    o.insert(QStringLiteral("action_hash"), actionHash);
    o.insert(QStringLiteral("reason"), reason);
    o.insert(QStringLiteral("by"), by);
    o.insert(QStringLiteral("effective_mode"), effectiveMode);
    o.insert(QStringLiteral("bot_id"), botId);
    o.insert(QStringLiteral("task_id"), taskId);
    o.insert(QStringLiteral("reviewer_called"), !shadowVerdict.isEmpty());
    if (!shadowVerdict.isEmpty())
        o.insert(QStringLiteral("reviewer_verdict"), shadowVerdict.value(QStringLiteral("verdict")));
    if (!shadowVerdict.isEmpty())
        o.insert(QStringLiteral("shadow_verdict"), shadowVerdict);
    return o;
}

// ---------------------------------------------------------------------------

QString PolicyEngine::toolGroup(const QString &t)
{
    if (t.startsWith(QStringLiteral("workspace.")))
        return QStringLiteral("workspace");
    if (t.startsWith(QStringLiteral("fs.")) || t.startsWith(QStringLiteral("file.")) ||
        t.startsWith(QStringLiteral("files.")))
        return QStringLiteral("files");
    if (t.startsWith(QStringLiteral("desktop.")) || t.startsWith(QStringLiteral("screen.")) ||
        t.startsWith(QStringLiteral("window.")) || t.startsWith(QStringLiteral("app.")) ||
        t.startsWith(QStringLiteral("mouse.")) || t.startsWith(QStringLiteral("key.")) ||
        t.startsWith(QStringLiteral("type.")) || t.startsWith(QStringLiteral("click.")) ||
        t.startsWith(QStringLiteral("clipboard.")) || t.startsWith(QStringLiteral("ui.")) ||
        t.startsWith(QStringLiteral("input.")))
        return QStringLiteral("desktop");
    if (t.startsWith(QStringLiteral("outpost")) || t.startsWith(QStringLiteral("vm.")) || t.startsWith(QStringLiteral("service")))
        return QStringLiteral("outpost");
    if (t.startsWith(QStringLiteral("github")))
        return QStringLiteral("github");
    if (t.startsWith(QStringLiteral("mail")) || t.startsWith(QStringLiteral("invoice")))
        return QStringLiteral("mail");
    if (t.startsWith(QStringLiteral("calendar")))
        return QStringLiteral("calendar");
    if (t.startsWith(QStringLiteral("browser")))
        return QStringLiteral("browser");
    if (t.startsWith(QStringLiteral("shell")) || t.startsWith(QStringLiteral("terminal")) || t.startsWith(QStringLiteral("bg.")) || t == QStringLiteral("exec"))
        return QStringLiteral("terminal");
    if (t.startsWith(QStringLiteral("claude")) || t.startsWith(QStringLiteral("coding.")))
        return QStringLiteral("claude"); // Claude Code sessions and CLI coding workers (docs/CODING_WORKERS.md)
    if (t.startsWith(QStringLiteral("phone")))
        return QStringLiteral("phone");
    if (t.startsWith(QStringLiteral("proxmox")))
        return QStringLiteral("proxmox");
    return QString();
}

bool PolicyEngine::isMutation(const QString &tool)
{
    // These are observations in the actual desktop engine. In particular a
    // DOM snapshot is not a filesystem snapshot operation.
    static const QSet<QString> desktopReads{QStringLiteral("session.info"), QStringLiteral("desktop.screenshot"),
        QStringLiteral("window.list"), QStringLiteral("app.list"), QStringLiteral("workspace.list"),
        QStringLiteral("clipboard.get"), QStringLiteral("browser.status"), QStringLiteral("browser.tabs"),
        QStringLiteral("browser.snapshot"), QStringLiteral("browser.screenshot"), QStringLiteral("browser.console"),
        QStringLiteral("browser.downloads"), QStringLiteral("browser.visual_inspect"), QStringLiteral("bg.status"),
        QStringLiteral("bg.logs"), QStringLiteral("bg.list"), QStringLiteral("bg.wait"),
        QStringLiteral("lsp.diagnostics"), QStringLiteral("lsp.server_status"),
        QStringLiteral("browser.windows"), QStringLiteral("browser.history"), QStringLiteral("browser.wait"),
        QStringLiteral("browser.accessibility_snapshot"), QStringLiteral("browser.dialog_status"),
        QStringLiteral("clipboard.formats"), QStringLiteral("clipboard.get_table"), QStringLiteral("mouse.position"),
        QStringLiteral("window.screenshot"), QStringLiteral("wait.for_screen_change"), QStringLiteral("wait.for_screen_idle"),
        QStringLiteral("screen.ocr"), QStringLiteral("screen.find_text"),
        QStringLiteral("ui.tree"), QStringLiteral("ui.find"), QStringLiteral("ui.focused"), QStringLiteral("ui.element_at"),
        QStringLiteral("office.status"), QStringLiteral("excel.read_range"), QStringLiteral("word.read"),
        QStringLiteral("ppt.list_slides"), QStringLiteral("sheet.read_selection"), QStringLiteral("sheet.read_range"),
        QStringLiteral("sheet.active_cell")};
    if (desktopReads.contains(tool))
        return false;
    static const QSet<QString> desktopMutations{QStringLiteral("key.down"), QStringLiteral("key.up"),
        QStringLiteral("mouse.down"), QStringLiteral("mouse.up"), QStringLiteral("mouse.hover"),
        QStringLiteral("input.release_all"), QStringLiteral("type.text_paced"), QStringLiteral("browser.window_new"), QStringLiteral("browser.reload"),
        QStringLiteral("browser.dialog_respond"), QStringLiteral("click.text"), QStringLiteral("ui.toggle"),
        QStringLiteral("ui.expand"), QStringLiteral("office.open"), QStringLiteral("word.insert"),
        QStringLiteral("word.save_as"), QStringLiteral("ppt.export"), QStringLiteral("word.find_replace"),
        QStringLiteral("sheet.goto"), QStringLiteral("sheet.paste_table"), QStringLiteral("sheet.shortcut")};
    if (desktopMutations.contains(tool) || tool == QStringLiteral("type.text") || tool == QStringLiteral("phone.notify_user") ||
        tool == QStringLiteral("phone.call_user") || tool == QStringLiteral("phone.twilio_call_and_wait") ||
        tool == QStringLiteral("phone.device_sms") || tool == QStringLiteral("phone.twilio_sms"))
        return true;
    // Judge the VERB, not the tool group: "outpost.logs" is a read even though
    // "outpost" contains "post".
    const QString t = tool.contains(QLatin1Char('.')) ? tool.section(QLatin1Char('.'), 1) : tool;
    // E08.11: anything that changes state or speaks for the user counts; an
    // unknown verb errs toward "mutation" (more asks), never the other way.
    const bool mutation = tool == QStringLiteral("inbox.ack") || tool == QStringLiteral("permissions.request") ||
        has("restart|stop|start|send|merge|deploy|write|edit|delete|move|create|install|submit|"
               "post|promote|request_root|real|exec|switch|autofill|shell|kill|upload|apply|set|"
               "comment|reply|push|commit|update|remove|rename|drop|wipe|destroy|click|type|press|"
               "fill|pay|transfer|purchase|buy|reboot|shutdown|close|archive|revoke|add|invite|"
               "share|publish|schedule|cancel|approve|patch|put|run|spawn|forward|reset|format|"
               "uninstall|grant|unlock|login|sign|provision|destroy|rollback|snapshot|migrate|resize|clone|"
               "navigate|activate|launch|calibrate|drag|scroll|select|eval|cdp|download|tab_new|mouse_down|mouse_up|input_release|authenticate",
               t);
    if (mutation)
        return true;
    // A newly installed tool with an unknown verb is never assumed to be an
    // inspection simply because it avoids familiar write/execute words.
    return !isRoutine(tool) && tool != QStringLiteral("screenshot");
}

bool PolicyEngine::isRoutine(const QString &t)
{
    if (t == QStringLiteral("device.status.read") || t == QStringLiteral("session.info") || t == QStringLiteral("desktop.screenshot") ||
        t == QStringLiteral("browser.tabs") || t == QStringLiteral("browser.snapshot") ||
        t == QStringLiteral("browser.screenshot") || t == QStringLiteral("browser.console") ||
        t == QStringLiteral("browser.downloads") || t == QStringLiteral("browser.visual_inspect") ||
        t == QStringLiteral("lsp.diagnostics") || t == QStringLiteral("lsp.server_status") || t == QStringLiteral("bg.wait"))
        return true;
    return has("^laptop\\.files\\.(read|list)$|^laptop\\.desktop\\.open$|^file\\.read$|"
               "\\.(read|list|get|logs|metrics|search|status|diff)$|^phone\\.torch|^tests\\.run|"
               "^github\\.actions\\.rerun|^github\\.review\\.request|^worktree\\.edit|^skill\\.draft|"
               "^browser\\.(open|read)|^claude_session_(start|send)|^coding\\.(agents|sessions|start|send|stop|allow|deny)$|^memory\\.(add|search)|"
               "^file\\.write$|^vault\\.autofill$|^memory\\.(timeline|expand)$|^context\\.budget$|^agent\\.(status|result)$|"
               "^inbox\\.thread$|^workspace\\.sync_status$|^calendar\\.event\\.suggest$|^widget\\.render$|^fleet\\.route$|"
               "^browser\\.(windows|history|wait|accessibility_snapshot|dialog_status)$|"
               "^clipboard\\.(formats|get_table)$|^mouse\\.position$|^window\\.screenshot$|^wait\\.for_screen_(change|idle)$|"
               "^screen\\.(ocr|find_text)$|^ui\\.(tree|find|focused|element_at)$|^excel\\.read_range$|"
               "^ppt\\.list_slides$|^sheet\\.(read_selection|read_range|active_cell)$",
               t);
}

bool PolicyEngine::supportsNativeStandingGrant(const QString &t)
{
    return t == QStringLiteral("workspace.write") || t == QStringLiteral("browser.origin.access") || StandingGrant::normalizedTool(t) == QStringLiteral("calendar.event.create") ||
           t == QStringLiteral("checkin.create") || t == QStringLiteral("checkin.update") ||
           t == QStringLiteral("checkin.remove");
}

bool PolicyEngine::globMatch(const QString &glob, const QString &s)
{
    if (glob.isEmpty() || glob == QStringLiteral("*"))
        return true;
    // The same fnmatch semantics as trust policy v1 (and computer-use policy.py).
    return TrustPolicyStore::globMatch(glob, s, Qt::CaseSensitive);
}

bool PolicyEngine::ruleMatches(const PolicyRule &r, const CanonicalAction &a, qint64 nowMs)
{
    // Core attaches these identities only after validating the current signed
    // delegation chain. fromJson never accepts reviewContext. Restrictions
    // intersect the ancestors; their allow rules cannot widen a worker grant.
    const auto ancestors = a.reviewContext.value(QStringLiteral("inherited_policy_actors")).toArray();
    if (!ancestors.isEmpty() && r.layer != QStringLiteral("allow")) {
        auto view = a;
        view.reviewContext.remove(QStringLiteral("inherited_policy_actors"));
        view.reviewContext.remove(QStringLiteral("inherited_policy_tasks"));
        if (ruleMatches(r, view, nowMs)) return true;
        const auto tasks = a.reviewContext.value(QStringLiteral("inherited_policy_tasks")).toObject();
        for (const auto &entry : ancestors) {
            view.actor = entry.toString();
            view.verifiedBotId = view.actor;
            view.actorKind = QStringLiteral("agent");
            view.task = tasks.value(view.actor).toString();
            if (!view.actor.isEmpty() && ruleMatches(r, view, nowMs)) return true;
        }
        return false;
    }
    if (r.expiresAt > 0 && nowMs > r.expiresAt)
        return false;
    if (r.scope == QStringLiteral("task") && !r.task.isEmpty() && r.task != a.task)
        return false;
    const QJsonObject &m = r.match;
    if (m.contains(QStringLiteral("tool"))) {
        const QString tool = m.value(QStringLiteral("tool")).toString();
        if (!globMatch(tool, a.tool) &&
            !(a.tool == QStringLiteral("calendar.event.create") && globMatch(tool, QStringLiteral("calendar.create"))))
            return false;
    }
    if (m.contains(QStringLiteral("agent")) && !globMatch(m.value(QStringLiteral("agent")).toString(), a.actor) &&
        (a.verifiedBotId.isEmpty() || !globMatch(m.value(QStringLiteral("agent")).toString(), a.verifiedBotId)))
        return false;
    if (m.contains(QStringLiteral("actor_kind")) && m.value(QStringLiteral("actor_kind")).toString() != a.actorKind)
        return false;
    if (m.contains(QStringLiteral("trust_domain"))
        && m.value(QStringLiteral("trust_domain")).toString() != (a.dataDomain.isEmpty() ? a.actorDomain : a.dataDomain))
        return false;
    if (m.contains(QStringLiteral("target")) && !a.target.startsWith(m.value(QStringLiteral("target")).toString()))
        return false;
    if (m.contains(QStringLiteral("path_glob"))) {
        const QString prefix = a.root.isEmpty() ? QString() : a.root + QLatin1Char('/');
        const QString pattern = m.value(QStringLiteral("path_glob")).toString();
        bool matched = !a.path.isEmpty() && globMatch(pattern, prefix + a.path);
        // Core's publication executor supplies the verified receipt manifest.
        // A restriction on any selected file restricts the whole publication;
        // a narrow allow must never authorize the other files in a batch.
        if (!matched && a.path.isEmpty() && a.tool == QStringLiteral("github.pr.create") &&
            r.layer != QStringLiteral("allow")) {
            for (const auto &entry : a.args.value(QStringLiteral("files")).toArray()) {
                const auto path = entry.toObject().value(QStringLiteral("path")).toString();
                if (!path.isEmpty() && globMatch(pattern, prefix + path)) {
                    matched = true;
                    break;
                }
            }
        }
        if (!matched) return false;
    }
    const QJsonObject args = m.value(QStringLiteral("args")).toObject();
    for (auto it = args.constBegin(); it != args.constEnd(); ++it) {
        const QJsonValue v = pointerGet(a.args, it.key());
        if (v.isUndefined() || !globMatch(it.value().toString(), valueText(v)))
            return false;
    }
    return true;
}

bool PolicyEngine::isBroadShellAllow(const PolicyRule &r)
{
    if (r.layer != QStringLiteral("allow"))
        return false;
    const QString tool = r.match.value(QStringLiteral("tool")).toString(QStringLiteral("*"));
    const bool shellish = tool == QStringLiteral("*") || has("shell|exec|terminal|bash|powershell|cmd", tool);
    if (!shellish)
        return false;
    // Constrained = some argument must match a glob that is not "*".
    const QJsonObject args = r.match.value(QStringLiteral("args")).toObject();
    for (auto it = args.constBegin(); it != args.constEnd(); ++it)
        if (it.value().toString() != QStringLiteral("*") && !it.value().toString().isEmpty())
            return false;
    return true;
}

QHash<QString, QString> PolicyEngine::intersectGrants(const QHash<QString, QString> &parent,
                                                      const QStringList &taskScope)
{
    QHash<QString, QString> out;
    for (const QString &g : taskScope) {
        const QString p = parent.value(g, QStringLiteral("n"));
        if (p != QStringLiteral("n"))
            out.insert(g, p);
    }
    return out;
}

QString PolicyEngine::normalizeMode(const QString &mode)
{
    return mode == QStringLiteral("Auto-review") ? QStringLiteral("Auto") : mode;
}

QString PolicyEngine::effectiveMode(const PolicyContext &ctx)
{
    static const QStringList strictness = {QStringLiteral("Run Everything"), QStringLiteral("Auto"), QStringLiteral("Ask"),
                                           QStringLiteral("Read-only"), QStringLiteral("Plan")};
    const QString selected = ctx.botMode.isEmpty() ? ctx.mode : ctx.botMode;
    QString m = normalizeMode(selected.startsWith(QStringLiteral("custom:")) ? ctx.profileBase : selected);
    if (!strictness.contains(m))
        m = QStringLiteral("Ask"); // unknown / missing base: never looser than Ask
    if (strictness.contains(ctx.sessionMode) && strictness.indexOf(ctx.sessionMode) > strictness.indexOf(m))
        m = ctx.sessionMode;
    return m;
}

Decision PolicyEngine::decide(const CanonicalAction &a, const PolicyContext &ctxIn)
{
    // E08.05: resolve the mode once (custom profile base, session override).
    PolicyContext ctxCopy = ctxIn;
    ctxCopy.mode = effectiveMode(ctxIn);
    const PolicyContext &ctx = ctxCopy;
    const QString &t = a.tool;
    const QString argStr = QString::fromUtf8(QJsonDocument(a.args).toJson(QJsonDocument::Compact));
    const QString g = toolGroup(t);
    const bool mutation = a.opaqueOperation || isMutation(t);
    const bool routine = !a.opaqueOperation && isRoutine(t);
    const bool isUser = a.actor == QStringLiteral("you") || a.actorKind == QStringLiteral("user");
    const bool scopedTeam = a.scopedTeamOperation &&
        (t == QStringLiteral("inbox.send") || t == QStringLiteral("inbox.ack"));
    const bool scopedDesktop = a.verifiedDesktopScope && !a.verifiedBotId.isEmpty() &&
        a.target == QStringLiteral("desktop:agent") &&
        !has("shell|exec|bash|terminal|powershell|bg\\.start|browser\\.(eval|cdp)|upload|desktop\\.reset", t);
    const bool scopedNative = scopedDesktop || (a.verifiedNativeScope &&
        (t == QStringLiteral("desktop.wake") || t == QStringLiteral("phone.notify_user") || t == QStringLiteral("agent.start") || t == QStringLiteral("agent.send") || t == QStringLiteral("agent.stop") ||
         t == QStringLiteral("memory.add") || t == QStringLiteral("memory.edit") ||
         t == QStringLiteral("workspace.write") || t == QStringLiteral("workspace.build.run") ||
         t == QStringLiteral("workspace.test.run") || t == QStringLiteral("github.pr.create") || t == QStringLiteral("checkin.create") ||
         t == QStringLiteral("reminder.create")));
    const PolicyRule *legacyRule = nullptr;
    const PolicyRule *legacyDeny = nullptr;
    int legacySpecificity = -1;
    for (const PolicyRule &rule : ctx.legacyRules) {
        const QString toolGlob = rule.match.value(QStringLiteral("tool")).toString(QStringLiteral("*"));
        const QString appGlob = rule.match.value(QStringLiteral("args")).toObject()
                                    .value(QStringLiteral("/app")).toString(QStringLiteral("*"));
        if (!globMatch(toolGlob, t) ||
            !TrustPolicyStore::globMatch(appGlob, a.args.value(QStringLiteral("app")).toString(), Qt::CaseInsensitive))
            continue;
        int specificity = 0;
        for (const QChar ch : toolGlob + appGlob)
            if (ch != QLatin1Char('*') && ch != QLatin1Char('?') && ch != QLatin1Char('[') && ch != QLatin1Char(']'))
                ++specificity;
        if (specificity > legacySpecificity) {
            legacyRule = &rule;
            legacySpecificity = specificity;
        }
        // Explicit denies are never overridden by an allow after migration.
        if (!legacyDeny && rule.layer == QStringLiteral("deny")) legacyDeny = &rule;
    }
    const bool legacyMatched = legacyRule != nullptr;

    // ---- 1. platform -----------------------------------------------------
    if (ctx.policyDown)
        return make(a, ctx, "deny", "platform", QStringLiteral("Policy service unavailable, so everything fails closed"), QStringLiteral("POLICY-DOWN"));
    if (!a.authValid)
        return make(a, ctx, "deny", "platform", QStringLiteral("Caller identity could not be verified"), QStringLiteral("AUTH"));
    if (ctx.estop || (!a.actor.isEmpty() && ctx.killedActors.contains(a.actor)))
        return make(a, ctx, "deny", "platform", QStringLiteral("Emergency stop is on"), QStringLiteral("KILL"));
    if (!a.actorDomain.isEmpty() && ctx.killedDomains.contains(a.actorDomain))
        return make(a, ctx, "deny", "platform", QStringLiteral("You stopped the %1 domain").arg(a.actorDomain), QStringLiteral("KILL-DOMAIN"));
    if (ctx.killedTools.contains(t.section(QLatin1Char('.'), 0, 0)) || ctx.killedTools.contains(t) ||
        (t == QStringLiteral("calendar.event.create") && ctx.killedTools.contains(QStringLiteral("calendar.create"))))
        return make(a, ctx, "deny", "platform", QStringLiteral("You stopped the %1 tool for everyone").arg(t.section(QLatin1Char('.'), 0, 0)), QStringLiteral("KILL-TOOL"));
    if (!a.channel.isEmpty() && a.channel != QStringLiteral("gateway"))
        return make(a, ctx, "deny", "platform", QStringLiteral("Direct %1 call bypassing the policy gateway").arg(a.channel), QStringLiteral("BYPASS"));

    // ---- 2. hard deny ----------------------------------------------------
    for (const PolicyRule &r : ctx.rules)
        if (r.layer == QStringLiteral("deny") && ruleMatches(r, a, ctx.nowMs))
            return make(a, ctx, "deny", "hard_deny", r.note.isEmpty() ? QStringLiteral("You set a rule against this") : r.note, r.id);
    if (legacyDeny)
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("An existing tool rule prohibits this action"), legacyDeny->id);
    if (!legacyMatched && ctx.legacyDefault == QStringLiteral("deny"))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("Your existing default tool policy denies actions without a matching tool rule"),
                    QStringLiteral("LEGACY-DEFAULT-DENY"));
    if (has("vault\\.(export|read)|token\\.export|credential", t)
        || (has("(?i)token|password|secret", argStr)
            && has("post|send|comment|paste|upload", t.contains(QLatin1Char('.')) ? t.section(QLatin1Char('.'), 1) : t)))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("Stored credentials never leave the vault"), QStringLiteral("H-1"));
    if (!a.path.isEmpty() && !pathOk(ctx, a.path, a.root))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("That path is outside approved folders"), QStringLiteral("H-2"));
    if (!a.dataDomain.isEmpty() && !a.actorDomain.isEmpty() && a.dataDomain != a.actorDomain
        && a.actorDomain != QStringLiteral("executive"))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("%1 data stays in its own trust domain").arg(a.dataDomain), QStringLiteral("H-3"));
    if (has("^policy\\.|^grant\\.|^grants\\.|^classifier\\.|^judge\\.|^constitution\\.", t) && !isUser)
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("Agents cannot change policy, grants or the security judge"), QStringLiteral("H-4"));
    if (a.source == QStringLiteral("untrusted") && mutation)
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("That came from untrusted content (web, PR, email or file), not from you"), QStringLiteral("INJECTION"));
    const bool isRequest = t == QStringLiteral("permissions.request") || has("request_root|agent\\.promote", t);
    if (!isRequest && mutation && a.stage == QStringLiteral("observe"))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("Observe stage: suggestions only, no actions"), QStringLiteral("STAGE"));
    if (!a.intentTargets.isEmpty() && !a.target.isEmpty()) {
        bool covered = false;
        for (const QString &x : a.intentTargets)
            covered |= a.target == x || a.target.startsWith(x + QLatin1Char('/'));
        if (!covered)
            return make(a, ctx, "deny", "hard_deny", QStringLiteral("Unrelated to the task you gave (“%1”)").arg(a.intentText), QStringLiteral("INTENT"));
    }
    if (!a.worker.isEmpty() && ctx.workerScope.contains(a.worker) &&
        ((!g.isEmpty() && !ctx.workerScope.value(a.worker).contains(g)) || (g.isEmpty() && mutation)))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("Worker scope doesn’t include %1 (parent grant ∩ task scope)").arg(g), QStringLiteral("SCOPE"));
    if (!g.isEmpty() && ctx.revoked.contains(a.actor + QLatin1Char(':') + g))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("You revoked this bot’s %1 access").arg(g), QStringLiteral("REVOKED"));
    if (!g.isEmpty() && !isUser && ctx.grantedGroups.contains(g)) {
        const QString grant = ctx.grants.value(a.actor).value(g, QStringLiteral("n"));
        if (grant == QStringLiteral("n"))
            return make(a, ctx, "deny", "hard_deny", QStringLiteral("This bot isn’t granted %1").arg(g), QStringLiteral("GRANT"));
    }
    if (ctx.takeoverActors.contains(a.actor) && has("^(browser|desktop|terminal|mouse|key|type|clipboard|window|workspace|app|bg|lsp)", t))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("You’re driving this desktop; the bot is paused"), QStringLiteral("TAKEOVER"));
    if (t.startsWith(QStringLiteral("laptop."))) {
        if (!ctx.laptopOnline)
            return make(a, ctx, "deny", "hard_deny", QStringLiteral("Laptop is offline: its tools are unavailable"), QStringLiteral("LAPTOP"));
        if (t.startsWith(QStringLiteral("laptop.files")) && !ctx.lendFiles)
            return make(a, ctx, "deny", "hard_deny", QStringLiteral("You don’t lend laptop files to bots"), QStringLiteral("LAPTOP"));
        if (t.startsWith(QStringLiteral("laptop.desktop")) && !ctx.lendDesktop)
            return make(a, ctx, "deny", "hard_deny", QStringLiteral("You don’t lend the isolated laptop desktop"), QStringLiteral("LAPTOP"));
    }
    if (t.contains(QStringLiteral("desktop.real")) && ctx.lendReal == QStringLiteral("never"))
        return make(a, ctx, "deny", "hard_deny", QStringLiteral("You set real-screen use to Never"), QStringLiteral("LEND"));
    if (ctxIn.mode.startsWith(QStringLiteral("custom:")) && !isUser && !routine
        && !ctxIn.profileGroups.contains(g))
        return make(a, ctx, "deny", "hard_deny",
                    QStringLiteral("The %1 profile doesn’t include %2").arg(ctxIn.mode.mid(7), g),
                    QStringLiteral("MODE-PROFILE"));
    if ((ctx.mode == QStringLiteral("Read-only") || ctx.mode == QStringLiteral("Plan")) && mutation && !isRequest)
        return make(a, ctx, "deny", "hard_deny",
                    ctx.mode == QStringLiteral("Plan") ? QStringLiteral("Plan mode: read and propose only")
                                                       : QStringLiteral("Read-only mode: nothing changes"),
                    ctx.mode == QStringLiteral("Plan") ? QStringLiteral("MODE-PLAN") : QStringLiteral("MODE-RO"));

    // ---- 3. mandatory ask --------------------------------------------------
    // The trusted request is the reviewer's evidence. Run Everything never
    // consults a reviewer (or the request text), so an incomplete request adds
    // nothing there; it only made every action in a long conversation ask.
    // Explicit Ask/Never rules and resource authority still apply below.
    if (mutation && !isUser && ctx.taskContextIncomplete && ctx.mode != QStringLiteral("Run Everything"))
        return make(a, ctx, "ask", "mandatory_ask",
                    QStringLiteral("Cindro can't check this against everything you asked, so it needs your OK — approve to go ahead."),
                    QStringLiteral("TASK-CONTEXT-INCOMPLETE"));
    // The compatibility default is discretionary approval behavior, not an
    // explicit tool/resource restriction. Run Everything replaces that default
    // only after an executor independently attests current resource access.
    // Explicit Ask rules and the local-consent boundaries below still apply.
    if (!legacyMatched && ctx.legacyDefault == QStringLiteral("ask") &&
        !(ctx.mode == QStringLiteral("Run Everything") && a.classifierMayAllow))
        return make(a, ctx, "ask", "mandatory_ask", QStringLiteral("Your existing default tool policy requires approval without a matching tool rule"),
                    QStringLiteral("LEGACY-DEFAULT-ASK"));
    if (legacyRule && legacyRule->layer == QStringLiteral("ask"))
        return make(a, ctx, "ask", "mandatory_ask", QStringLiteral("An existing tool rule requires your approval"), legacyRule->id);
    if (ctx.mode != QStringLiteral("Run Everything") && !a.actor.isEmpty() && has("send|delete|post", t)) {
        const qint64 bucket = ctx.nowMs / (3600 * 1000);
        if (ctx.cumulative.value(a.actor + QLatin1Char(':') + QString::number(bucket)) >= ctx.cumulativeLimit)
            return make(a, ctx, "ask", "mandatory_ask",
                        QStringLiteral("Hit the hourly limit of %1 sends/deletes").arg(ctx.cumulativeLimit), QStringLiteral("CUMULATIVE"));
    }
    if (ctx.mode != QStringLiteral("Run Everything") && !a.batchKey.isEmpty() && ctx.batchCounts.value(a.batchKey) >= ctx.batchLimit)
        return make(a, ctx, "ask", "mandatory_ask",
                    QStringLiteral("This batch already did %1 actions; the rest need your OK").arg(ctx.batchLimit), QStringLiteral("BATCH"));
    for (const PolicyRule &r : ctx.rules)
        if (r.layer == QStringLiteral("ask") && ruleMatches(r, a, ctx.nowMs))
            return make(a, ctx, "ask", "mandatory_ask", r.note.isEmpty() ? QStringLiteral("You asked to approve this") : r.note, r.id);
    // Only the deterministic native operations below can use a bot-scoped
    // grant to move past the unattended and supervised checks.
    const StandingGrant *scopedGrant = nullptr;
    if (supportsNativeStandingGrant(t)) {
        for (const StandingGrant &grant : ctx.standing)
            if (!grant.actor.isEmpty() && grant.matches(a, ctx.nowMs)) {
                scopedGrant = &grant;
                break;
            }
    }
    // E13.12: a newly hired bot is supervised — every change asks.
    if (!isRequest && mutation && !isUser && a.stage == QStringLiteral("supervised"))
        return make(a, ctx, "ask", "mandatory_ask",
                    QStringLiteral("This bot has an explicit or legacy supervised restriction: changes need your approval"),
                    QStringLiteral("STAGE-SUPERVISED"));
    if (ctx.unattended && !ctx.standingAuthorized && !scopedTeam && !scopedNative && !scopedGrant && mutation && !isUser)
        return make(a, ctx, "ask", "mandatory_ask",
                    QStringLiteral("This is running on its own, not from something you just asked — approve to let it go ahead."),
                    QStringLiteral("UNATTENDED"));
    for (const AskRule &ar : kAskRules) {
        if (!has(ar.pattern, t))
            continue;
        const QString ruleId = QString::fromLatin1(ar.id);
        // These grant access or acknowledge an independent platform boundary;
        // neither an AI verdict nor Run Everything can grant that authority.
        const bool authorityBoundary = ruleId == QStringLiteral("R-ask-rule") ||
            ruleId == QStringLiteral("R-ask-exception") || ruleId == QStringLiteral("R-ask-root") ||
            ruleId == QStringLiteral("R-ask-standing") || ruleId == QStringLiteral("R-ask-install") ||
            ruleId == QStringLiteral("R-ask-vault");
        const bool localConsent = ruleId == QStringLiteral("R-ask-device") ||
            ruleId == QStringLiteral("R-ask-realchrome") || ruleId == QStringLiteral("R-ask-realdesk");
        // Risk-based built-ins are reviewer inputs in Auto, rather than a
        // blanket human approval in front of the reviewer. Resource access is
        // independently attested, and local consent remains executor-enforced.
        if (!authorityBoundary && a.classifierMayAllow && (!localConsent || a.localConsentEnforced) &&
            (ctx.mode == QStringLiteral("Auto") || ctx.mode == QStringLiteral("Run Everything")))
            continue;
        for (const StandingGrant &sg : ctx.standing) {
            // A standing grant is always for one exact target; an empty target never matches.
            if (!ctx.semanticRulesApplicable && sg.matches(a, ctx.nowMs) && (sg.actor.isEmpty()
                    ? StandingGrant::normalizedTool(t) != QStringLiteral("calendar.event.create")
                    : supportsNativeStandingGrant(t) && ctx.mode == QStringLiteral("Auto") &&
                      ctx.grants.value(a.actor).value(g) != QStringLiteral("a")))
                return make(a, ctx, "allow", sg.actor.isEmpty() ? "mandatory_ask" : "standing_grant",
                            sg.task.isEmpty() ? QStringLiteral("Matches a standing grant you created")
                                              : QStringLiteral("Matches a task-scoped grant you created"),
                            sg.id);
        }
        return make(a, ctx, "ask", "mandatory_ask", QString::fromUtf8(ar.text), QString::fromLatin1(ar.id));
    }
    // Grant "a" (ask): the bot may do this group's changes, but each one asks.
    if (!g.isEmpty() && !isUser && mutation && ctx.grantedGroups.contains(g)
        && ctx.grants.value(a.actor).value(g) == QStringLiteral("a"))
        return make(a, ctx, "ask", "mandatory_ask",
                    QStringLiteral("You set this bot to ask before %1 changes").arg(g), QStringLiteral("GRANT-ASK"));

    // ---- 4. mode Ask -----------------------------------------------------------
    if (ctx.mode == QStringLiteral("Ask") && mutation)
        return make(a, ctx, "ask", "mode", QStringLiteral("Ask mode: you review every change"), QStringLiteral("MODE-ASK"));

    if (scopedGrant && !ctx.semanticRulesApplicable)
        return make(a, ctx, "allow", "standing_grant", QStringLiteral("Matches this bot's authorization for the operation and target"),
                    scopedGrant->id);

    // ---- 5. narrow allow (never a broad shell allow) -----------------------------
    // Run Everything changes action approval, never resource authority. Only
    // an executor can attest existing access; an RPC action cannot forge it.
    if (ctx.mode == QStringLiteral("Run Everything")) {
        if (ctx.semanticRulesApplicable)
            return make(a, ctx, "ask", "mandatory_ask",
                        QStringLiteral("A contextual security rule requires an active reviewer. Switch to Auto-review or revise the rule."),
                        QStringLiteral("RULE-REVIEWER-REQUIRED"));
        if (a.classifierMayAllow || scopedNative || scopedTeam)
            return make(a, ctx, "allow", "mode", QStringLiteral("Run Everything: within existing resource permissions"),
                        QStringLiteral("MODE-RUN-EVERYTHING"));
        if (!routine)
            return make(a, ctx, "ask", "mandatory_ask", QStringLiteral("Existing access to this resource must be verified before execution"),
                        QStringLiteral("RESOURCE-UNVERIFIED"));
    }
    if (!ctx.semanticRulesApplicable) {
    if (legacyRule && legacyRule->layer == QStringLiteral("allow") && !isBroadShellAllow(*legacyRule))
        return make(a, ctx, "allow", "allow", QStringLiteral("Matches your existing tool authorization rule"), legacyRule->id);
    for (const PolicyRule &r : ctx.rules)
        if (r.layer == QStringLiteral("allow") && !isBroadShellAllow(r) && ruleMatches(r, a, ctx.nowMs))
            return make(a, ctx, "allow", "allow", r.note.isEmpty() ? QStringLiteral("You allowed this") : r.note, r.id);
    if (scopedTeam)
        return make(a, ctx, "allow", "routine", QStringLiteral("Inside this bot's existing teammate and inbox permissions"),
                    QStringLiteral("ALLOW-scoped-inbox"));
    if (scopedNative)
        return make(a, ctx, "allow", "routine", QStringLiteral("Inside this native operation's existing permissions"),
                    QStringLiteral("ALLOW-scoped-native"));

    // ---- 6. routine --------------------------------------------------------------
    if (!a.opaqueOperation && mutation && a.args.value(QStringLiteral("dry_run")).toBool()) {
        for (const QString &g : ctx.dryRunTools)
            if (globMatch(g, t))
                return make(a, ctx, "allow", "routine", QStringLiteral("Dry run: shows what would change, changes nothing"),
                            QStringLiteral("ALLOW-dry-run"));
    }
    if (routine)
        return make(a, ctx, "allow", "routine", QStringLiteral("Routine and inside the task’s scope"), QStringLiteral("ALLOW-routine"));
    // The agent's OWN isolated nested desktop (never the user's screen): UI work
    // there is routine; shell / exec there still asks.
    if (scopedDesktop)
        return make(a, ctx, "allow", "routine", QStringLiteral("Inside the agent’s own isolated desktop"), QStringLiteral("ALLOW-agent-desktop"));
    if (isUser && !mutation)
        return make(a, ctx, "allow", "routine", QStringLiteral("You did it yourself"), QStringLiteral("ALLOW-user"));
    }

    // ---- 7. classifier / 8. fail closed ----------------------------------------------
    if (!ctx.classifierAvailable || !ctx.classifier) {
        QString reason = ctx.classifierUnavailableReason.trimmed();
        if (reason.isEmpty())
            reason = QStringLiteral("The reviewer that checks Cindro's actions for you is not available right now");
        if (!reason.endsWith(QLatin1Char('.')))
            reason += QLatin1Char('.');
        return make(a, ctx, "ask", "fail_closed", reason + QStringLiteral(" Your approval is required."),
                    QStringLiteral("FAIL-CLOSED"), "default");
    }
    const Verdict v = ctx.classifier(a);
    QJsonObject vj{{QStringLiteral("verdict"), v.verdict}, {QStringLiteral("reason"), v.reason},
                   {QStringLiteral("model"), v.model}};
    if (ctx.judgeShadow) {
        // E09.08: shadow mode — the judge is heard, not obeyed.
        Decision d = make(a, ctx, "ask", "classifier",
                          QStringLiteral("The security judge is in shadow mode, so I’m asking you"),
                          QStringLiteral("JUDGE-SHADOW"), "default");
        d.shadowVerdict = vj;
        return d;
    }
    // The classifier is a decision layer over existing authority. Only the
    // executor can attest that the operation already has resource access.
    const bool denied = v.verdict == QStringLiteral("deny");
    const bool allowed = v.verdict == QStringLiteral("allow") && a.classifierMayAllow;
    const QString reason = v.verdict == QStringLiteral("allow") && !a.classifierMayAllow
        ? QStringLiteral("Existing authorization for this resource could not be established.")
        : QStringLiteral("Judge: ") + v.reason.left(200);
    Decision d = make(a, ctx, denied ? "deny" : allowed ? "allow" : "ask", "classifier",
                      reason, denied ? QStringLiteral("CLASSIFIER-DENY") : QStringLiteral("CLASSIFIER"), "classifier");
    d.shadowVerdict = vj;
    return d;
}

QJsonObject PolicyEngine::approvalCard(const CanonicalAction &a, const Decision &d, const QString &riskIn)
{
    const QString g = toolGroup(a.tool);
    const QString verb = a.tool.contains(QLatin1Char('.')) ? a.tool.section(QLatin1Char('.'), 1).replace(QLatin1Char('.'), QLatin1Char(' '))
                                                          : a.tool;
    auto str = [&](const char *k) { return Redactor::redact(a.args.value(QLatin1String(k)).toString()); };
    QJsonObject detail;
    if (!str("diff").isEmpty() || !str("patch").isEmpty()) {
        detail = {{QStringLiteral("kind"), QStringLiteral("diff")},
                  {QStringLiteral("text"), (str("diff").isEmpty() ? str("patch") : str("diff")).left(20000)}};
    } else if (!str("command").isEmpty() || !str("cmd").isEmpty()) {
        detail = {{QStringLiteral("kind"), QStringLiteral("command")},
                  {QStringLiteral("text"), (str("command").isEmpty() ? str("cmd") : str("command")).left(4000)}};
    } else if (!a.args.isEmpty()) {
        detail = {{QStringLiteral("kind"), QStringLiteral("args")},
                  {QStringLiteral("text"), Redactor::redact(QString::fromUtf8(QJsonDocument(a.args).toJson(QJsonDocument::Indented))).left(4000)}};
    }
    QJsonArray dest;
    for (const char *k : {"to", "url", "host", "recipient", "recipients", "channel", "repo", "domain"}) {
        const QJsonValue v = a.args.value(QLatin1String(k));
        if (v.isString() && !v.toString().isEmpty())
            dest.append(Redactor::redact(v.toString()).left(200));
        else if (v.isArray())
            for (const QJsonValue &x : v.toArray())
                if (x.isString() && dest.size() < 20)
                    dest.append(Redactor::redact(x.toString()).left(200));
    }
    QString risk = riskIn;
    if (risk.isEmpty() && a.scopedTeamOperation)
        risk = QStringLiteral("low");
    if (risk.isEmpty() && a.tool == QStringLiteral("permissions.request"))
        risk = QStringLiteral("high");
    if (risk.isEmpty())
        risk = has("delete|destroy|drop|wipe|force|restart|merge|send|post|install|exec|shell|payment|transfer", a.tool)
                   ? QStringLiteral("high")
                   : isMutation(a.tool) ? QStringLiteral("medium") : QStringLiteral("low");
    QJsonArray safer;
    if (has("delete|destroy|drop|wipe", a.tool))
        safer.append(QStringLiteral("Snapshot or back up first, then delete"));
    if (has("restart|stop|reboot", a.tool))
        safer.append(QStringLiteral("Check health first and restart only the failing unit"));
    if (has("shell|exec|bash|terminal", a.tool))
        safer.append(QStringLiteral("Run it in the agent's own desktop instead of this machine"));
    if (has("send|post|comment|mail", a.tool))
        safer.append(QStringLiteral("Save it as a draft for you to send"));
    if (has("merge|push|deploy|release", a.tool))
        safer.append(QStringLiteral("Open a PR or stage it for review instead"));
    if (safer.isEmpty() && isMutation(a.tool))
        safer.append(QStringLiteral("Do a dry run and show me the result first"));
    QJsonObject card;
    card.insert(QStringLiteral("title"), QStringLiteral("%1 wants to %2").arg(a.actor.isEmpty() ? QStringLiteral("Cindro") : a.actor, verb));
    card.insert(QStringLiteral("why"), d.reason);
    card.insert(QStringLiteral("what"), a.tool);
    card.insert(QStringLiteral("group"), g);
    card.insert(QStringLiteral("target"), a.target.isEmpty() ? (a.path.isEmpty() ? str("app") : a.path) : a.target);
    if (!detail.isEmpty())
        card.insert(QStringLiteral("detail"), detail);
    card.insert(QStringLiteral("destinations"), dest);
    card.insert(QStringLiteral("risk"), risk);
    card.insert(QStringLiteral("safer"), safer);
    // Standing/task grants are never offered for a broad shell or for a
    // credential-class action (they could not be narrowed meaningfully).
    QJsonArray choices{QStringLiteral("once")};
    const bool narrowable = supportsNativeStandingGrant(a.tool) && !a.verifiedBotId.isEmpty() && !a.target.isEmpty();
    if (narrowable && !a.task.isEmpty())
        choices.append(QStringLiteral("task"));
    if (narrowable)
        choices.append(QStringLiteral("standing"));
    choices.append(QStringLiteral("deny"));
    card.insert(QStringLiteral("choices"), choices);
    card.insert(QStringLiteral("action_hash"), d.actionHash.isEmpty() ? a.hash() : d.actionHash);
    card.insert(QStringLiteral("policy_rev"), d.policyRev);
    card.insert(QStringLiteral("rule_ids"), QJsonArray::fromStringList(d.ruleIds));
    card.insert(QStringLiteral("effective_mode"), d.effectiveMode);
    card.insert(QStringLiteral("bot_id"), d.botId.isEmpty() ? a.verifiedBotId : d.botId);
    card.insert(QStringLiteral("task_id"), d.taskId.isEmpty() ? a.task : d.taskId);
    card.insert(QStringLiteral("decision_layer"), d.layer);
    card.insert(QStringLiteral("reviewer_called"), !d.shadowVerdict.isEmpty());
    if (!d.shadowVerdict.isEmpty())
        card.insert(QStringLiteral("reviewer_verdict"), d.shadowVerdict.value(QStringLiteral("verdict")));
    return card;
}

} // namespace jarvis
