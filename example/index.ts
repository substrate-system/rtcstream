import { type FunctionComponent, render } from 'preact'
import { html } from 'htm/preact'

const Example:FunctionComponent<unknown> = function () {
    return html`<div>rtcstream</div>`
}

render(html`<${Example} />`, document.getElementById('root')!)
