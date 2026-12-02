The user ran /watch-video {{ARGS}}

Parse {{ARGS}} as `<path-or-url> [question]`: the first whitespace-separated
token (or quoted chunk) is a local file path or a YouTube URL, and whatever
text follows it is the user's question about the video. If {{ARGS}} is a bare
path/URL with no trailing text, there is no explicit question.

Load and follow the "video" skill's workflow (video_info first, video_analyze
before frames for anything over 30s, then video_watch/video_detail as
needed) against that path-or-url. If the user asked a question, answer it
using what you extracted, citing timestamps. If they didn't, give a
structured summary instead: what the video is, its duration, and a short
timeline of the notable moments you found.
