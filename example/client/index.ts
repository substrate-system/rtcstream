import { render, type FunctionComponent } from 'preact'
import { useCallback, useRef } from 'preact/hooks'
import { html } from 'htm/preact'
import { SubstrateInput } from '@substrate-system/input'
import { SubstrateButton } from '@substrate-system/button'
import { StatusLine, EntryView, ConnInfoView, ConnDot } from './components.js'
import { State, type AppState } from './state.js'
import './style.css'

const state = State()

window.addEventListener('pagehide', () => State.leave(state))
// a page restored from the back-forward cache starts over
window.addEventListener('pageshow', ev => {
    if (ev.persisted) location.reload()
})

// An HMR update runs this module again in the same page. Stop this
// copy's `join()` first, or the page joins the room twice.
import.meta.hot?.dispose(() => State.leave(state))

const Example:FunctionComponent<{ state:AppState }> = function ({ state }) {
    const { room, status, errorText, entries } = state
    const open = status.value === 'open'
    const fileInput = useRef<HTMLInputElement>(null)

    const onChat = useCallback(function (ev:SubmitEvent) {
        ev.preventDefault()
        const form = ev.target as HTMLFormElement
        const input = form.elements.namedItem('text') as HTMLInputElement
        const text = input.value.trim()
        if (!text) return
        input.value = ''
        State.sendChat(state, text)
    }, [])

    const onFile = useCallback(() => function (ev:Event) {
        const input = ev.target as HTMLInputElement
        const file = input.files?.[0]
        input.value = ''
        if (file) State.sendFile(state, file)
    }, [])

    // Preact renders the inner markup of the substrate elements, and the
    // elements adopt it. `disabled` goes on the inner `<button>`, because
    // `substrate-button` does not copy a host `disabled` that was set
    // before the button was appended.
    return html`<div class="demo">
        <header>
            <h1>rtcstream</h1>
            <p>
                Chat and send files between two pages over a WebRTC data
                channel. A small relay server introduces the two pages.
                Chat and files go directly between them, or through a
                TURN server if there is no direct path.
            </p>
            <p>
                Room: <code>${room.value}</code>. The room is the URL hash.
                A room holds two pages, in any browsers on any devices.
                Use a different hash, for example <code>#my-room</code>,
                to start another room.
            </p>
            <${StatusLine} status=${status} errorText=${errorText} />
        </header>

        <ul class="messages">
            ${entries.value.map(e => html`
                <${EntryView} key=${e.key} entry=${e} />
            `)}
        </ul>

        <form class="chat" onSubmit=${onChat}>
            <${SubstrateInput.TAG} name="text" disabled=${!open}>
                <div class="substrate input text">
                    <input id="chat-text" autocomplete="off"
                        placeholder="Message" aria-label="Message" />
                </div>
            <//>
            <${SubstrateButton.TAG}>
                <button class="substrate-button btn" type="submit"
                    disabled=${!open}
                >
                    <span class="btn-content">Send</span>
                </button>
            <//>
        </form>

        <div class="file">
            <${SubstrateButton.TAG}>
                <button class="substrate-button btn" type="button"
                    disabled=${!open}
                    onClick=${() => fileInput.current?.click()}
                >
                    <span class="btn-content">Send a file</span>
                </button>
            <//>
            <input type="file" hidden ref=${fileInput} onChange=${onFile} />
            <${ConnDot} status=${status} info=${state.connInfo} />
        </div>

        <${ConnInfoView} info=${state.connInfo} />
    </div>`
}

render(html`<${Example} state=${state} />`, document.getElementById('root')!)

State.joinRoom(state)
