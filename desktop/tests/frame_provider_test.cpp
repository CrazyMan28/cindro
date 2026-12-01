// E18.04: the FrameProvider serves several bots' frames at once (one slot each)
// next to the session's "agent" frame, and clearing one slot leaves the others.
#include "../src/FrameProvider.h"
#include <QBuffer>
#include <QGuiApplication>
#include <cstdio>

static QByteArray jpeg(QColor c, int w, int h)
{
    QImage img(w, h, QImage::Format_RGB32);
    img.fill(c);
    QByteArray out;
    QBuffer buf(&out);
    buf.open(QIODevice::WriteOnly);
    img.save(&buf, "JPEG");
    return out;
}

static int fails = 0;
#define CHECK(c) do { if (!(c)) { std::fprintf(stderr, "FAIL %s:%d %s\n", __FILE__, __LINE__, #c); ++fails; } } while (0)

int main(int argc, char **argv)
{
    QGuiApplication app(argc, argv);
    FrameProvider p;
    QSize sz;
    CHECK(p.setFrame(jpeg(Qt::red, 40, 30)));
    CHECK(p.setSlotFrame(QStringLiteral("bot/forge"), jpeg(Qt::green, 64, 40)));
    CHECK(p.setSlotFrame(QStringLiteral("bot/sage"), jpeg(Qt::blue, 80, 50)));
    CHECK(!p.setSlotFrame(QStringLiteral("bot/bad"), QByteArray("not a jpeg")));

    // two bots live at once, each its own image; the "?seq" query is ignored
    CHECK(p.requestImage(QStringLiteral("bot/forge?3"), &sz, QSize()).size() == QSize(64, 40));
    CHECK(p.requestImage(QStringLiteral("bot/sage?9"), &sz, QSize()).size() == QSize(80, 50));
    CHECK(p.requestImage(QStringLiteral("agent?1"), &sz, QSize()).size() == QSize(40, 30));
    const QRgb g = p.requestImage(QStringLiteral("bot/forge"), &sz, QSize()).pixel(5, 5);
    CHECK(qGreen(g) > 200 && qRed(g) < 60);

    // A sleeping bot's slot must never show the current chat's agent frame.
    p.clearSlot(QStringLiteral("bot/forge"));
    const QImage missingDesk = p.requestImage(QStringLiteral("bot/forge?4"), &sz, QSize());
    CHECK(missingDesk.size() == QSize(16, 16));
    CHECK(qAlpha(missingDesk.pixel(5, 5)) == 0);
    CHECK(p.requestImage(QStringLiteral("bot/sage"), &sz, QSize()).size() == QSize(80, 50));
    CHECK(p.requestImage(QStringLiteral("agent"), &sz, QSize()).size() == QSize(40, 30));

    std::printf(fails ? "frame_provider_test: %d failure(s)\n" : "frame_provider_test: ALL PASS\n", fails);
    return fails ? 1 : 0;
}
