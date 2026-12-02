import { type FunctionComponent } from 'preact'
import { html } from 'htm/preact'
import { useRef } from 'preact/hooks'
import { type Signal } from '@preact/signals'
import { SubstrateButton } from '@substrate-system/button'
import { SubstrateInput } from '@substrate-system/input'
import { SPACE } from './constants.js'

export type Status = 'waiting'|'open'|'error'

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

export const StatusLine:FunctionComponent<{
    status:Signal<Status>;
    errorText:Signal<string|null>;
}> = function ({ status, errorText }) {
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

export const EntryView:FunctionComponent<{
    entry:Entry
}> = function ({ entry }) {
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

function size (n:number):string {
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KiB'
    return (n / (1024 * 1024)).toFixed(1) + ' MiB'
}
