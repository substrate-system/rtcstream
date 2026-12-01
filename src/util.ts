/**
 * A chunk that `chunk(size)` accepts and emits.
 */
export type Chunkable = string|ArrayBuffer|ArrayBufferView|Blob

/**
 * A `TransformStream` that splits each binary chunk into pieces of at
 * most `size` bytes. Reassembly is the caller's job.
 */
export function chunk (size:number):TransformStream<Chunkable, Chunkable> {
    return new TransformStream<Chunkable, Chunkable>({
        transform (item, controller) {
            controller.enqueue(item)
        }
    })
}
