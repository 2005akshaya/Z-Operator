from uuid import uuid4

from starlette.websockets import WebSocket
from z_operator.api.routes.streams import ws_events


async def test_client_leaves_before_event_authentication() -> None:
    frames = iter([{"type": "websocket.connect"}, {"type": "websocket.disconnect", "code": 1006}])
    sent = []

    async def receive():
        return next(frames)

    async def send(message):
        sent.append(message["type"])

    socket = WebSocket({"type": "websocket", "headers": [], "query_string": b""}, receive, send)
    await ws_events(socket, uuid4())
    assert sent == ["websocket.accept"]
