"""Cookieless HTML-only transport for a single origin. Never retry an effect."""
import http.client
import ipaddress
import re
import socket
import ssl
from urllib.parse import urlsplit


def public_host(origin: str) -> str:
    host = urlsplit(origin).hostname
    if (not host or origin != f"https://{host}" or len(host) > 253
            or not re.fullmatch(r"(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}", host)
            or host.endswith((".local", ".localhost", ".internal", ".home", ".arpa"))):
        raise ValueError("Use a public HTTPS origin.")
    return host


def pin(host: str) -> str:
    answers = socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)
    addresses = [ipaddress.IPv4Address(entry[4][0]) for entry in answers]
    if not addresses or any(not ip.is_global or ip.is_multicast or ip.is_reserved for ip in addresses):
        raise ValueError("Non-public destination.")
    return str(addresses[0])


class Site:
    def __init__(self, origin: str):
        self.host = public_host(origin)
        self.address = pin(self.host)
        self.origin = origin

    def fetch(self, path: str, data: bytes | None = None) -> bytes:
        if not re.fullmatch(r"/[a-zA-Z0-9/_-]*", path) or "//" in path:
            raise ValueError("Unexpected path.")
        conn = http.client.HTTPSConnection(self.host, timeout=8)
        try:
            # Connect only to the validated numeric address and verify TLS for the original host.
            with socket.create_connection((self.address, 443), timeout=8) as raw:
                conn.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=self.host)
                headers = {"Accept": "text/html", "Accept-Encoding": "identity"}
                if data is not None:
                    headers.update({"Content-Type": "application/x-www-form-urlencoded", "Origin": self.origin})
                conn.request("GET" if data is None else "POST", path, data, headers)
                response = conn.getresponse()
                if (response.status not in (200, 201) or response.headers.get_content_type() != "text/html"
                        or response.getheader("Content-Encoding", "identity") != "identity"
                        or response.getheader("Content-Disposition")):
                    raise ValueError("Expected a direct HTML response.")
                html = response.read(1024 * 1024 + 1)
                if len(html) > 1024 * 1024:
                    raise ValueError("Page too large.")
                html.decode("utf-8")
                return html
        finally:
            conn.close()
