"""Tabula Play as a site of its own: every variant, bots, analysis and games with friends, without the rest of Tabula.

    python play_site.py            then open http://127.0.0.1:8080

It needs only fastapi, uvicorn, websockets and python-chess (requirements-play.txt): no GPU, no engines, no database. Bots and
analysis run in each visitor's own browser, so the smallest free server is enough. PUT_ONLINE.md has the steps for a free host.
"""
import os

from engine.play_server import site_app

app = site_app()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.environ.get("HOST", "0.0.0.0" if os.environ.get("PORT") else "127.0.0.1"), port=int(os.environ.get("PORT", "8080")),
                log_level="warning", proxy_headers=True, forwarded_allow_ips="*", ws_max_size=65536)
