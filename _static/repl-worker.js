import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.3/full/pyodide.mjs"

const initialization = new Promise(resolve => {
    addEventListener("message", function initialize(event) {
        if (event.data.type === "initialize") {
            removeEventListener("message", initialize)
            resolve(event.data.stdinBuffer)
        }
    })
})

const stdinBuffer = await initialization
const stdinState = new Int32Array(stdinBuffer, 0, 2)
const stdinData = new Uint8Array(stdinBuffer, 8)
const decoder = new TextDecoder()

function readStdin() {
    Atomics.store(stdinState, 0, 0)
    postMessage({ type: "stdin" })
    Atomics.wait(stdinState, 0, 0)
    const length = Atomics.load(stdinState, 1)
    // TextDecoder rejects views backed directly by SharedArrayBuffer.
    const input = Uint8Array.from(stdinData.subarray(0, length))
    return decoder.decode(input)
}

function write(stream, value) {
    postMessage({ type: stream, value: String(value) })
}

const pyodide = await loadPyodide()
const { BANNER, PyodideConsole, repr_shorten: reprShorten } =
    pyodide.pyimport("pyodide.console")
const pyconsole = PyodideConsole(pyodide.globals)

const namespace = pyodide.globals.get("dict")()
const awaitFuture = pyodide.runPython(
    `
import builtins
from pyodide.ffi import to_js

async def await_future(future):
    result = await future
    if result is not None:
        builtins._ = result
    return to_js([result], depth=1)

await_future
`,
    { globals: namespace },
)
namespace.destroy()

pyconsole.stdin_callback = readStdin
pyconsole.stdout_callback = value => write("stdout", value)
pyconsole.stderr_callback = value => write("stderr", value)

pyodide._api.on_fatal = error => {
    postMessage({ type: "fatal", value: String(error.message || error) })
}

postMessage({
    type: "ready",
    banner: `Welcome to Pyodide ${pyodide.version}\n${BANNER}`,
})

addEventListener("message", async event => {
    const { id, type, value } = event.data
    if (type === "clear") {
        pyconsole.buffer.clear()
        return
    }
    if (type !== "push") {
        return
    }

    let future
    let wrapped
    try {
        future = pyconsole.push(value.replace(/\u00a0/g, " "))
        const result = {
            type: "result",
            id,
            syntaxCheck: future.syntax_check,
            formattedError: String(future.formatted_error || ""),
            representation: null,
        }

        if (future.syntax_check === "complete") {
            wrapped = awaitFuture(future)
            const [output] = await wrapped
            if (output !== undefined) {
                result.representation = String(
                    reprShorten.callKwargs(output, {
                        separator: "\n<long output truncated>\n",
                    }),
                )
            }
            if (output instanceof pyodide.ffi.PyProxy) {
                output.destroy()
            }
        }

        postMessage(result)
    } catch (error) {
        if (error.constructor.name === "PythonError" && future) {
            postMessage({
                type: "result",
                id,
                syntaxCheck: future.syntax_check,
                formattedError: String(
                    future.formatted_error || error.message || error,
                ),
                representation: null,
            })
        } else {
            postMessage({
                type: "result",
                id,
                error: String(error.message || error),
            })
        }
    } finally {
        if (wrapped) {
            wrapped.destroy()
        }
        if (future) {
            future.destroy()
        }
    }
})
