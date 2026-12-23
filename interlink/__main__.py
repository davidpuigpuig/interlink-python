"""Start the page: python -m interlink [--port 8000] [--no-browser]"""

import argparse
import threading
import webbrowser

from .server import app

parser = argparse.ArgumentParser(prog="interlink", description="Satellite visibility on a local web page.")
parser.add_argument("--port", type=int, default=8000)
parser.add_argument("--no-browser", action="store_true", help="do not open the page automatically")
options = parser.parse_args()

url = f"http://localhost:{options.port}"
print(f"Interlink is running at {url} (press Ctrl+C to stop)")
if not options.no_browser:
    threading.Timer(1.0, webbrowser.open, [url]).start()
app.run(host="127.0.0.1", port=options.port)
