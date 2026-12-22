"""The desktop app: its options, the page count, and who may quit it. (The Windows calls are not covered here.)"""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from desktop import options, server


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(options, "HOME", str(tmp_path))
    monkeypatch.setattr(options, "FILE", str(tmp_path / "options.json"))
    app = FastAPI()
    server.attach(app)
    return TestClient(app)


def test_options_survive_and_ignore_nonsense(client):
    h = {"X-Tabula": "1"}
    assert client.post("/api/app", json={"keep": True, "other": 1, "full": "no", "browser": "../x"}, headers=h).json()["options"] == {**options.DEFAULTS, "keep": True}
    assert options.load()["keep"] is True
    (open(options.FILE, "w")).write("not json")
    assert options.load() == options.DEFAULTS


def test_other_websites_are_kept_out(client):
    for path in ("/api/app", "/api/app/shortcuts", "/api/app/quit"):
        assert client.post(path, json={}).status_code == 403


def test_pages_are_counted(client):
    with client.websocket_connect("/ws/here"):
        assert client.get("/api/app").json()["pages"] == 1
        with client.websocket_connect("/ws/here"):
            assert client.get("/api/app").json()["pages"] == 2
    assert client.get("/api/app").json()["pages"] == 0


def test_quit_only_from_the_app(client, monkeypatch):
    assert client.post("/api/app/quit", headers={"X-Tabula": "1"}).status_code == 409
