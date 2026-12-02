#include "jarvis/ToolLabeler.h"

#include <QFileInfo>
#include <QHash>
#include <QUrl>
#include <utility>

namespace jarvis {

namespace {

QString bare(QString t)
{
    // mcp__computer-use__mouse_click -> mouse_click ; cindro.browser_navigate -> browser_navigate
    if (t.startsWith(QStringLiteral("mcp__"))) {
        const int i = t.indexOf(QStringLiteral("__"), 5);
        if (i > 0)
            t = t.mid(i + 2);
    }
    else if (const int j = t.indexOf(QStringLiteral("__")); j > 0)
        t = t.mid(j + 2); // codex app-server: computer_use__mouse_click
    if (t.contains(QLatin1Char('.')) && !t.contains(QLatin1Char(' ')))
        t = t.section(QLatin1Char('.'), -1);
    return t;
}

const QHash<QString, QString> &exact()
{
    static const QHash<QString, QString> m = {
        // Claude Code natives
        {QStringLiteral("Bash"), QStringLiteral("Running a command")},
        {QStringLiteral("Read"), QStringLiteral("Reading a file")},
        {QStringLiteral("Write"), QStringLiteral("Writing a file")},
        {QStringLiteral("Edit"), QStringLiteral("Editing a file")},
        {QStringLiteral("MultiEdit"), QStringLiteral("Editing a file")},
        {QStringLiteral("NotebookEdit"), QStringLiteral("Editing a notebook")},
        {QStringLiteral("Glob"), QStringLiteral("Finding files")},
        {QStringLiteral("Grep"), QStringLiteral("Searching the code")},
        {QStringLiteral("LS"), QStringLiteral("Listing a folder")},
        {QStringLiteral("WebFetch"), QStringLiteral("Reading a web page")},
        {QStringLiteral("WebSearch"), QStringLiteral("Searching the web")},
        {QStringLiteral("Task"), QStringLiteral("Handing work to a helper")},
        {QStringLiteral("Agent"), QStringLiteral("Handing work to a helper")},
        {QStringLiteral("TodoWrite"), QStringLiteral("Updating the to-do list")},
        // Codex natives
        {QStringLiteral("shell"), QStringLiteral("Running a command")},
        {QStringLiteral("exec_command"), QStringLiteral("Running a command")},
        {QStringLiteral("apply_patch"), QStringLiteral("Editing files")},
        {QStringLiteral("web_search"), QStringLiteral("Searching the web")},
        {QStringLiteral("update_plan"), QStringLiteral("Updating the plan")},
        {QStringLiteral("view_image"), QStringLiteral("Looking at an image")},
        // engine: one-offs
        {QStringLiteral("ask_user"), QStringLiteral("Asking you a question")},
        {QStringLiteral("ask_on_call_and_wait"), QStringLiteral("Asking you on the call")},
        {QStringLiteral("call_user"), QStringLiteral("Calling you")},
        {QStringLiteral("call_user_and_wait"), QStringLiteral("Calling you")},
        {QStringLiteral("end_call"), QStringLiteral("Ending the call")},
        {QStringLiteral("send_call_message"), QStringLiteral("Speaking on the call")},
        {QStringLiteral("get_call_summary"), QStringLiteral("Reading the call summary")},
        {QStringLiteral("get_call_transcript"), QStringLiteral("Reading the call transcript")},
        {QStringLiteral("list_active_calls"), QStringLiteral("Checking active calls")},
        {QStringLiteral("app_launch"), QStringLiteral("Opening an app")},
        {QStringLiteral("app_list"), QStringLiteral("Listing apps")},
        {QStringLiteral("call_extension"), QStringLiteral("Using the Chrome extension")},
        {QStringLiteral("list_extensions"), QStringLiteral("Checking browser extensions")},
        {QStringLiteral("clipboard_get"), QStringLiteral("Reading the clipboard")},
        {QStringLiteral("clipboard_set"), QStringLiteral("Copying to the clipboard")},
        {QStringLiteral("device_sms"), QStringLiteral("Sending a text from your phone")},
        {QStringLiteral("phone_tool"), QStringLiteral("Using your phone")},
        {QStringLiteral("request_approval_by_phone"), QStringLiteral("Asking for your approval")},
        {QStringLiteral("enter_plan_mode"), QStringLiteral("Switching to planning")},
        {QStringLiteral("exit_plan_mode"), QStringLiteral("Leaving planning")},
        {QStringLiteral("present_plan"), QStringLiteral("Showing you the plan")},
        {QStringLiteral("forget"), QStringLiteral("Forgetting something")},
        {QStringLiteral("recall"), QStringLiteral("Remembering")},
        {QStringLiteral("remember"), QStringLiteral("Saving a memory")},
        {QStringLiteral("store_memory"), QStringLiteral("Saving a memory")},
        {QStringLiteral("edit_memory"), QStringLiteral("Updating a memory")},
        {QStringLiteral("search_memory"), QStringLiteral("Searching memories")},
        {QStringLiteral("list_memories"), QStringLiteral("Looking through memories")},
        {QStringLiteral("key_press"), QStringLiteral("Pressing a key")},
        {QStringLiteral("key_down"), QStringLiteral("Holding keys")},
        {QStringLiteral("key_up"), QStringLiteral("Releasing keys")},
        {QStringLiteral("type_text"), QStringLiteral("Typing")},
        {QStringLiteral("type_text_paced"), QStringLiteral("Typing")},
        {QStringLiteral("scroll"), QStringLiteral("Scrolling")},
        {QStringLiteral("scroll_smooth"), QStringLiteral("Scrolling")},
        {QStringLiteral("monitor"), QStringLiteral("Watching a process")},
        {QStringLiteral("watch"), QStringLiteral("Watching for a change")},
        {QStringLiteral("notify_user"), QStringLiteral("Sending you a notification")},
        {QStringLiteral("notify_user_and_wait"), QStringLiteral("Notifying you and waiting")},
        {QStringLiteral("red_alert"), QStringLiteral("Raising an urgent alert")},
        {QStringLiteral("post_group_message"), QStringLiteral("Posting to the group chat")},
        {QStringLiteral("start_group_chat"), QStringLiteral("Starting a group chat")},
        {QStringLiteral("get_thread_messages"), QStringLiteral("Reading the conversation")},
        {QStringLiteral("list_inbox"), QStringLiteral("Checking the inbox")},
        {QStringLiteral("inbox_send"), QStringLiteral("Messaging a teammate")},
        {QStringLiteral("inbox_read"), QStringLiteral("Reading messages from teammates")},
        {QStringLiteral("inbox_ack"), QStringLiteral("Marking a message handled")},
        {QStringLiteral("team_list"), QStringLiteral("Checking the team")},
        {QStringLiteral("team_hire"), QStringLiteral("Proposing a new teammate")},
        {QStringLiteral("priority_hold"), QStringLiteral("Asking a teammate to wait")},
        {QStringLiteral("checkin_create"), QStringLiteral("Scheduling a check-in")},
        {QStringLiteral("memory_correct"), QStringLiteral("Correcting a memory")},
        {QStringLiteral("memory_expand"), QStringLiteral("Looking closer at a memory")},
        {QStringLiteral("history_expand"), QStringLiteral("Re-reading earlier turns")},
        {QStringLiteral("memory_timeline"), QStringLiteral("Looking back")},
        {QStringLiteral("memory_capture"), QStringLiteral("Saving what it learned")},
        {QStringLiteral("session_context"), QStringLiteral("Loading project memory")},
        {QStringLiteral("life_update"), QStringLiteral("Updating your life model")},
        {QStringLiteral("context_budget"), QStringLiteral("Checking its context")},
        {QStringLiteral("checkin_list"), QStringLiteral("Checking your check-ins")},
        {QStringLiteral("checkin_update"), QStringLiteral("Updating a check-in")},
        {QStringLiteral("proactive_settings"), QStringLiteral("Updating your briefing settings")},
        {QStringLiteral("briefing_now"), QStringLiteral("Preparing your briefing")},
        {QStringLiteral("mode_set"), QStringLiteral("Changing your mode")},
        {QStringLiteral("connector_query"), QStringLiteral("Looking it up")},
        {QStringLiteral("connector_action"), QStringLiteral("Acting on a connected account")},
        {QStringLiteral("calendar_suggest"), QStringLiteral("Suggesting a calendar change")},
        {QStringLiteral("wait_for_message_reply"), QStringLiteral("Waiting for a reply")},
        {QStringLiteral("render_widget"), QStringLiteral("Drawing a widget")},
        {QStringLiteral("send_file"), QStringLiteral("Sending you a file")},
        {QStringLiteral("session_info"), QStringLiteral("Checking this conversation")},
        {QStringLiteral("session_search"), QStringLiteral("Searching past conversations")},
        {QStringLiteral("set_goal"), QStringLiteral("Setting a goal")},
        {QStringLiteral("get_voice_profile"), QStringLiteral("Checking the voice")},
        {QStringLiteral("set_voice_profile"), QStringLiteral("Changing the voice")},
        {QStringLiteral("skill_load"), QStringLiteral("Loading a skill")},
        {QStringLiteral("task_checkpoint"), QStringLiteral("Saving progress")},
        {QStringLiteral("wake_me_in"), QStringLiteral("Setting a reminder")},
        {QStringLiteral("schedule_task"), QStringLiteral("Scheduling a task")},
        {QStringLiteral("cancel_schedule"), QStringLiteral("Cancelling a scheduled task")},
        {QStringLiteral("list_schedules"), QStringLiteral("Checking your schedule")},
        {QStringLiteral("lsp_diagnostics"), QStringLiteral("Checking the code for errors")},
        {QStringLiteral("lsp_server_status"), QStringLiteral("Checking the code tools")},
        {QStringLiteral("vault_list"), QStringLiteral("Checking saved logins")},
        {QStringLiteral("vault_login"), QStringLiteral("Logging in")},
        {QStringLiteral("browser_profile_use"), QStringLiteral("Opening a browser profile")},
        {QStringLiteral("desktop_calibrate"), QStringLiteral("Calibrating the screen")},
        {QStringLiteral("desktop_reset"), QStringLiteral("Resetting the desktop")},
        {QStringLiteral("desktop_screenshot"), QStringLiteral("Looking at the screen")},
        {QStringLiteral("inspect_desktop"), QStringLiteral("Looking at the screen")},
        {QStringLiteral("share_desktop_screenshot"), QStringLiteral("Sharing a screenshot in chat")},
        {QStringLiteral("browser_screenshot"), QStringLiteral("Looking at the page")},
        {QStringLiteral("browser_snapshot"), QStringLiteral("Reading the page")},
        {QStringLiteral("browser_visual_inspect"), QStringLiteral("Looking at the page")},
        {QStringLiteral("browser_status"), QStringLiteral("Checking the browser")},
        {QStringLiteral("browser_tabs"), QStringLiteral("Checking browser tabs")},
        {QStringLiteral("browser_history"), QStringLiteral("Checking tab history")},
        {QStringLiteral("browser_reload"), QStringLiteral("Reloading the page")},
        {QStringLiteral("browser_wait"), QStringLiteral("Waiting for the page")},
        {QStringLiteral("browser_accessibility_snapshot"), QStringLiteral("Reading accessible page controls")},
        {QStringLiteral("browser_console"), QStringLiteral("Reading the browser console")},
        {QStringLiteral("browser_eval"), QStringLiteral("Running code in the page")},
        {QStringLiteral("browser_cdp"), QStringLiteral("Controlling the browser")},
        {QStringLiteral("create_slash_command"), QStringLiteral("Creating a command")},
        {QStringLiteral("remove_slash_command"), QStringLiteral("Removing a command")},
        {QStringLiteral("list_slash_commands"), QStringLiteral("Checking commands")},
        {QStringLiteral("create_skill"), QStringLiteral("Writing a new skill")},
        {QStringLiteral("edit_skill"), QStringLiteral("Improving a skill")},
        {QStringLiteral("get_skill"), QStringLiteral("Reading a skill")},
        {QStringLiteral("list_skills"), QStringLiteral("Checking skills")},
        {QStringLiteral("list_archived_skills"), QStringLiteral("Checking archived skills")},
        {QStringLiteral("pin_skill"), QStringLiteral("Pinning a skill")},
        {QStringLiteral("remove_skill"), QStringLiteral("Removing a skill")},
        {QStringLiteral("unarchive_skill"), QStringLiteral("Restoring a skill")},
        {QStringLiteral("list_agents"), QStringLiteral("Checking the team")},
        {QStringLiteral("agent_committee"), QStringLiteral("Asking several helpers")},
        {QStringLiteral("agent_moa"), QStringLiteral("Asking several helpers")},
    };
    return m;
}

// Prefix families (checked in order).
const QVector<std::pair<QString, QString>> &prefixes()
{
    static const QVector<std::pair<QString, QString>> p = {
        {QStringLiteral("agent_"), QStringLiteral("Working with a helper")},
        {QStringLiteral("bg_"), QStringLiteral("Managing a background job")},
        {QStringLiteral("browser_tab_"), QStringLiteral("Managing browser tabs")},
        {QStringLiteral("browser_window"), QStringLiteral("Managing browser windows")},
        {QStringLiteral("browser_dialog_"), QStringLiteral("Handling a browser dialog")},
        {QStringLiteral("browser_type"), QStringLiteral("Typing in the browser")},
        {QStringLiteral("browser_key"), QStringLiteral("Pressing a key in the browser")},
        {QStringLiteral("browser_scroll"), QStringLiteral("Scrolling the page")},
        {QStringLiteral("browser_select"), QStringLiteral("Choosing an option")},
        {QStringLiteral("browser_click"), QStringLiteral("Clicking in the browser")},
        {QStringLiteral("browser_mouse"), QStringLiteral("Using the mouse in the browser")},
        {QStringLiteral("browser_move"), QStringLiteral("Using the mouse in the browser")},
        {QStringLiteral("browser_drag"), QStringLiteral("Dragging in the browser")},
        {QStringLiteral("browser_input"), QStringLiteral("Releasing the browser")},
        {QStringLiteral("browser_navigate"), QStringLiteral("Opening a web page")},
        {QStringLiteral("canvas_"), QStringLiteral("Updating the canvas")},
        {QStringLiteral("home_"), QStringLiteral("Arranging the home screen")},
        {QStringLiteral("hooks_"), QStringLiteral("Managing hooks")},
        {QStringLiteral("mouse_"), QStringLiteral("Using the mouse")},
        {QStringLiteral("clipboard_"), QStringLiteral("Using the clipboard")},
        {QStringLiteral("screen_"), QStringLiteral("Reading desktop text")},
        {QStringLiteral("wait_for_screen_"), QStringLiteral("Watching the desktop")},
        {QStringLiteral("ui_"), QStringLiteral("Using application controls")},
        {QStringLiteral("office_"), QStringLiteral("Using the office suite")},
        {QStringLiteral("sheet_"), QStringLiteral("Using a spreadsheet")},
        {QStringLiteral("excel_"), QStringLiteral("Using a workbook")},
        {QStringLiteral("word_"), QStringLiteral("Using a document")},
        {QStringLiteral("ppt_"), QStringLiteral("Using a presentation")},
        {QStringLiteral("input_release_all"), QStringLiteral("Releasing held input")},
        {QStringLiteral("click_text"), QStringLiteral("Clicking visible text")},
        {QStringLiteral("proxmox_"), QStringLiteral("Checking the server")},
        {QStringLiteral("queue_"), QStringLiteral("Managing the work queue")},
        {QStringLiteral("todo_"), QStringLiteral("Updating the to-do list")},
        {QStringLiteral("tui_"), QStringLiteral("Arranging terminal pages")},
        {QStringLiteral("twilio_"), QStringLiteral("Setting up phone calls")},
        {QStringLiteral("video_"), QStringLiteral("Watching a video")},
        {QStringLiteral("widget_"), QStringLiteral("Updating a widget")},
        {QStringLiteral("window_"), QStringLiteral("Managing windows")},
        {QStringLiteral("workflow_"), QStringLiteral("Managing a workflow")},
        {QStringLiteral("workspace_"), QStringLiteral("Managing workspaces")},
        {QStringLiteral("github"), QStringLiteral("Working on GitHub")},
        {QStringLiteral("calendar"), QStringLiteral("Checking your calendar")},
        {QStringLiteral("gmail"), QStringLiteral("Checking your email")},
        {QStringLiteral("outpost"), QStringLiteral("Working on a paired computer")},
    };
    return p;
}

QString ruleLabel(const QString &name)
{
    if (auto it = exact().constFind(name); it != exact().constEnd())
        return *it;
    for (const auto &[pre, lbl] : prefixes())
        if (name.startsWith(pre))
            return lbl;
    return QString();
}

QString host(const QString &url)
{
    const QString h = QUrl(url).host();
    return h.startsWith(QStringLiteral("www.")) ? h.mid(4) : h;
}

} // namespace

bool ToolLabeler::known(const QString &tool) { return !ruleLabel(bare(tool)).isEmpty(); }

QString ToolLabeler::label(const QString &tool, const QJsonObject &args)
{
    const QString name = bare(tool);
    QString l = ruleLabel(name);
    if (l.isEmpty())
        return name; // unknown tools fall back to their name
    // A few labels get one safe detail (a file name or a host — never contents).
    const QString file = args.value(QStringLiteral("file_path")).toString(args.value(QStringLiteral("path")).toString());
    if (!file.isEmpty() && (name == QStringLiteral("Read") || name == QStringLiteral("Write") || name == QStringLiteral("Edit")
                            || name == QStringLiteral("MultiEdit")))
        return l.replace(QStringLiteral("a file"), QFileInfo(file).fileName());
    const QString url = args.value(QStringLiteral("url")).toString();
    if (!url.isEmpty() && !host(url).isEmpty() && (name == QStringLiteral("WebFetch") || name == QStringLiteral("browser_navigate")))
        return (name == QStringLiteral("WebFetch") ? QStringLiteral("Reading ") : QStringLiteral("Opening ")) + host(url);
    return l;
}

} // namespace jarvis
