import { type FunctionComponent } from 'preact'
import { html } from 'htm/preact'
import { useRef } from 'preact/hooks'
import { type Signal } from '@preact/signals'
import { SubstrateButton } from '@substrate-system/button'
import { SubstrateInput } from '@substrate-system/input'
import { SPACE } from './constants.js'

export type Status = 'waiting'|'open'|'error'

export interface Entry {
    key:number;
    from:'me'|'peer';
    text?:string;
    // a chat message that could not be sent
    failed?:boolean;
    file?:{
        name:string;
        size:number;
        done:number;
        url?:string;
        // the transfer stopped before the end
        failed?:boolean;
    };
}

export interface ExampleProps {
    room:string;
    status:Signal<Status>;
    errorText:Signal<string|null>;
    entries:Signal<Entry[]>;
    sendChat:(text:string) => void;
    sendFile:(file:File) => void;
}

export const Example:FunctionComponent<ExampleProps> = function ({
    room,
    status,
    errorText,
    entries,
    sendChat,
    sendFile
}) {
    const open = status.value === 'open'
    const fileInput = useRef<HTMLInputElement>(null)

    function onChat (ev:SubmitEvent) {
        ev.preventDefault()
        const form = ev.target as HTMLFormElement
        const input = form.elements.namedItem('text') as HTMLInputElement
        const text = input.value.trim()
        if (!text) return
        input.value = ''
        sendChat(text)
    }

    function onFile (ev:Event) {
        const input = ev.target as HTMLInputElement
        const file = input.files?.[0]
        input.value = ''
        if (file) sendFile(file)
    }

    // Preact renders the inner markup of the substrate elements, and the
    // elements adopt it. `disabled` goes on the inner `<button>`, because
    // `substrate-button` does not copy a host `disabled` that was set
    // before the button was appended.
    return html`<div class="demo">
        <header>
            <h1>rtcstream</h1>
            <p>
                Chat and send files between two tabs over a WebRTC data
                channel. The tabs find each other through a
                BroadcastChannel, so no server is involved.
            </p>
            <p>
                Room: <code>${room}</code>. The room is the URL hash.
                A room holds two tabs. Use a different hash, for example
                <code>#my-room</code>, to start another room.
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
        </div>
    </div>`
}

export const StatusLine:FunctionComponent<{
    status:Signal<Status>;
    errorText:Signal<string|null>;
}> = function ({ status, errorText }) {
    if (status.value === 'open') {
        return html`<p class="status open">Connected to the other tab.</p>`
    }
    if (status.value === 'error') {
        return html`<p class="status error">Error: ${errorText.value}</p>`
    }
    return html`<p class="status waiting">
        Waiting for a second tab. Open${SPACE}
        <a href=${location.href} target="_blank">this page</a>${SPACE}
        in another tab.
    </p>`
}

export const EntryView:FunctionComponent<{
    entry:Entry
}> = function ({ entry }) {
    const who = entry.from === 'me' ? 'You' : 'Peer'
    if (entry.file) {
        const f = entry.file
        const body = f.url ?
            html`<a href=${f.url} download=${f.name}>${f.name}</a>
                (${size(f.size)})` :
            f.failed ?
                html`${f.name}: stopped after ${size(f.done)} of
                    ${size(f.size)}` :
                html`${f.name}: ${size(f.done)} of ${size(f.size)}`
        return html`<li class=${entry.from}><b>${who}:</b> ${body}</li>`
    }
    return html`<li class=${entry.from}><b>${who}:</b> ${entry.text}
        ${entry.failed ? ' (not sent)' : ''}</li>`
}

function size (n:number):string {
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KiB'
    return (n / (1024 * 1024)).toFixed(1) + ' MiB'
}
