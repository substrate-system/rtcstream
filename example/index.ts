import { render, type FunctionComponent } from 'preact'
import { useRef } from 'preact/hooks'
import { html } from 'htm/preact'
import { signal, batch, type Signal } from '@preact/signals'
import { S } from '@substrate-system/stream'
import { SubstrateInput } from '@substrate-system/input'
import { SubstrateButton } from '@substrate-system/button'
import { connect, type Connection, type Outgoing } from '../src/index.js'
import {
    type SignalMessage,
    type Signaling,
    fromWebSocket
} from '../src/signaling.js'
import { chunk } from '../src/util.js'
import { CLOSE } from '../relay/src/close-codes.js'
import { type Frame, CHUNK_SIZE, decode, frame } from './protocol.js'
import {
    type Entry,
    type Status,
    StatusLine,
    EntryView
} from './components.js'
import './style.css'

interface Incoming {
    key:number;
    name:string;
    mime:string;
    parts:BlobPart[];
    done:number;
}

// room = URI fragment (after the `#`)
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

const RETRY_MS = 2000
// The relay's base URL. Local dev talks to `wrangler dev` (`npm start`).
const RELAY_URL = (import.meta.env.VITE_RELAY_URL as string|undefined ||
    'http://localhost:8787').replace(/\/+$/, '')
// The relay's keepalive. It answers with a pong, and a socket that is
// silent for too long can lose its slot in the room.
const PING = JSON.stringify({ type: 'ping' })
const PING_MS = 20_000
// the most time to wait before rejoining after a restart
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
// copy's loop first, or the page joins the room twice.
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
run()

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
 * Connect, read until the peer leaves, then wait for the next peer.
 * Each attempt gets its ICE servers from the relay and its own
 * WebSocket to the room, so no stale signaling from an old connection
 * is read by the new one. A failure before open is shown, then the
 * next attempt starts.
 */
async function run () {
    for (;;) {
        // the page is going away, so do not invite another page
        if (leaving) return
        const current = attempt = new AbortController()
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

            conn = await connect({
                signaling: loopback(fromWebSocket(socket, {
                    filter: relayFilter({
                        // the relay admitted this socket to the room
                        onPong () {
                            if (status.value === 'open') return
                            batch(() => {
                                status.value = 'waiting'
                                errorText.value = null
                            })
                        },
                        // After open, a reloaded peer has its own new
                        // connection, so a new hello is not ours.
                        onRestart () {
                            if (!opened) current.abort()
                        }
                    })
                })),
                rtcConfig: { iceServers },
                signal: current.signal
            })
            opened = true
            writer = conn.writable.getWriter()
            batch(() => {
                status.value = 'open'
                errorText.value = null
            })

            await Promise.allSettled([receive(conn), conn.closed])
        } catch (err) {
            const closed = relay.closed
            if (closed?.code === CLOSE.BAD_ROOM) {
                batch(() => {
                    status.value = 'error'
                    errorText.value = 'A room name is 1 to 64 letters, ' +
                        'digits, "-" or "_". Change the URL hash.'
                })
                return
            }
            if (closed?.code === CLOSE.ROOM_FULL) {
                // retry, because one of the two may be a reloaded page
                // whose old socket has not left the room yet
                status.value = 'full'
                await sleep(RETRY_MS)
            } else if (closed || !current.signal.aborted) {
                batch(() => {
                    status.value = 'error'
                    errorText.value = closed ?
                        'Lost the connection to the relay (code ' +
                            closed.code + ')' :
                        String(err)
                })
                await sleep(RETRY_MS)
            } else if (!leaving) {
                // A restart sends a hello with a new nonce, which looks
                // like a restart to the other page if it is still
                // connecting. Wait a random moment, so two pages do not
                // restart each other in step.
                await sleep(Math.random() * RESTART_MS)
            }
        } finally {
            clearInterval(ping)
            ws?.close()
            conn = null
            writer = null
        }

        // The next attempt shows `waiting` once the relay admits it.
        if (status.value === 'open') status.value = 'waiting'
    }
}

function sleep (ms:number):Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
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
 * keepalive `pong` (calling `onPong`), keeps every signal message, and
 * calls `onRestart` when the other page starts over. A reloaded page
 * sends a `hello` with a new nonce, which `connect()` ignores once
 * roles are settled, so without this the attempt would wait for the
 * old page forever.
 */
function relayFilter ({ onPong, onRestart }:{
    onPong:() => void;
    onRestart:() => void;
}):(msg:unknown) => boolean {
    let peer:number|null = null
    return msg => {
        const m = msg as SignalMessage|{ type:'pong' }
        if (m.type === 'pong') {
            onPong()
            return false
        }
        if (m.type !== 'hello') return true
        if (peer !== null && m.nonce !== peer) onRestart()
        peer = m.nonce
        return true
    }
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
            add({ from: 'peer', text: f.text })
            break
        case 'file': {
            const key = add({
                from: 'peer',
                file: { name: f.name, size: f.size, done: 0 }
            })
            files.set(f.id, {
                key,
                name: f.name,
                mime: f.mime,
                parts: [],
                done: 0
            })
            break
        }
        case 'chunk': {
            const file = files.get(f.id)
            if (!file) break
            file.parts.push(f.bytes as Uint8Array<ArrayBuffer>)
            file.done += f.bytes.byteLength
            updateFile(file.key, { done: file.done })
            break
        }
        case 'file-end': {
            const file = files.get(f.id)
            if (!file) break
            files.delete(f.id)
            const blob = new Blob(file.parts, { type: file.mime })
            updateFile(file.key, { url: URL.createObjectURL(blob) })
            break
        }
    }
    return files
}

async function sendChat (text:string) {
    if (!writer) return
    try {
        await writer.write(JSON.stringify({ type: 'chat', text }))
        add({ from: 'me', text })
    } catch {
        // the peer left
        add({ from: 'me', text, failed: true })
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
        from: 'me',
        file: { name: file.name, size: file.size, done: 0 }
    })
    try {
        await writeFile(w, file, key)
    } catch {
        // the peer left
        updateFile(key, { failed: true })
    }
}

async function writeFile (
    w:WritableStreamDefaultWriter<Outgoing>,
    file:File,
    key:number
) {
    const id = nextFileId++
    await w.write(JSON.stringify({
        type: 'file',
        id,
        name: file.name,
        size: file.size,
        mime: file.type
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
            const { done: end, value } = await reader.read()
            if (end) break
            await w.write(value)
            done += value.byteLength - 4
            updateFile(key, { done })
        }
    } catch (err) {
        reader.cancel(err).catch(() => {})
        throw err
    }

    await w.write(JSON.stringify({ type: 'file-end', id }))
}
