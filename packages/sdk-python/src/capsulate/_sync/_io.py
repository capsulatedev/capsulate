"""The I/O the blocking client uses (hand-written; ``capsulate/_async/_io.py`` is its asyncio twin)."""

import threading
import time

import httpx

HttpClient = httpx.Client
Lock = threading.Lock
sleep = time.sleep

__all__ = ["HttpClient", "Lock", "sleep"]
