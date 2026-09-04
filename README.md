Proof of concept for interactive console embedded in HTML build of Python documentation.

Pyodide console is added at bottom right of one of tutorial pages.

Copy button functionality is amended to run code in the Pyodide console.

Custom cross-origin isolation headers (hence the server script) are required
for the worker-backed console and its synchronous input channel.

How to run
==========

1. Run `python server.py` to start a local web server.
2. Open `http://localhost:8000/tutorial/introduction.html` in a web browser.
