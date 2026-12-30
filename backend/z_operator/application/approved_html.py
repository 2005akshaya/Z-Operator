"""Fetch one approved public HTML document without forwarding browser state."""
from __future__ import annotations

import asyncio
import ipaddress
import re
import socket

import httpx

from z_operator.application.local_browser import FixtureBrowserError

MAX_HTML = 1_500_000


def valid_origin(origin: str) -> bool:
    return (len(origin) <= 261 and bool(re.fullmatch(
        r"https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", origin
    )) and not origin.endswith((".local", ".internal", ".localhost", ".home.arpa")))


def valid_path(path: str) -> bool:
    return (len(path) <= 512 and bool(re.fullmatch(r"/[A-Za-z0-9._~/-]*", path))
            and "//" not in path and not {".", ".."}.intersection(path.split("/")))


async def fetch_html(origin: str, path: str) -> bytes:
    if not valid_origin(origin) or not valid_path(path):
        raise FixtureBrowserError("Use a public HTTPS origin and one approved page path.")
    host = origin.removeprefix("https://")
    answers = await asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    addresses = [ipaddress.ip_address(result[4][0]) for result in answers]
    # Reject mixed answers and transition networks. Connect to the checked IP only.
    if not addresses or any(
        not ip.is_global or ip.is_multicast or ip.is_reserved or ip.is_loopback or ip.is_link_local
        or (isinstance(ip, ipaddress.IPv6Address) and (
            ip.ipv4_mapped or ip.sixtofour or ip.teredo or ip not in ipaddress.IPv6Network("2000::/3")
        )) for ip in addresses
    ):
        raise FixtureBrowserError("Page address is outside public network scope.")
    address = min(addresses, key=lambda ip: ip.version)
    authority = str(address) if address.version == 4 else f"[{address}]"
    async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=8) as client:
        async with client.stream(
            "GET", f"https://{authority}{path}", extensions={"sni_hostname": host},
            headers={"Host": host, "Accept": "text/html", "Accept-Encoding": "identity"},
        ) as response:
            if response.status_code != 200:
                raise FixtureBrowserError("Use the final public page URL. Redirects and sign-in are unsupported.")
            if (response.headers.get("content-type", "").split(";")[0].strip().lower() != "text/html"
                    or response.headers.get("content-encoding", "identity").lower() != "identity"):
                raise FixtureBrowserError("Expected uncompressed HTML.")
            data = bytearray()
            async for chunk in response.aiter_raw():
                if len(data) + len(chunk) > MAX_HTML:
                    raise FixtureBrowserError("Page exceeds the HTML size limit.")
                data.extend(chunk)
            return bytes(data)
