/**
 * A message read from a data channel. Strings pass through, and binary
 * messages arrive as `Uint8Array`.
 */
export type Incoming = string|Uint8Array

/**
 * A message that can be written to a data channel. Each write is one
 * `send()`.
 */
export type Outgoing = string|ArrayBuffer|ArrayBufferView|Blob

/**
 * A data channel as a pair of web streams, shaped like
 * `WebSocketStream`.
 */
export interface DataChannelStream {
    readable:ReadableStream<Incoming>;
    writable:WritableStream<Outgoing>;
    /**
     * Resolves when the channel closes cleanly, rejects on error.
     */
    closed:Promise<void>;
    close():void;
    channel:RTCDataChannel;
}

/**
 * Wrap an existing `RTCDataChannel` as a readable and a writable stream.
 * Returns right away. If the channel is still connecting, the streams
 * wait for it to open.
 */
export function fromDataChannel (dc:RTCDataChannel):DataChannelStream {
    dc.binaryType = 'arraybuffer'

    const closed = new Promise<void>((resolve, reject) => {
        dc.addEventListener('close', () => resolve(), { once:true })
        dc.addEventListener('error', ev => {
            reject((ev as RTCErrorEvent).error ?? ev)
        }, { once:true })
    })
    // callers that never look at `closed` should not see an unhandled
    // rejection
    closed.catch(() => {})

    const readable = new ReadableStream<Incoming>({
        start (controller) {
            let done = false
            dc.addEventListener('message', ev => {
                if (done) return
                const data = ev.data
                controller.enqueue(typeof data === 'string' ?
                    data :
                    new Uint8Array(data as ArrayBuffer))
            })
            closed.then(() => {
                if (done) return
                done = true
                controller.close()
            }, err => {
                if (done) return
                done = true
                controller.error(err)
            })
        },

        cancel () {
            dc.close()
        }
    })

    const writable = new WritableStream<Outgoing>({
        async write (chunk) {
            await opened(dc)
            send(dc, await toSendable(chunk))
        },

        abort () {
            dc.close()
        }
    })

    return {
        readable,
        writable,
        closed,
        channel:dc,
        close () {
            dc.close()
        }
    }
}

/**
 * Resolve once the channel is open. Reject if it closes first.
 */
function opened (dc:RTCDataChannel):Promise<void> {
    if (dc.readyState === 'open') return Promise.resolve()
    if (dc.readyState !== 'connecting') {
        return Promise.reject(new DOMException(
            'The data channel is closed',
            'InvalidStateError'
        ))
    }

    return new Promise((resolve, reject) => {
        const onOpen = () => {
            dc.removeEventListener('close', onClose)
            resolve()
        }
        const onClose = () => {
            dc.removeEventListener('open', onOpen)
            reject(new DOMException(
                'The data channel closed before it opened',
                'InvalidStateError'
            ))
        }
        dc.addEventListener('open', onOpen, { once:true })
        dc.addEventListener('close', onClose, { once:true })
    })
}

/**
 * Normalize a chunk to a string or a byte view. Blobs are read into
 * memory, and every other view is reinterpreted as its bytes, because
 * some implementations copy typed arrays element by element.
 */
async function toSendable (chunk:Outgoing):Promise<string|Uint8Array> {
    if (typeof chunk === 'string') return chunk
    if (chunk instanceof Blob) return new Uint8Array(await chunk.arrayBuffer())
    if (ArrayBuffer.isView(chunk)) {
        return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    }
    return new Uint8Array(chunk)
}

function send (dc:RTCDataChannel, data:string|Uint8Array):void {
    if (typeof data === 'string') dc.send(data)
    else dc.send(data as Uint8Array<ArrayBuffer>)
}
