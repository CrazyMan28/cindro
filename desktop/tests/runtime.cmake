# The production Bridge, relay and QML run together over real HTTP/WebSocket
# sockets. The HTTP fixture supplies desktop pixels without requiring a monitor.
set(_runtime_root "${CMAKE_CURRENT_LIST_DIR}/../..")
qt_add_executable(desktop_runtime_test
    "${CMAKE_CURRENT_LIST_DIR}/desktop_runtime_test.cpp"
    "${_runtime_root}/desktop/src/Bridge.cpp"
    "${_runtime_root}/desktop/src/Bridge.h"
    "${_runtime_root}/desktop/src/RemoteServer.cpp"
    "${_runtime_root}/desktop/src/FolderSync.cpp"
    "${_runtime_root}/core/src/ClientOutbox.cpp"
    "${_runtime_root}/daemon/src/DesktopRelay.cpp")
target_include_directories(desktop_runtime_test PRIVATE
    "${_runtime_root}/desktop/src" "${_runtime_root}/core/include" "${_runtime_root}/daemon/src")
target_link_libraries(desktop_runtime_test PRIVATE
    Qt6::Core Qt6::Gui Qt6::Quick Qt6::Qml Qt6::QuickControls2 Qt6::Network Qt6::WebSockets Qt6::Multimedia)
if(WIN32)
    target_compile_options(desktop_runtime_test PRIVATE ${FORCE_INCLUDE_FLAGS})
    target_link_libraries(desktop_runtime_test PRIVATE ${SODIUM_TARGET} iphlpapi)
else()
    target_link_libraries(desktop_runtime_test PRIVATE PkgConfig::SIDEBAR_SODIUM)
endif()
set(_runtime_qml)
set(_runtime_qml_dir "${CMAKE_CURRENT_BINARY_DIR}/runtime-qml")
if(WIN32)
    # Windows configures this test in a generated source directory under the
    # build tree. Qt 6.10 derives cachegen paths from the source directory;
    # leading ../ would produce a target_.. directory Windows cannot create.
    set(_runtime_qml_dir "${CMAKE_CURRENT_SOURCE_DIR}/qml")
endif()
foreach(_file BigView.qml BotDeskThumb.qml AgentPeek.qml BotFace.qml Seg.qml Btn.qml Icon.qml
        CindroComboBox.qml CindroPopup.qml CindroItemDelegate.qml CindroScrollBar.qml
        Tokens.qml Theme.qml Motion.qml FaceSpec.js FaceMotion.js Icons.js)
    set(_copy "${_runtime_qml_dir}/${_file}")
    configure_file("${_runtime_root}/desktop/qml/${_file}" "${_copy}" COPYONLY)
    set_source_files_properties("${_copy}" PROPERTIES QT_RESOURCE_ALIAS "${_file}")
    if(_file STREQUAL "Tokens.qml" OR _file STREQUAL "Theme.qml" OR _file STREQUAL "Motion.qml")
        set_source_files_properties("${_copy}" PROPERTIES QT_QML_SINGLETON_TYPE TRUE)
    endif()
    list(APPEND _runtime_qml "${_copy}")
endforeach()
qt_add_qml_module(desktop_runtime_test URI CindroSidebar VERSION 1.0
    OUTPUT_DIRECTORY "${CMAKE_CURRENT_BINARY_DIR}/runtime-module/CindroSidebar" QML_FILES ${_runtime_qml})
add_test(NAME desktop_runtime_test COMMAND desktop_runtime_test)
set_tests_properties(desktop_runtime_test PROPERTIES
    ENVIRONMENT "QT_QPA_PLATFORM=offscreen;QT_QUICK_BACKEND=software" TIMEOUT 90)
