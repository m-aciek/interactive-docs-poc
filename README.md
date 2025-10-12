Proof of concept for interactive console embedded in HTML build of Python documentation.

PyScript console is added at bottom right of one of tutorial pages.

Copy button functionality is amended to copy code to the PyScript console.

Custom headers (hence server script) [are required](https://docs.pyscript.net/2025.8.1/user-guide/workers/#http-headers)
for console to work.

Issues:
* Not supporting multi-line code input (i.e. while)

How to run
==========

1. Run `python server.py` to start a local web server.
2. Open `http://localhost:8000/tutorial/introduction.html` in a web browser.
