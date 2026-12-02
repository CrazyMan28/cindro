"""Keep an authorized local Windows pathname stable during native operations."""
from contextlib import ExitStack, contextmanager
from pathlib import Path
import sys


@contextmanager
def pinned_path(path: Path, *, directory: bool = False, single_link: bool = True):
    if sys.platform != "win32":
        yield
        return

    import win32con
    import win32file

    attributes_only = 0x0080  # FILE_READ_ATTRIBUTES
    open_reparse_point = 0x00200000
    backup_semantics = 0x02000000
    reparse_point = 0x400
    directory_attribute = 0x10
    anchor = Path(path.anchor)
    parts = [*reversed(path.parents), path]
    with ExitStack() as handles:
        for part in parts:
            if part == anchor:
                continue
            folder = part != path or directory
            share = win32con.FILE_SHARE_READ | (win32con.FILE_SHARE_WRITE if folder else 0)
            handle = win32file.CreateFile(str(part), attributes_only if folder else win32con.GENERIC_READ,
                share, None, win32con.OPEN_EXISTING, open_reparse_point | (backup_semantics if folder else 0), None)
            handles.callback(handle.Close)
            final_path = win32file.GetFinalPathNameByHandle(handle, 0)
            if final_path.startswith("\\\\?\\"):
                final_path = final_path[4:]
            info = win32file.GetFileInformationByHandle(handle)
            if (Path(final_path) != part or info[0] & reparse_point or bool(info[0] & directory_attribute) != folder or
                    (not folder and ((single_link and info[7] != 1) or win32file.GetFileType(handle) != 1))):
                raise PermissionError("The Windows pathname changed or contains a link or junction")
        yield
