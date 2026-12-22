"""The server's side of the desktop app: how many Tabula pages are open, the app's options, shortcuts and quitting.

A page says "I am here" with a socket (/ws/here) that stays open as long as the page does. The launcher asks for the
count, so Tabula stops by itself when its last page is closed and never while one is still open."""
import asyncio
import os

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from . import options

IN_APP = os.environ.get("TABULA_APP") == "1"
_PAGES = set()
_SERVER = {"uvicorn": None}


def serve(host: str, port: int):
    """uvicorn with a way out: /api/app/quit ends it properly."""
    import uvicorn
    s = uvicorn.Server(uvicorn.Config("server:app", host=host, port=port, log_level="warning", timeout_graceful_shutdown=2))
    _SERVER["uvicorn"] = s
    s.run()


def _state() -> dict:
    from . import win
    return {"name": "Tabula", "app": IN_APP, "pages": len(_PAGES), "windows": win.HERE, "options": options.load(),
            "shortcuts": win.shortcuts() if win.HERE else [],
            "browsers": [[k, v[0]] for k, v in win.browsers().items()] if win.HERE else [], "auto": win.browser()[1] if win.HERE else ""}


def _own(request: Request) -> bool:
    # Another website can send a plain POST to 127.0.0.1, but not with a header of its own. So this keeps them out.
    return request.headers.get("x-tabula") == "1"


def attach(app: FastAPI):
    @app.get("/api/app")
    def app_state():
        return _state()

    @app.websocket("/ws/here")
    async def here(ws: WebSocket):
        await ws.accept()
        _PAGES.add(ws)
        try:
            while True:
                await ws.receive_text()
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            _PAGES.discard(ws)

    @app.post("/api/app")
    async def app_options(request: Request):
        if not _own(request):
            return JSONResponse({"error": "not allowed"}, status_code=403)
        options.save(await request.json())
        return _state()

    @app.post("/api/app/shortcuts")
    async def app_shortcuts(request: Request):
        if not _own(request):
            return JSONResponse({"error": "not allowed"}, status_code=403)
        from . import win
        if not win.HERE:
            return JSONResponse({"error": "Shortcuts are made on Windows only."}, status_code=400)
        on = bool((await request.json()).get("on"))
        try:
            await asyncio.to_thread(win.add_shortcuts if on else win.remove_shortcuts)
        except OSError as e:
            return JSONResponse({"error": f"Windows did not allow it: {e}"}, status_code=500)
        return _state()

    @app.post("/api/app/quit")
    async def app_quit(request: Request):
        if not _own(request):
            return JSONResponse({"error": "not allowed"}, status_code=403)
        s = _SERVER["uvicorn"]
        if not IN_APP or s is None:
            return JSONResponse({"error": "Tabula was started with serve.bat. Close that window to stop it."}, status_code=409)
        asyncio.get_running_loop().call_later(0.3, lambda: setattr(s, "should_exit", True))
        return {"ok": True}
