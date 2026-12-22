/**
 * Connectors (MCP servers set up in `connectors.json`) and the small MCP client that talks to them. The daemon runs
 * one {@link ConnectorsHost} for the whole computer; a type server that runs without a daemon starts its own.
 */
export * from './connectors.ts';
export * from './mcp-client.ts';
export * from './daemon-connectors.ts';
