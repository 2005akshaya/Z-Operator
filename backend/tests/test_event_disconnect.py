from collections.abc import MutableMapping
from typing import Any
from uuid import uuid4

from starlette.websockets import WebSocket
from z_operator.api.routes.streams import ws_events


async def test_client_leaves_before_event_authentication() -> None:
    frames: Any = iter([{"type": "websocket.connect"}, {"type": "websocket.disconnect", "code": 1006}])
    sent: list[str] = []

    async def receive() -> MutableMapping[str, Any]:
        frame: MutableMapping[str, Any] = next(frames)
        return frame

    async def send(message: MutableMapping[str, Any]) -> None:
        sent.append(str(message["type"]))

    socket = WebSocket({"type": "websocket", "headers": [], "query_string": b""}, receive, send)
    await ws_events(socket, uuid4())
    assert sent == ["websocket.accept"]
