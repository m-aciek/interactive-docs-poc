const PRIMARY_PROMPT = ">>> "
const CONTINUATION_PROMPT = "... "
const STDIN_BUFFER_SIZE = 64 * 1024

const consoleElement = document.querySelector("#console")
const fitAddon = new FitAddon.FitAddon()
const terminal = new Terminal({
    convertEol: true,
    cursorBlink: true,
    cursorStyle: "block",
    lineHeight: 1.2,
    scrollback: 2_000,
    theme: {
        background: "#191a19",
        foreground: "#f5f2e7",
    },
})
terminal.loadAddon(fitAddon)
terminal.open(consoleElement)
fitAddon.fit()
terminal.focus()

addEventListener("resize", () => fitAddon.fit())

const stdinBuffer = new SharedArrayBuffer(STDIN_BUFFER_SIZE)
const stdinState = new Int32Array(stdinBuffer, 0, 2)
const stdinData = new Uint8Array(stdinBuffer, 8)
const encoder = new TextEncoder()
const worker = new Worker(new URL("./repl-worker.js", import.meta.url), {
    type: "module",
})

let nextRequestId = 0
const pendingRequests = new Map()
let rejectReady
let resolveReady
const ready = new Promise((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
})
let operation = Promise.resolve()
let prompt = PRIMARY_PROMPT
let buffer = ""
let cursorIndex = 0
let busy = true
let waitingForStdin = false

function writeError(value) {
    terminal.write(`\x1b[31m${String(value).trimEnd()}\x1b[0m\r\n`)
}

worker.addEventListener("message", event => {
    const data = event.data
    switch (data.type) {
        case "ready":
            terminal.writeln(data.banner)
            terminal.write(prompt)
            busy = false
            resolveReady()
            break
        case "stdout":
            terminal.write(data.value)
            break
        case "stderr":
            terminal.write(`\x1b[31m${data.value}\x1b[0m`)
            break
        case "stdin":
            waitingForStdin = true
            buffer = ""
            cursorIndex = 0
            break
        case "result": {
            const pending = pendingRequests.get(data.id)
            pendingRequests.delete(data.id)
            if (!pending) {
                break
            }
            if (data.error) {
                pending.reject(new Error(data.error))
            } else {
                pending.resolve(data)
            }
            break
        }
        case "fatal":
            writeError(`Pyodide suffered a fatal error: ${data.value}`)
            break
    }
})

worker.addEventListener("error", event => {
    const error = new Error(event.message || "Could not start Pyodide")
    rejectReady(error)
    writeError(error.message)
    for (const pending of pendingRequests.values()) {
        pending.reject(error)
    }
    pendingRequests.clear()
})

worker.postMessage({ type: "initialize", stdinBuffer })

function request(type, value) {
    const id = nextRequestId++
    const response = new Promise((resolve, reject) => {
        pendingRequests.set(id, { resolve, reject })
    })
    worker.postMessage({ id, type, value })
    return response
}

function enqueue(callback) {
    const result = operation.then(callback, callback)
    operation = result.catch(() => {})
    return result
}

function clearBuffer() {
    buffer = ""
    cursorIndex = 0
}

function refreshLine() {
    const left = prompt + buffer.slice(0, cursorIndex)
    const right = buffer.slice(cursorIndex)
    terminal.write(`\x1b[0G${left}\x1b[s${right}\x1b[0K\x1b[u`)
}

function setBuffer(value, index = value.length) {
    buffer = value
    cursorIndex = Math.max(0, Math.min(index, buffer.length))
    refreshLine()
}

function insertAtCursor(value) {
    setBuffer(
        buffer.slice(0, cursorIndex) + value + buffer.slice(cursorIndex),
        cursorIndex + value.length,
    )
}

async function executeLine(line) {
    const result = await request("push", line)
    switch (result.syntaxCheck) {
        case "incomplete":
            prompt = CONTINUATION_PROMPT
            break
        case "syntax-error":
            prompt = PRIMARY_PROMPT
            writeError(result.formattedError)
            break
        case "complete":
            prompt = PRIMARY_PROMPT
            if (result.formattedError) {
                writeError(result.formattedError)
            } else if (result.representation !== null) {
                terminal.writeln(result.representation)
            }
            break
        default:
            throw new Error(`Unexpected syntax status: ${result.syntaxCheck}`)
    }
    return result.syntaxCheck
}

function submitStdin() {
    let input = encoder.encode(`${buffer}\n`)
    terminal.write("\r\n")
    if (input.length > stdinData.length) {
        writeError("Input was truncated to fit the console input buffer")
        input = input.subarray(0, stdinData.length)
    }
    stdinData.set(input)
    Atomics.store(stdinState, 1, input.length)
    Atomics.store(stdinState, 0, 1)
    Atomics.notify(stdinState, 0)
    waitingForStdin = false
    clearBuffer()
}

async function process(code) {
    await ready
    return enqueue(async () => {
        busy = true
        try {
            let syntaxCheck = "complete"
            for (const line of code.split(/\r\n|\r|\n/)) {
                terminal.write(`${line}\r\n`)
                syntaxCheck = await executeLine(line)
                terminal.write(prompt)
            }
            if (syntaxCheck === "incomplete") {
                terminal.write("\r\n")
                await executeLine("")
                terminal.write(prompt)
            }
        } finally {
            busy = false
        }
    })
}

terminal.onData(data => {
    if (waitingForStdin) {
        if (data === "\r") {
            submitStdin()
        } else if (data === "\u007f") {
            if (buffer) {
                buffer = buffer.slice(0, -1)
                terminal.write("\b \b")
            }
        } else if (data && !data.startsWith("\x1b")) {
            const printable = data.replace(/[^\x20-\u{10ffff}]/gu, "")
            buffer += printable
            terminal.write(printable)
        }
        return
    }
    if (busy) {
        return
    }

    switch (data) {
        case "\r": {
            const line = buffer
            terminal.write("\r\n")
            clearBuffer()
            busy = true
            enqueue(async () => {
                await executeLine(line)
                terminal.write(prompt)
            }).finally(() => {
                busy = false
            })
            break
        }
        case "\u0003":
            worker.postMessage({ type: "clear" })
            clearBuffer()
            prompt = PRIMARY_PROMPT
            terminal.write("^C\r\nKeyboardInterrupt\r\n" + prompt)
            break
        case "\u007f":
            if (cursorIndex > 0) {
                setBuffer(
                    buffer.slice(0, cursorIndex - 1) +
                        buffer.slice(cursorIndex),
                    cursorIndex - 1,
                )
            }
            break
        case "\x1b[C":
            if (cursorIndex < buffer.length) {
                cursorIndex++
                refreshLine()
            }
            break
        case "\x1b[D":
            if (cursorIndex > 0) {
                cursorIndex--
                refreshLine()
            }
            break
        default:
            if (data && !data.startsWith("\x1b")) {
                insertAtCursor(data.replace(/\u00a0/g, " "))
            }
    }
})

Object.defineProperties(consoleElement, {
    process: { value: process },
    ready: { value: ready },
    terminal: { value: terminal },
})
