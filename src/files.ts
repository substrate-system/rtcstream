import type { Incoming } from './index.js'

/**
 * Send and receive files over a connection.
 *
 * Wire format (both peers must run compatible versions):
 *
 * - Control messages are JSON strings with a `rtcstream/file` key whose
 *   value is the kind: `start` (with id, name, size and MIME type),
 *   `end` or `abort`.
 * - File bytes travel as binary frames: a 4-byte marker, the transfer
 *   id as a 4-byte big-endian integer, then the chunk bytes. A frame is
 *   at most 16 KiB in total.
 */

const KEY = 'rtcstream/file'
const MARKER = [0xF7, 0x52, 0x54, 0x46]
const HEADER_SIZE = MARKER.length + 4
const FRAME_SIZE = 16 * 1024
const CHUNK_SIZE = FRAME_SIZE - HEADER_SIZE

/**
 * A writer for a connection's writable. `sendFile` writes strings and
 * `Uint8Array` frames to it.
 */
export type FileWriter = WritableStreamDefaultWriter<string|Uint8Array>

export interface SendFileOptions {
    /** The file name, when `blob` is not a `File`. */
    name?:string;
    /** Called after each frame is written, with the bytes sent so far. */
    onProgress?:(bytesSent:number) => void;
    /** Abort the transfer. `sendFile` rejects with `signal.reason`. */
    signal?:AbortSignal;
}

/**
 * How `receiveFiles` delivers a file's bytes. `'blob'` collects them
 * into a `Blob` on the `complete` event.
 */
export type FileMode = 'blob'

export interface ReceiveFilesOptions {
    /** How to deliver a file's bytes. Default `'blob'`. */
    mode?:FileMode;
    /** The largest file to accept, in bytes. No limit by default. */
    maxFileSize?:number;
}

/** A new file is arriving. */
export interface FileStartEvent {
    type:'file';
    id:number;
    name:string;
    size:number;
    mime:string;
}

/** More of a file has arrived. */
export interface FileProgressEvent {
    type:'progress';
    id:number;
    /** Bytes received so far. */
    received:number;
}

/** A file arrived in full. */
export interface FileCompleteEvent {
    type:'complete';
    id:number;
    /** The file's bytes, typed with the MIME type from the start. */
    blob:Blob;
}

/** A file will not finish. */
export interface FileErrorEvent {
    type:'error';
    id:number;
    reason:Error;
}

export type FileEvent =
    FileStartEvent|
    FileProgressEvent|
    FileCompleteEvent|
    FileErrorEvent

type Control =
    { [KEY]:'start'; id:number; name:string; size:number; mime:string }|
    { [KEY]:'end'; id:number }|
    { [KEY]:'abort'; id:number }

const ids = new WeakMap<object, number>()

/**
 * Send a `Blob` or `File` through a connection's writer: a start
 * control message, the bytes as binary frames, then an end control
 * message. Each write is awaited, so the connection's backpressure
 * paces the transfer. The caller keeps owning `writer`.
 */
export async function sendFile (
    writer:FileWriter,
    blob:Blob,
    opts:SendFileOptions = {}
):Promise<void> {
    const { signal, onProgress } = opts
    signal?.throwIfAborted()

    const id = ids.get(writer) ?? 0
    ids.set(writer, (id + 1) >>> 0)
    const name = opts.name ??
        (typeof (blob as File).name === 'string' ? (blob as File).name : '')

    await send(writer, control({
        [KEY]: 'start',
        id,
        name,
        size: blob.size,
        mime: blob.type
    }), signal)

    try {
        let sent = 0
        for (let at = 0; at < blob.size; at += CHUNK_SIZE) {
            const piece = blob.slice(at, at + CHUNK_SIZE)
            const bytes = new Uint8Array(await piece.arrayBuffer())
            signal?.throwIfAborted()
            await send(writer, frame(id, bytes), signal)
            sent += bytes.byteLength
            onProgress?.(sent)
        }
        signal?.throwIfAborted()
    } catch (err) {
        if (signal?.aborted) {
            // Best effort: the receiver drops the file either way when
            // the connection ends.
            writer.write(control({ [KEY]: 'abort', id })).catch(() => {})
        }
        throw err
    }

    await send(writer, control({ [KEY]: 'end', id }), signal)
}

/**
 * Write one message, but stop waiting when `signal` aborts.
 */
function send (
    writer:FileWriter,
    msg:string|Uint8Array,
    signal?:AbortSignal
):Promise<void> {
    const written = writer.write(msg)
    if (!signal) return written
    written.catch(() => {})
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason)
        if (signal.aborted) return onAbort()
        signal.addEventListener('abort', onAbort, { once: true })
        written.then(resolve, reject).finally(() => {
            signal.removeEventListener('abort', onAbort)
        })
    })
}

function control (msg:Control):string {
    return JSON.stringify(msg)
}

function frame (id:number, bytes:Uint8Array):Uint8Array {
    const out = new Uint8Array(HEADER_SIZE + bytes.byteLength)
    out.set(MARKER)
    new DataView(out.buffer).setUint32(MARKER.length, id)
    out.set(bytes, HEADER_SIZE)
    return out
}

interface Transfer {
    size:number;
    mime:string;
    received:number;
    parts:Uint8Array[];
}

/**
 * A `TransformStream` for a connection's incoming messages. File
 * traffic becomes file events, and every other message passes through
 * unchanged and in order.
 */
export function receiveFiles (
    opts:ReceiveFilesOptions = {}
):TransformStream<Incoming, Incoming|FileEvent> {
    const max = opts.maxFileSize ?? Infinity
    const active = new Map<number, Transfer>()
    // Files that already failed: their later traffic is swallowed.
    const failed = new Set<number>()

    function fail (
        id:number,
        message:string,
        controller:TransformStreamDefaultController<Incoming|FileEvent>
    ):void {
        active.delete(id)
        failed.add(id)
        controller.enqueue({ type: 'error', id, reason: new Error(message) })
    }

    return new TransformStream<Incoming, Incoming|FileEvent>({
        transform (msg, controller) {
            if (typeof msg === 'string') {
                const ctl = parseControl(msg)
                if (!ctl) return controller.enqueue(msg)
                const { id } = ctl

                if (ctl[KEY] === 'start') {
                    failed.delete(id)
                    if (ctl.size > max) {
                        return fail(id, 'file is larger than maxFileSize',
                            controller)
                    }
                    active.set(id, {
                        size: ctl.size,
                        mime: ctl.mime,
                        received: 0,
                        parts: []
                    })
                    return controller.enqueue({
                        type: 'file',
                        id,
                        name: ctl.name,
                        size: ctl.size,
                        mime: ctl.mime
                    })
                }

                const file = active.get(id)
                if (!file) {
                    // The end of a failed or unknown file.
                    failed.delete(id)
                    return
                }

                if (ctl[KEY] === 'abort') {
                    fail(id, 'the sender aborted the file', controller)
                    failed.delete(id)
                    return
                }

                active.delete(id)
                if (file.received !== file.size) {
                    controller.enqueue({
                        type: 'error',
                        id,
                        reason: new Error('file ended short of its size')
                    })
                    return
                }
                return controller.enqueue({
                    type: 'complete',
                    id,
                    blob: new Blob(file.parts as BlobPart[], {
                        type: file.mime
                    })
                })
            }

            if (!isFrame(msg)) return controller.enqueue(msg)

            const id = new DataView(msg.buffer, msg.byteOffset)
                .getUint32(MARKER.length)
            const file = active.get(id)
            if (!file) return  // a failed or unknown file
            const bytes = msg.slice(HEADER_SIZE)
            file.received += bytes.byteLength
            if (file.received > file.size || file.received > max) {
                return fail(id, 'file is larger than its declared size',
                    controller)
            }
            file.parts.push(bytes)
            controller.enqueue({
                type: 'progress',
                id,
                received: file.received
            })
        },

        flush (controller) {
            for (const id of active.keys()) {
                fail(id, 'the input ended before the file did', controller)
            }
        }
    })
}

function isFrame (msg:Uint8Array):boolean {
    if (msg.byteLength < HEADER_SIZE) return false
    return MARKER.every((b, i) => msg[i] === b)
}

function parseControl (msg:string):Control|null {
    if (!msg.startsWith('{') || !msg.includes(KEY)) return null
    let data:unknown
    try {
        data = JSON.parse(msg)
    } catch {
        return null
    }
    if (!data || typeof data !== 'object') return null
    const d = data as Record<string, unknown>
    if (typeof d.id !== 'number') return null
    switch (d[KEY]) {
        case 'start':
            return typeof d.name === 'string' &&
                typeof d.size === 'number' &&
                typeof d.mime === 'string' ?
                d as Control :
                null
        case 'end':
        case 'abort':
            return d as Control
        default: return null
    }
}
