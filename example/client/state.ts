import { signal, batch, type Signal } from '@preact/signals'
import type { Connection, Incoming, Outgoing } from '../../src/index.js'
import { connect } from '../../src/index.js'
import type { SignalMessage, Signaling } from '../../src/signaling.js'
import { type FileEvent, sendFile as send, receiveFiles } from '../../src/files.js'
import {
    CLOSE,
    fetchIceServers,
    relaySignaling
} from '../../src/relay/index.js'
import { type ConnInfo, readConnInfo } from './conn-info.js'

export type Status = 'waiting'|'open'|'error'|'full'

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

export type FileState = NonNullable<Entry['file']>

export interface AppState {
    room:Signal<string>;
    status:Signal<Status>;
    errorText:Signal<string|null>;
    entries:Signal<Entry[]>;
    // how the open connection's packets travel, `null` when not open
    connInfo:Signal<ConnInfo|null>;
    // Connection plumbing, not rendered. It lives on the state object,
    // not in this module, because an HMR update makes a new state
    // without running this module again.
    // aborts the current connection attempt or the open connection
    attempt:AbortController|null;
    leaving:boolean;
    writer:WritableStreamDefaultWriter<Outgoing>|null;
}

const RETRY_MS = 2000

// How often to read the open connection's stats
const STATS_MS = 2000

// Local dev talks to `wrangler dev` (`npm start`).
const RELAY_URL = (import.meta.env.VITE_RELAY_URL || 'http://localhost:8787')
    .replace(/\/+$/, '')

// Max time to wait before rejoining after a restart or a close
const RESTART_MS = 1000

let nextKey = 0

/**
 * Create the app state. The room comes from the URL hash; a new hash
 * means a new room, so the page reloads.
 */
export function State ():AppState {
    const state:AppState = {
        room: signal<string>(State.matchRoom(location.hash)),
        status: signal<Status>('waiting'),
        errorText: signal<string|null>(null),
        entries: signal<Entry[]>([]),
        connInfo: signal<ConnInfo|null>(null),
        attempt: null,
        leaving: false,
        writer: null
    }

    window.addEventListener('hashchange', () => location.reload())

    return state
}

/**
 * Route matching: the room is the URI fragment (after the `#`).
 */
State.matchRoom = function (hash:string):string {
    return decodeURIComponent(hash.slice(1)) || 'default'
}

/**
 * Add an entry, and return its key.
 */
State.add = function (
    state:AppState,
    entry:Omit<Entry, 'key'>
):number {
    const key = nextKey++
    state.entries.value = [...state.entries.value, { ...entry, key }]
    return key
}

State.updateFile = function (
    state:AppState,
    key:number,
    patch:Partial<FileState>
):void {
    state.entries.value = state.entries.value.map(e => {
        return (e.key === key && e.file) ?
            { ...e, file: { ...e.file, ...patch } } :
            e
    })
}

State.open = function (state:AppState):void {
    batch(() => {
        state.status.value = 'open'
        state.errorText.value = null
    })
}

State.waiting = function (state:AppState):void {
    batch(() => {
        state.status.value = 'waiting'
        state.errorText.value = null
    })
}

State.full = function (state:AppState):void {
    state.status.value = 'full'
}

State.error = function (state:AppState, text:string):void {
    batch(() => {
        state.status.value = 'error'
        state.errorText.value = text
    })
}

/**
 * Join the room
 * One `connect()` over a new relay socket
 */
State.joinRoom = function (state:AppState):void {
    if (state.leaving) return
    const current = state.attempt = new AbortController()
    tryOnce(state, current).then(delay => {
        // The next attempt shows `waiting` once the relay admits it.
        if (state.status.value === 'open') {
            state.status.value = 'waiting'
        }

        if (delay !== null && !state.leaving) {
            setTimeout(() => State.joinRoom(state), delay)
        }
    })
}

/**
 * Stop for good: abort the current attempt or connection, and do not
 * join again.
 */
State.leave = function (state:AppState):void {
    state.leaving = true
    state.attempt?.abort()
}

State.sendChat = async function (
    state:AppState,
    text:string
):Promise<void> {
    const w = state.writer
    if (!w) return
    try {
        await w.write(text)
        State.add(state, { from: 'me', text })
    } catch {
        // the peer left
        State.add(state, { from: 'me', text, failed: true })
    }
}

/**
 * Send a file through the shared writer, so chat keeps working while
 * the file is sending.
 */
State.sendFile = async function (
    state:AppState,
    file:File
):Promise<void> {
    const w = state.writer
    if (!w) return
    const key = State.add(state, {
        from: 'me',
        file: { name: file.name, size: file.size, done: 0 }
    })
    try {
        await send(w, file, {
            onProgress: done => State.updateFile(state, key, { done })
        })
    } catch {
        // the peer left
        State.updateFile(state, key, { failed: true })
    }
}

/**
 * One attempt: get the ICE servers, open a socket to the room, connect
 * and use the connection until it ends. Returns how long to wait
 * before the next attempt, or `null` to stop.
 */
async function tryOnce (
    state:AppState,
    current:AbortController
):Promise<number|null> {
    let ws:WebSocket|null = null

    try {
        const iceServers = await getIceServers(current.signal)
        ws = new WebSocket(roomUrl(state.room.value))
        // keeps the socket's slot in the room until the socket closes
        const relay = relaySignaling(ws)
        relay.admitted.then(() => {
            if (state.status.value !== 'open') State.waiting(state)
        }, () => {
            // `connect()` rejects with the same error
        })

        const c = await connect({
            signaling: loopback(relay),
            rtcConfig: { iceServers },
            signal: current.signal
        })
        await use(state, c)
        // the peer left; wait a random moment, as after a restart
        return RESTART_MS * Math.random()
    } catch (err) {
        return onFail(state, err, current.signal)
    } finally {
        ws?.close()
    }
}

/**
 * Use an open connection until it ends.
 */
async function use (state:AppState, c:Connection):Promise<void> {
    state.writer = c.writable.getWriter()
    State.open(state)

    // Read the stats again and again, because the candidate pair in
    // use can change, and to show the round trip time and byte counts.
    let stopped = false
    const poll = () => {
        readConnInfo(c.pc).then(info => {
            if (!stopped) state.connInfo.value = info
        }, () => {
            // the peer connection closed
        })
    }
    poll()
    const timer = setInterval(poll, STATS_MS)

    try {
        await Promise.allSettled([receive(state, c), c.closed])
    } finally {
        stopped = true
        clearInterval(timer)
        state.writer = null
        state.connInfo.value = null
    }
}

/**
 * Show why an attempt failed, and return how long to wait before the
 * next one, or `null` to stop.
 */
function onFail (
    state:AppState,
    err:unknown,
    signal:AbortSignal
):number|null {
    const { name, code } = err as { name?:string; code?:number }
    const refused = name === 'RelayRefusedError'
    if (refused && code === CLOSE.BAD_ROOM) {
        State.error(state, 'A room name is 1 to 64 letters, ' +
            'digits, "-" or "_". Change the URL hash.')
        return null
    }
    if (refused && code === CLOSE.ROOM_FULL) {
        // retry, because one of the two may be a reloaded page whose
        // old socket has not left the room yet
        State.full(state)
        return RETRY_MS
    }
    if (name === 'PeerRestartError') {
        // Wait a random moment, so pages do not restart each other
        // in step.
        return RESTART_MS * Math.random()
    }
    // aborted: the page is leaving
    if (signal.aborted) return null
    // A socket close code is 1000 or more. The legacy `code` of a
    // `DOMException` is far below that.
    State.error(state, (code && code >= 1000) ?
        'Lost the connection to the relay (code ' + code + ')' :
        String(err))
    return RETRY_MS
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
    const url = RELAY_URL + '/ice-servers'
    const servers = await fetchIceServers(url, { signal }).catch(err => {
        // `fetch` rejects with a TypeError when it gets no answer
        if (!(err instanceof TypeError)) throw err
        throw new Error(`Cannot reach the relay at ${RELAY_URL}`)
    })
    iceCache = { servers, until: Date.now() + ICE_CACHE_MS }
    return servers
}

/**
 * The relay's WebSocket URL for a room: `ws(s)://<relay>/<room>`.
 */
function roomUrl (name:string):string {
    return RELAY_URL.replace(/^http/, 'ws') + '/' + encodeURIComponent(name)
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
function receive (state:AppState, c:Connection):Promise<void> {
    // transfer id -> entry key
    const keys = new Map<number, number>()
    const sink = new WritableStream<Incoming|FileEvent>({
        write (msg) {
            if (typeof msg === 'string') {
                State.add(state, { from: 'peer', text: msg })
                return
            }
            if (msg instanceof Uint8Array) return
            switch (msg.type) {
                case 'file':
                    keys.set(msg.id, State.add(state, {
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
        if (key !== undefined) State.updateFile(state, key, patch)
    }
}
