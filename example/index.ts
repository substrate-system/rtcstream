import { type FunctionComponent, render } from 'preact'
import { html } from 'htm/preact'
import { useRef } from 'preact/hooks'
import { signal, batch } from '@preact/signals'
import { S } from '@substrate-system/stream'
// both modules define their custom element on import, so they are
// defined before the first render and adopt the markup Preact renders
import '@substrate-system/button'
import '@substrate-system/input'
import { connect, type Connection, type Outgoing } from '../src/index.js'
import {
    type SignalMessage,
    fromBroadcastChannel
} from '../src/signaling.js'
import { chunk } from '../src/util.js'
import {
    type Frame,
    CHUNK_SIZE,
    decode,
    encode,
    frame
} from './protocol.js'
import './style.css'
import { SPACE } from './constants.js'

type Status = 'waiting'|'open'|'error'

interface Entry {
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

interface Incoming {
    key:number;
    name:string;
    mime:string;
    parts:BlobPart[];
    done:number;
}

const room = decodeURIComponent(location.hash.slice(1)) || 'default'

const status = signal<Status>('waiting')
const errorText = signal<string|null>(null)
const entries = signal<Entry[]>([])

let conn:Connection|null = null
// aborts the current connection attempt, or the open connection
let attempt:AbortController|null = null
let leaving = false
let writer:WritableStreamDefaultWriter<Outgoing>|null = null
let nextKey = 0
let nextFileId = 0

function add (entry:Omit<Entry, 'key'>):number {
    const key = nextKey++
    entries.value = [...entries.value, { ...entry, key }]
    return key
}

type FileState = NonNullable<Entry['file']>

function updateFile (key:number, patch:Partial<FileState>) {
    entries.value = entries.value.map(e => {
        return (e.key === key && e.file) ?
            { ...e, file:{ ...e.file, ...patch } } :
            e
    })
}

const RETRY_MS = 2000
// the most time to wait before rejoining after a restart
const RESTART_MS = 1000

/**
 * Connect, read until the peer leaves, then wait for the next peer.
 * Each attempt gets its own `BroadcastChannel`, so no stale signaling
 * from an old connection is read by the new one. A failure before open
 * is shown, then the next attempt starts.
 */
async function run () {
    for (;;) {
        // the page is going away, so do not invite another tab
        if (leaving) return
        const bc = new BroadcastChannel('rtcstream:' + room)
        const current = attempt = new AbortController()
        let opened = false
        try {
            conn = await connect({
                signaling:fromBroadcastChannel(bc, {
                    // After open, a reloaded peer closes the channel, so
                    // a new hello is a third tab, and must not end this
                    // connection.
                    filter:watchRestart(() => {
                        if (!opened) current.abort()
                    })
                }),
                signal:current.signal
            })
            opened = true
            writer = conn.writable.getWriter()
            batch(() => {
                status.value = 'open'
                errorText.value = null
            })
            await Promise.allSettled([receive(conn), conn.closed])
        } catch (err) {
            if (!current.signal.aborted) {
                batch(() => {
                    status.value = 'error'
                    errorText.value = String(err)
                })
                await new Promise(resolve => setTimeout(resolve, RETRY_MS))
            } else if (!leaving) {
                // A restart sends a hello with a new nonce, which looks
                // like a restart to every other tab still connecting.
                // With three tabs in a room they would restart each
                // other without end, so wait a random moment first.
                await new Promise(resolve => {
                    setTimeout(resolve, Math.random() * RESTART_MS)
                })
            }
        } finally {
            bc.close()
            conn = null
            writer = null
        }
        status.value = 'waiting'
    }
}

/**
 * A signaling `filter` that keeps every message, and calls `onRestart`
 * when the other tab starts over. A reloaded tab sends a `hello` with a
 * new nonce, which `connect()` ignores once roles are settled, so
 * without this the attempt would wait for the old tab forever.
 */
function watchRestart (onRestart:() => void):(msg:unknown) => boolean {
    let peer:number|null = null
    return msg => {
        const m = msg as SignalMessage
        if (m.type !== 'hello') return true
        if (peer !== null && m.nonce !== peer) onRestart()
        peer = m.nonce
        return true
    }
}

/**
 * Decode incoming messages and reassemble file chunks.
 */
function receive (c:Connection):Promise<Map<number, Incoming>> {
    return S(c.readable)
        .map(decode)
        .filter(f => f !== null)
        .reduce((files, f) => onFrame(files, f!), new Map<number, Incoming>())
}

function onFrame (
    files:Map<number, Incoming>,
    f:Frame
):Map<number, Incoming> {
    switch (f.type) {
        case 'chat':
            add({ from:'peer', text:f.text })
            break
        case 'file': {
            const key = add({
                from:'peer',
                file:{ name:f.name, size:f.size, done:0 }
            })
            files.set(f.id, {
                key,
                name:f.name,
                mime:f.mime,
                parts:[],
                done:0
            })
            break
        }
        case 'chunk': {
            const file = files.get(f.id)
            if (!file) break
            file.parts.push(f.bytes as Uint8Array<ArrayBuffer>)
            file.done += f.bytes.byteLength
            updateFile(file.key, { done:file.done })
            break
        }
        case 'file-end': {
            const file = files.get(f.id)
            if (!file) break
            files.delete(f.id)
            const blob = new Blob(file.parts, { type:file.mime })
            updateFile(file.key, { url:URL.createObjectURL(blob) })
            break
        }
    }
    return files
}

async function sendChat (text:string) {
    if (!writer) return
    try {
        await writer.write(encode({ type:'chat', text }))
        add({ from:'me', text })
    } catch {
        // the peer left
        add({ from:'me', text, failed:true })
    }
}

/**
 * file.stream() -> chunk(...) -> framed binary messages -> writable.
 * Writes go through the shared writer, so chat keeps working while a
 * file is sending.
 */
async function sendFile (file:File) {
    const w = writer
    if (!w) return
    const key = add({
        from:'me',
        file:{ name:file.name, size:file.size, done:0 }
    })
    try {
        await writeFile(w, file, key)
    } catch {
        // the peer left
        updateFile(key, { failed:true })
    }
}

async function writeFile (
    w:WritableStreamDefaultWriter<Outgoing>,
    file:File,
    key:number
) {
    const id = nextFileId++
    await w.write(encode({
        type:'file',
        id,
        name:file.name,
        size:file.size,
        mime:file.type
    }))

    const frames = file.stream()
        .pipeThrough(chunk(CHUNK_SIZE))
        .pipeThrough(new TransformStream<unknown, Uint8Array>({
            transform (piece, controller) {
                controller.enqueue(frame(id, piece as Uint8Array))
            }
        }))

    let done = 0
    const reader = frames.getReader()
    try {
        for (;;) {
            const { done:end, value } = await reader.read()
            if (end) break
            await w.write(value)
            done += value.byteLength - 4
            updateFile(key, { done })
        }
    } catch (err) {
        reader.cancel(err).catch(() => {})
        throw err
    }

    await w.write(encode({ type:'file-end', id }))
}

function size (n:number):string {
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KiB'
    return (n / (1024 * 1024)).toFixed(1) + ' MiB'
}

const StatusLine:FunctionComponent = function () {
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

const EntryView:FunctionComponent<{ entry:Entry }> = function ({ entry }) {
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

const Example:FunctionComponent = function () {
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
            <${StatusLine} />
        </header>

        <ul class="messages">
            ${entries.value.map(e => html`
                <${EntryView} key=${e.key} entry=${e} />
            `)}
        </ul>

        <form class="chat" onSubmit=${onChat}>
            <substrate-input name="text" disabled=${!open}>
                <div class="substrate input text">
                    <input id="chat-text" autocomplete="off"
                        placeholder="Message" aria-label="Message" />
                </div>
            </substrate-input>
            <substrate-button>
                <button class="substrate-button btn" type="submit"
                    disabled=${!open}
                >
                    <span class="btn-content">Send</span>
                </button>
            </substrate-button>
        </form>

        <div class="file">
            <substrate-button>
                <button class="substrate-button btn" type="button"
                    disabled=${!open}
                    onClick=${() => fileInput.current?.click()}
                >
                    <span class="btn-content">Send a file</span>
                </button>
            </substrate-button>
            <input type="file" hidden ref=${fileInput}
                onChange=${onFile} />
        </div>
    </div>`
}

addEventListener('hashchange', () => location.reload())
addEventListener('pagehide', () => {
    leaving = true
    attempt?.abort()
})
// a page restored from the back-forward cache starts over
addEventListener('pageshow', ev => {
    if (ev.persisted) location.reload()
})

// An HMR update runs this module again in the same page. Stop this
// copy's loop first, or the page joins the room twice.
import.meta.hot?.dispose(() => {
    leaving = true
    attempt?.abort()
})

render(html`<${Example} />`, document.getElementById('root')!)
run()
