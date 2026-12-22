"""Tabula Play as a site of its own: every variant, bots, analysis and games with friends, without the rest of Tabula.

    python play_site.py            then open http://127.0.0.1:8080

It needs only what requirements-play.txt lists: no GPU, no engines. Bots and analysis run in each visitor's own browser, so the
smallest free server is enough. Signing in with Google, to keep games and settings, is there once it has been set up
(engine/accounts.py). PUT_ONLINE.md has the steps for a free host.
"""
import os

from engine.accounts import from_env
from engine.play_server import site_app

app = site_app(from_env())

if __name__ == "__main__":
    import uvicorn
    hosted = bool(os.environ.get("PORT") or os.environ.get("RENDER"))
    uvicorn.run(app, host=os.environ.get("HOST", "0.0.0.0" if hosted else "127.0.0.1"), port=int(os.environ.get("PORT") or (10000 if hosted else 8080)),
                log_level="warning", proxy_headers=True, forwarded_allow_ips="*", ws_max_size=65536)
