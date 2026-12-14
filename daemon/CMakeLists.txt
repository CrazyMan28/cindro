# jarvisd: the headless Jarvis daemon. Serves the Contract A control WebSocket,
# owns sessions + brains, and persists normalized events via jarvis-core.

cmake_minimum_required(VERSION 3.21)

if(NOT DEFINED PROJECT_NAME)
    project(jarvisd LANGUAGES CXX)
endif()

set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 REQUIRED COMPONENTS Core Gui Network Sql WebSockets)

# libsodium via pkg-config (no CMake config package shipped on Fedora).
find_package(PkgConfig REQUIRED)
pkg_check_modules(SODIUM REQUIRED IMPORTED_TARGET libsodium)

# When built standalone (not via the superbuild), pull in jarvis-core.
if(NOT TARGET jarvis-core)
    add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../core
                     ${CMAKE_CURRENT_BINARY_DIR}/jarvis-core-build)
endif()

add_executable(jarvisd
    src/main.cpp
    src/ControlServer.cpp
    src/ControlServerDesktopGateway.cpp
    src/ControlServerDesktopWorkers.cpp
    src/ControlServerTeam.cpp
    src/ControlServerIntel.cpp
    src/ControlServerReviewerModels.cpp
    src/ControlServerProactive.cpp
    src/ControlServerChief.cpp
    src/ControlServerConnectors.cpp
    src/ControlServerModes.cpp
    src/ControlServerUi.cpp
    src/ControlServerJobs.cpp
    src/ControlServerCodingWorkers.cpp
    src/ControlServerOnboarding.cpp
    src/ControlServerWidgets.cpp
    skills.qrc
    src/ControlServerPhoneIdentity.cpp
    src/ControlServerPhoneCalls.cpp
    src/ControlServerWorkspace.cpp
    src/DesktopRelay.cpp
    src/ControlServerDesktop.cpp
    src/ControlServerMemory.cpp
    src/ControlServerNativeTools.cpp
    src/ControlServerCoding.cpp
    src/ControlServerLocalWorkspace.cpp
    src/ControlServerGitHubCoding.cpp
    src/ControlServerActions.cpp
    src/ControlServerSecurity.cpp
    src/ControlServerSecurityApproval.cpp
    src/ControlServerDeviceProvider.cpp
    src/DeviceServer.cpp
)

target_link_libraries(jarvisd
    PRIVATE
        jarvis-core
        Qt6::Core
        Qt6::Gui
        Qt6::Network
        Qt6::Sql
        Qt6::WebSockets
        PkgConfig::SODIUM
)

target_compile_features(jarvisd PRIVATE cxx_std_20)

# E44 (close today's bypass paths) live ctest: spawns THIS jarvisd with an
# isolated HOME and checks the engine-token gate, audit actor, the approval
# registry (forged .answer files approve nothing), the take-over gate on the
# real-screen engine and the install approval. scripts/engine_token_gate.py is
# the Python twin for a running daemon.
if(BUILD_TESTING OR NOT DEFINED BUILD_TESTING)
    find_package(Qt6 REQUIRED COMPONENTS Core Network WebSockets)
    add_executable(engine_token_gate_test tests/engine_token_gate_test.cpp)
    target_link_libraries(engine_token_gate_test PRIVATE Qt6::Core Qt6::Network Qt6::WebSockets)
    target_compile_definitions(engine_token_gate_test PRIVATE
        JARVISD_BIN="$<TARGET_FILE:jarvisd>")
    add_dependencies(engine_token_gate_test jarvisd)
    add_test(NAME engine_token_gate_test COMMAND engine_token_gate_test)
    set_tests_properties(engine_token_gate_test PROPERTIES TIMEOUT 180)

    # F13 phone.ws.send live ctest: spawns THIS jarvisd against a fake
    # agent-phone server (one port: /ws plus HTTP) and checks the frames Core
    # writes on its ext-100 socket, the refusals, bridge_state, the phone.http
    # path allow-list and phone.mcp's phone_tool_error.
    add_executable(phone_ws_send_test tests/phone_ws_send_test.cpp)
    target_link_libraries(phone_ws_send_test PRIVATE Qt6::Core Qt6::Network Qt6::WebSockets)
    target_compile_definitions(phone_ws_send_test PRIVATE
        JARVISD_BIN="$<TARGET_FILE:jarvisd>")
    add_dependencies(phone_ws_send_test jarvisd)
    add_test(NAME phone_ws_send_test COMMAND phone_ws_send_test)
    set_tests_properties(phone_ws_send_test PROPERTIES TIMEOUT 120)
    if (CMAKE_SYSTEM_NAME STREQUAL "Linux")
        add_test(NAME server_worker_workspace_test COMMAND engine_token_gate_test --scoped-workers)
        set_tests_properties(server_worker_workspace_test PROPERTIES TIMEOUT 180)
    endif()
endif()
