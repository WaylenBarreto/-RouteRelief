import threading
import webbrowser
import uvicorn
from pathlib import Path

if __name__ == "__main__":
    if not Path("web/dist/index.html").is_file():
        raise SystemExit("Run npm --prefix web run build first.")
    threading.Timer(2, webbrowser.open, ["http://127.0.0.1:8000"]).start()
    uvicorn.run("backend.app:app", host="127.0.0.1", port=8000)
