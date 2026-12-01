/**
 * A chunk that `chunk(size)` accepts and emits.
 */
export type Chunkable = string|ArrayBuffer|ArrayBufferView|Blob

/**
 * A `TransformStream` that splits each binary chunk into pieces of at
 * most `size` bytes. Strings, and chunks no larger than `size`, pass
 * through unchanged. Split buffers come out as `Uint8Array` views into
 * the original memory, and split blobs as `Blob` slices. Reassembly is
 * the caller's job.
 */
export function chunk (size:number):TransformStream<Chunkable, Chunkable> {
    if (!Number.isInteger(size) || size < 1) {
        throw new RangeError('chunk size must be a positive integer')
    }

    return new TransformStream<Chunkable, Chunkable>({
        transform (item, controller) {
            if (typeof item === 'string') {
                controller.enqueue(item)
                return
            }

            if (item instanceof Blob) {
                if (item.size <= size) {
                    controller.enqueue(item)
                    return
                }
                for (let at = 0; at < item.size; at += size) {
                    controller.enqueue(item.slice(at, at + size))
                }
                return
            }

            if (item.byteLength <= size) {
                controller.enqueue(item)
                return
            }
            const bytes = item instanceof ArrayBuffer ?
                new Uint8Array(item) :
                new Uint8Array(item.buffer, item.byteOffset, item.byteLength)
            for (let at = 0; at < bytes.byteLength; at += size) {
                controller.enqueue(bytes.subarray(at, at + size))
            }
        }
    })
}
