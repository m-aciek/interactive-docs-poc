// Extract runnable text from the code block ignoring the
// prompts and output.
function getRunnableText(rootElement) {
    rootElement = rootElement.cloneNode(true)
    // tracebacks (.gt) contain bare text elements that
    // need to be removed
    const tracebacks = rootElement.querySelectorAll(".gt")
    for (const el of tracebacks) {
        while (
            el.nextSibling &&
            (el.nextSibling.nodeType !== Node.ELEMENT_NODE ||
                !el.nextSibling.matches(".gp, .go"))
        ) {
            el.nextSibling.remove()
        }
    }
    // Remove all elements with the "go" (Generic.Output),
    // "gp" (Generic.Prompt), or "gt" (Generic.Traceback) CSS class
    const elements = rootElement.querySelectorAll(".gp, .go, .gt")
    for (const el of elements) {
        el.remove()
    }
    return rootElement.innerText.trim()
}

function getTerminalCursorRow(terminal) {
    const buffer = terminal.buffer.active
    return buffer.baseY + buffer.cursorY
}

function waitForPrompt(terminal, previousRow) {
    return new Promise(resolve => {
        let listener
        const checkPrompt = () => {
            const buffer = terminal.buffer.active
            const row = getTerminalCursorRow(terminal)
            const bufferLine = buffer.getLine(row)
            const line = bufferLine ? bufferLine.translateToString(false) : ""
            if (
                row > previousRow &&
                (line.startsWith(">>> ") || line.startsWith("... "))
            ) {
                if (listener) {
                    listener.dispose()
                }
                resolve()
            }
        }
        listener = terminal.onWriteParsed(checkPrompt)
        checkPrompt()
    })
}

const loadCopyButton = () => {
    const button = document.createElement("button")
    button.classList.add("copybutton")
    button.type = "button"
    button.innerText = _("Run")
    button.title = _("Run code in console")

    const makeOnButtonClick = () => {
        // define the behavior of the button when it's clicked
        return async event => {
            const buttonEl = event.currentTarget
            const codeEl = buttonEl.nextElementSibling
            const myterm = document.querySelector("#console");
            const code = getRunnableText(codeEl);
            try {
                const terminal = myterm.terminal
                await waitForPrompt(terminal, -1)
                // The final blank line terminates compound statements in the REPL.
                for (const line of [...code.split("\n"), ""]) {
                    const previousRow = getTerminalCursorRow(terminal)
                    if (line) {
                        terminal.paste(line)
                    }
                    terminal.input("\r")
                    await waitForPrompt(terminal, previousRow)
                }
            } catch (e) {
                console.error(e.message)
            }
        }
    }

    const highlightedElements = document.querySelectorAll(
        ".highlight-python .highlight,"
        + ".highlight-python3 .highlight,"
        + ".highlight-pycon .highlight,"
        + ".highlight-pycon3 .highlight,"
        + ".highlight-default .highlight"
    )

    // create and add the button to all the code blocks that contain >>>
    highlightedElements.forEach(el => {
        el.style.position = "relative"

        // if we find a console prompt (.gp), prepend the (deeply cloned) button
        const clonedButton = button.cloneNode(true)
        // the onclick attribute is not cloned, set it on the new element
        clonedButton.onclick = makeOnButtonClick()
        el.prepend(clonedButton)
    })
}

if (document.readyState !== "loading") {
    loadCopyButton()
} else {
    document.addEventListener("DOMContentLoaded", loadCopyButton)
}
