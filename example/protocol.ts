import type { Incoming } from '../src/index.js'

/**
 * The demo's wire format. Control messages are JSON strings, and file
 * data travels as binary frames: a 4-byte big-endian file id followed
 * by the chunk bytes.
 */

export interface ChatMessage {
    type:'chat';
    text:string;
}

export interface FileStart {
    type:'file';
    id:number;
    name:string;
    size:number;
    mime:string;
}

export interface FileEnd {
    type:'file-end';
    id:number;
}

export interface FileChunk {
    type:'chunk';
    id:number;
    bytes:Uint8Array;
}

export type Control = ChatMessage|FileStart|FileEnd
export type Frame = Control|FileChunk

export const HEADER_SIZE = 4

/**
 * File bytes per binary message. With the header, each message is
 * 16 KiB, the size every browser handles.
 */
export const CHUNK_SIZE = 16 * 1024 - HEADER_SIZE

export function encode (msg:Control):string {
    return JSON.stringify(msg)
}

/**
 * Prefix a piece of file data with its file id.
 */
export function frame (id:number, bytes:Uint8Array):Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(HEADER_SIZE + bytes.byteLength)
    new DataView(out.buffer).setUint32(0, id)
    out.set(bytes, HEADER_SIZE)
    return out
}

/**
 * Turn an incoming message into a frame, or `null` if it is not one
 * this demo understands.
 */
export function decode (msg:Incoming):Frame|null {
    if (typeof msg !== 'string') {
        if (msg.byteLength < HEADER_SIZE) return null
        const view = new DataView(msg.buffer, msg.byteOffset, HEADER_SIZE)
        return {
            type:'chunk',
            id:view.getUint32(0),
            bytes:msg.subarray(HEADER_SIZE)
        }
    }

    try {
        const data = JSON.parse(msg)
        return isControl(data) ? data : null
    } catch {
        return null
    }
}

function isControl (data:unknown):data is Control {
    if (!data || typeof data !== 'object') return false
    const d = data as Record<string, unknown>
    switch (d.type) {
        case 'chat': return typeof d.text === 'string'
        case 'file':
            return typeof d.id === 'number' &&
                typeof d.name === 'string' &&
                typeof d.size === 'number' &&
                typeof d.mime === 'string'
        case 'file-end': return typeof d.id === 'number'
        default: return false
    }
}
