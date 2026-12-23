"""Shared project lock for Windows and POSIX; byte zero stays locked until close."""
import os
from contextlib import contextmanager

@contextmanager
def exclusive(path):
    with path.open("a+b") as stream:
        if os.name=="nt":
            import msvcrt
            stream.seek(0)
            msvcrt.locking(stream.fileno(),msvcrt.LK_LOCK,1)
            try:
                yield
            finally:
                stream.seek(0)
                msvcrt.locking(stream.fileno(),msvcrt.LK_UNLCK,1)
        else:
            import fcntl
            fcntl.flock(stream,fcntl.LOCK_EX)
            yield
