import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";

describe("home module titles", () => {
  it("say what the user can do in each module", () => {
    expect(zh.home.vizaApplication).toBe("管理我的申请");
    expect(zh.home.activeVisa.label).toBe("当前申请");
    expect(zh.home.universalInfo.title).toBe("完善通用资料");
    expect(zh.home.quickActions.title).toBe("快捷入口");
    expect(zh.home.timeline.groups.todo).toBe("待办事项");
    expect(en.home.vizaApplication).toBe("Manage my applications");
    expect(en.home.vizaApplicationForCountry).toContain("{country}");
  });
});
