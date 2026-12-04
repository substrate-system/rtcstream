import type { Incoming } from './index.js'

/**
 * Send and receive files.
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
 * into a `Blob` on the `complete` event. `'stream'` gives each file a
 * `ReadableStream` of its bytes on the `file` event.
 */
export type FileMode = 'blob'|'stream'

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

export type FileEvent = FileStartEvent |
    FileProgressEvent |
    FileCompleteEvent |
    FileErrorEvent

/** a new file is arriving with a stream of its bytes. */
export interface FileStreamStartEvent extends FileStartEvent {
    /**
     * closes at the end of file,
     * errors if the file fails.
     * the whole connection stalls if it is not read.
     */
    stream:ReadableStream<Uint8Array>;
}

/** In stream mode, a file arrived in full. Its stream has closed. */
export interface FileStreamCompleteEvent {
    type:'complete';
    id:number;
}

/** The file events of stream mode. */
export type FileStreamEvent =
    FileStreamStartEvent |
    FileProgressEvent |
    FileStreamCompleteEvent |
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
 *
 * `signal` cancels the transfer until the end message is queued. After
 * that, the file is complete for the receiver, and `sendFile` resolves
 * once the end message is written.
 */

/**
 * Send a `Blob` or `File` object.
 *
 * @param {FileWriter} writer A writable stream
 * @param {blob} blob The blob or file to send
 * @param {SendFileOptions} opts Name, `onProgress` event, and abort signal
 */
export async function sendFile (
    writer:FileWriter,
    blob:Blob|File,
    opts:SendFileOptions = {}
):Promise<void> {
    const { signal, onProgress } = opts
    signal?.throwIfAborted()

    const id = ids.get(writer) ?? 0
    ids.set(writer, (id + 1) >>> 0)
    const name = (opts.name ??
        (typeof (blob as File).name === 'string' ? (blob as File).name : ''))

    try {
        await send(writer, control({
            [KEY]: 'start',
            id,
            name,
            size: blob.size,
            mime: blob.type
        }), signal)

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

    // Once `end` is queued, the receiver completes the file, so an abort
    // from here on no longer cancels the transfer.
    await writer.write(control({ [KEY]: 'end', id }))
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
    /** Blob mode: the bytes so far. */
    parts:Uint8Array[];
    /** Stream mode: the file's stream. */
    sink:FileSink|null;
}

/** Bytes a file's stream buffers before the transform waits for it. */
const STREAM_BUFFER = 4 * FRAME_SIZE

/**
 * The writing side of a file's stream in stream mode.
 */
class FileSink {
    readonly stream:ReadableStream<Uint8Array>
    #controller!:ReadableStreamDefaultController<Uint8Array>
    #wake:(() => void)|null = null
    #cancelled = false

    constructor () {
        this.stream = new ReadableStream<Uint8Array>({
            start: controller => { this.#controller = controller },
            pull: () => this.#resume(),
            cancel: () => {
                this.#cancelled = true
                this.#resume()
            }
        }, {
            highWaterMark: STREAM_BUFFER,
            size: chunk => chunk.byteLength
        })
    }

    /**
     * Queue bytes. Resolves once the stream wants more, so the caller
     * honours the reader's backpressure.
     */
    write (bytes:Uint8Array):Promise<void>|void {
        if (this.#cancelled) return
        this.#controller.enqueue(bytes)
        if ((this.#controller.desiredSize ?? 1) > 0) return
        return new Promise(resolve => { this.#wake = resolve })
    }

    close ():void {
        if (!this.#cancelled) this.#controller.close()
    }

    error (reason:unknown):void {
        if (this.#cancelled) return
        this.#cancelled = true
        this.#controller.error(reason)
        this.#resume()
    }

    #resume ():void {
        const wake = this.#wake
        this.#wake = null
        wake?.()
    }
}

/**
 * A `TransformStream` for a connection's incoming messages. File
 * traffic becomes file events, and every other message passes through
 * unchanged and in order.
 *
 * In stream mode, each `file` event carries a stream of the file's
 * bytes, and the transform waits while that stream is full. A file
 * stream that nobody reads stalls every later message.
 */
export function receiveFiles (
    opts?:ReceiveFilesOptions&{ mode?:'blob' }
):TransformStream<Incoming, Incoming|FileEvent>
export function receiveFiles (
    opts?:ReceiveFilesOptions&{ mode:'stream' }
):TransformStream<Incoming, Incoming|FileStreamEvent>
export function receiveFiles (
    opts?:ReceiveFilesOptions
):TransformStream<Incoming, Incoming|FileEvent|FileStreamEvent>
export function receiveFiles (
    opts:ReceiveFilesOptions = {}
):TransformStream<Incoming, Incoming|FileEvent|FileStreamEvent> {
    type Out = Incoming|FileEvent|FileStreamEvent
    const max = opts.maxFileSize ?? Infinity
    const streaming = opts.mode === 'stream'
    const active = new Map<number, Transfer>()
    // Files that already failed: their later traffic is swallowed.
    const failed = new Set<number>()

    const transformer:Transformer<Incoming, Out> = {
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
                    const sink = streaming ? new FileSink() : null
                    active.set(id, {
                        size: ctl.size,
                        mime: ctl.mime,
                        received: 0,
                        parts: [],
                        sink
                    })
                    const start:FileStartEvent = {
                        type: 'file',
                        id,
                        name: ctl.name,
                        size: ctl.size,
                        mime: ctl.mime
                    }
                    return controller.enqueue(sink ?
                        { ...start, stream: sink.stream } :
                        start)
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

                if (file.received !== file.size) {
                    fail(id, 'file ended short of its size', controller)
                    failed.delete(id)
                    return
                }
                active.delete(id)
                if (file.sink) {
                    file.sink.close()
                    return controller.enqueue({ type: 'complete', id })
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
            if (file.received > file.size) {
                return fail(id, 'file is larger than its declared size',
                    controller)
            }
            controller.enqueue({
                type: 'progress',
                id,
                received: file.received
            })
            if (file.sink) return file.sink.write(bytes)
            file.parts.push(bytes)
        },

        flush (controller) {
            for (const id of [...active.keys()]) {
                fail(id, 'the input ended before the file did', controller)
            }
        }
    }

    const inner = new TransformStream<Incoming, Out>(transformer)
    if (!streaming) return inner

    // When the input errors, the pipe aborts the writable. Error every
    // unfinished file's stream then. A wrapper does this, because not
    // every runtime calls a transformer's `cancel`.
    const writer = inner.writable.getWriter()
    const writable = new WritableStream<Incoming>({
        write: msg => writer.write(msg),
        close: () => writer.close(),
        abort: reason => {
            for (const file of active.values()) file.sink?.error(reason)
            active.clear()
            return writer.abort(reason)
        }
    })

    function fail (
        id:number,
        message:string,
        controller:TransformStreamDefaultController<Out>
    ):void {
        const reason = new Error(message)
        active.get(id)?.sink?.error(reason)
        active.delete(id)
        failed.add(id)
        controller.enqueue({ type: 'error', id, reason })
    }

    return { readable: inner.readable, writable }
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
