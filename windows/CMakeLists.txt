# Jarvis — Windows edition build (SELF-CONTAINED, lives entirely under windows/).
#
#   cmake -S windows -B build-win -G Ninja \
#         -DCMAKE_TOOLCHAIN_FILE=<vcpkg>/scripts/buildsystems/vcpkg.cmake
#   cmake --build build-win --config Release
#
# Produces build-win/jarvisd.exe (headless daemon) and build-win/cindro-sidebar.exe
# (native Qt shell: tray + global hotkey, NO LayerShellQt).
#
# ── Isolation rule (HARD) ───────────────────────────────────────────────────
# This project NEVER edits anything under ../core, ../daemon, ../desktop, or the
# repo-root CMakeLists.txt. It REFERENCES the unmodified shared C++/QML sources
# read-only by their Linux paths, and for the handful of POSIX-only sources it
# compiles a COPY under windows/shell/ instead (excluding the original):
#
#   referenced read-only : every core/daemon source + the read-only desktop
#                          Bridge + FrameProvider + ALL desktop/qml/*.qml
#   copied + edited       : core/src/AgentDesktop.cpp     -> shell/AgentDesktop.cpp
#                           core/src/PluginSandbox.cpp    -> shell/PluginSandbox.cpp
#                           desktop/src/main.cpp          -> shell/main.cpp
#                           desktop/src/WindowController.* -> shell/WindowController.*
#   force-included shim   : shell/posix_compat.h (getuid/kill/SIGTERM/SIGKILL/pid_t)
#                           so the referenced-as-is sources compile under MSVC.

cmake_minimum_required(VERSION 3.24)

project(jarvis_windows LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

# Read-only roots in the shared Linux tree (one level up from windows/).
get_filename_component(REPO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
set(CORE_DIR    "${REPO_ROOT}/core")
set(DAEMON_DIR  "${REPO_ROOT}/daemon")
set(DESKTOP_DIR "${REPO_ROOT}/desktop")
set(SHELL_DIR   "${CMAKE_CURRENT_SOURCE_DIR}/shell")
# Windows v2 isolation (the "beside-you" agent desktop): the reverse tunnel that
# re-exposes the in-sandbox engine on the host, plus the .wsb/.ps1 orchestration
# assets. Entirely under windows/ (the HARD isolation rule). See isolation/DESIGN.md.
set(ISOLATION_DIR "${CMAKE_CURRENT_SOURCE_DIR}/isolation")
set(RELAY_DIR     "${ISOLATION_DIR}/relay")

# Both exes land at the build-win root so windows/scripts/build.ps1 can stage them.
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")

# ── Dependencies ────────────────────────────────────────────────────────────
find_package(Qt6 REQUIRED COMPONENTS
    Core Gui Quick Qml QuickControls2 WebSockets Network Multimedia Sql)

qt_standard_project_setup(REQUIRES 6.5)

# libsodium + libqrencode via vcpkg. Prefer the upstream CMake config target
# (handles the SODIUM_STATIC define etc.); fall back to find_path/find_library so
# the build also works against a system/manual install.
find_package(unofficial-sodium CONFIG QUIET)
if(TARGET unofficial-sodium::sodium)
    set(SODIUM_TARGET unofficial-sodium::sodium)
else()
    find_path(SODIUM_INCLUDE_DIR sodium.h REQUIRED)
    find_library(SODIUM_LIBRARY NAMES sodium libsodium REQUIRED)
    add_library(jarvis_sodium INTERFACE)
    target_include_directories(jarvis_sodium INTERFACE ${SODIUM_INCLUDE_DIR})
    target_link_libraries(jarvis_sodium INTERFACE ${SODIUM_LIBRARY})
    set(SODIUM_TARGET jarvis_sodium)
endif()

# E10.03: OpenSSL (vcpkg openssl) for ECDSA P-256 approval proofs.
find_package(OpenSSL REQUIRED COMPONENTS Crypto)

find_path(QRENCODE_INCLUDE_DIR qrencode.h REQUIRED)
find_library(QRENCODE_LIBRARY NAMES qrencode libqrencode REQUIRED)
add_library(jarvis_qrencode INTERFACE)
target_include_directories(jarvis_qrencode INTERFACE ${QRENCODE_INCLUDE_DIR})
target_link_libraries(jarvis_qrencode INTERFACE ${QRENCODE_LIBRARY})

# Force-include the POSIX shim into every Windows TU (the C++ analogue of the
# engine's os.getuid shim). /FI on MSVC, -include on GCC/clang(-cl/MinGW).
set(POSIX_COMPAT "${SHELL_DIR}/posix_compat.h")
if(MSVC)
    set(FORCE_INCLUDE_FLAGS "/FI${POSIX_COMPAT}")
else()
    set(FORCE_INCLUDE_FLAGS "-include" "${POSIX_COMPAT}")
endif()

# ── jarvis-core (static lib) ────────────────────────────────────────────────
# The SAME source list as core/CMakeLists.txt, except AgentDesktop.cpp and
# PluginSandbox.cpp are swapped for the windows/shell/ copies (the POSIX-heavy
# originals are NOT compiled). Headers are listed so AUTOMOC emits the Q_OBJECT
# metaobjects (Brain, CodexBrain, …) exactly as the Linux core does.
add_library(jarvis-core STATIC
    ${CORE_DIR}/src/Protocol.cpp
    ${CORE_DIR}/src/Config.cpp
    ${CORE_DIR}/src/ControlTokens.cpp      # E44.01 admin/engine tokens (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/SessionStore.cpp
    ${CORE_DIR}/src/SettingsStore.cpp
    ${CORE_DIR}/src/McpRegistry.cpp
    ${CORE_DIR}/src/Connectors.cpp
    ${CORE_DIR}/src/PluginRegistry.cpp
    ${CORE_DIR}/src/PluginSigner.cpp
    ${SHELL_DIR}/PluginSandbox.cpp           # COPY (systemd -> QProcess fallback)
    ${CORE_DIR}/src/CodexParser.cpp
    ${CORE_DIR}/src/CodexBrain.cpp
    ${CORE_DIR}/src/ClaudeParser.cpp
    ${CORE_DIR}/src/ClaudeBrain.cpp
    ${CORE_DIR}/src/ApiBrain.cpp
    ${CORE_DIR}/src/MemoryStore.cpp
    ${CORE_DIR}/src/SkillStore.cpp
    ${CORE_DIR}/src/HookStore.cpp
    # OS-backed at-rest protection for secrets.json — DPAPI on Windows (must
    # match core/CMakeLists.txt; JARVIS_HAVE_LIBSECRET is never defined here,
    # so this compiles the DPAPI branch, never the Linux one).
    ${CORE_DIR}/src/SecretCipher.cpp
    ${CORE_DIR}/src/TrustPolicyStore.cpp    # jarvis#71 trust policies (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/PhonePolicyStore.cpp    # phone-scoped capability policy (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/PhoneCallGate.cpp       # bot call rules (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/PhoneBridgeRules.cpp    # phone.ws.send / phone.http / phone.mcp rules (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/AgentStore.cpp
    ${CORE_DIR}/src/DeviceRegistry.cpp
    ${CORE_DIR}/src/DeviceProvider.cpp
    ${CORE_DIR}/src/PairingManager.cpp
    ${CORE_DIR}/src/AuthChallengeStore.cpp
    ${CORE_DIR}/src/FcmSender.cpp
    ${SHELL_DIR}/AgentDesktop.cpp            # COPY (nested-Sway -> Windows Sandbox v2)
    ${CORE_DIR}/src/DesktopLease.cpp
    ${CORE_DIR}/src/WorkspaceRegistry.cpp
    ${CORE_DIR}/src/WorkspaceProcess.cpp
    ${CORE_DIR}/src/WorkspaceRecipe.cpp
    ${CORE_DIR}/src/DesktopWorkspace.cpp
    ${CORE_DIR}/src/SyncManager.cpp
    ${CORE_DIR}/src/FleetRouter.cpp
    ${RELAY_DIR}/ReverseTunnel.cpp           # v2 gap #2 reverse tunnel (host side)
    ${RELAY_DIR}/ReverseTunnel.h
    ${CORE_DIR}/src/VoiceService.cpp
    ${CORE_DIR}/src/VoiceProvider.cpp
    ${CORE_DIR}/src/Updater.cpp
    ${CORE_DIR}/src/VoiceLibrary.cpp
    ${CORE_DIR}/src/Scheduler.cpp
    ${CORE_DIR}/src/AuditLog.cpp
    ${CORE_DIR}/src/InjectionGuard.cpp
    ${CORE_DIR}/src/ToolLoopGuard.cpp
    ${CORE_DIR}/src/KanbanStore.cpp
    ${CORE_DIR}/src/JobStore.cpp       # talker/worker jobs (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/OsvAdvisory.cpp
    ${CORE_DIR}/src/NotifyService.cpp
    ${CORE_DIR}/src/WidgetLeaseRegistry.cpp
    ${CORE_DIR}/src/WidgetSpec.cpp
    # File-backed CRUD for the TUI's custom (non-builtin) page layout — Jarvis
    # can add/edit/remove/reorder terminal pages via MCP without touching code
    # (must match core/CMakeLists.txt).
    ${CORE_DIR}/src/TuiLayoutStore.cpp
    # Self-authored slash commands (Markdown+frontmatter, mirrors SkillStore;
    # must match core/CMakeLists.txt).
    ${CORE_DIR}/src/CommandStore.cpp
    # Git actions behind the diff.* verbs (must match core/CMakeLists.txt).
    ${CORE_DIR}/src/GitOps.cpp
    # Daemon-owned surface manifest (must match core/CMakeLists.txt).
    ${CORE_DIR}/src/UiManifest.cpp
    # Dynamic model-discovery parse/merge helpers (must match core/CMakeLists.txt).
    ${CORE_DIR}/src/ModelCatalog.cpp
    # Truthful bot-face state mapping, used by session.list face_state (must match
    # core/CMakeLists.txt).
    ${CORE_DIR}/src/BotFaceState.cpp
    # E06.01 schema migrations + E07 redaction/sd_notify/emergency stop (must
    # match core/CMakeLists.txt; SdNotify compiles to a no-op on Windows).
    ${CORE_DIR}/src/SchemaMigrator.cpp
    ${CORE_DIR}/src/Redactor.cpp
    ${CORE_DIR}/src/SdNotify.cpp
    ${CORE_DIR}/src/EmergencyStop.cpp
    ${CORE_DIR}/src/ActionStore.cpp
    ${CORE_DIR}/src/ApprovalStore.cpp   # M1 E05 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/EventLog.cpp   # M1 E05 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/TaskRouter.cpp   # M1 E06 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/LendPolicyStore.cpp   # M1 E04 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/WorktreeManager.cpp   # M1 E06 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/ActionCanon.cpp   # M2 E08 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/PolicyEngine.cpp   # M2 E08 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/ApprovalProof.cpp  # M2 E10 (OpenSSL P-256)
    ${CORE_DIR}/src/RecoveryPin.cpp    # M2 E10 (Argon2id via libsodium)
    ${CORE_DIR}/src/ApprovalKeyStore.cpp # M2 E10
    ${CORE_DIR}/src/SecurityStores.cpp # M2 E11
    ${CORE_DIR}/src/Judge.cpp          # M2 E09
    ${CORE_DIR}/src/VaultStore.cpp     # M2 E12
    ${CORE_DIR}/src/TeamStore.cpp      # M3 E13
    ${CORE_DIR}/src/ToolLabeler.cpp    # M3 E13
    ${CORE_DIR}/src/ToolStatus.cpp     # required tool `status` arg
    ${CORE_DIR}/src/InternalMarkers.cpp # no CINDRO_CARD / context headers in chat
    ${CORE_DIR}/src/Intelligence.cpp   # M3 E14
    ${CORE_DIR}/src/CodexAppServerBrain.cpp # M3 E14.14
    ${CORE_DIR}/src/Proactive.cpp      # M3 E15
    ${CORE_DIR}/src/ProactiveLedger.cpp # E46 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/ConnectorBroker.cpp # M3 E45
    ${CORE_DIR}/src/Modes.cpp          # M3 E17
    ${CORE_DIR}/src/ContextCompiler.cpp # M3 E16
    ${CORE_DIR}/src/PolicyStore.cpp   # M2 E08 (must match core/CMakeLists.txt)
    ${CORE_DIR}/src/ClientOutbox.cpp   # M1 E05 (must match core/CMakeLists.txt)
    # Headers (AUTOMOC) — same set as core/CMakeLists.txt.
    ${CORE_DIR}/include/jarvis/Protocol.h
    ${CORE_DIR}/include/jarvis/Config.h
    ${CORE_DIR}/include/jarvis/ControlTokens.h
    ${CORE_DIR}/include/jarvis/DataPaths.h
    ${CORE_DIR}/include/jarvis/SessionStore.h
    ${CORE_DIR}/include/jarvis/SettingsStore.h
    ${CORE_DIR}/include/jarvis/McpRegistry.h
    ${CORE_DIR}/include/jarvis/Connectors.h
    ${CORE_DIR}/include/jarvis/PluginRegistry.h
    ${CORE_DIR}/include/jarvis/PluginSigner.h
    ${CORE_DIR}/include/jarvis/PluginSandbox.h
    ${CORE_DIR}/include/jarvis/CodexParser.h
    ${CORE_DIR}/include/jarvis/Brain.h
    ${CORE_DIR}/include/jarvis/CodexBrain.h
    ${CORE_DIR}/include/jarvis/CodexAppServerBrain.h
    ${CORE_DIR}/include/jarvis/ClaudeParser.h
    ${CORE_DIR}/include/jarvis/ClaudeBrain.h
    ${CORE_DIR}/include/jarvis/ApiBrain.h
    ${CORE_DIR}/include/jarvis/MemoryStore.h
    ${CORE_DIR}/include/jarvis/SkillStore.h
    ${CORE_DIR}/include/jarvis/HookStore.h
    ${CORE_DIR}/include/jarvis/SecretCipher.h
    ${CORE_DIR}/include/jarvis/TrustPolicyStore.h
    ${CORE_DIR}/include/jarvis/AgentStore.h
    ${CORE_DIR}/include/jarvis/DeviceRegistry.h
    ${CORE_DIR}/include/jarvis/PairingManager.h
    ${CORE_DIR}/include/jarvis/AuthChallengeStore.h
    ${CORE_DIR}/include/jarvis/FcmSender.h
    ${CORE_DIR}/include/jarvis/AgentDesktop.h
    ${CORE_DIR}/include/jarvis/VoiceService.h
    ${CORE_DIR}/include/jarvis/VoiceProvider.h
    ${CORE_DIR}/include/jarvis/Updater.h
    ${CORE_DIR}/include/jarvis/VoiceLibrary.h
    ${CORE_DIR}/include/jarvis/Scheduler.h
    ${CORE_DIR}/include/jarvis/AuditLog.h
    ${CORE_DIR}/include/jarvis/InjectionGuard.h
    ${CORE_DIR}/include/jarvis/NotifyService.h
    ${CORE_DIR}/include/jarvis/WidgetLeaseRegistry.h
    ${CORE_DIR}/include/jarvis/SdNotify.h
)

target_include_directories(jarvis-core
    PUBLIC  ${CORE_DIR}/include
    PRIVATE ${RELAY_DIR})            # windows/shell/AgentDesktop.cpp -> ReverseTunnel.h
target_link_libraries(jarvis-core
    PUBLIC  Qt6::Core Qt6::Sql Qt6::WebSockets Qt6::Network
    # Crypt32: DPAPI (CryptProtectData/CryptUnprotectData) for SecretCipher —
    # ships with every Windows SDK install, no vcpkg package needed.
    PRIVATE ${SODIUM_TARGET} jarvis_qrencode Crypt32 OpenSSL::Crypto)
target_compile_features(jarvis-core PUBLIC cxx_std_20)
target_compile_options(jarvis-core PRIVATE ${FORCE_INCLUDE_FLAGS})

# Version stamp (matches core/CMakeLists.txt): the Updater compares the running
# SHA/version to `main`. PUBLIC so jarvisd + the sidebar inherit it. SHA resolved
# at configure time against the shared repo, "unknown" outside a checkout.
set(JARVIS_VERSION "0.12.6" CACHE STRING "Release version supplied by the packager")
execute_process(
    COMMAND git -C "${REPO_ROOT}" rev-parse --short HEAD
    OUTPUT_VARIABLE JARVIS_GIT_SHA
    OUTPUT_STRIP_TRAILING_WHITESPACE
    ERROR_QUIET)
if(NOT JARVIS_GIT_SHA)
    set(JARVIS_GIT_SHA "unknown")
endif()
target_compile_definitions(jarvis-core PUBLIC
    JARVIS_VERSION="${JARVIS_VERSION}"
    JARVIS_GIT_SHA="${JARVIS_GIT_SHA}")

# ── jarvisd.exe (headless daemon) ───────────────────────────────────────────
# Daemon sources are referenced read-only — they use systemctl/sway only via
# QProcess at RUNTIME (no POSIX includes), so they compile clean on MSVC and
# degrade gracefully (those programs simply don't exist on Windows).
qt_add_executable(jarvisd
    ${DAEMON_DIR}/src/main.cpp
    ${DAEMON_DIR}/src/ControlServer.cpp
    ${DAEMON_DIR}/src/ControlServerDesktopGateway.cpp
    ${DAEMON_DIR}/src/ControlServerDesktopWorkers.cpp
    ${DAEMON_DIR}/src/ControlServerDesktop.cpp
    ${DAEMON_DIR}/src/ControlServerTeam.cpp
    ${DAEMON_DIR}/src/ControlServerIntel.cpp
    ${DAEMON_DIR}/src/ControlServerReviewerModels.cpp
    ${DAEMON_DIR}/src/ControlServerProactive.cpp
    ${DAEMON_DIR}/src/ControlServerChief.cpp
    ${DAEMON_DIR}/src/ControlServerConnectors.cpp
    ${DAEMON_DIR}/src/ControlServerModes.cpp
    ${DAEMON_DIR}/src/ControlServerUi.cpp
    ${DAEMON_DIR}/src/ControlServerOnboarding.cpp
    ${DAEMON_DIR}/src/ControlServerWidgets.cpp
    ${DAEMON_DIR}/skills.qrc
    ${DAEMON_DIR}/src/ControlServerPhoneIdentity.cpp
    ${DAEMON_DIR}/src/ControlServerPhoneCalls.cpp
    ${DAEMON_DIR}/src/ControlServerWorkspace.cpp
    ${DAEMON_DIR}/src/DesktopRelay.cpp
    ${DAEMON_DIR}/src/ControlServerMemory.cpp
    ${DAEMON_DIR}/src/ControlServerNativeTools.cpp
    ${DAEMON_DIR}/src/ControlServerCoding.cpp
    ${DAEMON_DIR}/src/ControlServerLocalWorkspace.cpp
    ${DAEMON_DIR}/src/ControlServerGitHubCoding.cpp
    ${DAEMON_DIR}/src/ControlServerActions.cpp
    ${DAEMON_DIR}/src/ControlServerSecurity.cpp
    ${DAEMON_DIR}/src/ControlServerSecurityApproval.cpp
    ${DAEMON_DIR}/src/ControlServerDeviceProvider.cpp
    ${DAEMON_DIR}/src/ControlServerJobs.cpp
    ${DAEMON_DIR}/src/ControlServerCodingWorkers.cpp
    ${DAEMON_DIR}/src/DeviceServer.cpp
    ${DAEMON_DIR}/src/ControlServer.h
    ${DAEMON_DIR}/src/DeviceServer.h
)
target_include_directories(jarvisd PRIVATE ${DAEMON_DIR}/src)
target_link_libraries(jarvisd PRIVATE
    jarvis-core Qt6::Core Qt6::Gui Qt6::Network Qt6::Sql Qt6::WebSockets ${SODIUM_TARGET})
target_compile_features(jarvisd PRIVATE cxx_std_20)
target_compile_options(jarvisd PRIVATE ${FORCE_INCLUDE_FLAGS})
if(MSVC)
    # The control router exceeds classic COFF's section limit at /O2 (C1128).
    # Use extended COFF for this translation unit, retaining optimization.
    set_property(SOURCE ${DAEMON_DIR}/src/ControlServer.cpp APPEND
        PROPERTY COMPILE_OPTIONS /bigobj)
endif()

# ── jarvis-relay.exe (Windows v2 reverse tunnel) ────────────────────────────
# Standalone reverse-tunnel CLI. The daemon runs ReverseTunnel IN-PROCESS (host
# side, compiled into jarvis-core), but this exe is staged next to jarvis-engine.exe
# so the read-only MappedFolder exposes it at C:\engine\jarvis-relay.exe inside the
# sandbox, where bootstrap.ps1 runs it in `dial` mode (gap #2). Pure Qt Core+Network;
# console subsystem (bootstrap launches it hidden via Start-Process -WindowStyle Hidden).
qt_add_executable(jarvis-relay
    ${RELAY_DIR}/relay_main.cpp
    ${RELAY_DIR}/ReverseTunnel.cpp
    ${RELAY_DIR}/ReverseTunnel.h
)
target_include_directories(jarvis-relay PRIVATE ${RELAY_DIR})
target_link_libraries(jarvis-relay PRIVATE Qt6::Core Qt6::Network)
target_compile_features(jarvis-relay PRIVATE cxx_std_20)
target_compile_options(jarvis-relay PRIVATE ${FORCE_INCLUDE_FLAGS})

# ── cindro-sidebar.exe (native Qt shell) ────────────────────────────────────
# Sources: the windows/shell copies of main.cpp + WindowController.{h,cpp} PLUS
# the read-only desktop Bridge + FrameProvider. The entire ~60-page UI is the
# shared desktop/qml/*.qml referenced (NOT copied) via qt_add_qml_module.
qt_add_executable(cindro-sidebar
    ${SHELL_DIR}/main.cpp
    # Exe icon resource (Explorer/taskbar/window/shortcut all read it) —
    # both MSVC and windres compile .rc natively through CMake.
    ${CMAKE_CURRENT_SOURCE_DIR}/jarvis.rc
    ${SHELL_DIR}/WindowController.cpp
    ${SHELL_DIR}/WindowController.h
    ${DESKTOP_DIR}/src/Bridge.cpp
    ${DESKTOP_DIR}/src/FolderSync.cpp
    ${CORE_DIR}/src/ClientOutbox.cpp   # E05.05 offline outbox (sidebar does not link jarvis-core)
    ${DESKTOP_DIR}/src/RemoteServer.cpp   # E43.03 remote client (device key)
    ${DESKTOP_DIR}/src/Bridge.h
    ${DESKTOP_DIR}/src/FrameProvider.h
)
qt_add_resources(cindro-sidebar "cindro_windows_brand"
    PREFIX "/"
    FILES jarvis.ico
)

# ── shared QML, AOT-compiled by qmlcachegen (the fix for the Qt6Qml.dll crash) ──
# The shared UI lives in ../desktop/qml (OUTSIDE this build dir). Referencing it
# there forced NO_CACHEGEN — qmlcachegen's output path got a ".." segment ninja
# can't mkdir — so the QML was parsed at RUNTIME by Qt6Qml.dll, which CRASHES on
# Windows (access violation c0000005 -> no window: the sister's v0.12.5 bug). The
# Linux build AOT-compiles these exact files and is rock solid. Fix: COPY every
# .qml into the build tree (no ".." path) and let qmlcachegen compile them,
# identical to Linux. The generated FaceSpec.js / FaceMotion.js (.pragma library,
# imported by BotFace.qml) and the bundled Geist fonts ride along at the same
# in-module paths as Linux (qml/*.js, fonts/*).
set(_qml_src_dir "${CMAKE_CURRENT_BINARY_DIR}/qml-src")
file(MAKE_DIRECTORY "${_qml_src_dir}")
file(GLOB _jarvis_qml CONFIGURE_DEPENDS ${DESKTOP_DIR}/qml/*.qml ${DESKTOP_DIR}/qml/*.js)
set(_jarvis_qml_copied "")
foreach(_q IN LISTS _jarvis_qml)
    get_filename_component(_qn "${_q}" NAME)
    set(_dst "${_qml_src_dir}/${_qn}")
    configure_file("${_q}" "${_dst}" COPYONLY)
    # Same in-module path the Linux build uses, so loadFromModule("CindroSidebar","Main") is identical.
    set_source_files_properties("${_dst}" PROPERTIES QT_RESOURCE_ALIAS "qml/${_qn}")
    if(_qn STREQUAL "Theme.qml" OR _qn STREQUAL "Widgets.qml" OR _qn STREQUAL "Tokens.qml" OR _qn STREQUAL "Motion.qml")
        set_source_files_properties("${_dst}" PROPERTIES QT_QML_SINGLETON_TYPE TRUE)
    endif()
    list(APPEND _jarvis_qml_copied "${_dst}")
endforeach()

# Reuse the shared UI verbatim — same URI + same files as the Linux build, now
# AOT-compiled (NO_CACHEGEN removed). loadFromModule("CindroSidebar","Main").
# Geist + Geist Mono (SIL OFL) — Theme.qml's FontLoaders read ../fonts/*.
set(_jarvis_fonts "")
file(GLOB _jarvis_font_src CONFIGURE_DEPENDS ${DESKTOP_DIR}/fonts/*.ttf ${DESKTOP_DIR}/fonts/OFL.txt)
foreach(_fs IN LISTS _jarvis_font_src)
    get_filename_component(_f "${_fs}" NAME)
    set(_dst "${_qml_src_dir}/fonts/${_f}")
    configure_file("${_fs}" "${_dst}" COPYONLY)
    set_source_files_properties("${_dst}" PROPERTIES QT_RESOURCE_ALIAS "fonts/${_f}")
    list(APPEND _jarvis_fonts "${_dst}")
endforeach()

qt_add_qml_module(cindro-sidebar
    URI CindroSidebar
    VERSION 1.0
    QML_FILES ${_jarvis_qml_copied}
    RESOURCES ${_jarvis_fonts}
)

# The generated QML type-registration unit includes the QML_ELEMENT headers by
# basename (<Bridge.h>, <WindowController.h>, <FrameProvider.h>). windows/shell is
# FIRST so WindowController.h resolves to the WINDOWS controller; desktop/src
# supplies Bridge.h + FrameProvider.h.
target_include_directories(cindro-sidebar PRIVATE
    ${SHELL_DIR}
    ${DESKTOP_DIR}/src
    # Header-only shared resolver jarvis/DataPaths.h — keeps the desktop's file-bus
    # paths in lock-step with the engine + daemon (no link dep; the header is inline).
    ${CORE_DIR}/include
)

target_link_libraries(cindro-sidebar PRIVATE
    Qt6::Core Qt6::Gui Qt6::Quick Qt6::Qml Qt6::QuickControls2
    Qt6::WebSockets Qt6::Network Qt6::Multimedia
    ${SODIUM_TARGET}   # E43.03 ed25519 client key
    # GetIfTable2/FreeMibTable (Bridge::pollStats' Windows NET-stats path).
    iphlpapi)
target_compile_features(cindro-sidebar PRIVATE cxx_std_20)
target_compile_options(cindro-sidebar PRIVATE ${FORCE_INCLUDE_FLAGS})

# GUI subsystem (no console window). qt_add_executable wires the Qt entry point so
# WinMain -> main() works; WIN32_EXECUTABLE selects /SUBSYSTEM:WINDOWS.
set_target_properties(cindro-sidebar PROPERTIES WIN32_EXECUTABLE TRUE)

enable_testing()
# Keep AOT test resources isolated from the app and their input paths below
# their own source directory (Qt 6.10 cachegen + Windows path requirements).
set(_runtime_test_source "${CMAKE_CURRENT_BINARY_DIR}/runtime-test-source")
file(MAKE_DIRECTORY "${_runtime_test_source}")
file(WRITE "${_runtime_test_source}/CMakeLists.txt" "include(\"${DESKTOP_DIR}/tests/runtime.cmake\")\n")
add_subdirectory("${_runtime_test_source}" "${CMAKE_CURRENT_BINARY_DIR}/runtime-tests")
