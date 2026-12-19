import { type FunctionComponent } from 'preact'
import { html } from 'htm/preact'
import { type Signal, useSignal } from '@preact/signals'
import { SPACE } from './constants.js'
import type { Entry, Status } from './state.js'
import { type ConnInfo, describeConnInfo } from './conn-info.js'

// a fresh room to suggest when this one is full
const NEW_ROOM = '#room-' + Math.floor(Math.random() * 1e6)

export const StatusLine:FunctionComponent<{
    status:Signal<Status>;
    errorText:Signal<string|null>;
}> = function ({ status, errorText }) {
    if (status.value === 'open') {
        return html`<p class="status open">Connected to the other page.</p>`
    }
    if (status.value === 'error') {
        return html`<p class="status error">Error: ${errorText.value}</p>`
    }
    if (status.value === 'full') {
        return html`<p class="status full">
            This room already has two pages. Try another room by changing
            the URL hash, for example${SPACE}
            <a href=${NEW_ROOM}>a new
            room</a>. Trying this room again shortly.
        </p>`
    }
    return html`<p class="status waiting">
        Waiting for someone to join. Open${SPACE}
        <a href=${location.href} target="_blank">this page</a>${SPACE}
        in another browser or on another device.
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

// each candidate type value in the JSON, captured so `split` keeps it
const TYPE_VALUE = /(?<="type": ")([^"]*)(?=")/

/**
 * The open connection's path and candidates, as JSON, then in plain
 * words while the peer connection is `connected`. Hovering a candidate
 * type, in the JSON or in the key, highlights it in both.
 */
export const ConnInfoView:FunctionComponent<{
    info:Signal<ConnInfo|null>
}> = function ({ info }) {
    const hovered = useSignal<string|null>(null)
    if (!info.value) return null
    const words = info.value.connectionState === 'connected' ?
        describeConnInfo(info.value) :
        null
    const defined = new Set(words?.key.map(({ type }) => type))
    // `split` with a capture group: the odd parts are the type values
    const json = JSON.stringify(info.value, null, 2)
        .split(TYPE_VALUE)
        .map((part, i) => {
            return (i % 2 && defined.has(part)) ?
                html`<${Term} type=${part} hovered=${hovered} />` :
                part
        })

    return html`<section class="conn-info">
        <h2>Connection</h2>
        <pre>${json}</pre>
        ${words && html`<p>${[words.path, ...words.ends].join(' ')}</p>
            <ul>
                ${words.key.map(({ type, meaning }) => {
                    return html`<li key=${type}>
                        <code>
                            <${Term} type=${type} hovered=${hovered} />
                        </code>: ${meaning}
                    </li>`
                })}
            </ul>`}
    </section>`
}

/**
 * A candidate type that has a definition in the key. While the pointer
 * is over one, every copy of that type is a `<mark>`.
 */
const Term:FunctionComponent<{
    type:string;
    hovered:Signal<string|null>;
}> = function ({ type, hovered }) {
    return html`<span
        onMouseEnter=${() => { hovered.value = type }}
        onMouseLeave=${() => { hovered.value = null }}
    >${hovered.value === type ? html`<mark>${type}</mark>` : type}</span>`
}

/**
 * A dot for the connection state: green when connected, red when
 * disconnected, failed or in error, gray otherwise.
 */
export const ConnDot:FunctionComponent<{
    status:Signal<Status>;
    info:Signal<ConnInfo|null>;
}> = function ({ status, info }) {
    const pcState = info.value?.connectionState
    const label = 'Connection: ' + (pcState ?? status.value)

    return html`<span class="conn-dot ${dotColor(status.value, pcState)}"
        role="img" aria-label=${label} title=${label}></span>`
}

/**
 * The peer connection's state wins once the stats have been read.
 * Before that, the app status decides.
 */
function dotColor (
    status:Status,
    pcState?:RTCPeerConnectionState
):'green'|'red'|'gray' {
    if (pcState) {
        if (pcState === 'connected') return 'green'
        if (pcState === 'disconnected' || pcState === 'failed') return 'red'
        return 'gray'
    }
    if (status === 'open') return 'green'
    if (status === 'error') return 'red'
    return 'gray'
}

function size (n:number):string {
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KiB'
    return (n / (1024 * 1024)).toFixed(1) + ' MiB'
}
