#pragma once

// Small event-loop coroutine used by desktop provisioning. No worker thread,
// nested event loop or blocking process/network wait is involved.
#include <QTimer>
#include <coroutine>
#include <functional>
#include <utility>

namespace jarvis {
struct DesktopDelay {
    QObject *context;
    int milliseconds;
    bool await_ready() const noexcept { return false; }
    void await_suspend(std::coroutine_handle<> continuation) const {
        QTimer::singleShot(milliseconds, context, [continuation] { continuation.resume(); });
    }
    void await_resume() const noexcept {}
};

struct DesktopTask {
    struct promise_type {
        std::function<void()> finished;
        std::function<void()> failed;
        DesktopTask get_return_object() { return {std::coroutine_handle<promise_type>::from_promise(*this)}; }
        std::suspend_always initial_suspend() noexcept { return {}; }
        std::suspend_never final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { if (failed) failed(); }
        ~promise_type() { if (finished) finished(); }
    };
    std::coroutine_handle<promise_type> handle;
};
} // namespace jarvis
