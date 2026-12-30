import { describe, expect, it } from "vitest";
import {
  findStoredVaultSecret,
  parseVaultSetLine,
  splitMarkdownWithVaultSets,
  vaultSetItemsIn,
} from "./vaultSetCommands";

describe("parseVaultSetLine", () => {
  it("reads the name, env var and project", () => {
    expect(
      parseVaultSetLine('offdesk vault set "Chat Bot ID" --env CHAT_BOT_ID --project chat-bridge'),
    ).toMatchObject({
      key: "env:CHAT_BOT_ID",
      name: "Chat Bot ID",
      envVar: "CHAT_BOT_ID",
      project: "chat-bridge",
      category: "api_key",
    });
  });

  it("defaults to every project and keys by name without an env var", () => {
    expect(parseVaultSetLine("$ offdesk vault set deploy-token --category=token")).toMatchObject({
      key: "name:deploy-token",
      project: "*",
      category: "token",
      envVar: null,
    });
  });

  it("never carries a value written into the command", () => {
    const item = parseVaultSetLine(
      'offdesk vault set "Key" --value sk-live-123 --env API_KEY --value=again',
    );
    expect(item?.command).toBe("offdesk vault set Key --env API_KEY");
    expect(JSON.stringify(item)).not.toContain("sk-live-123");
    expect(JSON.stringify(item)).not.toContain("again");
  });

  it("leaves other commands and compound lines alone", () => {
    expect(parseVaultSetLine("offdesk vault list")).toBeNull();
    expect(parseVaultSetLine("offdesk vault set")).toBeNull();
    expect(parseVaultSetLine('echo "$KEY" | offdesk vault set "Key"')).toBeNull();
    expect(parseVaultSetLine('offdesk vault set "Key" && ./deploy.sh')).toBeNull();
    expect(parseVaultSetLine('offdesk vault set "Key" --env not-a-var')).toBeNull();
    expect(parseVaultSetLine('offdesk vault set "Key')).toBeNull();
  });
});

describe("splitMarkdownWithVaultSets", () => {
  it("returns the text whole when there is no vault command block", () => {
    const text = "Run `offdesk vault set` yourself.\n\n```bash\nls\n```";
    expect(splitMarkdownWithVaultSets(text)).toEqual([{ kind: "markdown", content: text }]);
  });

  it("turns a block of vault commands into one form between the prose", () => {
    const text = [
      "Save these three:",
      "",
      "```bash",
      'offdesk vault set "Bot ID" --env BOT_ID --project bridge',
      "",
      "# the secret",
      'offdesk vault set "Bot Secret" --env BOT_SECRET --project bridge',
      "```",
      "",
      "Then tell me.",
    ].join("\n");
    const segments = splitMarkdownWithVaultSets(text);
    expect(segments.map((s) => s.kind)).toEqual(["markdown", "vault", "markdown"]);
    expect(segments[1]).toMatchObject({
      items: [{ envVar: "BOT_ID" }, { envVar: "BOT_SECRET" }],
    });
    expect(segments[2]).toEqual({ kind: "markdown", content: "\nThen tell me." });
  });

  it("keeps the other commands of a mixed block as code", () => {
    const text = [
      "```sh",
      "cd bridge",
      'offdesk vault set "Bot ID" --env BOT_ID',
      "pnpm start",
      "```",
    ].join("\n");
    expect(splitMarkdownWithVaultSets(text)).toEqual([
      { kind: "markdown", content: "```sh\ncd bridge\n```" },
      { kind: "vault", items: [expect.objectContaining({ envVar: "BOT_ID" })] },
      { kind: "markdown", content: "```sh\npnpm start\n```" },
    ]);
  });

  it("joins a command continued over two lines", () => {
    const text = '```\noffdesk vault set "Bot ID" \\\n  --env BOT_ID\n```';
    expect(vaultSetItemsIn(text)).toMatchObject([{ name: "Bot ID", envVar: "BOT_ID" }]);
  });

  it("waits for a block that is still being written", () => {
    const text = 'Save it:\n\n```bash\noffdesk vault set "Bot ID" --env BOT_ID';
    expect(splitMarkdownWithVaultSets(text)).toEqual([{ kind: "markdown", content: text }]);
  });

  it("lists each secret once across blocks", () => {
    const block = '```\noffdesk vault set "Bot ID" --env BOT_ID\n```';
    expect(vaultSetItemsIn(`${block}\n\nagain\n\n${block}`)).toHaveLength(1);
  });
});

describe("findStoredVaultSecret", () => {
  const stored = [
    { id: "a", name: "Bot ID", env_var: "BOT_ID", project_group: "bridge" },
    { id: "b", name: "Other", env_var: "BOT_ID", project_group: "shop" },
    { id: "c", name: "Deploy Token", env_var: null, project_group: "*" },
  ];

  it("matches the env var within the project only", () => {
    expect(
      findStoredVaultSecret(stored, { name: "x", envVar: "bot_id", project: "shop" })?.id,
    ).toBe("b");
    expect(findStoredVaultSecret(stored, { name: "x", envVar: "BOT_ID", project: "*" })).toBeNull();
  });

  it("falls back to the name", () => {
    expect(
      findStoredVaultSecret(stored, { name: "deploy token", envVar: null, project: "*" })?.id,
    ).toBe("c");
  });
});
