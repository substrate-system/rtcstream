/**
 * Application close codes the relay sends. A browser cannot read the
 * HTTP status of a refused upgrade, so the relay accepts the socket and
 * then closes it with one of these. Plain constants with no Workers
 * types, so the demo can import the same values.
 */
export const CLOSE = {
    /** The room already holds two sockets. */
    ROOM_FULL: 4000,
    /** A message was over the size cap. */
    TOO_LARGE: 4001,
    /** The socket sent faster than the rate cap. */
    RATE_LIMITED: 4002,
    /** The room name is too long or uses a disallowed character. */
    BAD_ROOM: 4003,
    /**
     * The socket sent nothing, not even a keepalive ping, for too long,
     * and a new socket needed its slot.
     */
    STALE: 4004
} as const
