"""The I/O the asyncio client uses (hand-written; ``capsulate/_sync/_io.py`` is its blocking twin)."""

import asyncio

import httpx

HttpClient = httpx.AsyncClient
Lock = asyncio.Lock
sleep = asyncio.sleep

__all__ = ["HttpClient", "Lock", "sleep"]
