import { describe, expect, it } from "vitest";
import {
  parseMessageSenderPrefix,
  parseSpaceInviteLink,
} from "./chatSenderAttribution";

describe("parseMessageSenderPrefix", () => {
  it("parses [来自: 名字] prefix and strips it from body", () => {
    expect(parseMessageSenderPrefix("[来自: 小王] 帮我跟进一下美国客户")).toEqual({
      sender: "小王",
      body: "帮我跟进一下美国客户",
    });
  });

  it("handles full-width colon and multiline body", () => {
    expect(parseMessageSenderPrefix("[来自：Alice]\n第一行\n第二行")).toEqual({
      sender: "Alice",
      body: "第一行\n第二行",
    });
  });

  it("handles guarded say_to_bot [Offdesk] 用户： wrapper", () => {
    expect(
      parseMessageSenderPrefix("[Offdesk] 用户：[来自: 小李] 检查报价单"),
    ).toEqual({
      sender: "小李",
      body: "检查报价单",
    });
  });

  it("leaves regular solo messages untouched", () => {
    expect(parseMessageSenderPrefix("普通消息内容")).toEqual({
      sender: null,
      body: "普通消息内容",
    });
  });
});

describe("parseSpaceInviteLink", () => {
  it("parses full https invite URL", () => {
    expect(
      parseSpaceInviteLink("https://hub.example.com/?space_invite=sp_AbCdEf123456"),
    ).toEqual({
      origin: "https://hub.example.com",
      token: "sp_AbCdEf123456",
    });
  });

  it("parses relative invite query URL", () => {
    expect(parseSpaceInviteLink("/?space_invite=sp_AbCdEf123456")).toEqual({
      origin: null,
      token: "sp_AbCdEf123456",
    });
  });

  it("parses raw sp_ invite token", () => {
    expect(parseSpaceInviteLink("sp_AbCdEf123456")).toEqual({
      origin: null,
      token: "sp_AbCdEf123456",
    });
  });

  it("returns null for regular Hub login links", () => {
    expect(
      parseSpaceInviteLink("https://hub.example.com/?token=eyJhbGciOiJIUzI1NiJ9"),
    ).toBeNull();
  });
});
