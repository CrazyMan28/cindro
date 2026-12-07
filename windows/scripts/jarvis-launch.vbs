' Cindro Windows launcher (HIDDEN) - no terminal window.
'
' The Start-menu/desktop shortcuts + autostart run THIS (via wscript) instead of
' the .cmd, so jarvisd + the engine (console apps) start HIDDEN (window style 0)
' and only cindro-sidebar.exe (the GUI) shows a window. Brings up the whole stack:
'   engine (:8794, all MCP tools) -> outpost-mcp (:8798, remote pairing) ->
'   phone server (:8801, if configured) -> jarvisd -> cindro-sidebar (UI; first
'   run = setup wizard).
Option Explicit
Dim sh, fso, dir, p
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

' Present an existing window before starting any local services.
Dim sidebar, presentationStatus
sidebar = dir & "\cindro-sidebar.exe"
If fso.FileExists(sidebar) Then
    presentationStatus = sh.Run("""" & sidebar & """ --present-if-running", 0, True)
    If presentationStatus <> 1 Then WScript.Quit presentationStatus
End If

' E22.01: THIN CLIENT. Bots run on cindro-core; this PC is a client that lends
' tools while it's on. When it's paired with a server (remote_server.json, written
' by the app's connect setup) or the installer chose "connect to my Cindro server"
' (client-mode.ini mode=client), start the app and an enrolled provider: no local MCP listener, outpost,
' phone server or daemon. cindro-sidebar connects to the remote core itself.
Dim thinRemote, thinIni, thinF, thinS, thin
thinRemote = sh.ExpandEnvironmentStrings("%USERPROFILE%\.config\jarvis\remote_server.json")
thinIni = sh.ExpandEnvironmentStrings("%APPDATA%\Cindro\client-mode.ini")
thin = fso.FileExists(thinRemote)
If Not thin And fso.FileExists(thinIni) Then
    On Error Resume Next
    Set thinF = fso.OpenTextFile(thinIni, 1)
    thinS = LCase(thinF.ReadAll())
    thinF.Close
    On Error GoTo 0
    If InStr(1, thinS, "mode=client", 1) > 0 Then thin = True
End If
If thin Then
    p = dir & "\engine\jarvis-engine.exe"
    If fso.FileExists(p) And fso.FileExists(sh.ExpandEnvironmentStrings("%LOCALAPPDATA%\Cindro\device-provider\provider.json")) Then
        sh.Run """" & p & """ --device-provider", 0, False
    End If
    If fso.FileExists(sidebar) Then sh.Run """" & sidebar & """", 1, False
    WScript.Quit 0
End If

' 0. Windows v2 "beside-you" agent desktop: pick the isolation tier for THIS box
'    (sandbox / hyperv / takeover) and export it so the daemon (a child of THIS
'    process, inheriting the process environment) tiers correctly instead of always
'    defaulting to sandbox. detect.ps1 runs HIDDEN (style 0) into a temp file so
'    this launcher stays terminal-free. Best-effort: on any failure the variable
'    stays unset and AgentDesktop::resolveMode() defaults to sandbox.
Dim detectPs1, tmpFile, psCmd, f, modeOut
detectPs1 = dir & "\isolation\detect.ps1"
If fso.FileExists(detectPs1) Then
    tmpFile = fso.GetSpecialFolder(2) & "\jarvis-mode-" & CStr(Int(Timer * 1000)) & ".txt"
    psCmd = "powershell -NoProfile -ExecutionPolicy Bypass -Command ""try { (& '" & _
            detectPs1 & "' | ConvertFrom-Json).recommendedMode | Out-File -Encoding ascii -NoNewline '" & _
            tmpFile & "' } catch { }"""
    sh.Run psCmd, 0, True   ' hidden window, wait for detect.ps1 to finish
    On Error Resume Next
    If fso.FileExists(tmpFile) Then
        Set f = fso.OpenTextFile(tmpFile, 1)
        modeOut = Trim(f.ReadAll())
        f.Close
        fso.DeleteFile tmpFile
        If modeOut <> "" Then sh.Environment("Process")("JARVIS_WINDOWS_ISOLATION_MODE") = modeOut
    End If
    On Error GoTo 0
End If

' 1. computer-use engine (hidden). build.ps1 flattens PyInstaller's one-dir
'    nesting up one level, so this is engine\jarvis-engine.exe (with
'    _internal\ beside it) -- NOT engine\jarvis-engine\jarvis-engine.exe.
p = dir & "\engine\jarvis-engine.exe"
If fso.FileExists(p) Then sh.Run """" & p & """", 0, False

' 1b. outpost-mcp (hidden) - pair/exec/screenshot remote machines, :8798.
'     PyInstaller one-dir nests it: outpost\outpost-mcp\outpost-mcp.exe; the Go
'     agent binaries it serves for pairing are staged as a sibling, outpost\agent-bin\
'     (OUTPOST_AGENT_BIN_DIR, since the frozen exe can't derive it from __file__
'     the way the source package does). No systemd on Windows, so this launcher
'     is the only thing that ever starts it (see docs/OUTPOST.md).
p = dir & "\outpost\outpost-mcp\outpost-mcp.exe"
If fso.FileExists(p) Then
    sh.Environment("Process")("OUTPOST_AGENT_BIN_DIR") = dir & "\outpost\agent-bin"
    sh.Run """" & p & """", 0, False
End If

' 2. phone server (hidden) - only if the user configured it (phone.env present)
Dim node, server, phoneEnv
node    = dir & "\node\node.exe"
server  = dir & "\phone-server\dist\main.js"
phoneEnv = sh.ExpandEnvironmentStrings("%USERPROFILE%\.config\jarvis\phone.env")
If fso.FileExists(node) And fso.FileExists(server) And fso.FileExists(phoneEnv) Then
    sh.Run """" & node & """ """ & server & """", 0, False
End If

' 3. the daemon (hidden console - this is what used to pop a terminal)
p = dir & "\jarvisd.exe"
If fso.FileExists(p) Then sh.Run """" & p & """", 0, False

' let the daemon bind its control socket before the UI connects
WScript.Sleep 1500

' 3b. standalone sharing: the enrolled local tool provider connects to this
' computer's own daemon over loopback.
p = dir & "\engine\jarvis-engine.exe"
If fso.FileExists(p) And fso.FileExists(sh.ExpandEnvironmentStrings("%LOCALAPPDATA%\Cindro\device-provider\provider.json")) Then
    sh.Run """" & p & """ --device-provider", 0, False
End If

' 4. the UI (normal window)
If fso.FileExists(sidebar) Then sh.Run """" & sidebar & """", 1, False
