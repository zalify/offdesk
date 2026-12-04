/**
 * Bots product redesign, batch 1 ("manager Bot" model).
 *
 * The legacy multi-room surface is hidden, not deleted: Rooms / #channels,
 * channel auto-routing hints, the Goal Room entry, and multi-Bot rooms
 * (the @mention picker). Hub routes, DB and CLI are untouched.
 *
 * Flip this single constant to revive all of them together.
 */
export const BOTS_LEGACY_FEATURES_ENABLED = false;
