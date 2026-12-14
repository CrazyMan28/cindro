# jarvis-core: C++20 static library shared by jarvisd and the desktop sidebar.
# Provides protocol types (Contracts A & B), SQLite SessionStore, the Brain
# interface + CodexBrain, the pure codex JSONL parser, and config loading.

cmake_minimum_required(VERSION 3.21)

# Allow building this directory standalone (e.g. for the parser ctest) as well
# as via the top-level superbuild.
if(NOT DEFINED PROJECT_NAME)
    project(jarvis_core LANGUAGES CXX)
endif()

set(CMAKE_AUTOMOC ON)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 REQUIRED COMPONENTS Core Sql WebSockets Network)

# libsodium (ed25519 device identity + signature verify) and libqrencode
# (pairing QR SVG) — both via pkg-config (no CMake config packages on Fedora).
find_package(PkgConfig REQUIRED)
pkg_check_modules(SODIUM REQUIRED IMPORTED_TARGET libsodium)
pkg_check_modules(QRENCODE REQUIRED IMPORTED_TARGET libqrencode)
# E10.03: ECDSA P-256 verification for phone approval proofs (libsodium has no P-256).
find_package(OpenSSL REQUIRED COMPONENTS Crypto)

# libsecret (freedesktop Secret Service client) — OPTIONAL: SecretCipher uses it
# to OS-protect secrets.json (see core/include/jarvis/SecretCipher.h), but a
# missing package must never hard-fail the configure step (older dev boxes /
# CI images that predate this feature). When absent, SecretCipher compiles a
# stub (available() == false) and SettingsStore falls back to today's
# plaintext+chmod-0600 secrets.json. bootstrap-install.sh and the CI image
# install libsecret-1-dev/libsecret-devel going forward.
pkg_check_modules(LIBSECRET QUIET IMPORTED_TARGET libsecret-1)

add_library(jarvis-core STATIC
    src/Protocol.cpp
    # E10.03/E10.08 approval proofs (OpenSSL P-256) + recovery PIN (Argon2id).
    src/ApprovalProof.cpp
    src/ApprovalKeyStore.cpp
    # E11 trust domains, kill switches, pre-change snapshots.
    src/SecurityStores.cpp
    # E09 intent envelope, security judge, constitution.
    src/Judge.cpp
    # E12 model-blind vault + browser profiles.
    src/VaultStore.cpp
    src/TeamStore.cpp
    src/ToolLabeler.cpp
    src/ToolStatus.cpp
    src/InternalMarkers.cpp
    src/Intelligence.cpp
    src/CodexAppServerBrain.cpp
    src/Proactive.cpp
    src/ProactiveLedger.cpp
    src/ConnectorBroker.cpp
    src/Modes.cpp
    src/ContextCompiler.cpp
    src/RecoveryPin.cpp
    src/Config.cpp
    # E44.01 admin vs engine control tokens (admin/admin_token vs control_token).
    src/ControlTokens.cpp
    src/SessionStore.cpp
    src/SettingsStore.cpp
    src/McpRegistry.cpp
    src/Connectors.cpp
    src/PluginRegistry.cpp
    src/PluginSigner.cpp
    src/PluginSandbox.cpp
    src/CodexParser.cpp
    src/CodexBrain.cpp
    src/ClaudeParser.cpp
    src/ClaudeBrain.cpp
    src/ApiBrain.cpp
    src/MemoryStore.cpp
    src/SkillStore.cpp
    src/HookStore.cpp
    # OS-backed at-rest protection for secrets.json (DPAPI on Windows, Secret
    # Service on Linux when available; see include/jarvis/SecretCipher.h).
    src/SecretCipher.cpp
    src/TrustPolicyStore.cpp
    # Phone-scoped capability policy ("what Cindro may do over the phone") —
    # ~/.config/jarvis/phone_policy.json, consulted by the daemon phone.mcp choke
    # point + the computer-use gate. Mirrors TrustPolicyStore's file conventions.
    src/PhonePolicyStore.cpp
    # Who may ring the user's phone and when (origin, policy, quiet hours, rate limits).
    src/PhoneCallGate.cpp
    # What a client may do through Core's phone bridge (phone.ws.send frames,
    # phone.http paths, phone.mcp refusals).
    src/PhoneBridgeRules.cpp
    src/AgentStore.cpp
    src/DeviceRegistry.cpp
    src/DeviceProvider.cpp
    src/PairingManager.cpp
    src/AuthChallengeStore.cpp
    src/FcmSender.cpp
    src/AgentDesktop.cpp
    src/WorkspaceRegistry.cpp
    src/FleetRouter.cpp
    src/DesktopPool.cpp
    src/DesktopLease.cpp
    src/FileBroker.cpp
    src/WorkspaceProcess.cpp
    src/WorkspaceRecipe.cpp
    src/DesktopWorkspace.cpp
    src/SyncManager.cpp
    src/VoiceService.cpp
    src/VoiceProvider.cpp
    # Cross-platform self-update: runs packaging/update.sh (Linux) /
    # windows/scripts/update.ps1 (Windows) and parses their check/apply JSON.
    src/Updater.cpp
    # Named cloned-voice library (record/upload, name, set-default) — the manifest
    # + reference clips under ~/.config/jarvis/voices/.
    src/VoiceLibrary.cpp
    # Wave 8 co-worker ops backend: scheduler (cron/at), audit log +
    # prompt-injection gate, desktop notifications.
    src/Scheduler.cpp
    src/AuditLog.cpp
    src/InjectionGuard.cpp
    src/ToolLoopGuard.cpp
    src/KanbanStore.cpp
    # Talker/worker records: jobs, steps, inbox, chat event queue, shared notes.
    src/JobStore.cpp
    src/ApprovalStore.cpp
    src/ActionStore.cpp
    src/EventLog.cpp
    src/ClientOutbox.cpp
    src/TaskRouter.cpp
    src/LendPolicyStore.cpp
    src/WorktreeManager.cpp
    src/ActionCanon.cpp
    src/PolicyEngine.cpp
    src/PolicyStore.cpp
    src/OsvAdvisory.cpp
    src/NotifyService.cpp
    # Live-widget viewer-lease registry (battery gating: a live widget only runs
    # while a desktop/phone viewer or a home-screen pin is watching it).
    src/WidgetLeaseRegistry.cpp
    src/WidgetSpec.cpp
    # File-backed CRUD for the TUI's custom (non-builtin) page layout — Jarvis
    # can add/edit/remove/reorder terminal pages via MCP without touching code.
    src/TuiLayoutStore.cpp
    # Self-authored slash commands (Markdown+frontmatter, mirrors SkillStore).
    src/CommandStore.cpp
    # Git actions behind the diff.* verbs (stage/revert/commit/open_pr) shared
    # by the desktop DiffReviewPanel and the TUI slash commands.
    src/GitOps.cpp
    # The daemon-owned surface manifest (ui.manifest.get) both frontends render
    # from — pages/commands/settings/status declared ONCE, custom pages merged.
    src/UiManifest.cpp
    # Pure parse/merge helpers for the dynamic model-discovery feature (codex
    # `debug models --bundled` + Anthropic /v1/models catalogs) — kept here so
    # they're unit-testable without a full ControlServer instance.
    src/ModelCatalog.cpp
    # Truthful bot-face state mapping (E01.04): real agent signals -> one of
    # design/face-spec.json "states", rules applied first-match-wins. Pure.
    src/BotFaceState.cpp
    # E06.01 versioned schema migrations for the jarvis.db stores.
    src/SchemaMigrator.cpp
    # E07: secret redaction (audit), sd_notify readiness/watchdog, emergency-stop latch.
    src/Redactor.cpp
    src/SdNotify.cpp
    src/EmergencyStop.cpp
    # Headers listed so AUTOMOC processes the Q_OBJECT types (Brain, CodexBrain),
    # generating their staticMetaObject + vtable into this static lib.
    include/jarvis/Protocol.h
    include/jarvis/Config.h
    include/jarvis/ControlTokens.h
    include/jarvis/DataPaths.h
    include/jarvis/SessionStore.h
    include/jarvis/SettingsStore.h
    include/jarvis/McpRegistry.h
    include/jarvis/Connectors.h
    include/jarvis/PluginRegistry.h
    include/jarvis/PluginSigner.h
    include/jarvis/PluginSandbox.h
    include/jarvis/CodexParser.h
    include/jarvis/Brain.h
    include/jarvis/CodexBrain.h
    include/jarvis/CodexAppServerBrain.h
    include/jarvis/ClaudeParser.h
    include/jarvis/ClaudeBrain.h
    include/jarvis/ApiBrain.h
    include/jarvis/MemoryStore.h
    include/jarvis/SkillStore.h
    include/jarvis/HookStore.h
    include/jarvis/SecretCipher.h
    include/jarvis/AgentStore.h
    include/jarvis/DeviceRegistry.h
    include/jarvis/PairingManager.h
    include/jarvis/AuthChallengeStore.h
    include/jarvis/FcmSender.h
    include/jarvis/AgentDesktop.h
    include/jarvis/VoiceService.h
    include/jarvis/VoiceProvider.h
    include/jarvis/Updater.h
    include/jarvis/VoiceLibrary.h
    include/jarvis/Scheduler.h
    include/jarvis/AuditLog.h
    include/jarvis/InjectionGuard.h
    include/jarvis/NotifyService.h
    include/jarvis/WidgetLeaseRegistry.h
    include/jarvis/SdNotify.h
)

target_include_directories(jarvis-core
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_link_libraries(jarvis-core
    PUBLIC
        Qt6::Core
        Qt6::Sql
        Qt6::WebSockets
        Qt6::Network
    PRIVATE
        PkgConfig::SODIUM
        PkgConfig::QRENCODE
        OpenSSL::Crypto
)

if(LIBSECRET_FOUND)
    target_link_libraries(jarvis-core PRIVATE PkgConfig::LIBSECRET)
    target_compile_definitions(jarvis-core PRIVATE JARVIS_HAVE_LIBSECRET)
else()
    message(WARNING "libsecret-1 not found — secrets.json will stay plaintext+chmod-0600 "
                     "on this build (install libsecret-1-dev/libsecret-devel to enable "
                     "OS-backed encryption via the Secret Service).")
endif()

target_compile_features(jarvis-core PUBLIC cxx_std_20)

# --- version stamp --------------------------------------------------------
# JARVIS_VERSION + JARVIS_GIT_SHA compile constants: the Updater compares the
# running SHA/version to `main`. All callers obtain this identity from Updater;
# only Updater.cpp consumes these macros. Keeping them on that source avoids
# recompiling every Core/daemon/test object when only the release stamp changes.
# The SHA is resolved at configure time ("unknown" outside a git checkout).
set(JARVIS_VERSION "0.12.0" CACHE STRING "Release version supplied by the packager")
execute_process(
    COMMAND git -C "${CMAKE_CURRENT_SOURCE_DIR}" rev-parse --short HEAD
    OUTPUT_VARIABLE JARVIS_GIT_SHA
    OUTPUT_STRIP_TRAILING_WHITESPACE
    ERROR_QUIET)
if(NOT JARVIS_GIT_SHA)
    set(JARVIS_GIT_SHA "unknown")
endif()
set_property(SOURCE src/Updater.cpp APPEND PROPERTY COMPILE_DEFINITIONS
    JARVIS_VERSION="${JARVIS_VERSION}"
    JARVIS_GIT_SHA="${JARVIS_GIT_SHA}")

# --- tests ----------------------------------------------------------------
enable_testing()

set(JARVIS_CODEX_SAMPLE
    "${CMAKE_CURRENT_SOURCE_DIR}/../spikes/codex_jsonl_sample.jsonl"
    CACHE FILEPATH "Codex JSONL sample fed to the parser test")

add_executable(codex_parser_test tests/codex_parser_test.cpp)
target_link_libraries(codex_parser_test PRIVATE jarvis-core Qt6::Core)
target_compile_definitions(codex_parser_test
    PRIVATE JARVIS_CODEX_SAMPLE="${JARVIS_CODEX_SAMPLE}")

add_test(NAME codex_parser_test
         COMMAND codex_parser_test "${JARVIS_CODEX_SAMPLE}")

# Contract C core: DeviceRegistry (ed25519 pair/verify/revoke) + PairingManager
# (6-digit code lifecycle + QR SVG). Links libsodium directly for keygen/sign.
add_executable(device_registry_test tests/device_registry_test.cpp)
target_link_libraries(device_registry_test
    PRIVATE jarvis-core Qt6::Core PkgConfig::SODIUM)

add_test(NAME device_registry_test COMMAND device_registry_test)

# 2FA + fingerprint cross-device unlock core: AuthChallengeStore lifecycle
# (create -> pending; approve -> approved + single-use; ttl expiry; deny;
# unknown id reports "expired"). Pure logic, no sockets. Links libsodium for the
# randombytes id mint.
add_executable(auth_challenge_test tests/auth_challenge_test.cpp)
target_link_libraries(auth_challenge_test
    PRIVATE jarvis-core Qt6::Core PkgConfig::SODIUM)
add_test(NAME auth_challenge_test COMMAND auth_challenge_test)

# Wave 5 intelligence backend tests.
# ClaudeBrain parser: captured `claude --output-format stream-json` sample +
# synthetic tool turn -> Contract B normalized sequence.
set(JARVIS_CLAUDE_SAMPLE
    "${CMAKE_CURRENT_SOURCE_DIR}/../spikes/claude_stream_json_sample.jsonl"
    CACHE FILEPATH "Claude stream-json sample fed to the parser test")

add_executable(claude_parser_test tests/claude_parser_test.cpp)
target_link_libraries(claude_parser_test PRIVATE jarvis-core Qt6::Core)
target_compile_definitions(claude_parser_test
    PRIVATE JARVIS_CLAUDE_SAMPLE="${JARVIS_CLAUDE_SAMPLE}")
add_test(NAME claude_parser_test
         COMMAND claude_parser_test "${JARVIS_CLAUDE_SAMPLE}")

# ClaudeBrain argv shape: asserts the prompt is an isolated trailing positional
# after `--` (guards the prior --add-dir variadic-swallow regression).
add_executable(claude_buildargs_test tests/claude_buildargs_test.cpp)
target_link_libraries(claude_buildargs_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME claude_buildargs_test COMMAND claude_buildargs_test)

# CodexBrain drive-mode argv: forces danger-full-access + approval_policy=never
# so codex can actually call MCP tools headless (coder path stays workspace-write).
add_executable(codex_buildargs_test tests/codex_buildargs_test.cpp)
target_link_libraries(codex_buildargs_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME codex_buildargs_test COMMAND codex_buildargs_test)

# ApiBrain function-calling (agentic tool) loop — PURE LOGIC of the OpenAI-
# compatible (openai/mistral/ollama) tool loop with no live engine: MCP
# tools/list -> OpenAI tools[] conversion, streamed tool_calls accumulation
# across fragmented SSE deltas -> a complete {id,name,arguments}, and
# finish_reason detection.
add_executable(api_brain_tools_test tests/api_brain_tools_test.cpp)
target_link_libraries(api_brain_tools_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME api_brain_tools_test COMMAND api_brain_tools_test)

add_executable(api_base_url_hook_test tests/api_base_url_hook_test.cpp)
target_link_libraries(api_base_url_hook_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME api_base_url_hook_test COMMAND api_base_url_hook_test)

# GitOps: the diff.* verb engine — stage/revert/commit roundtrip in a real
# temp git repo + path-containment guards (network-free; openPr fails at push).
add_executable(git_ops_test tests/git_ops_test.cpp)
target_link_libraries(git_ops_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME git_ops_test COMMAND git_ops_test)

# UiManifest: the shared surface contract — embedded-manifest shape validation
# (unique page ids, generic table pages carry verbs/columns) + custom merge.
add_executable(ui_manifest_test tests/ui_manifest_test.cpp)
target_link_libraries(ui_manifest_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME ui_manifest_test COMMAND ui_manifest_test)

# MemoryStore: add + FTS5 search + replace + remove roundtrip (temp DB).
add_executable(memory_store_test tests/memory_store_test.cpp)
target_link_libraries(memory_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME memory_store_test COMMAND memory_store_test)

# SessionStore: events_fts cross-session search (+context window, backfill,
# delete cleanup) and the goals/continuation columns (temp DB).
add_executable(session_store_test tests/session_store_test.cpp)
target_link_libraries(session_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME session_store_test COMMAND session_store_test)

# ToolLoopGuard: repeated identical tool-call detection thresholds (pure logic).
add_executable(tool_loop_guard_test tests/tool_loop_guard_test.cpp)
target_link_libraries(tool_loop_guard_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME tool_loop_guard_test COMMAND tool_loop_guard_test)

# BotFaceState (E01.04): one case per face-spec.json truthfulStates rule,
# priority order, the 30 s happy / 1 s surprised windows, and a drift check
# that the C++ state list + rule order equal design/face-spec.json (read at
# test time). Pure logic.
set(JARVIS_FACE_SPEC
    "${CMAKE_CURRENT_SOURCE_DIR}/../design/face-spec.json"
    CACHE FILEPATH "Bot face spec checked by bot_face_state_test")
add_executable(bot_face_state_test tests/bot_face_state_test.cpp)
target_link_libraries(bot_face_state_test PRIVATE jarvis-core Qt6::Core)
target_compile_definitions(bot_face_state_test
    PRIVATE JARVIS_FACE_SPEC="${JARVIS_FACE_SPEC}")
add_test(NAME bot_face_state_test
         COMMAND bot_face_state_test "${JARVIS_FACE_SPEC}")

# ModelCatalog: codex/claude live-catalog parse + merge (pure logic) — real
# response shapes pinned, fail-open on any mismatch.
add_executable(model_catalog_test tests/model_catalog_test.cpp)
target_link_libraries(model_catalog_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME model_catalog_test COMMAND model_catalog_test)

# KanbanStore: durable work queue — enqueue/claim/heartbeat/reclaim (temp DB).
# E06.02 TaskStore (the evolved work queue).
add_executable(task_store_test tests/task_store_test.cpp)
target_link_libraries(task_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME task_store_test COMMAND task_store_test)

add_executable(tool_status_test tests/tool_status_test.cpp)
target_link_libraries(tool_status_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME tool_status_test COMMAND tool_status_test)

add_executable(internal_markers_test tests/internal_markers_test.cpp)
target_link_libraries(internal_markers_test PRIVATE jarvis-core Qt6::Core)
# The header-registry check scans daemon/src and core/src for "[HEADER]" literals.
target_compile_definitions(internal_markers_test PRIVATE CINDRO_SOURCE_DIR="${CMAKE_SOURCE_DIR}")
add_test(NAME internal_markers_test COMMAND internal_markers_test)

add_executable(job_store_test tests/job_store_test.cpp)
target_link_libraries(job_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME job_store_test COMMAND job_store_test)

add_executable(kanban_store_test tests/kanban_store_test.cpp)
target_link_libraries(kanban_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME kanban_store_test COMMAND kanban_store_test)

# E06.01: schema_version + migration runner, legacy-schema fixtures adopted as
# baseline, transactional rollback of a failing step.
add_executable(schema_migrator_test tests/schema_migrator_test.cpp)
target_link_libraries(schema_migrator_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
target_compile_definitions(schema_migrator_test PRIVATE
    JARVIS_SOURCE_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures")
add_test(NAME schema_migrator_test COMMAND schema_migrator_test)

# E05.02/E05.03: persisted approvals (first-valid-wins) + global event log/idempotency.
add_executable(approval_store_test tests/approval_store_test.cpp)
target_link_libraries(approval_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME approval_store_test COMMAND approval_store_test)

add_executable(action_store_test tests/action_store_test.cpp)
target_link_libraries(action_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME action_store_test COMMAND action_store_test)

# E05.05 client outbox (held requests + since_seq cursor).
add_executable(client_outbox_test tests/client_outbox_test.cpp)
target_link_libraries(client_outbox_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME client_outbox_test COMMAND client_outbox_test)

# E06.04 TaskRouter: prototype routeWork cases + laptop-only Claude + dual boot.
add_executable(task_router_test tests/task_router_test.cpp)
target_link_libraries(task_router_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME task_router_test COMMAND task_router_test)

# E06.05 WorktreeManager locks.
add_executable(worktree_manager_test tests/worktree_manager_test.cpp)
target_link_libraries(worktree_manager_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME worktree_manager_test COMMAND worktree_manager_test)

# E08.01/E08.02 PolicyEngine precedence table + ActionCanon shared vectors.
add_executable(policy_engine_test tests/policy_engine_test.cpp)
target_link_libraries(policy_engine_test PRIVATE jarvis-core Qt6::Core)
target_compile_definitions(policy_engine_test PRIVATE
    JARVIS_SOURCE_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures")
add_test(NAME policy_engine_test COMMAND policy_engine_test)

# M3 E13: the team (bots, inboxes, links, holds) + tool activity labels
add_executable(team_store_test tests/team_store_test.cpp)
target_link_libraries(team_store_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
target_compile_definitions(team_store_test PRIVATE
    JARVIS_SOURCE_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures")
add_test(NAME team_store_test COMMAND team_store_test)

# M3 E14: model profiles, capabilities, usage ledger, admission controller
add_executable(intelligence_test tests/intelligence_test.cpp)
target_link_libraries(intelligence_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME intelligence_test COMMAND intelligence_test)
add_executable(codex_app_server_test tests/codex_app_server_test.cpp)
target_link_libraries(codex_app_server_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME codex_app_server_test COMMAND codex_app_server_test)
# M3 E15: event bus, notification router, briefings, proposals
add_executable(proactive_test tests/proactive_test.cpp)
target_link_libraries(proactive_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME proactive_test COMMAND proactive_test)

add_executable(proactive_ledger_test tests/proactive_ledger_test.cpp)
target_link_libraries(proactive_ledger_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME proactive_ledger_test COMMAND proactive_ledger_test)
# M3 E45: the connector broker
add_executable(connector_broker_test tests/connector_broker_test.cpp)
target_link_libraries(connector_broker_test PRIVATE jarvis-core Qt6::Core OpenSSL::Crypto)
add_test(NAME connector_broker_test COMMAND connector_broker_test)
# M3 E17: personal modes
add_executable(modes_test tests/modes_test.cpp)
target_link_libraries(modes_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME modes_test COMMAND modes_test)
# E08.11 negative test pack (injection, confused deputy, path escape, schema
# change, lost connectivity, delegation, direct CLI bypass).
add_executable(policy_negative_test tests/policy_negative_test.cpp)
target_link_libraries(policy_negative_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME policy_negative_test COMMAND policy_negative_test)
# E10.03/E10.08 approval proofs + recovery PIN.
add_executable(approval_proof_test tests/approval_proof_test.cpp)
target_link_libraries(approval_proof_test PRIVATE jarvis-core Qt6::Core OpenSSL::Crypto)
add_test(NAME approval_proof_test COMMAND approval_proof_test)
# E09 intent narrowing, judge parsing/egress, constitution.
add_executable(judge_test tests/judge_test.cpp)
target_link_libraries(judge_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME judge_test COMMAND judge_test)
add_executable(vault_store_test tests/vault_store_test.cpp)
target_link_libraries(vault_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME vault_store_test COMMAND vault_store_test)

# E07.01: audit hash chain (tamper detection), redaction, JSONL export/verify.
add_executable(audit_chain_test tests/audit_chain_test.cpp)
target_link_libraries(audit_chain_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME audit_chain_test COMMAND audit_chain_test)

# E07.01: secret redaction patterns.
add_executable(redactor_test tests/redactor_test.cpp)
target_link_libraries(redactor_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME redactor_test COMMAND redactor_test)

# E07.02: sd_notify datagrams (READY/WATCHDOG) over a real AF_UNIX socket.
add_executable(sd_notify_test tests/sd_notify_test.cpp)
target_link_libraries(sd_notify_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME sd_notify_test COMMAND sd_notify_test)

# E07.05: emergency-stop latch persistence (fail closed) + scheduler pause.
add_executable(emergency_stop_test tests/emergency_stop_test.cpp)
target_link_libraries(emergency_stop_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME emergency_stop_test COMMAND emergency_stop_test)

# OsvAdvisory: npx/uvx package extraction + offline fail-open (no live OSV).
add_executable(osv_advisory_test tests/osv_advisory_test.cpp)
target_link_libraries(osv_advisory_test PRIVATE jarvis-core Qt6::Core Qt6::Network)
add_test(NAME osv_advisory_test COMMAND osv_advisory_test)

# SkillStore: frontmatter parse + create (self-authoring) + invoke (template
# render) roundtrip (temp skills root).
add_executable(skill_store_test tests/skill_store_test.cpp)
target_link_libraries(skill_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME skill_store_test COMMAND skill_store_test)

# AgentStore: frontmatter parse + create (self-authoring) + list/get/read +
# overwrite-in-place + claude-format serialize + remove (temp agents root).
add_executable(agent_store_test tests/agent_store_test.cpp)
target_link_libraries(agent_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME agent_store_test COMMAND agent_store_test)

# VoiceProvider: provider enumeration always includes voxtral(available); a local
# provider with no binary/model gracefully falls back to voxtral (no crash); and
# SettingsStore round-trips stt_provider/tts_provider through saveConfig->load
# against a QTemporaryDir HOME (with bad values normalized to "voxtral").
add_executable(voice_provider_test tests/voice_provider_test.cpp)
target_link_libraries(voice_provider_test PRIVATE jarvis-core Qt6::Core Qt6::Network)
add_test(NAME voice_provider_test COMMAND voice_provider_test)

# VoiceLibrary: named cloned-voice manifest CRUD against a QTemporaryDir HOME —
# seed-from-disk (jarvice_ref.* -> "Jarvis" default), create/list/set-default,
# slug + create-or-replace by slug, removal repairs the default, raw (no-ffmpeg)
# storage, and clip-path resolution. Hermetic (raw .wav bytes; no ffmpeg/network).
# TrustPolicyStore (jarvis#71): CRUD persistence + the evaluation mirror of the
# engine's policy gate (most-specific-wins, tie->earliest, case-insensitive app
# globs, corrupt-file fail-open) against a QTemporaryDir root. Hermetic. Also
# replays the shared glob conformance fixture (trust-policy-glob-parity) that
# computer-use's Python test replays against policy.py's fnmatch.
set(JARVIS_TRUST_POLICY_VECTORS
    "${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures/trust_policy_vectors.json"
    CACHE FILEPATH "Shared glob conformance vectors fed to trust_policy_test")

add_executable(trust_policy_test tests/trust_policy_test.cpp)
target_link_libraries(trust_policy_test PRIVATE jarvis-core Qt6::Core)
target_compile_definitions(trust_policy_test
    PRIVATE JARVIS_TRUST_POLICY_VECTORS="${JARVIS_TRUST_POLICY_VECTORS}")
add_test(NAME trust_policy_test
         COMMAND trust_policy_test "${JARVIS_TRUST_POLICY_VECTORS}")

add_executable(voice_library_test tests/voice_library_test.cpp)
target_link_libraries(voice_library_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME voice_library_test COMMAND voice_library_test)

# PhonePolicyStore: phone-scoped capability policy — default seeding, load/save
# round-trip against a QTemporaryDir root, setValue validation (reject values
# outside a capability's choices + unknown capabilities), decisionForTool
# tool->capability mapping incl. the spend_money stricter-of rule, and a
# non-empty preambleClause when constrained. Hermetic.
add_executable(phone_policy_test tests/phone_policy_test.cpp)
target_link_libraries(phone_policy_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME phone_policy_test COMMAND phone_policy_test)

# PhoneCallGate: bot/proactive call rules (docs/PHONE_CALLS_PLAN.md).
add_executable(phone_call_gate_test tests/phone_call_gate_test.cpp)
target_link_libraries(phone_call_gate_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME phone_call_gate_test COMMAND phone_call_gate_test)

# PhoneBridgeRules: the phone.ws.send frame allow-list, the phone.http path
# allow-list and phone.mcp refusal mapping. Hermetic.
add_executable(phone_bridge_rules_test tests/phone_bridge_rules_test.cpp)
target_link_libraries(phone_bridge_rules_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME phone_bridge_rules_test COMMAND phone_bridge_rules_test)

# SettingsStore: auth-lock is ON by default (no-brick) on a FRESH config; the
# default + an explicit user OFF round-trip through saveConfig->load against a
# QTemporaryDir HOME (a config missing the key still reads ON).
add_executable(settings_store_test tests/settings_store_test.cpp)
target_link_libraries(settings_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME settings_store_test COMMAND settings_store_test)

# SecretCipher: protect/unprotect round-trip (when an OS backend is available
# on the test box), corrupt/empty-input handling, backendName() sanity.
# Environment-tolerant — passes with no keyring daemon too (see the test file).
add_executable(secret_cipher_test tests/secret_cipher_test.cpp)
target_link_libraries(secret_cipher_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME secret_cipher_test COMMAND secret_cipher_test)

# HookStore: Claude-Code-style lifecycle hooks — matcher routing, the
# exit-code/stdout block+inject protocol, and CRUD round-trip through
# hooks.json against a QTemporaryDir HOME (real hook scripts, hermetic).
add_executable(hook_store_test tests/hook_store_test.cpp)
target_link_libraries(hook_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME hook_store_test COMMAND hook_store_test)

# Wave 8 co-worker ops backend tests.
# Scheduler: cron / "every Nm" / "at HH:MM" next-run calculation + a temp-DB
# create/tick fire roundtrip.
add_executable(scheduler_test tests/scheduler_test.cpp)
target_link_libraries(scheduler_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME scheduler_test COMMAND scheduler_test)

# Google connectors framework: a connector row (stdio, disabled, env JSON) is
# stored + listed with name "google-calendar", enabled==false, env round-trips,
# and toJson() omits env/token. Pure store-level proof (mirrors memory_store_test).
add_executable(connectors_test tests/connectors_test.cpp)
target_link_libraries(connectors_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME connectors_test COMMAND connectors_test)

# InjectionGuard: a known-bad injection string flags risky; benign text does not.
add_executable(injection_guard_test tests/injection_guard_test.cpp)
target_link_libraries(injection_guard_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME injection_guard_test COMMAND injection_guard_test)

# WidgetLeaseRegistry: viewer-lease lifecycle (touch/TTL/clear/clearSource/wipe)
# that gates live-widget work for battery. Pure file-store proof (tmp dir).
add_executable(widget_lease_test tests/widget_lease_test.cpp)
target_link_libraries(widget_lease_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME widget_lease_test COMMAND widget_lease_test)

add_executable(chat_widget_test tests/chat_widget_test.cpp)
target_link_libraries(chat_widget_test PRIVATE jarvis-core)
add_test(NAME chat_widget_test COMMAND chat_widget_test)

# TuiLayoutStore: file-backed CRUD for the TUI's custom page layout —
# add/edit/remove/reorder + reserved-id guard + persistence across instances.
add_executable(tui_layout_store_test tests/tui_layout_store_test.cpp)
target_link_libraries(tui_layout_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME tui_layout_store_test COMMAND tui_layout_store_test)

add_executable(command_store_test tests/command_store_test.cpp)
target_link_libraries(command_store_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME command_store_test COMMAND command_store_test)

# Wave 7 plugin marketplace backend test.
# PluginSigner: sign a manifest+payload -> verify ok against a trusted key;
# a tampered manifest fails; an unknown signing key fails; the sandbox plan
# derives confinement from declared permissions. Links libsodium directly.
add_executable(plugin_sign_verify tests/plugin_sign_verify_test.cpp)
target_link_libraries(plugin_sign_verify
    PRIVATE jarvis-core Qt6::Core PkgConfig::SODIUM)
add_test(NAME plugin_sign_verify COMMAND plugin_sign_verify)

# Comprehensive HookStore test: all events, every matcher variant (exact/list/
# regex/star/empty), every block/inject protocol path (exit 2, decision:block,
# continue:false, permissionDecision:deny), multiple hooks/groups, timeout kill,
# non-fatal errors, CRUD round-trips, matchKey routing (tool/source/agent-type).
add_executable(hook_store_comprehensive_test
    tests/hook_store_comprehensive_test.cpp)
target_link_libraries(hook_store_comprehensive_test
    PRIVATE jarvis-core Qt6::Core)
add_test(NAME hook_store_comprehensive_test
         COMMAND hook_store_comprehensive_test)

# Updater PURE LOGIC: parse the platform script's check JSON {current,latest,
# behind} and the version/SHA compare (behind vs up-to-date), incl. null fields,
# the script-behind override, and runningSha fallback. No process/network.
add_executable(updater_test tests/updater_test.cpp)
target_link_libraries(updater_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME updater_test COMMAND updater_test)

# Comprehensive SettingsStore test: agent_mode/wake_notify/permission_level
# (plan/build/coworker, silent/ping/always, high/medium/low) + invalid->default
# normalisation, all persist via saveConfig+reload, UNRELATED config.toml keys
# preserved, defaults-when-absent, desktop PIN hashing not plaintext, API key
# set/clear + apiKeysSet().
add_executable(settings_modes_comprehensive_test
    tests/settings_modes_comprehensive_test.cpp)
target_link_libraries(settings_modes_comprehensive_test
    PRIVATE jarvis-core Qt6::Core)
add_test(NAME settings_modes_comprehensive_test
         COMMAND settings_modes_comprehensive_test)

# E44 (close today's bypass paths): admin vs engine control tokens + rotation of
# the pre-E44 single token, audit actor stamping/migration, the hook sandbox
# argv, and the done-when proof that a hook cannot write outside its allowed
# paths (a REAL bwrap run when bubblewrap is installed; fail-closed otherwise).
add_executable(e44_security_test tests/e44_security_test.cpp)
target_link_libraries(e44_security_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME e44_security_test COMMAND e44_security_test)

# E03.11: role=server launches Claude Code only through the pinned 2.1.112 guard;
# a missing guard refuses (no PATH fallback); clients are unchanged.
add_executable(server_claude_policy_test tests/server_claude_policy_test.cpp)
target_link_libraries(server_claude_policy_test PRIVATE jarvis-core Qt6::Core)
add_test(NAME server_claude_policy_test COMMAND server_claude_policy_test)

add_executable(memory_layers_test tests/memory_layers_test.cpp)
target_link_libraries(memory_layers_test PRIVATE jarvis-core Qt6::Core Qt6::Sql)
add_test(NAME memory_layers_test COMMAND memory_layers_test)

# E16.26: token benchmark on real session transcripts (not a ctest: needs input files)
add_executable(memory_bench tests/memory_bench.cpp)
target_link_libraries(memory_bench PRIVATE jarvis-core Qt6::Core)

if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    target_sources(jarvis-core PRIVATE src/DesktopResources.cpp)
    add_executable(desktop_resources_test tests/desktop_resources_test.cpp)
    target_link_libraries(desktop_resources_test PRIVATE jarvis-core)
    add_test(NAME desktop_resources_test COMMAND desktop_resources_test)

    add_executable(agent_desktop_test tests/agent_desktop_test.cpp)
    target_link_libraries(agent_desktop_test PRIVATE jarvis-core)
    add_test(NAME agent_desktop_test COMMAND agent_desktop_test)
endif()
add_executable(workspace_registry_test tests/workspace_registry_test.cpp)
target_link_libraries(workspace_registry_test PRIVATE jarvis-core)
add_test(NAME workspace_registry_test COMMAND workspace_registry_test)

add_executable(desktop_pool_test tests/desktop_pool_test.cpp)
target_link_libraries(desktop_pool_test PRIVATE jarvis-core)
add_test(NAME desktop_pool_test COMMAND desktop_pool_test)

add_executable(desktop_lease_test tests/desktop_lease_test.cpp)
target_link_libraries(desktop_lease_test PRIVATE jarvis-core)
add_test(NAME desktop_lease_test COMMAND desktop_lease_test)

add_executable(workspace_excludes_test tests/workspace_excludes_test.cpp)
target_link_libraries(workspace_excludes_test PRIVATE jarvis-core)
add_test(NAME workspace_excludes_test COMMAND workspace_excludes_test)
if(UNIX)
    add_executable(file_broker_test tests/file_broker_test.cpp)
    target_link_libraries(file_broker_test PRIVATE jarvis-core)
    add_test(NAME file_broker_test COMMAND file_broker_test)
endif()

if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    add_executable(desktop_workspace_test tests/desktop_workspace_test.cpp)
    target_link_libraries(desktop_workspace_test PRIVATE jarvis-core)
    add_test(NAME desktop_workspace_test COMMAND desktop_workspace_test)
    add_executable(workspace_process_test tests/workspace_process_test.cpp)
    target_link_libraries(workspace_process_test PRIVATE jarvis-core)
    add_test(NAME workspace_process_test COMMAND workspace_process_test)
    set_tests_properties(workspace_process_test PROPERTIES SKIP_RETURN_CODE 77)
    # I4: a CLI killed by a signal (bwrap reports 128 + N) reads as a plain sentence.
    add_executable(claude_crash_message_test tests/claude_crash_message_test.cpp)
    target_link_libraries(claude_crash_message_test PRIVATE jarvis-core Qt6::Core)
    add_test(NAME claude_crash_message_test COMMAND claude_crash_message_test)
endif()


add_executable(fleet_router_test tests/fleet_router_test.cpp)
target_link_libraries(fleet_router_test PRIVATE jarvis-core)
add_test(NAME fleet_router_test COMMAND fleet_router_test)
