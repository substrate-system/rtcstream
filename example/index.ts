import { render, type FunctionComponent } from 'preact'
import { useRef } from 'preact/hooks'
import { html } from 'htm/preact'
import { signal, batch, type Signal } from '@preact/signals'
import { SubstrateInput } from '@substrate-system/input'
import { SubstrateButton } from '@substrate-system/button'
import type { Connection, Incoming, Outgoing } from '../src/index.js'
import { connect } from '../src/index.js'
import type { SignalMessage, Signaling } from '../src/signaling.js'
import { fromWebSocket } from '../src/signaling.js'
import { type FileEvent, sendFile as send, receiveFiles } from '../src/files.js'
import { CLOSE } from '../relay/src/close-codes.js'
import type { Entry, Status } from './components.js'
import { StatusLine, EntryView } from './components.js'
import './style.css'

// room = URI fragment (after the `#`)
const room = decodeURIComponent(location.hash.slice(1)) || 'default'
const status = signal<Status>('waiting')
const errorText = signal<string|null>(null)
const entries = signal<Entry[]>([])

// aborts the current connection attempt or the open connection
let attempt:AbortController|null = null
let leaving = false
let writer:WritableStreamDefaultWriter<Outgoing>|null = null
let nextKey = 0

const RETRY_MS = 2000

// Local dev talks to `wrangler dev` (`npm start`).
const RELAY_URL = (
    (import.meta.env.VITE_RELAY_URL as string|undefined) || 'http://localhost:8787'
).replace(/\/+$/, '')

// The relay's keepalive. It answers with a pong, and a socket that is
// silent for too long can lose its slot in the room.
const PING = JSON.stringify({ type: 'ping' })
const PING_MS = 20_000
// Max time to wait before rejoining after a restart or a close
const RESTART_MS = 1000

window.addEventListener('hashchange', () => location.reload())
window.addEventListener('pagehide', () => {
    leaving = true
    attempt?.abort()
})
// a page restored from the back-forward cache starts over
window.addEventListener('pageshow', ev => {
    if (ev.persisted) location.reload()
})

// An HMR update runs this module again in the same page. Stop this
// copy's `join()` first, or the page joins the room twice.
import.meta.hot?.dispose(() => {
    leaving = true
    attempt?.abort()
})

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
                Chat and send files between two pages over a WebRTC data
                channel. A small relay server introduces the two pages.
                Then chat and files go directly between them, through a
                TURN server only when there is no direct path.
            </p>
            <p>
                Room: <code>${room}</code>. The room is the URL hash.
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
        </div>
    </div>`
}

render(html`<${Example}
    room=${room}
    status=${status}
    errorText=${errorText}
    entries=${entries}
    sendChat=${sendChat}
    sendFile=${sendFile}
/>`, document.getElementById('root')!)
join()

function add (entry:Omit<Entry, 'key'>):number {
    const key = nextKey++
    entries.value = [...entries.value, { ...entry, key }]
    return key
}

type FileState = NonNullable<Entry['file']>

function updateFile (key:number, patch:Partial<FileState>) {
    entries.value = entries.value.map(e => {
        return (e.key === key && e.file) ?
            { ...e, file: { ...e.file, ...patch } } :
            e
    })
}

/**
 * Join the room: one `connect()` over a new relay socket. When the
 * attempt ends (the connection opened and closed, `connect()`
 * rejected, or the attempt was aborted), join again after a delay,
 * unless the page is leaving. A connection is single-use, so a new
 * peer means a new `connect()`.
 */
function join ():void {
    if (leaving) return
    const current = attempt = new AbortController()
    tryOnce(current).then(delay => {
        // The next attempt shows `waiting` once the relay admits it.
        if (status.value === 'open') status.value = 'waiting'
        if (delay !== null && !leaving) setTimeout(join, delay)
    })
}

/**
 * One attempt: get the ICE servers, open a socket to the room, connect
 * and use the connection until it ends. Returns how long to wait
 * before the next attempt, or `null` to stop.
 */
async function tryOnce (current:AbortController):Promise<number|null> {
    let ws:WebSocket|null = null
    let ping:ReturnType<typeof setInterval>|undefined
    let opened = false
    // how the relay socket closed, if it closed before open
    const relay:{ closed:CloseEvent|null } = { closed: null }

    try {
        const iceServers = await getIceServers(current.signal)
        const socket = ws = new WebSocket(roomUrl(room))
        socket.addEventListener('open', () => socket.send(PING))
        socket.addEventListener('close', ev => {
            if (opened) return
            relay.closed = ev
            current.abort()
        })
        ping = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) socket.send(PING)
        }, PING_MS)

        const c = await connect({
            signaling: loopback(fromWebSocket(socket, {
                filter: relayFilter
            })),
            rtcConfig: { iceServers },
            signal: current.signal
        })
        opened = true
        await use(c)
        // the peer left; wait a random moment, as after a restart
        return RESTART_MS * Math.random()
    } catch (err) {
        return onFail(err, relay.closed, current.signal)
    } finally {
        clearInterval(ping)
        ws?.close()
    }
}

/**
 * Use an open connection until it ends.
 */
async function use (c:Connection):Promise<void> {
    writer = c.writable.getWriter()
    batch(() => {
        status.value = 'open'
        errorText.value = null
    })
    try {
        await Promise.allSettled([receive(c), c.closed])
    } finally {
        writer = null
    }
}

/**
 * Show why an attempt failed, and return how long to wait before the
 * next one, or `null` to stop.
 */
function onFail (
    err:unknown,
    closed:CloseEvent|null,
    signal:AbortSignal
):number|null {
    if (closed?.code === CLOSE.BAD_ROOM) {
        batch(() => {
            status.value = 'error'
            errorText.value = 'A room name is 1 to 64 letters, ' +
                'digits, "-" or "_". Change the URL hash.'
        })
        return null
    }
    if (closed?.code === CLOSE.ROOM_FULL) {
        // retry, because one of the two may be a reloaded page whose
        // old socket has not left the room yet
        status.value = 'full'
        return RETRY_MS
    }
    if ((err as Error)?.name === 'PeerRestartError') {
        // Wait a random moment, so pages do not restart each other
        // in step.
        return RESTART_MS * Math.random()
    }
    if (closed || !signal.aborted) {
        batch(() => {
            status.value = 'error'
            errorText.value = closed ?
                'Lost the connection to the relay (code ' +
                    closed.code + ')' :
                String(err)
        })
        return RETRY_MS
    }
    // aborted: the page is leaving
    return null
}
// The last ICE server list and when it stops being reused. Each fetch
// makes the relay ask Cloudflare for a new TURN credential, so retries
// (a full room, a lost relay) reuse the list instead. The relay's TURN
// credentials last 2 hours; reusing a list for at most 1 hour leaves a
// connection made from it at least an hour of TURN.
const ICE_CACHE_MS = 60 * 60 * 1000
let iceCache:{ servers:RTCIceServer[], until:number }|null = null

/**
 * The ICE servers to use: Cloudflare STUN, plus short-lived TURN
 * credentials when the relay has them. Reuses a recent list.
 */
async function getIceServers (signal:AbortSignal):Promise<RTCIceServer[]> {
    if (iceCache && Date.now() < iceCache.until) return iceCache.servers
    const servers = await fetchIceServers(signal)
    iceCache = { servers, until: Date.now() + ICE_CACHE_MS }
    return servers
}

async function fetchIceServers (
    signal:AbortSignal
):Promise<RTCIceServer[]> {
    const res = await fetch(RELAY_URL + '/ice-servers', { signal })
        .catch(err => {
            if (signal.aborted) throw err
            throw new Error(`Cannot reach the relay at ${RELAY_URL}`)
        })
    if (!res.ok) {
        throw new Error(`The relay answered ${res.status} for ICE servers`)
    }
    return res.json()
}

/**
 * The relay's WebSocket URL for a room: `ws(s)://<relay>/<room>`.
 */
function roomUrl (name:string):string {
    return RELAY_URL.replace(/^http/, 'ws') + '/' + encodeURIComponent(name)
}

/**
 * A signaling `filter` for the relay socket. It drops the relay's
 * keepalive `pong`, which means the relay admitted this socket to the
 * room, and keeps every signal message.
 */
function relayFilter (msg:unknown):boolean {
    if ((msg as { type?:string }).type !== 'pong') return true
    if (status.value !== 'open') {
        batch(() => {
            status.value = 'waiting'
            errorText.value = null
        })
    }
    return false
}
/**
 * Deliver each mDNS `.local` host candidate the peer sends, and also a
 * `127.0.0.1` copy. Chrome hides local addresses behind `.local` names,
 * and some machines cannot resolve their own, so ICE never connects
 * between two browsers or profiles on one machine. Across machines the
 * copy only adds a candidate pair that fails.
 */
function loopback (s:Signaling):Signaling {
    const readable = s.readable.pipeThrough(
        new TransformStream<SignalMessage, SignalMessage>({
            transform (msg, controller) {
                controller.enqueue(msg)
                if (msg.type !== 'candidate' || !msg.candidate) return
                const line = msg.candidate.candidate
                const host = line?.match(/\S+\.local/)
                if (!line || !host) return
                controller.enqueue({
                    type: 'candidate',
                    candidate: {
                        ...msg.candidate,
                        candidate: line.replace(host[0], '127.0.0.1')
                    }
                })
            }
        })
    )
    return { readable, writable: s.writable }
}

/**
 * Read the connection until it ends: chat strings become entries, and
 * file events update file entries.
 */
function receive (c:Connection):Promise<void> {
    // transfer id -> entry key
    const keys = new Map<number, number>()
    const sink = new WritableStream<Incoming|FileEvent>({
        write (msg) {
            if (typeof msg === 'string') {
                add({ from: 'peer', text: msg })
                return
            }
            if (msg instanceof Uint8Array) return
            switch (msg.type) {
                case 'file':
                    keys.set(msg.id, add({
                        from: 'peer',
                        file: { name: msg.name, size: msg.size, done: 0 }
                    }))
                    break
                case 'progress':
                    update(msg.id, { done: msg.received })
                    break
                case 'complete':
                    update(msg.id, { url: URL.createObjectURL(msg.blob) })
                    keys.delete(msg.id)
                    break
                case 'error':
                    update(msg.id, { failed: true })
                    keys.delete(msg.id)
                    break
            }
        }
    })
    return c.readable.pipeThrough(receiveFiles()).pipeTo(sink)

    function update (id:number, patch:Partial<FileState>) {
        const key = keys.get(id)
        if (key !== undefined) updateFile(key, patch)
    }
}

async function sendChat (text:string) {
    if (!writer) return
    try {
        await writer.write(text)
        add({ from: 'me', text })
    } catch {
        // the peer left
        add({ from: 'me', text, failed: true })
    }
}

/**
 * Send a file through the shared writer, so chat keeps working while
 * the file is sending.
 */
async function sendFile (file:File) {
    const w = writer
    if (!w) return
    const key = add({
        from: 'me',
        file: { name: file.name, size: file.size, done: 0 }
    })
    try {
        await send(w, file, {
            onProgress: done => updateFile(key, { done })
        })
    } catch {
        // the peer left
        updateFile(key, { failed: true })
    }
}
